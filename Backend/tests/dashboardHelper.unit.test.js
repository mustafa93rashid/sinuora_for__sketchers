const { test } = require("node:test");
const assert = require("node:assert/strict");
const dashboardHelper = require("../src/helpers/dashboard.helper");

// ==================== getDateRange ====================

test("getDateRange returns null bounds when no from/to is given", () => {
  const { start, end } = dashboardHelper.getDateRange({});
  assert.equal(start, null);
  assert.equal(end, null);
});

test("getDateRange rejects a malformed date string", () => {
  assert.throws(
    () => dashboardHelper.getDateRange({ from: "not-a-date" }),
    (error) => error.message === "تاريخ غير صالح" && error.statusCode === 400,
  );
});

test("getDateRange rejects a start date after the end date", () => {
  assert.throws(
    () => dashboardHelper.getDateRange({ from: "2026-06-01", to: "2026-01-01" }),
    (error) =>
      error.message === "لا يمكن أن يكون تاريخ البداية بعد تاريخ النهاية" &&
      error.statusCode === 400,
  );
});

test("getDateRange accepts a range of exactly 366 days", () => {
  // Audit finding M-7: an explicit from/to had no upper bound at all.
  const { start, end } = dashboardHelper.getDateRange({
    from: "2025-01-01",
    to: "2026-01-01",
  });
  assert.ok(start instanceof Date);
  assert.ok(end instanceof Date);
});

test("getDateRange rejects a range longer than 366 days", () => {
  assert.throws(
    () =>
      dashboardHelper.getDateRange({ from: "2025-01-01", to: "2026-01-02" }),
    (error) =>
      error.message === "يجب ألا يتجاوز نطاق التاريخ 366 يومًا" &&
      error.statusCode === 400,
  );
});

test("getDateRange parses the end date as end-of-day so a single-day range is valid", () => {
  const { start, end } = dashboardHelper.getDateRange({
    from: "2026-03-05",
    to: "2026-03-05",
  });
  assert.ok(start < end);
});

// ==================== canViewDashboardFinancials ====================

test("canViewDashboardFinancials allows superadmin, manager, and saler", () => {
  assert.equal(
    dashboardHelper.canViewDashboardFinancials({ role: "superadmin" }),
    true,
  );
  assert.equal(
    dashboardHelper.canViewDashboardFinancials({ role: "manager" }),
    true,
  );
  assert.equal(
    dashboardHelper.canViewDashboardFinancials({ role: "saler" }),
    true,
  );
});

test("canViewDashboardFinancials blocks follow-up and unauthenticated callers", () => {
  // Audit finding H-1: follow-up must only see operational counts.
  assert.equal(
    dashboardHelper.canViewDashboardFinancials({ role: "follow-up" }),
    false,
  );
  assert.equal(dashboardHelper.canViewDashboardFinancials(undefined), false);
});

// ==================== redactOverviewFinancials ====================

const sampleOverview = () => ({
  statistics: {
    totalOrders: 10,
    totalOrderValue: 900000,
    deliveredItemValue: 500000,
    returnedValue: 20000,
    newOrders: 3,
    returnRate: 5,
    realizedGrossProfit: 150000,
    realizedGrossProfitMargin: 30,
  },
  today: {
    orders: 2,
    deliveredItemValue: 40000,
    returnedValue: 0,
  },
  inventory: null,
  period: { from: null, to: null, basis: "order_created_at", timezone: "Asia/Baghdad" },
});

test("redactOverviewFinancials passes the overview through unchanged for privileged roles", () => {
  const overview = sampleOverview();
  const result = dashboardHelper.redactOverviewFinancials(
    { role: "manager" },
    overview,
  );
  assert.deepEqual(result, overview);
});

test("redactOverviewFinancials strips money fields but keeps operational counts for follow-up", () => {
  const overview = sampleOverview();
  const result = dashboardHelper.redactOverviewFinancials(
    { role: "follow-up" },
    overview,
  );
  assert.equal("totalOrderValue" in result.statistics, false);
  assert.equal("deliveredItemValue" in result.statistics, false);
  assert.equal("returnedValue" in result.statistics, false);
  assert.equal("realizedGrossProfit" in result.statistics, false);
  assert.equal("realizedGrossProfitMargin" in result.statistics, false);
  assert.equal(result.statistics.totalOrders, 10);
  assert.equal(result.statistics.newOrders, 3);
  assert.equal("deliveredItemValue" in result.today, false);
  assert.equal("returnedValue" in result.today, false);
  assert.equal(result.today.orders, 2);
});

