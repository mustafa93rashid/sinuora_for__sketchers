# Customer CRM — Phase 1: Customer Data Layer

**Status:** Approved for planning
**Date:** 2026-12-26
**Scope:** Phase 1 of 5 in the full Customer Management (CRM) module. This phase covers only the backend data layer: the `Customer` model, phone normalization, find-or-create + stats recomputation wired into every existing order-mutation path, a `CustomerHistory` audit model, and an idempotent migration script. **No API routes and no UI in this phase** — those are Phases 2 (Customer API), 3 (Customers list page), 4 (Customer profile page), and 5 (Order Form integration), each with its own spec.

## Why this phase is scoped this way

The full CRM request (navigation, stats cards, segmentation tabs, list/table, profile page, order-form integration, permissions, export) is multiple independent subsystems. Everything downstream depends on a correct, concurrency-safe customer identity and stats foundation, so that foundation is built, tested, and verified in isolation first.

## 1. Phone normalization

`Backend/src/helpers/customerPhone.helper.js`

- Strips spaces, dashes, and parentheses from the input.
- Accepts: `07XXXXXXXXX` (local), `+9647XXXXXXXXX`, `9647XXXXXXXXX` (international, with or without `+`), `009647XXXXXXXXX` (00 dialing prefix).
- Normalizes all accepted forms to the canonical local format: `07XXXXXXXXX` (11 digits, starting `07`).
- Validation is **length + prefix only** — any 11-digit number starting with `07` after normalization is accepted. No check against specific Iraqi carrier second-digit prefixes (3/4/5/7/8/9), to avoid false rejections if the carrier landscape changes.
- Returns `{ normalized: string | null, valid: boolean }`. An invalid or missing phone never throws — it simply means "no customer link for this order," so order creation is never blocked or complicated by this logic (per section 9 of the original request).

## 2. `Customer` model

`Backend/src/models/customer.model.js`

### Identity / profile fields

| Field | Notes |
|---|---|
| `normalizedPhone` | Unique, required, indexed. The sole identity key. |
| `secondaryPhone` | Optional, normalized for display consistency, **not** unique. |
| `name` | Optional display name. |
| `username` | Mirrors the `instagramUsername` naming already used on `Order.customer`. |
| `governorate`, `city`, `nearestLandmark` | Same semantics as the existing `Order.customer` subdocument fields. |
| `notes` | Internal notes. Only ever written via the Phase 2+ profile-edit endpoint — never touched by order placement or `findOrCreateCustomer`. |
| `createdBy` | `ObjectId` ref `User`, nullable (migration-created customers have none). |

### Cached stats fields (recomputed from source, never hand-incremented)

| Field | Meaning |
|---|---|
| `totalOrders` | Count of all orders linked to this customer, any status. |
| `completedOrders` | Count of orders with status `Delivered` or `Partially Returned` (i.e. the delivery leg completed, regardless of a later partial return). |
| `cancelledOrders` | Count of orders with status `Cancelled`. |
| `returnedOrders` | Count of orders with status `Returned` or `Partially Returned` (any return occurred — may overlap with `completedOrders`, since those are different dimensions). |
| `netUnits` | `Σ(item.deliveredQuantity)` across all the customer's order items. `deliveredQuantity` is already net of every return against that item by construction (`deliverOrder` sets it to `dispatchedQuantity − returnedQuantity` at delivery time; `returnOrderItems` decrements it further for any post-delivery return) — subtracting `returnedQuantity` again would double-count the return. |
| `merchandiseAmount` | `Σ(order.deliveredAmount)` across all the customer's orders — `deliveredAmount` is derived from the already-net `deliveredQuantity` above (`calculateFollowUpAmounts`), so it's already net of returns too. Gross of discount, consistent with how discount already works (a top-level deduction applied to `totalAmount`, never distributed per item — see `calculateTotals` in `order.helper.js`). |
| `discountTotal` | `Σ(order.discount)` for orders with `completedOrders`-qualifying status (`Delivered`/`Partially Returned`). Tracked as its own stat rather than invented as a per-item distribution, so discount is accounted for without duplicating or reinterpreting the existing discount logic. |
| `deliveryFeeTotal` | `Σ(order.deliveryFee)` across orders that actually dispatched (status ever reached `Out For Delivery` or later). |
| `firstPurchaseAt`, `lastPurchaseAt` | Derived from delivered orders' `completedAt`. |
| `loyaltyTier` | Cached label from `classify(netUnits)` (see §4). Recomputed alongside the stats above, never set independently. |
| `statsUpdatedAt` | Timestamp of the last recompute. |

`timestamps: true` (so `createdAt` serves as "customer registration date"), `optimisticConcurrency: true` — matching the project's existing model convention (see `order.model.js`, `user.model.js`).

### Indexes

- Unique index on `normalizedPhone`.
- Indexes on `lastPurchaseAt`, `netUnits`, `merchandiseAmount`, `governorate` — not used until Phase 2/3 (sorting/filtering), but created now since they're schema-level.

## 3. `Order` model — one additive field

