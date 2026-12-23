// ==================== Al-Waseet Delivery Issue Background Sync ====================
// Section 9 - "automatic background synchronization," on a configurable
// interval (ALWASEET_SYNC_INTERVAL_MS), respecting Al-Waseet's rate limit
// (see orderIssueHelper.bulkSyncActiveShipments's chunking/delay). Mirrors
// maintenance.service.js's exact shape (setInterval + unref + an
// overlap-guard) rather than sharing its Job-document model: each tick is
// itself idempotent (re-checking the same orders is always safe, never
// fabricates anything on failure - section 9), so there's no per-job
// retry/backoff state worth persisting the way image-deletion/security-
// email jobs need.

const config = require("../config/alwaseet");

let timer;
let running;

const runSync = () => {
  if (!running) {
    const orderIssueHelper = require("../helpers/orderIssue.helper");
    running = orderIssueHelper
      .bulkSyncActiveShipments()
      .finally(() => {
        running = null;
      });
  }

  return running;
};

const startAlwaseetSync = () => {
  if (timer) return;

  // No credentials configured at all - nothing to sync, never start a
  // timer that would just fail every tick for no reason.
  if (!config.isConfigured()) return;

  timer = setInterval(
    () => runSync().catch((error) => console.error("Al-Waseet sync failed:", error.message)),
    config.SYNC_INTERVAL_MS
  );
  timer.unref();
};

const stopAlwaseetSync = async () => {
  clearInterval(timer);
  timer = null;
  if (running) await running;
};

module.exports = { runSync, startAlwaseetSync, stopAlwaseetSync };
