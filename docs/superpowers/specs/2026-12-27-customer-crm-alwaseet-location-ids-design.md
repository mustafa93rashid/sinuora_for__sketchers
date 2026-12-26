# Customer CRM — Addendum: Al-Waseet Location IDs on Customer

**Status:** Approved (user-specified, 8 concrete requirements)
**Date:** 2026-12-27
**Scope:** Store Al-Waseet's official `cityId`/`regionId` on `Customer` (alongside the existing human-readable `governorate`/`city` labels), auto-select the correct region when prefilling the Create Order form, keep these IDs correct when location changes, recover them from historical orders during migration, and report a dry-run summary against the real database. No new API endpoints — existing ones already return/accept everything needed.

## Why this is safe from "guessing a region"

Every region ID this change ever stores or auto-selects was **validated server-side at the moment it was captured** — either by `resolveShippingSelection` (which checks a client-supplied region against the live `alwaseetService.getRegions(cityId)` list before it's ever written to an `Order.shipping`), or, on the frontend, by matching a candidate ID against that same live list before auto-selecting it. Nothing here introduces a new way to accept an unverified ID.

## 1. New `Customer` fields (`customer.model.js`)

```js
alwaseetCityId: { type: String, default: null },
alwaseetCityName: { type: String, default: null },
alwaseetRegionId: { type: String, default: null },
alwaseetRegionName: { type: String, default: null },
```

Named with an `alwaseet` prefix (not nested under a `shipping` sub-object, to match `Customer`'s existing flat-field style) so they're never confused with the plain `governorate`/`city` labels a human typed.

## 2. Keeping them in sync (`customer.helper.js`, `order.helper.js`)

`findOrCreateCustomer` gains one new optional param, `resolvedShipping` — the exact same shape `order.helper.js`'s `resolveShippingSelection` already returns (`{ supported, cityId, cityName, regionId, regionName }` or `{ supported: false }`). Unlike the existing non-destructive profile-field merge (which only overwrites a field when the new value is non-empty), these 4 fields are **always synced to whatever was just resolved**, because a stale region ID from a previous city is actively wrong, not just "missing":

- `resolvedShipping.supported` → overwrite all 4 fields with the resolved values.
- `resolvedShipping` present but `!supported` → clear all 4 to `null` (this governorate has no Al-Waseet mapping; nothing to store).
- `resolvedShipping` **not passed at all** → don't touch these fields (the caller didn't re-resolve shipping this time, so whatever's already stored is still correct).

Call sites, both already computing a `resolvedShipping` value before calling `findOrCreateCustomer`:
- `createOrder` — always passes it (shipping is always resolved on create).
- `updateOrder` — passes it only inside the existing `if (body.customer !== undefined)` block, using the same `resolvedShipping` variable the function already computes for `applyResolvedShipping`. No new resolution logic — the two call sites (customer profile sync, order shipping) now read from one shared resolution instead of only one of them seeing it.

**Manual profile edit** (`updateCustomerProfile`, Phase 4's `PATCH /customers/:id`): if `governorate` is among the edited fields and differs from the stored value, recompute `alwaseetCityId`/`alwaseetCityName` via `alwaseetMapping.buildShippingMapping({ governorate })` (pure, no network call) and **clear** `alwaseetRegionId`/`alwaseetRegionName` — a region ID from the old city must never survive a manual governorate change here either, and this edit path has no live region selection UI to immediately supply a replacement.

## 3. Order Form auto-selection (`OrderForm.tsx`)

`PrefillableCustomer` gains `alwaseetCityId`/`alwaseetRegionId`/`alwaseetRegionName`. Both existing trigger points (mount-time profile handoff, "use saved info" button) now also record the customer's desired region as a ref (`desiredRegionRef = { cityId, regionId }`), consumed by a new effect:

```ts
useEffect(() => {
  const desired = desiredRegionRef.current;
  if (!desired || mapping?.cityId !== desired.cityId) return;
  const match = regions.data?.data.regions.find((r) => r.id === desired.regionId);
  if (match) setRegionId(match.id);
  desiredRegionRef.current = null; // consumed either way - never retried against a later, unrelated region list
}, [regions.data, mapping?.cityId]);
```

This runs *after* the existing governorate-change effect has already reset `regionId` to `""` for the newly-set governorate (that effect fires synchronously off the `governorate` watch; this one only fires once the live region list for that governorate has actually loaded), and only applies the desired ID if it's still present in the **current** live list for the **matching** city — exactly the same validation `resolveShippingSelection` performs server-side. No match → `regionId` simply stays empty for manual selection, same as today; the backend would reject a stale/invalid ID anyway even if this logic had a bug, so there's no new failure mode, only a convenience.

`CustomerDetail.tsx`'s `prefillCustomer` state object gains the same 3 fields when navigating via "طلب جديد".

## 4. Migration recovery (`migrate-customers.js`)

For each phone-number group, in addition to the existing "most recent order" used for profile fields, scan the **same group's** orders for the most recent one where `order.shipping?.cityId && order.shipping?.regionId` are both set. Two outcomes:

- That order's `customer.governorate` matches the group's chosen profile governorate → recover `alwaseetCityId`/`alwaseetCityName`/`alwaseetRegionId`/`alwaseetRegionName` from its `shipping` subdocument.
- It exists but the governorate **differs** → do **not** apply it (a region ID from a different city is actively wrong) — counted as a **potential conflict** in the summary instead, for a human to look at.
- No order has shipping info at all → leave all 4 fields `null` (fully backward-compatible; nothing downstream treats them as required).

### New dry-run summary fields
In addition to the existing counts, the summary now reports: unique customers (distinct normalized phones), orders eligible for linking (valid phone), orders skipped (no valid phone), customers with a recoverable location ID, and potential conflicts (as defined above). All aggregate counts — no raw phone numbers, names, or order IDs in the printed summary, dry-run or apply.

## Out of scope

No new endpoints. No change to how Al-Waseet shipment *registration* itself works (that's unaffected — this only pre-fills the picker, `resolveShippingSelection` still independently re-validates everything at submit time, exactly as before).
