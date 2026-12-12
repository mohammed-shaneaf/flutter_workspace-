# Product Brief: Team Workspace

**Author:** Mohammed Shaneaf (Team Lead)
**Date:** 2026-12-12
**Status:** Draft — pending team lead review

---

## 1. Problem and Product Goals

### Problem

The team currently lacks a shared space to coordinate work across multiple projects. This creates several recurring friction points:

- It is not obvious at a glance what each developer is working on or whether they are blocked.
- Two developers may independently start work on the same API endpoint, leading to merge conflicts or duplicated effort.
- Availability is communicated informally (chat messages, verbal check-ins), making it easy to miss.
- There is no lightweight record of tasks per project, so the team lead must ask around to get a status picture.
- Adding new projects or developers has no structured process.

### Product Goals

1. Give the entire team a single place to see project and task status in real time.
2. Let developers self-report availability and blockers without needing a synchronous stand-up.
3. Prevent endpoint duplication through an explicit reservation mechanism.
4. Give the team lead a one-page KPI dashboard (executive view) for oversight across all projects and people.
5. Keep the tool lightweight and self-managed — not a heavyweight project-management suite.
6. Support the team's culture through team-chosen motivational quotes.

### Non-Goals (v1)

- Automatic time tracking or activity monitoring.
- Integration with version control systems.
- Billing, invoicing, or client-facing features.
- Real-time collaborative editing of tasks.

---

## 2. User Roles and Permissions

### Developer

The default role for every team member.

| Capability | Allowed |
|---|---|
| View all projects, tasks, and profiles | Yes |
| Edit their own profile (name, photo, availability, Telegram link) | Yes |
| Create a new project | Yes |
| Archive a project they created | Yes |
| Add any developer to a project they belong to | Yes |
| Create and update tasks they own | Yes |
| Mark their own tasks blocked / unblocked | Yes |
| Assign a task to any developer (including themselves) | Yes |
| Reserve an endpoint | Yes |
| Release their own endpoint reservation | Yes |
| View all endpoint reservations | Yes |
| Edit another developer's profile | No |

### Manager

The Manager role is **read-only oversight**. The Manager can see everything the team is doing but does not create, edit, or reassign work — that remains the developers' responsibility.

| Capability | Allowed |
|---|---|
| View the manager dashboard (KPI executive view, see §3.7) | Yes |
| Land on the manager dashboard after login (instead of the team dashboard) | Yes |
| Drill down from any KPI into a read-only filtered list | Yes |
| View all projects, tasks, profiles, and reservations | Yes |
| Create, edit, or archive projects | No |
| Create or reassign tasks | No |
| Edit any task | No |
| Release another developer's endpoint reservation | No |
| Invite new team members | Yes (future) |

### Notes

- Mohammed Shaneaf holds the Manager role in v1.
- The Manager is an observer and decision-maker, not a hands-on task editor.
- The Manager does **not** use the app like a regular employee. Their account has no developer card on the team dashboard, does not appear in assignee pickers or project member lists, and is excluded from all team counts and workload figures. Their home screen is the KPI dashboard (§3.7).
- Role changes must be confirmed with a second action (no accidental promotions).

---

## 3. First-Version Features

### 3.1 Developer Profiles

Each team member has a profile page containing:

- Display name
- Profile photo (uploaded, not generated)
- Current availability status (see §3.2)
- Optional Telegram username or link
- List of tasks currently assigned to them (with project context)

Profiles are visible to everyone on the team. Editing is restricted to the profile owner and Managers.

### 3.2 Availability Status

Availability is **self-reported** and carries no implication about clocked hours or monitored activity.

Statuses (team lead to confirm final labels and colours):

| Status | Meaning |
|---|---|
| Available | Ready to pick up new work |
| In Progress | Actively working, prefer not to be interrupted |
| Away | Not reachable right now |
| On Leave | Out for the day or longer |

A developer sets their own status manually. No automatic status changes. Timestamps record when the status was last updated, not how long a developer has been in a given state.

### 3.3 Team Dashboard

A single-page overview visible to all roles showing, for each developer:

- Profile photo and name
- Current availability status
- Active project(s)
- Current task title and description (abbreviated)
- Task status (To Do / In Progress / Blocked / Done)
- Estimated completion (date or relative time, set by the developer)
- Blockers (free-text, visible to all)

