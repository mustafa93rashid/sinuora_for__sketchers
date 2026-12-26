// ==================== Customer Prefill ====================
// Shared by both OrderForm.tsx trigger points (the silent mount-time
// handoff from a customer's profile page, and the explicit "use saved
// info" button after a phone-triggered lookup) - one definition, so the
// merge logic (customer.* fields only, items/notes/financials untouched)
// can't drift between the two call sites.

export interface PrefillableCustomer {
  name: string | null;
  username: string | null;
  normalizedPhone: string;
  secondaryPhone: string | null;
  governorate: string | null;
  city: string | null;
  nearestLandmark: string | null;
  // Official Al-Waseet city/region ids, when the customer has them stored
  // (see customer.model.js) - used only to OFFER a region auto-selection,
  // never to set a governorate/city text field directly.
  alwaseetCityId?: string | null;
  alwaseetRegionId?: string | null;
}

// A region id is only ever worth attempting to auto-select alongside its
// matching city id - returns null when either is missing, so callers never
// try to select "some region" without knowing which city list to check it
// against. This does NOT validate the id by itself - OrderForm.tsx still
// has to confirm it's actually present in the live, current Al-Waseet
// region list for that city before calling setRegionId (see the
// "Customer CRM: Phone-Triggered Lookup"/"Profile Handoff Prefill"
// effects) - this only decides whether there's anything worth checking.
export interface DesiredRegionSelection {
  cityId: string;
  regionId: string;
}

export function getDesiredRegionSelection(
  customer: Pick<PrefillableCustomer, "alwaseetCityId" | "alwaseetRegionId">,
): DesiredRegionSelection | null {
  if (!customer.alwaseetCityId || !customer.alwaseetRegionId) return null;
  return { cityId: customer.alwaseetCityId, regionId: customer.alwaseetRegionId };
}

// Narrowed to exactly the field paths this function writes, rather than a
// bare `string` - react-hook-form's own `setValue` only accepts specific
// path literals, and this subset is assignable to that wider union (so
// `form.setValue` itself can be passed in directly), while still catching
// a typo in one of these seven field names at compile time.
export type CustomerFieldSetter = (
  field:
    | "customer.name"
    | "customer.instagramUsername"
    | "customer.phone"
    | "customer.secondaryPhone"
    | "customer.governorate"
    | "customer.city"
    | "customer.nearestLandmark",
  value: string,
) => void;

export function applyCustomerPrefill(
  setValue: CustomerFieldSetter,
  customer: PrefillableCustomer,
) {
  setValue("customer.name", customer.name ?? "");
  setValue("customer.instagramUsername", customer.username ?? "");
  setValue("customer.phone", customer.normalizedPhone);
  setValue("customer.secondaryPhone", customer.secondaryPhone || "+9647");
  setValue("customer.governorate", customer.governorate ?? "");
  setValue("customer.city", customer.city ?? "");
  setValue("customer.nearestLandmark", customer.nearestLandmark ?? "");
}
