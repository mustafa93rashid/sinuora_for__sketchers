# Orders List Redesign — إدارة الطلبات

Date: 2026-12-28

## Goal

Redesign the orders list in the Order Management page for a cleaner, more professional layout: drop two columns (order number, mobile number), replace the actions column with compact contact-action icon buttons (call, WhatsApp, Instagram), and polish typography/spacing — without touching filters, pagination, permissions, backend logic, or any other page.

## Current state (as of this writing)

- `Frontend/src/pages/Orders.tsx` — monolithic file. `Orders()` (list page, line 853) renders `OrdersTable` (line 493), which defines the `columns: ColumnDef<Order>[]` passed into the shared `DataTable` primitive.
- `Frontend/src/components/DataTable.tsx` — single table primitive; the same markup becomes desktop `<table>` or mobile CSS-grid "cards" via Tailwind `max-[768px]:` variants. Each `<td>` carries `data-label={header}` for the mobile card's pseudo-label.
- Current columns: order number (Link to details), customer name + Instagram subtext, phone + secondaryPhone, governorate/city, products (first 3 thumbnails + "+N"), piece count, total amount, status badge, created date, responsible-employee badge (`CreatorBadge`), actions (kebab menu: "View details" + permission-gated "Edit").
- Row click already navigates to `/orders/:id` (`onRowClick` on `OrdersTable`); interactive cells call `e.stopPropagation()`.
- `Order.customer` is an embedded snapshot (`Frontend/src/lib/types.ts:136`): `{ name, phone, secondaryPhone?, instagramUsername?, governorate?, city?, nearestLandmark?, address? }`. `phone` is already the canonical international format `+9647XXXXXXXXX` following the recent phone-standardization migration.
- `OrderDetail()` (line 1932) already shows `order.orderNumber` (page title) and `order.customer.phone` / `secondaryPhone` / `instagramUsername` in the customer panel — unaffected by this change.
- Permission gating: `actionsFor(order, role, userId)` (`Frontend/src/lib/utils.ts:80`) returns `{ edit, ... }`; `RowActions` (line 447) uses `allowed.edit` to show/hide the Edit link.
- Filters/pagination/status tabs in `Orders()` (lines 854–1424) are driven by URL search params and are out of scope — not touched.
- Brand tokens (`Frontend/src/styles.css`): primary teal `#007478`, background `#f7f9fa`, foreground `#213335`, muted `#5f6f71`, border `#e5ebeb`, radius `12px`, font Cairo. Tailwind v4, CSS-first config, no CSS modules/styled-components.
- Icon library: `lucide-react` only (no `react-icons`/`heroicons`). No official WhatsApp glyph in lucide. No dedicated `Tooltip` component anywhere in the codebase — tooltips are done via native `title` + `aria-label`.

## Design

### 1. Desktop table columns

Remove entirely: order number column, phone column (incl. secondaryPhone subtext), governorate/city column, piece-count column.

Keep, restyled:
- **Customer name** — name only (drop the Instagram-username subtext; Instagram is now reachable via its own icon button). `font-medium text-foreground`.
- **Order date** — `text-muted-foreground text-sm`.
- **Products** — unchanged behavior (first 3 thumbnails + "+N" overflow badge); this already matches the desired "compact summary" style.
- **Total amount** — right-aligned (numeric), via existing `money()` helper.
- **Status** — unchanged (`Badge` + `IssueIndicator` + awaiting-stock icon).
- **Responsible employee** — unchanged (`CreatorBadge`).

New last column: `OrderContactActions` (replaces the kebab-menu `RowActions`).

General polish: slightly increase row vertical padding, tighten column gaps, keep solid panel backgrounds (`PANEL_CLASS`), no glassmorphism, no new colors outside the existing brand tokens.

### 2. Mobile cards

No new component — same `DataTable` CSS-grid card mode. Each card keeps the same fields as labeled rows via the existing `data-label` mechanism. The 4 action icons render as a bottom row within the card, separated by `border-t border-[var(--border)] pt-2 mt-2`, each button `min-h-11` for touch target size. Tapping the card body (not the icon row) navigates to the order's details page, same as desktop.

### 3. `OrderContactActions` component (new file: `Frontend/src/components/OrderContactActions.tsx`)

Props: `{ orderId: string; phone?: string; instagramUsername?: string; allowEdit: boolean }`.

Four compact icon buttons (~32px, rounded, Tailwind hover/active transition, no new Tooltip primitive — native `title` + `aria-label` in Arabic):

1. **Call** (`Phone` lucide icon) — `<a href="tel:{phone}">`. Disabled (`aria-disabled`, `opacity-40`, click-guarded, `pointer-events` left enabled so `title` still shows) with `title="رقم الهاتف غير متوفر"` when `phone` is falsy.
2. **WhatsApp** (hand-rolled inline SVG of the official glyph; neutral/gray at rest, WhatsApp green `#25D366` on hover/focus so it doesn't visually compete with the teal brand color at idle) — `<a href="https://wa.me/{phone.replace('+','')}">`. Same disabled condition as Call. No extra phone re-normalization — `phone` is already canonical international format.
3. **Instagram** (lucide `Instagram` icon) — `<a href="https://ig.me/m/{encodeURIComponent(instagramUsername.replace(/^@/, ''))}">`. Disabled with `title="لا يوجد حساب إنستغرام مسجل"` when `instagramUsername` is missing.
4. **Edit** (lucide `Pencil`/`SquarePen` icon) — only rendered when `allowEdit` is true (same `actionsFor(...).edit` check used today); `<Link to="/orders/{orderId}/edit">`, `e.stopPropagation()`.

All four buttons call `e.stopPropagation()` so clicking them never triggers the row's `onRowClick` navigation.

### 4. Explicitly unchanged

- `actionsFor` permission logic and all other row-level gating.
- URL-param-driven filters, search, date range, status tabs, pagination (`Pager`), `/orders` and `/orders/stats` queries.
- Backend models, routes, phone-normalization helper — no backend changes at all.
- `order.orderNumber` and `order.customer.phone/secondaryPhone/instagramUsername` remain fully stored and visible on `OrderDetail`.

### 5. Testing

- Update any existing tests asserting on the removed columns or the old `RowActions` kebab menu.
- Add tests for `OrderContactActions`: href construction (tel:/wa.me/ig.me), disabled states when phone/Instagram missing, `allowEdit` gating, `stopPropagation` behavior.
- Manually verify in the running app: desktop table layout, mobile card layout, all three contact actions + edit icon, disabled/tooltip states, row-click navigation, RTL rendering — per the project's visual-verification requirement for UI changes.

## Out of scope

Any other page (Customers, Overview, etc.), backend business logic, the orders data model/schema, filters/pagination/permission semantics themselves (only their UI wiring is preserved, not changed).
