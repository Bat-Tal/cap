-- Suivi des candidatures. À exécuter une fois dans Supabase.
-- Une ligne = une offre, du moment où elle est repérée jusqu'à la réponse de l'entreprise.

create table if not exists public.applications (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title       text not null check (length(trim(title)) > 0),   -- intitulé du poste
  company     text not null default '',
  location    text not null default '',
  salary      text not null default '',
  url         text,                                            -- lien vers l'annonce
  source      text not null default '',                        -- LinkedIn, Indeed, APEC…
  why         text not null default '',                        -- pourquoi l'offre correspond (écrit par l'agent)
  notes       text not null default '',
  note_id     uuid references public.notes (id) on delete set null,  -- la fiche du job visé
  stage       text not null default 'spotted'
              check (stage in ('spotted', 'kept', 'ready', 'sent', 'followup', 'interview', 'offer')),
  closed      text check (closed in ('dropped', 'refused')),   -- écartée par moi, ou refus de l'entreprise
  stage_at    timestamptz not null default now(),              -- date du dernier changement d'étape
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- Une même annonce n'est proposée qu'une fois.
create unique index if not exists applications_user_url on public.applications (user_id, url) where url is not null;
create index if not exists applications_note on public.applications (note_id);

alter table public.applications enable row level security;

drop policy if exists "candidatures: propriétaire uniquement" on public.applications;
create policy "candidatures: propriétaire uniquement" on public.applications
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop trigger if exists applications_touch_updated_at on public.applications;
create trigger applications_touch_updated_at
  before update on public.applications
  for each row execute function public.touch_updated_at();

-- Le texte complet de l'annonce, copié par l'agent : il reste lisible même si l'annonce est retirée du site.
alter table public.applications add column if not exists description text not null default '';

-- Cooptation : case cochée quand un copain travaille dans l'entreprise et peut me recommander.
alter table public.applications add column if not exists referral boolean not null default false;

grant select, insert, update, delete on public.applications to authenticated, service_role;

do $$
begin
  alter publication supabase_realtime add table public.applications;
exception when duplicate_object then null;
end $$;

-- La page d'une candidature : une note rattachée à l'offre, où l'on écrit librement (texte, tâches, liens).
-- Elle n'apparaît pas dans l'onglet Notes et disparaît avec la candidature ; ses tâches restent, détachées.
alter table public.notes
  add column if not exists app_id uuid references public.applications (id) on delete cascade;

create unique index if not exists notes_app on public.notes (app_id) where app_id is not null;
