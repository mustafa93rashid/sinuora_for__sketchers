# Customer CRM — Phase 2: Backend API, Permissions, Audit Log

**Status:** Approved for planning (continuing sequentially per user instruction — no additional sign-off gate)
**Date:** 2026-12-26
**Scope:** Phase 2 of 5. REST API surface over the Phase 1 data layer: list/search/filter/sort/paginate, overview stats + segmentation tab counts, profile detail (stats + preferences + order history), profile edit with audit logging, Excel export. Role-based access enforced server-side. No UI yet (Phases 3–5).

**Reference:** `docs/superpowers/specs/2026-12-26-customer-crm-phase1-data-layer-design.md`

## Permissions (reused, not reinvented)

Reuses `OrderHelper`'s existing role groupings rather than defining new ones:

| Capability | Allowed roles | Reused from |
|---|---|---|
| View list/stats/detail/history | superadmin, manager, saler, follow-up | `orderHelper.isFollowUp(user)` |
| See financial fields (amounts, averages) in any response | superadmin, manager, saler | `orderHelper.canViewFinancials(user)` |
| Edit profile/notes | superadmin, manager, saler | `orderHelper.canCreateOrder(user)` |
| Excel export | superadmin, manager, saler | `orderHelper.canViewFinancials(user)` — export is inherently financial-shaped data, gated the same as seeing financial fields at all |

Follow-up can view every customer (needed for order follow-up per the original request), but every response strips `merchandiseAmount`, `discountTotal`, `deliveryFeeTotal`, and the two money-based overview cards (إجمالي مشتريات العملاء, متوسط قيمة الطلب) for them — same redact-not-deny pattern as `dashboard.helper.js`'s `redactOverviewFinancials`. Cost/profit was never stored on `Customer` in Phase 1, so "never expose cost prices" is satisfied by construction, not by a redaction rule.

## Endpoints

All mounted under `/api/v1/customers`, `auth` + rate limiter applied (same as `order.routes.js`).

| Method | Path | Purpose | Roles |
|---|---|---|---|
| GET | `/` | Paginated list with filters/search/sort | isFollowUp |
| GET | `/stats` | Overview cards + segmentation tab counts | isFollowUp |
| GET | `/search` | Exact phone lookup (Order Form integration, Phase 5) | canCreateOrder |
| GET | `/export` | Excel export respecting current filters | canViewFinancials |
| GET | `/:id` | Profile: personal info, stats, preferences, paginated order history | isFollowUp |
| PATCH | `/:id` | Edit profile/notes, writes `CustomerHistory` | canCreateOrder |
| GET | `/:id/history` | Audit log of profile changes | isFollowUp |

