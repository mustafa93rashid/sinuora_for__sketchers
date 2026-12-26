// ==================== Al-Waseet Field Mapping ====================
// Pure, side-effect-free mapping functions between Sinuora order fields and
// verified Al-Waseet request/response shapes (docs/alwaseet-integration-
// phase1.md). No network calls here - this module only transforms data
// that's already in memory.

const { mapGovernorateToCity } = require("../config/alwaseetCityMap");
const { normalizeIraqiPhone } = require("./customerPhone.helper");

// Verified (Phase 2 live check): package sizes are a fixed 4-value lookup
// (1=عادي, 2=متوسط, 3=كبير, 4=كبير جدا). Sinuora has no per-product
// weight/dimension data, so a single configurable default is used until a
// real business decision says otherwise - never invented per-order.
const DEFAULT_PACKAGE_SIZE_ID =
  process.env.ALWASEET_DEFAULT_PACKAGE_SIZE_ID || "1";

// Confirmed (Phase 2 live check): `type_name` is free text with no lookup
// endpoint - merchants just type a category string. Sinuora has no
// per-order product-category concept to map from, so a single fixed
// default is used until a real business decision says otherwise.
const DEFAULT_TYPE_NAME = process.env.ALWASEET_DEFAULT_TYPE_NAME || "أحذية";

// Confirmed by the real Al-Waseet collection: client_mobile/client_mobile2
// must be "+964XXXXXXXXX" (10 digits after the country code) - which is
// now Sinuora's own canonical stored format too (customerPhone.helper.js),
// so this is close to a passthrough going forward. Still delegates to the
// one centralized normalizer rather than re-checking its own regex, so it
// stays correct even against an un-migrated legacy local-format record it
// might still encounter, and never duplicates a prefix (a value that's
// already "+9647..." normalizes to itself unchanged). Returns null for
// anything that doesn't normalize - never guesses a fixup.
const normalizeMobileForAlwaseet = (phone) => normalizeIraqiPhone(phone).normalized;

// Computed fresh from the order's current customer data every time it's
// read - never persisted - so it can't go stale if the customer's
// governorate/phone changes, and it automatically reflects any future
// update to GOVERNORATE_TO_ALWASEET_CITY (e.g. if Al-Waseet ever adds a
// Halabja city) without a migration.
const buildShippingMapping = (customer = {}) => {
  const city = mapGovernorateToCity(customer.governorate);

  return {
    supported: Boolean(city),
    governorate: customer.governorate || null,
    cityId: city?.cityId ?? null,
    cityName: city?.cityName ?? null,
    normalizedMobile: normalizeMobileForAlwaseet(customer.phone),
    normalizedMobile2: normalizeMobileForAlwaseet(customer.secondaryPhone) || null,
  };
};

// ==================== COD Amount ====================
// Confirmed by the official Al-Waseet order-creation documentation: `price`
// is "the total price of the order, including delivery" - i.e.
// itemsSubtotal - discount + deliveryFee. That is exactly how
// `order.totalAmount` is already defined and validated
// (order.model.js: totalAmount = subtotal + deliveryFee - discount), so it
// is reused as-is here. Do not deduct deliveryFee before submitting (it must
// stay included) and do not add it a second time on top of totalAmount -
// `company_price`/`delivery_price` in Al-Waseet's own response are its
// carrier-side delivery fee accounting, separate from this field, and are
// never subtracted from what Sinuora sends.
const computeCodAmount = (order) => order.totalAmount;

// Pure transform from a Sinuora order (with its shipping.cityId/regionId/
// packageSizeId already set - see orderHelper.setShippingLocation) to the
// exact Al-Waseet create-order request fields verified in Phase 2's
// Postman collection export.
const buildAlwaseetOrderPayload = (order) => {
  const mapping = buildShippingMapping(order.customer);

  return {
    client_name: order.customer?.name?.trim() || "",
    client_mobile: mapping.normalizedMobile,
    ...(mapping.normalizedMobile2 ? { client_mobile2: mapping.normalizedMobile2 } : {}),
    city_id: order.shipping.cityId,
    region_id: order.shipping.regionId,
    location: order.customer?.nearestLandmark?.trim() || "",
    type_name: DEFAULT_TYPE_NAME,
    items_number: String(order.items.reduce((sum, item) => sum + item.quantity, 0)),
    price: String(computeCodAmount(order)),
    package_size: order.shipping.packageSizeId,
    ...(order.notes?.trim() ? { merchant_notes: order.notes.trim() } : {}),
    // Confirmed: "0" for a standard order, "1" only for an explicitly
    // identified replacement order - never for an ordinary return (returns
    // are modeled entirely by OrderReturn, a separate Sinuora-only concept
    // that never reaches Al-Waseet). Sinuora has no replacement-order
    // workflow yet (see docs/alwaseet-integration-phase1.md §2), so there is
    // currently nothing to "explicitly identify" - this stays fixed at "0"
    // until such a workflow exists; do not infer it from return data.
    replacement: "0",
  };
};

module.exports = {
  DEFAULT_PACKAGE_SIZE_ID,
  DEFAULT_TYPE_NAME,
  normalizeMobileForAlwaseet,
  buildShippingMapping,
  computeCodAmount,
  buildAlwaseetOrderPayload,
};
