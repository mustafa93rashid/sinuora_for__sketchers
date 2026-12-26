const mongoose = require("mongoose");
const Customer = require("../models/customer.model");
const CustomerHistory = require("../models/customerHistory.model");
const Order = require("../models/order.model");
const { normalizeIraqiPhone } = require("./customerPhone.helper");
const { classify } = require("../config/customerLoyalty.config");
const { buildSearchFilter } = require("./search.helper");
const alwaseetMapping = require("./alwaseetMapping.helper");

// ==================== Mutable Profile Fields ====================
// Fields a new order's customer data is allowed to update on an existing
// Customer document. "notes" is deliberately excluded - it is only ever
// written through the Phase 2+ profile-edit endpoint.

const MUTABLE_PROFILE_FIELDS = [
  "name",
  "username",
  "secondaryPhone",
  "governorate",
  "city",
  "nearestLandmark",
];

const normalizeProfileValue = (value) => {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
};

// ==================== Find Or Create Customer ====================

// Always-synced (not logged to CustomerHistory, not subject to the
// non-destructive merge rule below) - a stale region id from a previous
// city is actively wrong, not just "missing", so it's overwritten/cleared
// outright whenever a fresh resolution is actually provided. Every value
// here was already validated server-side against the live Al-Waseet
// region list at the moment it was resolved (resolveShippingSelection) -
// this never introduces a new, unverified id.
const shippingFieldsFrom = (resolvedShipping) => {
  if (!resolvedShipping) return null;

  if (!resolvedShipping.supported) {
    return {
      alwaseetCityId: null,
      alwaseetCityName: null,
      alwaseetRegionId: null,
      alwaseetRegionName: null,
    };
  }

  return {
    alwaseetCityId: resolvedShipping.cityId,
    alwaseetCityName: resolvedShipping.cityName,
    alwaseetRegionId: resolvedShipping.regionId,
    alwaseetRegionName: resolvedShipping.regionName,
  };
};

const findOrCreateCustomer = async ({
  phone,
  name,
  username,
  secondaryPhone,
  governorate,
  city,
  nearestLandmark,
  resolvedShipping,
  session,
  changedBy = null,
}) => {
  const { normalized, valid } = normalizeIraqiPhone(phone);

  // No valid phone - no customer link. Never throws: callers (order
  // creation/editing) must be able to proceed with an Instagram-only
  // customer exactly as before this feature existed.
  if (!valid) return null;

  const incoming = {
    name: normalizeProfileValue(name),
    username: normalizeProfileValue(username),
    secondaryPhone: normalizeProfileValue(secondaryPhone),
    governorate: normalizeProfileValue(governorate),
    city: normalizeProfileValue(city),
    nearestLandmark: normalizeProfileValue(nearestLandmark),
  };

  const shippingFields = shippingFieldsFrom(resolvedShipping);

  // ==================== Atomic Upsert ====================
  // Race-safety comes from the unique index on normalizedPhone plus
  // MongoDB's transaction-level write-conflict retry, already relied on
  // everywhere else in this codebase via runTransaction's
  // session.withTransaction - no manual duplicate-key catch needed.

  let customer = await Customer.findOneAndUpdate(
    { normalizedPhone: normalized },
    {
      $setOnInsert: {
        normalizedPhone: normalized,
        createdBy: changedBy,
        ...incoming,
        ...(shippingFields ?? {}),
      },
    },
    { upsert: true, new: true, session }
  );

  // ==================== Non-Destructive Profile Update ====================
  // Only overwrite a field when the new value is non-empty AND different
  // from what's stored - a blank/missing field on the incoming order must
  // never blank out existing data (explicit user requirement).

  const changes = [];
  const update = {};

  for (const field of MUTABLE_PROFILE_FIELDS) {
    const newValue = incoming[field];
    const oldValue = customer[field] ?? null;

    if (newValue !== null && newValue !== oldValue) {
      update[field] = newValue;
      changes.push({ field, from: oldValue, to: newValue });
    }
  }

  // Shipping ids are synced unconditionally (when resolvedShipping was
  // actually provided) regardless of whether any profile field above
  // changed, and regardless of whether this customer was just newly
  // created above (an upsert's $setOnInsert is silently ignored for an
  // already-existing document, so an existing customer getting their
  // first-ever resolved shipping still needs this $set to land).
  if (shippingFields) {
    Object.assign(update, shippingFields);
  }

  if (Object.keys(update).length > 0) {
    customer = await Customer.findByIdAndUpdate(
      customer._id,
      { $set: update },
      { new: true, session }
    );

    if (changes.length > 0) {
      await CustomerHistory.create(
        [
          {
            customer: customer._id,
            changedBy,
            changes,
            note: "تحديث تلقائي من بيانات طلب جديد",
          },
        ],
        { session }
      );
    }
  }

  return customer;
};

