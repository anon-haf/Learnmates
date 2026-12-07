alter table public.profiles
  add column if not exists support_ads_enabled boolean not null default false;
