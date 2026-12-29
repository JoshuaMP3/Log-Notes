# Log-Notes

Log Notes is a notebook-style tracker for the games, movies, books, manga and anime you play, watch and read. You log titles, score and review them, and set yearly goals. It runs on Supabase, so anyone can sign up and keep their own notebook.

## What's here

| Path | What it is |
|---|---|
| `supabase/migrations/` | The database, in the order it was built: tables, access rules, the catalog refresh setup and its schedule. |
| `web/` | The website: one page (`index.html`) plus the Supabase library and its settings (`config.js`). No build step. |
| `supabase/functions/refresh-catalog/` | The daily job that stocks the shared catalog with movies and TV shows (TMDB) and games (IGDB), and checks shows and anime for new episodes. |
| `supabase/functions/lookup/` | Finds titles on TMDB, IGDB, AniList or Open Library while someone types in the Log It window (`suggest.ts`), tells what a title is about (`about.ts`) and where to watch it (`watch.ts`). Imports use it too, to match many titles at once (`batch.ts`). |
| `supabase/functions/paperback/` | What the Paperback extension talks to: finds manga, adds the chapters someone reads and saves changes made in Paperback. It checks the person's key itself, so it's deployed with `verify_jwt` off. It shares `suggest.ts` and `sources.ts` with `lookup`, so deploy it again when those change. |
| `paperback/` | The Log Notes extension for Paperback, a manga reader for iPhone and iPad. See Paperback below. |
| `supabase/functions/login/` | Logs someone in with their username: it finds the account's email, checks the password, and never sends the email back. Deployed with `verify_jwt` off, because people aren't logged in yet when they use it. |

## The website

`web/index.html` is the Log Notes page: Home, Library, Reviews, Goals, the title page, Log a title, the saving animation and the profile. It also holds the front page and the sign-up, log-in, guest, check-your-email and reset-password screens. Everything is saved in Supabase; each person sees only their own notebook, plus public logs someone shares with them.

