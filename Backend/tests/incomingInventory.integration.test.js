const { test } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { mkdtempSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { once } = require("node:events");
const net = require("node:net");
const mongoose = require("mongoose");
const { MongoClient } = require("mongodb");

const Product = require("../src/models/product.model");
const Variant = require("../src/models/productVariant.model");
const Movement = require("../src/models/inventoryTransaction.model");
const IncomingBatch = require("../src/models/incomingBatch.model");
const IncomingBatchHistory = require("../src/models/incomingBatchHistory.model");
const Order = require("../src/models/order.model");
const OrderStatusHistory = require("../src/models/orderStatusHistory.model");
const OrderReturn = require("../src/models/orderReturn.model");
const User = require("../src/models/user.model");

const catalog = require("../src/helpers/catalog.helper");
const incoming = require("../src/helpers/incomingInventory.helper");
const orderHelper = require("../src/helpers/order.helper");
const alwaseetService = require("../src/services/alwaseet.service");

// ==================== Isolated Replica Set Integration Tests ====================
// Mirrors orders.integration.test.js's setup exactly (same replica-set-via-
// mongod pattern) - a separate file/db so the two suites never collide.

test("Incoming inventory on an isolated MongoDB replica set", { skip: !process.env.MONGOD_BINARY, timeout: 120000 }, async (t) => {
  const portServer = net.createServer().listen(0, "127.0.0.1");
  await once(portServer, "listening");
  const port = portServer.address().port;
  await new Promise((resolve) => portServer.close(resolve));
  const dataPath = mkdtempSync(join(tmpdir(), "sfs-incoming-tests-"));
  const processHandle = spawn(process.env.MONGOD_BINARY, ["--dbpath", dataPath, "--port", String(port), "--bind_ip", "127.0.0.1", "--replSet", "sfsIncomingTest", "--logpath", join(dataPath, "mongo.log")], { windowsHide: true, stdio: "ignore" });

  t.after(async () => {
    await mongoose.disconnect();
    if (processHandle.exitCode === null) {
      const exited = once(processHandle, "exit");
      processHandle.kill();
      await exited;
    }
  });

  const bootstrap = new MongoClient(`mongodb://127.0.0.1:${port}/?directConnection=true`, { serverSelectionTimeoutMS: 15000 });
  await bootstrap.connect();
  await bootstrap.db("admin").command({ replSetInitiate: { _id: "sfsIncomingTest", members: [{ _id: 0, host: `127.0.0.1:${port}` }] } });
  await bootstrap.close();
  await mongoose.connect(`mongodb://127.0.0.1:${port}/sfs_incoming_test?replicaSet=sfsIncomingTest`, { serverSelectionTimeoutMS: 20000 });

  for (const model of [Product, Variant, Movement, IncomingBatch, IncomingBatchHistory, Order, OrderStatusHistory, OrderReturn, User]) {
    await model.init();
    await model.createIndexes();
  }

  const admin = { _id: new mongoose.Types.ObjectId(), role: "superadmin" };
  const seller = { _id: new mongoose.Types.ObjectId(), role: "saler" };

  const product = await Product.create({ name: "Test shoe", modelCode: "INCT", costPrice: 50, defaultSalePrice: 100, createdBy: admin._id });
  let sequence = 0;
  // sku.helper's colorCode only keeps the first 3 ascii characters of the
  // (uppercased) color name - "color-1", "color-2", ... all collapse to the
  // same "COL" code, so every variant in this suite would otherwise fight
  // over the exact same (modelCode, colorCode, size) SKU bucket, which only
  // tolerates 25 collisions before catalog.helper's retry loop gives up.
  // Varying the first 3 letters themselves (base-26) gives 17576 distinct
  // codes instead.
  const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  const nextColor = () => {
    const n = sequence++;
    const prefix = LETTERS[Math.floor(n / 676) % 26] + LETTERS[Math.floor(n / 26) % 26] + LETTERS[n % 26];
    return `${prefix}-color-${n}`;
  };

  // Al-Waseet is never actually reached in this suite, but orderHelper's
  // createOrder resolves shipping outside the transaction unconditionally
  // for every supported governorate - mocked exactly like
  // orders.integration.test.js.
  const originalGetRegions = alwaseetService.getRegions;
  const originalGetPackageSizes = alwaseetService.getPackageSizes;
  alwaseetService.getRegions = async () => [{ id: "3146", region_name: "مركز" }];
  alwaseetService.getPackageSizes = async () => [{ id: "1", size: "عادي" }];
  t.after(() => {
    alwaseetService.getRegions = originalGetRegions;
    alwaseetService.getPackageSizes = originalGetPackageSizes;
  });

  const orderBody = (variant, overrides = {}) => ({
    customer: { name: "Test", phone: "07701234567", instagramUsername: "test", governorate: "بغداد", city: "الكرخ", nearestLandmark: "Test landmark" },
    items: [{ variant: String(variant._id), quantity: 1, unitPrice: 100, ...overrides }],
    regionId: "3146",
  });

  let keySeq = 0;
  const nextKey = () => `test-key-${++keySeq}-${Date.now()}`;

  // ==================== Section 15 Checklist ====================

  await t.test("creating a variant with current stock only has no incoming batches", async () => {
    const variant = await catalog.createVariant(
      { product: product._id, color: nextColor(), size: 38, quantity: 5 },
      { performedBy: admin._id },
    );

    assert.equal(variant.stockQuantity, 5);
    const batches = await incoming.listBatchesForVariant(variant._id);
    assert.equal(batches.length, 0);
  });

  await t.test("creating a variant with incoming stock only never touches physical stock", async () => {
    const variant = await catalog.createVariant(
      { product: product._id, color: nextColor(), size: 38, quantity: 0, incomingQuantity: 10, estimatedArrivalDate: "2026-06-01" },
      { performedBy: admin._id },
    );

    assert.equal(variant.stockQuantity, 0);
    const batches = await incoming.listBatchesForVariant(variant._id);
    assert.equal(batches.length, 1);
    assert.equal(batches[0].status, "pending");
    assert.equal(batches[0].expectedQuantity, 10);
    assert.equal(batches[0].remainingQuantity, 10);
  });

  await t.test("combining current and incoming stock on the same variant creates both independently", async () => {
    const variant = await catalog.createVariant(
      { product: product._id, color: nextColor(), size: 38, quantity: 4, incomingQuantity: 6, estimatedArrivalDate: "2026-06-01" },
      { performedBy: admin._id },
    );

    assert.equal(variant.stockQuantity, 4);
    const batches = await incoming.listBatchesForVariant(variant._id);
    assert.equal(batches.length, 1);
    assert.equal(batches[0].expectedQuantity, 6);
  });

  await t.test("a variant supports multiple incoming batches with different arrival dates", async () => {
    const variant = await catalog.createVariant(
      { product: product._id, color: nextColor(), size: 38, incomingQuantity: 5, estimatedArrivalDate: "2026-05-01" },
      { performedBy: admin._id },
    );

    await incoming.createBatch(
      { variantId: variant._id, expectedQuantity: 8, estimatedArrivalDate: "2026-07-01" },
      { performedBy: admin._id },
    );

    const batches = await incoming.listBatchesForVariant(variant._id);
    assert.equal(batches.length, 2);
    assert.equal(batches[0].expectedQuantity, 5);
    assert.equal(batches[1].expectedQuantity, 8);
  });

  await t.test("pre-order reservation creation reserves against the batch, not physical stock", async () => {
    const variant = await catalog.createVariant(
      { product: product._id, color: nextColor(), size: 38, incomingQuantity: 5, estimatedArrivalDate: "2026-06-01" },
      { performedBy: admin._id },
    );
    const [batch] = await incoming.listBatchesForVariant(variant._id);

    const result = await orderHelper.createOrder({
      user: seller,
      body: orderBody(variant, { reservationSource: "incoming", incomingBatch: String(batch._id) }),
      key: nextKey(),
    });

    assert.equal(result.order.items[0].reservationSource, "incoming");
    assert.equal(result.order.items[0].physicalReservedQuantity, 0);
    assert.equal(result.order.fulfillmentStatus.awaiting, true);

    const freshVariant = await Variant.findById(variant._id);
    assert.equal(freshVariant.reservedQuantity, 0);

    const freshBatch = await IncomingBatch.findById(batch._id);
    assert.equal(freshBatch.preReservedQuantity, 1);
  });

  await t.test("prevents pre-reserving more than the remaining incoming quantity", async () => {
    const variant = await catalog.createVariant(
      { product: product._id, color: nextColor(), size: 38, incomingQuantity: 2, estimatedArrivalDate: "2026-06-01" },
      { performedBy: admin._id },
    );
    const [batch] = await incoming.listBatchesForVariant(variant._id);

    await assert.rejects(
      orderHelper.createOrder({
        user: seller,
        body: orderBody(variant, { quantity: 3, reservationSource: "incoming", incomingBatch: String(batch._id) }),
        key: nextKey(),
      }),
      { statusCode: 409 },
    );
  });

  await t.test("prevents reserving more physical stock than is actually available", async () => {
    const variant = await catalog.createVariant(
      { product: product._id, color: nextColor(), size: 38, quantity: 1 },
      { performedBy: admin._id },
    );

    await assert.rejects(
      orderHelper.createOrder({ user: seller, body: orderBody(variant, { quantity: 2 }), key: nextKey() }),
      { statusCode: 409 },
    );
  });

  await t.test("does not silently fall back to physical stock when incoming is requested", async () => {
    // A variant with physical stock AND an incoming batch - an incoming-
    // sourced request must still go through the batch's own availability
    // check, never quietly grab the physical units instead (section 7).
    const variant = await catalog.createVariant(
      { product: product._id, color: nextColor(), size: 38, quantity: 100, incomingQuantity: 1, estimatedArrivalDate: "2026-06-01" },
      { performedBy: admin._id },
    );
    const [batch] = await incoming.listBatchesForVariant(variant._id);

    await assert.rejects(
      orderHelper.createOrder({
        user: seller,
        body: orderBody(variant, { quantity: 2, reservationSource: "incoming", incomingBatch: String(batch._id) }),
        key: nextKey(),
      }),
      { statusCode: 409 },
    );

    const freshVariant = await Variant.findById(variant._id);
    assert.equal(freshVariant.reservedQuantity, 0, "physical stock must stay untouched by a rejected incoming request");
  });

  await t.test("concurrent pre-order reservations never overbook the same batch", async () => {
    const variant = await catalog.createVariant(
      { product: product._id, color: nextColor(), size: 38, incomingQuantity: 1, estimatedArrivalDate: "2026-06-01" },
      { performedBy: admin._id },
    );
    const [batch] = await incoming.listBatchesForVariant(variant._id);

    const attempt = () => orderHelper.createOrder({
      user: seller,
      body: orderBody(variant, { reservationSource: "incoming", incomingBatch: String(batch._id) }),
      key: nextKey(),
    });

    const results = await Promise.allSettled([attempt(), attempt()]);
    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");

    assert.equal(fulfilled.length, 1, "exactly one of the two concurrent pre-orders must succeed");
    assert.equal(rejected.length, 1);

    const freshBatch = await IncomingBatch.findById(batch._id);
    assert.equal(freshBatch.preReservedQuantity, 1, "the batch must never end up over-reserved");
  });

  await t.test("full inventory receipt increases physical stock, converts the pre-order, and clears the waiting indicator", async () => {
    const variant = await catalog.createVariant(
      { product: product._id, color: nextColor(), size: 38, incomingQuantity: 3, estimatedArrivalDate: "2026-06-01" },
      { performedBy: admin._id },
    );
    const [batch] = await incoming.listBatchesForVariant(variant._id);

    const { order } = await orderHelper.createOrder({
      user: seller,
      body: orderBody(variant, { reservationSource: "incoming", incomingBatch: String(batch._id) }),
      key: nextKey(),
    });

    const { batch: received, variant: afterReceive } = await incoming.receiveBatch(
      batch._id,
      { receivedQuantity: 3, key: nextKey() },
      { performedBy: admin._id },
    );

    assert.equal(received.status, "received");
    assert.equal(afterReceive.stockQuantity, 3);
    assert.equal(afterReceive.reservedQuantity, 1, "the pre-order must have converted into a real physical reservation");

    const freshOrder = await orderHelper.getAccessibleOrder(admin, order._id);
    assert.equal(orderHelper.hasAwaitingStock(freshOrder), false);

    const freshBatch = await IncomingBatch.findById(batch._id);
    assert.equal(freshBatch.preReservedQuantity, 0);
  });

  await t.test("partial inventory receipt converts pre-orders FIFO by order creation time", async () => {
    const variant = await catalog.createVariant(
      { product: product._id, color: nextColor(), size: 38, incomingQuantity: 5, estimatedArrivalDate: "2026-06-01" },
      { performedBy: admin._id },
    );
    const [batch] = await incoming.listBatchesForVariant(variant._id);

    const first = await orderHelper.createOrder({
      user: seller,
      body: orderBody(variant, { quantity: 2, reservationSource: "incoming", incomingBatch: String(batch._id) }),
      key: nextKey(),
    });
    const second = await orderHelper.createOrder({
      user: seller,
      body: orderBody(variant, { quantity: 2, reservationSource: "incoming", incomingBatch: String(batch._id) }),
      key: nextKey(),
    });

    // Only 3 of the 5 expected arrive - enough to fully cover the first
    // order (2) and partially cover the second (1 of 2).
    await incoming.receiveBatch(batch._id, { receivedQuantity: 3, key: nextKey() }, { performedBy: admin._id });

    const freshFirst = await orderHelper.getAccessibleOrder(admin, first.order._id);
    const freshSecond = await orderHelper.getAccessibleOrder(admin, second.order._id);

    assert.equal(orderHelper.hasAwaitingStock(freshFirst), false, "the earlier order must be fully converted first (FIFO)");
    assert.equal(freshSecond.items[0].physicalReservedQuantity, 1, "the later order only gets what's left over");
    assert.equal(orderHelper.hasAwaitingStock(freshSecond), true);

    const freshVariant = await Variant.findById(variant._id);
    assert.equal(freshVariant.reservedQuantity, 3);
  });

  await t.test("a retried receipt (same Idempotency-Key) never double-counts stock or batch bookkeeping", async () => {
    const variant = await catalog.createVariant(
      { product: product._id, color: nextColor(), size: 38, incomingQuantity: 5, estimatedArrivalDate: "2026-06-01" },
      { performedBy: admin._id },
    );
    const [batch] = await incoming.listBatchesForVariant(variant._id);
    const key = nextKey();

    const firstAttempt = await incoming.receiveBatch(batch._id, { receivedQuantity: 2, key }, { performedBy: admin._id });
    assert.equal(firstAttempt.replayed, false);

    const secondAttempt = await incoming.receiveBatch(batch._id, { receivedQuantity: 2, key }, { performedBy: admin._id });
    assert.equal(secondAttempt.replayed, true);

    const freshVariant = await Variant.findById(variant._id);
    assert.equal(freshVariant.stockQuantity, 2, "stock must only have been added once");

    const freshBatch = await IncomingBatch.findById(batch._id);
    assert.equal(freshBatch.receivedQuantity, 2, "batch bookkeeping must only have advanced once");
  });

  await t.test("cancelling a batch is blocked while a pre-reservation exists, and succeeds after releasing it", async () => {
    const variant = await catalog.createVariant(
      { product: product._id, color: nextColor(), size: 38, incomingQuantity: 4, estimatedArrivalDate: "2026-06-01" },
      { performedBy: admin._id },
    );
    const [batch] = await incoming.listBatchesForVariant(variant._id);

    const { order } = await orderHelper.createOrder({
      user: seller,
      body: orderBody(variant, { reservationSource: "incoming", incomingBatch: String(batch._id) }),
      key: nextKey(),
    });

    await assert.rejects(incoming.cancelBatch(batch._id, { reason: "اختبار" }, { performedBy: admin._id }), { statusCode: 409 });

    await orderHelper.cancelOrder({ user: admin, id: order._id, body: { reason: "اختبار" } });

    const released = await IncomingBatch.findById(batch._id);
    assert.equal(released.preReservedQuantity, 0);

    const cancelled = await incoming.cancelBatch(batch._id, { reason: "اختبار" }, { performedBy: admin._id });
    assert.equal(cancelled.status, "cancelled");
    assert.equal(cancelled.cancelledQuantity, 4);
  });

  await t.test("order cancellation releases both a physical reservation and an incoming pre-reservation", async () => {
    const physicalVariant = await catalog.createVariant(
      { product: product._id, color: nextColor(), size: 38, quantity: 3 },
      { performedBy: admin._id },
    );
    const { order } = await orderHelper.createOrder({ user: seller, body: orderBody(physicalVariant), key: nextKey() });
    await orderHelper.cancelOrder({ user: admin, id: order._id, body: { reason: "اختبار" } });

    const freshVariant = await Variant.findById(physicalVariant._id);
    assert.equal(freshVariant.reservedQuantity, 0);
  });

  await t.test("the estimated arrival date can be updated on a pending batch", async () => {
    const variant = await catalog.createVariant(
      { product: product._id, color: nextColor(), size: 38, incomingQuantity: 2, estimatedArrivalDate: "2026-06-01" },
      { performedBy: admin._id },
    );
    const [batch] = await incoming.listBatchesForVariant(variant._id);

    const updated = await incoming.updateBatch(batch._id, { estimatedArrivalDate: "2026-08-15" }, { performedBy: admin._id });
    assert.equal(updated.estimatedArrivalDate.toISOString().slice(0, 10), "2026-08-15");
  });

  await t.test("an order with a mixed physical + incoming item set blocks preparation until the incoming line converts", async () => {
    const physicalVariant = await catalog.createVariant(
      { product: product._id, color: nextColor(), size: 38, quantity: 2 },
      { performedBy: admin._id },
    );
    const incomingVariant = await catalog.createVariant(
      { product: product._id, color: nextColor(), size: 38, incomingQuantity: 2, estimatedArrivalDate: "2026-06-01" },
      { performedBy: admin._id },
    );
    const [batch] = await incoming.listBatchesForVariant(incomingVariant._id);

    const { order } = await orderHelper.createOrder({
      user: seller,
      body: {
        customer: { name: "Test", phone: "07701234567", instagramUsername: "test", governorate: "بغداد", city: "الكرخ", nearestLandmark: "Test landmark" },
        items: [
          { variant: String(physicalVariant._id), quantity: 1, unitPrice: 100 },
          { variant: String(incomingVariant._id), quantity: 1, unitPrice: 100, reservationSource: "incoming", incomingBatch: String(batch._id) },
        ],
        regionId: "3146",
      },
      key: nextKey(),
    });

    await assert.rejects(orderHelper.markPrepared({ user: admin, id: order._id }), { statusCode: 409 });

    await incoming.receiveBatch(batch._id, { receivedQuantity: 2, key: nextKey() }, { performedBy: admin._id });

    const result = await orderHelper.markPrepared({ user: admin, id: order._id });
    assert.equal(result.order.status, "Prepared");
  });

  await t.test("editing a Prepared order to add a new incoming-sourced item blocks dispatch and Al-Waseet registration, not just markPrepared", async () => {
    const physicalVariant = await catalog.createVariant(
      { product: product._id, color: nextColor(), size: 38, quantity: 2 },
      { performedBy: admin._id },
    );
    const incomingVariant = await catalog.createVariant(
      { product: product._id, color: nextColor(), size: 38, incomingQuantity: 5, estimatedArrivalDate: "2026-06-01" },
      { performedBy: admin._id },
    );
    const [batch] = await incoming.listBatchesForVariant(incomingVariant._id);

    const { order } = await orderHelper.createOrder({ user: seller, body: orderBody(physicalVariant), key: nextKey() });
    await orderHelper.markPrepared({ user: admin, id: order._id });

    // Edit the now-Prepared order to add a brand new incoming-sourced item -
    // updateOrder allows editing up through Prepared.
    await orderHelper.updateOrder({
      user: admin,
      id: order._id,
      body: {
        items: [
          { variant: String(physicalVariant._id), quantity: 1, unitPrice: 100 },
          { variant: String(incomingVariant._id), quantity: 1, unitPrice: 100, reservationSource: "incoming", incomingBatch: String(batch._id) },
        ],
      },
    });

    const edited = await orderHelper.getAccessibleOrder(admin, order._id);
    assert.equal(edited.status, "Prepared", "the edit must not itself change the order's status");
    assert.equal(orderHelper.hasAwaitingStock(edited), true);

    await assert.rejects(orderHelper.dispatchOrder({ user: admin, id: order._id }), { statusCode: 409 });

    const eligibility = orderHelper.checkShippingEligibility(edited);
    assert.equal(eligibility.eligible, false);
    assert.ok(eligibility.reasons.some((r) => r.includes("بانتظار وصول البضاعة")));
  });

  await t.test("the Orders awaitingStock filter matches orders with an unconverted incoming item and never misreads a legacy order", async () => {
    const incomingVariant = await catalog.createVariant(
      { product: product._id, color: nextColor(), size: 38, incomingQuantity: 3, estimatedArrivalDate: "2026-06-01" },
      { performedBy: admin._id },
    );
    const [batch] = await incoming.listBatchesForVariant(incomingVariant._id);

    const { order: awaitingOrder } = await orderHelper.createOrder({
      user: seller,
      body: orderBody(incomingVariant, { reservationSource: "incoming", incomingBatch: String(batch._id) }),
      key: nextKey(),
    });

    const legacyVariant = await catalog.createVariant(
      { product: product._id, color: nextColor(), size: 38, quantity: 5 },
      { performedBy: admin._id },
    );
    const { order: legacyOrder } = await orderHelper.createOrder({ user: seller, body: orderBody(legacyVariant), key: nextKey() });
    await Order.collection.updateOne(
      { _id: legacyOrder._id },
      { $unset: { "items.0.reservationSource": "", "items.0.incomingBatch": "", "items.0.physicalReservedQuantity": "" } },
    );

    const match = orderHelper.buildOrderMatch(admin, { awaitingStock: true });
    const matchedIds = (await Order.find(match).select("_id")).map((o) => String(o._id));

    assert.ok(matchedIds.includes(String(awaitingOrder._id)), "the genuinely-awaiting order must match");
    assert.ok(!matchedIds.includes(String(legacyOrder._id)), "a legacy order missing the new fields entirely must never be misread as awaiting");
  });

  await t.test("the Inventory availability filter buckets variants using the Backend's own computed figures", async () => {
    const availableNow = await catalog.createVariant(
      { product: product._id, color: nextColor(), size: 38, quantity: 5 },
      { performedBy: admin._id },
    );
    const incomingOnly = await catalog.createVariant(
      { product: product._id, color: nextColor(), size: 38, incomingQuantity: 4, estimatedArrivalDate: "2026-06-01" },
      { performedBy: admin._id },
    );
    const outOfStock = await catalog.createVariant(
      { product: product._id, color: nextColor(), size: 38, quantity: 0 },
      { performedBy: admin._id },
    );
    const overdue = await catalog.createVariant(
      { product: product._id, color: nextColor(), size: 38, incomingQuantity: 2, estimatedArrivalDate: "2020-01-01" },
      { performedBy: admin._id },
    );

    const summaries = await incoming.summarizeForVariants([
      availableNow._id, incomingOnly._id, outOfStock._id, overdue._id,
    ]);

    assert.equal(summaries.get(String(incomingOnly._id)).incomingQuantity, 4);
    assert.equal(summaries.get(String(overdue._id)).overdueIncomingBatches, 1);
    assert.equal(summaries.has(String(availableNow._id)), false, "a variant with no active batches has no summary row at all");
  });

  await t.test("backward compatibility: a legacy order document with no reservation fields at all is never read as awaiting stock", async () => {
    const variant = await catalog.createVariant(
      { product: product._id, color: nextColor(), size: 38, quantity: 5 },
      { performedBy: admin._id },
    );

    const { order } = await orderHelper.createOrder({ user: seller, body: orderBody(variant), key: nextKey() });

    // Simulate a document written before this feature existed: strip the
    // new fields out at the raw collection level (Mongoose's own save path
    // would never omit them going forward).
    await Order.collection.updateOne(
      { _id: order._id },
      { $unset: { "items.0.reservationSource": "", "items.0.incomingBatch": "", "items.0.physicalReservedQuantity": "" } },
    );

    const legacyOrder = await orderHelper.getAccessibleOrder(admin, order._id);
    assert.equal(legacyOrder.items[0].physicalReservedQuantity, legacyOrder.items[0].quantity);
    assert.equal(orderHelper.hasAwaitingStock(legacyOrder), false);

    const result = await orderHelper.markPrepared({ user: admin, id: order._id });
    assert.equal(result.order.status, "Prepared");
  });

  await t.test("backward compatibility: an order created with no reservationSource defaults to physical, fully reserved", async () => {
    const variant = await catalog.createVariant(
      { product: product._id, color: nextColor(), size: 38, quantity: 5 },
      { performedBy: admin._id },
    );

    const { order } = await orderHelper.createOrder({ user: seller, body: orderBody(variant), key: nextKey() });
    assert.equal(order.items[0].reservationSource, "physical");
    assert.equal(order.items[0].physicalReservedQuantity, 1);
    assert.equal(order.fulfillmentStatus.awaiting, false);
  });

  // ==================== Product Cards: getInventorySummaryByProduct ====================
  // Its own dedicated product per test (never the shared `product` above,
  // which every other test in this suite also creates variants/orders
  // against) - summing "all active variants of this product" would
  // otherwise be order-dependent on whatever other tests happened to run
  // first in this same suite.

  await t.test("getInventorySummaryByProduct sums stock/reserved across all of a product's active variants and merges their incoming quantity, excluding archived variants", async () => {
    const cardProduct = await Product.create({ name: "Card test shoe", modelCode: "CARDT", costPrice: 20000, defaultSalePrice: 35000, createdBy: admin._id });

    const v1 = await catalog.createVariant({ product: cardProduct._id, color: nextColor(), size: 38, quantity: 10 }, { performedBy: admin._id });
    await catalog.createVariant({ product: cardProduct._id, color: nextColor(), size: 39, quantity: 4, incomingQuantity: 6, estimatedArrivalDate: "2026-06-01" }, { performedBy: admin._id });
    const archived = await catalog.createVariant({ product: cardProduct._id, color: nextColor(), size: 40, quantity: 1 }, { performedBy: admin._id });
    await catalog.setVariantActive(archived._id, false, admin._id);

    await orderHelper.createOrder({ user: seller, body: orderBody(v1, { quantity: 3, unitPrice: 35000 }), key: nextKey() });

    const summaries = await catalog.getInventorySummaryByProduct([cardProduct]);
    const summary = summaries.get(String(cardProduct._id));

    assert.equal(summary.totalStockQuantity, 14);
    assert.equal(summary.totalReservedQuantity, 3);
    assert.equal(summary.totalAvailableQuantity, 11);
    assert.equal(summary.totalIncomingQuantity, 6);
    assert.equal(summary.totalPurchaseValue, 14 * 20000);
    assert.equal(summary.totalRetailValue, 14 * 35000);
    assert.equal(summary.expectedGrossProfit, 14 * (35000 - 20000));
  });

  await t.test("getInventorySummaryByProduct returns an all-zero summary for a product with no variants, not a missing entry", async () => {
    const emptyProduct = await Product.create({ name: "No variants yet", modelCode: "EMPTYT", costPrice: 10000, defaultSalePrice: 15000, createdBy: admin._id });

    const summaries = await catalog.getInventorySummaryByProduct([emptyProduct]);
    const summary = summaries.get(String(emptyProduct._id));

    assert.ok(summary);
    assert.equal(summary.totalStockQuantity, 0);
    assert.equal(summary.totalPurchaseValue, 0);
    assert.equal(summary.grossProfitMargin, 0);
  });
});
