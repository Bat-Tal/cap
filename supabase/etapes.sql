-- Date de passage à chaque étape d'une candidature. À exécuter une fois dans Supabase.
-- stage_dates : { "spotted": "2026-12-10T…", "kept": "…", … }. La base la tient à jour toute seule,
-- que le changement vienne de l'app ou de l'agent de veille.

alter table public.applications add column if not exists stage_dates jsonb not null default '{}'::jsonb;

create or replace function public.stamp_stage() returns trigger
language plpgsql set search_path = '' as $$
declare
  ordre constant text[] := array['spotted', 'kept', 'ready', 'sent', 'followup', 'interview', 'offer'];
  rang  int := array_position(ordre, new.stage);
  etape text;
begin
  if tg_op = 'INSERT' then
    -- Le jour où l'offre entre dans l'app est aussi celui où elle a été repérée.
    new.stage_dates := jsonb_build_object('spotted', now(), new.stage, now());
  elsif new.stage is distinct from old.stage then
    new.stage_dates := coalesce(old.stage_dates, '{}'::jsonb);
    -- Retour en arrière : les étapes d'après ne sont plus faites, leur date s'efface.
    foreach etape in array ordre[rang + 1:] loop
      new.stage_dates := new.stage_dates - etape;
    end loop;
    new.stage_dates := new.stage_dates || jsonb_build_object(new.stage, now());
  else
    new.stage_dates := old.stage_dates;
  end if;
  return new;
end $$;

drop trigger if exists applications_stamp_stage on public.applications;
create trigger applications_stamp_stage
  before insert or update on public.applications
  for each row execute function public.stamp_stage();

-- Reprise de l'existant : on connaît le jour d'entrée dans l'app et celui de l'étape en cours.
-- Les étapes intermédiaires déjà franchies restent sans date.
alter table public.applications disable trigger applications_stamp_stage;
update public.applications
  set stage_dates = jsonb_build_object('spotted', created_at) || jsonb_build_object(stage, case when stage = 'spotted' then created_at else stage_at end)
  where stage_dates = '{}'::jsonb;
alter table public.applications enable trigger applications_stamp_stage;
