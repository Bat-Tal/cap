-- Planification de l'envoi des rappels. À exécuter une fois, après rappels.sql
-- et après la création de la fonction send-reminders.

-- 1. Table privée des secrets du serveur : aucun accès depuis l'app, même connecté.
create table if not exists public.app_secrets (
  name   text primary key,
  value  text not null
);
alter table public.app_secrets enable row level security;
revoke all on public.app_secrets from anon, authenticated;
grant select, insert, update on public.app_secrets to service_role;

-- 2. Le secret du planificateur est tiré au hasard par la base elle-même.
insert into public.app_secrets (name, value)
values ('cron_secret', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''))
on conflict (name) do nothing;

-- 3. Chaque minute, la base appelle la fonction d'envoi en présentant ce secret.
create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.unschedule('cap-rappels') where exists (select 1 from cron.job where jobname = 'cap-rappels');

select cron.schedule('cap-rappels', '* * * * *', $job$
  select net.http_post(
    url := 'https://sadasozsdovvztalrlrl.supabase.co/functions/v1/send-reminders',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select value from public.app_secrets where name = 'cron_secret')
    ),
    body := '{}'::jsonb
  );
$job$);