The dashboard refreshes on page load. Manual refresh button provided. Real-time push updates are out of scope for v1.

### 3.4 Projects

A project represents a product or codebase the team is actively developing.

Each project record contains:

- Name and short description
- Status: Active / On Hold / Archived
- Assigned developers (one or more)
- List of tasks
- List of reserved endpoints

Any developer can create a project. The developer who creates a project is its initial owner and can archive it. A developer can also add any teammate to a project they belong to. Developers can view all projects regardless of membership.

### 3.5 Tasks

A task is a discrete piece of work within a project.

Each task record contains:

- Title (required)
- Description (optional, free text)
- Assigned developer
- Status: To Do / In Progress / Blocked / Done
- Estimated completion date/time
- Blocker description (required when status is Blocked)
- Associated endpoint(s) (optional — links to endpoint reservations)
- Created at / updated at timestamps

Key rules:

- A task belongs to exactly one project.
- A task is assigned to exactly one developer at a time.
- Multiple tasks may reference the same endpoint (different work on the same endpoint is intentional and supported).
- Status transitions are free — no forced workflow.

### 3.6 Endpoint Reservation

Endpoint reservation prevents two developers from starting overlapping work on the same route without knowing about each other.

Each reservation record contains:

- HTTP method and path pattern (e.g., `POST /api/v1/users/register`)
- Project it belongs to
- Developer who reserved it
- Linked task(s) (optional — a reservation can exist before a task is created)
- Note (free text, e.g., "auth flow refactor")
- Status: Active / Released

Key rules:

- A developer can create a reservation at any time.
- Multiple developers may reserve the same endpoint path as long as they are aware — the system warns on conflict but does not block.
- Releasing a reservation is done manually by the owner or a Manager.
- Reservations are not proof of exclusivity; they are a coordination signal.

### 3.7 Manager Dashboard (KPI Executive View)

The Manager's home screen. It is a separate, KPI-focused page, like a "super-admin" dashboard, and not the employee view with extra columns. The goal is that the Manager can answer "how is the team doing, and where do I need to step in?" in under 30 seconds without leaving the page.

All figures come from data developers already self-report (task status, estimates, blockers, reservations, availability). No activity monitoring or time tracking is introduced (see Non-Goals).

#### Layout (single page, top to bottom)

```
┌───────────────────────────────────────────────────────────────────────┐
│  Good morning, Mohammed        Data as of 09:42  [↻ Refresh]          │
├──────────┬──────────┬──────────┬──────────┬──────────┬────────────────┤
│ Team     │ Active   │ Open     │ Blocked  │ Overdue  │ Done this week │
│ members  │ projects │ tasks    │ tasks    │ tasks    │                │
│   8      │   4      │   37     │  3 ▲     │  2       │  14            │
├──────────┴──────────┴──────────┴──────────┴──────────┴────────────────┤
│  ◯ Team availability     ◯ Overall progress     ◯ On-time rate        │
│  (segmented ring)        (ring, % Done)         (ring, %)             │
├───────────────────────────────────────────────────────────────────────┤
│  Project health cards: progress ring · members · blocked · status pill│
├───────────────────────────────────┬───────────────────────────────────┤
│  Needs attention                  │  Developer workload table         │
│  (blocked, overdue, stale items)  │  (load bar per developer)         │
├───────────────────────────────────┴───────────────────────────────────┤
│  Active endpoint reservations by project  ·  Recent activity feed     │
└───────────────────────────────────────────────────────────────────────┘
```

#### A. KPI cards (top row)

| KPI | Definition |
|---|---|
| Team members | Number of active developers (Manager excluded) |
| Active projects | Projects with status Active (On Hold shown as a secondary number) |
| Open tasks | Tasks not in Done |
| Blocked tasks | Tasks with status Blocked; card is highlighted when > 0 |
| Overdue tasks | Open tasks whose estimated completion is in the past |
| Done this week | Tasks moved to Done since Monday 00:00 (team timezone) |
| Active reservations | Endpoint reservations with status Active |

Each card shows a large number, a short label, and, where the data is available, a small change indicator compared with the previous week (▲/▼). Clicking a card opens a read-only list of the items behind the number.

#### B. Circular indicators (rings / gauges)

