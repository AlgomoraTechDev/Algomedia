alter table public.youtube_accounts
  add column if not exists default_made_for_kids boolean,
  add column if not exists default_tags text[] not null default '{}',
  add column if not exists default_category_id text not null default '22';

alter table public.scheduled_youtube_posts
  add column if not exists tags text[] not null default '{}',
  add column if not exists category_id text not null default '22';

notify pgrst, 'reload schema';
