# مساحة الفريق — Team Workspace (frontend prototype)

A first working **frontend prototype** of the Flutter team's shared workspace:
who is available, what each developer is working on, which project each task
belongs to, estimated completion dates, blocked tasks, who is working on which
API endpoint, and where the team lead needs to follow up.

> **This is a demonstration build.** All data is sample data stored in the
> current browser's `localStorage`. There is no server, no login, and no data
> sharing between people or devices. See [Limitations](#4-current-limitations).

The interface is in Arabic with a right-to-left layout.

---

## 1. What the current frontend includes

| Section | What you can do |
|---|---|
| **Dashboard** (`#/dashboard`) | Welcome message, a rotating motivational quote, summary cards (team size, self-reported availability, projects, open tasks), a card per developer with availability and current task, project progress, a prioritised **"Needs follow-up"** list (blocked, overdue, due soon, shared endpoints, available members with no open task), and recent task updates. All numbers are calculated from the data. |
| **Projects** (`#/projects`) | Three sample projects with progress bars (done ÷ total tasks), open/blocked counts and active API reservations. Add, edit, archive or delete projects. Filter by status. Empty states when nothing matches. |
| **Tasks** (`#/tasks`) | Create, edit and delete tasks; assign a developer; pick a project; set an estimated completion date; change status inline (To do / In progress / Blocked / Done). Moving to **Blocked** asks for a blocker description, which is shown to the team; leaving Blocked clears it. Search and filter by project, assignee and status. Filters are reflected in the URL (e.g. `#/tasks?assignee=dev-hadel`). |
| **Team** (`#/team`) | Mohammed, Hadel, Marwa and Hamza. Mohammed is shown as a Flutter developer **and** the team lead. Change availability manually (with "last updated" time), edit display name and role, add an optional Telegram username (rendered as a safe `https://t.me/…` link), and add a small profile photo for the local demo (initials are shown otherwise). |
| **API coordination** (`#/endpoints`) | Reserve an endpoint by project, HTTP method, path, work scope and developer, and release reservations. An exact duplicate (same project + method + path + work scope while active) is blocked with a message naming the current owner. Different scopes on the same endpoint are allowed, with a warning so people coordinate. |

Other details:

- Responsive from 320 px upward. The sidebar becomes an accessible slide-in menu below 1024 px.
- Keyboard support, a skip link, visible focus states, labelled icon buttons, and focus that moves into dialogs and returns afterwards. Status is always shown as text or an icon, never by colour alone.
- Short transform/opacity transitions that are switched off under `prefers-reduced-motion`.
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

The Arabic font (Noto Sans Arabic) loads from Google Fonts. When you are
offline, the app falls back to the system's Arabic font.

**Run the unit tests** (Node 18+):

```bash
node --test tests/*.test.js
```

The tests cover the data rules in `js/core.js`: validation, duplicate
reservation detection, path normalisation, Telegram parsing, derived
statistics, and sanitising stored data.

## 3. How demo data is stored

- All data lives under one `localStorage` key: `team-workspace-demo:v1`.
- On first load, the app writes sample data (four developers, three generic
  projects, sample tasks and reservations). Sample dates are relative to the
  first load, so "overdue" and "due soon" examples stay meaningful.
- Every change is validated and then saved straight away, so changes survive a
  page refresh.
- When stored data is read back, it is validated again. Invalid records are
  dropped, and the app reports how many it dropped. If the data cannot be read
  at all, the app keeps a copy under `team-workspace-demo:v1:corrupt-backup`
  and starts again from fresh sample data.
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
styles.css          Design tokens (CSS variables) and all styles
app.js              Rendering, routing, dialogs, forms, storage wiring
js/core.js          Pure data logic: seed data, validation, derived stats (also used by tests)
tests/core.test.js  Node unit tests for js/core.js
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
7. Then replace `localStorage` in `app.js` (the `Store` object) with API calls.
   `js/core.js` can stay as the shared client-side validation layer.

## Notes on the product brief

`PRODUCT_BRIEF.md` describes the Manager as an observer who has no developer
card and is excluded from team counts. For this phase, Mohammed is shown as
**one of the four developers and also the team lead**, by explicit instruction.
The brief also suggests warning about, but allowing, duplicate endpoint
reservations. This prototype instead **blocks exact duplicates** (same project
+ method + path + work scope) and only warns when the work scope is different.
Update the brief if these decisions are final.