| Indicator | What it shows |
|---|---|
| Team availability ring | A segmented donut: count of developers per availability status (Available / In Progress / Away / On Leave), using the status colours from §3.2. Centre label: "5 of 8 available or working". |
| Overall progress ring | % of all tasks in active projects that are Done. Centre label shows the percentage. |
| On-time rate ring | % of tasks completed this month that were Done on or before their estimated completion. |
| Task status donut | Distribution of open tasks across To Do / In Progress / Blocked. |

Rings animate from 0 to their value on load and show an exact tooltip on hover.

#### C. Project health cards

One card per active project, containing:

- Project name and a progress ring (% of tasks Done)
- Member avatars (up to 5, then "+N")
- Counts: open / blocked / overdue tasks
- Next upcoming deadline in the project
- Health status pill:
  - 🟢 **On Track**: no blocked or overdue tasks
  - 🟡 **At Risk**: at least one blocked or overdue task
  - 🔴 **Off Track**: 25% or more of open tasks are blocked or overdue

(Thresholds are defaults. See §7, question 11.)

#### D. Needs attention panel

A prioritised list of things the Manager may want to follow up on:

- Blocked tasks, longest-blocked first, with the blocker text and developer
- Overdue tasks, most overdue first
- Stale reservations: Active for more than 14 days, or linked only to Done tasks
- Developers with no active task who are marked Available
- Endpoint conflicts: the same method + path actively reserved by more than one developer

Each row links to the read-only detail view and shows the developer's Telegram link (if set), so the Manager can contact them directly.

#### E. Developer workload table

| Column | Notes |
|---|---|
| Developer | Photo, name, availability dot |
| Active projects | Project names |
| Open tasks | Number, with a horizontal load bar relative to the team average |
| Blocked | Count, highlighted when > 0 |
| Overdue | Count |
| Next deadline | Nearest estimated completion |

Sortable by any column. This table is for spotting overload and blockers. It is **not** a productivity ranking, and there is no per-person score.

#### F. Reservations and activity

- All active endpoint reservations grouped by project (method, path, owner, age, note)
- Recent activity feed: the last 20 task updates across all projects (who, what changed, when)

#### Loading, empty, and error states

- While data loads, each KPI card and ring shows a skeleton placeholder or spinner. The page layout does not jump when data arrives.
- Each section loads independently, so a slow section does not block the rest.
- Empty states use clear messages, e.g. "No blockers — nice." or "No active projects yet."
- If a section fails to load, it shows an inline error with a retry button. The rest of the page stays usable.
- A "Data as of HH:MM" timestamp and a manual refresh button are always visible.

#### Rules

- Read-only: no create, edit, assign, or release actions exist anywhere on this page.
- Responsive: KPI cards wrap to 2 columns on tablet and 1 on mobile. Rings stay legible down to phone width.
- Works in light and dark mode. Status colours are never the only signal; every colour has a text label as well.

### 3.8 Motivational Quotes

A rotating quote displayed on the team dashboard.

- Quotes are added, edited, and removed by any developer.
- One quote is shown at a time; the selection cycles through the list automatically.
- The team collectively curates the quote library — no single owner.

---

## 4. Main User Workflows

### 4.1 Starting Your Day

1. Developer opens the team dashboard.
2. They update their availability status to **In Progress**.
3. They review their current tasks and update status or blocker notes if needed.
4. They check the endpoint reservation list before starting new API work.

### 4.2 Picking Up a Task

1. Developer opens their project.
2. They create a new task or select an unassigned task.
3. They assign it to themselves, set a status of **In Progress**, and add an estimated completion.
4. If the task involves a specific endpoint, they create or link an endpoint reservation.

### 4.3 Reporting a Blocker

1. Developer opens their active task.
2. They change status to **Blocked** and fill in the blocker description.
3. The blocker appears on the team dashboard under their name.
4. Once resolved, the developer updates the status and clears the blocker text.

### 4.4 Coordinating on an Endpoint

1. Developer A reserves `GET /api/v1/reports` before starting work.
2. Developer B goes to create the same reservation and sees a warning: "This endpoint is already reserved by Developer A."
3. Developer B contacts Developer A (via Telegram or other channel) to coordinate.
4. After their work is done, Developer A releases the reservation.

### 4.5 Adding a Teammate to a Project

