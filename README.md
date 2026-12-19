# Gymus

**Where gym meets focus.** An offline-capable, distraction-free session tracker for the gym. Local storage by default, no server communication unless you opt in to cloud sync. 🤸‍♂️

Gymus is a Progressive Web App built for one person and one phone. Add it to your iOS home screen from Safari and it behaves like a native app: it works in airplane mode, keeps your data on the device, and shows you one thing at a time so you can log a set with sweaty hands between reps.

<p align="center">
  <img src="docs/screenshots/01-pre-session.jpg" width="220" alt="Pre-session screen showing the next workout of the cycle">
  <img src="docs/screenshots/02-break.jpg" width="220" alt="Active session with session and break timers">
  <img src="docs/screenshots/09-analytics.jpg" width="220" alt="Analytics with max-weight progression and session duration">
</p>

---

## Features

- **Cycle-based programmes.** Define a cycle of sessions (push, pull, legs and so on). Gymus always knows which session is next and when you last did it.
- **One prompt at a time.** Weight, reps and RPE are entered on full-screen drum pickers, each pre-filled with what you lifted last time.
- **Session and break timers.** The break timer starts the moment you tap *Done* and survives the app being closed or reloaded.
- **Per-exercise notes** carry over to the next time you do that session.
- **Post-session check-in.** Rate 11 aspects such as energy, sleep and focus, then add a free-text note.
- **Analytics.** Per-exercise charts (volume, max weight, reps, RPE, set and rest time, scatter plots) plus session-level trends for duration, physical score and mental score.
- **Offline first.** A service worker caches every asset; nothing is sent to a server unless you enable the optional cloud sync and sign in.
- **Backup.** Export all data as JSON and import it again on another device.
- **Optional cloud sync.** Opt-in Supabase sync keeps one snapshot per account and asks before overwriting when two devices diverge. Off by default.
- **Invite-only multi-user hosting.** One deployment can host several people on a single Supabase project: sign-ups require a single-use invite code that only an admin can create, enforced server-side by an Auth hook, and Row Level Security keeps every account's data separate.
- **Shared music board.** Signed-in users find a **Music** page in the menu where everyone on the deployment can recommend a song (title, artist, optional link) and leave a note for the others. Posters type their own display name, so email addresses are never shown; owners can delete their posts and admins can delete any post.
- **Shared chat.** A **Chat** page in the menu is one live room for everyone on the deployment: messages stream in via Supabase Realtime, with an unread badge in the menu. Owners can delete their messages and admins can delete any message; there are no push notifications.
- **Chat notifications (opt-in).** Each device can turn on Web Push in Chat; new messages then arrive as phone notifications (tap opens Chat), collapsing into one. Subscriptions are per device and removable in the same place; the VAPID private key is generated and kept server-side by the `gymus-push` Edge Function.
- **Weekly leaderboard (opt-in).** A **Leaderboard** page ranks everyone who joined by total training time this week (Mon–Sun). The first visit is a consent screen: nothing is published until the user joins, only display name + weekly minutes + workout count are shared, stats auto-update after each workout, and leaving deletes the published rows.
- **Appearance.** System/light/dark theme and four accent colours (sage, ocean, terracotta, violet), chosen per device in the menu. Social pages show initial avatars; the leaderboard's top three stand on a podium.
- **Connect Muse.** Each user can generate a personal read-only key and copy a visible, key-free prompt that walks their Muse through connecting to a summary endpoint — so an AI assistant can check training and keep them accountable without ever being able to change data.

## UI & UX

The interface is designed for use mid-workout: a warm off-white palette with muted sage accents, large type, touch targets of at least 52 px, and short transitions. At any moment only one thing asks for your attention.

### 1. Start the session

| Next session | During the break |
|:---:|:---:|
| <img src="docs/screenshots/01-pre-session.jpg" width="260" alt="Pre-session"> | <img src="docs/screenshots/02-break.jpg" width="260" alt="Break"> |
| The next session of the cycle, its exercises and when you last did it. Start it or skip it. | Session and break timers, what you did last time, and your note for this exercise. Tap the exercise name to jump to another one. |

### 2. Log the set

After tapping *Done*, three full-screen cards follow one another. Swipe the drum to change the value. *Prev* shows the matching set from last time.

| Weight | Reps | RPE |
|:---:|:---:|:---:|
| <img src="docs/screenshots/03-mass.jpg" width="220" alt="Weight entry"> | <img src="docs/screenshots/04-reps.jpg" width="220" alt="Reps entry"> | <img src="docs/screenshots/05-rpe.jpg" width="220" alt="RPE entry"> |

### 3. Wrap up

| Check-in (1 of 11) | Session notes |
|:---:|:---:|
| <img src="docs/screenshots/06-evaluation.jpg" width="260" alt="Evaluation"> | <img src="docs/screenshots/07-notes.jpg" width="260" alt="Notes"> |
| Rate each item from 0 to 10. Skip twice in a row to end the check-in early. | Add a free-text note, then save and finish. |

