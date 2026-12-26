const { test } = require("node:test");
const assert = require("node:assert/strict");
const mapping = require("../src/helpers/alwaseetMapping.helper");
const { IRAQI_GOVERNORATES } = require("../src/config/governorates");
const { GOVERNORATE_TO_ALWASEET_CITY } = require("../src/config/alwaseetCityMap");

// ==================== normalizeMobileForAlwaseet ====================

test("normalizeMobileForAlwaseet converts a valid Iraqi local mobile to +964 international format", () => {
  assert.equal(mapping.normalizeMobileForAlwaseet("07704723599"), "+9647704723599");
});

test("normalizeMobileForAlwaseet trims surrounding whitespace before validating", () => {
  assert.equal(mapping.normalizeMobileForAlwaseet("  07704723599  "), "+9647704723599");
});

test("normalizeMobileForAlwaseet accepts an already-canonical +964 number unchanged (no duplicated prefix)", () => {
  assert.equal(mapping.normalizeMobileForAlwaseet("+9647704723599"), "+9647704723599");
});

test("normalizeMobileForAlwaseet also accepts 964/00964-prefixed forms, same as the centralized helper", () => {
  assert.equal(mapping.normalizeMobileForAlwaseet("9647704723599"), "+9647704723599");
  assert.equal(mapping.normalizeMobileForAlwaseet("009647704723599"), "+9647704723599");
});

test("normalizeMobileForAlwaseet returns null for anything that doesn't normalize to a complete Iraqi mobile", () => {
  for (const value of ["077047235990", "0770472359", "", null, undefined]) {
    assert.equal(mapping.normalizeMobileForAlwaseet(value), null);
  }
});

// ==================== buildShippingMapping ====================

test("buildShippingMapping marks every verified governorate as supported with its real city id", () => {
  for (const [governorate, city] of Object.entries(GOVERNORATE_TO_ALWASEET_CITY)) {
    const result = mapping.buildShippingMapping({ governorate, phone: "07704723599" });
    assert.equal(result.supported, true);
    assert.equal(result.cityId, city.cityId);
    assert.equal(result.cityName, city.cityName);
  }
});

test("buildShippingMapping marks حلبجة as explicitly unsupported, not a guessed fallback", () => {
  const result = mapping.buildShippingMapping({ governorate: "حلبجة", phone: "07704723599" });
  assert.equal(result.supported, false);
  assert.equal(result.cityId, null);
  assert.equal(result.cityName, null);
});

test("buildShippingMapping covers every Sinuora governorate (supported or explicitly not)", () => {
  for (const governorate of IRAQI_GOVERNORATES) {
    const result = mapping.buildShippingMapping({ governorate, phone: "07704723599" });
    assert.equal(typeof result.supported, "boolean");
  }
});

test("buildShippingMapping normalizes both mobiles and returns null for a missing secondary phone", () => {
  const result = mapping.buildShippingMapping({
    governorate: "بغداد",
    phone: "07704723599",
    secondaryPhone: "",
  });
  assert.equal(result.normalizedMobile, "+9647704723599");
  assert.equal(result.normalizedMobile2, null);
});