1. Developer A creates a new project or opens an existing one they belong to.
2. They open the project's member list and select Developer B from the team roster.
3. Developer B is added to the project and immediately appears in its member list.
4. Developer B can now create tasks and reservations within that project.

### 4.6 Manager Getting a Status Overview

1. Manager logs in and lands directly on the KPI dashboard (not the employee team dashboard).
2. They read the KPI cards and rings at a glance: team size, availability, active projects, overall progress, blocked and overdue counts.
3. They scan the project health cards for anything At Risk or Off Track.
4. They open the **Needs attention** panel to see blocked tasks, overdue tasks, stale reservations, and endpoint conflicts.
5. They click a KPI or a row to drill into a read-only list for detail.
6. If action is needed (reassignment, unblocking), the Manager contacts the relevant developer directly (Telegram link shown inline). Edits remain the developer's responsibility.

### 4.7 Updating a Profile

1. Developer opens their own profile page.
2. They upload a new photo or update their Telegram link.
3. Changes are saved immediately and visible to the whole team.

---

## 5. Acceptance Criteria

### 5.1 Developer Profiles

- [ ] Every team member has a profile accessible via the team dashboard.
- [ ] A developer can upload a photo; it displays on their profile and dashboard card.
- [ ] A developer can update their own display name.
- [ ] A developer cannot edit another developer's profile.
- [ ] A Manager can edit any profile.
- [ ] Telegram link is optional; if absent, no link is shown.

### 5.2 Availability Status

- [ ] A developer can change their status to any of the four values from their profile or the dashboard.
- [ ] The new status appears on the team dashboard within one page refresh.
- [ ] A "last updated" timestamp is visible alongside the status.
- [ ] No status change is triggered automatically by any system event.

### 5.3 Team Dashboard

- [ ] The dashboard displays all active developers in a single view; the Manager does not appear as a card.
- [ ] Each card shows: photo, name, status, active project, current task, task status, estimated completion, and any blocker.
- [ ] A developer with no active task shows a clear empty state on their card.
- [ ] A manual refresh button reloads all data.
- [ ] The motivational quote is visible on the dashboard.

### 5.4 Projects

- [ ] Any developer can create a project with a name and description.
- [ ] The developer who created a project can archive it; archived projects do not appear on the main dashboard.
- [ ] Any developer who belongs to a project can add another team member to it.
- [ ] All developers can view all projects, including archived ones via a separate view.
- [ ] A project shows its full task list, member list, and endpoint reservation list.

### 5.5 Tasks

- [ ] A developer can create a task in any project they can view.
- [ ] A developer can assign a task to themselves or to any other team member.
- [ ] Setting status to **Blocked** requires a non-empty blocker description.
- [ ] Clearing **Blocked** status removes the blocker description.
- [ ] Multiple tasks may reference the same endpoint without error.
- [ ] Task timestamps (created, updated) are recorded and displayed.

### 5.6 Endpoint Reservation

- [ ] A developer can create a reservation by entering an HTTP method and path.
- [ ] If a reservation for the same method + path already exists in the same project, a visible warning is shown before saving.
- [ ] The warning does not prevent the reservation from being created.
- [ ] A developer can release only their own reservations.
- [ ] All reservations for a project are listed with owner name, status, and note.

### 5.7 Manager Dashboard

- [ ] The manager dashboard is accessible only to the Manager role (enforced server-side).
- [ ] After login, the Manager lands on the manager dashboard, not the team dashboard.
- [ ] The Manager is excluded from team counts, the team dashboard, assignee pickers, and the workload table.
- [ ] The top row shows KPI cards: team members, active projects, open tasks, blocked tasks, overdue tasks, done this week, active reservations.
- [ ] The team availability ring, overall progress ring, on-time rate ring, and task status donut are displayed with correct values and centre labels.
- [ ] Each active project has a health card with a progress ring, member avatars, open/blocked/overdue counts, next deadline, and a health pill (On Track / At Risk / Off Track) computed from the rules in §3.7.
- [ ] The Needs attention panel lists blocked tasks, overdue tasks, stale reservations, idle-but-available developers, and endpoint conflicts.
- [ ] The per-developer workload table shows open tasks (with load bar), blocked count, overdue count, and nearest deadline, and is sortable.
- [ ] Clicking any KPI card opens a read-only list of the underlying items.
- [ ] Each section shows a skeleton or spinner while loading, an empty state when there is no data, and an inline retry on error.
- [ ] A "Data as of" timestamp and manual refresh button are visible.
- [ ] The dashboard is read-only — no editing or reassignment actions are available from it.

