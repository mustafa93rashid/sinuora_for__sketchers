# Orders Status Tabs & Filter Toolbar Redesign — إدارة الطلبات

Date: 2026-12-28

## Goal

Replace the Order Management page's status-filter UI (today split across a large 4-column KPI-card grid and a smaller redundant text-tab strip) with one compact, single-row, 9-tab segmented bar with icons and count badges. Restyle the filter/search/sort toolbar below it for consistent height/spacing, and give it a collapsible panel on mobile. No change to the orders table, pagination, permissions, or any query/backend logic.

## Current state

- `Frontend/src/pages/Orders.tsx`, inside `Orders()`:
  - `STATUS_TABS` (line 359) — 8 entries (`""`/New/Scheduled/Prepared/"Out For Delivery"/Delivered/Cancelled/"Returned,Partially Returned"), each with a `statKey` into `OrderStats`.
  - `KPI_ICONS` (line 387) — maps `STATUS_TABS` values to lucide icons (Inbox/CalendarClock/PackageSearch/PackageCheck/Truck/CheckCircle2/XCircle/Undo2) — distinct from the new icon set requested below.
  - `visibleTabs` (line 975) filters `STATUS_TABS` for the follow-up role (hides New/Scheduled).
  - `kpiCards` (line 979) maps `visibleTabs` into `{ value, label, shortLabel, icon, count }`, rendered as a `grid grid-cols-4 … min-[768px]:max-[1200px]:grid-cols-2 max-[768px]:grid-cols-2` grid of `StatCard` (line 1061) — large tiles, wraps to 2+ rows. Clicking one calls `set("status", c.value)`; `active={status === c.value}`.
  - A second, separate single-row `tabs` strip (line 1091) renders `visibleTabs` again as small text buttons (no icons) plus a 9th "الإشكالات" button calling `setView("issues")`. This duplicates the KPI grid's filtering role while also owning the Issues-view switch.
  - `metricCards` (line 997) — units/revenue/cancellation-rate/return-rate, plain `StatCard`s, **not** status filters, rendered in their own 5-column grid right after the KPI grid. Out of scope — left untouched.
  - The filter/search/sort toolbar (line 1123) — a `flex flex-wrap` row: search input, governorate select, status select (orders view) or 4 issue-filter selects (issues view), "awaiting stock" toggle button, employee select, sort select, clear-filters button. On mobile it switches to `items-stretch` with selects set to `flex-1`, still all inline (no collapsing).
  - `set(k, v)` (line 817) already deletes the `view` param whenever a status is set; `setView(next)` (line 828) already deletes `status` whenever the view changes to/from issues — the two are already mutually exclusive via existing URL-param logic. No new state machine needed for tab switching.
  - Global base CSS (`Frontend/src/styles.css` line 217+) already gives every `input`/`select` a consistent `min-h-[43px]`, shared border/radius — toolbar-control height consistency is largely inherited for free; the work is alignment/gap/wrap polish, not new base styling.

## Design

### 1. New 9-tab segmented bar