// ==================== redactSalesChartFinancials ====================

const sampleCharts = () => ({
  period: { from: "2026-01-01", to: "2026-01-07", days: 7 },
  summary: { orders: 5, soldQuantity: 8, returnedQuantity: 1, revenue: 400000, returnedValue: 10000 },
  dailySales: [
    { date: "2026-01-01", orders: 1, soldQuantity: 2, returnedQuantity: 0, revenue: 100000, returnedValue: 0 },
  ],
  topModels: [{ _id: "p1", soldQuantity: 4, returnedQuantity: 0, revenue: 200000 }],
  topColors: [{ _id: "Black", soldQuantity: 4, returnedQuantity: 0, revenue: 200000 }],
  topSizes: [{ _id: 40, soldQuantity: 4, returnedQuantity: 0, revenue: 200000 }],
});

test("redactSalesChartFinancials passes the charts through unchanged for privileged roles", () => {
  const charts = sampleCharts();
  const result = dashboardHelper.redactSalesChartFinancials(
    { role: "saler" },
    charts,
  );
  assert.deepEqual(result, charts);
});

test("redactSalesChartFinancials strips revenue/returnedValue everywhere for follow-up", () => {
  const charts = sampleCharts();
  const result = dashboardHelper.redactSalesChartFinancials(
    { role: "follow-up" },
    charts,
  );
  assert.equal("revenue" in result.summary, false);
  assert.equal("returnedValue" in result.summary, false);
  assert.equal(result.summary.soldQuantity, 8);
  for (const row of [
    ...result.dailySales,
    ...result.topModels,
    ...result.topColors,
    ...result.topSizes,
  ]) {
    assert.equal("revenue" in row, false);
    assert.equal("returnedValue" in row, false);
    assert.ok("soldQuantity" in row);
  }
});

// ==================== getChartPeriod ====================

test("getChartPeriod rejects a days value outside 7 or 30", () => {
  assert.throws(
    () => dashboardHelper.getChartPeriod({ days: 14 }),
    (error) => error.message === "يجب أن تكون قيمة الأيام 7 أو 30" && error.statusCode === 400,
  );
});

test("getChartPeriod requires both from and to when either is given", () => {
  assert.throws(
    () => dashboardHelper.getChartPeriod({ from: "2026-01-01" }),
    (error) =>
      error.message === "تاريخا البداية والنهاية مطلوبان معًا" &&
      error.statusCode === 400,
  );
});

test("getChartPeriod computes an inclusive day count from an explicit range", () => {
  const period = dashboardHelper.getChartPeriod({
    from: "2026-01-01",
    to: "2026-01-07",
  });
  assert.equal(period.days, 7);
  assert.equal(period.from, "2026-01-01");
  assert.equal(period.to, "2026-01-07");
});

test("getChartPeriod treats a single-day range as 1 day", () => {
  const period = dashboardHelper.getChartPeriod({
    from: "2026-01-01",
    to: "2026-01-01",
  });
  assert.equal(period.days, 1);
});

// ==================== getDateLabels ====================

test("getDateLabels builds consecutive calendar-day labels starting from the given date", () => {
  const labels = dashboardHelper.getDateLabels("2026-01-30", 5);
  assert.deepEqual(labels, [
    "2026-01-30",
    "2026-01-31",
    "2026-02-01",
    "2026-02-02",
    "2026-02-03",
  ]);
});

// ==================== buildGovernorateRows ====================

test("buildGovernorateRows includes every canonical governorate, zero-order ones included", () => {
  const result = dashboardHelper.buildGovernorateRows([
    { _id: "بغداد", totalOrders: 10, deliveredOrders: 6, cancelledOrders: 1, returnedOrders: 1 },
  ]);
  assert.equal(result.governorates.length, 19);
  const zeroOrderRow = result.governorates.find((g) => g.governorate === "دهوك");
  assert.deepEqual(zeroOrderRow, {
    governorate: "دهوك",
    totalOrders: 0,
    deliveredOrders: 0,
    cancelledOrders: 0,
    returnedOrders: 0,
    percentage: 0,
  });
});

test("buildGovernorateRows computes each governorate's percentage of the governorate-attributed total", () => {
  const result = dashboardHelper.buildGovernorateRows([
    { _id: "بغداد", totalOrders: 30, deliveredOrders: 0, cancelledOrders: 0, returnedOrders: 0 },
    { _id: "البصرة", totalOrders: 10, deliveredOrders: 0, cancelledOrders: 0, returnedOrders: 0 },
  ]);
  assert.equal(result.totalOrders, 40);
  const baghdad = result.governorates.find((g) => g.governorate === "بغداد");
  const basra = result.governorates.find((g) => g.governorate === "البصرة");
  assert.equal(baghdad.percentage, 75);
  assert.equal(basra.percentage, 25);
});

