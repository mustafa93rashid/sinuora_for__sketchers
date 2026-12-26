const { test } = require("node:test");
const assert = require("node:assert/strict");
const { classify, LOYALTY_TIERS } = require("../src/config/customerLoyalty.config");

test("classify", async (t) => {
  await t.test("zero net units is potential customer", () => {
    assert.deepEqual(classify(0), { tier: "potential", label: "عميل محتمل" });
  });

  await t.test("1 unit is new customer", () => {
    assert.deepEqual(classify(1), { tier: "new", label: "عميل جديد" });
  });

  await t.test("2-3 units is repeat customer", () => {
    assert.deepEqual(classify(2), { tier: "repeat", label: "عميل متكرر" });
    assert.deepEqual(classify(3), { tier: "repeat", label: "عميل متكرر" });
  });

  await t.test("4-5 units is preferred customer", () => {
    assert.deepEqual(classify(4), { tier: "preferred", label: "عميل مميز" });
    assert.deepEqual(classify(5), { tier: "preferred", label: "عميل مميز" });
  });

  await t.test("6-10 units is VIP", () => {
    assert.deepEqual(classify(6), { tier: "vip", label: "VIP" });
    assert.deepEqual(classify(10), { tier: "vip", label: "VIP" });
  });

  await t.test("11+ units is VIP Plus, including very large values", () => {
    assert.deepEqual(classify(11), { tier: "vip_plus", label: "VIP Plus" });
    assert.deepEqual(classify(10000), { tier: "vip_plus", label: "VIP Plus" });
  });

  await t.test("negative units falls back to potential rather than throwing", () => {
    assert.deepEqual(classify(-1), { tier: "potential", label: "عميل محتمل" });
  });

  await t.test("LOYALTY_TIERS is exported for reuse by future API/UI layers", () => {
    assert.ok(Array.isArray(LOYALTY_TIERS));
    assert.ok(LOYALTY_TIERS.length >= 6);
  });
});
