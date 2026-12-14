-- Corbeille : une page supprimée garde sa ligne, avec la date de suppression.
alter table public.notes add column if not exists archived_at timestamptz;
