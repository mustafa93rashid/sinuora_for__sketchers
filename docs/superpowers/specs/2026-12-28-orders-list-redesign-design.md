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
- Icon library: `lucide-react` only (no `react-icons`/`heroicons`). No dedicated `Tooltip` component anywhere in the codebase — tooltips are done via native `title` + `aria-label`.
- **Existing reusable WhatsApp helper**: `whatsappLink(phone)` in `Frontend/src/lib/utils.ts:41` — already normalizes a local `07XXXXXXXXX` or international `9647XXXXXXXXX`/`+9647XXXXXXXXX` number into `https://wa.me/9647XXXXXXXXX`, with a safe fallback for malformed input. Already used by `Customers.tsx:123` and `CustomerDetail.tsx:150`.
- **Existing contact-icon-chip precedent**: `Customers.tsx` lines 119–135 render a WhatsApp action in a table's actions column as `<a href={whatsappLink(...)} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} aria-label="..." className="inline-flex items-center justify-center w-[30px] h-[30px] rounded-[7px] bg-[#eaf6f0] text-[#288475] [&:hover]:bg-[#dcf0e7]"><MessageCircle size={15} /></a>`. This is the same shape of problem (icon action button inside a clickable table row) already solved once in this codebase — the orders list redesign should reuse this exact pattern rather than introducing a new button convention or a custom WhatsApp SVG.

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

Four icon-chip buttons matching the existing `Customers.tsx` contact-action precedent: `inline-flex items-center justify-center w-[30px] h-[30px] rounded-[7px]` with a per-action tint and `[&:hover]:bg-{darker}` transition, native `title` + `aria-label` in Arabic (no new Tooltip primitive):

1. **Call** (`Phone` lucide icon, teal tint `bg-[#e6f1f1] text-[#007478] [&:hover]:bg-[#d7e9e9]`) — `<a href="tel:{phone}">`. Disabled (`aria-disabled`, `opacity-40`, click-guarded, `pointer-events` left enabled so `title` still shows) with `title="رقم الهاتف غير متوفر"` when `phone` is falsy.
2. **WhatsApp** (`MessageCircle` lucide icon, same green tint as `Customers.tsx`: `bg-[#eaf6f0] text-[#288475] [&:hover]:bg-[#dcf0e7]`) — `<a href={whatsappLink(phone)}>`, reusing the existing `whatsappLink` helper (`Frontend/src/lib/utils.ts:41`) instead of custom URL construction, so the same local/international normalization already used on the Customers page applies here. Same disabled condition as Call.
3. **Instagram** (`Instagram` lucide icon, pink/purple tint `bg-[#fbeef6] text-[#b23a7b] [&:hover]:bg-[#f6ddec]`) — `<a href="https://ig.me/m/{encodeURIComponent(instagramUsername.replace(/^@/, ''))}">`. Disabled with `title="لا يوجد حساب إنستغرام مسجل"` when `instagramUsername` is missing.
4. **Edit** (`Pencil` lucide icon, neutral tint `bg-[#eef1f1] text-[#5f6f71] [&:hover]:bg-[#e3e8e8]`) — only rendered when `allowEdit` is true (same `actionsFor(...).edit` check used today); `<Link to="/orders/{orderId}/edit">`, `e.stopPropagation()`.

All four buttons call `e.stopPropagation()` so clicking them never triggers the row's `onRowClick` navigation; WhatsApp/Instagram also use `target="_blank" rel="noreferrer"`, matching the `Customers.tsx` precedent.

### 4. Explicitly unchanged

- `actionsFor` permission logic and all other row-level gating.
- URL-param-driven filters, search (including searching by order number or mobile number — this already goes through the backend `search` query param, independent of which columns the table renders, so removing the columns doesn't affect it), date range, status tabs, pagination (`Pager`), sorting, `/orders` and `/orders/stats` queries.
- Backend models, routes, phone-normalization helper, inventory/shipping integration, order status management — no backend changes at all, and no other page touched.
- `order.orderNumber` and `order.customer.phone/secondaryPhone/instagramUsername` remain fully stored and visible on `OrderDetail`.

### Approval

The user has reviewed this spec and explicitly authorized proceeding straight to implementation without a further design-approval round-trip; verification is via tests, typecheck, build, and manual desktop/mobile check instead.

### 5. Testing

- Update any existing tests asserting on the removed columns or the old `RowActions` kebab menu.
- Add tests for `OrderContactActions`: href construction (tel:/wa.me/ig.me), disabled states when phone/Instagram missing, `allowEdit` gating, `stopPropagation` behavior.
- Manually verify in the running app: desktop table layout, mobile card layout, all three contact actions + edit icon, disabled/tooltip states, row-click navigation, RTL rendering — per the project's visual-verification requirement for UI changes.

## Out of scope

Any other page (Customers, Overview, etc.), backend business logic, the orders data model/schema, filters/pagination/permission semantics themselves (only their UI wiring is preserved, not changed).
