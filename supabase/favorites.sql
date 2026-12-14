-- Notes favorites, synchronisées entre appareils. À exécuter une fois dans Supabase.
alter table public.notes add column if not exists favorite boolean not null default false;
