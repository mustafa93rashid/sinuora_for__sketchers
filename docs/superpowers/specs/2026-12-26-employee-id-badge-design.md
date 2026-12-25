# Employee ID Badge — Overview Dashboard Redesign

Status: Approved (2026-12-26)

## Goal

Replace the existing "أداء الموظفين" employee performance cards on the Overview
dashboard with a premium, vertical **Employee ID Badge** design. Clicking a
badge opens an activity modal showing real login/logout/session/presence data
tracked by the backend — no synthetic or mock activity data anywhere.

## Scope

- Backend: employee IDs, session history, activity heartbeat, 3-state
  presence (online/idle/offline), new/extended dashboard endpoints,
  authorization.
- Frontend: badge card component, activity modal, heartbeat client, RTL +
  responsive styling matching Sinuora's existing teal brand.
- Out of scope: changing the existing filtered Employee Performance
  calculations (units sold / delivered orders within the Overview date
  range) — those stay exactly as they are today and remain synced to the
  global Overview date filter. The badge adds information; it does not
  replace that logic.

---

## 1. Data model changes

### 1.1 `User` model additions (`Backend/src/models/user.model.js`)

```js
employeeId: { type: String, unique: true, index: true, default: null },
lastActivityAt: { type: Date, default: null },
```

- `employeeId` — permanent, human-readable, format `SNR-0001`. Assigned once
  at creation, never reassigned, never reused.
- `lastActivityAt` — denormalized copy of the open session's last heartbeat,
  kept on `User` so the roster-wide badge grid can compute presence for every
  employee in the same query that already fetches
  `User.find({deletedAt:null}).select(...)` for employee performance,
  instead of joining `SessionLog` per employee.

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

### 1.4 Backfill script (`Backend/scripts/backfill-employee-ids.js`)

One-off script, run manually once: assigns `SNR-0001`, `SNR-0002`, … to all
existing users ordered by `createdAt` ascending, then sets the `Counter`
document's `seq` to the count assigned so new hires continue the sequence
correctly. Idempotent (skips users that already have an `employeeId`).

---

## 2. Session lifecycle (real auth events only)

All changes live in `Backend/src/controllers/auth.controller.js` and a new
`closeOpenSession` / `openSession` pair of helpers added to
`Backend/src/helpers/session.helper.js`.

| Event | Existing code | Addition |
|---|---|---|
| **Login** | `findOneAndUpdate` bumps `tokenVersion`, unsets `refreshToken`, sets `lastLoginAt` | Close any still-open `SessionLog` for this user as `superseded`, then insert a new open `SessionLog` (`loginAt = now`, `lastActivityAt = now`) |
| **Logout** | bumps `tokenVersion`, unsets `refreshToken`, disconnects socket | Close the open `SessionLog` as `manual` |
| **verifyPasswordChange** | same disconnect/unset pattern | Close the open `SessionLog` as `manual` |
| **resetPassword** | same disconnect/unset pattern | Close the open `SessionLog` as `manual` |
| **refreshToken** | rotates refresh token | *(no session write — activity now comes from the heartbeat, §3, not from token refresh)* |

This directly honors the existing single-session-per-user policy (a new
login anywhere always invalidates the previous session) — `SessionLog` just
records that policy's real effects instead of changing it.

### 2.1 Lazy expiry (no cron in this codebase)

