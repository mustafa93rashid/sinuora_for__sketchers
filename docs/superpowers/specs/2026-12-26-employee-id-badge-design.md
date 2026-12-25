# Employee ID Badge — Team Members Page Redesign

Status: Approved (2026-12-26); scope corrected same day (see below)

## Scope correction (2026-12-26)

The first implementation of this spec mistakenly applied the Employee ID
Badge redesign to the Overview dashboard's "أداء الموظفين" (Employee
Performance) section. That was wrong — the badge redesign belongs on the
**Team Members page** (`/users`, "أعضاء الفريق"), which today is a plain
searchable table of accounts with management actions (change role,
activate/deactivate, delete). The Overview dashboard's Employee Performance
section has been fully reverted to its original design, layout, and data —
it is explicitly **out of scope** for this feature and must not change.

Corrected, this spec covers:
- **Team Members page** (`pages/Users.tsx`): the account table becomes a
  grid of premium Employee ID Badge cards - identity and presence only
  (photo, full name, role, employee ID, online/idle/offline status) - with
  the existing management actions (role change, activate/deactivate,
  delete) preserved as buttons on each card, and a new activity modal
  showing real login/logout/session history.
- **Backend**: all of the original backend work (permanent employee IDs,
  `SessionLog` history, activity heartbeat, 3-state presence) is kept
  exactly as designed - only *where* it's exposed changed, from
  dashboard-scoped endpoints to `/users`-scoped ones (§5).
- **No sales/performance figures anywhere in this feature.** The original
  spec's "all-time performance" modal section is dropped entirely - Team
  Members is an identity/session-activity view, not a sales view. Sales
  figures stay exclusively in Overview's Employee Performance section,
  which this feature never reads from or writes to.

## Goal

Redesign the Team Members page's account cards as a premium, vertical
**Employee ID Badge**, inspired by a physical workplace ID badge. Clicking
a badge opens a professional modal showing real login/logout/session
history tracked by the backend — no synthetic or mock activity data
anywhere.

## Out of scope (explicitly)

- The Overview dashboard and its Employee Performance section — fully
  reverted, untouched by this feature.
- Any sales/performance figures (units sold, delivered orders, returns) on
  the Team Members page or its modal.
- Changing the existing authentication system, single-session-per-login
  policy, or role middleware.

---

## 1. Data model changes

### 1.1 `User` model additions (`Backend/src/models/user.model.js`)

```js
employeeId: { type: String, unique: true, sparse: true },
lastActivityAt: { type: Date, default: null },
```

- `employeeId` — permanent, human-readable, format `SNR-0001`. Assigned
  once at creation, never reassigned, never reused. **No `default`** on
  purpose: a sparse unique index only excludes a genuinely *absent* field,
  not one holding an explicit `null` — a `default: null` would make
  Mongoose write that `null` on every insert and collide the very first
  time two users lacked an ID (caught live, see §9).
- `lastActivityAt` — denormalized copy of the open session's last
  heartbeat, kept here so the Team Members list can compute presence for
  every member in the same query that already fetches the roster, instead
  of joining `SessionLog` per member.

### 1.2 New `Counter` model (`Backend/src/models/counter.model.js`)

```js
{ _id: String, seq: { type: Number, default: 0 } }
```

Atomic sequence source for `employeeId`:

```js
const { value } = await Counter.findOneAndUpdate(
  { _id: "employeeId" },
  { $inc: { seq: 1 } },
  { upsert: true, returnDocument: "after" },
);
const employeeId = `SNR-${String(value.seq).padStart(4, "0")}`;
```

Called once inside `UserController.createUser`, atomically — safe under
concurrent employee creation.

### 1.3 New `SessionLog` model (`Backend/src/models/sessionLog.model.js`)

```js
{
  user: { type: ObjectId, ref: "User", required: true, index: true },
  loginAt: { type: Date, required: true },
  logoutAt: { type: Date, default: null },
  lastActivityAt: { type: Date, required: true },
  activeDurationSeconds: { type: Number, default: 0, min: 0 },
  logoutReason: { type: String, enum: ["manual", "superseded", "expired"], default: null },
}
```

Indexes: `{ user: 1, loginAt: -1 }` (last-10-sessions query),
`{ user: 1, logoutAt: 1 }` (fast lookup of the one open session per user).

