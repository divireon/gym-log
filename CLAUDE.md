# Gym Log — notes for Claude

Personal, single-user, phone-first workout tracker (PWA). Built with the owner in Claude Code over
several sessions; this file carries that context to any new session or computer. **The repo is
public: never put secrets, emails or other personal details in committed files.**

Live app: https://divireon.github.io/gym-log/ (GitHub Pages from `main`, folder `/`).
The owner uses it as an installed home-screen app on an iPhone 18 Pro and syncs with a desktop browser.

## Stack and files

Vanilla JS ES modules, no build step, no dependencies. Dark UI, compact. Default look is OLED pure black + teal (the owner's pick), changeable in Settings → Look (v1.35.0):
8 accents (`ACCENTS`) and 3 backgrounds (`BGS`: pure black, charcoal, tinted) in `// ---------- theme ----------`;
`applyTheme()` (called from `render`, skipped in demo mode) sets CSS variables on `<html>`, saves them in localStorage
`gym.theme`, and an inline script in index.html applies them before first paint. Accents that clash with a fixed color
swap it (blue → runs teal, orange → burn rose, violet → protein pink, red → deeper danger, gold → PRs silver).
Never hard-code theme colors in CSS: use the variables (`--accent-rgb`, `--gold-rgb`, `--bg-rgb`, `--sheet-*`, `--rest-bg`, `--danger-fill` for solid red buttons, ...). Each background brings its own greys (`--muted`, `--faint`, `--sheet-muted`, `--sheet-faint`), so small text stays readable in all 24 looks (at least 4:1).
Look since v1.30.0: iOS "Liquid Glass" style. Floating glass pill tab bar with four tabs (Workout, Nutrition, Progress, History) and a gliding highlight; Settings is a screen (`open('settings')` / `openSettings()`) reached from the gear at the top right of the Workout page and next to Pause in a running workout (owner's wish, v1.33.0)
(`renderTabbar`, drawn once and kept; shrinks while scrolling down via `onScroll`), large titles with a small
glass title bar (`#navbar`) once they scroll away, capsule buttons, rounder cards (`--r: 16px`), glass sheets
with a grabber (drag down to close; a lifeless copy slides away on close: `sheetGhost`). Motion copies the
owner's other app, divireon/isabella: `--spring` / `--smooth` linear() curves, `move()` helper, screens rise in
with a stagger (`#app.in`, `--off` keeps redraws from replaying it), open/back slide sideways, new rows ease in,
springy press feedback, ✓ pops (`popSel`).
Gotchas: `.top` is also a sheet layout class (`.sheet.top`), so page-header styles must stay scoped to `header.top`.
`#app` has `overflow-x: clip` so sideways screen slides never widen the page; pinned header bars only fade.
Panels that redraw their own HTML must start it with `sheetGrab()` to keep the pull handle. Opening a panel clears an older toast (one with Undo moves to the top instead).
Navigation: `go` / `open` / `back(n)` change the screen at once and `syncHistory()` makes the browser history follow; `popstate` is only for the user's own swipe back. Toasts sit at the
bottom above the tab bar / rest timer (above the keyboard when it's up). To test iPhone layout in the preview,
override `--safe-t: 62px; --safe-b: 34px` at 402×874.
Units: lb and miles.

- `index.html`, `css/styles.css`, `manifest.webmanifest`, `icons/`
- `js/app.js` — all views, navigation, actions (big file; sections marked `// ---------- name ----------`)
- `js/store.js` — local-first store in localStorage (`gym.data.v1` data, `gym.meta.v1` device-only meta).
  Records carry `updatedAt`, deletes are soft, changes go into an outbox for sync. Demo mode
  (`enterDemo`/`exitDemo`) swaps in in-memory sample data and writes nothing.
- `js/sync.js` — Supabase sync over plain REST (email+password sign-in, push outbox, pull by `synced_at`,
  newer `updatedAt` wins; a DB trigger refuses older copies). Skips while in demo mode.
- `js/push.js` + push handler in `sw.js` — lock-screen "Rest over" Web Push alerts.
- `js/seed.js` (built-in exercises, fixed ids `ex_<slug>`), `js/days.js` (builds the Push / Pull / Leg days from the log), `js/home.js` (builds the home workouts), `js/charts.js` (SVG charts),
  `js/demo.js` (tutorial sample data), `js/foods-db.js` (~210 everyday foods per 100 g with common units, ids `db_<slug>`), `js/tour.js` (spotlight tour engine; steps are `TOUR_STEPS` in app.js),
  `js/barcode.js` (own EAN-13/UPC-A decoder for iOS, which has no BarcodeDetector; the app uses the native detector when present).
- `js/config.js` — Supabase URL, publishable key, VAPID public key (all public by design).
- `sw.js` — offline copy, served first. It is only ever replaced as a whole, once every file has arrived (refreshed in the
  background after a launch; `downloadApp()` / `applyUpdate()` in app.js do the same for an update), so a bad connection can't
  leave half an old and half a new app. Never go back to refreshing file by file. Only `gym-log-*` caches are ever deleted:
  the owner's other app shares the same github.io address, and so the same cache storage.
- `version.json` — read live by the app's update check: at launch, on coming back to the app and every 30 minutes. A newer version
  downloads and restarts the app by itself (`autoUpdate()`), but only when `quiet()` says nothing could be interrupted or lost. Anything new
  that must survive a restart (a new draft, timer or half-typed box on a main tab) has to be added to `quiet()`. The banner only shows after two failed tries.
- `supabase/setup.sql` (sync table + RLS + guard trigger), `supabase/push.sql` (rest_alerts,
  push_subscriptions, pg_cron every 2 s + pg_net → Edge Function), `supabase/functions/rest-push/index.ts`
  (deployed in the dashboard as `rest-push`, JWT verification OFF, secrets VAPID_PUBLIC_KEY /
  VAPID_PRIVATE_KEY / PUSH_SECRET).
- `SETUP.md` — the owner's original setup guide.

Secret files `supabase/*.local.*` are gitignored and exist only on the owner's machines / password manager.
They are only needed to redo the push setup; their values already live in Supabase.

## Features (current: v1.39.0)

Lifting / bodyweight / timed sets; routines + freestyle; runs (stopwatch or manual); auto-start
per-exercise rest timer; pause a workout (button next to Finish: clock stops, rest is cleared, ✓ on a set resumes; `pausedAt` + total `paused` ms + `breaks` ([from, to] pairs) on the workout, every length goes through `wLen(w)`, and `endForLen()` turns a length back into an end time); lock-screen push buzz when rest ends (the in-app beep was removed on
purpose: the phone stays locked in a pocket); double-progression suggestions, pushed hard on purpose (owner's wish, `suggest`): go heavier as soon as the
best set hits the top of the range (not all sets), new weight worked out from est. 1RM (max 15% up, 7.5% on heavy free-weight lifts), later sets keep last time's drop-off,
last set all-out and shown as "8+" (`stopShort` lifts: stop 1 rep short), light weights where one jump is huge earn it with extra reps first; default ranges 5–8 (rest ≥ 2:30) and 6–10,
per-exercise rep range + weight jump (`rangeSet` = picked by hand; a saved 8–12 without it is the old default and is ignored); Push / Pull / Leg days at the top of the Workout page that build themselves (`js/days.js`, pure functions; nothing is saved, worked out fresh from finished workouts on every render):
biggest 2–3 lifts every time, the rest take turns, usual number of exercises and sets, at most one extra for a muscle not trained in 60 days (tags `new` / `back`), abs/cardio only if they're usually part of that day; exercises go to the day they're mostly done on, else by muscle (`muscleOf`, name + group; check it when adding exercises to seed.js);
a started day saves `plan` (offered exercise ids) on the workout so skipped ones go to the back and drop out after two skips; preview screen `day`; the user's own routines stay separate under "My routines";
home workouts (`js/home.js`, pure, nothing saved): full body, no equipment and no jumping (must stay quiet), 10 / 20 / 30 min picked each time, supersets, movement ladders that move up when a set reaches the top reps (60 s for holds), one-line how-tos in `HOW`; the workout keeps `home` (minutes), `plan` and `removed` (taken out twice = not offered); gym days ignore `home` workouts; the card moves to the top while the latest workout was at home;
coming back after a break (`comeback`: 2+ weeks without a gym workout and 3× the usual gap): each lift starts ~10% lighter (5% under 3 weeks, 20% over 60 days), then ~95%, then the old weight; no stall alerts for the first 6 sessions back;
stall alerts (`stallFor`: best e1RM not beaten for 21 days, 28 for barbell lifts, 42 for legs, ×1.5 after a year, needs 4+ sessions since and recent training; one bad day never triggers it; `settings.stallAlerts`, per-lift Hide in `settings.stallHide`); PRs; goals (lift goals can have reps: `reps`, e.g. 135 × 2; a reached goal celebrates once on Progress (device meta `goalsSeen`), offers Next (`nextGoals`: new goal record linked by `prevId`/`nextId`), then folds into a dated "Reached" list; deleting or fixing the entry that reached it un-reaches it via `checkGoals`/`goalStillMet`); strength charts; workout length;
consistency heatmap (Sun–Sat rows, labeled); Progress and Nutrition sections reorderable + hideable (`SECTION_SETS` in app.js; `settings.progressOrder` / `progressHidden`, `foodOrder` / `foodHidden`; Nutrition bars next to each other share a card); body weight; history; workouts/routines auto-named Push/Pull/Legs/Upper/Full body;
burn (drop) sets as a plain marker; warm-up sets (`warm: true`, auto-filled from the working weight, left out of PRs/volume/suggestions); supersets (shared `ss` id on entries and routine items, rest only after the last one); ~330 built-in exercises; Nutrition tab (internal key `food`; daily calories + protein, "My foods"
one-tap list, built-in everyday foods with amount + unit (meals carry `dbId`/`qty`/`unit`; recents re-add the last amount; switching the unit never changes the number, owner's wish), quick add, water (collection `water` {at, oz}, goal `settings.food.water`, default 75 oz), targets from Mifflin-St Jeor + latest body weight, profile in `settings.food`,
collections `foods` and `meals`); cloud sync; backup export/import; automatic updates (they wait while you're in a workout or in the middle of something; Settings → Check for updates installs one right away);
7-day nutrition averages + daily bars; barcode scan → Open Food Facts lookup, scanned foods saved in `foods` with `barcode`/`per100`/`units`;
guided tour with sample data (Settings → Take the tour).

Set logging is "✓ first, adjust after": ✓ always logs and starts rest (empty boxes take the
targets; if none, the set is logged blank and highlighted, Finish warns). Number cells open a
+/− panel instead of the keyboard. In a workout, hold an exercise name to drag-reorder (cards fold to their names;
dropping between superset members joins that superset), and swipe a set left: half shows Delete, full deletes, toast offers Undo
(`// ---------- workout gestures ----------` in app.js; set rows are wrapped in `.swipe`). Tried GPU-only stand-ins for the fold (v1.29.0);
no visible difference, so it was reverted: don't redo it. Exercise search is a fixed-height panel pinned to the top; exercise and food search are forgiving (`searchScore` in app.js: word starts, gym abbreviations, typos, "Closest matches" fallback).

## Publishing a change

1. Bump **all three**: `VERSION` in `js/app.js`, `version.json`, and `CACHE` in `sw.js`.
   If you add a JS file, add it to `ASSETS` in `sw.js` and `APP_FILES` in `js/app.js`.
2. Commit with the owner's GitHub noreply identity (set per clone):
   `git config user.name divireon` and
   `git config user.email 357460019+divireon@users.noreply.github.com`.
   On Windows PowerShell 5.1, pass multi-line messages with `git commit -F <file>`.
3. `git push origin main`, then poll `https://divireon.github.io/gym-log/version.json` until it shows
   the new version. The owner's phone installs it by itself.
4. The tour (`TOUR_STEPS`) is deliberately short, basics only (owner's wish). Keep its steps accurate; add one only for a whole new area of the app.

## Testing

- Preview: `.claude/launch.json` runs `python -m http.server 5173 --bind 127.0.0.1` (on the Mac the command is `python3`).
  The service worker is skipped on localhost/127.0.0.1 unless the URL has `?sw=1`.
- Test on `http://127.0.0.1:5173` (a different origin from `localhost`), so the owner's own
  preview data on `localhost` isn't wiped. Clear test data afterwards.
- Use phone size (375×812). When the preview pane is hidden it pauses CSS animations/transitions
  and screenshots can be stale or cropped: measure layout with `offsetTop` / element styles
  instead of trusting screenshots. `requestAnimationFrame` doesn't run at all then; pause/seek `document.getAnimations()` to check motion.
- iPhone specifics learned the hard way: home-screen apps with a translucent status bar size the
  page short (fixed with `html { min-height: calc(100% + env(safe-area-inset-top)) }`); the keyboard
  overlays the page, so sheets are sized from `window.visualViewport` (`--vv-h` / `--vv-top`);
  web apps can't vibrate or lower other apps' audio.
  iOS caps web animations at 60 fps by default (Safari feature flag "Prefer Page Rendering Updates near
  60fps"); the owner turned it off, which made animations smooth. Choppy motion on the phone is usually that cap, not the code.

## Working with the owner

- Likes to "vibe code": ask clarifying questions (multiple choice works well) before building.
- Wants a clean, compact, dark look; plain-language explanations; short status updates.
- Claude must not type secrets (keys, the push secret, SQL containing it) into websites; the owner
  pastes those. SQL meant for pasting must be UTF-8 **without BOM**.
- The Supabase dashboard is operated through the owner's browser with the Claude extension when needed.
