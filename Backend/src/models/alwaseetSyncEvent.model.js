const mongoose = require("mongoose");

// ==================== Al-Waseet Provider Event Dedup ====================
// One row per successfully-applied provider event signature
// (orderIssue.helper.js buildProviderSignature) - a flat scalar unique
// field, deliberately NOT an array on OrderIssue itself. An array-based
// unique index was tried first and rejected: MongoDB indexes an empty (or
// entirely absent) array field as a single `undefined` key, so every
// issue that never recorded a signature would collide with every other
// one on that same `undefined` key - this flat collection has no such
// failure mode. The unique index on `signature` is the entire atomic
// duplicate-prevention/concurrency guard (section 3) - a second attempt to
// insert the same signature (a repeated sync, or a concurrent request that
// lost the race) fails with a Mongo duplicate-key error, which the caller
// treats as "already applied," never a real failure.

const alwaseetSyncEventSchema = new mongoose.Schema(
  {
    signature: { type: String, required: true, unique: true },
    order: { type: mongoose.Schema.Types.ObjectId, ref: "Order", required: true, index: true },
    issue: { type: mongoose.Schema.Types.ObjectId, ref: "OrderIssue", default: null },
  },
  { timestamps: true }
);

module.exports = mongoose.model("AlwaseetSyncEvent", alwaseetSyncEventSchema);