// ==================== Recompute Customer Stats ====================
// Recomputes-from-source rather than incrementing deltas: a scoped,
// indexed aggregation over just this customer's orders, overwritten onto
// the Customer doc inside the same transaction as the order mutation that
// triggered it. Self-healing by construction (Phase 1 spec section 6).

const COMPLETED_STATUSES = ["Delivered", "Partially Returned"];
const RETURNED_STATUSES = ["Returned", "Partially Returned"];

// item.deliveredQuantity is already net of every return against that item
// (order.helper.js's deliverOrder sets it to dispatchedQuantity minus
// whatever was already returned pre-delivery; returnOrderItems decrements
// it further for any post-delivery return) - so is order.deliveredAmount,
// which is derived from it (calculateFollowUpAmounts). Subtracting
// returnedQuantity/returnedAmount again here would double-count the
// return. netUnits/merchandiseAmount below intentionally read
// deliveredQuantity/deliveredAmount alone.

const recomputeCustomerStats = async ({ customerId, session }) => {
  const [result] = await Order.aggregate(
    [
      { $match: { customerRef: new mongoose.Types.ObjectId(customerId) } },
      {
        $facet: {
          totals: [
            {
              $group: {
                _id: null,
                totalOrders: { $sum: 1 },
                completedOrders: {
                  $sum: { $cond: [{ $in: ["$status", COMPLETED_STATUSES] }, 1, 0] },
                },
                cancelledOrders: {
                  $sum: { $cond: [{ $eq: ["$status", "Cancelled"] }, 1, 0] },
                },
                returnedOrders: {
                  $sum: { $cond: [{ $in: ["$status", RETURNED_STATUSES] }, 1, 0] },
                },
                merchandiseAmount: { $sum: "$deliveredAmount" },
                discountTotal: {
                  $sum: { $cond: [{ $in: ["$status", COMPLETED_STATUSES] }, "$discount", 0] },
                },
                deliveryFeeTotal: {
                  $sum: { $cond: [{ $ifNull: ["$dispatchedAt", false] }, "$deliveryFee", 0] },
                },
                firstPurchaseAt: {
                  $min: { $cond: [{ $in: ["$status", COMPLETED_STATUSES] }, "$completedAt", null] },
                },
                lastPurchaseAt: {
                  $max: { $cond: [{ $in: ["$status", COMPLETED_STATUSES] }, "$completedAt", null] },
                },
              },
            },
          ],
          netUnits: [
            { $unwind: "$items" },
            {
              $group: {
                _id: null,
                value: { $sum: "$items.deliveredQuantity" },
              },
            },
          ],
        },
      },
    ],
    { session }
  );

  const totals = result.totals[0] ?? {
    totalOrders: 0,
    completedOrders: 0,
    cancelledOrders: 0,
    returnedOrders: 0,
    merchandiseAmount: 0,
    discountTotal: 0,
    deliveryFeeTotal: 0,
    firstPurchaseAt: null,
    lastPurchaseAt: null,
  };

  const netUnits = result.netUnits[0]?.value ?? 0;
  const { tier, label } = classify(netUnits);

  await Customer.findByIdAndUpdate(
    customerId,
    {
      $set: {
        totalOrders: totals.totalOrders,
        completedOrders: totals.completedOrders,
        cancelledOrders: totals.cancelledOrders,
        returnedOrders: totals.returnedOrders,
        netUnits,
        merchandiseAmount: totals.merchandiseAmount,
        discountTotal: totals.discountTotal,
        deliveryFeeTotal: totals.deliveryFeeTotal,
        firstPurchaseAt: totals.firstPurchaseAt,
        lastPurchaseAt: totals.lastPurchaseAt,
        loyaltyTier: tier,
        loyaltyLabel: label,
        statsUpdatedAt: new Date(),
      },
    },
    { session }
  );
};

