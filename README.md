# 🌌 QUASAR

A real chat site for you and your friends — accounts, friends, groups, threads,
reactions, polls and file sharing. Built to publish on **Netlify**.

**Voice calls and screen sharing** between two friends, peer-to-peer. No
servers/guilds: the unit is a **conversation** (a private message, a group
message, or a group).

## What's in it

**Accounts & identity**
- ✨ **Nitro is a gift**, not a paid tier and not automatic. The owner and staff
  can grant or revoke it on any account. With it: 50 MB uploads (sent in parts,
  so Netlify's ~6 MB request cap does not apply), 500 MB per account, animated
  avatars, profile **banner pictures**, custom emoji usable in **every** chat
  (200 per chat), jumbo emoji, 4000-character messages and a Nitro badge.
  Without it: 8 MB per file, 200 MB per account, still avatars, banner colours,
  50 emoji per chat usable in that chat, 2000-character messages. Every chat
  feature is free either way, and every limit is enforced on the server.
  Calls and screen sharing are free for everyone — Nitro never gates them.
- Installable app: web manifest, offline shell service worker (never caches
  `/api` or `/ws`), icons, and an env-driven `/.well-known/assetlinks.json` so a
  PWABuilder APK opens without an address bar
- Gold **👑 OWNER** badge for the site owner (`SITE_OWNER_USERNAME`, default
  `M1RD1T0R`) and a red **🛡 STAFF** badge for staff (`SITE_STAFF_USERNAMES`,
  default `realghxzt`, plus anyone the owner promotes). Both decided server-side
  and impossible to forge from the browser.
- Username + password. Passwords hashed with **scrypt**; sessions stored only as SHA-256 hashes
- Profile: display name, pronouns, bio, accent colour, banner colour **or picture**, emoji **or uploaded image** avatar (GIFs animate)
- Custom status (text + emoji) and presence: online / idle / do not disturb / invisible
- 365-day **sliding** sessions (the timer resets on use, so notifications keep
  working), the sign-in IP recorded for IP bans, a device list you can revoke
  from, password change with "sign out other devices"
- **Conversation-aware Web Push notifications**: the sender's picture is
  the notification icon, messages group per conversation with a running count,
  mentions get their own wording and stay on screen until dismissed, every
  notification carries **Open** and **Mark as read**, and the app icon badge
  shows the unread total. Do not disturb is respected (mentions still arrive),
  per-conversation mute levels too, and dead subscriptions are pruned.
  VAPID keys are generated once and stored in the database, up to 6 devices per
  account, no third-party service and no keys to paste. On iOS it requires Add
  to Home Screen.
- Right after creating an account the app offers notifications by itself
  ("Stay in the loop" → **Turn on notifications**), because a browser only shows
  its permission prompt inside a real tap. Accounts made before this version get
  the same offer once per device, so nobody has to hunt for the switch.
  Settings → Notifications turns everything off again, per device.
- Data export (JSON) and account deletion

**Friends**
- Send / accept / decline / cancel requests, remove friends
- Friends list with live presence, filterable by Online / All / Pending / Blocked
- Block and unblock — blocks stop private messages in both directions

**Messaging**
- Markdown: `**bold**`, `*italic*`, `__underline__`, `~~strike~~`, `||spoiler||`,
  `` `code` ``, fenced code blocks, `> quotes`, headings, lists, links
- `@username` mentions with autocomplete, highlighting and mention badges; `@everyone`
- Edit (with full edit history), delete, pin, reply with quotes, save/bookmark
- Emoji reactions, including **custom emoji** (`:name:`) added per chat and usable in every chat
- **Threads** on any message
- **Polls** with single or multiple choice and optional closing time
- Attachments: images, video (including `.mkv`), audio, PDFs and files, with drag-and-drop, paste and a lightbox
- Typing indicators, unread dividers, day dividers, jump-to-message, permalinks
- Per-conversation drafts, slowmode, per-conversation nicknames
- Slash commands: `/shrug` `/tableflip` `/unflip` `/lenny` `/me` `/spoiler` `/roll` `/poll`

**Site moderation (owner + staff)**
- Site-wide bans: account, IP, or both. Presets from 1 hour to forever, or any
  custom number of minutes/hours/days. Reasons are shown to the banned account.
- Sessions are kept, so a timed ban simply stops being enforced at expiry —
  every request returns `403` with the reason until then, and sign-in is refused
- Signup and login from a banned IP are refused; the IP comes from the account's
  last sign-in
- Settings → **Site bans** lists every active ban with a Lift button
- Guard rails: no self-ban, nobody bans the owner, only the owner bans or unbans
  staff, only the owner manages the staff role
- Gift/revoke Nitro from a profile or from Settings → Nitro, which lists holders

**Groups & moderation**
- Roles: owner / admin / member, with a real permission matrix
- Kick, ban (with reasons), unban, timeouts, role changes, ownership transfer
- Invite links with max-uses and expiry, revocable
- Group name, topic, icon, slowmode
- Audit log of every moderation action
- Custom emoji management

**Calls & screen sharing**
- One-to-one **voice calls** with a friend: a call button in the private chat
  header, on every friends-list row and on a friend's profile
- The person you call gets a ringing card with **Answer** / **Decline**, a
  generated ring tone and vibration; a missed call rings their phone through
  push if the app is closed
- **Screen sharing** during a call — whole screen, one window or a browser tab,
  with the browser's own picker. Either side can start or stop mid-call, and the
  shared screen appears in a resizable stage with a full-screen button
- Mute, deafen, live call timer, "they muted" indicator, and `Alt M / D / S / Q`
- **Peer-to-peer WebRTC**: audio and screen go straight between the two browsers.
  The server only relays the introductions, so calls cost the site owner no
  bandwidth and no recordings exist anywhere
- Permission is checked server-side: friends, or people who share a chat.
  Strangers cannot ring you, blocked accounts cannot ring you, Do not disturb
  declines automatically, and invites are rate-limited
- STUN works out of the box; add `TURN_URLS` / `TURN_USERNAME` / `TURN_CREDENTIAL`
  if you want calls to survive networks that block direct connections

**Interface**
- Conversation-first layout: rail → conversation list → chat → member panel
- **Messages home**: friends strip with live presence, conversation list with
  last message / time / unread, a friend-request banner, Add friend and a
  new-message menu — reachable without opening the mobile drawer
- Quick switcher (`Ctrl/⌘ K`), message search with `from:` `in:` `has:` `is:pinned` filters
- **Double-tap a message** (phone) or **double-click** it (computer) to drop a
  ✅ reaction, with a pop animation; tapping the chip takes it back
- Right-click context menus, hover toolbars, keyboard shortcuts
- **The computer version is the same app**: rail, conversation list, chat and
  member column side by side, `Ctrl/⌘ K` to jump anywhere, `Alt ↑/↓` to walk the
  conversation list, `Esc` to close whatever is open, and Settings →
  **Desktop app** to install it as a window on Windows, macOS or Linux
- Emoji picker that survives the phone keyboard: no focus steal on touch,
  repositions on resize instead of closing, an explicit X, 42px tap targets
- Dark and light themes, compact mode, four text sizes, reduced motion
- Desktop notifications and sounds, per-conversation mute / mentions-only
- Mobile layout with a slide-out conversation drawer

## How your chat survives

The browser holds only a random session token. Everything else lives in Postgres,
keyed to your user id:

```
users ──< room_members >── rooms ──< messages ──< reactions
  │                            │        ├──< message_edits
  ├──< sessions                │        ├──< poll_votes
  ├──< friendships             │        └── attachments (JSON) → uploads → Blobs
  └──< bookmarks               └──< threads, invites, room_bans, audit_log, custom_emoji
```

Signing in on a new device issues a new token for the same user id, so the whole
history is there immediately. `room_members.last_read_seq` drives unread counts;
`last_mention_seq` drives mention badges.

## Quick start (local)

```bash
npm install
createdb quasar
export DATABASE_URL="postgres://user:pass@127.0.0.1:5432/quasar"
npm run migrate
npm run dev            # http://localhost:3000
```

## Publishing it

See **[DEPLOY.md](DEPLOY.md)**. Short version: unzip, log in to Netlify, drag the
folder onto <https://app.netlify.com/drop>. Netlify provisions the database and
file storage and applies the migrations during the build.

**No API keys or tokens are required.** Verify with `/api/health` →
`{"ok":true,"name":"QUASAR","realtime":true}`.

## Layout

```
netlify/server/index.mjs        Netlify Server entry (exports an http.Server)
netlify/database/migrations/    0001 base schema, 0002 social + rich messaging
lib/
  api.mjs                       Router + account routes
  core.mjs                      Shared helpers, message shaping, cookie auth
  auth.mjs                      scrypt, sessions, device list, throttling
  social.mjs                    Friends, blocks, profiles, presence
  rooms.mjs                     Groups, DMs, members, moderation, invites, emoji
  messages.mjs                  Send/edit/delete/pin, threads, polls, search
  markdown.mjs                  Escaping markdown renderer + mention parsing
  permissions.mjs               Role matrix
  files.mjs                     Upload + authenticated file serving
  storage.mjs                   Netlify Blobs, local-disk fallback
  realtime.mjs                  WebSockets: per-room + per-user inbox, call relay
  calls.mjs                     ICE config, who may call whom, caller card
  db.mjs / validate.mjs         Postgres pool + migrations, input limits
  node-server.mjs               Local dev server (static + API + WS)
public/
  index.html, styles.css
  js/                           ES modules, no build step
deploy-fallback/                Optional Functions-only version (inactive)
test/api.test.mjs               95 backend checks
test/admin.test.mjs             65 staff / ban / push checks
```

## Tests

```bash
createdb quasar_test
npm test
```

```bash
npm run test:nitro         # 71 checks: Nitro tiers, chunked uploads, assetlinks
npm run test:admin         # 65 checks: staff, gifting, bans, push, sessions
npm run test:regressions   # 48 checks: mobile, avatar, owner badge
npm run test:ui            # 80 checks: browser flows
npm run test:nitro-ui      # 57 checks: Nitro in the browser, desktop + phone
npm run test:admin-ui      # 53 checks: red badge, ban dialog, phone status
npm run test:home-ui       # 43 checks: Messages home, desktop + phone
npm run test:usage         # 28 checks: request counts, caching, quiet mode
npm run test:db            # 16 checks: database precedence + migrations survive bundling
npm run test:badge         # 12 checks: Netlify badge never covers Send
npm run test:fixes         # 50 checks: avatar clipping, double-tap ✅, notification offer
npm run test:calls         # 58 checks: a real WebRTC call + screen share between two browsers
npm run test:desktop       # 62 checks: every feature at 1440px and 1920px
```

**738 assertions across 14 suites.** The call suite launches two Chromium pages
with a fake microphone and a fake screen, rings one from the other, answers,
mutes, shares a screen, checks that real video frames arrive on the other side,
and hangs up. It also kills one socket mid-call to prove the call survives the
reconnect Netlify forces every half hour, then repeats the keyboard paths on the
desktop viewport.

The browser suites need the dev server running on `:3000` and Playwright's
Chromium (`npx playwright install chromium`).

95 checks against a real HTTP + WebSocket server and a real Postgres database,
on a separate test database that is truncated first. Covers accounts, friends,
blocks, profiles, markdown and XSS safety, mentions, edits, deletes, pins,
bookmarks, threads, polls, roles, kick/ban/timeout, slowmode, invites and their
limits, uploads and access control, custom emoji, search filters, DMs, sessions,
preferences, unread and mention counts, WebSocket delivery, and history
surviving a full server restart.

The Nitro suite adds 71 more: the two tiers (owner holds Nitro, an ordinary
account does not, and its 8 MB / 200 MB / 50-emoji / 2000-character limits are
refused server-side), a 9 MB file split into three parts and reassembled
byte-for-byte, every upload guard (too big, wrong type, missing part, another
account's upload, out-of-range part, abort, signed out), banner pictures
including "a text file is not a banner", emoji created in one chat rendering and
reacting in another for a Nitro holder and being refused for everyone else, the
generated assetlinks file, and the manifest/service-worker/icons.

The admin suite adds 65: staff seeding and promotion, gifting and revoking Nitro,
timed / custom / permanent bans, IP bans blocking signup and login, ban expiry,
unban, the self-ban and owner guard rails, 365-day sliding sessions, and push
subscribe / dedupe / unsubscribe plus the service-worker handlers.

57 + 53 browser checks cover the same ground in the UI at 1280px and on a 392px
phone: the red staff badge, the owner-only tools, the ban dialog's presets and
custom length, the site-ban list, the gift roster, the notification toggle, the
status picker reachable from Settings, and what a non-Nitro account sees.

## Staying inside Netlify's free allowance

Netlify's free plan is metered in credits, and a chat app can burn through them
without anyone typing. The client is deliberately quiet:

- **No requests while the app is hidden.** `pauseRealtime()` stops polling and
  reconnect timers on `visibilitychange`; `resumeRealtime()` catches up once on
  return. Web Push covers the closed/backgrounded case.
- **No polling when a socket is live**, and the 60-second safety-net room refresh
  is skipped entirely when the inbox socket is up.
- **Adaptive polling** when sockets are blocked: 4s after activity, backing off to
  30s after three quiet ticks. `syncState()` returns whether anything changed.
- **Exponential reconnect backoff** for both sockets, 5s → 60s, reset on open.
- **Cache-first static files.** `scripts/build.mjs` stamps `sw.js` with a SHA-256
  of `public/` (excluding `sw.js`), so a deploy always invalidates the cache and
  repeat visits cost no bandwidth. `/api/*` and `/ws` are still never cached.

`npm run test:usage` counts real requests to prove it: zero while hidden, zero
with a live socket, and at most 6 state requests in 20 seconds when forced to poll.

## Moving a site to another Netlify project

Netlify auto-provisions an **empty** database for every new project, and
`NETLIFY_DB_URL` normally wins. Set **`QUASAR_DB_URL`** on the new project to the
old database's connection string (Database → production branch → *Copy connection
string*) and it takes precedence, so accounts, messages, roles and bans carry
over. `DATABASE_URL` is deliberately kept *below* `NETLIFY_DB_URL` — a site can
hold a leftover external string alongside the provisioned one, and promoting it
would silently switch a live site onto the wrong database.

Netlify flattens the server into one directory and ships only what the bundler
can trace through imports, so `.sql` files read with `fs` are absent at runtime —
both `netlify/database/migrations/` and a copy under `lib/`. `scripts/build.mjs`
therefore also generates **`lib/schema-sql.mjs`**, a normal module holding the
SQL, and `migrationList()` falls back to it. `test/db-pick.mjs` recreates that
exact layout (no `.sql` files anywhere) and proves the tables still get built.

The startup timeout is 60s with one retry, because a suspended external Postgres
can take seconds to wake — at 8s the whole transaction rolled back on every boot.
The race timer is cleared on success so it cannot hold the event loop open.
`/api/health` reports `migrationError` when the schema step fails.

Uploaded files live in per-project Netlify Blobs and do not follow; see
`START-HERE.txt` for the phone-only walkthrough.

## Security notes

- Markdown is rendered **on the server**: all input is HTML-escaped before any
  formatting rule runs, so raw HTML in a message can never survive. Link schemes
  are restricted to `http`, `https` and `mailto`.
- Uploads are MIME-allowlisted, size-capped and quota-limited. Files are served
  through the API with a membership check, never from a public directory.
- Chunked uploads keep the declared filename, type, room and size in a
  server-side manifest, verify the assembled byte count, and only accept parts
  from the account that started the upload. Parts are deleted after assembly.
- The service worker never caches `/api/*`, `/ws` or `/.netlify/*`, so no token
  or message body is written to the browser cache.
- Uploads go to Netlify Blobs unconditionally (never gated on `process.env.NETLIFY`,
  which Netlify Server does not set). `/api/health` runs a write/read/delete probe
  and reports `storage.backend`, so ephemeral-disk mistakes are visible.
- Gallery formats a browser cannot display (HEIC/HEIF) are re-encoded to JPEG
  client-side, and every profile picture is read back before it is saved.
- Media loads via an **httpOnly, SameSite=Lax** cookie because `<img>` cannot send
  an `Authorization` header. Every mutation still requires the Bearer token, and
  cookie auth is accepted for `GET` only.
- Login attempts are throttled per username **and** per IP; sends are burst-limited.

## Caveats

- Usernames are 3–20 characters, letters/numbers/underscores, case-insensitive.
- Passwords are 8+ characters. There is no email, so **there is no password reset**.
- Set `INVITE_CODE` to require a code at signup for a friends-only site.
- Netlify Server is in Early Access: free now, credit-metered later, idles to zero
  after 5 minutes, and caps a WebSocket at 30 minutes (the client reconnects
  automatically).