One document per login. This is a pure history log — rows are only ever
written from real auth events (§2), never backfilled with guessed data.

### 1.4 Backfill script (`Backend/src/employeeId.migration.js`, run via `npm run migrate:employee-ids`)

One-off script: assigns `SNR-0001`, `SNR-0002`, … to all existing users
ordered by `createdAt` ascending, then syncs the `Counter` document's `seq`
so new hires continue the sequence correctly. Idempotent (skips users that
already have an `employeeId`). **Must be run against the real production
database before this feature is fully live there** — it has only been run
against a scratch/QA database so far.

---

## 2. Session lifecycle (real auth events only)

All changes live in `Backend/src/controllers/auth.controller.js` and a new
`openSession` / `closeOpenSession` pair of helpers added to
`Backend/src/helpers/session.helper.js`.

| Event | Existing code | Addition |
|---|---|---|
| **Login** | `findOneAndUpdate` bumps `tokenVersion`, unsets `refreshToken`, sets `lastLoginAt` | Close any still-open `SessionLog` for this user as `superseded`, then insert a new open `SessionLog` (`loginAt = now`, `lastActivityAt = now`) |
| **Logout** | bumps `tokenVersion`, unsets `refreshToken`, disconnects socket | Close the open `SessionLog` as `manual` |
| **verifyPasswordChange** | same disconnect/unset pattern | Close the open `SessionLog` as `manual` |
| **resetPassword** | same disconnect/unset pattern | Close the open `SessionLog` as `manual` |
| **refreshToken** | rotates refresh token | *(no session write — activity comes from the heartbeat, §3, not from token refresh)* |

This directly honors the existing single-session-per-user policy (a new
login anywhere always invalidates the previous session) — `SessionLog` just
records that policy's real effects instead of changing it.

### 2.1 Lazy expiry (no cron in this codebase)

