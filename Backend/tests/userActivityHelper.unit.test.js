const { test } = require("node:test");
const assert = require("node:assert/strict");
const userActivityHelper = require("../src/helpers/userActivity.helper");

// ==================== getUserSessionDetail (admin gate) ====================

test("getUserSessionDetail returns null for a non-admin without touching the database", async () => {
  assert.equal(
    await userActivityHelper.getUserSessionDetail({ role: "saler" }, "u1"),
    null,
  );
  assert.equal(
    await userActivityHelper.getUserSessionDetail({ role: "follow-up" }, "u1"),
    null,
  );
  assert.equal(await userActivityHelper.getUserSessionDetail(undefined, "u1"), null);
});

// ==================== buildSessionRow ====================

test("buildSessionRow computes duration from loginAt to logoutAt for a closed session", () => {
  const row = userActivityHelper.buildSessionRow({
    loginAt: new Date("2026-01-01T08:00:00Z"),
    logoutAt: new Date("2026-01-01T10:30:00Z"),
    logoutReason: "manual",
    activeDurationSeconds: 4200,
  });
  assert.equal(row.ongoing, false);
  assert.equal(row.durationSeconds, 9000);
  assert.equal(row.activeDurationSeconds, 4200);
  assert.equal(row.reason, "manual");
});

test("buildSessionRow computes duration up to 'now' for a still-open session", () => {
  const now = new Date("2026-01-01T09:00:00Z");
  const row = userActivityHelper.buildSessionRow({
    loginAt: new Date("2026-01-01T08:00:00Z"),
    logoutAt: null,
    logoutReason: null,
    activeDurationSeconds: 1800,
  }, now);
  assert.equal(row.ongoing, true);
  assert.equal(row.durationSeconds, 3600);
  assert.equal(row.reason, null);
});
