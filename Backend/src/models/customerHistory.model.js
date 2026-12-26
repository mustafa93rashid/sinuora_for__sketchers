const mongoose = require("mongoose");

// ==================== Customer History Schema ====================
// Mirrors orderStatusHistory.model.js's pattern. changedBy is null for
// system/migration-driven changes (e.g. findOrCreateCustomer auto-updating
// a profile field from new order data without a human editor).

const customerHistoryItemSchema = new mongoose.Schema(
  {
    field: { type: String, required: true },
    from: { type: mongoose.Schema.Types.Mixed, default: null },
    to: { type: mongoose.Schema.Types.Mixed, default: null },
  },
  { _id: false }
);

const customerHistorySchema = new mongoose.Schema(
  {
    customer: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Customer",
      required: true,
      index: true,
    },

    changedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    changes: {
      type: [customerHistoryItemSchema],
      required: true,
      validate: {
        validator: (value) => Array.isArray(value) && value.length >= 1,
        message: "يجب أن يحتوي سجل التغيير على تغيير واحد على الأقل",
      },
    },

    note: { type: String, trim: true, maxlength: 1000, default: "" },
  },
  { timestamps: true }
);

customerHistorySchema.index({ customer: 1, createdAt: -1 });

module.exports = mongoose.model("CustomerHistory", customerHistorySchema);