`/stats`, `/search`, `/export` are declared before `/:id` (same routing-order reason as `order.routes.js`'s `/stats`/`/issues`).

## List filters (`GET /`)

`search` (regex substring over `name`/`username`/`normalizedPhone`/`secondaryPhone`, reusing `search.helper.js`'s `buildSearchFilter` exactly as `order.helper.js` does), `governorate`, `city`, `loyaltyTier`, `segment` (`all|1|2|3|4|5|6+` — exact net-units bucket, powers the tabs), `registeredFrom`/`registeredTo`, `lastPurchaseFrom`/`lastPurchaseTo`, `inactiveDays` (`30|60|90` — `lastPurchaseAt` older than N days ago, **or** `null`, since a customer who never completed a purchase is trivially "inactive"), `sortBy` (`netUnits|merchandiseAmount|totalOrders|lastPurchaseAt`), `sortOrder`, `page`, `limit`. Same `buildPagination`/`buildPaginationResponse` as `order.controller.js`.

`segment` bucket mapping: `1`→`netUnits===1`, `2`→`===2`, `3`→`===3`, `4`→`===4`, `5`→`===5`, `6+`→`>=6`, `all`→no filter. (`0`/potential customers have no dedicated tab per the original request's tab list — they still appear under `all`.)

## Stats endpoint (`GET /stats`)

Single aggregation over `Customer` (not `Order` — the cached stats fields exist exactly so this doesn't need to touch Order at all) producing:
- `totalCustomers` (count all)
- `newCustomers` (`loyaltyTier === "new"`)
- `returningCustomers` (`loyaltyTier` in `["repeat", "preferred"]`)
- `vipCustomers` (`loyaltyTier` in `["vip", "vip_plus"]`)
- `totalCustomerPurchases` (`Σ merchandiseAmount`, financial — redacted for follow-up)
- `averageOrderValue` (`Σ merchandiseAmount / Σ completedOrders`, financial — redacted for follow-up)
- `segments`: count per tab bucket (same buckets as the list filter), computed in the same aggregation via `$facet`.

## Profile detail (`GET /:id`)

- Personal info + cached stats fields directly from the `Customer` doc (`returnRate` computed on the fly: `returnedOrders / completedOrders`, 0 when `completedOrders` is 0).
- **Preferences** (most purchased sizes/colors/models): a small aggregation over `Order` scoped to `customerRef: id`, `$unwind` items, grouped by `productSnapshot.size`/`color`/`name`, summed by `deliveredQuantity` (consistent with Phase 1's "deliveredQuantity is already net of returns" finding), top 3 of each by count.
- **Order history**: paginated `Order.find({ customerRef: id })`, same `.populate()` shape as `order.controller.js`'s `getOrders` (`items.product`, `items.variant`, `items.incomingBatch`), sorted newest-first, serialized via the existing `orderHelper.serialize(order, user)` — reused as-is, so permission-based field stripping on individual orders (cost/price-exception fields, idempotency internals) keeps working exactly like it does on the Orders page, with no new serialization logic to maintain.

## Edit endpoint (`PATCH /:id`)

Accepts the same mutable fields as `findOrCreateCustomer` (`name`, `username`, `secondaryPhone`, `governorate`, `city`, `nearestLandmark`) plus `notes` (the one field order placement never touches). Computes a diff against the current document, writes only actually-changed fields, and — if anything changed — creates one `CustomerHistory` entry with `changedBy: req.user._id`. Changing `secondaryPhone`/profile fields here does **not** touch `normalizedPhone` (the identity key is immutable post-creation at this layer; merging two existing customers is out of scope for this feature). Historical order snapshots are never touched (same guarantee as Phase 1).

## Excel export (`GET /export`)

Adds `exceljs` as a new backend dependency (no existing spreadsheet library in this codebase). Streams a `.xlsx` built from the same filtered/sorted query as the list endpoint (no pagination — the full filtered set), honoring the financial-field redaction rule above (omits amount columns entirely for a caller without `canViewFinancials`, rather than sending zeros).

## Files

| File | Responsibility |
|---|---|
| `Backend/src/controllers/customer.controller.js` | Request/response glue, mirrors `order.controller.js`'s style |
| `Backend/src/routers/customer.routes.js` | Route table, mirrors `order.routes.js` |
| `Backend/src/validation/customer.validation.js` | express-validator chains, mirrors `order.validation.js` |
| `Backend/src/helpers/customer.helper.js` | **Modify**: add `buildCustomerMatch`, `buildCustomerSort`, `getCustomerStats`, `getCustomerPreferences`, `redactCustomerFinancials`, `updateCustomerProfile` alongside Phase 1's `findOrCreateCustomer`/`recomputeCustomerStats` |
| `Backend/src/helpers/customerExport.helper.js` | Builds the `.xlsx` buffer — kept separate from `customer.helper.js` since it's a distinct, swappable concern (export format) with its own dependency |
| `Backend/src/app.js` | **Modify**: mount `/api/v1/customers` |
| `Backend/package.json` | **Modify**: add `exceljs` dependency |

## Testing

Integration tests (same replica-set harness as Phase 1, extended) for: list filters/search/sort/pagination, segment-tab bucket boundaries (1/2/3/4/5/6+), stats totals, financial redaction for follow-up on list/stats/detail/export, profile edit with audit-log write (including "no fields changed → no history entry"), preferences aggregation correctness, order-history pagination, role gating on every endpoint (403 for disallowed roles), and export producing a valid, parseable `.xlsx` with the amount columns absent for follow-up.

## Out of scope for Phase 2

Frontend pages (Phases 3–4), Order Form integration (Phase 5), customer-merge tooling, points/rewards (explicitly deferred in the original request).
