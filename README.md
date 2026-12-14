# مساحة الفريق — Team Workspace (frontend prototype)

A first working **frontend prototype** of the Flutter team's shared workspace:
who is available, what each developer is working on, who is the primary and
backup developer for each project, which project each task belongs to,
estimated completion dates and estimated effort, blocked tasks, who is working on which
API endpoint, and where the team lead needs to follow up.

> **This is a demonstration build.** All data is sample data stored in the
> current browser's `localStorage`. There is no server, no login, and no data
> sharing between people or devices. See [Limitations](#4-current-limitations).

The interface is in Arabic with a right-to-left layout.

---

## 1. What the current frontend includes

| Section | What you can do |
|---|---|
| **Dashboard** (`#/dashboard`) | A welcome card with quick indicators (blocked, overdue, due soon, active API reservations) and actions, plus a rotating quote. Four summary cards link to their sections: team, self-reported availability (with a distribution bar), projects (overall task completion) and open tasks (by status). Below that: the team today (availability and current task for each person, with its estimated effort), project progress with each project's primary and backup developer and open/blocked/overdue counts, a prioritised **"Needs follow-up"** list, a quick-access panel for active API reservations, and a timeline of recent task updates. All numbers are calculated from the data. |
| **Projects** (`#/projects`) | Three sample projects. Each card shows the **primary developer (المطور الأساسي)** and **backup developer (المطور البديل)**, a progress bar (done ÷ total tasks), open/blocked counts and active API reservations. Add, edit, archive or delete projects, and set or change both roles. Filter by status. Empty states when nothing matches. |
| **Tasks** (`#/tasks`) | Create, edit and delete tasks; assign a developer; pick a project; set an expected completion date and, separately, the **estimated effort (الوقت المقدر)** in hours; change status inline (To do / In progress / Blocked / Done). Moving to **Blocked** asks for a blocker description, which is shown to the team; leaving Blocked clears it. Search and filter by project, assignee and status. Filters are reflected in the URL (e.g. `#/tasks?assignee=dev-hadel`). |
| **Team** (`#/team`) | Mohammed, Hadel, Marwa and Hamza. Mohammed is shown as a Flutter developer **and** the team lead. Change availability manually (with "last updated" time), edit display name and role, add an optional Telegram username (rendered as a safe `https://t.me/…` link), and add a small profile photo for the local demo (initials are shown otherwise). |
| **API coordination** (`#/endpoints`) | Reserve an endpoint by project, HTTP method, path, work scope and developer, and release reservations. The method selector takes the method's colour (GET green, POST blue, PUT amber, PATCH purple, DELETE red), matching the badges in the list, and a preview shows the full method and path. An exact duplicate (same project + method + path + work scope while active) is blocked with a message naming the current owner. Different scopes on the same endpoint are allowed, with a warning so people coordinate. |

Other details:

- Responsive from 320 px upward. The sidebar becomes an accessible slide-in menu below 1024 px.
- Keyboard support, a skip link, visible focus states, labelled icon buttons, and focus that moves into dialogs and returns afterwards. Status is always shown as text or an icon, never by colour alone.
- Short transform/opacity motion: page and card entrances, hover and focus feedback, dialog open and close, a colour transition when the HTTP method changes, and a brief highlight on the item that was just saved. Cards with an action (project cards, the dashboard summary cards) lift 3 px with a stronger shadow and border on hover or keyboard focus, and settle back on pointer exit. Informational cards (team tiles, panels) stay still. Hover effects only apply on devices that can hover, so a tap never leaves a card raised. Under `prefers-reduced-motion` nothing moves; only colour, shadow and border feedback remain.
- Typography uses **IBM Plex Sans Arabic**, with a type scale defined as CSS variables in `styles.css` (`--fs-page`, `--fs-section`, `--fs-card`, `--fs-body`, `--fs-label`, `--fs-helper`, `--fs-button`, `--fs-badge`, with matching line heights). API paths and methods use the system monospace font, left to right.
- Validation on every form, with errors shown next to the field and in a summary. Errors stay visible until fixed.

## 2. How to run it locally

There are no dependencies and no build step.

**Option A: run a small local server (recommended)**

```bash
cd flutter_workspace-
python3 -m http.server 8000
# open http://localhost:8000
```

Any static server works, for example `npx serve .`.

**Option B: open the file directly**

Double-click `index.html`. The app works from `file://`. Some browsers handle
`localStorage` for `file://` pages differently, though, so Option A behaves
more predictably.

The Arabic font, IBM Plex Sans Arabic, is **self-hosted** in
`fonts/ibm-plex-sans-arabic/`, so nothing is loaded from external servers.
Chrome blocks web fonts on `file://` pages, so with Option B the app falls
back to the system's Arabic font (for example SF Arabic, Geeza Pro or Segoe
UI). Everything still works; use Option A to see the intended typography.

