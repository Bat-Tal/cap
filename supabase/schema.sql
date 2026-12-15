-- Schéma du module to-do. À exécuter dans Supabase : SQL Editor > New query > Run.
-- Chaque ligne appartient à l'utilisateur connecté ; personne d'autre ne peut la lire ni la modifier.

create table if not exists public.tasks (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title       text not null check (length(trim(title)) > 0),
  domain      text not null default 'perso'
              check (domain in ('chomage', 'micro', 'candidatures', 'perso')),
  due         date,
  notes       text not null default '',
  done        boolean not null default false,
  done_at     timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists tasks_user_open_due on public.tasks (user_id, done, due);

alter table public.tasks enable row level security;

drop policy if exists "tasks: propriétaire uniquement" on public.tasks;
create policy "tasks: propriétaire uniquement" on public.tasks
  for all
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- updated_at tenu à jour par la base, pour la synchro entre appareils.
create or replace function public.touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists tasks_touch_updated_at on public.tasks;
create trigger tasks_touch_updated_at
  before update on public.tasks
  for each row execute function public.touch_updated_at();

-- ---------- Notes ----------

create table if not exists public.notes (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title       text not null default '',
  body        text not null default '',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

alter table public.notes enable row level security;

drop policy if exists "notes: propriétaire uniquement" on public.notes;
create policy "notes: propriétaire uniquement" on public.notes
  for all
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop trigger if exists notes_touch_updated_at on public.notes;
create trigger notes_touch_updated_at
  before update on public.notes
  for each row execute function public.touch_updated_at();

-- Une tâche peut être rattachée à une note. Si la note est supprimée, la tâche reste, détachée.
alter table public.tasks
  add column if not exists note_id uuid references public.notes (id) on delete set null;

create index if not exists tasks_note on public.tasks (note_id);
-- À exécuter une fois dans Supabase : SQL Editor > New query > Run.

-- 1. Droits : un utilisateur connecté peut lire et écrire dans les deux tables.
--    (La protection ligne par ligne déjà en place limite ensuite chacun à ses propres données.
--    Un visiteur non connecté n'a aucun droit.)
grant select, insert, update, delete on public.tasks, public.notes to authenticated;

-- 2. Temps réel : une modification faite sur un appareil est signalée aux autres.
do $$
begin
  alter publication supabase_realtime add table public.tasks;
exception when duplicate_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.notes;
exception when duplicate_object then null;
end $$;

-- Sous-pages : une note peut être rangée dans une autre.
-- À exécuter une fois dans Supabase : SQL Editor > New query > Run.

alter table public.notes
  add column if not exists parent_id uuid references public.notes (id) on delete set null;

create index if not exists notes_parent on public.notes (parent_id);

-- Rappels et notifications. À exécuter une fois dans Supabase : SQL Editor > New query > Run.

-- 1. Une tâche peut avoir une heure de rappel et se répéter.
alter table public.tasks
  add column if not exists remind_at   timestamptz,
  add column if not exists reminded_at timestamptz,
  add column if not exists repeat      text check (repeat in ('daily', 'weekly', 'monthly', 'yearly'));

create index if not exists tasks_to_remind on public.tasks (remind_at)
  where remind_at is not null and reminded_at is null and done = false;

-- 2. Les appareils abonnés aux notifications.
create table if not exists public.push_subscriptions (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  endpoint    text not null unique,
  p256dh      text not null,
  auth        text not null,
  created_at  timestamptz not null default now()
);

alter table public.push_subscriptions enable row level security;

drop policy if exists "abonnements: propriétaire uniquement" on public.push_subscriptions;
create policy "abonnements: propriétaire uniquement" on public.push_subscriptions
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- 3. Les réglages (heure du récap du matin).
create table if not exists public.user_settings (
  user_id      uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  digest_hour  smallint check (digest_hour between 0 and 23),
  last_digest  date
);

alter table public.user_settings enable row level security;

drop policy if exists "réglages: propriétaire uniquement" on public.user_settings;
create policy "réglages: propriétaire uniquement" on public.user_settings
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- 4. Droits : l'utilisateur connecté sur ses propres lignes, et la fonction d'envoi côté serveur.
grant select, insert, update, delete on public.push_subscriptions, public.user_settings to authenticated;
grant select, insert, update, delete
  on public.tasks, public.notes, public.push_subscriptions, public.user_settings to service_role;

-- Notes favorites, synchronisées entre appareils. À exécuter une fois dans Supabase.
alter table public.notes add column if not exists favorite boolean not null default false;

-- Statut d'une tâche : vide = à faire, 'doing' = en cours.
alter table public.tasks add column if not exists status text check (status in ('doing'));

-- Corbeille : une page supprimée garde sa ligne, avec la date de suppression.
alter table public.notes add column if not exists archived_at timestamptz;

-- Répétition toutes les 2 semaines. À exécuter une fois dans Supabase.
alter table public.tasks drop constraint if exists tasks_repeat_check;
alter table public.tasks add constraint tasks_repeat_check
  check (repeat in ('daily', 'weekly', 'biweekly', 'monthly', 'yearly'));

-- Agenda : rendez-vous rangés à part de la to-do. Voir agenda.sql.
alter table public.tasks add column if not exists kind text not null default 'task';
alter table public.tasks add column if not exists start_time text;
