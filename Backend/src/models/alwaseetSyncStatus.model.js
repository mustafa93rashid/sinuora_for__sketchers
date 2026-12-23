const mongoose = require("mongoose");

// ==================== Al-Waseet Sync Status (Singleton) ====================
// One fixed document (_id: "singleton") persisting the result of the most
// recent bulkSyncActiveShipments run - manual or background - so the
// Issues tab's sync-status panel survives a server restart/redeploy
// instead of reading "never synced" every time. Never written to by
// anything else; never gates or feeds back into any business logic -
// purely informational.

const SINGLETON_ID = "singleton";

const alwaseetSyncStatusSchema = new mongoose.Schema(
  {
    _id: { type: String, default: SINGLETON_ID },
    lastSyncAt: { type: Date, default: null },
    // false whenever the run's own `failed` tally is > 0 - a permission
    // error (or any other API/network failure) during the run is NEVER
    // reported as a successful synchronization, regardless of how many
    // other shipments were checked fine in the same run.
    lastSyncOk: { type: Boolean, default: null },
    lastSyncError: {
      message: { type: String, default: null },
      code: { type: String, default: null },
    },
    lastSyncChecked: { type: Number, default: 0 },
    lastSyncIssuesCreated: { type: Number, default: 0 },
    lastSyncIssuesUpdated: { type: Number, default: 0 },
    lastSyncFailed: { type: Number, default: 0 },
  },
  { timestamps: true }
);

module.exports = {
  AlwaseetSyncStatus: mongoose.model("AlwaseetSyncStatus", alwaseetSyncStatusSchema),
  SINGLETON_ID,
};