### 5.8 Motivational Quotes

- [ ] Any developer can add a quote with an author attribution.
- [ ] Any developer can edit or delete a quote they added.
- [ ] A Manager can edit or delete any quote.
- [ ] One quote is displayed on the team dashboard at a time.
- [ ] The displayed quote cycles (rotation strategy to be decided — see §7).

---

## 6. Security and Privacy Requirements

### Authentication

- Access to the workspace is restricted to invited team members only. No public registration.
- The system must support session expiry and re-authentication.
- The team lead decides the authentication method (see §7).

### Authorization

- Role checks must be enforced on the server side, not only in the UI.
- A developer cannot access Manager-only endpoints even by crafting direct HTTP requests.

### Data Privacy

- Availability status is intentionally visible to the whole team; developers acknowledge this when setting it.
- Telegram usernames are optional and visible only to logged-in team members, not to the public.
- Profile photos are stored privately; direct URLs must require authentication or use signed/expiring tokens.
- No location data, device data, or behavioral analytics are collected.

### Data Integrity

- Destructive actions (archiving a project, releasing another developer's reservation, role changes) must require a confirmation step.
- Task and reservation records are soft-deleted (marked inactive) rather than permanently removed, so the history is recoverable.

### Transport and Storage

- All communication between client and server must use HTTPS/TLS.
- Passwords (if used) must be hashed with a modern algorithm (bcrypt, Argon2, or equivalent).
- Uploaded images must be validated for file type and size before storage.

---

## 7. Open Questions for the Team Lead

The following decisions are needed before development begins. Each has a recommended default to speed up the conversation.

| # | Question | Recommended Default | Impact |
|---|---|---|---|
| 1 | **Authentication method:** Email/password, Google OAuth, or magic link? | Google OAuth with team domain restriction | Determines backend auth dependency |
| 2 | **Availability status labels and colours:** Use the four statuses in §3.2 as defined, or change names/add statuses? | Use as defined | Affects UI and data model |
| 3 | **Quote rotation:** Shuffle randomly on each load, cycle in insertion order, or allow voting? | Random shuffle on each load | Affects database query and UI |
| 4 | **Endpoint conflict behaviour:** Warn but allow (current proposal) or block until the first developer releases? | Warn but allow (coordination tool, not lock) | Core UX decision for endpoint reservation |
| 5 | **Who can create tasks in a project?** Any developer, or only developers assigned to that project? | Any developer | Affects task creation flow |
| 6 | **Soft-delete retention:** How long should archived projects and released reservations be kept before permanent deletion? | Keep indefinitely (no auto-purge in v1) | Storage and data-model complexity |
| 7 | **Manager role in v1:** Only Mohammed, or should a second Manager be designated as a backup? | Mohammed only for now | Role and invite setup |
| 8 | **Estimated completion format:** Free text ("Friday afternoon"), date picker, or duration (e.g., "2 hours")? | Date picker with optional time | Affects how the dashboard sorts and warns |
| 9 | **Notification strategy:** In-app only, or also Telegram bot notifications for blockers/assignments? | In-app only for v1; Telegram as v2 feature | Significant scope impact if included in v1 |
| 10 | **Project membership visibility:** Should developers see all projects (current default) or only the ones they are a member of? | See all projects (member or not) | Affects dashboard filtering and information exposure |
| 11 | **Project health thresholds:** When is a project At Risk vs Off Track? | At Risk = any blocked/overdue task; Off Track = ≥ 25% of open tasks blocked or overdue | Drives health pills on the manager dashboard |
| 12 | **Stale reservation threshold:** After how many days is an active reservation flagged as stale? | 14 days | Drives the Needs attention panel |
| 13 | **Trend indicators:** Show week-over-week ▲/▼ on KPI cards in v1? Requires storing task status-change history. | Yes — record a status-change log from day one | Data model (status history table) |

---

*End of v1 Product Brief. Technology stack discussion and implementation planning to follow once open questions are resolved.*
