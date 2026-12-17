# Scorekeeper

A phone-first, offline volleyball scorekeeper. React + TypeScript + Vite, IndexedDB, and a precached PWA. Scoring never depends on network access. Optional private library sync and live sharing use Firebase; spectators need no account.

## Run locally

Requires Node 22.12+ (Node 24 also works).

```sh
npm ci
npm ci --prefix functions
npm run dev
```

Production/offline preview:

```sh
npm run build
npm run preview
```

Service workers require HTTPS or localhost. Offline caching is enabled in production builds, not the development server. Wait for **Offline ready** before disconnecting.

## Checks

```sh
npm test
npm run build
npx playwright install chromium webkit
npm run test:e2e
```

WebKit offline reload emulation is excluded because of [Playwright issue #42775](https://github.com/microsoft/playwright/issues/42775). WebKit still tests online reload recovery and offline scoring/export. Its offline emulation also blocks local file reads and blob-image decoding; that suite restores connectivity briefly for logo upload and backup import. Chromium tests both offline reload and offline backup import. Both run under a repository-style subfolder URL.

Tests cover scoring, repeated undo, clock changes, timestamps, sets, completed matches, database reopen, concurrent connections, rollback, CSV escaping, backup validation, and a phone-sized Chromium and WebKit browser workflows including offline reload and exports.

## GitHub Pages

Push this folder as the repository root on `main`. In GitHub **Settings → Pages → Build and deployment**, select **GitHub Actions**. The included workflow tests, builds, and deploys `dist`. Pull requests run the same checks without deploying. Relative asset paths support both repository Pages URLs and custom domains; navigation does not depend on server routes.

Repository: [erikwiklander/volleyball-scorekeeper](https://github.com/erikwiklander/volleyball-scorekeeper).

## Use

1. Tap **New game** on the home screen. No tournament setup is required.
2. Choose saved teams or add new teams with names, short names, colors, and optional logos. New teams are saved automatically. Match-specific edits leave the saved defaults unchanged; swapping home/away swaps the complete appearance. Scoring buttons use the selected colors with contrasting text. Existing matches retain the original default colors.
3. Explicitly start Set 1 before recording its video or making a sync marker. Tap a team’s large button to award a point.
4. Undo reverses the latest active point in the current set. Repeated undo is supported.
5. Face the phone toward the running camera and tap Video sync marker during the active set. The phone flashes black → white → black, then shows SYNC 1 (then 2, 3, …), the set number, team names, and timestamp for three seconds. Align the first white pulse frame with the exported marker timestamp. Start each new set before making its marker; old unattached markers remain in historical backups.
6. Confirm End set, then start another set or complete the match.
7. Export a match CSV or game JSON backup. One-off games stay in **Your games**.

For tournaments, expand **Tournaments (optional)** on the home screen. Set a **Start date** and an optional **End date** for multi-day events. Leave the end date blank for a single day. Existing tournament dates remain the start date; date ranges are preserved in cloud backup and JSON exports. Existing tournament records and exports remain available.

Completed sets/matches are read-only for scoring. To remove a test or unwanted match, open it, expand **Match management**, choose **Delete match**, and confirm **Delete permanently**. This works for standalone games and tournament matches in any status. Deletion removes the match, its sets, and all its events together; saved teams, the tournament, and other matches remain. Ties and unusual scores are accepted. Set win totals are simple comparisons, not rule enforcement. New matches are initially `not_started`; MATCH_STARTED is recorded when the first set begins. Multiple unfinished matches are allowed; the most recently selected appears first in Resume.

On iPhone, open Safari’s Share menu and choose Add to Home Screen. On Android, use the browser’s install action. Real-device installation, screen lock/relaunch, and wake-lock behavior should be smoke-tested on the target phones before tournament use.

To remove a saved team, open **Your teams → select team → Delete team** and confirm. This removes it from future team selections and clears tournament defaults that reference it. Existing games and public scoreboards keep their original appearance and scores. Game backups still include the team appearance; importing such a backup restores that team to the saved library.

## Team API for Codex

The authenticated team API reads, creates, and updates the same private team library used by cloud sync. Changes appear on signed-in devices through normal team sync. Saved matches retain their original names, colors, and logos. Team deletion, scores, games, and tournaments are outside this API's scope.

After deployment, sign in and expand **Cloud backup & sync → Team API access**. Generate a token and copy it once. It expires after 30 days; replacing or revoking it takes effect immediately for subsequent requests. Only a hash is stored on the server. A token is limited to its owner's teams and cannot generate other tokens. Disabled/deleted Google accounts cannot use it. Keep it out of chat, command arguments, source control, and browser build environment variables.

For this checkout, save the token to `.scorekeeper/team-api-token` (the entire directory is gitignored) with owner-only file permissions. On macOS, immediately after copying the token:

```sh
mkdir -p -m 700 .scorekeeper
(umask 077; pbpaste > .scorekeeper/team-api-token)
chmod 600 .scorekeeper/team-api-token
node scripts/teams.mjs list
```

Alternatively use `SCOREKEEPER_API_TOKEN` or `SCOREKEEPER_API_TOKEN_FILE`. The CLI defaults to `https://ew-volleyball-scorekeeper.web.app/api/v1/`; set `SCOREKEEPER_API_URL` to the API base URL shown in the app for another deployment. It requires HTTPS except for localhost, sends credentials only in the Authorization header, refuses redirects, and omits base64 logo data from terminal output.

Create a JSON file containing team fields, for example:

```json
{
  "name": "Texas Legacy Volleyball Club 15 Adidas",
  "shortName": "TX Legacy 15 Adidas",
  "primaryColor": "#53BFDA",
  "secondaryColor": "#541D86"
}
```

```sh
node scripts/teams.mjs create --file team.json --logo output/team-logos/texas-legacy-scoreboard.png
node scripts/teams.mjs get TEAM_UUID
node scripts/teams.mjs update TEAM_UUID --file patch.json
```

For repeatable automation, `create --id TEAM_UUID --file team.json` uses a stable caller-chosen UUID. After an uncertain write, `get TEAM_UUID` checks whether it committed. Reusing that ID cannot create a second team.

An update file may contain just `{"primaryColor":"#CA1C17"}`. Omitted fields are preserved; `null` clears `shortName`, `secondaryColor`, or `logo`. Names allow 100 characters, short names 20, colors require six-digit hex, and sport is `volleyball` (default on creation) or `football`. The optional `--logo` embeds a local PNG/JPEG/WebP. The server decodes and resizes artwork to at most 256 pixels per side; it never fetches supplied URLs. Use the existing long-name (`name`) and short-name fields; no compact-code field is introduced.

HTTP endpoints accept `Authorization: Bearer TOKEN` (a team token or a current Google Firebase ID token):

| Method              | Path                   | Result / precondition                                                   |
| ------------------- | ---------------------- | ----------------------------------------------------------------------- |
| GET                 | `/api/v1/teams`        | Active teams, revisions and `hasLogo`; excludes embedded logo data      |
| GET                 | `/api/v1/teams/{uuid}` | `{team, revision}` and quoted revision `ETag`                           |
| PUT                 | `/api/v1/teams/{uuid}` | Creates a team; requires `If-None-Match: *`                             |
| PATCH               | `/api/v1/teams/{uuid}` | Updates supplied fields; requires `If-Match: "revision"`                |
| GET / POST / DELETE | `/api/v1/team-access`  | Inspect / replace / revoke own token; Google Firebase ID token required |

Writes use JSON and atomic transactions. Creation uses a caller-generated UUID: reusing it after a timeout cannot create a duplicate or overwrite an existing record (including a tombstone). Updates return `412` if another writer changed the team; reread and review before retrying. The CLI reads the current revision immediately before updating and does not silently retry conflicts. For an uncertain creation timeout, run `list` to check before trying another create. Responses use `no-store`; errors include `400` validation, `401` authentication, `404` missing resource, `413` body over 2 MB, `415` content type, `428` missing precondition, `429` rate limit, and `503` transient service failure. Each warm instance limits authenticated accounts to 120 requests/minute; this is an operational limit, not a billing cap.

Deployment requires a fresh build, the `teamApi` function, and Hosting together so `/api/**` reaches the function before the SPA fallback. The existing database rules already deny all client access to `teamApiKeys`; only the server accesses key hashes. Browser origins are restricted to `LIVE_VIEWER_ORIGIN` and `LIVE_SCORER_ORIGIN`. The UI uses `VITE_LIVE_BASE_URL` as the API origin when set, otherwise its own origin; `VITE_TEAM_API_URL` can override the origin for development. API navigation is excluded from the PWA fallback. No token should be included in a build.

```sh
npm run build
npx firebase deploy --only functions:live-preview:teamApi,hosting --project ew-volleyball-scorekeeper
```

## Volleyball setup

New games and teams created in the UI are always volleyball. The home screen and setup forms have no sport filters or selectors. Existing games, teams, backups and live links keep their original data; no storage migration or deletion is required. Untagged records still default to volleyball. Only volleyball teams are offered when creating a new game.

During a set, tap **Timeout** to show live viewers that play is paused. Tap **Resume play** when the whistle goes; recording the next point or ending the set also clears the timeout. Timeout status saves on this device and syncs through the same connection as scores, including retrying after an offline pause. It does not change scores or point history.

## Permanent parent pages

On the home screen, expand **Parent page**, choose **Roots 15-2 Blue**, and create the page. Its default address is `/teams/roots-15-2-blue` on the live viewer host. Copy **Parent page link** and share that same link all season. Parents do not need an account.

The page features active games with live scores and timeout status, then upcoming published games and previous results. With no live game, the latest completed result is featured. Creating a page backfills the account’s currently published games for that saved team. New games appear when live sharing starts; stopping sharing removes them. Unpublished games and private score history are never listed. Team IDs keep match appearances and renamed teams associated; older broadcasts fall back to the original saved team identity or exact team name.

Parent-page HTML is generated during the build and served directly by Hosting, so opening the bookmark does not wait for a function cold start. A visible loading message appears before JavaScript loads. Older cached shells recover missing entry assets under `/teams/assets/` without clearing saved data.

Deploy the frontend, database rules, `livePreview`, `teamPageGame`, and `teamPageCreated` together. The two database triggers maintain a small directory of public game IDs and dates; scores continue to come from the existing live scoreboards. Team page addresses belong to the account that creates them and cannot be taken over by another account. The preview server runs the same index processors against emulators for browser tests.

## Reliability and data

Every action captures `Date.now()` at the handler before writing. ISO timestamps are UTC with milliseconds; `epochMs` is the authoritative instant. Device time must be set accurately. Event ordering for display/export is epoch milliseconds, then creation sequence, then ID. Undo targets use creation sequence so clock rollback cannot undo the wrong point.

IndexedDB uses thirteen stores: teams, tournaments, matches, sets, events, appState, broadcasts, syncQueue, teamLinks, teamQueue, teamSync, libraryLinks, libraryQueue. Mutations read and write within a single strict-durability transaction; React updates only after commit. Concurrent tabs serialize writes and receive refresh notifications. Buttons are briefly disabled during a write. A failed save is visibly reported; it is never displayed as a successful point. Local scoring events use insert-only writes, except explicit deletion. Cloud history is replaced atomically when a newer revision arrives; pending local history is preserved before conflicts are applied. Scores are reconstructed from point and undo events. No running timer is required.

The app requests persistent browser storage and a screen wake lock when supported. Browser storage can still be cleared or evicted; no browser app can guarantee data survives clearing site data, private sessions, uninstall behavior, or device loss. Export backups regularly. Storage is specific to the browser/profile/origin. Changing the site domain or GitHub repository path can affect access; export before moving the site.

Service-worker updates are checked on launch, on returning to the app or reconnecting (at most once per minute), and with **Check for updates**. A downloaded version shows **Update & reload**, disabled while scoring, saving, or editing a match. Only the tab choosing that action reloads; other scoring tabs continue. Neither updates nor update checks clear IndexedDB. No external runtime resources are needed offline.

## Export contract (version 2; version 1 import supported)

Tournament JSON contains `schemaVersion`, `exportedAt`, tournament metadata, referenced reusable teams, matches with frozen appearance snapshots, sets, and all events. Logos are embedded raster data URLs, so backups and restored matches work offline. Saved team edits never change existing match appearances. Sets have no authoritative stored score; reconstruct it from events. CSV includes the spec’s suggested columns plus `event_id`, `set_id`, and `sequence` for unambiguous references and ordering. CSV retains original input text, so treat team/tournament names as text when importing into spreadsheet software.

Import accepts version 1 and version 2 exports, validates types/references/timestamps, and generates fresh IDs for every entity and reference. Existing data is never overwritten. Event sequence numbers receive an offset; original timestamps and scores are retained. Imported active matches are available from Resume and the tournament match list.

For video alignment, map a SYNC_MARKER’s `epochMs` to the known video timestamp, then apply the offset to the complete event stream. Preserve UNDO and set/match boundaries.

The updated product requirements are in [SPEC.md](SPEC.md).

Build/deployment references: [Vite static deployment](https://vite.dev/guide/static-deploy.html), [Vite PWA registration](https://vite-pwa-org.netlify.app/guide/register-service-worker).

### Camera sync timing

Each new marker stores `syncNumber`, numbered per match across sets and reloads, plus `syncCue: "black-white-black-v1"`. CSV and JSON preserve both. New markers require an active set and always include its ID and number. Existing markers are never reassigned or rewritten.

The sequence is black (at least 250 ms) → white (about 200 ms) → black (about 200 ms) → context card (3 seconds after saving). The authoritative instant is captured immediately before the DOM switches to white, after the database read and before the write commits. A failed save dismisses the sequence and reports the error. Use only saved markers for alignment. Browser rendering, display refresh, and camera frame rates introduce frame-level uncertainty; this is not a guarantee of exact camera exposure timing. Keep the app visible throughout the sequence.

### Reusable teams and build identification

Use **Your teams** to create or edit reusable teams. Logos accept PNG, JPEG, or WebP up to 5 MB and are resized locally to at most 256 pixels per side. Tournament defaults can reference a saved team. New games remain available without a tournament.

The IndexedDB version 2 migration adds the teams store without rewriting old matches or event history. Legacy matches keep their original names and colors. JSON imports create new IDs, including team references, and never overwrite current teams.

The footer shows the app version and seven-character build commit. Local modified builds have a `-local` suffix; the build timestamp appears in the label’s tooltip. Installed offline copies show their own cached build identity. Use **Check for updates**, then **Update & reload** after leaving scoring. Older installs that predate these controls need all Scorekeeper tabs and installed app windows closed once so the downloaded worker can activate.

### Team library sync

Saved teams are cached in IndexedDB and sync privately to your Google account in Firebase Realtime Database. On the home screen, use **Cloud backup & sync → Sign in to sync your library**, then sign in with the same account on your other devices. Existing Google sessions used for live sharing or analytics also enable team sync automatically. The first sign-in includes this device's unbound local teams. Names, sport, short names, colors and embedded logos sync; match appearances stay frozen. New teams are volleyball; legacy football teams keep their sport when edited.

Library edits, teams created during game setup, backup imports, and deletions save locally first. Pending changes are committed atomically with their upload queue, survive reload, and retry with the app open after reconnecting. **Teams are synced** means the current account's pending queue is empty after its cloud library has loaded. Signing out pauses syncing and retains the previous account's cached library for offline use. Offline or signed-out edits remain bound to that cached account; another account has a separate visible library and never receives the previous account's teams or queue. Previously unbound teams are attached only once. Google sign-in also controls live publishing, so signing out of sync signs out of publishing.

Increasing per-team revisions and unique mutation IDs protect against delayed uploads and repeat retries. Cloud deletions retain small tombstones, so stale devices cannot recreate the same record. If another device edits or deletes a team while this device has unsynced edits, the cloud version is applied and those local edits are retained as a new **(saved copy)** team with a visible notice. A pending intentional deletion is retried against the latest revision. Deleting a team clears local tournament defaults that reference it and leaves existing games, scores, appearances and live scoreboards intact. Cloud deletions take effect on other devices after their next sync.

The IndexedDB version 4 migration adds sync metadata without rewriting teams or scoring history. When an old tab blocks the storage upgrade, close other Scorekeeper tabs or installed app windows and reload; do not clear site data. Firebase rules restrict `users/<uid>/teams` to that Google account and validate the payload, server timestamp and next revision. Anonymous spectators cannot read team libraries. Backups omit account bindings, device IDs and sync queues; imports make new local team IDs, which join the currently selected library. Teams, games and tournaments are cloud-backed after syncing. Local copies remain available offline.

### Game and tournament sync

The same Google sign-in automatically backs up complete games and tournaments to private `users/<uid>/games` and `users/<uid>/tournaments` records. The first sign-in includes unbound records already on the device; existing live links retain their original Google owner. Each game includes its frozen team appearances, every set/quarter, point, undo and video marker, timestamps, final status, and live-link binding. Tournament names, dates, locations and defaults sync too. App navigation and the selected active game stay specific to each device. Account switching hides the previous account's games, tournaments and pending queues, while signing out keeps the last account's offline cache.

Normal use is automatic: continue scoring on the original device, and open the same account's library elsewhere to view or export it. The scoring device can work offline and reload without losing its upload queue. **Games and tournaments are synced** means the cloud history has loaded and that account's local queue is empty. Cloud uploads run before related public score uploads, with the app open. Clearing storage or losing a device before pending changes have synced still loses those unsynced changes. Signing in after storage loss restores synced history and live URLs.

A game has one scoring device. Other devices show its scores and history with scoring and live-management buttons disabled. **Take over scoring** appears only on those devices and requires an online connection and the game's Google account. The transfer checks the latest game revision, increments a scorer epoch, and preserves the existing live URL. Server rules reject both private history and public score uploads from an older epoch, even if the original device reconnects later. If it accumulated offline points before learning of the transfer, those points and undo references are preserved in a separate standalone **(saved copy)** game without a live link. Review that copy before deciding what to keep; histories are not combined automatically. Conflicting tournament details are also preserved as a copy. Multiple tabs of the same browser share one device identity and serialize local writes.

Deletions sync as tombstones. A game can be deleted only by its scoring device; take over first to manage one from another device. Tournament deletion removes its known games atomically on the device and queues their individual withdrawals; it is refused if any of those games belongs to another scoring device. A game added concurrently on another device is retained and becomes available as a standalone game if its tournament was deleted. An offline deletion cancelled by a newer scorer transfer keeps the latest cloud game. Cloud tombstones prevent stale history from resurrecting deleted games, and pending public withdrawals survive repeated cloud snapshots. Backups remain portable and omit cloud ownership, device IDs, queues and live URLs; imports create new records that join the current account. Event sequences are validated per game so backups can contain games scored on different devices.

The version 5 IndexedDB migration adds library links and the persistent queue without clearing existing history. Game payloads use a validated, versioned JSON envelope (up to 8 MB per record), preserving empty arrays and optional fields across Realtime Database reads. Rules enforce Google-account isolation, server timestamps, sequential revisions, immutable live-link bindings, and scorer epochs. Client validation checks record IDs, set/event references and undo history before importing cloud records. Update old scorer tabs before using cross-device scoring.

### Standalone games

Matches and events may omit `tournamentId`. No placeholder tournament is created. A standalone game backup uses the same version 2 JSON envelope (`matches`, `sets`, `events`) with exactly one match and no `tournament` property. CSV tournament columns are blank for these games. Import restores a standalone game with new IDs and preserves its scoring history; existing tournament backups remain supported.

### Live score sharing

Open a match, **Sign in with Google**, choose **Start live sharing**, then **Share live score**. Anyone with the link can follow the score without signing in. Shared and copied messages contain just the live URL. New `/live/<id>` links serve team-specific preview titles, such as “Eagles vs Falcons — Live score,” before JavaScript loads. Previously shared `#/live/<id>` links, including team-name suffixes, still work; their existing preview cards may remain generic. The page shows team colors/logos, the current score, set history, final results, and when the latest score arrived. After 90 seconds without an update it says **Waiting for updates**; this is not a claim that the scorer is disconnected. Viewers reconnect automatically.

Scoring and the latest pending broadcast snapshot are committed in the same IndexedDB transaction. Uploads run separately, retry on reconnect, and coalesce offline changes. Server-enforced increasing revisions prevent delayed uploads or another tab from replacing a newer score. Sharing requires an initial connection; subsequent scoring works offline. Keep or reopen the scorer app while connected to send pending updates—iOS does not guarantee background uploads.

**Stop sharing**, match deletion, and tournament deletion queue a withdrawal. If offline, the last published score remains visible until this device reconnects with the app open. An ownership/revision record remains in Firebase after withdrawal, with the score removed, to reject delayed uploads. Only the Google account that started a link can publish updates; anonymous users and other accounts cannot change it. Signing out pauses uploads while local scoring continues; signing back into the owner account resumes pending uploads. Backups contain scoring data but do not copy publishing identities or live links. Private library sync restores synced full games and their live-link bindings after signing in on another device or after storage is cleared. The public scoreboard contains only the viewing snapshot; private cloud history is separate.

Deployment uses project `ew-volleyball-scorekeeper`. The scorer stays on GitHub Pages; public links use Firebase Hosting. To configure another project, enable Google authentication and authorize the scorer website domain, create a Realtime Database, and deploy `database.rules.json`. Copy `.env.example` to `.env.local` and fill `VITE_FIREBASE_CONFIG` with the public web-app configuration. Set `VITE_LIVE_BASE_URL` to the viewer hosting URL. These are public settings, not service-account credentials. GitHub Actions reads the corresponding repository variables. With no configuration the app still scores locally.

```sh
npx firebase login --no-localhost
npm run test:live
npm run build
npm install --prefix functions
npx firebase deploy --only functions:live-preview,hosting,database
```

Live tests require Java 21+ for Firebase's local emulator, plus installed Chromium and WebKit. On macOS, `brew install openjdk@21` is sufficient; the test runner detects Homebrew's installation without changing your shell's Java default. The suite builds into `dist-live` using a demo project and never uses production Firebase. It verifies access rules, public viewing, offline points/undo/reload, full history and tournament sync, account separation, scorer transfer, preserved offline conflicts, set results, stopping, and deletion. CI runs these tests before deploying. Firebase Hosting and database rules are deployed separately with the signed-in Firebase CLI.

The preview service requires Blaze billing. It uses one maximum instance, no minimum instances, a fractional CPU, a 10-second timeout, 60-second CDN/metadata caching, and at most 60 uncached match lookups per minute per instance. It reads the published flag and team appearance, and caches generated images for up to a minute. Both valid team logos produce a wide matchup graphic with team names and colors. If either logo is missing or cannot be decoded, the preview omits the large image and uses a compact card. The metadata/image cache holds at most 16 matches. New shares include `?preview=2` to refresh cards previously cached by messaging apps. These controls reduce costs but are not a total spending cap; spectator database and Hosting usage are billed separately. Configure a service spend cap and project-wide budget alerts in Firebase. Spend-cap enforcement can be delayed and does not cover Hosting or Realtime Database. Preview names and images can remain cached for up to two minutes after an edit or withdrawal; messaging apps can keep their own cached cards longer. Actual live scores and withdrawals use the existing real-time subscription.

Run `npm run build` before deploying functions and Hosting together: the deployment prehook packages the current built viewer entrypoint, whose assets stay on Hosting. For other projects, configure `LIVE_DATABASE_URL` and `LIVE_VIEWER_ORIGIN` in `functions/.env.<project-id>`.

### Audience analytics

On the home screen, expand **Site analytics** and sign in with Google to see page loads and browser sessions for the last 30 UTC calendar days, split between scorer and public scoreboard visits. Aggregate site traffic is available to signed-in Google publishers. Each shared game has a **Game audience** panel in its Live score controls, visible only to the Google account that owns the link, including after sharing stops. It shows total viewer sessions, sessions that viewed while the match was in progress, current viewers, and peak simultaneous live viewers. Both volleyball and football use the same tracking. Analytics begins after this version is deployed; previous visits cannot be recovered.

Counts are estimates of browser-tab sessions, not unique people. Reloads and reconnects in the same tab count once for a game; another tab, browser, device, or a new tab session can count again. Site visits count page loads, including reloads; site sessions are deduplicated per UTC day. Your own visits count too. Link-preview crawlers do not run the browser tracker. Visible, online scoreboards send a heartbeat every 30 seconds; viewers expire after 90 seconds without one. Game-status transitions send an immediate heartbeat, and final-score readers count only toward total viewers. Background tabs stop sending heartbeats. Ad blockers, privacy preferences, offline use and failed requests can reduce counts.

The tracker uses a random ID in `sessionStorage`, without analytics cookies or persistent identifiers across tab sessions. Analytics records do not include names, email addresses, IP addresses, referrers or browser fingerprints. Do Not Track and Global Privacy Control disable collection. Platform request logs are separate from these analytics records. Private deduplication IDs cannot be read by client accounts; only the function writes analytics. Scoring and viewing never wait for analytics and failed events are not queued offline.

Deploy the backend and database rules alongside the frontend:

```sh
npm run build
npm install --prefix functions
npx firebase deploy --only functions:live-preview,hosting,database
```

The `analyticsEvent` HTTP function uses the existing Firebase project, with no minimum instances, one maximum instance, and a 600-request/minute limit per warm instance. It accepts browser requests from `LIVE_VIEWER_ORIGIN` and `LIVE_SCORER_ORIGIN` (default `https://erikwiklander.github.io`). Set the scorer origin for another deployment in `functions/.env.<project-id>`. Local development never records production traffic; live tests use the local database emulator. Analytics adds function and database usage, especially while viewers are watching. Limits are operational safeguards, not a billing cap or bot-proof attribution. Per-game deduplication is bounded at 10,000 sessions; daily site tracking is bounded at 10,000 page loads. Daily records are pruned to 30 days on the next accepted site visit; game totals remain with their public link.

## AI game recaps

Completed games synced through Google sign-in receive a saved, three-short-sentence AI recap (usually 60–85 words, capped at 90 words) above the final result. It appears in the scorer and, when published, on the shared scoreboard. Offline completion syncs first, then generates online. Local-only games need Google sync before a recap can be generated. Previously completed games are not automatically backfilled on deployment; importing or syncing them for the first time counts as a new generation attempt.

The `gameRecap` Realtime Database trigger watches the small private game revision field (keeping logos and history out of event payloads), then reads the private game history, resolves undo events, and computes set/quarter results, largest leads, lead changes, and scoring runs. It sends team names, derived scoring facts, and optional scorekeeper context to OpenAI's Responses API (`gpt-6-luna`, no reasoning, `store: false`, at most 350 output tokens). No logos, account details, timestamps, or private event logs are sent. AI prose can still be imperfect; the recorded scores remain authoritative.

Recaps favor Vandegrift (school volleyball, including the VHS abbreviation) and Roots (club volleyball, including age/team variants). Favorite wins sound warmly celebratory, losses disappointed but respectful, and ties balanced. The tone is openly humorous and lively: favorite wins lead with delighted celebration, losses disappointed but good-natured humor, and jokes target the situation or our own biased fandom rather than players or opponents. Every recap retains a meaningful supported highlight, such as a scoring run, comeback, tight finish or set-to-set turnaround, told naturally with humor. Lead-change counts are reserved for unusually notable cases where they are central to the game's story. School and club results are kept separate. Tone changes apply to newly generated recaps; saved recaps are not regenerated.

Game creation includes an optional **Game context** field (up to 1,000 characters), with an editor on the game page until **Complete match**. Notes save automatically on the device after a short pause, including offline, and the latest typed note is flushed in the same local transaction as completion. Only the controlling scorekeeper can edit; completed notes are read-only. JSON backups, imports, and Google library sync preserve the field. Raw notes are not published on the live scoreboard, but the generated public recap may use their background details. The AI receives notes in a user-role message as background data; scoring facts remain authoritative when a note contradicts them.

An atomic persistent claim allows **one attempt per game**, including failures. A persistent UTC daily quota allows at most **20 attempts per Google account and 100 across the project**. Failed or quota-limited attempts do not automatically retry or regenerate. Corrected scoring histories invalidate an old recap rather than spending again. Quotas limit AI calls; they are not a cap on Firebase function/database costs. Public viewers only read saved prose and never trigger an AI call. Stopping sharing revokes access to the public recap; the owner retains their private recap.

Save the server credential using Firebase's hidden prompt (never put it in Vite variables, GitHub, source files, or a browser):

```sh
./node_modules/.bin/firebase functions:secrets:set OPENAI_API_KEY --project ew-volleyball-scorekeeper
```

Then build and deploy functions, Hosting, and database rules together. A rotated secret requires redeploying `gameRecap`. The `sharedGameRecap` trigger watches the small public match status field and mirrors an existing recap when a completed game's sharing changes; it has no API secret and never generates prose. Both triggers use one maximum instance, no warm minimum, and disabled event retries. Recap failure never blocks scoring or completion.

Tests mock provider output and use the local database emulator for owner privacy, read-only public access, summary rendering, stopping sharing, and duplicate/cost controls. No automated tests use a production API key. References: [OpenAI text generation](https://developers.openai.com/api/docs/guides/text), [GPT-6 Luna](https://developers.openai.com/api/docs/models/gpt-6-luna), [Firebase database triggers](https://firebase.google.com/docs/functions/database-events?gen=2nd), and [Firebase secrets](https://firebase.google.com/docs/functions/config-env?gen=2nd).

## Recovering interrupted live updates

Private game backups and public live updates use fresh authenticated Firebase REST reads and ETag conditional writes. A request deadline (12 seconds per operation, including authentication) retains the IndexedDB queue after network failure. Lost acknowledgements are reconciled by mutation ID and revision on the next server read; writes are not considered backed up merely because they exist in an SDK cache. Conditional conflicts are re-read with a bounded number of attempts, preserving scorer epoch fences and account ownership rules.

Worker retries use a 2–30 second backoff that notification bursts cannot bypass, with periodic retries and immediate wakeup on real reconnection. Canceled cloud subscriptions are reattached on recovery. The live status says it is waiting for the cloud backup when that prerequisite is pending, rather than rapidly switching to an upload status without sending anything. A **Retry sync** button reconnects and rebinds the workers if manual recovery is needed. Scoring and match completion remain local and never wait for cloud I/O.

A confirmed server read can repair an earlier optimistic local revision only when the queued game still belongs to this device and its scorer epoch matches. It preserves local points and never treats a lower cached listener snapshot as authority to roll back history. Updates from another scorer still use the existing conflict-copy and takeover rules.

Regression coverage includes request timeout/abort, a lost acknowledgement after server acceptance, concurrent conditional writes, optimistic-revision repair, and completing a game while writes fail despite `navigator.onLine` remaining true. Chromium and WebKit tests restore writes without a reload, online event, new score or manual retry, then verify automatic publication of the final result and saved recap display.