- **The front page** (`front.js`, `front.css`) is what people see when they aren't logged in. Its covers, ribbon and picks work without an account, and nothing tapped there is saved. `#login`, `#signup`, `#guest` and `#forgot` open those screens directly.
- **Help, privacy, terms and page not found** are plain pages of their own (`help.html`, `privacy.html`, `terms.html`, `404.html`) that share `pages.css` and `pages.js`. The Help form needs no log-in: `send_message()` saves it in the `feedback` table with the email to write back to (3 an hour for one email, 50 a day for the whole site).
- **Changing the terms or the privacy notice**: change the date at the top of the page, and `TERMS` in `app.js` to match. That date is saved with each account that ticks the box, so it's clear which version they accepted. If the site starts keeping something new, or uses a new outside service, add it to `privacy.html`.
- **Usernames** are letters, numbers and underscores, and one name is one person's, whatever the capitals. `name_in_use()` says whether a name is taken, private and guest logs included, but not whose it is; the sign-up page and the account window ask it while someone types, and again when they press the button. A new account gets its name when the email is confirmed. Changing a username changes the link of a public log, and the old name is free for someone else.
- **The account window** (Settings) changes the username, email and password, logs out (this device, or all of them; Supabase calls these `local` and `global`), and deletes the account through `delete_my_account()`. Deleting removes the log for good. Titles that person added to the catalog and notes they sent stay, without their name.
- **The link picture** (`share-card.png`) is what shows when someone shares any link to the site, public logs too: GitHub Pages can't make one per person.
- **Covers** come from the cover link stored with each title (from the site the title was found on, or a link someone pastes). Picture uploads are turned off, so covers use no Supabase storage.
- **The title drop-down** in the Log It window lists only the picked medium. It shows catalog matches first, then asks the `lookup` Edge Function for more, best known first. It waits for a pause in typing, and keeps answers until the page is closed. AniList only searches titles, so `animeBy()` splits off an author typed after a manga or anime title. Picking a title that's already in the catalog links to it; a title from outside is added to the catalog when it's logged. Guests only see catalog titles.
- **Unsaved text**: a window with `data-keep` on its form asks before it closes with changes in it, and `draft.js` keeps a copy in the browser (`ln-draft`) in case the page reloads. The copy goes when the window is saved or discarded, when the person logs out, or after 30 days. A new window for writing needs a `data-keep` name, a line in `openKept()` and `LNDraft.forget()` once it has saved.
- **First-time tour**: `tour.js` and `tour.css`. Someone whose log is empty is asked once in each browser (`ln-tour`); it never starts by itself, and “Tour” in Settings starts it again. The page under it is the real one. For an empty log, `rebuild()` swaps in the example titles from `tour.js`, which are never saved.
- **Search** opens from the round button or the `/` key, and looks through the whole log in the browser: `findIn()` in `app.js`. Accents, capitals and punctuation don't matter ("assassins creed" finds "Assassin's Creed"), in the catalog too (`looseTitle()`), and the Library's own search box uses the same rules. What fits outside the picked medium, status and filters comes under "Elsewhere in your library", because the medium stays picked between visits. Titles from the catalog that aren't in the log come in under those (`searchAll()`).
- **Title pages**: every title in the catalog has one. A title that isn't in the log goes by `new:` and its title id where an entry's id would be (`pageOf()`, `newHTML()`, `#title/<id>` in the address), and turns into the usual page once it's logged. What a title is about comes from `title_details`, or from the `lookup` function (`about.ts`) when nobody has opened the title in the last 30 days.
- **Browse** is the Library's second tab (`#browse`, `renderBrowse()`): shelves until something is picked, then one grid with 48 titles at a time. `catalog_choices()` in the database says which genres and decades there are.
- **The full history** (`#history`, from Home or the profile) lists everything `logEvents(all, true)` finds, by month. An import is one line, titles keep their old dates, and finishes with only a year come last in that year.
- **Lists** are the Library's third tab (`#lists`, `#list/<id>`): `renderLists()` and `listDialog()` in `app.js`. A list keeps title ids in order, only from titles in the person's own log. It is private until shared, and `shared_log()` gives the public page only the shared ones. A title that is no longer in the log stays on the list but isn't shown, so it comes back when the title does.
- **Margin notes** are short lines about a title, each with the date and where the person was: a table of their own (`margin_notes`), `linesHTML()` on the title page, "Add a line" after a step on Home (`openJot()`), and one optional field in Log It, Update and Set episode (`lineField()`). `placeOf()` writes the place for the margin ("41%", "S2 E5", "Start"), and it's saved as text, so it stays what it was. What's typed in one box follows to the others until it's saved (`typed`). A removed line has Undo for 20 seconds, but no copy in the `removed` table. `entries.notes`, where the one note per title used to be, is only a way in now: whatever is written there (an import, an old backup) turns into a line with no date.
- **Undo**: titles, reviews, goals and lists go through `remove_from_log()`, which keeps a copy in the `removed` table, and `put_back()` restores it. Both run as the person calling them. Copies are deleted after 30 days (a daily job), or when the account goes. A table that should be restorable has to be in the list inside `put_back()`.
- **Spoilers**: a review or a margin note can be marked (`entries.review_spoilers`, `margin_notes.spoilers`). The public page then leaves the words out and shows bars until the visitor asks for them: `saidHTML()` in `app.js`. The recap never quotes a marked review.
- **The Library's filters** for genre, year and score are in `NARROW` in `app.js`. The catalogs name genres differently, so `SAME_GENRE` says which names count as one.
- **Page names** in the browser's tab come from `namePage()`.
- **The yearly recap** opens on December 31, with a note on Home until the end of January. `recap.js` draws the card as one picture, so the saved or shared copy matches the page. Covers from sites that don't allow copying show on the page, but the saved picture uses the title instead.
- **Light or dark** is chosen in the Settings window and kept in the browser (`look.js`). The dark colors are in `dark.css`. Use the color variables in new styles, so they work in both.
- **Cloth, Paper and Print** are looks for the whole site, picked in the Settings window and saved with the account (`look` and `cloth` in `profiles.page_style`). `look.js` puts the choice on the page as `data-look` and keeps a copy in the browser, so the next visit opens in it; `looks.css` and `web/textures/` do the rest. Each comes in six colors (`COLORS` in `look.js`); its first one is written out in `looks.css`, and `data-dyed` marks the others. Nobody gets a look without choosing it, and the log-in pages and public pages always keep the standard look. With one on, `paintTint()` fills the space behind an open title with a blurred copy of its cover, so no cover's colors have to be read or stored.
- **Small movements** are in `motion.js`: a cover travels to its title page and back, a title slides from Up next to the desk, new goal squares are colored in, a new cloth spreads, and new favorites get taped down. Each answers a tap, takes about half a second and never holds up the next one. None run when the device asks for less motion. Which goal squares were already shown is kept in the browser (`ln-goals`).
- **Downloading a log** is in the Settings window on the profile. `download.js` makes a spreadsheet or a full backup in the browser. The backup's `version` number says what shape it has; raise it if that changes.
- **Next episodes**: "Coming soon" on Home mixes the titles someone waits for with the next episode of each show they've caught up on (`comingUp()`): six rows by date, at most three of them episodes. The date is in `titles.next_episode`, which the daily job keeps up to date. A show or an anime that was just added brings its own from the `lookup` function. TMDB gives a day, AniList the exact moment, so an anime's day depends on where someone lives.
- **Where to watch** (movies and TV from TMDB): `watchHTML()` shows what `title_watch` has for the title in someone's country. The `lookup` function (`watch.ts`) asks TMDB when the answer is missing or older than three days, and gives each service one name whichever plan it is ("Netflix Standard with Ads" is Netflix). TMDB has the data from JustWatch and requires JustWatch to be named with it. The country and services someone picks are in `profiles.country` and `profiles.services`, and `shared_log()` leaves them out. Until they pick, the country is the one their browser is set to.
- **The second time**: "Rewatch", "Reread" or "Replay" on a finished title (`againDialog()`) adds a row to the `replays` table, whatever the medium calls it: `againWords()` has the words. `newestScore()` takes the latest score by date. `finishes()` gives back everything finished, second times included, for the goals, Home, the full history and the recap. The backlog and its goals only count the first time, and `goals.count_repeats` leaves them out of one goal.
- **Stats** (`#stats`, from "By the numbers" on the profile): `renderStats()` counts everything `finishes()` gives back, for all time or one year, and for one medium or all of them. The bars are plain HTML in the medium colors (`mcol()`), always stacked in the order of `STACK`, because the ones that look alike shouldn't touch. Every bar says its numbers in words for screen readers. `comeBackTo()` finds makers with at least two finished titles.
- **Ribbons** on covers (Home and Library) come from `ribbonCover()` in `app.js`. A ribbon shows how far along an In Progress or On Hold title is, and only when the total is known.
- **A page of your own**: the profile and the public page share a card with up to four favorites (`profiles.favorites`, title ids in order) on the tape, paper and stamp someone picks in Edit profile (`profiles.page_style`). `PAGE` in `app.js` lists the choices; the first of each is the standard one. The profile shows Top rated until there are favorites, then only the favorites; the first ones are suggested from the top rated titles.
- **Milestones** beside the Home log come from `milestones()`: round numbers of titles finished in a year, and the year's first 10/10. There are no streaks, on purpose.
- **TV shows** are one title each, however many seasons they have. `titles.seasons` holds how many episodes each season has (`[9, 10]`), `aired` how many are out, and `ended` whether the show is over. Someone's progress counts every episode since the first one, and the page turns it into "Season 2, Ep. 5 of 10". Reaching the newest episode of a show that's still running makes it Caught Up; only a show that has ended can be finished that way. When TMDB corrects how many episodes an old season has, `save_show()` in the database moves everyone's number along, so they stay on the same episode. Specials don't count. Anime is left out of TV searches because AniList has it, under Anime. A show added by hand has no seasons and works like any other title with a number of episodes.
- **Bringing in a log** is in the same window. `import.js` reads a Goodreads, Letterboxd or MyAnimeList export, or a Log Notes backup, in the browser; the file is never uploaded. Only what's needed to find each title goes to the `lookup` function. What's already in the log is never changed. Letterboxd keeps scores, reviews and watch dates in separate files, so a finished movie that's already in the log gets only the parts still missing, whichever file comes first; Undo blanks those parts again. Every title an import adds carries its `import_id`, which is how Undo removes it, and `imported_at`, which keeps it out of Latest in the log and backlog goals. Guests need an account first, because they can't add titles to the catalog.
- **The backlog** is what's Planned, In Progress or On Hold (`inBacklog()` in `app.js`); the wishlist, titles that aren't out yet and shows someone is caught up with don't count. Home has a meter: how many are waiting, and how many were finished this month (`backlogNow()`). It says "The pile is shrinking" only when more left the backlog this month than joined it, and never says the opposite.
- **The nudge** on Home (`pickNudge()`) asks about one title at a time: on the desk for 30 days, untouched for a week, and at most one new title a week. "Not now" rests that title for a month, remembered in the browser as `ln-later`.
- **"Cleared"** is a stamp and a line on Home's desk when someone finishes a title there. It goes when they leave Home, so a finished cover never keeps a stamp.
- **What's next?** on Home asks how much time someone has and what they're in the mood for, then deals a card: titles to carry on with, titles from Up next, and one or two they haven't logged. Titles in Up next on Home also have their own Start button, which does the same as Start it on the card. `fitsTime()` in `app.js` says what fits an evening, a weekend or longer. `freshPicks()` finds the new ones in the shared catalog, by series, maker and genres of the titles this person liked. The order of Up next is saved by the `save_queue()` database function.
- **Sharing a log**: `?log=name` shows someone's public log, read only and without logging in. It comes from the `shared_log()` database function, which leaves out goals, target prices, stores and copies, and includes notes only if the person allows it. A private log and a name nobody uses give the same answer. To show something new on that page, add it to the function.
- **Notes to whoever runs the site**: "Leave a note" (Settings and the bottom of every page) and "Something wrong?" (under the cover on a title page) go to the `feedback` table through `send_feedback()`. Guests can send too. The function checks what was sent and how often: 5 an hour and 20 a day for one person, 300 a day for the whole site. The site can't read notes back. To read them, open **Table Editor > feedback** in Supabase; `done` is there to tick off, and `reply_to` is the email of someone who wrote from the Help page.
- **Paperback**: `#paperback` opens the window that makes a key and shows the latest chapters (`paperbackDialog()`). Its row in Settings waits behind `PAPERBACK_ROW` in `app.js` until the extension has been tried on a phone; the privacy notice and the Help page need a line about it when that's turned on. A key is shown once and kept only as a hash (`paperback_keys`), and opens nothing but the manga in one log. The rules for what a chapter does to the log are in `paperback_read()`: progress only goes up, and finished or dropped titles stay as they are. The extension's code is in `paperback/src/LogNotes`. After a change, raise the version in `pbconfig.ts` and run `npm ci && npm run check && npm run build` in `paperback/` (Node 24). That puts the built files in `web/paperback/`, which is the address people add in Paperback. Keep `@paperback/types` and `@paperback/toolchain` on the same version.
- `web/phone.css`: the phone layout (screens up to 700px wide). Pieces marked `ph-only` in `app.js` show only there.
- `web/bar.css`: the menu bar at the bottom on phones. Icons on one strip of the look's material, with a paper tab that pulls up behind the open page's icon. The names stay in the markup for screen readers.
- `web/top.css`: the strip at the top on phones. It goes away while someone scrolls down and comes back when they scroll up, with the page's name on it (`watchTop()` in `app.js`). The menu bar sits inside the same header, so never put a transform or filter on `header.top`.
- `web/profile.css`: the profile on phones, its tab in the menu bar, and the ways to Goals there (a flag at the top of every page, a row on the profile, a link on Home). The paper someone picked runs edge to edge behind their name, then come four icons, the count of each medium on one line, and the rest. Wider screens keep the framed nameplate from `index.html`.
- `web/buttons.css`: the action buttons. Log It is always violet, like the logo; with Cloth, Paper or Print the others are a patch, a cut card or a block of ink in the color picked for that look.
- `web/card.css`: the Log It window, drawn as an index card (`form.lcard`). Update progress, Finish and Set episode are the same card for one title (`.ucard`, with `cardTop()` in `app.js`). The card that comes out of the button is the form itself: `pullCard()` and `tuckCard()` in `app.js`.
- `config.js` holds the project URL and the *publishable* key. That key is meant to be public; the row-level security rules decide what each person can read or change.