// ==================== List Matching ====================

const SEGMENT_BUCKETS = { 1: 1, 2: 2, 3: 3, 4: 4, 5: 5 };

const buildCustomerMatch = ({
  search,
  governorate,
  city,
  loyaltyTier,
  segment,
  registeredFrom,
  registeredTo,
  lastPurchaseFrom,
  lastPurchaseTo,
  inactiveDays,
} = {}) => {
  const searchFilter = buildSearchFilter(search, ["name", "username", "normalizedPhone", "secondaryPhone"]);

  // The substring regex above only matches a phone typed in the SAME
  // format it's stored in (international). If the typed search term
  // itself normalizes to a complete phone number - regardless of which
  // of the 4 accepted formats it was typed in - also match it exactly,
  // so "search by phone" keeps working no matter which format an
  // employee is used to typing (section 3: "lookup... search... work
  // regardless of the original input format").
  const { normalized: searchAsPhone, valid: searchIsPhone } = normalizeIraqiPhone(search || "");

  if (searchIsPhone) {
    searchFilter.$or = [
      ...(searchFilter.$or ?? []),
      { normalizedPhone: searchAsPhone },
      { secondaryPhone: searchAsPhone },
    ];
  }

  const match = { ...searchFilter };

  if (governorate) match.governorate = governorate;
  if (city) match.city = city;
  if (loyaltyTier) match.loyaltyTier = loyaltyTier;

  if (segment && segment !== "all") {
    match.netUnits = segment === "6+" ? { $gte: 6 } : SEGMENT_BUCKETS[segment];
  }

  if (registeredFrom || registeredTo) {
    match.createdAt = {};
    if (registeredFrom) match.createdAt.$gte = new Date(registeredFrom);
    if (registeredTo) match.createdAt.$lte = new Date(registeredTo);
  }

  if (lastPurchaseFrom || lastPurchaseTo) {
    match.lastPurchaseAt = {};
    if (lastPurchaseFrom) match.lastPurchaseAt.$gte = new Date(lastPurchaseFrom);
    if (lastPurchaseTo) match.lastPurchaseAt.$lte = new Date(lastPurchaseTo);
  }

  if (inactiveDays) {
    const cutoff = new Date(Date.now() - Number(inactiveDays) * 24 * 60 * 60 * 1000);

    // A customer who never purchased (lastPurchaseAt null) is trivially
    // "inactive" too, not just one whose last purchase has aged past the
    // cutoff.
    match.$or = [...(match.$or ?? []), { lastPurchaseAt: { $lte: cutoff } }, { lastPurchaseAt: null }];
  }

  return match;
};

// ==================== List Sorting ====================

const SORT_FIELDS = { netUnits: "netUnits", merchandiseAmount: "merchandiseAmount", totalOrders: "totalOrders", lastPurchaseAt: "lastPurchaseAt" };

// Sorting by a financial field would leak its relative ordering (who has
// more/less) even though the field itself is stripped from the response
// body by redactCustomerFinancials - a side-channel. A caller without
// canViewFinancials requesting one of FINANCIAL_CUSTOMER_FIELDS silently
// falls back to createdAt instead of being granted the ordering.
const buildCustomerSort = ({ sortBy, sortOrder } = {}, canViewFinancials = true) => {
  const requestsFinancialSort = FINANCIAL_CUSTOMER_FIELDS.includes(SORT_FIELDS[sortBy]);
  const field = (!canViewFinancials && requestsFinancialSort) ? "createdAt" : (SORT_FIELDS[sortBy] ?? "createdAt");
  const direction = sortOrder === "asc" ? 1 : -1;
  return { [field]: direction, _id: direction };
};

