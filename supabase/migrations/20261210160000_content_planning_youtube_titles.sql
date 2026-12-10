alter table public.youtube_accounts
  add column if not exists default_video_title_prefix text not null default '',
  add column if not exists next_video_title_number integer not null default 1
    check (next_video_title_number > 0);

alter table public.scheduled_posts
  add column if not exists content_story_file_id text,
  add column if not exists content_scene_id text;

alter table public.scheduled_youtube_posts
  add column if not exists content_story_file_id text,
  add column if not exists content_scene_id text;

create or replace function public.allocate_youtube_title_numbers(
  account_id_input uuid,
  count_input integer
)
returns table (title_prefix text, first_number integer)
language plpgsql
security definer
set search_path = ''
as $$
declare
  requested_count integer := greatest(1, least(coalesce(count_input, 1), 1000));
begin
  return query
  update public.youtube_accounts account
  set next_video_title_number = account.next_video_title_number + requested_count,
      updated_at = now()
  where account.id = account_id_input
    and account.user_id = auth.uid()
  returning
    account.default_video_title_prefix,
    account.next_video_title_number - requested_count;
end;
$$;

revoke all on function public.allocate_youtube_title_numbers(uuid, integer) from public;
grant execute on function public.allocate_youtube_title_numbers(uuid, integer) to authenticated;

notify pgrst, 'reload schema';