There is no background job runner here, so an abandoned open session (app
closed without logout, e.g. laptop lid shut) is only ever discovered when
read. Whenever a `SessionLog` is read for a given user (i.e. the admin opens
that employee's activity modal, §5.2) and the session is still open with:

```
lastActivityAt + JWT_REFRESH_EXPIRES_IN < now   AND   no live socket for that user
```

...it is closed in place: `logoutAt = lastActivityAt + JWT_REFRESH_EXPIRES_IN`,
`logoutReason = "expired"`. This is derived entirely from real recorded
timestamps and the server's own configured refresh-token TTL — never a
guess.

---

## 3. Activity heartbeat (replaces refresh-token as the activity signal)

### 3.1 Client (`Frontend/src/lib`)

A small heartbeat module tracks genuine interaction, not just an open tab:

- Listens for `mousemove`, `keydown`, `scroll`, `touchstart`, throttled
  in-memory to update `lastInteractionAt` at most once/second (no network
  traffic from this step).
- A repeating timer, every **60s**, checks: tab visible
  (`document.visibilityState === "visible"`) AND `lastInteractionAt` within
  the last 60s → send `POST /auth/heartbeat`. Otherwise skip — a skipped
  tick is exactly what produces an accurate "idle" read server-side.
- Starts on login, stops on logout/unmount. One heartbeat module instance
  app-wide (mounted once near the auth provider), not per-page.

### 3.2 Server — `POST /auth/heartbeat`

New route in `auth.routes.js`, open to all 4 authenticated roles (it only
ever touches the caller's own session), rate-limited via the existing
limiter middleware.

Single atomic pipeline update on the open `SessionLog`:

```js
await SessionLog.findOneAndUpdate(
  { user: req.user._id, logoutAt: null },
  [{
    $set: {
      activeDurationSeconds: {
        $add: ["$activeDurationSeconds",
          { $min: [{ $divide: [{ $subtract: [now, "$lastActivityAt"] }, 1000] }, HEARTBEAT_INTERVAL_SECONDS] }],
      },
      lastActivityAt: now,
    },
  }],
);
await User.updateOne({ _id: req.user._id }, { $set: { lastActivityAt: now } });
```

`HEARTBEAT_INTERVAL_SECONDS = 60`. Capping each tick's contribution at the
client's own send interval means one slow/late beat can't inflate active
time, while a real gap (tab backgrounded, machine asleep, genuinely idle)
contributes nothing — the same bounded-tick approach standard web analytics
engagement-time tracking uses, not a fabricated figure.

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

`120s` (`IDLE_THRESHOLD_SECONDS`) is two missed heartbeat cycles — tolerant
of one delayed/dropped beat while still reflecting genuine inactivity
quickly. Socket presence reuses the existing per-user room in
`config/socket.js` (`io.sockets.adapter.rooms.get('user:<id>')?.size > 0`);
no new realtime infrastructure needed.

---

## 5. API surface

### 5.1 Extend `GET /dashboard/employee-performance` (existing route, unchanged roles/permissions)

Per-employee items gain two fields, computed alongside the existing roster
query (no extra round trip):

```ts
employeeId: string;
presence: "online" | "idle" | "offline";
```

The existing filtered fields (`unitsSold`, `deliveredOrders`,
`returnedUnits`, `percentage`) are untouched and remain synced to the
Overview page's global date range exactly as today — **refined after initial
approval**: the badge card itself displays these filtered figures, not an
all-time number, so the single "أداء الموظفين" section never shows two
different numbers for the same metric in two places. All-time totals live
only in the modal (§5.2), which is already management-only - this keeps the
Overview page to one employee-cards section with no duplicate grid.

### 5.2 New `GET /dashboard/employee-sessions/:userId`

Route-level restriction to **`superadmin` and `manager` only** (stricter
allow-list than the 4-role dashboard default, matching the requirement that
session history and activity details are management-only). Fetched lazily
when a badge's modal opens — never preloaded for the whole roster.

```ts
{
  employeeId: string;
  fullName: string;
  avatar: string | null;
  presence: "online" | "idle" | "offline";
  lastLogin: { at: string } | null;
  lastLogout: { at: string; reason: "manual" | "superseded" | "expired" } | null;
  currentOrRecentSession: {
    startedAt: string;
    endedAt: string | null;   // null while ongoing
    ongoing: boolean;
    durationSeconds: number;
    activeDurationSeconds: number;
  } | null;
  recentSessions: Array<{      // up to 10, newest first
    loginAt: string;
    logoutAt: string | null;
    reason: "manual" | "superseded" | "expired" | null;
    durationSeconds: number;
    activeDurationSeconds: number;
    ongoing: boolean;
  }>;
  allTime: { unitsSold: number; completedOrders: number; returnedUnits: number };
}
```

`allTime` is computed via one additional unfiltered `Order` aggregation
grouped by `createdBy` for this one employee, same shape as the existing
filtered aggregation in §5.1 - this is where the all-time figures moved to
after the post-approval refinement above.

Before building the response, this endpoint performs the lazy-expiry check
(§2.1) on that employee's open session, if any.

All timestamps are ISO strings; the Frontend formats them in `Asia/Baghdad`
using the existing `dateTime()` helper (`lib/utils.ts`), same as the rest of
the app.

---

## 6. Frontend

### 6.1 Badge card (replaces `EmployeePerformanceGrid`'s card body)

Vertical physical-ID-badge layout, reusing the brand's teal (`--primary:
#007478`) and the existing panel/border tokens:

```
┌───────────────────┐
│   [Sinuora logo]   │  small, centered, top strip
│  ─────────────────  │  thin divider, subtle gradient
│                     │
│     ( photo )       │  circular, 72–84px, actual avatar or initials
│                     │
│   Full Name         │  bold
│   Role label         │  pill, existing roleLabel()
│   SNR-0001           │  monospace-ish small id chip
│                     │
│   ● Online           │  presence dot + label (green/amber/grey)
│                     │
│  ───────────────────  │
│  Units sold   Orders  │  two stat columns, synced to the Overview
│    1,284       312    │  page's global date filter (not all-time)
└───────────────────┘
```

- Glassmorphism: translucent white panel (`bg-white/70`), soft
  `backdrop-blur`, 1px brand-tinted border, subtle teal-to-white gradient
  background, rounded corners (`rounded-[16px]`) consistent with the app's
  `--radius`.
- Presence dot: green (`online`), amber (`idle`), grey (`offline`) — small
  pulsing animation only on `online`.
- Top performer keeps the existing gold trophy ribbon treatment.
- Zero-sales employees render identically (filtered figures just read 0) —
  same "full roster, nobody excluded" guarantee the current grid already
  has.
- Whole card is a `<button>` (not a `Link`) — opens the modal, doesn't
  navigate.
- Grid layout, breakpoints, and RTL mirroring reuse the current
  `employee-grid` responsive classes already in `EmployeePerformance.tsx`.

### 6.2 Activity modal

Built on the existing `Modal` component (`components/ui.tsx`, Radix
`Dialog`). The whole "أداء الموظفين" section (cards and modal both) is
already wrapped in `admin(user?.role)` in `Overview.tsx`, same gate as
before this feature — so in practice only `superadmin`/`manager` ever
reach the modal at all. `/dashboard/employee-sessions/:userId` enforces
that independently at the route level regardless (§5.2, §7).

Content:
- Header: photo + full name + role + employee ID.
- Presence: live dot + label, same visual language as the card.
- All-time performance: units sold, completed orders, returned units
  (`allTime`, §5.2) — the figures the badge card itself no longer shows
  after the post-approval refinement (§5.1).
- Last login (Baghdad time).
- Last logout (Baghdad time) — or "لم يسجّل خروجًا بعد" if none exists yet.
- Current/most recent session: duration (wall clock) *and* active working
  time, shown as two distinct figures so they're never confused.
- Last 10 sessions: compact list/table — login time, logout time (or "جارية
  الآن"), duration, active time, end reason translated to Arabic (يدوي /
  استُبدلت بجلسة جديدة / انتهت بسبب عدم النشاط).
- Loading/error states follow the existing `Loading`/`ErrorBox` patterns.

### 6.3 Heartbeat integration

The heartbeat module (§3.1) is mounted once at the app shell level (next to
wherever `useAuth`'s provider lives), started/stopped on auth state change,
not per-page — so presence stays accurate across the whole app, not just
while Overview is open.

---

## 7. Authorization summary

| Data | Who sees it |
|---|---|
| Badge card (name, role, employee ID, presence, filtered units/orders) | Whoever already sees the Employee Performance section today — admins (`superadmin`/`manager`) per `admin()`/`isAdmin()`, same gate as now |
| All-time stats / session history / activity modal contents | `superadmin` and `manager` only, enforced at the route level on `/dashboard/employee-sessions/:userId` |
| Heartbeat | Any authenticated user — it only ever writes to their own open session |

No change to the existing authentication system (JWT access/refresh
cookies, single-session-per-login policy, role middleware) — this feature
only adds read/write surface on top of it.

---

## 8. Testing

- **Backend** (`node --test`, added to the explicit list in
  `package.json`'s `test` script):
  - `employeeId` sequence assignment (`Counter`, concurrent-safe).
  - `SessionLog` lifecycle: login closes prior session as `superseded`,
    opens new one; logout/password-change/reset close as `manual`.
  - Heartbeat's active-duration pipeline math (capped contribution).
  - Lazy-expiry closing math (`lastActivityAt + TTL`).
  - Presence derivation (online/idle/offline) given socket + heartbeat
    inputs.
  - `employee-sessions` all-time aggregation and session-row duration math.
  - Role gating on `/dashboard/employee-sessions/:userId` (403 for
    `saler`/`follow-up`).
- **Frontend** (`vitest run`):
  - Badge renders all roster members including zero-sales employees.
  - Presence dot reflects the three states.
  - Modal fetches and renders session data only for admin roles; omits the
    section otherwise.
  - Heartbeat module sends at most once per interval and only while
    active+visible (fake timers).
- Existing full backend + frontend suites must stay green — nothing here
  touches unrelated routes, so no regressions expected, but both run before
  this is considered done.

---

## 9. Found and fixed during live verification

Two real bugs surfaced only once the feature ran against a live isolated
stack (scratch mongod + Backend + Frontend, never the real Atlas cluster)
and are now covered by regression tests:

- **`employeeId`'s sparse unique index collided on the second user without
  one.** The schema had `default: null`, so Mongoose wrote an explicit
  `null` on every insert — a sparse index only excludes a genuinely *absent*
  field, not one holding `null`, so two such users collided on
  `employeeId: null`. Fixed by dropping the `default` entirely
  (`user.model.js`).
- **The heartbeat's pipeline update (`SessionLog.updateOne(filter, [stage])`)
  threw "Cannot pass an array to query updates unless the `updatePipeline`
  option is set"** under this project's Mongoose 9.x. Fixed by passing
  `{ updatePipeline: true }` as the third argument (`session.helper.js`);
  covered by a new regression test asserting that option reaches the
  driver call.
