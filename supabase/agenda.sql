-- Agenda : un rendez-vous est une ligne de « tasks » de type « rdv », avec une heure.
-- À exécuter une fois dans Supabase.
alter table public.tasks add column if not exists kind text not null default 'task';
alter table public.tasks add column if not exists start_time text;
alter table public.tasks drop constraint if exists tasks_kind_check;
alter table public.tasks add constraint tasks_kind_check check (kind in ('task', 'rdv'));
alter table public.tasks drop constraint if exists tasks_start_time_check;
alter table public.tasks add constraint tasks_start_time_check
  check (start_time is null or start_time ~ '^[0-2][0-9]:[0-5][0-9]$');
