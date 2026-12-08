create table public.youtube_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  youtube_channel_id text not null,
  title text not null,
  handle text,
  thumbnail_url text,
  drive_folder_id text,
  drive_folder_name text,
  schedule_times time[] not null default array['09:00']::time[],
  timezone text not null default 'Asia/Kolkata',
  default_description text not null default '',
  connected_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, youtube_channel_id)
);

alter table public.youtube_accounts enable row level security;

create policy "Users can view their YouTube accounts"
  on public.youtube_accounts for select
  using (auth.uid() = user_id);

create policy "Users can create their YouTube accounts"
  on public.youtube_accounts for insert
  with check (auth.uid() = user_id);

create policy "Users can update their YouTube accounts"
  on public.youtube_accounts for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create policy "Users can remove their YouTube accounts"
  on public.youtube_accounts for delete
  using (auth.uid() = user_id);

create table public.youtube_account_secrets (
  account_id uuid primary key references public.youtube_accounts(id) on delete cascade,
  refresh_token_encrypted text not null,
  updated_at timestamptz not null default now()
);

alter table public.youtube_account_secrets enable row level security;
revoke all on public.youtube_account_secrets from anon, authenticated;

create table public.scheduled_youtube_posts (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.youtube_accounts(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  drive_file_id text not null,
  video_name text not null,
  title text not null,
  description text,
  scheduled_at timestamptz not null,
  status text not null default 'queued'
    check (status in ('queued', 'processing', 'published', 'failed')),
  youtube_video_id text,
  upload_session_uri_encrypted text,
  attempts integer not null default 0,
  error_message text,
  claim_token uuid,
  claimed_at timestamptz,
  retry_after timestamptz,
  published_at timestamptz,
  manually_scheduled boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (account_id, drive_file_id)
);

create index scheduled_youtube_posts_due_idx
  on public.scheduled_youtube_posts (scheduled_at)
  where status = 'queued';

create index scheduled_youtube_posts_account_history_idx
  on public.scheduled_youtube_posts (account_id, created_at desc);

alter table public.scheduled_youtube_posts enable row level security;

create policy "Users can view their scheduled YouTube posts"
  on public.scheduled_youtube_posts for select
  using (auth.uid() = user_id);

create policy "Users can queue their own YouTube posts"
  on public.scheduled_youtube_posts for insert
  with check (
    auth.uid() = user_id
    and exists (
      select 1
      from public.youtube_accounts account
      where account.id = scheduled_youtube_posts.account_id
        and account.user_id = auth.uid()
    )
  );

create policy "Users can update their own YouTube posts"
  on public.scheduled_youtube_posts for update
  using (auth.uid() = user_id)
  with check (
    auth.uid() = user_id
    and exists (
      select 1
      from public.youtube_accounts account
      where account.id = scheduled_youtube_posts.account_id
        and account.user_id = auth.uid()
    )
  );

create policy "Users can delete their own YouTube posts"
  on public.scheduled_youtube_posts for delete
  using (auth.uid() = user_id);

create or replace function public.claim_due_youtube_posts(batch_size integer default 2)
returns table (post_id uuid, claim_id uuid)
language sql
security definer
set search_path = ''
as $$
  with due_posts as (
    select p.id
    from public.scheduled_youtube_posts p
    where (
        (p.status = 'queued' and p.scheduled_at <= now() + interval '24 hours')
        or (p.status = 'processing' and p.youtube_video_id is not null and p.retry_after <= now())
        or (
          p.status = 'processing'
          and p.youtube_video_id is null
          and (
            (p.claimed_at is null and coalesce(p.retry_after, now()) <= now())
            or p.claimed_at < now() - interval '10 minutes'
          )
        )
      )
      and (p.claimed_at is null or p.claimed_at < now() - interval '10 minutes')
    order by p.scheduled_at
    limit greatest(1, least(batch_size, 10))
    for update skip locked
  )
  update public.scheduled_youtube_posts p
  set status = 'processing',
      claim_token = gen_random_uuid(),
      claimed_at = now(),
      attempts = p.attempts + 1,
      updated_at = now()
  from due_posts
  where p.id = due_posts.id
  returning p.id, p.claim_token;
$$;

revoke all on function public.claim_due_youtube_posts(integer) from public;
grant execute on function public.claim_due_youtube_posts(integer) to service_role;

grant select, insert, update, delete on public.youtube_accounts to authenticated;
grant select, insert, update, delete on public.scheduled_youtube_posts to authenticated;

notify pgrst, 'reload schema';
