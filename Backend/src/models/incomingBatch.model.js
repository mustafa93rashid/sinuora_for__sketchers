const mongoose = require("mongoose");

// ==================== Incoming Batch Schema ====================
// One pending/partially-received/received/cancelled shipment of future
// stock for a single variant. A variant can have many batches with
// different arrival dates (section 3) - physical stock is never touched
// until an actual receipt (inventoryHelper.addStock), so this model never
// duplicates ProductVariant.stockQuantity.

const incomingBatchSchema = new mongoose.Schema(
  {
    variant: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ProductVariant",
      required: true,
      index: true,
    },

    expectedQuantity: {
      type: Number,
      required: true,
      min: 1,
      validate: Number.isSafeInteger,
    },

    receivedQuantity: {
      type: Number,
      default: 0,
      min: 0,
      validate: Number.isSafeInteger,
    },

    preReservedQuantity: {
      type: Number,
      default: 0,
      min: 0,
      validate: Number.isSafeInteger,
    },

    cancelledQuantity: {
      type: Number,
      default: 0,
      min: 0,
      validate: Number.isSafeInteger,
    },

    estimatedArrivalDate: {
      type: Date,
      required: true,
    },

    actualArrivalDate: {
      type: Date,
      default: null,
    },

    status: {
      type: String,
      enum: ["pending", "partially_received", "received", "cancelled"],
      default: "pending",
      index: true,
    },

    notes: {
      type: String,
      trim: true,
      maxlength: 1000,
      default: "",
    },

    // Set the first time an overdue notification is sent for this batch, so
    // the maintenance sweep never re-notifies the same overdue batch twice
    // (section 12 - avoid duplicate notifications). Cleared back to null
    // whenever the arrival date moves back into the future.
    overdueNotifiedAt: {
      type: Date,
      default: null,
    },

    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },

    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
  },
  {
    timestamps: true,
    optimisticConcurrency: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  },
);

// ==================== Derived Quantities ====================
// remainingQuantity: physical units still outstanding (neither received nor
// written off as cancelled) - never counted as physical stock before an
// actual receipt. availableForPreOrder: what's left of that after existing
// pre-reservations.

incomingBatchSchema.virtual("remainingQuantity").get(function () {
  return this.expectedQuantity - this.receivedQuantity - this.cancelledQuantity;
});

incomingBatchSchema.virtual("availableForPreOrder").get(function () {
  return this.remainingQuantity - this.preReservedQuantity;
});

incomingBatchSchema.virtual("isOverdue").get(function () {
  return (
    ["pending", "partially_received"].includes(this.status) &&
    this.estimatedArrivalDate < new Date()
  );
});

// ==================== Validate Quantities ====================

incomingBatchSchema.pre("validate", function () {
  if (this.receivedQuantity + this.cancelledQuantity > this.expectedQuantity) {
    this.invalidate(
      "receivedQuantity",
      "لا يمكن أن يتجاوز مجموع الكمية المستلمة والملغاة الكمية المتوقعة",
    );
  }

  if (this.preReservedQuantity > this.expectedQuantity - this.receivedQuantity - this.cancelledQuantity) {
    this.invalidate(
      "preReservedQuantity",
      "لا يمكن أن تتجاوز الكمية المحجوزة مسبقًا الكمية المتبقية قيد الوصول",
    );
  }
});

// ==================== Indexes ====================

incomingBatchSchema.index({ variant: 1, status: 1 });
incomingBatchSchema.index({ status: 1, estimatedArrivalDate: 1 });

const IncomingBatch = mongoose.model("IncomingBatch", incomingBatchSchema);

module.exports = IncomingBatch;
