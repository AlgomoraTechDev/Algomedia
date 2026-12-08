alter table public.scheduled_youtube_posts
  add column if not exists playlist_id text,
  add column if not exists playlist_title text,
  add column if not exists playlist_item_id text,
  add column if not exists made_for_kids boolean;

notify pgrst, 'reload schema';
