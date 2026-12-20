-- Every day at 10:17 UTC: stock the catalog from TMDB and IGDB.
select cron.schedule(
  'refresh-catalog-daily',
  '17 10 * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/refresh-catalog',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-token', (select decrypted_secret from vault.decrypted_secrets where name = 'catalog_cron_token')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 120000
  );
  $$
);

-- Half an hour later: move entries between Planned, Wishlist and Coming Soon by release date.
select cron.schedule('release-rules-daily', '47 10 * * *', $$ select private.apply_release_rules(); $$);
