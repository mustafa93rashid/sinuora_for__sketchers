const { test } = require("node:test");
const assert = require("node:assert/strict");
const helper = require("../src/helpers/incomingInventory.helper");
const orderHelper = require("../src/helpers/order.helper");
const inventoryController = require("../src/controllers/inventory.controller");

const id = "abcdef123456abcdef123456";

// ==================== Validators ====================

test("validateId rejects a non-ObjectId string", () => {
  assert.throws(() => helper.validateId("not-an-id"), { statusCode: 400 });
  assert.doesNotThrow(() => helper.validateId(id));
});

test("validatePositiveInt rejects zero, negative, and non-integer values", () => {
  assert.throws(() => helper.validatePositiveInt(0));
  assert.throws(() => helper.validatePositiveInt(-1));
  assert.throws(() => helper.validatePositiveInt(1.5));
  assert.throws(() => helper.validatePositiveInt("5"));
  assert.doesNotThrow(() => helper.validatePositiveInt(1));
});

test("validateDate accepts a Date instance or a parseable string, rejects garbage", () => {
  assert.doesNotThrow(() => helper.validateDate(new Date()));
  assert.doesNotThrow(() => helper.validateDate("2026-01-01"));
  assert.throws(() => helper.validateDate("not-a-date"), { statusCode: 400 });
});

// ==================== Snapshot ====================

test("snapshot captures exactly the quantity/status fields relevant to history", () => {
  const batch = {
    expectedQuantity: 10,
    receivedQuantity: 2,
    preReservedQuantity: 3,
    cancelledQuantity: 1,
    estimatedArrivalDate: new Date("2026-01-01"),
    status: "partially_received",
    notes: "irrelevant here",
  };

  assert.deepEqual(helper.snapshot(batch), {
    expectedQuantity: 10,
    receivedQuantity: 2,
    preReservedQuantity: 3,
    cancelledQuantity: 1,
    estimatedArrivalDate: batch.estimatedArrivalDate,
    status: "partially_received",
  });
});

// ==================== Attach Summary ====================

test("EMPTY_SUMMARY is the fallback merged onto a variant with no incoming batches", async () => {
  const fakeVariant = { _id: id, toObject: () => ({ _id: id, sku: "X-1" }) };
  const original = helper.summarizeForVariants;
  helper.summarizeForVariants = async () => new Map();

  try {
    const attached = await helper.attachSummaryToVariants(fakeVariant);
    assert.equal(attached.incomingQuantity, 0);
    assert.equal(attached.availableForPreOrder, 0);
    assert.equal(attached.nearestEstimatedArrivalDate, null);
    assert.equal(attached.sku, "X-1");
  } finally {
    helper.summarizeForVariants = original;
  }
});

test("attachSummaryToVariants preserves array vs single-object shape", async () => {
  const original = helper.summarizeForVariants;
  helper.summarizeForVariants = async () => new Map();

  try {
    const single = await helper.attachSummaryToVariants({ _id: id, toObject: () => ({ _id: id }) });
    assert.equal(Array.isArray(single), false);

    const many = await helper.attachSummaryToVariants([{ _id: id, toObject: () => ({ _id: id }) }]);
    assert.equal(Array.isArray(many), true);
  } finally {
    helper.summarizeForVariants = original;
  }
});

// ==================== Order Helper: Fulfillment Status (Section 8) ====================

const baseItem = (overrides) => ({
  _id: id,
  variant: id,
  quantity: 3,
  physicalReservedQuantity: 3,
  reservationSource: "physical",
  incomingBatch: null,
  ...overrides,
});

test("hasAwaitingStock is false when every item is fully physically reserved", () => {
  assert.equal(orderHelper.hasAwaitingStock({ items: [baseItem(), baseItem({ quantity: 1, physicalReservedQuantity: 1 })] }), false);
});

test("hasAwaitingStock is true when any item's physical reservation is short of its quantity", () => {
  assert.equal(
    orderHelper.hasAwaitingStock({ items: [baseItem(), baseItem({ quantity: 5, physicalReservedQuantity: 2, reservationSource: "incoming", incomingBatch: id })] }),
    true,
  );
});

test("buildFulfillmentStatus reports not-awaiting with no items when everything is fully reserved", () => {
  const status = orderHelper.buildFulfillmentStatus({ items: [baseItem()] });
  assert.equal(status.awaiting, false);
  assert.equal(status.label, null);
  assert.deepEqual(status.items, []);
});

// ==================== Inventory Availability Classification (Section 9/11) ====================

const baseVariant = (overrides) => ({
  stockQuantity: 0,
  reservedQuantity: 0,
  incomingQuantity: 0,
  availableForPreOrder: 0,
  overdueIncomingBatches: 0,
  ...overrides,
});

test("matchesAvailability: available_now requires unreserved physical stock", () => {
  assert.equal(inventoryController.matchesAvailability(baseVariant({ stockQuantity: 5, reservedQuantity: 2 }), "available_now"), true);
  assert.equal(inventoryController.matchesAvailability(baseVariant({ stockQuantity: 5, reservedQuantity: 5 }), "available_now"), false);
});

test("matchesAvailability: incoming/available_now_and_incoming/out_of_stock/preorder/overdue read their own dedicated field", () => {
  assert.equal(inventoryController.matchesAvailability(baseVariant({ incomingQuantity: 1 }), "incoming"), true);
  assert.equal(inventoryController.matchesAvailability(baseVariant({ stockQuantity: 5, incomingQuantity: 1 }), "available_now_and_incoming"), true);
  assert.equal(inventoryController.matchesAvailability(baseVariant({ stockQuantity: 5, incomingQuantity: 0 }), "available_now_and_incoming"), false);
  assert.equal(inventoryController.matchesAvailability(baseVariant({ stockQuantity: 0 }), "out_of_stock"), true);
  assert.equal(inventoryController.matchesAvailability(baseVariant({ availableForPreOrder: 1 }), "preorder"), true);
  assert.equal(inventoryController.matchesAvailability(baseVariant({ overdueIncomingBatches: 1 }), "overdue"), true);
});

test("matchesAvailability: an unrecognized or absent bucket matches everything (no accidental filtering)", () => {
  assert.equal(inventoryController.matchesAvailability(baseVariant(), undefined), true);
});

test("buildFulfillmentStatus surfaces the awaiting quantity and label for a partially-converted incoming item", () => {
  const arrival = new Date("2026-03-01");
  const status = orderHelper.buildFulfillmentStatus({
    items: [
      baseItem({
        quantity: 5,
        physicalReservedQuantity: 2,
        reservationSource: "incoming",
        incomingBatch: { estimatedArrivalDate: arrival },
      }),
    ],
  });

  assert.equal(status.awaiting, true);
  assert.equal(status.label, "بانتظار وصول البضاعة");
  assert.equal(status.items.length, 1);
  assert.equal(status.items[0].awaitingQuantity, 3);
  assert.deepEqual(status.nearestEstimatedArrivalDate, arrival);
});