**Run the unit tests** (Node 18+):

```bash
node --test tests/*.test.js
```

The tests cover the data rules in `js/core.js`: validation, duplicate
reservation detection, path normalisation, Telegram parsing, derived
statistics, and sanitising stored data. `tests/roles-estimates.test.js`
covers project roles, task estimates, loading data saved before those fields
existed, and how newer or unreadable stored data is classified.

## Project roles and task estimates

**Primary and backup developer.** Every project has two responsibility roles:
the primary developer (المطور الأساسي) follows the project, and the backup
developer (المطور البديل) covers when the primary is away.

- To create a project with roles, open **Projects → مشروع جديد**. Under
  **المسؤولية عن المشروع**, pick the primary developer (for example هديل) and
  the backup developer (for example مروة), then **إضافة المشروع**.
- Both roles are required for a new project and must be existing team members.
- One person cannot hold both roles on the same project. Choosing the same
  person shows an error on the backup field straight away, and saving is
  blocked. The same person may hold roles on other projects.
- Roles can be changed at any time through **تعديل** (the pencil icon). A
  role that is already set can be changed but not cleared.
- Roles describe responsibility only. Setting them never reassigns tasks:
  anyone can still be assigned tasks in the project. They are not
  authentication or access control.
- Roles appear on each project card and, on one compact line, in the
  dashboard's project progress panel.

**Estimated effort (الوقت المقدر).** Each task has an estimate of how much work
it needs, separate from its expected completion date.

- Enter it in hours, in quarter-hour steps: `0.25` = 15 minutes, `0.5` = 30
  minutes, `1.5` = 1 hour 30 minutes, `3` = 3 hours. Arabic digits (`١٫٥`)
  and a comma (`1,5`) are accepted too. While you type, the dialog shows the
  value in words, for example «أي ساعة و30 دقيقة».
- It must be a positive number, in quarter hours, up to 200 hours. Anything
  else shows an Arabic error. It is required for new tasks.
- It is stored as whole minutes (`estimateMinutes`, for example 90) and shown
  as readable Arabic («ساعة و30 دقيقة», «3 ساعات») on task rows and on the
  dashboard's current-task tiles.
- It is a planning estimate. It does not move the expected date, and it does
  not track time worked or measure anyone's productivity.

**Older records.** Projects and tasks saved before these fields existed are
shown with «غير محدد» (not set). Nothing is filled in automatically. When you
edit such a record, the missing field is optional (marked «اختياري»), so you
can add it now or later. Changing a task's status, or any other field, never
adds a made-up estimate.

## 3. How demo data is stored

- All data lives under one `localStorage` key: `team-workspace-demo:v1`.
- On first load, the app writes sample data (four developers, three generic
  projects, sample tasks and reservations). Sample dates are relative to the
  first load, so "overdue" and "due soon" examples stay meaningful.
- Every change is validated and then saved straight away, so changes survive a
  page refresh.
