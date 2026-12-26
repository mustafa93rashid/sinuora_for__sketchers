# Customer CRM — Phase 3: Customers List Page

**Status:** Approved for planning (continuing sequentially, no additional sign-off gate)
**Date:** 2026-12-26
**Scope:** Phase 3 of 5. The `/customers` page: sidebar nav entry, overview stat cards, segmentation tabs, filterable/sortable/paginated table (responsive to cards on mobile via the existing `DataTable`), Excel export button. Consumes the Phase 2 API as-is — no backend changes.

## Navigation

Add `{ to: "/customers", label: "العملاء", icon: Users }` to `Layout.tsx`'s `links` array, directly after `"/movements"`. **Not** marked `restricted: true` — unlike `/movements` and `/users` (admin-only), every role (superadmin/manager/saler/follow-up) needs customer access per the original request, and the backend's `VIEW_ROLES` already allows all four. Route registered in `main.tsx` without an `AdminOnly` wrapper for the same reason. `lucide-react`'s `Users` icon is already imported in `Layout.tsx` for the "أعضاء الفريق" link — reused, not duplicated (a second icon, e.g. `UserRound`, already imported too, stays available if visual distinction between the two nav items turns out to matter after a look in the browser).

## Component reuse (no new primitives invented)

- `DataTable` already renders as cards on mobile (768px breakpoint, confirmed from its own CSS) — the "responsive customer cards for mobile" requirement is satisfied by using `DataTable` directly, not a second bespoke mobile component.
- `StatCard` (currently a local, unexported function in `Orders.tsx`) gets `export`ed (zero behavior change) and imported into the new page — same visual language as the Orders page's KPI tiles, no duplicated markup.
- `PANEL_CLASS`, `PageTitle`, `Pager`, `Loading`, `ErrorBox`, `Empty`, `Badge` from `ui.tsx` — all reused as-is.
- Tabs row and filter toolbar markup copied from `Orders.tsx`'s own tabs/toolbar structure (same Tailwind utility classes), not reinvented.
- `apiBase` + plain `<a href>` for the export download — the exact pattern already used for the Al-Waseet shipping receipt download, not a new fetch+blob mechanism.
- Governorate select reuses `sortedGovernorates()` from `lib/governorates.ts`.
- "City" is labeled "المنطقة" in the UI (matching `OrderForm.tsx`'s existing convention of displaying the `city` field as "region"), even though the underlying field/query param stays `city` to match the backend.

## New types (`lib/types.ts`)

```ts
export interface Customer {
  _id: string;
  normalizedPhone: string;
  secondaryPhone: string | null;
  name: string | null;
  username: string | null;
  governorate: string | null;
  city: string | null;
  nearestLandmark: string | null;
  notes: string;
  createdAt: string;
  totalOrders: number;
  completedOrders: number;
  cancelledOrders: number;
  returnedOrders: number;
  netUnits: number;
  merchandiseAmount?: number;   // absent for follow-up (redacted)
  discountTotal?: number;       // absent for follow-up
  deliveryFeeTotal?: number;    // absent for follow-up
  firstPurchaseAt: string | null;
  lastPurchaseAt: string | null;
  loyaltyTier: string;
  loyaltyLabel: string;
}

export interface CustomerStatsOverview {
  totalCustomers: number;
  newCustomers: number;
  returningCustomers: number;
  vipCustomers: number;
  totalCustomerPurchases?: number; // absent for follow-up
  averageOrderValue?: number;      // absent for follow-up
}

export interface CustomerStats {
  overview: CustomerStatsOverview;
  segments: { all: number; "1": number; "2": number; "3": number; "4": number; "5": number; "6+": number };
}
```

Same optional-field-for-redacted-data convention already used by `DashboardStatistics`/`OrderStats` in this file.

## Page structure (`pages/Customers.tsx`)

Mirrors `Orders.tsx`'s `Orders()` component shape:

1. **Filter state in the URL** via `useSearchParams` — `page`, `search` (debounced 400ms, same as Orders), `governorate`, `city`, `loyaltyTier`, `segment` (tab), `sort` (`field:direction`), `registeredFrom`/`registeredTo`, `lastPurchaseFrom`/`lastPurchaseTo`, `inactiveDays`. Plain `<input type="date">` pairs for the two date ranges and a `<select>` for `inactiveDays` (30/60/90) — not the dashboard's `DateRangePicker` component, which is built around preset/localStorage machinery specific to the Orders/Overview dashboards; a plain date input pair is simpler and sufficient here.
2. **`statsQuery`** → `GET /customers/stats` — feeds both the 6 `StatCard`s and the segmentation tab counts (one query, two consumers, same "single source of truth" pattern `Orders.tsx` already uses for its own stats/tabs).
3. **Segmentation tabs**: الكل / قطعة واحدة / قطعتان / 3 قطع / 4 قطع / 5 قطع / أكثر من 5 قطع, mapped to `segment` values `all/1/2/3/4/5/6+`, counts from `statsQuery`.
4. **`customersQuery`** → `GET /customers` with all filters + `sortBy`/`sortOrder` + `page`/`limit=20`.
5. **Table columns** (desktop; same data renders as cards on mobile via `DataTable`): الاسم + اسم المستخدم (stacked, matching `OrderTable`'s name+phone stacking convention), الهاتف الأساسي, المحافظة, المنطقة, الوحدات المشتراة, إجمالي الطلبات, الطلبات المكتملة, إجمالي المشتريات (money, column omitted entirely when the API response has no `merchandiseAmount` field at all — not just blank, consistent with the backend's redact-not-deny rule), آخر عملية شراء (date), تصنيف الولاء (`Badge`, new tier colors added to `ui.tsx`'s `badgeStyles`/`badgeLabels`), ثم actions: "عرض" (navigates to `/customers/:id`) and WhatsApp (`https://wa.me/964<digits-without-leading-0>`, opens in a new tab, icon-only button).
6. **Export button**: `<a href={apiBase + "/customers/export" + query(filters)}>` — hidden entirely for `follow-up` (matching the backend's `FINANCIAL_ROLES` gate; the backend would 403 anyway, but a visible-then-403'ing button is a worse UX than just not showing it, same principle `Orders.tsx` already applies at line 1137 for its own role-gated controls).
7. **Loading/empty/error states**: `Loading`, `ErrorBox` with `retry`, `Empty` with a tailored message ("لا يوجد عملاء مطابقون للفلاتر الحالية" when filters are active vs. a plainer first-time message) — same three states every other list page in this app already has.

## Loyalty badge colors (`ui.tsx`)

Six new entries added to `badgeStyles`/`badgeLabels`, following the existing badge color language (muted colored background + matching text, same visual weight as order-status badges) rather than inventing a new badge visual style:

```ts
potential: "text-[#8a97a0] bg-[#f1f4f6]",
new: "text-[#427cad] bg-[#edf4fb]",       // reuses the same blue as order status "New"
repeat: "text-[#288475] bg-[#eaf6f0]",    // reuses the same teal as "Prepared"/"Delivered"
preferred: "text-[#7c4dab] bg-[#f3eafc]", // reuses the same purple as "Scheduled"
vip: "text-[#af8131] bg-[#fff6e3]",       // reuses the same gold as "Preparing"
vip_plus: "text-white bg-primary",        // the one genuinely new, most-distinct treatment - VIP Plus is the top tier and should read as such
```

`Badge`'s existing lookup is keyed by the exact string passed as `children` — `loyaltyTier` values (`potential`/`new`/`repeat`/...) are passed directly as `children`, with `badgeLabels` translating them to the Arabic labels already defined in the backend's `customerLoyalty.config.js` (kept in sync by hand since the frontend has no runtime access to that backend config file — both lists are short and change together, same as how order-status labels are already hand-kept-in-sync between `order.model.js`'s `ORDER_STATUSES` and `ui.tsx`'s `badgeLabels`).

## Out of scope for Phase 3

Customer profile page (Phase 4), Order Form integration (Phase 5), editing a customer from this list (the profile page owns editing).
