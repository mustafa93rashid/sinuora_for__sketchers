const mongoose = require("mongoose");

// ==================== Incoming Batch History Schema ====================
// Append-only audit trail for an incoming batch (section 5 - "review batch
// receipt and modification history"), mirroring the existing
// OrderStatusHistory pattern used for orders rather than a brand-new
// generic audit log.

const incomingBatchHistorySchema = new mongoose.Schema(
  {
    batch: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "IncomingBatch",
      required: true,
      index: true,
    },

    action: {
      type: String,
      enum: ["created", "updated", "received", "cancelled", "pre_reserved", "pre_reservation_released"],
      required: true,
    },

    // Snapshot of the quantity/status fields that matter, before and after
    // this action - plain objects, not a schema ref, so the shape can vary
    // slightly per action without needing its own sub-schema per case.
    before: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },

    after: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },

    changedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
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
  },
  { timestamps: true },
);

incomingBatchHistorySchema.index({ batch: 1, createdAt: 1 });

module.exports = mongoose.model("IncomingBatchHistory", incomingBatchHistorySchema);
