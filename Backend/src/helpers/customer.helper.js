const mongoose = require("mongoose");
const Customer = require("../models/customer.model");
const CustomerHistory = require("../models/customerHistory.model");
const Order = require("../models/order.model");
const { normalizeIraqiPhone } = require("./customerPhone.helper");
const { classify } = require("../config/customerLoyalty.config");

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

const findOrCreateCustomer = async ({
  phone,
  name,
  username,
  secondaryPhone,
  governorate,
  city,
  nearestLandmark,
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

  if (changes.length > 0) {
    customer = await Customer.findByIdAndUpdate(
      customer._id,
      { $set: update },
      { new: true, session }
    );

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

module.exports = { findOrCreateCustomer, recomputeCustomerStats, MUTABLE_PROFILE_FIELDS };