There is no background job runner here, so an abandoned open session (app
closed without logout, e.g. laptop lid shut) is only ever discovered when
read. Whenever a `SessionLog` is read for a given user (i.e. a manager opens
that member's activity modal on the Team Members page, §5.2) and the
session is still open with:

```
lastActivityAt + JWT_REFRESH_EXPIRES_IN < now   AND   no live socket for that user
```

...it is closed in place: `logoutAt = lastActivityAt + JWT_REFRESH_EXPIRES_IN`,
`logoutReason = "expired"`. This is derived entirely from real recorded
timestamps and the server's own configured refresh-token TTL — never a
guess.

---

## 3. Activity heartbeat (replaces refresh-token as the activity signal)

### 3.1 Client (`Frontend/src/lib/heartbeat.ts`)

A small heartbeat module tracks genuine interaction, not just an open tab:

- Listens for `mousemove`, `keydown`, `scroll`, `touchstart` to update
  `lastInteractionAt` locally (no network traffic from this step).
- A repeating timer, every **60s**, checks: tab visible
  (`document.visibilityState === "visible"`) AND `lastInteractionAt` within
  the last 60s → send `POST /auth/heartbeat`. Otherwise skip — a skipped
  tick is exactly what produces an accurate "idle" read server-side.
- Mounted once in `lib/auth.tsx`, started/stopped on auth state change, not
  per-page — so presence stays accurate across the whole app.

### 3.2 Server — `POST /auth/heartbeat`

Route in `auth.routes.js`, open to all 4 authenticated roles (it only ever
touches the caller's own session), rate-limited via `heartbeatLimiter`.

Single atomic pipeline update on the open `SessionLog`:

```js
await SessionLog.updateOne(
  { user: req.user._id, logoutAt: null },
  [{
    $set: {
      activeDurationSeconds: {
        $add: ["$activeDurationSeconds",
          { $min: [{ $max: [{ $divide: [{ $subtract: [now, "$lastActivityAt"] }, 1000] }, 0] }, HEARTBEAT_INTERVAL_SECONDS] }],
      },
      lastActivityAt: now,
    },
  }],
  { updatePipeline: true },
);
await User.updateOne({ _id: req.user._id }, { $set: { lastActivityAt: now } });
```

`HEARTBEAT_INTERVAL_SECONDS = 60`. Capping each tick's contribution at the
client's own send interval means one slow/late beat can't inflate active
time, while a real gap (tab backgrounded, machine asleep, genuinely idle)
contributes nothing.

This is what distinguishes **session duration** (`logoutAt ?? now`
`− loginAt`, pure wall-clock) from **active working time**
(`activeDurationSeconds`, only the genuinely-interacted-with portion).

---

## 4. Presence (3 states)

Computed on read, never stored as a static flag:

```
no live socket in `user:<id>` room          → offline
live socket, now − lastActivityAt ≤ 120s    → online
live socket, now − lastActivityAt > 120s    → idle
```

`120s` (`IDLE_THRESHOLD_SECONDS`) is two missed heartbeat cycles. Socket
presence reuses the existing per-user room in `config/socket.js`
(`io.sockets.adapter.rooms.get('user:<id>')?.size > 0`).

---

## 5. API surface

### 5.1 Extend `GET /users` (existing route, `Backend/src/controllers/user.controller.js#getAllUsers`, unchanged roles — superadmin/manager)

Each row in the existing paginated roster gains one computed field,
alongside the existing deny-list `.select()` (which already includes
`employeeId` — it was never excluded):

```ts
presence: "online" | "idle" | "offline";
```

Computed per-row via `sessionHelper.presenceFor(user._id, user.lastActivityAt)`
after the existing query runs — no extra round trip, no schema change to
the response's other fields.

### 5.2 New `GET /users/:id/sessions`

New file `Backend/src/helpers/userActivity.helper.js`. Route-level
restriction to **`superadmin` and `manager`** — the same access level as
the Team Members list route itself (`GET /users`), since viewing the page
at all already requires that.

```ts
{
  employeeId: string | null;
  fullName: string;
  avatar: string | null;
  presence: "online" | "idle" | "offline";
  lastLogin: { at: string } | null;
  lastLogout: { at: string; reason: "manual" | "superseded" | "expired" } | null;
  currentSession: SessionRow | null;   // the open session, if any
  lastSession: SessionRow | null;      // the most recent *closed* session
  activeWorkingTimeSeconds: number;    // currentSession's active time, falling
                                       // back to lastSession's if nothing is open
  recentSessions: SessionRow[];        // up to 10, newest first
}
// where SessionRow =
{
  loginAt: string;
  logoutAt: string | null;
  reason: "manual" | "superseded" | "expired" | null;
  ongoing: boolean;
  durationSeconds: number;
  activeDurationSeconds: number;
}
```

Before building the response, this endpoint performs the lazy-expiry check
(§2.1) on that member's open session, if any. No sales/performance fields
anywhere in this payload.

All timestamps are ISO strings; the Frontend formats them in `Asia/Baghdad`
using the existing `dateTime()` helper (`lib/utils.ts`).

---

## 6. Frontend

### 6.1 Badge card (`Frontend/src/components/TeamMemberBadge.tsx`, used only by `pages/Users.tsx`)

Vertical physical-ID-badge layout, reusing the brand's teal (`--primary:
#007478`) and the existing panel/border tokens:

```
┌───────────────────┐
│   [Sinuora logo]   │  small, centered, top strip
│  ─────────────────  │  thin dashed divider
│                     │
│     ( photo )       │  circular, actual avatar or initials
│          ●          │  presence dot, bottom-end of photo
│                     │
│   Full Name         │  bold
│   Role pill · Status│  existing roleLabel() + account-status Badge
│   SNR-0001           │  employee ID chip
│                     │
│  [role] [status] [delete]  │  superadmin-only, same actions/labels the
└───────────────────┘          table had, disabled on the viewer's own row
```

- Glassmorphism: translucent white panel, soft `backdrop-blur`, 1px
  brand-tinted border, subtle teal-to-white gradient background, rounded
  corners.
- Presence dot: green (`online`), amber (`idle`), grey (`offline`) — small
  pulsing animation only on `online`.
- The card's main surface (logo/photo/name/role/ID) is a `role="button"`
  area that opens the activity modal; the management actions are separate,
  real `<button>` elements in a footer row, siblings of (not nested inside)
  that clickable area — native buttons can't nest, so this keeps the
  actions as real, independently-clickable buttons without needing
  `stopPropagation`.
- Manager sees the cards with no actions footer (view-only), exactly like
  the table's manager view today.
- Grid layout and RTL mirroring: responsive 1→2→3→4 columns.

### 6.2 Activity modal

Built on the existing `Modal` component. Fetches `GET /users/:id/sessions`
when opened (not preloaded for the whole roster).

Content:
- Header: photo + full name + role + employee ID.
- Presence: live dot + label.
- Last login (Baghdad time).
- Last logout (Baghdad time, with reason) — or "لم يسجّل خروجًا بعد" if
  none exists yet.
- Current session duration — or "لا توجد جلسة نشطة" if nothing is open.
- Last session duration (the most recent *closed* session — a distinct
  figure from "current", so both can be shown even when one of them is
  null).
- Active working time (one summary figure: the current session's if
  online, else the last session's).
- Last 10 sessions: compact list — login time, logout time (or "جارية
  الآن"), duration, active time.
- Loading/error states follow the existing `Loading`/`ErrorBox` patterns.

### 6.3 Heartbeat integration

Unchanged from the original design — mounted once in `lib/auth.tsx`,
started/stopped on auth state change.

---

## 7. Authorization summary

| Data | Who sees it |
|---|---|
| Team Members page itself | `superadmin`/`manager` only (existing route guard, unchanged) |
| Badge card (photo, name, role, employee ID, presence, account status) | Same as the page itself |
| Management actions (role/status/delete) | `superadmin` only, exactly as today |
| Activity modal (session history) | Same `superadmin`/`manager` access as the page, enforced again at the route level on `GET /users/:id/sessions` |
| Heartbeat | Any authenticated user — it only ever writes to their own open session |

No change to the existing authentication system (JWT access/refresh
cookies, single-session-per-login policy, role middleware) — this feature
only adds read/write surface on top of it.

---

## 8. Testing

- **Backend** (`node --test`, explicit list in `package.json`'s `test`
  script):
  - `employeeId` sequence assignment (`Counter`, concurrent-safe) — via
    `formatEmployeeId`/`nextEmployeeId` in `session.helper.js`.
  - `SessionLog` lifecycle: login closes prior session as `superseded`,
    opens new one; logout/password-change/reset close as `manual`.
  - Heartbeat's active-duration pipeline math (capped contribution),
    including a regression test asserting `updatePipeline: true` reaches
    the driver call (§9).
  - Lazy-expiry closing math (`lastActivityAt + TTL`).
  - Presence derivation (online/idle/offline) given socket + heartbeat
    inputs.
  - `userActivityHelper.buildSessionRow` duration math (open vs. closed
    sessions) and the admin-gate on `getUserSessionDetail`.
  - `buildEmployeePerformanceRows`/`getEmployeePerformance` (Overview's
    Employee Performance section) stay on their **original**, unmodified
    assertions — no employeeId/presence fields leaked into that payload.
- **Frontend** (`vitest run`):
  - Heartbeat module sends at most once per interval and only while
    active+visible.
  - `formatDuration`/presence/reason label helpers.
  - `EmployeePerformance.tsx` (Overview) is back to its original,
    unmodified component — no badge-related test coverage needed there.
- Existing full backend + frontend suites must stay green.

---

## 9. Found and fixed during live verification (first implementation pass)

Two real bugs surfaced only once the feature ran against a live isolated
stack (scratch mongod + Backend + Frontend, never the real Atlas cluster)
and are now covered by regression tests. Both fixes are still part of the
backend code after the scope correction above — only the endpoint
locations moved from `/dashboard/*` to `/users/*`.

- **`employeeId`'s sparse unique index collided on the second user without
  one.** The schema had `default: null`, so Mongoose wrote an explicit
  `null` on every insert — a sparse index only excludes a genuinely *absent*
  field, not one holding `null`, so two such users collided on
  `employeeId: null`. Fixed by dropping the `default` entirely.
- **The heartbeat's pipeline update (`SessionLog.updateOne(filter, [stage])`)
  threw "Cannot pass an array to query updates unless the `updatePipeline`
  option is set"** under this project's Mongoose 9.x. Fixed by passing
  `{ updatePipeline: true }` as the third argument; covered by a regression
  test asserting that option reaches the driver call.
