const mongoose = require("mongoose");

// ==================== Customer Schema ====================
// The sole identity key is normalizedPhone (see customerPhone.helper.js).
// Stats fields below are NEVER hand-incremented - they are always
// overwritten wholesale by customer.helper.js's recomputeCustomerStats,
// aggregated fresh from Order on every relevant mutation, inside the same
// transaction as that mutation (Phase 1 spec section 2/6).

const customerSchema = new mongoose.Schema(
  {
    // ==================== Identity ====================

    normalizedPhone: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },

    secondaryPhone: {
      type: String,
      trim: true,
      default: null,
    },

    // ==================== Profile ====================

    name: { type: String, trim: true, maxlength: 100, default: null },
    username: { type: String, trim: true, maxlength: 100, default: null },
    governorate: { type: String, trim: true, maxlength: 100, default: null },
    city: { type: String, trim: true, maxlength: 100, default: null },
    nearestLandmark: { type: String, trim: true, maxlength: 300, default: null },

    // Internal notes - only ever written via the Phase 2+ profile-edit
    // endpoint, never touched by order placement or findOrCreateCustomer.
    notes: { type: String, trim: true, maxlength: 2000, default: "" },

    // ==================== Al-Waseet Location Identifiers ====================
    // Official Al-Waseet city/region ids - distinct from the plain
    // governorate/city labels above. Always kept in sync with the most
    // recently RESOLVED shipping selection (never a guess - every value
    // stored here was validated against the live Al-Waseet region list at
    // the moment it was resolved, see order.helper.js's
    // resolveShippingSelection). null for a customer whose governorate has
    // no Al-Waseet mapping, or whose shipping has never been resolved yet
    // (fully backward-compatible - nothing downstream requires these).
    alwaseetCityId: { type: String, default: null },
    alwaseetCityName: { type: String, default: null },
    alwaseetRegionId: { type: String, default: null },
    alwaseetRegionName: { type: String, default: null },

    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    // ==================== Cached Stats (recompute-from-source only) ====================

    totalOrders: { type: Number, default: 0, min: 0 },
    completedOrders: { type: Number, default: 0, min: 0 },
    cancelledOrders: { type: Number, default: 0, min: 0 },
    returnedOrders: { type: Number, default: 0, min: 0 },

    netUnits: { type: Number, default: 0 },
    merchandiseAmount: { type: Number, default: 0, min: 0 },
    discountTotal: { type: Number, default: 0, min: 0 },
    deliveryFeeTotal: { type: Number, default: 0, min: 0 },

    firstPurchaseAt: { type: Date, default: null },
    lastPurchaseAt: { type: Date, default: null },

    loyaltyTier: { type: String, default: "potential" },
    loyaltyLabel: { type: String, default: "عميل محتمل" },

    statsUpdatedAt: { type: Date, default: null },
  },
  {
    timestamps: true,
    optimisticConcurrency: true,
  }
);

// ==================== Customer Indexes ====================
// normalizedPhone's unique index is already created by `unique: true` on
// the field itself above - an extra schema.index() call here would just
// be a duplicate (and Mongoose warns about exactly that).

customerSchema.index({ lastPurchaseAt: -1 });
customerSchema.index({ netUnits: -1 });
customerSchema.index({ merchandiseAmount: -1 });
customerSchema.index({ governorate: 1 });

module.exports = mongoose.model("Customer", customerSchema);