```js
customerRef: { type: mongoose.Schema.Types.ObjectId, ref: "Customer", default: null, index: true }
```

The existing embedded `customer` snapshot subdocument on `Order` is **never modified**. This field is purely a link from an order to its resolved `Customer` document, which is what lets historical order data stay exactly as it was while still supporting customer-level aggregation. Additive and backward-compatible: every historical order defaults to `customerRef: null` until the migration runs.

## 4. Loyalty classification config

`Backend/src/config/customerLoyalty.config.js`

A single ordered array of threshold definitions:

```js
[
  { min: 0,  max: 0,        tier: "potential",  label: "عميل محتمل" },
  { min: 1,  max: 1,        tier: "new",         label: "عميل جديد" },
  { min: 2,  max: 3,        tier: "repeat",      label: "عميل متكرر" },
  { min: 4,  max: 5,        tier: "preferred",   label: "عميل مميز" },
  { min: 6,  max: 10,       tier: "vip",         label: "VIP" },
  { min: 11, max: Infinity, tier: "vip_plus",    label: "VIP Plus" },
]
```

Exposes `classify(netUnits) -> { tier, label }`. `netUnits <= 0` (never-delivered, or fully returned) maps to the new `potential` tier (عميل محتمل) rather than no badge — every customer in the system has placed at least one order (that's the only way a `Customer` doc is created), so "has an order but zero net delivered units" is a real, distinct, and common state worth its own badge rather than an absent one. Negative `netUnits` can't occur (`returnedQuantity` is schema-validated to never exceed `deliveredQuantity`), so `min: 0, max: 0` is exact. Centralizing this means thresholds can be adjusted later without touching model, helper, or controller code — satisfying "keep classification thresholds centrally configurable."

## 5. `CustomerHistory` model (audit log)

`Backend/src/models/customerHistory.model.js`

Mirrors the existing `OrderStatusHistory` pattern:

```js
{
  customer: ObjectId (ref Customer, required, indexed),
  changedBy: ObjectId (ref User, required, indexed),  // null for migration/system changes
  changes: [{ field: String, from: Mixed, to: Mixed }],
  note: String,
  // timestamps: true
}
```

Phase 1 creates the model, its indexes, and the one write-path that already exists in this phase: `findOrCreateCustomer` logs a `CustomerHistory` entry whenever it auto-updates a profile field from new order data (see §6). The Phase 2+ manual-edit endpoint will be the other writer, but that endpoint doesn't exist yet.

## 6. `Backend/src/helpers/customer.helper.js` — core logic

### `findOrCreateCustomer({ phone, name, username, secondaryPhone, governorate, city, nearestLandmark, session, changedBy })`

1. Normalize `phone`. If invalid, return `null` immediately — no customer, no error, order creation proceeds normally.
2. Atomic upsert inside the caller's transaction:
   ```js
   Customer.findOneAndUpdate(
     { normalizedPhone },
     { $setOnInsert: { normalizedPhone, name, username, secondaryPhone, governorate, city, nearestLandmark, createdBy } },
     { upsert: true, new: true, session }
   )
   ```
   Race-safety: the unique index on `normalizedPhone` plus MongoDB's transaction-level write-conflict retry (already relied on everywhere else in this codebase via `runTransaction`'s `session.withTransaction`) guarantees exactly one customer per phone number even under concurrent order creation. No manual duplicate-key catch-and-retry needed.
3. If the customer already existed, compare each mutable profile field (`name`, `username`, `secondaryPhone`, `governorate`, `city`, `nearestLandmark`) against the newly-provided values. A field is only overwritten when the new value is **non-empty** (not `null`/`undefined`/`""` after trimming) **and** different from the stored value — a blank or missing field on the incoming order never blanks out existing data. For any field that does change under this rule, update the `Customer` doc and record a `CustomerHistory` entry (`changedBy` = the acting user, or `null` for migration).  **`notes` is never part of this comparison or update.**
4. Return the (possibly updated) `Customer` document.

This is what makes "changing the customer's name or username must not create a duplicate" true, and keeps the profile reasonably current without a separate sync job — last-order-wins for mutable fields, but only when the new order actually provides a value.

### `recomputeCustomerStats({ customerId, session })`