### Putting it online (GitHub Pages)

The workflow in `.github/workflows/pages.yml` publishes the `web` folder every time it changes on `main`.

1. Once: in the repository's **Settings → Pages**, set **Source** to **GitHub Actions**.
2. The site is at **https://joshuamp3.github.io/Log-Notes/**. Each publish shows under the **Actions** tab.
3. In Supabase, go to **Authentication → URL Configuration**. Set **Site URL** to that address and add it under **Redirect URLs**. The confirmation and password-reset emails send people back there.

To try it on your own computer, serve the `web` folder (for example `python3 -m http.server -d web 8000`) and add `http://localhost:8000` to the Redirect URLs.

## The database

- **profiles**: one notebook per person, public or private. Also the favorites and the look of their page. A sign-up that includes a `username` gets a notebook automatically once the email is confirmed.
- **titles**: the shared catalog everyone logs from, with covers, release dates, creators, genres and length.
- **entries**: a person's log of a title: status, progress (for games, a percentage or hours played), dates, score, review and tags.
- **margin_notes**: the dated lines someone writes about a title. See Margin notes above.
- **entry_private**: private fields (the target price for wishlist items), visible only to their owner.
- **title_details**: what a title is about, its main cast or what it plays on. Filled in when someone opens the title's page. See Title pages above.
- **title_watch**: which services have a movie or show in one country, kept for a few days. See Where to watch above.
- **replays** and **goals**: rewatches, rereads and replays, each with its own date, score and words (see The second time below), and yearly goals. The page does the counting, not the database: `goalStats()` in `app.js` for every goal, and `backlogGoal()` for Oldest first, One a month, Finish the series and Quick wins. Finish the series keeps the series name in `details`.
- **removed**: copies of what people removed, for 30 days. See Undo above.
- **lists**: lists of titles from someone's own log, in order. See Lists above.
- **settings**: the option lists the site uses (statuses, formats, tags, stores, status labels per medium).
- **paperback_keys** and **paperback_reads**: the key someone gave Paperback, as a hash, and the latest chapters it sent for each manga. Closed to the site: only the `paperback_…()` functions use them.
- **catalog_sync_runs**: a log of each catalog refresh.
- **feedback**: notes and title reports people sent, with the name of their log. Closed to the site: only `send_feedback()` and `send_message()` write here.

