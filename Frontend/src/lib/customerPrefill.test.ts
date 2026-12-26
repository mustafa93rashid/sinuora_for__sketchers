import { describe, expect, it, vi } from "vitest";
import { applyCustomerPrefill, getDesiredRegionSelection, type PrefillableCustomer } from "./customerPrefill";

const customer = (overrides: Partial<PrefillableCustomer> = {}): PrefillableCustomer => ({
  name: "Ali",
  username: "ali_k",
  normalizedPhone: "+9647755566677",
  secondaryPhone: "+9647701112233",
  governorate: "كربلاء",
  city: "المركز",
  nearestLandmark: "قرب السوق المركزي",
  ...overrides,
});

describe("applyCustomerPrefill", () => {
  it("sets every customer.* field from the given customer", () => {
    const setValue = vi.fn();
    applyCustomerPrefill(setValue, customer());
    expect(setValue).toHaveBeenCalledWith("customer.name", "Ali");
    expect(setValue).toHaveBeenCalledWith("customer.instagramUsername", "ali_k");
    expect(setValue).toHaveBeenCalledWith("customer.phone", "+9647755566677");
    expect(setValue).toHaveBeenCalledWith("customer.secondaryPhone", "+9647701112233");
    expect(setValue).toHaveBeenCalledWith("customer.governorate", "كربلاء");
    expect(setValue).toHaveBeenCalledWith("customer.city", "المركز");
    expect(setValue).toHaveBeenCalledWith("customer.nearestLandmark", "قرب السوق المركزي");
  });

  it("falls back to empty strings for null profile fields, and '+9647' for a missing secondary phone", () => {
    const setValue = vi.fn();
    applyCustomerPrefill(
      setValue,
      customer({ name: null, username: null, secondaryPhone: null, governorate: null, city: null, nearestLandmark: null }),
    );
    expect(setValue).toHaveBeenCalledWith("customer.name", "");
    expect(setValue).toHaveBeenCalledWith("customer.instagramUsername", "");
    expect(setValue).toHaveBeenCalledWith("customer.secondaryPhone", "+9647");
    expect(setValue).toHaveBeenCalledWith("customer.governorate", "");
    expect(setValue).toHaveBeenCalledWith("customer.city", "");
    expect(setValue).toHaveBeenCalledWith("customer.nearestLandmark", "");
  });

  it("never touches items, notes, or any non-customer field", () => {
    const setValue = vi.fn();
    applyCustomerPrefill(setValue, customer());
    const touchedFields = setValue.mock.calls.map((call) => call[0]);
    expect(touchedFields.every((field) => field.startsWith("customer."))).toBe(true);
  });
});

describe("getDesiredRegionSelection", () => {
  it("returns the city/region id pair when both are present", () => {
    expect(getDesiredRegionSelection({ alwaseetCityId: "2", alwaseetRegionId: "3146" })).toEqual({
      cityId: "2",
      regionId: "3146",
    });
  });

  it("returns null when either id is missing or null", () => {
    expect(getDesiredRegionSelection({ alwaseetCityId: null, alwaseetRegionId: "3146" })).toBeNull();
    expect(getDesiredRegionSelection({ alwaseetCityId: "2", alwaseetRegionId: null })).toBeNull();
    expect(getDesiredRegionSelection({ alwaseetCityId: null, alwaseetRegionId: null })).toBeNull();
  });

  it("returns null when both ids are undefined (customer shape predates this field)", () => {
    expect(getDesiredRegionSelection({})).toBeNull();
  });
});
