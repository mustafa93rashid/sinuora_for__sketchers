const { test } = require("node:test");
const assert = require("node:assert/strict");
const { buildCustomerMatch, buildCustomerSort, redactCustomerFinancials } = require("../src/helpers/customer.helper");

test("buildCustomerMatch", async (t) => {
  await t.test("search matches name/username/phone substrings", () => {
    const match = buildCustomerMatch({ search: "ali" });
    assert.deepEqual(match.$or.map((c) => Object.keys(c)[0]).sort(), ["name", "normalizedPhone", "secondaryPhone", "username"].sort());
  });

  await t.test("a search term that normalizes to a complete phone also matches exactly, regardless of the format it was typed in", () => {
    for (const typed of ["07701234567", "+9647701234567", "9647701234567", "009647701234567"]) {
      const match = buildCustomerMatch({ search: typed });
      const exactClauses = match.$or.filter((c) => "normalizedPhone" in c && typeof c.normalizedPhone === "string");
      assert.ok(exactClauses.some((c) => c.normalizedPhone === "+9647701234567"), `expected an exact-match clause for input "${typed}"`);
    }
  });

  await t.test("a search term that is not a complete phone number only gets the substring regex, no exact-match clauses", () => {
    const match = buildCustomerMatch({ search: "ali" });
    const exactClauses = match.$or.filter((c) => "normalizedPhone" in c && typeof c.normalizedPhone === "string");
    assert.equal(exactClauses.length, 0);
  });

  await t.test("governorate/city/loyaltyTier are exact filters", () => {
    const match = buildCustomerMatch({ governorate: "بغداد", city: "الكرخ", loyaltyTier: "vip" });
    assert.equal(match.governorate, "بغداد");
    assert.equal(match.city, "الكرخ");
    assert.equal(match.loyaltyTier, "vip");
  });

  await t.test("segment buckets map to exact netUnits values, 6+ is a range, all is unfiltered", () => {
    assert.equal(buildCustomerMatch({ segment: "1" }).netUnits, 1);
    assert.equal(buildCustomerMatch({ segment: "5" }).netUnits, 5);
    assert.deepEqual(buildCustomerMatch({ segment: "6+" }).netUnits, { $gte: 6 });
    assert.equal(buildCustomerMatch({ segment: "all" }).netUnits, undefined);
    assert.equal(buildCustomerMatch({}).netUnits, undefined);
  });

  await t.test("registeredFrom/To builds a createdAt range", () => {
    const match = buildCustomerMatch({ registeredFrom: "2026-01-01", registeredTo: "2026-02-01" });
    assert.ok(match.createdAt.$gte instanceof Date);
    assert.ok(match.createdAt.$lte instanceof Date);
  });

  await t.test("lastPurchaseFrom/To builds a lastPurchaseAt range", () => {
    const match = buildCustomerMatch({ lastPurchaseFrom: "2026-01-01" });
    assert.ok(match.lastPurchaseAt.$gte instanceof Date);
  });

  await t.test("inactiveDays matches both aged-out and never-purchased (null) customers", () => {
    const match = buildCustomerMatch({ inactiveDays: "30" });
    assert.ok(Array.isArray(match.$or));
    const hasNullClause = match.$or.some((clause) => clause.lastPurchaseAt === null);
    const hasAgedClause = match.$or.some((clause) => clause.lastPurchaseAt && clause.lastPurchaseAt.$lte instanceof Date);
    assert.ok(hasNullClause);
    assert.ok(hasAgedClause);
  });
});

test("buildCustomerSort", async (t) => {
  await t.test("defaults to createdAt desc for an unknown sortBy", () => {
    assert.deepEqual(buildCustomerSort({}), { createdAt: -1, _id: -1 });
  });

  await t.test("supports every documented sort field", () => {
    assert.deepEqual(buildCustomerSort({ sortBy: "netUnits", sortOrder: "asc" }), { netUnits: 1, _id: 1 });
    assert.deepEqual(buildCustomerSort({ sortBy: "merchandiseAmount" }), { merchandiseAmount: -1, _id: -1 });
    assert.deepEqual(buildCustomerSort({ sortBy: "totalOrders" }), { totalOrders: -1, _id: -1 });
    assert.deepEqual(buildCustomerSort({ sortBy: "lastPurchaseAt" }), { lastPurchaseAt: -1, _id: -1 });
  });

  await t.test("a caller without canViewFinancials sorting by a financial field falls back to createdAt (no ordering side-channel)", () => {
    assert.deepEqual(buildCustomerSort({ sortBy: "merchandiseAmount" }, false), { createdAt: -1, _id: -1 });
    // Non-financial sort fields are unaffected for the same caller.
    assert.deepEqual(buildCustomerSort({ sortBy: "netUnits" }, false), { netUnits: -1, _id: -1 });
    // A privileged caller keeps the financial sort.
    assert.deepEqual(buildCustomerSort({ sortBy: "merchandiseAmount" }, true), { merchandiseAmount: -1, _id: -1 });
  });
});

test("redactCustomerFinancials", async (t) => {
  const customer = { name: "Test", netUnits: 3, merchandiseAmount: 300, discountTotal: 10, deliveryFeeTotal: 20 };

  await t.test("strips exactly the three financial fields when canViewFinancials is false", () => {
    const redacted = redactCustomerFinancials(false, customer);
    assert.equal(redacted.name, "Test");
    assert.equal(redacted.netUnits, 3);
    assert.equal("merchandiseAmount" in redacted, false);
    assert.equal("discountTotal" in redacted, false);
    assert.equal("deliveryFeeTotal" in redacted, false);
  });

  await t.test("passes through unchanged when canViewFinancials is true", () => {
    assert.deepEqual(redactCustomerFinancials(true, customer), customer);
  });
});