Replace the `kpiCards` grid block (lines 1061–1076) with a new `StatusTabBar` — defined alongside `OrdersTable`/`CreatorBadge` in `Orders.tsx`, not a separate file (matches this file's existing monolith convention for page-local components).

Tabs, in order, each `{ value, label, icon, tint }`:

| Label | Icon (lucide) | Inactive icon tint |
|---|---|---|
| الكل | `Layers` | `#6b7a7c` (neutral slate) |
| الجديدة | `ShoppingBag` | `#3d7dbf` (blue) |
| المجدولة | `CalendarClock` | `#8b5fbf` (purple) |
| تم التجهيز | `PackageCheck` | `#2f9b8f` (teal-cyan) |
| مشحون | `Truck` | `#5a67d8` (indigo) |
| تم التسليم | `CircleCheck` | `#2f9e5a` (green) |
| الملغاة | `CircleX` | `#c0392b` (red) |
| المرتجعات | `PackageMinus` | `#d98933` (orange) |
| الإشكالات | `TriangleAlert` | `#c2410c` (amber-red) |

The first 8 reuse `visibleTabs`/`tabCount`/`stats` exactly as today (role-based filtering for follow-up unchanged); the 9th reads its count from `issuesQuery.data?.data.stats.unresolvedOrders` (same value the old strip's Issues button used).

Click behavior (unchanged semantics, just moved): first 8 call `set("status", value)`; the 9th calls `setView("issues")`. Active state: first 8 are active when `status === value && view !== "issues"`; the 9th is active when `view === "issues"`.

Each tab renders `<Icon/>` then the label then a count badge, in that DOM order — this is already everything needed for icon-right/label-middle/badge-left in the app's RTL layout, no manual `order-*` tricks required.

Layout: `grid grid-cols-9 gap-[6px]` ≥768px (evenly distributes the fixed 9 tabs across the full width, single row, no wrapping since the column count is fixed at exactly 9). Below 768px: `max-[768px]:flex max-[768px]:flex-nowrap max-[768px]:overflow-x-auto` so tabs scroll horizontally instead of wrapping or shrinking illegibly — the same `max-[768px]:` breakpoint convention already used throughout this file.

Visual: inactive tab = subtle neutral pill background (`bg-[#fafcfc]` or transparent, `border` matching the panel's existing border color), label in `text-foreground`/muted, icon colored per the table above. Active tab = solid `bg-primary` pill, white label/icon/badge, no per-status tint (brand teal always wins when active, per your spec). Count badge: small rounded pill, neutral-tinted when inactive, translucent-white-on-teal when active. Solid backgrounds only, no glassmorphism, consistent with the rest of the page.

The old small text-tab strip (lines 1091–1122, including its own "الإشكالات" button) is deleted — fully superseded by the new bar. `KPI_ICONS` is deleted and replaced by the new icon table above (no code keeps both).

### 2. Toolbar restyle (search / filters / sort)

Visual pass only — no new query params, no behavior change to any individual filter:
- Normalize every control (selects, the "awaiting stock" toggle button, the clear-filters button) to the same compact height (~38–40px) and consistent horizontal gap, replacing today's mixed ad-hoc paddings/font-sizes.
- Stays a single `flex items-center` row ≥768px (wraps only if genuinely out of room, same resilience as today — not a hard "never wrap" requirement, that constraint was specific to the 9 fixed-count tabs above).
- Search input keeps its own slightly wider max-width; the rest size to content.

### 3. Mobile collapsible filter panel (<768px)

New local `const [filtersOpen, setFiltersOpen] = useState(false)` in `Orders()`. Below 768px, only the search input stays always visible alongside a new "تصفية" (Filters) toggle button (funnel icon, e.g. lucide `SlidersHorizontal`) showing a small dot/count when `hasActiveFilters` is true. Tapping it reveals the rest of the controls (governorate/status-or-issue-selects/awaiting-stock/employee/sort/clear) in a panel below, via a `max-[768px]:hidden` class removed only when `filtersOpen`; ≥768px the panel classes don't apply, so nothing changes there regardless of `filtersOpen`'s value. Collapsing again on `≥768px` is automatic since the hidden class only ever applies under the breakpoint.

### 4. Explicitly unchanged

`/orders`, `/orders/stats`, `/orders/issues` queries and their params; `statusFor`-independent role gating (`canFilterByEmployee`, follow-up tab visibility); pagination (`Pager`); `OrdersTable`/`IssuesTable`; `metricCards` row; `DateRangePicker`; "إنشاء طلب"/refresh actions in the page header; backend untouched entirely.

## Testing

No new pure logic to unit-test (tab click handlers reuse existing `set`/`setView`/`tabCount`; the mobile panel is a plain boolean toggle). Verification is TypeScript check, `npm test` (existing suite must keep passing), production build, and a manual visual pass in the running app (desktop single-row tab bar, mobile horizontal-scroll tabs + collapsible filter panel, RTL, active/inactive tab coloring).
