const mongoose = require("mongoose");

// ==================== Inventory Transaction Schema ====================

const inventoryTransactionSchema = new mongoose.Schema(
  {
    idempotencyKey: { type: String },
    idempotencyHash: { type: String },
    quarantinedBefore: { type: Number, min: 0, default: 0 },
    quarantinedAfter: { type: Number, min: 0, default: 0 },

    variant: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ProductVariant",
      required: true,
      index: true,
    },

    type: {
      type: String,
      required: true,
      enum: [
        "IN",
        "RESERVE",
        "RELEASE_RESERVE",
        "SALE",
        "SALE_REVERSAL",
        "RETURN",
        "QUARANTINE_RETURN",
        "ADJUSTMENT",
      ],
      index: true,
    },

    quantity: {
      type: Number,
      required: true,
      min: 1,
    },

    stockBefore: {
      type: Number,
      required: true,
      min: 0,
    },

    stockAfter: {
      type: Number,
      required: true,
      min: 0,
    },

    reservedBefore: {
      type: Number,
      required: true,
      min: 0,
    },

    reservedAfter: {
      type: Number,
      required: true,
      min: 0,
    },

    order: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Order",
      default: null,
      index: true,
    },

    // Set only on an IN movement produced by receiving an incoming batch
    // (section 6 - "associate the inventory movement with the incoming
    // batch"). Never set for any other movement type.
    incomingBatch: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "IncomingBatch",
      default: null,
      index: true,
    },

    orderItem: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
    },

    reason: {
      type: String,
      trim: true,
      maxlength: 500,
    },

    note: {
      type: String,
      trim: true,
      maxlength: 1000,
    },

    performedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
  },
  {
    timestamps: true,
  },
);

// ==================== Variant Transactions Index ====================

inventoryTransactionSchema.index({
  variant: 1,
  createdAt: -1,
});

// ==================== Order Transactions Index ====================

inventoryTransactionSchema.index({
  order: 1,
  createdAt: -1,
});

// ==================== Transaction Type Index ====================

inventoryTransactionSchema.index({
  type: 1,
  createdAt: -1,
});

// ==================== Model ====================

inventoryTransactionSchema.index({ performedBy: 1, variant: 1, type: 1, idempotencyKey: 1 }, {
  unique: true, partialFilterExpression: { idempotencyKey: { $type: "string" } },
});

const InventoryTransaction = mongoose.model(
  "InventoryTransaction",
  inventoryTransactionSchema,
);

// ==================== Export ====================

module.exports = InventoryTransaction;