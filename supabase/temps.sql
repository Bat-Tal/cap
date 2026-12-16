-- Suivi du temps. À exécuter une fois dans Supabase.
-- Trois tables : les projets, le temps saisi, et le choix de ce qui est facturé chaque mois.

-- 1. Les projets. « billable » : projet vendu, facturé par défaut. Sinon c'est du temps interne,
--    facturé seulement si on le décide au récap du mois.
create table if not exists public.time_projects (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name        text not null check (length(trim(name)) > 0),
  billable    boolean not null default true,
  day_rate    numeric(10, 2),                    -- prix d'une journée, vide tant qu'il n'est pas fixé
  archived    boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- 2. Le temps saisi, en heures (une journée = 8 heures).
--    « category » : le type d'action, pour le temps interne.
create table if not exists public.time_entries (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  day         date not null,
  project_id  uuid not null references public.time_projects (id) on delete cascade,
  category    text not null default ''
              check (category in ('', 'commercial', 'application', 'technique', 'vie')),
  hours       numeric(5, 2) not null check (hours > 0 and hours <= 24),
  note        text not null default '',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists time_entries_user_day on public.time_entries (user_id, day);

-- 3. Le choix du mois : telle ligne de l'analytique (projet + type d'action) est facturée ou non.
--    Sans ligne ici, c'est le réglage du projet qui s'applique.
create table if not exists public.time_billing (
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  month       text not null check (month ~ '^[0-9]{4}-[0-9]{2}$'),
  project_id  uuid not null references public.time_projects (id) on delete cascade,
  category    text not null default '',
  bill        boolean not null,
  primary key (user_id, month, project_id, category)
);

alter table public.time_projects enable row level security;
alter table public.time_entries enable row level security;
alter table public.time_billing enable row level security;

drop policy if exists "projets temps: propriétaire uniquement" on public.time_projects;
create policy "projets temps: propriétaire uniquement" on public.time_projects
  for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

drop policy if exists "temps: propriétaire uniquement" on public.time_entries;
create policy "temps: propriétaire uniquement" on public.time_entries
  for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

drop policy if exists "facturation temps: propriétaire uniquement" on public.time_billing;
create policy "facturation temps: propriétaire uniquement" on public.time_billing
  for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

drop trigger if exists time_projects_touch_updated_at on public.time_projects;
create trigger time_projects_touch_updated_at
  before update on public.time_projects
  for each row execute function public.touch_updated_at();

drop trigger if exists time_entries_touch_updated_at on public.time_entries;
create trigger time_entries_touch_updated_at
  before update on public.time_entries
  for each row execute function public.touch_updated_at();

grant select, insert, update, delete
  on public.time_projects, public.time_entries, public.time_billing to authenticated, service_role;

do $$
declare t text;
begin
  foreach t in array array['time_projects', 'time_entries', 'time_billing'] loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null;
    end;
  end loop;
end $$;