test("buildGovernorateRows ranks governorates by totalOrders descending, with a stable Arabic tiebreaker", () => {
  const result = dashboardHelper.buildGovernorateRows([
    { _id: "بغداد", totalOrders: 5, deliveredOrders: 0, cancelledOrders: 0, returnedOrders: 0 },
    { _id: "البصرة", totalOrders: 5, deliveredOrders: 0, cancelledOrders: 0, returnedOrders: 0 },
  ]);
  const leaders = result.governorates.slice(0, 2).map((g) => g.governorate);
  assert.deepEqual(leaders, ["البصرة", "بغداد"].sort((a, b) => a.localeCompare(b, "ar")));
});

test("buildGovernorateRows reports topGovernorate/topGovernoratePercentage, null when every governorate has zero orders", () => {
  const empty = dashboardHelper.buildGovernorateRows([]);
  assert.equal(empty.totalOrders, 0);
  assert.equal(empty.governoratesWithOrders, 0);
  assert.equal(empty.topGovernorate, null);
  assert.equal(empty.topGovernoratePercentage, 0);

  const withOrders = dashboardHelper.buildGovernorateRows([
    { _id: "النجف", totalOrders: 3, deliveredOrders: 2, cancelledOrders: 0, returnedOrders: 0 },
  ]);
  assert.equal(withOrders.topGovernorate, "النجف");
  assert.equal(withOrders.topGovernoratePercentage, 100);
  assert.equal(withOrders.governoratesWithOrders, 1);
});

test("buildGovernorateRows ignores a row keyed by a legacy/unmapped governorate value", () => {
  // order.model.js tolerates old free-text/missing governorate values on
  // historical orders - they have nowhere to be placed on the map, so they
  // are excluded from both the rows and the total, not silently dropped
  // into the wrong governorate.
  const result = dashboardHelper.buildGovernorateRows([
    { _id: "بغداد", totalOrders: 4, deliveredOrders: 0, cancelledOrders: 0, returnedOrders: 0 },
    { _id: "Some Old Free-Text Value", totalOrders: 2, deliveredOrders: 0, cancelledOrders: 0, returnedOrders: 0 },
    { _id: null, totalOrders: 1, deliveredOrders: 0, cancelledOrders: 0, returnedOrders: 0 },
  ]);
  assert.equal(result.totalOrders, 4);
  assert.equal(result.governorates.length, 19);
});

// ==================== buildEmployeePerformanceRows ====================

const sampleEmployees = () => [
  { _id: "e1", employeeId: "SNR-0001", fullName: "أحمد علي", role: "saler", avatar: { url: "https://cdn/e1.jpg" } },
  { _id: "e2", employeeId: null, fullName: "بسمة كريم", role: "follow-up", avatar: null },
  { _id: "e3", employeeId: "SNR-0003", fullName: "ثائر حسن", role: "manager", avatar: { url: null } },
];

test("buildEmployeePerformanceRows includes every employee on the roster, zero-sales ones included", () => {
  const result = dashboardHelper.buildEmployeePerformanceRows(sampleEmployees(), [
    { _id: "e1", unitsSold: 10, returnedUnits: 2, deliveredOrders: 3 },
  ]);
  assert.equal(result.employees.length, 3);
  const e2 = result.employees.find((e) => e._id === "e2");
  // No Socket.IO server running in this unit-test process, so presence
  // always derives to "offline" here - that's isUserOnline's own documented
  // fallback (caught, never throws), not a special case for this test.
  assert.deepEqual(e2, {
    _id: "e2",
    employeeId: null,
    fullName: "بسمة كريم",
    role: "follow-up",
    avatar: null,
    presence: "offline",
    unitsSold: 0,
    deliveredOrders: 0,
    returnedUnits: 0,
    percentage: 0,
  });
  assert.equal(result.employees.find((e) => e._id === "e1").returnedUnits, 2);
});

test("buildEmployeePerformanceRows passes each employee's employeeId through unchanged", () => {
  const result = dashboardHelper.buildEmployeePerformanceRows(sampleEmployees(), []);
  assert.equal(result.employees.find((e) => e._id === "e1").employeeId, "SNR-0001");
  assert.equal(result.employees.find((e) => e._id === "e2").employeeId, null);
});