- When stored data is read back, it is validated again. Loading never
  rewrites storage: the cleaned-up form is saved only with your next change.
  - Invalid records are dropped, and the app reports how many. Before anything
    is lost, a copy of the data as it was is kept under
    `team-workspace-demo:v1:before-cleanup-backup`. The same applies when a
    stored value would be changed (for example an unknown assignee). If the
    backup cannot be written and read back (for example on a full quota),
    **nothing is saved** and the original stays as it is; every later save
    retries the backup first.
  - An invalid role or estimate (for example a developer ID that no longer
    exists, or the same person in both roles) is cleared to «غير محدد», and
    the app says so. It is never guessed.
  - **Data saved by a newer version** (a schema version above this app's) is
    left exactly as it is. The app runs on temporary sample data that is not
    saved, and explains why. Only an explicit «استعادة البيانات التجريبية»
    replaces it, after copying it to
    `team-workspace-demo:v1:newer-version-backup`.
  - **Unreadable data** (not JSON, or not recognisable) is first copied to
    `team-workspace-demo:v1:corrupt-backup`, and the copy is read back to
    confirm it. Only then is it replaced with sample data. If the backup
    cannot be written, the original is left untouched and the app runs on
    temporary data instead.
  - An existing, different backup is never overwritten: a timestamped key
    is used instead.

**Data compatibility for roles and estimates (no migration needed).** The new
fields are additive and optional, so the schema version stays `1` and the
storage key stays `team-workspace-demo:v1`:

| Record | New field | Value when not set |
|---|---|---|
| project | `primaryDeveloperId`, `backupDeveloperId` (developer IDs) | `null` |
| task | `estimateMinutes` (whole minutes, multiple of 15, 15–12000) | `null` |

Data saved by the previous version loads unchanged. All projects, tasks,
statuses, blockers, team profiles, photos, Telegram usernames, availability
and reservations are kept, and the new fields read as `null`. You don't need
to clear `localStorage`. Fresh sample data (first run, or after a reset)
includes example roles and estimates. Saved data never gets them
automatically. One caveat: if you open data saved by this version in the
*previous* build, that build ignores the new fields and drops them on its
next save.
- If `localStorage` is unavailable (for example in some private browsing
  modes), the app still runs from memory and shows a warning that changes will
  be lost.
- Profile photos must be PNG, JPEG or WebP and at most 2 MB. They are decoded
  in the browser, cropped to a 192 × 192 square, re-encoded, and stored as a
  small data URL in `localStorage`. SVG is not accepted.
- **Reset:** use **"استعادة البيانات التجريبية"** in the sidebar to restore the
  sample data.

Files:

```
index.html          App shell, navigation, icon sprite
styles.css          Design tokens (colours, type scale, spacing, motion) and all styles
fonts/ibm-plex-sans-arabic/
                    IBM Plex Sans Arabic WOFF2 (400, 500, 600, 700) + LICENSE.txt (SIL OFL 1.1)
app.js              Rendering, routing, dialogs, forms, storage wiring
js/core.js          Pure data logic: seed data, validation, derived stats (also used by tests)
js/store.js         Loading, backups and saving of the localStorage data
tests/core.test.js  Node unit tests for js/core.js
tests/roles-estimates.test.js
                    Tests for project roles, task estimates and loading older data
login.html, css/login.css, js/login-page.js, js/auth-client.js, js/supabase-config.js
                    Login page and client (see "Backend milestone 1" and section 8)
supabase/           Supabase project: config.toml and migrations
tests/auth-db.test.js, tests/auth-network-allowance.test.js, tests/support/
                    Auth tests against a throwaway local Postgres
tests/auth-client.test.js
                    Login client tests (mocked network)
tests/task-endpoints.test.js, tests/task-endpoints-db.test.js
                    API entries of a task: local demo and shared backend
scripts/auth-smoke-hosted.mjs
                    Smoke test for the development project (opt-in)
PRODUCT_BRIEF.md    Product brief (unchanged)
```

## 4. Current limitations

- **No shared data.** Each browser on each device has its own separate copy.
  Teammates do not see each other's changes. Other tabs in the *same* browser
  are kept in sync through the `storage` event.
- **No authentication or authorization.** Anyone using the browser can edit
  everything, including other people's profiles, and can release anyone's
  reservation.
- **No real-time presence.** Availability is self-reported and only changes
  when someone changes it manually.
- **No reliable endpoint locking.** Duplicate prevention only checks the data
  in this browser. Two people on different devices can reserve the same
  endpoint at the same moment.
- **Client-side validation only.** The input validation and safe rendering
  (text is inserted with `textContent`, never `innerHTML`; links use
  `rel="noopener noreferrer"`; a restrictive Content-Security-Policy is set) are
  proportionate safeguards for a demo. They do not replace server-side
  validation and security.
- **Storage limits.** `localStorage` is usually limited to about 5 MB per site.
  If it is full, the app refuses the change and explains why.
- **Native menus.** The HTTP method selector is a native `<select>`, so its
  colour shows on the closed control. The open option list uses the browser's
  default styling, which differs between browsers.
- **Fonts on `file://`.** See [How to run it locally](#2-how-to-run-it-locally).
- **Roles are labels, not permissions.** Primary and backup developers are not
  notified, cannot be enforced, and do not limit who can edit a project.
- **Estimates are not time tracking.** There is no record of actual time spent,
  and estimates are not totalled or compared between people.

## 5. Next steps for a real shared application

1. **Authentication.** Use invite-only sign-in (for example Google OAuth
   restricted to the team domain, or magic links), with session expiry. No
   public registration.
2. **Server-side permissions.** Enforce roles on every API call: developers
   edit their own profile and availability, and only the owner (or an
   authorised lead) releases a reservation. Hiding buttons in the UI is not
   enough.
3. **Shared database.** Store developers, projects, tasks, reservations and a
   task status-history table (needed for week-over-week trends) in a hosted
   database such as PostgreSQL. Use soft deletes so history can be recovered.
4. **Safe file storage.** Upload profile photos to private object storage.
   Validate file type by content (not only by extension), strip metadata,
   re-encode, enforce size limits, and serve through authenticated or signed,
   expiring URLs.
5. **Backups.** Run automated, encrypted database backups with a tested
   restore procedure and a defined retention period.
6. **Atomic reservations.** Create reservations in a single server-side
   transaction backed by a database constraint, for example a partial unique
   index:
   ```sql
   CREATE UNIQUE INDEX one_active_reservation
     ON endpoint_reservations (project_id, method, normalized_path, normalized_scope)
     WHERE status = 'active';
   ```
   Return the existing owner when the constraint rejects an insert, so the UI
   can show the same message it shows today.
7. **Roles and estimates in the schema.** Add nullable
   `projects.primary_developer_id` and `projects.backup_developer_id`
   (foreign keys to developers, with `CHECK (primary_developer_id <>
   backup_developer_id)`), and a nullable `tasks.estimate_minutes INTEGER
   CHECK (estimate_minutes > 0 AND estimate_minutes % 15 = 0)`. Decide what
   happens to roles when a developer leaves the team (for example, set them
   to NULL and flag the project for follow-up).
8. Then replace `localStorage` in `app.js` (the `Store` object) with API calls.
   `js/core.js` can stay as the shared client-side validation layer.

## 6. Backend milestone 1: login with a member code

A first, separate backend proof of concept. The demo (`index.html`) is
unchanged and still uses `localStorage` only. No project or task data is
connected yet.

**What it does.** Each team member signs in with their own static code of
exactly 16 digits (`login.html`). There is no email, no one-time code, no
sign-up and no password reset. An administrator replaces a forgotten code,
and replacing or disabling a code ends that person's sessions immediately and
forgets their known browsers.

### Chosen design: server-side sessions in Postgres

Supabase Auth has no built-in "code only" sign-in. Its documented options all
need an email, a phone number, an identity provider or anonymous sign-ins.
Minting our own JWTs is possible with an imported signing key, but Supabase
"strongly recommend[s] against" it, and a JWT stays valid until it expires
even after sign-out. So this milestone keeps the whole login inside Postgres
and uses the Data API only as a transport:

| Concern | How it is handled |
|---|---|
| Who is calling? | The publishable key only identifies the *app* (role `anon`). Identity comes from a **session token** that the server issued after a correct code and checks on every call. |
| Code storage | Codes are generated in the database from a CSPRNG (`pgcrypto` `gen_random_bytes`, unbiased digits) and stored only as **bcrypt** hashes (`crypt()` + `gen_salt('bf', 10)`). They are returned once, to the administrator who created them. They are kept as text, so leading zeros are preserved. |
| Code check | Only on the server (`private.api_login`). Malformed, wrong and disabled codes all get the same answer: `{"ok": false, "error": "invalid_credentials"}`. |
| Sessions | 256 random bits, returned once. Only the SHA-256 is stored, with `expires_at` (12 hours), `revoked_at` and the member's credential version. The browser keeps the token in `sessionStorage` (this tab only). |
| Revocation | Every protected call re-validates the session, so revocation takes effect on the next request. Replacing a code or disabling a member revokes all of that member's sessions, deletes their device tokens and bumps their credential version. Sign-out revokes the current session. |
| Brute force | 16 random digits give 10¹⁶ possible codes, which is the main protection against guessing. Failed attempts are also counted server-side. Browsers that have never signed in share **30 failures per minute**. A browser that signed in before has its member's own allowance (**10 per 15 minutes**). No decision uses the client's IP address, because `X-Forwarded-For` can be set by the caller and an office shares one address. Attempts are processed one at a time per allowance, so parallel requests cannot slip past it. |
| Data access | All tables are in the `private` schema, which the Data API does not expose. RLS is on with no policies, and nothing is granted to `anon`/`authenticated`/`service_role`. The only callable surface is six `public.tw_*` functions: thin SECURITY INVOKER wrappers around SECURITY DEFINER functions in `private`, with `search_path = ''`. |
| Secret keys | None are used by the website or by any function. Administrators work through SQL as the database owner. |

Data API endpoints (always `POST /rest/v1/rpc/<name>` with header `apikey: <publishable key>`):

| Endpoint | Arguments | Result |
|---|---|---|
| `tw_login` | `p_code`, optional `p_device` | `{ok, session_token, device_token, expires_at, member}` or `{ok:false, error}` |
| `tw_session` | `p_token` | `{member}`, or an error `not_authenticated` |
| `tw_members` | `p_token` | team members (no credential data) |
| `tw_logout` | `p_token` | `{ok:true}` |
| `tw_admin_replace_code` | `p_token`, `p_member_id` | `{member_id, code}` (admin session only) |
| `tw_admin_disable_member` | `p_token`, `p_member_id` | `{ok:true}` (admin session only, not yourself) |

**Trade-offs to know.**
- Codes have no username, so a login compares the code with each active
  member's hash. That takes about 30–80 ms per member at bcrypt cost 10, and
  Supabase limits `anon` statements to a few seconds. This is fine for a team
  of a few dozen people.
- **Known-browser tokens.** A successful login also returns a device token,
  kept in `localStorage`. It grants no access; it only selects the member's
  own failure allowance, so other people's guesses cannot block that browser.
  At most 10 are kept per member. Replacing a code or disabling a member
  deletes theirs.
- **Not production-ready against a flood.** Someone sending more than 30 wrong
  codes a minute still blocks sign-in from *new* browsers (including a cleared
  browser, or any browser of a member whose code was just replaced) while the
  flood lasts. Section 8 adds a per-network allowance that removes this for a
  single attacker, once a trusted header is verified and switched on. Signed-in sessions and known browsers are not
  affected, and it clears about a minute after the flood stops. Fixing this
  needs a trusted client address or a CAPTCHA in front of the login, for
  example an Edge Function that is the only caller of the login function
  (`anon` must then lose `execute` on `tw_login`).
- A very large flood can still load the database with requests; the Data API
  has no built-in per-client rate limit that this design relies on.
- If the session check fails for a network or server reason, `login.html`
  keeps the token, shows no member data, and offers a retry. Only an explicit
  `not_authenticated` answer discards it. The same applies to sign-out.
- Because identity comes from this token, not a Supabase Auth JWT, RLS
  policies using `auth.uid()` do not apply. Future project and task data
  must also be served through `private` functions that call
  `private.require_session()`.

### Administrator guide (development project only)

Work only on **team-workspace-dev** (`puxzezsefkbhbyjecbfm`). Never paste a
member's code into chat, tickets, commits or screenshots. Give each code to
its owner privately.

1. **Apply the migration** (after review):
   `supabase link --project-ref puxzezsefkbhbyjecbfm`, then `supabase db push`.
2. **Create the first administrator** in the Dashboard's SQL Editor (it runs
   as the database owner):
   ```sql
   select member_id, code from private.provision_member('اسم المسؤول', true);
   ```
   The code appears once, in the result. It is not stored anywhere readable.
3. **Add each member** the same way, with `false` (or without the second
   argument):
   `select member_id, code from private.provision_member('هديل');`
4. **Replace a forgotten code.** Either call `tw_admin_replace_code` with an
   administrator session, or run SQL:
   `select private.issue_code('<member-id>');`
   This returns the new code and immediately ends all of that member's sessions.
5. **Disable someone** (code removed, sessions ended):
   `select private.disable_member('<member-id>');`
   To let them back in, issue a brand-new code:
   `select private.enable_member('<member-id>');`
6. **List members** (no codes are visible):
   `select id, display_name, is_admin, disabled_at from private.members order by display_name;`
7. **Connect the login page.** Put the project's **publishable** key in
   `js/supabase-config.js`. Never use a secret or service-role key there.
8. **Tune limits** if needed: `update private.auth_settings set ...`
   (session lifetime, attempt windows, limits, devices per member, bcrypt cost).

### Tests

- `node --test tests/*.test.js` runs everything. `tests/auth-db.test.js`
  starts a throwaway local Postgres, recreates Supabase's API roles and
  default grants (`tests/support/supabase-shim.sql`) and applies
  `supabase/migrations/` as a non-superuser owner. It then checks:
  - sign-in for two members;
  - wrong and malformed codes;
  - that unauthenticated callers and the API roles can read nothing;
  - admin-only actions;
  - replaced and disabled codes, and revoked, expired and logged-out
    sessions;
  - rate limits and code generation.

  It needs the Postgres server binaries (`initdb`, `pg_ctl`, `psql`; set
  `PG_BIN` if they are not on `PATH`) and is skipped otherwise. Codes exist
  only in memory for the test run.
- `scripts/auth-smoke-hosted.mjs` repeats the key checks over HTTP against
  the development project. It refuses any other project, takes credentials
  only from environment variables, creates temporary `is_test` members,
  never prints codes, and at the end deletes only the members that run
  created (other test members are left alone).
- After a successful sign-in `login.html` opens the dashboard. The dashboard
  is **not** protected by the login: all its sections are still local demo
  data.

## 7. Backend milestone 2: shared workspace (development only)

**Not production-ready.** Use temporary test members and non-sensitive data.

After signing in on `login.html`, `index.html` shows the team's shared
profiles, availability, projects, tasks, endpoint reservations and dashboard
counts. Without a session it shows the local demo, unchanged. The page says
which of the two you are looking at.

Requires `supabase/migrations/20261213130000_shared_workspace.sql` to be
applied to the development project.

| Action | Who (enforced in the database) |
|---|---|
| Read everything | any signed-in member |
| Edit a profile or availability | that member only |
| Create a project | any developer |
| Edit a project | creator, primary, backup or lead |
| Archive or delete a project | creator or lead (a creator cannot delete one holding others' work) |
| Create and assign a task | any developer |
| Edit a task | assignee, creator or lead |
| Delete a task | creator or lead |
| Reserve an endpoint | any developer, in their own name |
| Release a reservation | its owner or lead |
| Any change | never a manager |

"Lead" is `is_admin`. To make a member a read-only manager, run as the
database owner: `update private.members set is_manager = true where id = '…';`

- Data reloads when you change page, return to the tab, or press «تحديث».
  There are no live updates.
- A save based on an outdated project or task is refused and the data is
  reloaded. A refused or failed save does not keep what you typed.
- The manager KPI dashboard is not built. A manager sees the normal screens,
  and the server refuses their changes.
- Members are still added and codes issued through SQL.

## Font licence

IBM Plex Sans Arabic is © 2017 IBM Corp., with Reserved Font Name "Plex",
licensed under the [SIL Open Font License 1.1](fonts/ibm-plex-sans-arabic/LICENSE.txt).
The WOFF2 files are unmodified copies from the official
[IBM/plex](https://github.com/IBM/plex) repository (`packages/plex-sans-arabic`).

## Notes on the product brief

`PRODUCT_BRIEF.md` describes the Manager as an observer who has no developer
card and is excluded from team counts. For this phase, Mohammed is shown as
**one of the four developers and also the team lead**, by explicit instruction.
The brief also suggests warning about, but allowing, duplicate endpoint
reservations. This prototype instead **blocks exact duplicates** (same project
+ method + path + work scope) and only warns when the work scope is different.
Update the brief if these decisions are final.

## 8. Login: finishing work (page, sessions, network allowance, recovery)

### The login page
`login.html` + `css/login.css` (all classes prefixed `lg`, built only on the
shared tokens and base components in `styles.css`). Two columns from 880 px,
one compact column below. The mark is an original SVG: two blue shards and a
small diamond inside code brackets. It assembles once on load (transform and
opacity, about 0.8 s) while the form is already usable; with
`prefers-reduced-motion` it is shown finished and nothing moves.

The code field is `type="password"` with `inputmode="numeric"` (never
`type="number"`, which drops leading zeros), `autocomplete="current-password"`
for password managers, and a show/hide toggle (`aria-pressed`). Pasted text
with spaces, dashes, direction marks or Arabic-Indic digits is normalised. 16
ticks show how many digits were typed, never which. The code is sent only in a
POST body, is cleared from the field after a successful sign-in or when the
page is left, and is never logged.

### Session behaviour
| Situation | What happens |
|---|---|
| Correct code | Server creates a session; the page confirms it with `tw_session` before showing anything protected, then opens the workspace. |
| Wrong code / too many attempts | Generic Arabic error next to the field. |
| Network error while signing in | Error shown, code kept, press «دخول» again. |
| Refresh / reopen the page in the same tab | Session re-checked with the server and restored. |
| Server unreachable while checking | Retry state; token kept; no protected data shown. |
| Expired, revoked, replaced code, disabled member | Server answers `not_authenticated`: token dropped, «انتهت الجلسة» notice. |
| «تسجيل الخروج» succeeds | Session revoked on the server; green notice says the server confirmed it. |
| «تسجيل الخروج» cannot reach the server | Stays signed in and says the session is still valid. «إزالة الجلسة من هذا المتصفح فقط» then removes it locally, with a warning that the server did **not** revoke it (it expires within 12 hours, or replace the member's code to end it now). |
| Workspace backend not deployed (`tw_workspace` missing) | Honest message, banner corrected, and a link to the local demo (`index.html?local=1`), still labelled as local demo data. |

**Why `sessionStorage`.** The session token lives in this tab only and
disappears when the tab closes, so a shared computer does not stay signed in.
The cost: each new tab signs in again, and any script running on the page
could read it (there is no HttpOnly cookie, because the Data API is a
different origin). The CSP allows scripts only from this site, and adds
Trusted Types on the login page, so injected HTML cannot run script. The
device token in `localStorage` grants no access; it only selects the rate-limit
allowance.

**CSP note.** The policy is in a `<meta>` tag, where `frame-ancestors` is
ignored. When the site is hosted, also send `Content-Security-Policy:
frame-ancestors 'none'` (or `X-Frame-Options: DENY`) as an HTTP header so the
login page cannot be framed.

### Network allowance (fixes the new-browser lockout, once switched on)
Migration `20261213233000_login_network_allowance.sql` (new; the applied
migration is not edited, and it does not depend on the shared-workspace
migration):

- Browsers without a device token still share one cap (30 failures a
  minute), so the total guessing rate is **unchanged**.
- In addition, each network gets its own allowance (10 failures per 15
  minutes; IPv6 grouped by /48), checked first. Attempts it refuses are not
  counted, so one network cannot fill the shared cap. To keep it full an
  attacker needs about 45 different networks.
- The network comes from **one** request header named in
  `private.auth_settings.client_ip_header`. It is **off** (`null`) until
  someone verifies, on the real Supabase project, that callers cannot forge
  that header. If a forgeable header were configured by mistake, the shared
  cap still applies: the result is never weaker than before.
- Offices: up to 10 failed *new-browser* attempts per 15 minutes per office
  address. Known browsers are unaffected. Tune `max_failures_per_client`.
- No gateway, Edge Function, CAPTCHA or new account is needed, and there is
  no second login path that could bypass it.

**Apply it (development only, after review).** `supabase db push` would also
push the pending shared-workspace migration, so either review both and push
both, or apply this one alone in the Dashboard SQL Editor:
1. Dry run: paste `begin;` + the file + `rollback;` and run it. It must finish
   without errors.
2. Run the file for real, then record it:
   `insert into supabase_migrations.schema_migrations (version, name) values ('20261213233000', 'login_network_allowance');`
3. Later, pushing the shared-workspace migration then needs
   `supabase db push --include-all`, because it is older.

**Status on team-workspace-dev (2026-12-14):** all four migrations are applied
with `supabase db push`, and the header `cf-connecting-ip` is verified and
switched on (a request that forges it gets HTTP 403). Not yet tried from a
second network. The setting is data, not a migration: repeat these steps for
any other project.

**Verify the header, then switch it on.** In the SQL Editor:
1. `update private.auth_settings set client_ip_header = 'cf-connecting-ip';`
2. From your computer, send one wrong code with forged headers (a random
   16-digit code, never a real one):
   ```bash
   curl -s -X POST "https://puxzezsefkbhbyjecbfm.supabase.co/rest/v1/rpc/tw_login" \
     -H "apikey: <publishable key>" -H "Content-Type: application/json" \
     -H "CF-Connecting-IP: 203.0.113.9" -H "X-Real-IP: 203.0.113.9" -H "X-Forwarded-For: 203.0.113.9" \
     -d '{"p_code":"'$(LC_ALL=C tr -dc 0-9 </dev/urandom | head -c 16)'"}'
   ```
3. `select client_key from private.login_attempts order by id desc limit 1;`
   It must be **your real public address** (IPv6: its /48 block). If it is
   `203.0.113.9`, null, or the same internal address for everyone, that
   header is not usable: try `x-real-ip`, then `x-forwarded-for` with
   `client_ip_hop` 0 or 1, and repeat.
4. Repeat from a second network (for example a phone hotspot); the key must
   change.
5. If no header passes, set it back: `update private.auth_settings set client_ip_header = null;`

### Recovery
- **Forgotten code:** an administrator calls `tw_admin_replace_code`, or runs
  `select private.issue_code('<member-id>');` as the database owner. Old
  sessions and known browsers end at once.
- **The only administrator forgot their code (first-admin recovery):**
  someone with access to the Supabase Dashboard of the project opens the SQL
  Editor (it runs as the database owner) and runs
  `select private.issue_code(id) from private.members where is_admin and disabled_at is null and display_name = '<name>';`
  The Dashboard account is the root of trust (turn on MFA for it); there is
  no recovery inside the app.
- **New member:** `select member_id, code from private.provision_member('<name>');`
  Hand the code over privately; never paste it into chat, tickets or commits.


## 9. Several API endpoints per task

A task can describe a whole feature (for example "Login feature") and list
every endpoint it needs. Optional: a task may have none.

**How to use it.** Open *New task* or *Edit task* → section
**«واجهات API المرتبطة بالمهمة»**:
- *Known endpoints in the project*: native checkboxes built from the
  project's reservations (active and released) and from its other tasks.
  Search filters the list. Each row shows the method, the path and who holds
  an active reservation on it.
- *Add manually*: method + path + optional work note. Enter adds the
  endpoint; it does not submit the task.
- Every linked endpoint has its own optional note, and a *Remove* button that
  removes only that entry.
- Changing the task's project while entries are selected asks first: keep
  them (only links to the old project's reservations are dropped), remove
  them, or undo the project change. Saving is blocked until you choose.

Task cards show the count and the first three `METHOD /path` labels; the
*Details* button opens the full list with notes and current reservation
holders. Task search also matches endpoint paths and notes.

**Data model.** Reservations (`private.reservations`) are developer claims
with a scope that get released; they are not an endpoint catalogue. So each
task stores its **own entries**: `task.endpoints = [{ method, path, note,
reservationId }]`. `reservationId` (or `null`) only records which
reservation an entry was picked from. It must be for the same endpoint in the
task's project, checked in the browser and on the server.

| | Task entry | Reservation |
|---|---|---|
| Says | "this task needs this endpoint" | "I am working on this endpoint, for this scope" |
| Created by | anyone who can edit the task | a developer, in their own name |
| Effect on the other | none: linking never reserves, removing never releases | releasing never changes task entries |
| Same endpoint twice | not in one task; fine across tasks | not with the same scope (unchanged rule) |

The details view offers *Reserve this path…*, which opens the normal
reservation form pre-filled; nothing is reserved until you confirm it there.

**Rules and limits** (`js/core.js` `LIMITS`, enforced again by the database):
- methods `GET POST PUT PATCH DELETE`; path 2–200 characters, starts with
  `/`, only `A–Z a–z 0–9 - . _ ~ / { } :` and `%`, no spaces, `?` or `#`;
- note at most 300 characters, one line; at most **50 entries per task**;
- one entry per endpoint in a task. Endpoints are compared exactly as the
  reservations already compare them (`normalizePath`): the path is stored and
  shown as typed, but the comparison ignores letter case, repeated or
  trailing slashes, and parameter names. Known limitation, unchanged on
  purpose and covered by regression tests: `/Users/{id}` and `/users/:userId`
  count as the same endpoint.

**Local demo.** The field is additive (schema version stays `1`). Data saved
before loads unchanged with an empty list and is not rewritten on load;
descriptions are never parsed for endpoints. Damaged entries are dropped as
repairs, after the usual verified backup. No sample endpoints are seeded.

**Shared mode.** Migration `20261213235900_task_endpoints.sql` (additive; it
needs `20261213130000_shared_workspace.sql` and changes no auth function):
- new table `private.task_endpoints` (RLS on, no grants to API roles);
- `tw_save_task` takes an optional `endpoints` list and replaces the task's
  entries **in the same transaction** as the task, so a refused entry leaves
  the task unchanged. Omitted or `null` (older clients) leaves entries as
  they are. Authorisation is the task's: assignee, creator or lead; never a
  manager; every call validates the session token;
- `tw_workspace` returns each task's `endpoints` and `features.taskEndpoints`.
  Without it the dialog says the feature is not enabled on the server yet.

In shared mode the task dialog now stays open until the server confirms the
save. If the server refuses, the error is shown inside the dialog and
everything typed stays there.

**Hosted status (2026-12-13).** Not applied. On team-workspace-dev,
`tw_workspace` does not exist yet (`20261213130000_shared_workspace.sql` is
still pending), and the CLI cannot read the migration history from this Mac
(pooler port 5432 times out). Apply in order, after review, development only:
`20261213130000_shared_workspace.sql` → (`20261213233000_login_network_allowance.sql`,
see section 8) → `20261213235900_task_endpoints.sql`.

**Tests.** `tests/task-endpoints.test.js` (validation, catalogue, local
storage, compatibility) and `tests/task-endpoints-db.test.js` (server
validation, atomic saves, authorisation, another session reading after
reload, concurrent duplicate reservations) run with `node --test tests/*.test.js`.


## 10. Vercel preview (development backend)

The site is static, so Vercel serves the files as they are (no build step).

- **What is uploaded:** `.vercelignore` is an allowlist. Only `index.html`,
  `login.html`, `app.js`, `styles.css`, `css/`, `js/`, `fonts/` and
  `vercel.json` leave this machine. Migrations, `supabase/.temp` (CLI state),
  tests, scripts, docs and local env files are never uploaded. Add any new
  website file or folder to the allowlist.
- **Backend:** `js/supabase-config.js` holds only the project URL and the
  publishable key of team-workspace-dev, and the pages' Content Security
  Policy allows connections to that project alone.
- **Headers** (`vercel.json`): no framing, `nosniff`, no referrer, no
  indexing, and `no-cache` on HTML/JS/CSS so a new deployment is picked up.
- **Deploy a preview** (never production while this is a test build):
  `npx vercel@latest deploy` from the repository root. Without `--prod` the
  result is a Preview deployment.
- The login's per-network allowance is unaffected: browsers call Supabase
  directly, so `cf-connecting-ip` is still the visitor's own address.
