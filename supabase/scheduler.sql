create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

select vault.create_secret(
  'https://algomedia-one.vercel.app/api/cron/publish',
  'algomedia-cron-url'
);

select vault.create_secret(
  'REPLACE-WITH-THE-CRON_SECRET-VALUE',
  'algomedia-cron-secret'
);

select cron.schedule(
  'algomedia-publish-due-posts',
  '* * * * *',
  $$
    select net.http_post(
      url := (
        select decrypted_secret
        from vault.decrypted_secrets
        where name = 'algomedia-cron-url'
        limit 1
      ),
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer ' || (
          select decrypted_secret
          from vault.decrypted_secrets
          where name = 'algomedia-cron-secret'
          limit 1
        )
      ),
      body := '{}'::jsonb,
      timeout_milliseconds := 300000
    );
  $$
);
