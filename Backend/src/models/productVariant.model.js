const mongoose = require("mongoose");
const { PRODUCT_SIZES } = require("../config/productSizes");

// ==================== Product Variant Schema ====================

const productVariantSchema = new mongoose.Schema(
  {
    product: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Product",
      required: true,
      index: true,
    },

    color: {
      type: String,
      required: true,
      trim: true,
      maxlength: 50,
    },

    size: {
      type: Number,
      required: true,
      enum: PRODUCT_SIZES,
    },

    sku: {
      // Always backend-generated (see sku.helper) - never accepted from a
      // request body. No longer sparse: every variant must carry one, so a
      // missing value is a real uniqueness violation, not a tolerated gap.
      type: String,
      required: true,
      trim: true,
      uppercase: true,
      unique: true,
      maxlength: 100,
    },

    identityLocked: { type: Boolean, default: false },
    quarantinedQuantity: { type: Number, default: 0, min: 0, validate: Number.isSafeInteger },

    // References a subdocument _id inside the parent Product's own `images`
    // array (not a separate collection), so it is never populate()-able via
    // Mongoose - consumers resolve the actual url from the already-populated
    // `product.images` array themselves. Deliberately not a schema `ref`.
    imageId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
    },

    stockQuantity: {
      type: Number,
      default: 0,
      min: 0,
      validate: Number.isSafeInteger,
    },

    reservedQuantity: {
      type: Number,
      default: 0,
      min: 0,
      validate: Number.isSafeInteger,
    },

    isActive: {
      type: Boolean,
      default: true,
      index: true,
    },
  },
  {
    timestamps: true,
    optimisticConcurrency: true,
    // Mongoose's automatic index sync on connect would hit the exact same
    // IndexOptionsConflict as the explicit createIndexes() call in
    // config/startup.js whenever the live sku_1 index still predates this
    // feature (sparse) - but as a background, unawaited job, which could
    // crash the process via an unhandled rejection instead of the handled
    // startup failure path. Index management for this model is entirely
    // manual (startup.js's guarded loop, and the one-time migration in
    // variantSku.migration.js) until that migration has run.
    autoIndex: false,
    toJSON: {
      virtuals: true,
    },
    toObject: {
      virtuals: true,
    },
  },
);

// ==================== Available Quantity ====================

productVariantSchema.virtual(
  "availableQuantity",
).get(function () {
  return (
    this.stockQuantity -
    this.reservedQuantity
  );
});

// ==================== Validate Reserved Quantity ====================

productVariantSchema.pre("validate", function () {
  if (this.reservedQuantity > this.stockQuantity) {
    throw new Error(
      "لا يمكن أن تتجاوز الكمية المحجوزة كمية المخزون"
    );
  }
});

// ==================== Product Color Size Unique Index ====================

productVariantSchema.index(
  {
    product: 1,
    color: 1,
    size: 1,
  },
  {
    unique: true,
  },
);

// ==================== Product Active Variants Index ====================

productVariantSchema.index({
  product: 1,
  isActive: 1,
});

// ==================== Model ====================

const ProductVariant = mongoose.model(
  "ProductVariant",
  productVariantSchema,
);

// ==================== Export ====================

module.exports = ProductVariant;