### 4. Track progress

| Exercise charts | Session trends | Navigation |
|:---:|:---:|:---:|
| <img src="docs/screenshots/09-analytics.jpg" width="220" alt="Exercise analytics"> | <img src="docs/screenshots/10-session-trends.jpg" width="220" alt="Session trends"> | <img src="docs/screenshots/08-menu.jpg" width="220" alt="Menu"> |

## Getting started

**Live app (this fork, with sync + invites): <https://guncelburak455-sys.github.io/Gymus/>**
Original upstream app: <https://atillaoezdemir.github.io/Gymus/>

1. Open the link above in **Safari** on your iPhone.
2. Tap **Share → Add to Home Screen**.
3. Launch Gymus from the home screen, go to **Setup** and create your cycle.

After the first launch the app works fully offline.

## Optional cloud sync (Supabase)

Sync is off unless you set it up and sign in on the **Backup & restore** screen. The local database stays the source of truth; sync exchanges one whole-database snapshot (the same JSON as a backup file) with your own Supabase project, so your data goes to a project you control, not to Gymus.

1. Create a free project at [supabase.com](https://supabase.com).
2. In the project's **SQL Editor**, paste and run [`supabase/schema.sql`](supabase/schema.sql). It creates the `gymus_sync` table with Row Level Security, so each account can only access its own row.
3. In **Project Settings → API**, copy the project URL and the anon/publishable key into [`sync-config.js`](sync-config.js). The anon key is safe to commit only with RLS enabled; never put the service-role key in the app.
4. Deploy as usual, open **Backup & restore → Cloud sync**, create an account with email + password, and sign in on each device. Email + password is used on purpose: magic links and OAuth redirects land in Safari instead of the home-screen app. If email confirmation is enabled in Supabase Auth settings, confirm once from your inbox in a browser, then sign in inside Gymus — or disable "Confirm email" for a personal deployment.

If two devices change data between syncs, Gymus stops and asks which copy to keep instead of overwriting silently. Sync never runs during an active session.

## Invite-only multi-user + Connect Muse

On top of plain sync, this fork can host friends on the same Supabase project without opening sign-ups to the public:

1. Run [`supabase/schema.sql`](supabase/schema.sql), then [`supabase/multiuser.sql`](supabase/multiuser.sql) in the SQL Editor. The second script adds admin/invite/read-key tables with RLS and seeds the project's existing sole user as the admin. For the shared music board, also run [`supabase/music.sql`](supabase/music.sql); it adds the posts table with RLS (all signed-in users read, owners post/delete as themselves, admins moderate). For chat, run [`supabase/chat.sql`](supabase/chat.sql); it adds the messages table with the same RLS shape and puts it in the `supabase_realtime` publication so messages stream live. For the leaderboard, run [`supabase/leaderboard.sql`](supabase/leaderboard.sql); rows exist only for users who opted in, and each user can publish, update and delete only their own row. For chat notifications, run [`supabase/push.sql`](supabase/push.sql) and deploy the [`gymus-push`](supabase/functions/gymus-push/index.ts) Edge Function with JWT verification on; it generates and stores its own VAPID keys server-side.
2. In **Authentication → Hooks**, enable the **Before User Created** hook with the Postgres function `public.hook_require_invite_code`. From then on, account creation without a valid, unused, unexpired invite code is rejected by the server — even if someone bypasses the app UI and calls the Auth API directly.
3. Deploy the read-only summary endpoint from [`supabase/functions/gymus-summary/index.ts`](supabase/functions/gymus-summary/index.ts) as an Edge Function named `gymus-summary` with **Verify JWT off** (it does its own key check).
4. The admin creates single-use invite codes (valid 30 days) under **Backup & restore → Invite a friend** and sends a friend the app link plus a code. Only admins see that section, and RLS enforces it server-side.

Each signed-in user then finds **Connect Muse** on the same screen:

| In the app: generate a key, copy the prompt | In Muse: paste it and get checked on |
|:---:|:---:|
| <img src="docs/screenshots/11-connect-claude.svg" width="300" alt="Connect Muse section with read key and copyable prompt"> | <img src="docs/screenshots/12-muse-chat.jpg" width="300" alt="Muse chat confirming the Gymus connection and accountability checks"> |
| The prompt is fully visible before you send it and contains no key. | Muse reads your programme, then checks in the morning after each training day. |


- **Generate key** creates a personal read-only key. Only its SHA-256 hash is stored; the key itself is shown once and can be rotated or revoked at any time.
- Below it, a **visible prompt** can be copied and pasted to the user's Muse. The prompt contains no key and nothing secret — it tells Muse to open a dedicated chat, ask for the key through a secure card (never in chat), connect to `GET /functions/v1/gymus-summary` with the key in the `x-api-key` header, test the connection, and offer next-day training checks plus a weekly summary.
- The endpoint resolves the key to its owner and returns only that user's summary: programme and session names, current cycle, and the last 28 days of workouts (date, duration, sets, weights/reps/RPE, notes and check-in answers). There is no write path.

Security notes: invite codes and read keys are stored only as hashes; the publishable/anon key in `sync-config.js` is safe to expose only because RLS is enabled on every table; the service-role key never ships in the app. Data is not end-to-end encrypted — whoever controls the Supabase project or an account can read that account's snapshot, so use strong unique passwords and enable 2FA.

## For developers

### Running locally

The app is plain HTML and JavaScript, so you don't need to install or build anything. Serve the folder with any static server:

```bash
python3 -m http.server 8000
```

Then open <http://localhost:8000>. Service workers need `localhost` or HTTPS, so opening `index.html` directly from disk will not enable offline mode.

## Tech stack

| Layer | Choice |
|---|---|
| UI | Vue 3 (CDN global build, no bundler) |
| Storage | Dexie.js on IndexedDB |
| Charts | Chart.js |
| Offline | `manifest.json` + hand-written `service-worker.js` |
| Sync (optional) | Supabase (Postgres + Auth + Edge Functions, snapshot per user) |
| Font | Inter |

## Project structure

```
index.html          App shell, styles, root component and navigation
session.js          Pre-session, active session, set entry and check-in
setup.js            Cycle configuration, editing and JSON import/export
analytics.js        Exercise and session charts, session log browser
music.js            Shared music board (recommendations + notes)
chat.js             Shared chat room (live via Supabase Realtime)
leaderboard.js      Opt-in weekly training-time leaderboard
appearance.js       Theme (system/light/dark), accent colours, avatars, haptics
components.js       Drum picker, set indicator, stopwatch
db.js               Dexie schema, data access and whole-database snapshots
sync.js             Optional opt-in Supabase cloud sync, invites, read keys, Muse prompt
sync-config.js      Supabase URL + anon key (empty = sync off)
supabase/schema.sql Sync table + Row Level Security policies
supabase/multiuser.sql Admins, invites, read keys + invite Auth hook
supabase/music.sql  Shared music board table + Row Level Security policies
supabase/chat.sql   Shared chat table + RLS + Realtime publication
supabase/leaderboard.sql Opt-in leaderboard table + Row Level Security policies
supabase/functions/gymus-summary/ Read-only training summary Edge Function
service-worker.js   Offline cache (bump CACHE_NAME on every release)
manifest.json       PWA manifest
gymus.md            Full product specification
docs/screenshots/   Images used in this README
```

## Data and privacy

- Everything is stored in IndexedDB in your browser. By default there is no account, no server and no analytics.
- If you enable the optional cloud sync and sign in, a snapshot of your data is stored in the deployment's Supabase project, protected by Row Level Security so other accounts cannot read it. Signing out stops syncing; the local copy stays on the device.
- Leaderboard rows are published only after explicit opt-in on the consent screen, and leaving deletes them. Only name, weekly minutes and workout count are shared.
- Chat messages are shared the same way: every signed-in user reads the whole room, under the display name the sender typed.
- Music board posts are the one deliberate exception to private data: every signed-in user on the deployment can read every recommendation and note, under the display name the poster typed. Workout snapshots stay private per account.
- A Connect Muse read key lets whoever holds it read your training summary until you rotate or revoke it. It cannot change or delete anything.
- On startup Gymus asks the browser for persistent storage so iOS is less likely to evict your data.
- Deleting the home-screen app or clearing Safari website data deletes your local history. **Export a JSON backup regularly** from the Backup screen, or enable cloud sync.

### How session time is measured

If the app is closed mid-workout and reopened more than an hour later, that gap is not counted toward the session duration or the break, and the break timer starts again. Sessions recorded before this rule existed may contain gaps of several days; the analytics screen recognises implausible values (sessions over 4 h, sets over 10 min, rests over 15 min). For those it rebuilds the duration from the set timings, so old records no longer distort the charts.

## Releasing an update

Assets are served cache-first. After changing any file, bump `CACHE_NAME` in `service-worker.js` (for example `gym-v0.8.3` → `gym-v0.8.4`) so installed copies pick up the new version.

## Credits

- Exercise names, muscles and equipment: [free-exercise-db](https://github.com/yuhonas/free-exercise-db), public domain (The Unlicense).
- Exercise drawings in `img/exercises/`: [Everkinetic](https://github.com/everkinetic/data), [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/), cropped, resized and recoloured (see `img/exercises/LICENSE.md`).
- Body map in `body-map.js`: path data from [react-native-body-highlighter](https://www.npmjs.com/package/react-native-body-highlighter), MIT License.
