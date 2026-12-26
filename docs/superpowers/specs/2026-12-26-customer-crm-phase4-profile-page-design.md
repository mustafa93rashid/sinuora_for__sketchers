# Customer CRM — Phase 4: Customer Profile Page

**Status:** Approved for planning (continuing sequentially, no additional sign-off gate)
**Date:** 2026-12-26
**Scope:** Phase 4 of 5. The `/customers/:id` page: personal info, purchase statistics, preferences, paginated order history (linking to the existing order detail page), and actions (edit profile/notes, WhatsApp, create new order). Consumes `GET /customers/:id`, `PATCH /customers/:id`, `GET /customers/:id/history` from Phase 2 as-is. No backend changes.

## Page structure (`pages/CustomerDetail.tsx`)

One `useQuery` against `GET /customers/:id?page=&limit=10` (the same endpoint Phase 2 already built to return `customer` + `preferences` + `orders` + `ordersPagination` in one response — no separate calls for each section). A second, small `page` state for the order-history pager only (doesn't refetch personal info/preferences, just the `orders` slice — same single-endpoint call, just re-invoked with a new `page` query param, matching how `Orders.tsx`'s own pagination works).

### Header
Name (or "بدون اسم"), username, loyalty `Badge`, phone (`tabular-nums`, `dir="ltr"`), a "تعديل" button (hidden for `follow-up`, same `user?.role !== "follow-up"` check as the list page) opening an edit `Modal`, a WhatsApp icon-button (same `whatsappLink` helper from Phase 3), and a "طلب جديد" button that navigates to `/orders/new` with router state carrying this customer's current profile fields (see "Create Order Integration" below) — visible to every role that can create orders (`user?.role !== "follow-up"`, matching the Backend's `canCreateOrder`).

### Personal Information panel
Full name, username, primary phone, secondary phone, governorate, المنطقة (city), nearest landmark, registration date (`customer.createdAt`), internal notes — notes rendered as plain text in its own bordered box (not a form field) with its own "تعديل الملاحظات" trigger, separate from the main profile-edit modal, since notes get updated far more often than the identity fields and shouldn't require opening the full edit form every time.

### Purchase Statistics panel
Total/completed/cancelled/returned orders, net purchased units, total purchase amount (omitted when `merchandiseAmount` is absent — follow-up redaction), average completed order value (`merchandiseAmount / completedOrders`, computed client-side from already-available fields, guarded against division by zero — avoids adding a backend field for one derived display number), first/last purchase date, return rate (`returnedOrders / completedOrders`, same zero-guard, formatted as a percentage).

### Customer Preferences panel
Three `RankedList`s (reused from `ui.tsx` as-is, already built for exactly this "label + proportional bar + count" shape) for most-purchased sizes/colors/models, fed directly from the `preferences` the API already returns.

### Order History panel
A table (reusing the `DataTable` + a `columns` definition analogous to `OrderTable` in `Orders.tsx`, not the exact same component since the required columns differ slightly — order number/date/status/amount/delivery fee are shared, but this view also wants product thumbnails and a direct link to `/orders/:id`): order number (linked), date, product thumbnail(s) + names/colors/sizes/quantities (reusing `variantImage`/`primaryImage` from `lib/utils.ts`), order amount, delivery fee shown as a **separate column**, not folded into the total (section 10's "display merchandise purchases and delivery fees separately"), status `Badge`, a compact return indicator when `returnedOrders`-relevant fields are non-zero. Paginated with the existing `Pager`.

## Edit flows

Two separate, small `Modal`+`FieldsForm` flows (not one big form) — matching the header's two separate edit triggers:

1. **Profile edit**: name, username, secondary phone, governorate, city, nearest landmark. On submit, `PATCH /customers/:id` with only the changed fields (FieldsForm's `FormData` already only includes what's in the form; this form simply doesn't include `notes`). Invalidates the `["customer", id]` query on success.
2. **Notes edit**: a single `textarea` field, same `PATCH /customers/:id` endpoint with just `{ notes }`.

Both hidden entirely for `follow-up` (not just disabled) — matching the list page's own pattern of not rendering a control that would just 403.

## Create Order Integration (profile → prefilled order form)

"طلب جديد" navigates to `/orders/new` via `navigate("/orders/new", { state: { prefillCustomer: {...} } })`, carrying `name`, `username` (→ `instagramUsername`), `normalizedPhone` (→ `phone`), `secondaryPhone`, `governorate`, `city`, `nearestLandmark`. `OrderForm.tsx` gets one new, small addition: a mount-time effect (only when `!id`, i.e. creating a fresh order, never when editing an existing one) that reads `location.state?.prefillCustomer` and applies it via the same `applyCustomerPrefill(customer)` helper that Phase 5's live phone-lookup prefill will also call — one shared function, two trigger points (navigation state on mount here; an explicit "استخدام البيانات المحفوظة" confirmation click in Phase 5), so the merge logic (fill customer fields, never touch `items`/`notes`/financial fields) is written and tested once. Phase 5's design/plan covers the actual implementation of `applyCustomerPrefill` and its Phase 5 trigger; this phase's `CustomerDetail.tsx` only needs to pass the right `state` shape.

## Out of scope for Phase 4

The Order Form's phone-lookup-triggered prefill and compact customer summary (Phase 5 — though `applyCustomerPrefill` is designed jointly with Phase 5 as noted above so the two phases don't duplicate the merge logic).