Runs an aggregation scoped to `{ customerRef: customerId }` against `Order` — indexed, cheap (one customer's orders, never a collection scan):

- `netUnits = Σ(item.deliveredQuantity)` over all items in all the customer's orders (already net of returns — see §2).
- `merchandiseAmount = Σ(order.deliveredAmount)` (already net of returns — see §2).
- `discountTotal = Σ(order.discount)` for orders with status `Delivered`/`Partially Returned`.
- `deliveryFeeTotal = Σ(order.deliveryFee)` for orders where `dispatchedAt` is set.
- `totalOrders` / `completedOrders` / `cancelledOrders` / `returnedOrders` via status `$group`/`$cond` counts, per the definitions in §2.
- `firstPurchaseAt` / `lastPurchaseAt` from `completedAt` of delivered orders.

This deliberately reuses `Order`'s own already-validated `deliveredQuantity`, `deliveredAmount`, and `returnedAmount` fields (computed and enforced by the existing `orderSchema.pre("validate")` hooks) rather than re-deriving discount/return math — satisfying "reuse existing financial calculations and return logic, don't duplicate business logic."

Writes the aggregation result plus `classify(netUnits)` onto the `Customer` document, within the same transaction as the order mutation that triggered it. **Recompute-from-source, not incremental deltas** — this means a past bug, a manual DB correction, or any edge case in the ~10 order-mutation code paths self-heals the next time that customer's orders change, instead of accumulating drift.

## 7. Hook points in `OrderHelper`

- `createOrder`: calls `findOrCreateCustomer`, sets `order.customerRef`, then `recomputeCustomerStats`.
- `updateOrder`, `cancelOrder`, `deliverOrder`, `returnOrderItems`, `revertToNew`, `revertToPrepared`, `revertToShipped`: each calls `recomputeCustomerStats(order.customerRef)` at the end, inside the transaction they already run in — **every** status-mutating path does this, not just the ones that "obviously" matter, since the recompute is cheap and this removes any risk of silently missing a path.
- `updateOrder` specifically: if the order's customer phone is changed to a *different* number, it re-resolves the link via `findOrCreateCustomer` for the new number, reassigns `order.customerRef`, and recomputes stats for **both** the old and new customer (the old one loses this order's contribution, the new one gains it).
- `dispatchOrder`, `startPreparing`, `markPrepared`, `scheduleOrder` do not need the hook — they can't change `deliveredQuantity`/`returnedQuantity`/`cancelledQuantity`, so a customer's stats can't change there.

## 8. Migration script

`Backend/scripts/migrate-customers.js`

- Idempotent and safe to rerun at any time.
- Iterates all `Order` documents with a phone that normalizes successfully.
- For each distinct normalized phone, upserts a `Customer` doc (same `findOrCreateCustomer` logic, `changedBy: null`).
- Sets `order.customerRef` on every matching order where it's currently `null`.
- Calls `recomputeCustomerStats` once per distinct customer touched (not once per order) after all links for that customer are set.
- Orders with only an Instagram username and no phone are skipped entirely — no `Customer` is created for them, `customerRef` stays `null`. If such an order is later edited to add a phone (Phase 2+), it gets linked then.
- Logs a summary: customers created, customers updated, orders linked, orders skipped (no valid phone).
- Does not delete or modify any existing order, inventory, or financial records — the only order-side write is populating the new, previously-`null` `customerRef` field.
- **Dry-run mode** (`--dry-run` flag, default when no flag is given): runs the full scan and aggregation logic and prints the exact summary (customers that would be created/updated, orders that would be linked, orders that would be skipped and why) **without writing anything** — no transaction is committed. Only `--apply` (or equivalent explicit flag) performs real writes. This lets the numbers be sanity-checked against the actual order count before anything touches the database.
- **Production safety:** the script never runs against the production database as part of this work unless the user explicitly approves that specific run, separately from approving this spec or plan. Local/staging runs (per the project's existing isolated-test-environment recipe) are unrestricted. This is a hard stop, not a confirmation prompt baked into the script — the agent asks before invoking it against prod.

## 9. Testing

- Unit: phone normalization across all four accepted input formats plus separator stripping; rejection of invalid lengths/prefixes.
- Integration: concurrent order creation with the same phone number under load does not create duplicate customers (direct test of the transaction + unique-index race safety).
- Integration: concurrent mutations against the *same* customer (e.g. two orders for the same phone delivered/returned at the same time) each recompute stats inside their own transaction without lost updates or deadlock — stats end up reflecting both mutations correctly regardless of ordering.
- Integration: a profile field left blank/missing on a new order never overwrites existing non-empty data on the `Customer` doc (e.g. an order with no `nearestLandmark` doesn't erase a previously-saved one).
- Unit/integration: migration script's dry-run mode makes zero writes to `Customer` or `Order.customerRef` and reports accurate counts; `--apply` performs the writes and produces the same counts.
- Integration: first order for a phone number creates a customer; a second order for the same (normalized) phone links to the existing one instead of creating a new one.
- Integration: placing an order with a changed name/username for an existing phone updates the `Customer` profile and writes a `CustomerHistory` entry, without creating a duplicate.
- Integration: stats recompute correctness across deliver → partial return → full cancellation-of-remainder, and across every revert path (`revertToNew`, `revertToPrepared`, `revertToShipped`).
- Integration: migration script run twice produces identical results the second time (true idempotency), and correctly skips Instagram-only historical orders.
- Integration: editing an order to change its customer phone number re-links to the correct (possibly new) customer and recomputes stats for both old and new customer.

## Out of scope for Phase 1

API endpoints, permissions/RBAC enforcement, the Customers list/profile pages, Excel export, Order Form autofill, and the `notes`/manual-edit write path for `CustomerHistory` — all covered by Phases 2–5, each specified separately before implementation begins.
