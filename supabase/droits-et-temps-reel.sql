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
