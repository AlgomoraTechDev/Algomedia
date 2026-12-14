create table if not exists public.product_render_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  payload jsonb not null,
  status text not null default 'queued'
    check (status in ('queued', 'processing', 'completed', 'failed')),
  claimed_at timestamptz,
  output_drive_file_id text,
  output_drive_file_name text,
  error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists product_render_jobs_queue_idx
  on public.product_render_jobs (created_at)
  where status = 'queued';

alter table public.product_render_jobs enable row level security;

drop policy if exists "Users can view their product render jobs"
  on public.product_render_jobs;

create policy "Users can view their product render jobs"
  on public.product_render_jobs for select
  using (auth.uid() = user_id);

grant select on public.product_render_jobs to authenticated;
revoke insert, update, delete on public.product_render_jobs from anon, authenticated;

create or replace function public.claim_product_render_job()
returns setof public.product_render_jobs
language sql
security definer
set search_path = ''
as $$
  with next_job as (
    select id
    from public.product_render_jobs
    where status = 'queued'
       or (status = 'processing' and claimed_at < now() - interval '3 minutes')
    order by created_at
    limit 1
    for update skip locked
  )
  update public.product_render_jobs job
  set status = 'processing',
      claimed_at = now(),
      updated_at = now(),
      error_message = null
  from next_job
  where job.id = next_job.id
  returning job.*;
$$;

revoke all on function public.claim_product_render_job() from public, anon, authenticated;
grant execute on function public.claim_product_render_job() to service_role;

notify pgrst, 'reload schema';
