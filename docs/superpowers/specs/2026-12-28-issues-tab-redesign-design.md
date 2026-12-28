# Issues Tab (الإشكالات) Redesign — إدارة الطلبات

Date: 2026-12-28

## Goal

Visually align the Issues tab's table and sync toolbar with the recently redesigned main orders list: drop the order-number column, hide the phone number, show name+Instagram, add the same 3 contact-action icons (no edit icon), reorder/restyle columns, and compact the sync status panel into one row with icons. No changes to filters, pagination, permissions, or backend/sync logic.

## Current state

- `IssuesTable` (`Frontend/src/pages/Orders.tsx` lines 811–892) columns today: الطلب (order number + link) / العميل (name + phone) / حالة الطلب (`Badge`) / المصدر (`SourceBadge`) / عدد الإشكالات (raw number) / الإشكالات غير المحلولة (priority-tinted pill or green "تم حل الكل") / تاريخ الإنشاء. No actions column; whole row is already clickable via `DataTable`'s `onRowClick` → `/orders/:id`.
- `IssueOrderRow` (`Frontend/src/lib/types.ts` 455–461): `{ order: Order; issueCount: number; unresolvedCount: number; highestUnresolvedPriority: IssuePriority | null; hasAlwaseetSource: boolean }` — `order` is the full `Order`/`Customer` object, so `order.customer.phone`, `order.customer.instagramUsername`, `order._id` are all already available, nothing flattened away. No standalone `issueSource` field — only the `hasAlwaseetSource` boolean.
- `SourceBadge`/`ISSUE_SOURCE_CLASS`/`ISSUE_SOURCE_LABELS` (Orders.tsx 199–219) and `IssueBadge`/`ISSUE_PRIORITY_CLASS`/`ISSUE_STATUS_CLASS` (142–198) are **shared** — `SourceBadge` and `IssueBadge` are also rendered inside the order-detail page's issue timeline (Orders.tsx ~2298–2300). They are not modified by this redesign; any new icon treatment is added locally in `IssuesTable`'s own cell markup, not inside these shared components.
- The order-status `Badge` (`Frontend/src/components/ui.tsx`) is global, used across the whole app — not modified.
- `OrderContactActions` (`Frontend/src/components/OrderContactActions.tsx`) already has the exact props needed: `{ orderId, phone?, instagramUsername?, allowEdit }`. Every chip already calls `e.stopPropagation()`, so it's safe inside a row that also has `onRowClick`.
- `SyncStatusPanel` (Orders.tsx 743–810): a wrapping flex row built from a local `stat(label, value)` helper, showing connection status (icon from `CONNECTION_STATUS_ICON`), last sync, next sync, synced-shipments count, new-issues count, and (only if `lastSyncFailed > 0`) a failure count, plus a full-width error line if `lastSyncError` is set. The "مزامنة الآن" button (admin-only) already has `RefreshCw` with a spin state.
- Issue-view filters (حالة الإشكال/مصدر الإشكال/نوع الإشكال/الأولوية), `createdBy`, date range, `Pager`, and `clearFilters()` are already fully wired through the same URL-param system as the main table — confirmed nothing here needs behavioral changes.

## Design

### 1. `IssuesTable` columns, in the requested order

1. **العميل** — `order.customer.name` (`font-semibold text-foreground`, matching the main list's customer cell), with `order.customer.instagramUsername` shown as a small muted subtext line when present (kept as text here, per this request — unlike the main list, which moved Instagram into an icon-only action). Phone is dropped from the cell entirely (still stored, still shown on `OrderDetail` and reachable via the new call icon).
2. **حالة الطلب** — unchanged `<Badge>{order.status}</Badge>`.
3. **المصدر** — unchanged `<SourceBadge value={hasAlwaseetSource ? "alwaseet" : "internal"} />`, with a small icon rendered next to it *in this cell only* (`Truck` size 11 for alwaseet, `Building2` size 11 for internal) — a new `Building2` import, `Truck` already imported.
4. **عدد الإشكالات** — restyled to a plain muted tabular number (`tabular-nums text-muted-foreground text-[11px]`), matching the main list's "عدد القطع" column treatment. No color/badge — only the unresolved count gets that treatment, per the request.
5. **الإشكالات غير المحلولة** — unchanged pill logic (priority-tinted + `AlertTriangle` when `unresolvedCount > 0`, green "تم حل الكل" otherwise).
6. **تاريخ الإنشاء** — unchanged value, `whitespace-nowrap` class added to match the main list's date column.
7. **الإجراءات** — new column:
   ```tsx
   {
     header: "الإجراءات",
     meta: { mobileFullWidth: true },
     cell: ({ row }) => (
       <OrderContactActions
         orderId={row.original.order._id}
         phone={row.original.order.customer.phone}
         instagramUsername={row.original.order.customer.instagramUsername}
         allowEdit={false}
       />
     ),
   }
   ```
   `allowEdit={false}` per your answer (3 contact icons only, no edit icon). `meta.mobileFullWidth` reuses the exact mechanism added to `DataTable.tsx` for the main list, giving this column the same full-width bottom row on mobile cards.

The الطلب (order number) column is deleted. Row click behavior is untouched (already correct).

### 2. `SyncStatusPanel` compact row

Single flex row, `items-center gap-[14px]` (wrapping only as a smaller-screen fallback, same convention as the toolbar), each stat as `<Icon size={13}/> <span class="muted">{label}</span> <strong>{value}</strong>`, in this order: connection status (existing `CONNECTION_STATUS_ICON`) → آخر مزامنة (`Clock`) → المزامنة القادمة (`CalendarClock`) → شحنات مُزامَنة (`PackageCheck`) → إشكالات جديدة (`TriangleAlert`) → "مزامنة الآن" button (existing `RefreshCw`, restyled to match the row's compact sizing, same spin-while-syncing and admin-only gating). The existing failed-count and `lastSyncError` message move to a secondary line below the row when present, rather than being removed.

### 3. Explicitly unchanged

`SourceBadge`, `IssueBadge`, the global `Badge`, `actionsFor`, issue-view filter selects and their query wiring, `createdBy`/date-range filters, `Pager`, `clearFilters()`, `admin()`/`canFilterByEmployee` gating, the Al-Waseet sync endpoint and its cache invalidation. No backend changes.

## Testing

No new pure logic (reuses `OrderContactActions`, `whatsappLink`/`instagramDmLink` already tested, and the existing `DataTable` mobile-full-width mechanism). Verification: TypeScript check, `npm test`, production build, manual visual pass in the running scratch app (desktop + mobile Issues tab, sync panel row, RTL, hover/row-click still works).
