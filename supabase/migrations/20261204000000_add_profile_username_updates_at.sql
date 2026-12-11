alter table public.profiles
  add column if not exists updates_at timestamptz;
