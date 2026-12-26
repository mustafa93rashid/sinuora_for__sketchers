# Customer CRM — Phase 5: Order Form Integration

**Status:** Approved for planning (continuing sequentially, no additional sign-off gate)
**Date:** 2026-12-26
**Scope:** Phase 5 of 5, the last phase. Wires the existing Create Order form (`OrderForm.tsx`) to the Phase 2 `/customers/search` endpoint: phone-triggered lookup, a compact customer summary, an explicit "use saved info" action, and the Phase 4 profile→prefilled-form handoff. No backend changes (the search endpoint already exists from Phase 2).

## Two trigger points, one shared prefill function

```ts
// lib/customerPrefill.ts
export interface PrefillableCustomer {
  name: string | null;
  username: string | null;
  normalizedPhone: string;
  secondaryPhone: string | null;
  governorate: string | null;
  city: string | null;
  nearestLandmark: string | null;
}
export function applyCustomerPrefill(
  setValue: (field: string, value: string) => void,
  customer: PrefillableCustomer,
) {
  setValue("customer.name", customer.name ?? "");
  setValue("customer.instagramUsername", customer.username ?? "");
  setValue("customer.phone", customer.normalizedPhone);
  setValue("customer.secondaryPhone", customer.secondaryPhone || "07");
  setValue("customer.governorate", customer.governorate ?? "");
  setValue("customer.city", customer.city ?? "");
  setValue("customer.nearestLandmark", customer.nearestLandmark ?? "");
}
```

Pulled out of `OrderForm.tsx` into its own tiny module (not a method on the page component) specifically so it has one definition shared by both trigger points below — never duplicated, never allowed to drift. Only ever touches the `customer.*` fields: `items`, `notes`, `deliveryFee`, `discount`, `preferredDeliveryTime` are never touched, satisfying "allow updating customer information without altering" anything else already on the form (and, per Phase 1/2, never altering historical order *snapshots* either — this only ever runs against a brand-new, unsaved order).

**Trigger 1 — immediate, silent (Phase 4 → Phase 5 handoff).** `OrderForm.tsx` gets one new effect, active only when creating (`!id`, never when editing an existing order):

```ts
const location = useLocation();
useEffect(() => {
  const prefill = (location.state as { prefillCustomer?: PrefillableCustomer })?.prefillCustomer;
  if (!id && prefill) applyCustomerPrefill(form.setValue, prefill);
  // eslint-disable-next-line react-hooks/exhaustive-deps
}, []);
```

Runs once on mount. Silent/automatic is correct here — navigating from a customer's own profile page via "طلب جديد" is already an explicit, unambiguous statement of intent ("start an order for *this* customer"), unlike trigger 2 below.

**Trigger 2 — debounced lookup + explicit confirmation (typing a phone number).** A customer typed mid-order might coincidentally share leading digits with someone else, or the employee may have already typed other fields they don't want silently overwritten — so this path only *offers*, never auto-applies, matching the original request's own wording ("offer to populate," not "populate").

- Watch `values.customer?.phone` (already watched via `form.watch()`). Debounce 400ms (same debounce duration already used on the Orders/Customers list search boxes, for consistency).
- Only query once the number is a complete, valid local number (`/^07\d{9}$/` — reuses the same shape `orderSchema`'s zod validator already enforces, so this never fires on a half-typed number).
- `useQuery({ queryKey: ["customers", "search", phone], queryFn: () => api<{ customer: CustomerProfile | null }>(\`/customers/search${query({ phone })}\`), enabled: validPhone && !id })` — disabled while editing an existing order (an existing order's customer is already fixed data, not a lookup target).
- When a customer is found, render a small, dismissible card directly under the phone field: name/username, loyalty `Badge`, net units purchased, total orders, last purchase date, total purchases (omitted when the API didn't return `merchandiseAmount` — follow-up redaction, same rule as everywhere else), and a single "استخدام البيانات المحفوظة" button that calls `applyCustomerPrefill(form.setValue, customer)`. No customer found → the card simply doesn't render; the form behaves exactly as it does today (satisfies "if no customer exists, continue with the normal order creation process").
- The card is purely additive UI below the existing phone field — it never disables, hides, or reorders any existing form control, satisfying "do not interrupt or complicate the existing order workflow."

## Files

| File | Responsibility |
|---|---|
| `Frontend/src/lib/customerPrefill.ts` | `applyCustomerPrefill` + `PrefillableCustomer` type — new, small, pure (no React). |
| `Frontend/src/pages/OrderForm.tsx` | **Modify**: mount-time effect (trigger 1), phone-watch + `useQuery` + summary card + button (trigger 2). |
| `Frontend/src/pages/CustomerDetail.tsx` | Already passes `location.state.prefillCustomer` (built in Phase 4) — no change needed here, just the consuming side in `OrderForm.tsx`. |

## Out of scope for Phase 5

Nothing further planned after this — Phase 5 completes the original 5-phase CRM request. A final cross-phase test run, visual pass, and implementation report follow immediately after.