Row-level security is on for every table. Anyone can read the catalog. People can read and change only their own notebook; a public one is opened through `shared_log()`.

## The daily jobs

These jobs run on Supabase Cron:

- **10:17 UTC, refresh-catalog:** adds up to 40 movies and 40 TV shows from TMDB and up to 100 games from IGDB, moving further down the popular lists each day and skipping titles already in the catalog. It then asks TMDB about up to 120 shows, starting with the running ones that are in someone's log, and saves how many episodes each has now. It also re-checks release dates for titles that aren't out yet, and saves how popular every title but the books is right now (`titles.popularity` and `titles.popular_rank`) for the Browse page. AniList's answer about that also says when the next episode of an anime is out. AniList forbids collecting its data in bulk, so it's only asked about anime and manga that people have added, never for new ones to stock. Last, it deletes descriptions that are five months old: TMDB lets its data be kept for six, and the next visitor brings a new one.
- **10:47 UTC, release rules:** Planned or Wishlist titles with a future release date move to Coming Soon. On release day, Coming Soon moves to Planned if owned, otherwise Wishlist.
- **11:23 UTC, delete-old-guests:** deletes guest logs nobody has opened for 30 days.
- **11:33 UTC, delete-old-removed:** deletes copies of removed things after 30 days.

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
