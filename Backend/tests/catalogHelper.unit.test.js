const { test } = require("node:test");
const assert = require("node:assert/strict");
const catalogHelper = require("../src/helpers/catalog.helper");

// ==================== buildProductInventorySummary ====================

test("buildProductInventorySummary computes purchase/retail/profit from stockQuantity x price, never incoming", () => {
  const result = catalogHelper.buildProductInventorySummary({
    totalStockQuantity: 10,
    totalReservedQuantity: 3,
    totalIncomingQuantity: 50,
    costPrice: 20000,
    salePrice: 35000,
  });

  assert.equal(result.totalStockQuantity, 10);
  assert.equal(result.totalReservedQuantity, 3);
  assert.equal(result.totalAvailableQuantity, 7);
  assert.equal(result.totalIncomingQuantity, 50);
  assert.equal(result.totalPurchaseValue, 200000);
  assert.equal(result.totalRetailValue, 350000);
  assert.equal(result.expectedGrossProfit, 150000);
  assert.equal(result.grossProfitMargin, Number(((150000 / 350000) * 100).toFixed(2)));
});

test("buildProductInventorySummary handles zero stock safely (no division by zero)", () => {
  const result = catalogHelper.buildProductInventorySummary({
    totalStockQuantity: 0,
    totalReservedQuantity: 0,
    totalIncomingQuantity: 0,
    costPrice: 20000,
    salePrice: 35000,
  });

  assert.equal(result.totalPurchaseValue, 0);
  assert.equal(result.totalRetailValue, 0);
  assert.equal(result.expectedGrossProfit, 0);
  assert.equal(result.grossProfitMargin, 0);
});

test("buildProductInventorySummary never folds incoming quantity into the physical stock valuations", () => {
  // Section: "Do not include incoming quantities in physical stock
  // valuations" / "Keep incoming inventory valuations separate from
  // physical inventory valuations" - totalIncomingQuantity is purely
  // informational here, large or small, it must never move the money.
  const withoutIncoming = catalogHelper.buildProductInventorySummary({
    totalStockQuantity: 5,
    totalReservedQuantity: 0,
    totalIncomingQuantity: 0,
    costPrice: 10000,
    salePrice: 20000,
  });
  const withLargeIncoming = catalogHelper.buildProductInventorySummary({
    totalStockQuantity: 5,
    totalReservedQuantity: 0,
    totalIncomingQuantity: 500,
    costPrice: 10000,
    salePrice: 20000,
  });

  assert.equal(withoutIncoming.totalPurchaseValue, withLargeIncoming.totalPurchaseValue);
  assert.equal(withoutIncoming.totalRetailValue, withLargeIncoming.totalRetailValue);
  assert.equal(withoutIncoming.expectedGrossProfit, withLargeIncoming.expectedGrossProfit);
});

test("buildProductInventorySummary handles a loss (cost above sale price) without a negative-zero or NaN margin", () => {
  const result = catalogHelper.buildProductInventorySummary({
    totalStockQuantity: 4,
    totalReservedQuantity: 0,
    totalIncomingQuantity: 0,
    costPrice: 30000,
    salePrice: 25000,
  });

  assert.equal(result.expectedGrossProfit, -20000);
  assert.ok(Number.isFinite(result.grossProfitMargin));
  assert.equal(result.grossProfitMargin, Number(((-20000 / 100000) * 100).toFixed(2)));
});
