# Log-Notes

Log Notes is a notebook-style tracker for the games, movies, books, manga and anime you play, watch and read. You log titles, score and review them, and set yearly goals. It is moving from a Google Sheet backend to Supabase so anyone can sign up and keep their own notebook.

## What's here

| Path | What it is |
|---|---|
| `supabase/migrations/` | The database, in the order it was built: tables, access rules, the catalog refresh setup and its schedule. |
| `supabase/functions/refresh-catalog/` | The daily job that stocks the shared catalog with movies (TMDB) and games (IGDB). |

## The database

- **profiles**: one notebook per person, public or private. A sign-up that includes a `username` gets a notebook automatically.
- **titles**: the shared catalog everyone logs from, with covers, release dates, creators, genres and length.
- **entries**: a person's log of a title: status, progress, dates, score, review, tags and notes.
- **entry_private**: private fields (the target price for wishlist items), visible only to their owner.
- **replays** and **goals**: replay runs with updated scores, and yearly goals.
- **settings**: the option lists the site uses (statuses, formats, tags, stores, status labels per medium).
- **catalog_sync_runs**: a log of each catalog refresh.

Row-level security is on for every table. Anyone can read the catalog and public notebooks; people can only change their own.

## The daily jobs

Two jobs run on Supabase Cron:

- **10:17 UTC, refresh-catalog:** adds up to 40 movies from TMDB and up to 100 games from IGDB, moving further down the popular lists each day and skipping titles already in the catalog. It also re-checks release dates for titles that aren't out yet.
- **10:47 UTC, release rules:** Planned or Wishlist titles with a future release date move to Coming Soon. On release day, Coming Soon moves to Planned if owned, otherwise Wishlist.

Only the scheduler can start the refresh: it sends a token kept in Supabase Vault.

### Keys it needs

Add these in the Supabase dashboard under **Edge Functions → Secrets**. Never commit them.

| Name | Where it comes from |
|---|---|
| `TMDB_API_KEY` | themoviedb.org account settings (or `TMDB_READ_TOKEN` for the v4 read token) |
| `TWITCH_CLIENT_ID` | dev.twitch.tv console, after registering an application |
| `TWITCH_CLIENT_SECRET` | the same application's **New Secret** button |

A part whose keys are missing is skipped, not failed.

This product uses the TMDB API but is not endorsed or certified by TMDB.
