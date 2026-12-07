create extension if not exists pgcrypto;

create table public.drive_connections (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text,
  refresh_token_encrypted text not null,
  connected_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.drive_connections enable row level security;

create table public.instagram_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  instagram_user_id text not null,
  username text not null,
  page_id text not null,
  drive_folder_id text,
  drive_folder_name text,
  schedule_times time[] not null default array['09:00']::time[],
  timezone text not null default 'Asia/Kolkata',
  connected_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, instagram_user_id)
);

alter table public.instagram_accounts enable row level security;

create policy "Users can view their Instagram accounts"
  on public.instagram_accounts for select
  using (auth.uid() = user_id);

create policy "Users can create their Instagram accounts"
  on public.instagram_accounts for insert
  with check (auth.uid() = user_id);

create policy "Users can update their Instagram accounts"
  on public.instagram_accounts for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create policy "Users can remove their Instagram accounts"
  on public.instagram_accounts for delete
  using (auth.uid() = user_id);

create table public.instagram_account_secrets (
  account_id uuid primary key
    references public.instagram_accounts(id) on delete cascade,
  page_access_token_encrypted text not null,
  expires_at timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.instagram_account_secrets enable row level security;

create table public.scheduled_posts (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null
    references public.instagram_accounts(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  drive_file_id text not null,
  video_name text not null,
  caption text not null default '',
  scheduled_at timestamptz not null,
  status text not null default 'queued'
    check (status in ('queued', 'processing', 'published', 'failed')),
  attempts integer not null default 0,
  error_message text,
  claim_token uuid,
  claimed_at timestamptz,
  retry_after timestamptz,
  container_id text,
  instagram_media_id text,
  media_storage_path text,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (account_id, drive_file_id)
);

create index scheduled_posts_due_idx
  on public.scheduled_posts (scheduled_at)
  where status = 'queued';

create index scheduled_posts_account_history_idx
  on public.scheduled_posts (account_id, created_at desc);

alter table public.scheduled_posts enable row level security;

create policy "Users can view their scheduled posts"
  on public.scheduled_posts for select
  using (auth.uid() = user_id);

create policy "Users can queue their own posts"
  on public.scheduled_posts for insert
  with check (
    auth.uid() = user_id
    and exists (
      select 1
      from public.instagram_accounts account
      where account.id = scheduled_posts.account_id
        and account.user_id = auth.uid()
    )
  );

create policy "Users can update their own posts"
  on public.scheduled_posts for update
  using (auth.uid() = user_id)
  with check (
    auth.uid() = user_id
    and exists (
      select 1
      from public.instagram_accounts account
      where account.id = scheduled_posts.account_id
        and account.user_id = auth.uid()
    )
  );

create policy "Users can delete their own posts"
  on public.scheduled_posts for delete
  using (auth.uid() = user_id);

create or replace function public.claim_due_instagram_posts(batch_size integer default 5)
returns table (post_id uuid, claim_id uuid)
language sql
security definer
set search_path = ''
as $$
  with due_posts as (
    select p.id
    from public.scheduled_posts p
    where (
        (p.status = 'queued' and p.scheduled_at <= now())
        or (
          p.status = 'processing'
          and p.container_id is not null
          and p.retry_after <= now()
        )
        or (
          p.status = 'processing'
          and p.container_id is null
          and p.claimed_at < now() - interval '10 minutes'
        )
      )
      and (p.claimed_at is null or p.claimed_at < now() - interval '10 minutes')
    order by p.scheduled_at
    limit greatest(1, least(batch_size, 20))
    for update skip locked
  )
  update public.scheduled_posts p
  set status = 'processing',
      claim_token = gen_random_uuid(),
      claimed_at = now(),
      attempts = p.attempts + 1,
      updated_at = now()
  from due_posts
  where p.id = due_posts.id
  returning p.id, p.claim_token;
$$;

revoke all on function public.claim_due_instagram_posts(integer) from public;
grant execute on function public.claim_due_instagram_posts(integer) to service_role;

grant select, insert, update, delete on public.instagram_accounts to authenticated;
grant select, insert, update, delete on public.scheduled_posts to authenticated;

revoke all on public.drive_connections from anon, authenticated;
revoke all on public.instagram_account_secrets from anon, authenticated;

insert into storage.buckets (id, name, public, file_size_limit)
values ('instagram-media', 'instagram-media', false, 524288000)
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit;

