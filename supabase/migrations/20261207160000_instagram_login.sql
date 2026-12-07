alter table public.instagram_accounts
  alter column page_id drop not null;

alter table public.instagram_accounts
  add column if not exists business_id text;

alter table public.instagram_accounts
  add column if not exists login_config_id text;

alter table public.instagram_account_secrets
  alter column page_access_token_encrypted drop not null;

alter table public.instagram_account_secrets
  add column if not exists instagram_access_token_encrypted text;

notify pgrst, 'reload schema';
