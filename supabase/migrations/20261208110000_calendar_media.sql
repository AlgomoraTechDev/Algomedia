alter table public.instagram_accounts
  add column if not exists default_caption text not null default '';

alter table public.scheduled_posts
  alter column caption drop not null,
  alter column caption drop default,
  add column if not exists manually_scheduled boolean not null default false;

create table public.scheduled_post_media (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null
    references public.scheduled_posts(id) on delete cascade,
  account_id uuid not null
    references public.instagram_accounts(id) on delete cascade,
  drive_file_id text not null,
  media_name text not null,
  mime_type text not null,
  position smallint not null check (position between 0 and 9),
  size_bytes bigint not null default 0 check (size_bytes >= 0),
  storage_path text,
  instagram_container_id text,
  created_at timestamptz not null default now(),
  unique (post_id, drive_file_id),
  unique (post_id, position),
  unique (account_id, drive_file_id)
);

create index scheduled_post_media_post_idx
  on public.scheduled_post_media (post_id, position);

alter table public.scheduled_post_media enable row level security;

create policy "Users can view media for their scheduled posts"
  on public.scheduled_post_media for select
  using (
    exists (
      select 1
      from public.scheduled_posts post
      where post.id = scheduled_post_media.post_id
        and post.account_id = scheduled_post_media.account_id
        and post.user_id = auth.uid()
    )
  );

create policy "Users can add media to their scheduled posts"
  on public.scheduled_post_media for insert
  with check (
    exists (
      select 1
      from public.scheduled_posts post
      where post.id = scheduled_post_media.post_id
        and post.account_id = scheduled_post_media.account_id
        and post.user_id = auth.uid()
    )
  );

create policy "Users can update media for their scheduled posts"
  on public.scheduled_post_media for update
  using (
    exists (
      select 1
      from public.scheduled_posts post
      where post.id = scheduled_post_media.post_id
        and post.account_id = scheduled_post_media.account_id
        and post.user_id = auth.uid()
    )
  )
  with check (
    exists (
      select 1
      from public.scheduled_posts post
      where post.id = scheduled_post_media.post_id
        and post.account_id = scheduled_post_media.account_id
        and post.user_id = auth.uid()
    )
  );

create policy "Users can remove media from their scheduled posts"
  on public.scheduled_post_media for delete
  using (
    exists (
      select 1
      from public.scheduled_posts post
      where post.id = scheduled_post_media.post_id
        and post.account_id = scheduled_post_media.account_id
        and post.user_id = auth.uid()
    )
  );

grant select, insert, update, delete
  on public.scheduled_post_media to authenticated;

notify pgrst, 'reload schema';