// ==================== Financial Redaction ====================
// Mirrors dashboard.helper.js's redactOverviewFinancials: strip money
// fields for a role without canViewFinancials, keep everything else.
// Cost/profit was never stored on Customer in the first place, so "never
// expose cost/profit" is satisfied by construction, not by a rule here.

const FINANCIAL_CUSTOMER_FIELDS = ["merchandiseAmount", "discountTotal", "deliveryFeeTotal"];

const redactCustomerFinancials = (canViewFinancials, customer) => {
  if (canViewFinancials) return customer;

  const redacted = { ...customer };

  for (const field of FINANCIAL_CUSTOMER_FIELDS) delete redacted[field];

  return redacted;
};

// ==================== Overview Stats + Segmentation Tab Counts ====================
// Aggregates over Customer, not Order - the cached stats fields exist
// exactly so this never needs to touch Order at all.

const getCustomerStats = async ({ canViewFinancials }) => {
  const [result] = await Customer.aggregate([
    {
      $facet: {
        totals: [
          {
            $group: {
              _id: null,
              totalCustomers: { $sum: 1 },
              newCustomers: { $sum: { $cond: [{ $eq: ["$loyaltyTier", "new"] }, 1, 0] } },
              returningCustomers: { $sum: { $cond: [{ $in: ["$loyaltyTier", ["repeat", "preferred"]] }, 1, 0] } },
              vipCustomers: { $sum: { $cond: [{ $in: ["$loyaltyTier", ["vip", "vip_plus"]] }, 1, 0] } },
              totalCustomerPurchases: { $sum: "$merchandiseAmount" },
              totalCompletedOrders: { $sum: "$completedOrders" },
            },
          },
        ],
        segments: [
          {
            $bucket: {
              groupBy: "$netUnits",
              boundaries: [0, 1, 2, 3, 4, 5, 6, Infinity],
              default: "other",
              output: { count: { $sum: 1 } },
            },
          },
        ],
      },
    },
  ]);

  const totals = result.totals[0] ?? {
    totalCustomers: 0,
    newCustomers: 0,
    returningCustomers: 0,
    vipCustomers: 0,
    totalCustomerPurchases: 0,
    totalCompletedOrders: 0,
  };

  const segmentCounts = Object.fromEntries(result.segments.map((bucket) => [bucket._id, bucket.count]));
  const countFor = (boundary) => segmentCounts[boundary] ?? 0;

  const overview = {
    totalCustomers: totals.totalCustomers,
    newCustomers: totals.newCustomers,
    returningCustomers: totals.returningCustomers,
    vipCustomers: totals.vipCustomers,
    totalCustomerPurchases: totals.totalCustomerPurchases,
    averageOrderValue: totals.totalCompletedOrders > 0 ? Math.round(totals.totalCustomerPurchases / totals.totalCompletedOrders) : 0,
  };

  const segments = {
    all: totals.totalCustomers,
    1: countFor(1),
    2: countFor(2),
    3: countFor(3),
    4: countFor(4),
    5: countFor(5),
    "6+": countFor(6),
  };

  const { totalCustomerPurchases, averageOrderValue, ...operationalOverview } = overview;

  return {
    overview: canViewFinancials ? overview : operationalOverview,
    segments,
  };
};

// ==================== Purchase Preferences ====================
// Most-purchased sizes/colors/models, ranked by summed deliveredQuantity
// (already net of returns - see recomputeCustomerStats's comment above).
// Scoped to one customer's orders, never a collection-wide aggregation.

const getCustomerPreferences = async (customerId) => {
  const [result] = await Order.aggregate([
    { $match: { customerRef: new mongoose.Types.ObjectId(customerId) } },
    { $unwind: "$items" },
    { $match: { "items.deliveredQuantity": { $gt: 0 } } },
    {
      $facet: {
        sizes: [
          { $group: { _id: "$items.productSnapshot.size", count: { $sum: "$items.deliveredQuantity" } } },
          { $sort: { count: -1 } },
          { $limit: 3 },
        ],
        colors: [
          { $group: { _id: "$items.productSnapshot.color", count: { $sum: "$items.deliveredQuantity" } } },
          { $sort: { count: -1 } },
          { $limit: 3 },
        ],
        models: [
          { $group: { _id: "$items.productSnapshot.name", count: { $sum: "$items.deliveredQuantity" } } },
          { $sort: { count: -1 } },
          { $limit: 3 },
        ],
      },
    },
  ]);

  const top = (rows) => rows.map((row) => ({ value: row._id, count: row.count }));

  return {
    sizes: top(result?.sizes ?? []),
    colors: top(result?.colors ?? []),
    models: top(result?.models ?? []),
  };
};

