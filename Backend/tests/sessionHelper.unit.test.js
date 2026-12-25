const { test } = require("node:test");
const assert = require("node:assert/strict");
const sessionHelper = require("../src/helpers/session.helper");
const SessionLog = require("../src/models/sessionLog.model");
const User = require("../src/models/user.model");

// ==================== parseDurationMs ====================

test("parseDurationMs parses seconds/minutes/hours/days matching the env duration format", () => {
  assert.equal(sessionHelper.parseDurationMs("30s"), 30000);
  assert.equal(sessionHelper.parseDurationMs("15m"), 15 * 60000);
  assert.equal(sessionHelper.parseDurationMs("2h"), 2 * 3600000);
  assert.equal(sessionHelper.parseDurationMs("7d"), 7 * 86400000);
});

test("parseDurationMs passes a raw number through unchanged", () => {
  assert.equal(sessionHelper.parseDurationMs(5000), 5000);
});

test("parseDurationMs rejects a malformed duration string", () => {
  assert.throws(() => sessionHelper.parseDurationMs("not-a-duration"));
  assert.throws(() => sessionHelper.parseDurationMs("5x"));
});

// ==================== formatEmployeeId ====================

test("formatEmployeeId pads the sequence to 4 digits with the SNR prefix", () => {
  assert.equal(sessionHelper.formatEmployeeId(1), "SNR-0001");
  assert.equal(sessionHelper.formatEmployeeId(42), "SNR-0042");
  assert.equal(sessionHelper.formatEmployeeId(12345), "SNR-12345");
});

// ==================== activeContributionSeconds ====================

test("activeContributionSeconds adds the full gap when under the heartbeat interval", () => {
  assert.equal(sessionHelper.activeContributionSeconds(30000), 30);
});

test("activeContributionSeconds caps the contribution at the heartbeat interval for a long gap", () => {
  // A 10-minute gap (tab backgrounded, idle, etc.) must not inflate active
  // time beyond one heartbeat interval's worth (60s).
  assert.equal(sessionHelper.activeContributionSeconds(10 * 60000), 60);
});

test("activeContributionSeconds never goes negative for clock skew", () => {
  assert.equal(sessionHelper.activeContributionSeconds(-5000), 0);
});

// ==================== derivePresence ====================

test("derivePresence is offline when there is no live socket, regardless of activity", () => {
  assert.equal(
    sessionHelper.derivePresence({ online: false, lastActivityAt: new Date() }),
    "offline",
  );
});

test("derivePresence is online when connected and active within the idle threshold", () => {
  const now = new Date("2026-01-01T12:00:00Z");
  const lastActivityAt = new Date("2026-01-01T11:59:00Z"); // 60s ago
  assert.equal(
    sessionHelper.derivePresence({ online: true, lastActivityAt, now }),
    "online",
  );
});

test("derivePresence is idle when connected but inactive beyond the idle threshold", () => {
  const now = new Date("2026-01-01T12:00:00Z");
  const lastActivityAt = new Date("2026-01-01T11:57:00Z"); // 180s ago
  assert.equal(
    sessionHelper.derivePresence({ online: true, lastActivityAt, now }),
    "idle",
  );
});

test("derivePresence treats a connected socket with no recorded activity yet as idle", () => {
  assert.equal(
    sessionHelper.derivePresence({ online: true, lastActivityAt: null }),
    "idle",
  );
});

// ==================== recordHeartbeat ====================
// Regression test: Mongoose rejects an aggregation-pipeline update array
// unless `updatePipeline: true` is explicitly passed as an option (caught
// live - the very first real heartbeat against a running server threw
// "Cannot pass an array to query updates unless the `updatePipeline`
// option is set"). No live DB connection needed here - just asserting the
// exact call shape reaches the driver, by stubbing the two model statics
// recordHeartbeat calls.

test("recordHeartbeat issues a pipeline update with updatePipeline:true", async (t) => {
  const calls = [];
  t.mock.method(SessionLog, "updateOne", (...args) => {
    calls.push(args);
    return Promise.resolve({ matchedCount: 1 });
  });
  t.mock.method(User, "updateOne", () => Promise.resolve({ matchedCount: 1 }));

  await sessionHelper.recordHeartbeat("u1", new Date("2026-01-01T00:00:00Z"));

  assert.equal(calls.length, 1);
  const [filter, update, options] = calls[0];
  assert.deepEqual(filter, { user: "u1", logoutAt: null });
  assert.ok(Array.isArray(update), "update must be a pipeline array");
  assert.deepEqual(options, { updatePipeline: true });
});