test("buildEmployeePerformanceRows derives offline presence when no socket server is running", () => {
  const result = dashboardHelper.buildEmployeePerformanceRows(sampleEmployees(), []);
  assert.ok(result.employees.every((e) => e.presence === "offline"));
});

test("buildEmployeePerformanceRows reads avatar.url and falls back to null when missing", () => {
  const result = dashboardHelper.buildEmployeePerformanceRows(sampleEmployees(), []);
  assert.equal(result.employees.find((e) => e._id === "e1").avatar, "https://cdn/e1.jpg");
  assert.equal(result.employees.find((e) => e._id === "e2").avatar, null);
  assert.equal(result.employees.find((e) => e._id === "e3").avatar, null);
});

test("buildEmployeePerformanceRows ranks by unitsSold descending, with a stable Arabic name tiebreaker", () => {
  const result = dashboardHelper.buildEmployeePerformanceRows(sampleEmployees(), [
    { _id: "e1", unitsSold: 5, deliveredOrders: 1 },
    { _id: "e3", unitsSold: 5, deliveredOrders: 2 },
  ]);
  const topTwo = result.employees.slice(0, 2).map((e) => e._id);
  assert.deepEqual(topTwo, ["e1", "e3"]);
});

test("buildEmployeePerformanceRows computes each employee's percentage of total units sold, 0 when the total is 0", () => {
  const zero = dashboardHelper.buildEmployeePerformanceRows(sampleEmployees(), []);
  assert.equal(zero.totalUnitsSold, 0);
  assert.ok(zero.employees.every((e) => e.percentage === 0));
  assert.equal(zero.topEmployeeId, null);

  const result = dashboardHelper.buildEmployeePerformanceRows(sampleEmployees(), [
    { _id: "e1", unitsSold: 30, deliveredOrders: 4 },
    { _id: "e3", unitsSold: 10, deliveredOrders: 2 },
  ]);
  assert.equal(result.totalUnitsSold, 40);
  assert.equal(result.employees.find((e) => e._id === "e1").percentage, 75);
  assert.equal(result.employees.find((e) => e._id === "e3").percentage, 25);
  assert.equal(result.topEmployeeId, "e1");
});

// ==================== getEmployeePerformance (admin gate) ====================

test("getEmployeePerformance returns null for a non-admin without touching the database", async () => {
  // Cross-employee data - withheld entirely rather than scoped down, same
  // reasoning as the comment above getEmployeePerformance itself. No DB
  // connection exists in this unit-test process, so a non-null return here
  // would also throw - this doubles as a guard against that mistake.
  assert.equal(
    await dashboardHelper.getEmployeePerformance({ role: "saler" }),
    null,
  );
  assert.equal(
    await dashboardHelper.getEmployeePerformance({ role: "follow-up" }),
    null,
  );
  assert.equal(await dashboardHelper.getEmployeePerformance(undefined), null);
});

// ==================== getEmployeeSessionDetail (admin gate) ====================

test("getEmployeeSessionDetail returns null for a non-admin without touching the database", async () => {
  assert.equal(
    await dashboardHelper.getEmployeeSessionDetail({ role: "saler" }, "e1"),
    null,
  );
  assert.equal(
    await dashboardHelper.getEmployeeSessionDetail({ role: "follow-up" }, "e1"),
    null,
  );
  assert.equal(await dashboardHelper.getEmployeeSessionDetail(undefined, "e1"), null);
});

// ==================== buildSessionRow ====================

test("buildSessionRow computes duration from loginAt to logoutAt for a closed session", () => {
  const row = dashboardHelper.buildSessionRow({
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
  const row = dashboardHelper.buildSessionRow({
    loginAt: new Date("2026-01-01T08:00:00Z"),
    logoutAt: null,
    logoutReason: null,
    activeDurationSeconds: 1800,
  }, now);
  assert.equal(row.ongoing, true);
  assert.equal(row.durationSeconds, 3600);
  assert.equal(row.reason, null);
});

// ==================== getBaghdadDate ====================

test("getBaghdadDate converts a UTC instant to its Asia/Baghdad (UTC+3) calendar date", () => {
  // 22:30 UTC on Jan 1st is 01:30 the next day in Baghdad.
  assert.equal(
    dashboardHelper.getBaghdadDate(new Date("2026-01-01T22:30:00Z")),
    "2026-01-02",
  );
  // 10:00 UTC on Jan 1st is still Jan 1st in Baghdad.
  assert.equal(
    dashboardHelper.getBaghdadDate(new Date("2026-01-01T10:00:00Z")),
    "2026-01-01",
  );
});