// ==================== Manual Profile Edit (Audit-Logged) ====================
// Distinct from findOrCreateCustomer's order-triggered, non-destructive
// update: this is an explicit admin edit, so a blank value IS a legitimate
// change (e.g. clearing secondaryPhone), and it covers "notes", the one
// field order placement never touches. Writes exactly one CustomerHistory
// entry when something actually changed, none when nothing did. Not
// wrapped in a transaction - there is no concurrent order mutation to stay
// atomic with here, unlike Phase 1's order-triggered writes.

const EDITABLE_PROFILE_FIELDS = [...MUTABLE_PROFILE_FIELDS, "notes"];

// A blank secondaryPhone clears the field (handled by normalizeProfileValue
// returning null), but a non-blank one must be a real Iraqi mobile - this
// is the one centralized helper, not a bespoke trim, so an admin edit can
// never store something that isn't actually a valid phone number.
const normalizeSecondaryPhoneField = (value) => {
  const trimmed = normalizeProfileValue(value);

  if (trimmed === null) return null;

  const { normalized, valid } = normalizeIraqiPhone(trimmed);

  if (!valid) {
    throw Object.assign(new Error("رقم الهاتف الثانوي غير صالح، يجب أن يكون رقمًا عراقيًا صالحًا بصيغة +9647XXXXXXXXX"), { statusCode: 400 });
  }

  return normalized;
};

const updateCustomerProfile = async ({ customerId, updates, changedBy }) => {
  const customer = await Customer.findById(customerId);

  if (!customer) return null;

  const changes = [];
  const set = {};

  for (const field of EDITABLE_PROFILE_FIELDS) {
    if (!(field in updates)) continue;

    const newValue =
      field === "notes" ? (updates.notes ?? "")
      : field === "secondaryPhone" ? normalizeSecondaryPhoneField(updates.secondaryPhone)
      : normalizeProfileValue(updates[field]);
    const oldValue = customer[field] ?? (field === "notes" ? "" : null);

    if (newValue !== oldValue) {
      set[field] = newValue;
      changes.push({ field, from: oldValue, to: newValue });
    }
  }

  // A manually-edited governorate invalidates any stored Al-Waseet region
  // id the same way an order-triggered governorate change does (see
  // findOrCreateCustomer) - this edit path has no live region-selection UI
  // to immediately supply a replacement, so the stale region is cleared
  // rather than guessed. cityId/cityName are recomputed from the static
  // governorate->city table (buildShippingMapping is pure, no network
  // call) so they don't go stale either.
  if ("governorate" in set) {
    const mapping = alwaseetMapping.buildShippingMapping({ governorate: set.governorate });
    set.alwaseetCityId = mapping.supported ? mapping.cityId : null;
    set.alwaseetCityName = mapping.supported ? mapping.cityName : null;
    set.alwaseetRegionId = null;
    set.alwaseetRegionName = null;
  }

  if (changes.length === 0) return customer;

  const updated = await Customer.findByIdAndUpdate(customerId, { $set: set }, { new: true });

  await CustomerHistory.create([
    {
      customer: customerId,
      changedBy,
      changes,
      note: "تعديل يدوي لبيانات العميل",
    },
  ]);

  return updated;
};

module.exports = {
  findOrCreateCustomer,
  recomputeCustomerStats,
  MUTABLE_PROFILE_FIELDS,
  EDITABLE_PROFILE_FIELDS,
  buildCustomerMatch,
  buildCustomerSort,
  redactCustomerFinancials,
  getCustomerStats,
  getCustomerPreferences,
  updateCustomerProfile,
};
