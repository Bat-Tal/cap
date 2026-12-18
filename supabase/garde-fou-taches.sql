-- Garde-fou contre les tâches en double créées hors de l'app (par SQL, via le connecteur Supabase).
--
-- Qui écrit ?
--   L'app (téléphone et PC) passe par l'API de Supabase avec la session de Baptiste : la base
--   connaît alors son identifiant, auth.uid(). Le connecteur se connecte directement en « postgres »,
--   sans session : auth.uid() est vide. C'est ce seul critère qui sépare les deux.
--   Une création depuis l'app a forcément un auth.uid() : sans lui, elle échouait déjà
--   (user_id est obligatoire et rempli par auth.uid()).
--
-- Hors de l'app, une tâche n'est créée que si :
--   1. review_open_tasks('<domaine>') a été appelée dans les 10 dernières minutes ;
--   2. la colonne justification dit pourquoi aucune tâche ouverte ne couvre déjà le besoin.
-- Et une page ne peut pas recevoir une ligne « [ ] Titre » sans tâche liée de ce titre :
-- l'app créerait la tâche toute seule à l'ouverture de la page, sans passer par le garde-fou.

alter table public.tasks add column if not exists justification text;

comment on column public.tasks.justification is
  'Tâche créée hors de l''app : pourquoi aucune tâche ouverte ne couvrait déjà le besoin.';

-- Heure de la dernière relecture, une ligne par domaine.
create table if not exists public.task_reviews (
  domain text primary key,
  reviewed_at timestamptz not null default now()
);

alter table public.task_reviews enable row level security;
revoke all on public.task_reviews from anon, authenticated;

-- Relecture : toutes les tâches ouvertes du domaine, avec le texte complet (sous-tâches comprises).
create or replace function public.review_open_tasks(p_domain text)
returns table (task_id uuid, title text, kind text, due date, page text, notes text)
language plpgsql
set search_path = ''
as $$
begin
  if p_domain is null or p_domain not in ('chomage', 'micro', 'candidatures', 'perso') then
    raise exception 'Domaine inconnu : %. Domaines possibles : chomage, micro, candidatures, perso.', coalesce(p_domain, '(vide)');
  end if;

  insert into public.task_reviews as r (domain, reviewed_at)
  values (p_domain, clock_timestamp())
  on conflict (domain) do update set reviewed_at = excluded.reviewed_at;

  return query
    select t.id, t.title, t.kind, t.due, n.title, t.notes
    from public.tasks t
    left join public.notes n on n.id = t.note_id
    where t.domain = p_domain and not t.done
    order by t.due nulls last, t.created_at;
end;
$$;

revoke execute on function public.review_open_tasks(text) from public, anon, authenticated;

-- Création d'une tâche.
create or replace function public.guard_task_insert()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  last_review timestamptz;
begin
  -- Depuis l'app : jamais bloqué.
  if (select auth.uid()) is not null then
    return new;
  end if;

  select r.reviewed_at into last_review from public.task_reviews r where r.domain = new.domain;

  if last_review is null or last_review < clock_timestamp() - interval '10 minutes' then
    raise exception using
      message = format(
        'Création refusée : les tâches ouvertes du domaine « %s » n''ont pas été relues dans les 10 dernières minutes (dernière relecture : %s).',
        new.domain, coalesce(to_char(last_review at time zone 'Europe/Paris', 'DD/MM/YYYY à HH24:MI'), 'jamais')),
      hint = format(
        'À faire : 1) select * from public.review_open_tasks(''%s''); 2) lire chaque tâche ouverte, y compris le champ notes et ses sous-tâches « [ ] » ; 3) si une tâche existante couvre déjà le besoin, la compléter au lieu d''en créer une ; 4) sinon, recommencer l''insertion en remplissant la colonne justification (pourquoi aucune tâche existante ne couvre le besoin).',
        new.domain);
  end if;

  if new.justification is null or length(btrim(new.justification)) < 20 then
    raise exception using
      message = 'Création refusée : la colonne justification est vide ou trop courte (20 caractères au minimum).',
      hint = 'À faire : recommencer l''insertion en remplissant la colonne justification : pourquoi aucune des tâches ouvertes renvoyées par review_open_tasks ne couvre déjà le besoin, ni par son titre ni par ses sous-tâches.';
  end if;

  return new;
end;
$$;

drop trigger if exists tasks_guard_insert on public.tasks;
create trigger tasks_guard_insert
  before insert on public.tasks
  for each row execute function public.guard_task_insert();

-- Texte d'une page : une ligne « [ ] Titre » nouvelle doit déjà avoir sa tâche liée.
-- Même lecture que l'app (TASK_RE dans js/render.js, syncTasks dans js/notes.js) : une ligne en retrait
-- sous une tâche est une sous-tâche ou un détail, pas une tâche à créer.
create or replace function public.guard_note_task_lines()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  re constant text := '^\s*(?:[-*•]\s+)?\[[ xX]?\]\s+(\S.*?)\s*$';
  line text;
  m text[];
  owner boolean := false;
  wanted text;
  already text[] := '{}';
  missing text[] := '{}';
begin
  -- Depuis l'app : jamais bloqué.
  if (select auth.uid()) is not null then
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if new.body is not distinct from old.body then
      return new;
    end if;
    -- Les lignes déjà présentes avant la modification ne sont pas remises en cause.
    select coalesce(array_agg(lower(btrim(x.hit[1]))), '{}') into already
    from unnest(string_to_array(coalesce(old.body, ''), E'\n')) as l(txt)
    cross join lateral (select regexp_match(l.txt, re) as hit) x
    where x.hit is not null;
  end if;

  foreach line in array string_to_array(coalesce(new.body, ''), E'\n') loop
    m := regexp_match(line, re);
    if owner and line ~ '^\s+\S' then
      continue;
    end if;
    owner := m is not null;
    if m is null then
      continue;
    end if;
    wanted := lower(btrim(m[1]));
    if wanted = any (already) then
      continue;
    end if;
    if not exists (
      select 1 from public.tasks t
      where t.note_id = new.id and lower(btrim(t.title)) = wanted
    ) then
      missing := missing || btrim(m[1]);
    end if;
  end loop;

  if cardinality(missing) > 0 then
    raise exception using
      message = format(
        'Page refusée : %s ligne(s) « [ ] » sans tâche liée de ce titre (%s). À l''ouverture de la page, l''app créerait ces tâches toute seule, sans vérification des doublons.',
        cardinality(missing), array_to_string(missing, ' ; ')),
      hint = format(
        'À faire : créer d''abord chaque tâche dans public.tasks avec note_id = ''%s'' et exactement le même titre (donc après review_open_tasks et avec une justification), puis réécrire la page. Pour une nouvelle page : créer la page sans ces lignes, puis les tâches, puis ajouter les lignes.',
        new.id);
  end if;

  return new;
end;
$$;

drop trigger if exists notes_guard_task_lines on public.notes;
create trigger notes_guard_task_lines
  before insert or update of body on public.notes
  for each row execute function public.guard_note_task_lines();
