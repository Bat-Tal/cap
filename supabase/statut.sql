-- Statut d'une tâche : vide = à faire, 'doing' = en cours. À exécuter une fois dans Supabase.
alter table public.tasks add column if not exists status text check (status in ('doing'));
