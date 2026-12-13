-- Sous-pages : une note peut être rangée dans une autre.
-- À exécuter une fois dans Supabase : SQL Editor > New query > Run.

alter table public.notes
  add column if not exists parent_id uuid references public.notes (id) on delete set null;

create index if not exists notes_parent on public.notes (parent_id);
