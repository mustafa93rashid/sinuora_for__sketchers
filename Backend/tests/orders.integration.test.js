// Al-Waseet sync-status tests below need config.isConfigured() to be true
// (matching a real deployment's .env) even though every actual network
// call in this suite is mocked - must be set before the first require of
// src/config/alwaseet.js (transitively, via alwaseet.service.js below).
process.env.ALWASEET_USERNAME ||= "test-user";
process.env.ALWASEET_PASSWORD ||= "test-pass";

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
const Order = require("../src/models/order.model");
const Return = require("../src/models/orderReturn.model");
const History = require("../src/models/orderStatusHistory.model");
const Product = require("../src/models/product.model");
const Variant = require("../src/models/productVariant.model");
const Movement = require("../src/models/inventoryTransaction.model");
const User = require("../src/models/user.model");
const { OrderIssue } = require("../src/models/orderIssue.model");
const AlwaseetSyncEvent = require("../src/models/alwaseetSyncEvent.model");
const helper = require("../src/helpers/order.helper");
const issueHelper = require("../src/helpers/orderIssue.helper");
const inventory = require("../src/helpers/inventory.helper");
const catalog = require("../src/helpers/catalog.helper");
const alwaseetService = require("../src/services/alwaseet.service");

// ==================== Isolated Replica Set Integration Tests ====================

test("Orders on an isolated MongoDB replica set", { skip: !process.env.MONGOD_BINARY, timeout: 120000 }, async (t) => {
  const portServer = net.createServer().listen(0, "127.0.0.1");
  await once(portServer, "listening");
  const port = portServer.address().port;
  await new Promise((resolve) => portServer.close(resolve));
  const dataPath = mkdtempSync(join(tmpdir(), "sfs-orders-tests-"));
  const processHandle = spawn(process.env.MONGOD_BINARY, ["--dbpath", dataPath, "--port", String(port), "--bind_ip", "127.0.0.1", "--replSet", "sfsOrdersTest", "--logpath", join(dataPath, "mongo.log")], { windowsHide: true, stdio: "ignore" });
  let server;
  let socketServer;
  t.after(async () => {
    if (socketServer) await new Promise(resolve => socketServer.close(resolve));
    if (server?.listening) await new Promise((resolve) => server.close(resolve));
    await mongoose.disconnect();
    if (processHandle.exitCode === null) {
      const exited = once(processHandle, "exit");
      processHandle.kill();
      await exited;
    }
  });
  const bootstrap = new MongoClient(`mongodb://127.0.0.1:${port}/?directConnection=true`, { serverSelectionTimeoutMS: 15000 });
  await bootstrap.connect();
  await bootstrap.db("admin").command({ replSetInitiate: { _id: "sfsOrdersTest", members: [{ _id: 0, host: `127.0.0.1:${port}` }] } });
  await bootstrap.close();
  await mongoose.connect(`mongodb://127.0.0.1:${port}/sfs_orders_test?replicaSet=sfsOrdersTest`, { serverSelectionTimeoutMS: 20000 });
  // ProductVariant sets autoIndex:false (to avoid a background index-sync
  // crash on a stale pre-existing index - see variantSku.migration.js),
  // which also makes .init() skip its indexes. createIndexes() is an
  // explicit call and always builds them regardless, matching what
  // config/startup.js does for real at application boot.
  for (const model of [Order, Return, History, Product, Variant, Movement, User, OrderIssue, AlwaseetSyncEvent]) { await model.init(); await model.createIndexes(); }
  const seller = { _id: new mongoose.Types.ObjectId(), role: "saler" };
  const admin = { _id: new mongoose.Types.ObjectId(), role: "superadmin" };
  const other = { _id: new mongoose.Types.ObjectId(), role: "saler" };
  const manager = { _id: new mongoose.Types.ObjectId(), role: "manager" };
  const followUp = { _id: new mongoose.Types.ObjectId(), role: "follow-up" };
  const product = await Product.create({ name: "Test shoe", modelCode: "TEST", createdBy: admin._id });
  let sequence = 0;
  const variant = (stock) => { const n = ++sequence; return Variant.create({ product: product._id, color: `color-${n}`, size: 38, sku: `TEST-SKU-${n}`, stockQuantity: stock }); };
  const body = (...variants) => ({ customer: { name: "Test", phone: "07701234567", instagramUsername: "test", governorate: "بغداد", city: "الكرخ", nearestLandmark: "Test landmark" }, items: variants.map((v) => ({ variant: String(v._id), quantity: 1, unitPrice: 100 })), regionId: "3146" });
  const create = (value, key, user = seller) => helper.createOrder({ user, body: value, key });

  // ==================== Global Al-Waseet Mock (order-form integration) ====================
  // Every supported-governorate order creation/edit now resolves a region
  // at save time (helper.resolveShippingSelection) - mocked globally for
  // this entire suite so no test hits the real Al-Waseet API, matching the
  // "mocked responses only" convention already used by the Phase 4/5
  // registration tests further below. "3146" is accepted as a valid region
  // for any city here, since this mock ignores the requested city id.
  const originalGetRegions = alwaseetService.getRegions;
  const originalGetPackageSizes = alwaseetService.getPackageSizes;
  alwaseetService.getRegions = async () => [{ id: "3146", region_name: "مركز" }];
  alwaseetService.getPackageSizes = async () => [{ id: "1", size: "عادي" }];
  t.after(() => {
    alwaseetService.getRegions = originalGetRegions;
    alwaseetService.getPackageSizes = originalGetPackageSizes;
  });

  await t.test("Create snapshots, reservations and history atomically; replay returns same order", async () => {
    const v = await variant(3);
    const result = await create(body(v), "create-0001");
    assert.equal(result.order.status, "New");
    assert.equal(result.order.subtotal, 100);
    assert.equal(result.order.items[0].productSnapshot.color, v.color);
    assert.equal(result.order.idempotencyKey, undefined);
    assert.equal((await Variant.findById(v._id)).reservedQuantity, 1);
    assert.equal((await Variant.findById(v._id)).stockQuantity, 3);
    assert.equal(await Movement.countDocuments({ order: result.order._id }), 1);
    assert.equal(await History.countDocuments({ order: result.order._id, toStatus: "New" }), 1);
    const replay = await create(body(v), "create-0001");
    assert.equal(replay.replayed, true);
    assert.equal(String(replay.order._id), String(result.order._id));
    const changed = body(v); changed.items[0].quantity = 2;
    await assert.rejects(create(changed, "create-0001"), { statusCode: 409 });
    assert.equal((await Variant.findById(v._id)).reservedQuantity, 1);
  });

  await t.test("Two sales of the last unit allow exactly one order", async () => {
    const v = await variant(1);
    const results = await Promise.allSettled([create(body(v), "last-unit-a"), create(body(v), "last-unit-b", other)]);
    assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
    assert.equal((await Variant.findById(v._id)).reservedQuantity, 1);
    assert.equal(await Movement.countDocuments({ variant: v._id }), 1);
  });

  await t.test("Concurrent identical requests reserve once", async () => {
    const v = await variant(4);
    const results = await Promise.all([create(body(v), "same-key-001"), create(body(v), "same-key-001")]);
    assert.equal(String(results[0].order._id), String(results[1].order._id));
    assert.equal((await Variant.findById(v._id)).reservedQuantity, 1);
    assert.equal(await Movement.countDocuments({ variant: v._id }), 1);
  });

  await t.test("Failure on second item rolls back the first reservation and order", async () => {
    const first = await variant(2);
    const second = await variant(0);
    await assert.rejects(create(body(first, second), "rollback-001"), { statusCode: 409 });
    assert.equal((await Variant.findById(first._id)).reservedQuantity, 0);
    assert.equal(await Order.countDocuments({ idempotencyKey: "rollback-001" }), 0);
    assert.equal(await Movement.countDocuments({ variant: first._id }), 0);
  });

  await t.test("History write failure rolls back order and inventory", async () => {
    const v = await variant(2);
    const original = History.prototype.save;
    History.prototype.save = async () => { throw new Error("Injected history failure"); };
    try { await assert.rejects(create(body(v), "history-fail"), /Injected history failure/); }
    finally { History.prototype.save = original; }
    assert.equal((await Variant.findById(v._id)).reservedQuantity, 0);
    assert.equal(await Movement.countDocuments({ variant: v._id }), 0);
    assert.equal(await Order.countDocuments({ idempotencyKey: "history-fail" }), 0);
  });

  await t.test("Standalone inventory write failure rolls back stock", async () => {
    const v = await variant(2);
    const original = inventory.createTransaction;
    inventory.createTransaction = async () => { throw new Error("Injected movement failure"); };
    try { await assert.rejects(inventory.addStock({ variantId: v._id, quantity: 3, performedBy: admin._id }), /Injected movement failure/); }
    finally { inventory.createTransaction = original; }
    assert.equal((await Variant.findById(v._id)).stockQuantity, 2);
  });

  await t.test("Concurrent stock additions are retained and return a usable document", async () => {
    const v = await variant(2);
    await Promise.all([
      inventory.addStock({ variantId: v._id, quantity: 2, performedBy: admin._id }),
      inventory.addStock({ variantId: v._id, quantity: 3, performedBy: admin._id }),
    ]);
    assert.equal((await Variant.findById(v._id)).stockQuantity, 7);
    const result = await inventory.addStock({ variantId: v._id, quantity: 1, performedBy: admin._id });
    await result.populate({ path: "product", select: "name" });
    assert.equal(result.product.name, "Test shoe");
  });

  await t.test("Concurrent cancellation releases once and retains history", async () => {
    const v = await variant(2);
    const result = await create(body(v), "cancel-0001");
    const cancel = () => helper.cancelOrder({ user: admin, id: String(result.order._id), body: { reason: "Customer cancelled" } });
    await Promise.all([cancel(), cancel()]);
    assert.equal((await Variant.findById(v._id)).reservedQuantity, 0);
    assert.equal((await Variant.findById(v._id)).stockQuantity, 2);
    assert.equal(await Movement.countDocuments({ variant: v._id, type: "RELEASE_RESERVE" }), 1);
    assert.equal(await History.countDocuments({ order: result.order._id }), 2);
    const replay = await create(body(v), "cancel-0001");
    assert.equal(replay.order.status, "Cancelled");
    assert.equal((await Variant.findById(v._id)).reservedQuantity, 0);
  });

  // ==================== Orders Page: Stats And Filter Matching ====================

  await t.test("getOrderStats aggregates counts/units/financials across the matching date range, redacts financials for follow-up, and buildOrderMatch applies status/governorate/date filters", async () => {
    const uniqueName = `StatsCustomer-${++sequence}`;
    const makeBody = (v) => ({
      customer: { name: uniqueName, phone: "07701234567", instagramUsername: "test", governorate: "أربيل", city: "المركز", nearestLandmark: "Test landmark" },
      items: [{ variant: String(v._id), quantity: 2, unitPrice: 50 }],
      regionId: "3146",
    });

    const newOrder = await create(makeBody(await variant(5)), `stats-new-${++sequence}`);
    const toDeliver = await create(makeBody(await variant(5)), `stats-deliver-${++sequence}`);

    await helper.startPreparing({ user: manager, id: String(toDeliver.order._id) });
    await helper.markPrepared({ user: manager, id: String(toDeliver.order._id) });
    await helper.dispatchOrder({ user: manager, id: String(toDeliver.order._id) });
    await helper.deliverOrder({ user: followUp, id: String(toDeliver.order._id) });

    const stats = await helper.getOrderStats(admin, { search: uniqueName });
    assert.equal(stats.totalOrders, 2);
    assert.equal(stats.newOrders, 1);
    assert.equal(stats.deliveredOrders, 1);
    assert.equal(stats.totalOrderedUnits, 4);
    assert.equal(stats.deliveredRevenue, 100);
    assert.equal(stats.averageDeliveredOrderValue, 100);
    assert.equal(stats.cancellationRate, 0);

    const governorateMatch = helper.buildOrderMatch(admin, { governorate: "أربيل", search: uniqueName });
    assert.equal(await Order.countDocuments(governorateMatch), 2);

    const statusMatch = helper.buildOrderMatch(admin, { status: "Delivered,Cancelled", search: uniqueName });
    assert.equal(await Order.countDocuments(statusMatch), 1);

    const futureRangeMatch = helper.buildOrderMatch(admin, { search: uniqueName, dateFrom: new Date(Date.now() + 86400000).toISOString() });
    assert.equal(await Order.countDocuments(futureRangeMatch), 0);

    // follow-up's scope excludes "New" entirely, so only the delivered order
    // is visible to it, and financial fields must be stripped (audit
    // finding H-1's rule, reused by the Orders page stats endpoint).
    const followUpStats = await helper.getOrderStats(followUp, { search: uniqueName });
    assert.equal(followUpStats.totalOrders, 1);
    assert.equal(followUpStats.deliveredOrders, 1);
    assert.equal(followUpStats.deliveredRevenue, undefined);
    assert.equal(followUpStats.totalOrderValue, undefined);
    assert.equal(followUpStats.averageDeliveredOrderValue, undefined);
    void newOrder;
  });

  // ==================== Order Lifecycle: Scheduling, Shipping, Cancellation ====================

  await t.test("Scheduling a New order sets its fields, is rejected without a reason or date, and is now available to any Sales Employee (not just the order's creator)", async () => {
    const v = await variant(5);
    const order = await create(body(v), `schedule-new-${++sequence}`);
    const id = String(order.order._id);

    await assert.rejects(helper.scheduleOrder({ user: seller, id, body: { scheduledDate: "2026-03-10" } }), { statusCode: 400 });
    await assert.rejects(helper.scheduleOrder({ user: seller, id, body: { reason: "بناءً على طلب الزبون" } }), { statusCode: 400 });
    await assert.rejects(helper.scheduleOrder({ user: followUp, id, body: { reason: "بناءً على طلب الزبون", scheduledDate: "2026-03-10" } }), { statusCode: 403 });

    // Full sales-team collaboration - `other` didn't create this order
    // (`seller` did), but can still schedule it; createdBy never transfers
    // to whoever actually performs the action.
    const result = await helper.scheduleOrder({ user: other, id, body: { reason: "بناءً على طلب الزبون", scheduledDate: "2026-03-10", scheduledTime: "14:00" } });
    assert.equal(result.order.status, "Scheduled");
    assert.equal(result.order.schedulingReason, "بناءً على طلب الزبون");
    assert.equal(String(result.order.scheduledBy), String(other._id));
    assert.equal(String(result.order.createdBy), String(seller._id));
    assert.equal(new Date(result.order.scheduledFor).toISOString(), "2026-03-10T11:00:00.000Z");

    const history = await History.find({ order: id }).sort({ createdAt: 1 });
    assert.equal(history.at(-1).fromStatus, "New");
    assert.equal(history.at(-1).toStatus, "Scheduled");
    assert.equal(history.at(-1).reason, "بناءً على طلب الزبون");
    // Activity history attributes the employee who actually acted, not the
    // order's original creator.
    assert.equal(String(history.at(-1).changedBy), String(other._id));

    // Reservation must be untouched by scheduling.
    assert.equal((await Variant.findById(v._id)).reservedQuantity, 1);
  });

  await t.test("Rescheduling overwrites the current schedule but keeps the earlier schedule event in the timeline", async () => {
    const v = await variant(5);
    const order = await create(body(v), `schedule-re-${++sequence}`);
    const id = String(order.order._id);

    await helper.scheduleOrder({ user: manager, id, body: { reason: "الزبون غير متاح", scheduledDate: "2026-03-10" } });
    const rescheduled = await helper.scheduleOrder({ user: manager, id, body: { reason: "انتظار توفر قطعة", scheduledDate: "2026-03-15", scheduledTime: "09:30", note: "تأكيد لاحقًا" } });

    assert.equal(rescheduled.order.status, "Scheduled");
    assert.equal(rescheduled.order.schedulingReason, "انتظار توفر قطعة");
    assert.equal(rescheduled.order.schedulingNote, "تأكيد لاحقًا");

    const history = await History.find({ order: id, toStatus: "Scheduled" }).sort({ createdAt: 1 });
    assert.equal(history.length, 2);
    assert.equal(history[0].reason, "الزبون غير متاح"); // earlier schedule event preserved
    assert.equal(history[0].fromStatus, "New");
    assert.equal(history[1].reason, "انتظار توفر قطعة");
    assert.equal(history[1].fromStatus, "Scheduled");
  });

  await t.test("Shipping (markPrepared) takes New, Scheduled, or legacy Preparing orders straight to Prepared without touching inventory, recording the real prior status", async () => {
    const vNew = await variant(3);
    const newOrder = await create(body(vNew), `ship-new-${++sequence}`);
    const shippedFromNew = await helper.markPrepared({ user: manager, id: String(newOrder.order._id) });
    assert.equal(shippedFromNew.order.status, "Prepared");
    assert.equal(String(shippedFromNew.order.preparedBy), String(manager._id));
    assert.equal((await Variant.findById(vNew._id)).reservedQuantity, 1); // still reserved, not confirmed as sold

    const vScheduled = await variant(3);
    const scheduledOrder = await create(body(vScheduled), `ship-scheduled-${++sequence}`);
    await helper.scheduleOrder({ user: manager, id: String(scheduledOrder.order._id), body: { reason: "سبب آخر", scheduledDate: "2026-03-20" } });
    const shippedFromScheduled = await helper.markPrepared({ user: manager, id: String(scheduledOrder.order._id) });
    assert.equal(shippedFromScheduled.order.status, "Prepared");
    const historyScheduled = await History.find({ order: scheduledOrder.order._id }).sort({ createdAt: 1 });
    assert.equal(historyScheduled.at(-1).fromStatus, "Scheduled"); // actual prior status, not a hardcoded guess

    const vLegacy = await variant(3);
    const legacyOrder = await create(body(vLegacy), `ship-legacy-${++sequence}`);
    await helper.startPreparing({ user: manager, id: String(legacyOrder.order._id) }); // old intermediate step, back-compat only
    const shippedFromLegacy = await helper.markPrepared({ user: manager, id: String(legacyOrder.order._id) });
    assert.equal(shippedFromLegacy.order.status, "Prepared");

    await assert.rejects(helper.markPrepared({ user: seller, id: String(newOrder.order._id) }), { statusCode: 403 }); // seller cannot ship
  });

  await t.test("A Scheduled order can be cancelled, releasing its reservation", async () => {
    const v = await variant(4);
    const order = await create(body(v), `schedule-cancel-${++sequence}`);
    const id = String(order.order._id);
    await helper.scheduleOrder({ user: seller, id, body: { reason: "انتظار تأكيد الزبون", scheduledDate: "2026-03-12" } });

    const cancelled = await helper.cancelOrder({ user: seller, id, body: { reason: "الزبون ألغى الطلب" } });
    assert.equal(cancelled.order.status, "Cancelled");
    assert.equal((await Variant.findById(v._id)).reservedQuantity, 0);
  });

  await t.test("getOrderStats counts Scheduled orders separately from New", async () => {
    const uniqueName = `LifecycleStats-${++sequence}`;
    const makeBody = (v) => ({
      customer: { name: uniqueName, phone: "07701234567", governorate: "بغداد", city: "الكرخ", nearestLandmark: "Test landmark" },
      items: [{ variant: String(v._id), quantity: 1, unitPrice: 50 }],
      regionId: "3146",
    });
    const stays = await create(makeBody(await variant(2)), `stats-stays-new-${++sequence}`);
    const toSchedule = await create(makeBody(await variant(2)), `stats-to-schedule-${++sequence}`);
    await helper.scheduleOrder({ user: manager, id: String(toSchedule.order._id), body: { reason: "سبب آخر", scheduledDate: "2026-03-18" } });

    const stats = await helper.getOrderStats(admin, { search: uniqueName });
    assert.equal(stats.totalOrders, 2);
    assert.equal(stats.newOrders, 1);
    assert.equal(stats.scheduledOrders, 1);
    void stays;
  });

  await t.test("Adjustment cannot reduce physical stock below a concurrent reservation", async () => {
    const v = await variant(1);
    await Promise.allSettled([create(body(v), "adjust-race"), inventory.adjustStock({ variantId: v._id, newQuantity: 0, performedBy: admin._id })]);
    const current = await Variant.findById(v._id);
    assert.ok(current.stockQuantity >= current.reservedQuantity);
  });

  await t.test("Inactive products and invalid quantities do not change inventory", async () => {
    const v = await variant(3);
    await Product.updateOne({ _id: product._id }, { isActive: false });
    try { await assert.rejects(create(body(v), "inactive-001"), { statusCode: 404 }); }
    finally { await Product.updateOne({ _id: product._id }, { isActive: true }); }
    await assert.rejects(inventory.reserveStock({ variantId: v._id, quantity: -1, performedBy: seller._id }), { statusCode: 400 });
    assert.equal((await Variant.findById(v._id)).reservedQuantity, 0);
  });

  // ==================== Product Variant Quantity / Inventory Integration ====================

  await t.test("Creating a variant with a positive initial quantity records a single IN transaction", async () => {
    const v = await catalog.createVariant({ product: product._id, color: `pv-create-${++sequence}`, size: 38, quantity: 5 }, { performedBy: admin._id });
    assert.equal(v.stockQuantity, 5);
    assert.equal(v.identityLocked, true);
    const movements = await Movement.find({ variant: v._id });
    assert.equal(movements.length, 1);
    assert.equal(movements[0].type, "IN");
    assert.equal(movements[0].stockBefore, 0);
    assert.equal(movements[0].stockAfter, 5);
    assert.equal(movements[0].quantity, 5);
    assert.equal(String(movements[0].performedBy), String(admin._id));
    assert.ok(movements[0].reason);
  });

  await t.test("Creating a variant with zero quantity records no inventory transaction", async () => {
    const v = await catalog.createVariant({ product: product._id, color: `pv-zero-${++sequence}`, size: 38, quantity: 0 }, { performedBy: admin._id });
    assert.equal(v.stockQuantity, 0);
    assert.equal(v.identityLocked, false);
    assert.equal(await Movement.countDocuments({ variant: v._id }), 0);
  });

  await t.test("Creating a variant without a quantity field defaults to zero stock and no transaction", async () => {
    const v = await catalog.createVariant({ product: product._id, color: `pv-omit-${++sequence}` , size: 38 }, { performedBy: admin._id });
    assert.equal(v.stockQuantity, 0);
    assert.equal(await Movement.countDocuments({ variant: v._id }), 0);
  });

  await t.test("A failed inventory write during creation rolls back the whole variant, not just the stock figure", async () => {
    const color = `pv-rollback-${++sequence}`;
    const original = inventory.createTransaction;
    inventory.createTransaction = async () => { throw new Error("Injected creation failure"); };
    try {
      await assert.rejects(catalog.createVariant({ product: product._id, color, size: 38, quantity: 4 }, { performedBy: admin._id }), /Injected creation failure/);
    } finally { inventory.createTransaction = original; }
    assert.equal(await Variant.countDocuments({ product: product._id, color }), 0);
  });

  await t.test("Increasing a variant's stock via updateVariant records an ADJUSTMENT with correct before/after", async () => {
    const v = await catalog.createVariant({ product: product._id, color: `pv-up-${++sequence}`, size: 38, quantity: 2 }, { performedBy: admin._id });
    const updated = await catalog.updateVariant(v._id, { quantity: 9 }, { performedBy: admin._id });
    assert.equal(updated.stockQuantity, 9);
    const movement = await Movement.findOne({ variant: v._id, type: "ADJUSTMENT" });
    assert.equal(movement.stockBefore, 2);
    assert.equal(movement.stockAfter, 9);
    assert.equal(movement.quantity, 7);
  });

  await t.test("Decreasing a variant's stock via updateVariant records an ADJUSTMENT", async () => {
    const v = await catalog.createVariant({ product: product._id, color: `pv-down-${++sequence}`, size: 38, quantity: 9 }, { performedBy: admin._id });
    const updated = await catalog.updateVariant(v._id, { quantity: 4 }, { performedBy: admin._id });
    assert.equal(updated.stockQuantity, 4);
    const movement = await Movement.findOne({ variant: v._id, type: "ADJUSTMENT" });
    assert.equal(movement.stockBefore, 9);
    assert.equal(movement.stockAfter, 4);
    assert.equal(movement.quantity, 5);
  });

  await t.test("Saving a variant with an unchanged quantity creates no inventory transaction", async () => {
    const v = await catalog.createVariant({ product: product._id, color: `pv-noop-${++sequence}`, size: 38, quantity: 6 }, { performedBy: admin._id });
    const updated = await catalog.updateVariant(v._id, { quantity: 6 }, { performedBy: admin._id });
    assert.equal(updated.stockQuantity, 6);
    assert.equal(await Movement.countDocuments({ variant: v._id }), 1); // only the original IN
  });

  await t.test("Reducing stock below the reserved quantity is rejected and leaves inventory untouched", async () => {
    const v = await catalog.createVariant({ product: product._id, color: `pv-reserved-${++sequence}`, size: 38, quantity: 5 }, { performedBy: admin._id });
    await inventory.reserveStock({ variantId: v._id, quantity: 3, order: product._id, orderItem: product._id, performedBy: admin._id });
    await assert.rejects(catalog.updateVariant(v._id, { quantity: 2 }, { performedBy: admin._id }), { statusCode: 409 });
    const current = await Variant.findById(v._id);
    assert.equal(current.stockQuantity, 5);
    assert.equal(current.reservedQuantity, 3);
    assert.equal(await Movement.countDocuments({ variant: v._id, type: "ADJUSTMENT" }), 0);
  });

  await t.test("A stale expectedStockQuantity is rejected before any inventory transaction is attempted", async () => {
    const v = await catalog.createVariant({ product: product._id, color: `pv-stale-${++sequence}`, size: 38, quantity: 5 }, { performedBy: admin._id });
    // Someone else adjusts the stock via the Inventory page while our form is still open.
    await inventory.adjustStock({ variantId: v._id, newQuantity: 8, performedBy: admin._id });
    await assert.rejects(
      catalog.updateVariant(v._id, { quantity: 10, expectedStockQuantity: 5 }, { performedBy: admin._id }),
      { statusCode: 409 },
    );
    const current = await Variant.findById(v._id);
    assert.equal(current.stockQuantity, 8); // untouched by the rejected attempt
    assert.equal(await Movement.countDocuments({ variant: v._id, type: "ADJUSTMENT" }), 1); // only the earlier adjustStock call
  });

  await t.test("Color/size/SKU stay locked once a variant has stock history, independent of quantity edits", async () => {
    const v = await catalog.createVariant({ product: product._id, color: `pv-locked-${++sequence}`, size: 38, quantity: 3 }, { performedBy: admin._id });
    await assert.rejects(catalog.updateVariant(v._id, { color: "changed" }, { performedBy: admin._id }), { statusCode: 409 });
    const updated = await catalog.updateVariant(v._id, { quantity: 6 }, { performedBy: admin._id });
    assert.equal(updated.stockQuantity, 6);
    assert.equal(updated.color, v.color);
  });

  // ==================== Bulk Variant Creation ====================

  await t.test("Bulk creation makes one independent, individually-stocked variant per size with unique SKUs", async () => {
    const color = `bulk-${++sequence}`;
    const created = await catalog.createVariantsBulk(
      { product: product._id, color, sizes: [{ size: 36, quantity: 3 }, { size: 37, quantity: 0 }, { size: 38.5, quantity: 4 }] },
      { performedBy: admin._id },
    );
    assert.equal(created.length, 3);
    assert.ok(created.every((v) => v.color === color));
    assert.equal(new Set(created.map((v) => v.sku)).size, 3);
    const bySize = Object.fromEntries(created.map((v) => [v.size, v]));
    assert.equal(bySize[36].stockQuantity, 3);
    assert.equal(bySize[37].stockQuantity, 0);
    assert.equal(bySize[38.5].stockQuantity, 4);
    assert.equal(await Movement.countDocuments({ variant: bySize[36]._id, type: "IN" }), 1);
    assert.equal(await Movement.countDocuments({ variant: bySize[37]._id }), 0);
    assert.equal(bySize[36].identityLocked, true);
    assert.equal(bySize[37].identityLocked, false);
  });

  await t.test("Bulk creation rejects duplicate sizes within the same request and creates nothing", async () => {
    const color = `bulk-dup-form-${++sequence}`;
    await assert.rejects(
      catalog.createVariantsBulk({ product: product._id, color, sizes: [{ size: 36, quantity: 1 }, { size: 36, quantity: 2 }] }, { performedBy: admin._id }),
      { statusCode: 400 },
    );
    assert.equal(await Variant.countDocuments({ product: product._id, color }), 0);
  });

  await t.test("Bulk creation rejects a size already registered for the color and leaves the rest of the batch uncreated", async () => {
    const color = `bulk-dup-existing-${++sequence}`;
    await catalog.createVariant({ product: product._id, color, size: 38, quantity: 1 }, { performedBy: admin._id });
    await assert.rejects(
      catalog.createVariantsBulk({ product: product._id, color, sizes: [{ size: 39, quantity: 2 }, { size: 38, quantity: 5 }] }, { performedBy: admin._id }),
      { statusCode: 409 },
    );
    assert.equal(await Variant.countDocuments({ product: product._id, color }), 1);
    assert.equal(await Variant.countDocuments({ product: product._id, color, size: 39 }), 0);
  });

  await t.test("A failure partway through a bulk batch rolls back every variant created so far in that batch", async () => {
    const color = `bulk-rollback-${++sequence}`;
    const original = inventory.createTransaction;
    let calls = 0;
    inventory.createTransaction = async (...args) => {
      calls += 1;
      if (calls === 2) throw new Error("Injected bulk failure");
      return original(...args);
    };
    try {
      await assert.rejects(
        catalog.createVariantsBulk({ product: product._id, color, sizes: [{ size: 36, quantity: 2 }, { size: 37, quantity: 3 }] }, { performedBy: admin._id }),
        /Injected bulk failure/,
      );
    } finally {
      inventory.createTransaction = original;
    }
    assert.equal(await Variant.countDocuments({ product: product._id, color }), 0);
    assert.equal(calls, 2);
  });

  await t.test("Concurrent bulk requests for the same new color/size cannot both succeed", async () => {
    const color = `bulk-race-${++sequence}`;
    const payload = { product: product._id, color, sizes: [{ size: 40, quantity: 1 }] };
    const results = await Promise.allSettled([
      catalog.createVariantsBulk(payload, { performedBy: admin._id }),
      catalog.createVariantsBulk(payload, { performedBy: admin._id }),
    ]);
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    assert.equal(await Variant.countDocuments({ product: product._id, color, size: 40 }), 1);
  });

  // ==================== Variant Deletion ====================

  await t.test("Deleting a never-used variant permanently removes it", async () => {
    const v = await catalog.createVariant({ product: product._id, color: `del-unused-${++sequence}`, size: 36, quantity: 0 }, { performedBy: admin._id });
    await catalog.deleteVariant(v._id);
    assert.equal(await Variant.exists({ _id: v._id }), null);
  });

  await t.test("Deleting a non-existent variant is rejected with 404", async () => {
    await assert.rejects(catalog.deleteVariant(new mongoose.Types.ObjectId()), { statusCode: 404 });
  });

  await t.test("Deleting a variant with reserved stock is rejected and nothing changes", async () => {
    const v = await catalog.createVariant({ product: product._id, color: `del-reserved-${++sequence}`, size: 36, quantity: 5 }, { performedBy: admin._id });
    await inventory.reserveStock({ variantId: v._id, quantity: 3, order: product._id, orderItem: product._id, performedBy: admin._id });
    await assert.rejects(catalog.deleteVariant(v._id), { statusCode: 409 });
    const current = await Variant.findById(v._id);
    assert.equal(current.stockQuantity, 5);
    assert.equal(current.reservedQuantity, 3);
  });

  await t.test("Deleting a variant with physical stock but no reservation requires zeroing stock first, and remains undeletable afterward since it is now used", async () => {
    const v = await catalog.createVariant({ product: product._id, color: `del-stocked-${++sequence}`, size: 36, quantity: 4 }, { performedBy: admin._id });
    await assert.rejects(catalog.deleteVariant(v._id), { statusCode: 409 });
    assert.ok(await Variant.exists({ _id: v._id }));
    await inventory.adjustStock({ variantId: v._id, newQuantity: 0, performedBy: admin._id });
    // Stock is zero now, but the variant was used (it had an IN movement), so
    // permanent deletion still isn't allowed - archiving is the correct path.
    await assert.rejects(catalog.deleteVariant(v._id), { statusCode: 409 });
    const archived = await catalog.setVariantActive(v._id, false);
    assert.equal(archived.isActive, false);
  });

  await t.test("Deleting a variant with completed order/movement history is rejected in favor of archiving", async () => {
    const v = await catalog.createVariant({ product: product._id, color: `del-sold-${++sequence}`, size: 36, quantity: 3 }, { performedBy: admin._id });
    await inventory.reserveStock({ variantId: v._id, quantity: 3, order: product._id, orderItem: product._id, performedBy: admin._id });
    await inventory.confirmSale({ variantId: v._id, quantity: 3, order: product._id, orderItem: product._id, performedBy: admin._id });
    const sold = await Variant.findById(v._id);
    assert.equal(sold.stockQuantity, 0);
    assert.equal(sold.reservedQuantity, 0);
    await assert.rejects(catalog.deleteVariant(v._id), { statusCode: 409 });
    assert.ok(await Variant.exists({ _id: v._id }));
    assert.equal((await catalog.setVariantActive(v._id, false)).isActive, false);
  });

  await t.test("Concurrent delete attempts on the same unused variant succeed exactly once", async () => {
    const v = await catalog.createVariant({ product: product._id, color: `del-race-${++sequence}`, size: 36, quantity: 0 }, { performedBy: admin._id });
    const results = await Promise.allSettled([catalog.deleteVariant(v._id), catalog.deleteVariant(v._id)]);
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    assert.equal(await Variant.countDocuments({ _id: v._id }), 0);
  });

  // ==================== Lifecycle And Partial Returns ====================

  const dispatched = async (quantity = 3, user = seller) => {
    const v = await variant(quantity);
    const data = body(v); data.items[0].quantity = quantity;
    const created = await create(data, "lifecycle-" + (++sequence), user);
    const id = String(created.order._id);
    await helper.startPreparing({ user: manager, id });
    await helper.markPrepared({ user: manager, id });
    const result = await helper.dispatchOrder({ user: manager, id });
    return { v, id, item: String(result.order.items[0]._id) };
  };
  const returning = (order, quantity, key, user = seller) => helper.returnOrderItems({ user, id: order.id, key, body: { items: [{ orderItem: order.item, quantity }], reason: "REFUSED" } });

  await t.test("Repeated partial returns use cumulative quantities without delivering the remainder", async () => {
    const o = await dispatched(3, manager);
    const first = await returning(o, 1, "partial-001", followUp);
    assert.equal(first.order.status, "Partially Returned");
    assert.equal(first.order.items[0].deliveredQuantity, 0);
    assert.equal(first.order.followUpCompleted, false);
    await returning(o, 1, "partial-002", manager);
    const final = await returning(o, 1, "partial-003", admin);
    assert.equal(final.order.status, "Returned");
    assert.equal(final.orderReturn.type, "FULL");
    assert.equal(final.order.returnedAmount, 300);
    assert.equal(final.order.followUpCompleted, true);
    assert.equal((await Variant.findById(o.v._id)).stockQuantity, 3);
    assert.equal(await Return.countDocuments({ order: o.id }), 3);
    assert.equal(await Movement.countDocuments({ order: o.id, type: "RETURN" }), 3);
    const replay = await returning(o, 1, "partial-001", manager);
    assert.equal(replay.replayed, true);
    assert.equal(replay.orderReturn.idempotencyHash, undefined);
    await assert.rejects(returning(o, 2, "partial-001", manager), { statusCode: 409 });
    await assert.rejects(returning(o, 1, "partial-004", manager), { statusCode: 409 });
  });

  await t.test("Any Sales Employee can deliver and return an order a teammate created, including after delivery, without transferring who created it", async () => {
    const o = await dispatched(); // created by `seller`
    // Full sales-team collaboration - `other` didn't create this order but
    // can still return/deliver it.
    await returning(o, 1, "before-delivery", other);
    const delivered = await helper.deliverOrder({ user: other, id: o.id });
    assert.equal(delivered.order.status, "Partially Returned");
    assert.equal(delivered.order.items[0].deliveredQuantity, 2);
    assert.equal(delivered.order.deliveredAmount, 200);
    assert.equal(delivered.order.returnedAmount, 100);
    assert.equal(delivered.order.followUpCompleted, true);
    assert.equal(String(delivered.order.createdBy), String(seller._id));
    // The original creator can still act on it too.
    await returning(o, 1, "after-delivery", seller);
    const last = await returning(o, 1, "after-delivery-2", manager);
    assert.equal(last.order.deliveredAmount, 0);
    assert.equal(last.order.status, "Returned");
    assert.equal(String(last.order.createdBy), String(seller._id));
  });

  // ==================== Backward Status Transitions ====================

  await t.test("revertToNew undoes Prepared back to New without touching inventory, preserves full history, and allows re-preparing", async () => {
    const v = await variant(2);
    const data = body(v); data.items[0].quantity = 2;
    const created = await create(data, `revert-new-${++sequence}`);
    const id = String(created.order._id);
    await helper.markPrepared({ user: manager, id });
    assert.equal((await Variant.findById(v._id)).reservedQuantity, 2);
    assert.equal((await Variant.findById(v._id)).stockQuantity, 2);

    const reverted = await helper.revertToNew({ user: manager, id });
    assert.equal(reverted.order.status, "New");
    assert.equal(reverted.order.preparedBy, null);
    assert.equal((await Variant.findById(v._id)).reservedQuantity, 2); // untouched - never confirmed-sold
    assert.equal((await Variant.findById(v._id)).stockQuantity, 2);

    const history = await History.find({ order: id }).sort({ createdAt: 1, _id: 1 });
    const last = history[history.length - 1];
    assert.equal(last.fromStatus, "Prepared");
    assert.equal(last.toStatus, "New");
    assert.equal(last.direction, "backward");
    assert.equal(history.length, 3); // create, markPrepared, revertToNew - nothing merged or dropped

    // Re-preparing still works after the reversal.
    const reprepped = await helper.markPrepared({ user: manager, id });
    assert.equal(reprepped.order.status, "Prepared");

    await assert.rejects(helper.revertToNew({ user: seller, id }), { statusCode: 403 });
    await assert.rejects(helper.revertToNew({ user: manager, id: String((await create(body(await variant(1)), `revert-new-guard-${++sequence}`)).order._id) }), { statusCode: 409 }); // still "New", not "Prepared"
  });

  await t.test("revertToPrepared exactly reverses the dispatch SALE (compensating transaction), and shipping again does not double-deduct", async () => {
    const v = await variant(3);
    const data = body(v); data.items[0].quantity = 3;
    const created = await create(data, `revert-prepared-${++sequence}`);
    const id = String(created.order._id);
    await helper.markPrepared({ user: manager, id });
    await helper.dispatchOrder({ user: manager, id });
    assert.equal((await Variant.findById(v._id)).stockQuantity, 0);
    assert.equal((await Variant.findById(v._id)).reservedQuantity, 0);
    assert.equal(await Movement.countDocuments({ order: id, type: "SALE" }), 1);

    const reverted = await helper.revertToPrepared({ user: manager, id });
    assert.equal(reverted.order.status, "Prepared");
    assert.equal(reverted.order.items[0].dispatchedQuantity, 0);
    assert.equal((await Variant.findById(v._id)).stockQuantity, 3); // fully restored
    assert.equal((await Variant.findById(v._id)).reservedQuantity, 3);
    assert.equal(await Movement.countDocuments({ order: id, type: "SALE_REVERSAL" }), 1);
    assert.equal(await Movement.countDocuments({ order: id, type: "SALE" }), 1); // original SALE record left intact

    const history = await History.find({ order: id }).sort({ createdAt: 1, _id: 1 });
    const last = history[history.length - 1];
    assert.equal(last.fromStatus, "Out For Delivery");
    assert.equal(last.toStatus, "Prepared");
    assert.equal(last.direction, "backward");

    await assert.rejects(helper.revertToPrepared({ user: manager, id }), { statusCode: 409 }); // already "Prepared", not "Out For Delivery"
    await assert.rejects(helper.revertToPrepared({ user: seller, id }), { statusCode: 403 });

    // Re-shipping deducts exactly once, not twice.
    await helper.dispatchOrder({ user: manager, id });
    assert.equal((await Variant.findById(v._id)).stockQuantity, 0);
    assert.equal((await Variant.findById(v._id)).reservedQuantity, 0);
    const delivered = await helper.deliverOrder({ user: followUp, id });
    assert.equal(delivered.order.status, "Delivered");
    assert.equal(delivered.order.deliveredAmount, 300);
  });

  await t.test("revertToShipped resets delivery bookkeeping without restoring inventory, requires superadmin, and is rejected once returns exist", async () => {
    const o = await dispatched(2, manager);
    const delivered = await helper.deliverOrder({ user: followUp, id: o.id });
    assert.equal(delivered.order.status, "Delivered");
    assert.equal(delivered.order.deliveredAmount, 200);
    const stockAfterDispatch = (await Variant.findById(o.v._id)).stockQuantity;

    await assert.rejects(helper.revertToShipped({ user: manager, id: o.id }), { statusCode: 403 }); // manager is not enough

    const reverted = await helper.revertToShipped({ user: admin, id: o.id });
    assert.equal(reverted.order.status, "Out For Delivery");
    assert.equal(reverted.order.items[0].deliveredQuantity, 0);
    assert.equal(reverted.order.deliveredAmount, 0);
    assert.equal(reverted.order.followUpCompleted, false);
    assert.equal((await Variant.findById(o.v._id)).stockQuantity, stockAfterDispatch); // never restored to available stock

    const history = await History.find({ order: o.id }).sort({ createdAt: 1, _id: 1 });
    const last = history[history.length - 1];
    assert.equal(last.fromStatus, "Delivered");
    assert.equal(last.toStatus, "Out For Delivery");
    assert.equal(last.direction, "backward");

    // Re-delivering works cleanly after the reversal (no duplicated revenue).
    const redelivered = await helper.deliverOrder({ user: followUp, id: o.id });
    assert.equal(redelivered.order.deliveredAmount, 200);

    await helper.revertToShipped({ user: admin, id: o.id });
    await returning(o, 1, `revert-shipped-guard-${++sequence}`, manager);
    await assert.rejects(helper.revertToShipped({ user: admin, id: o.id }), { statusCode: 409 }); // now "Partially Returned", not "Delivered"
  });

  await t.test("Concurrent identical returns restore inventory exactly once", async () => {
    const o = await dispatched();
    const results = await Promise.all([returning(o, 1, "concurrent-key"), returning(o, 1, "concurrent-key")]);
    assert.equal(results.filter((r) => r.replayed).length, 1);
    assert.equal((await Variant.findById(o.v._id)).stockQuantity, 1);
    assert.equal(await Return.countDocuments({ order: o.id }), 1);
    assert.equal(await Movement.countDocuments({ order: o.id, type: "RETURN" }), 1);
  });

  await t.test("Different concurrent returns cannot exceed dispatched quantity", async () => {
    const o = await dispatched(1);
    const results = await Promise.allSettled([returning(o, 1, "race-return-a"), returning(o, 1, "race-return-b")]);
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    assert.equal((await Variant.findById(o.v._id)).stockQuantity, 1);
    assert.equal((await Order.findById(o.id)).items[0].returnedQuantity, 1);
  });

  await t.test("Return rollback includes return document, quantities, stock and history", async () => {
    const o = await dispatched();
    const original = History.prototype.save;
    History.prototype.save = async () => { throw new Error("Injected return failure"); };
    try { await assert.rejects(returning(o, 1, "return-rollback"), /Injected return failure/); }
    finally { History.prototype.save = original; }
    assert.equal((await Variant.findById(o.v._id)).stockQuantity, 0);
    assert.equal((await Order.findById(o.id)).items[0].returnedQuantity, 0);
    assert.equal(await Return.countDocuments({ order: o.id }), 0);
    await returning(o, 1, "return-rollback");
  });

  await t.test("Update preserves item identity, links new movements and rolls back insufficient stock", async () => {
    const a = await variant(3), b = await variant(2), empty = await variant(0);
    const created = await create(body(a), "update-order-1");
    const id = String(created.order._id);
    const oldId = String(created.order.items[0]._id);
    const updated = body(a, b); updated.items[0].quantity = 2;
    const result = await helper.updateOrder({ user: seller, id, body: { items: updated.items } });
    assert.equal(String(result.order.items.find((item) => String(item.variant) === String(a._id))._id), oldId);
    const added = result.order.items.find((item) => String(item.variant) === String(b._id));
    assert.equal(await Movement.countDocuments({ order: id, orderItem: added._id }), 1);
    await assert.rejects(helper.updateOrder({ user: seller, id, body: { items: body(a, empty).items } }), { statusCode: 409 });
    assert.equal((await Variant.findById(a._id)).reservedQuantity, 2);
    await helper.updateOrder({ user: manager, id, body: { items: body(b).items } });
    assert.equal((await Variant.findById(a._id)).reservedQuantity, 0);
    await assert.rejects(helper.updateOrder({ user: followUp, id, body: { notes: "invalid" } }), { statusCode: 403 });
    await helper.cancelOrder({ user: manager, id, body: { reason: "Cancelled" } });
    assert.equal((await Variant.findById(b._id)).reservedQuantity, 0);
  });

  await t.test("A different Sales Employee can edit and cancel a teammate's order; createdBy is preserved and the activity history attributes the real actor", async () => {
    const v = await variant(5);
    const created = await create(body(v), `collab-edit-${++sequence}`); // created by `seller`
    const id = String(created.order._id);

    // Full sales-team collaboration - `other` edits an order `seller`
    // created. createdBy must never transfer to the editor.
    const edited = await helper.updateOrder({ user: other, id, body: { notes: "عدّلها زميل آخر" } });
    assert.equal(edited.order.notes, "عدّلها زميل آخر");
    assert.equal(String(edited.order.createdBy), String(seller._id));

    const editHistory = await History.find({ order: id }).sort({ createdAt: 1 });
    assert.equal(editHistory.at(-1).reason, "تحديث الطلب");
    assert.match(editHistory.at(-1).note, /الملاحظات/);
    // Activity history attributes the employee who actually edited it.
    assert.equal(String(editHistory.at(-1).changedBy), String(other._id));

    const cancelled = await helper.cancelOrder({ user: other, id, body: { reason: "ألغاها زميل آخر" } });
    assert.equal(cancelled.order.status, "Cancelled");
    assert.equal(String(cancelled.order.createdBy), String(seller._id));
    // Reservation correctly released regardless of who cancelled it.
    assert.equal((await Variant.findById(v._id)).reservedQuantity, 0);

    const cancelHistory = await History.find({ order: id }).sort({ createdAt: 1 });
    assert.equal(cancelHistory.at(-1).toStatus, "Cancelled");
    assert.equal(cancelHistory.at(-1).reason, "ألغاها زميل آخر");
    assert.equal(String(cancelHistory.at(-1).changedBy), String(other._id));
    // Never overwrites or deletes the earlier edit entry.
    assert.equal(cancelHistory.length, editHistory.length + 1);
  });

  await t.test("Items remain editable through legacy Preparing and Prepared, adjusting reservations accurately", async () => {
    const v1 = await variant(5);
    const v2 = await variant(5);
    const created = await create(body(v1), `edit-reservation-${++sequence}`);
    const id = String(created.order._id);
    await helper.startPreparing({ user: manager, id });
    assert.equal((await Variant.findById(v1._id)).reservedQuantity, 1);

    const increased = await helper.updateOrder({ user: seller, id, body: { items: [{ variant: String(v1._id), quantity: 3, unitPrice: 100 }] } });
    assert.equal(increased.order.items[0].quantity, 3);
    assert.equal((await Variant.findById(v1._id)).reservedQuantity, 3);
    assert.equal((await Variant.findById(v1._id)).stockQuantity, 5); // still just reserved, not sold

    const swapped = await helper.updateOrder({ user: seller, id, body: { items: [{ variant: String(v2._id), quantity: 2, unitPrice: 100 }] } });
    assert.equal(swapped.order.items[0].quantity, 2);
    assert.equal((await Variant.findById(v1._id)).reservedQuantity, 0);
    assert.equal((await Variant.findById(v2._id)).reservedQuantity, 2);

    await helper.markPrepared({ user: manager, id });
    const stillEditable = await helper.updateOrder({ user: seller, id, body: { items: [{ variant: String(v2._id), quantity: 1, unitPrice: 100 }] } });
    assert.equal(stillEditable.order.items[0].quantity, 1);
    assert.equal((await Variant.findById(v2._id)).reservedQuantity, 1);

    const updated = await helper.updateOrder({ user: seller, id, body: { notes: "Still editable" } });
    assert.equal(updated.order.notes, "Still editable");
  });

  await t.test("Editing is rejected outright once an order has shipped or delivered - no exceptions for growing/adding items either", async () => {
    const v = await variant(10);
    const created = await create(body(v), `edit-shipped-${++sequence}`);
    const id = String(created.order._id);
    await helper.markPrepared({ user: manager, id });
    await helper.dispatchOrder({ user: manager, id });
    assert.equal((await Order.findById(id)).status, "Out For Delivery");

    await assert.rejects(
      helper.updateOrder({ user: manager, id, body: { items: [{ variant: String(v._id), quantity: 5, unitPrice: 100 }] } }),
      { statusCode: 409 },
    );
    await assert.rejects(
      helper.updateOrder({ user: manager, id, body: { notes: "late edit" } }),
      { statusCode: 409 },
    );
    assert.equal((await Variant.findById(v._id)).stockQuantity, 9); // untouched by either rejected attempt

    await helper.deliverOrder({ user: followUp, id });
    await assert.rejects(
      helper.updateOrder({ user: manager, id, body: { notes: "post-delivery edit" } }),
      { statusCode: 409 },
    );
  });

  await t.test("Concurrent edit and ship on the same Prepared order stay consistent - no double-deduction, no lost reservation", async () => {
    const v = await variant(6);
    const created = await create(body(v), `edit-ship-race-${++sequence}`);
    const id = String(created.order._id);
    await helper.markPrepared({ user: manager, id });
    assert.equal((await Variant.findById(v._id)).reservedQuantity, 1);

    await Promise.allSettled([
      helper.updateOrder({ user: manager, id, body: { items: [{ variant: String(v._id), quantity: 4, unitPrice: 100 }] } }),
      helper.dispatchOrder({ user: manager, id }),
    ]);

    const finalOrder = await Order.findById(id);
    const finalVariant = await Variant.findById(v._id);
    const finalItem = finalOrder.items[0];

    assert.equal(finalOrder.status, "Out For Delivery");
    assert.equal(finalItem.dispatchedQuantity, finalItem.quantity); // exactly as shipped, whichever quantity won the race
    assert.equal(finalVariant.reservedQuantity, 0);
    assert.equal(finalVariant.stockQuantity, 6 - finalItem.quantity); // exactly one deduction - no double-sale, no stranded reservation

    // Whichever side committed first, a retry of the other must see the
    // post-ship state and be rejected rather than silently re-applying a
    // stale edit to an already-shipped order.
    await assert.rejects(
      helper.updateOrder({ user: manager, id, body: { notes: "late edit" } }),
      { statusCode: 409 },
    );
  });

  await t.test("Updating an order's customer/notes records a before/after diff in the timeline", async () => {
    const v = await variant(4);
    const created = await create(body(v), `edit-history-${++sequence}`);
    const id = String(created.order._id);
    await helper.updateOrder({ user: seller, id, body: { notes: "ملاحظة جديدة", discount: 10 } });
    const history = await History.findOne({ order: id, toStatus: "New", fromStatus: "New" }).sort({ createdAt: -1 });
    assert.ok(history.note.includes("الملاحظات"));
    assert.ok(history.note.includes("الخصم"));
  });

  await t.test("Pricing policy blocks saler out-of-bounds prices/discounts and flags the same as an exception for admins", async () => {
    const pricedProduct = await Product.create({ name: "Priced shoe", modelCode: "PRICED", costPrice: 70, defaultSalePrice: 100, createdBy: admin._id });
    const v = async (stock) => { const n = ++sequence; return Variant.create({ product: pricedProduct._id, color: `priced-${n}`, size: 38, sku: `PRICED-SKU-${n}`, stockQuantity: stock }); };
    const pricedBody = (variant, unitPrice, discount) => ({ customer: { name: "Test", phone: "07701234567", instagramUsername: "test", governorate: "بغداد", city: "الكرخ", nearestLandmark: "Test landmark" }, items: [{ variant: String(variant._id), quantity: 1, unitPrice }], discount, regionId: "3146" });

    // Below cost (70): saler is blocked outright.
    await assert.rejects(create(pricedBody(await v(3), 50), "pricing-below-cost-saler", seller), { statusCode: 403 });

    // Within +/-15% tolerance of defaultSalePrice (100): saler succeeds, no exception recorded.
    const compliant = await create(pricedBody(await v(3), 110), "pricing-compliant-saler", seller);
    assert.equal(compliant.order.priceException, undefined); // stripped from non-admin view
    assert.equal((await Order.findById(compliant.order._id)).priceException, false);

    // Below cost for an admin: allowed, but recorded as a priceException instead of silently accepted.
    const overridden = await create(pricedBody(await v(3), 50), "pricing-below-cost-admin", manager);
    assert.equal(overridden.order.priceException, true);
    assert.ok(overridden.order.items[0].priceExceptionReasons.includes("below_cost"));

    // Discount above the 20% cap: saler is blocked outright.
    const forDiscount = await v(3);
    await assert.rejects(create(pricedBody(forDiscount, 100, 30), "pricing-discount-saler", seller), { statusCode: 403 });

    // Same discount for an admin: allowed, recorded as an order-level exception.
    const discounted = await create(pricedBody(await v(3), 100, 30), "pricing-discount-admin", manager);
    assert.equal(discounted.order.priceException, true);
    assert.ok(discounted.order.priceExceptionReasons.includes("order:discount_exceeds_cap"));
  });

  // ==================== Authenticated HTTP Tests ====================

  await t.test("Concurrent update and cancellation keep stock consistent", async () => {
    const v = await variant(5);
    const created = await create(body(v), "update-cancel-race");
    const id = String(created.order._id);
    const data = body(v); data.items[0].quantity = 3;
    await Promise.allSettled([
      helper.updateOrder({ user: seller, id, body: { items: data.items } }),
      helper.cancelOrder({ user: seller, id, body: { reason: "Cancel" } }),
    ]);
    assert.equal((await Order.findById(id)).status, "Cancelled");
    assert.equal((await Variant.findById(v._id)).reservedQuantity, 0);
    assert.equal((await Variant.findById(v._id)).stockQuantity, 5);
  });

  await t.test("Multiple variants return to their own stock and concurrent delivery remains consistent", async () => {
    const a = await variant(2), b = await variant(3);
    const created = await create(body(a, b), "multi-variant-return");
    const id = String(created.order._id);
    await helper.startPreparing({ user: manager, id });
    await helper.markPrepared({ user: manager, id });
    await helper.dispatchOrder({ user: manager, id });
    const item = String(created.order.items.find((i) => String(i.variant) === String(a._id))._id);
    await Promise.all([
      returning({ id, item }, 1, "multi-return-1"),
      helper.deliverOrder({ user: followUp, id }),
    ]);
    const current = await Order.findById(id);
    assert.equal(current.status, "Partially Returned");
    assert.equal(current.returnedAmount, 100);
    assert.equal(current.deliveredAmount, 100);
    assert.equal(current.followUpCompleted, true);
    assert.equal((await Variant.findById(a._id)).stockQuantity, 2);
    assert.equal((await Variant.findById(b._id)).stockQuantity, 2);
  });

  process.env.NODE_ENV = "test";
  process.env.REFRESH_JWT_SECRET_KEY = "isolated-refresh-secret-not-for-deployment";
  process.env.JWT_SECRET_KEY = "isolated-test-secret-not-for-deployment";
  process.env.DOTENV_CONFIG_QUIET = "true";
  const jwt = require("jsonwebtoken");
  const { app } = require("../src/app");
  for (const user of [seller, admin, other, manager, followUp]) {
    await User.collection.insertOne({ ...user, fullName: user.role, email: `${user._id}@example.test`, isActive: true, isAccountActivated: true });
  }
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  socketServer = require("../src/config/socket").initializeSocket(server);
  const request = async (user, path, method = "GET", value, key = "http-key-001") => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/v1/orders${path}`, {
      method,
      headers: { "Content-Type": "application/json", "Idempotency-Key": key, ...(user ? { Authorization: `Bearer ${require("../src/utils/jwtService").generateAccessToken({ id: String(user._id), role: user.role, ver: 0 })}` } : {}) },
      ...(value ? { body: JSON.stringify(value) } : {}),
    });
    return { status: response.status, data: await response.json() };
  };
  const requestVariants = async (user, path, method = "GET", value) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/v1/product-variants${path}`, {
      method,
      headers: { "Content-Type": "application/json", ...(user ? { Authorization: `Bearer ${require("../src/utils/jwtService").generateAccessToken({ id: String(user._id), role: user.role, ver: 0 })}` } : {}) },
      ...(value ? { body: JSON.stringify(value) } : {}),
    });
    return { status: response.status, data: await response.json() };
  };
  const requestInventory = async (user, path) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/v1/inventory${path}`, {
      headers: { ...(user ? { Authorization: `Bearer ${require("../src/utils/jwtService").generateAccessToken({ id: String(user._id), role: user.role, ver: 0 })}` } : {}) },
    });
    return { status: response.status, data: await response.json() };
  };
  await t.test("Non-admin roles cannot create variants or adjust their stock quantity via the Products endpoints", async () => {
    const perm = await Product.create({ name: "Permission shoe", modelCode: "PERM", createdBy: admin._id });
    const payload = { product: String(perm._id), color: "perm-color", size: 38, quantity: 5 };
    assert.equal((await requestVariants(seller, "", "POST", payload)).status, 403);
    assert.equal((await requestVariants(followUp, "", "POST", payload)).status, 403);
    const created = await requestVariants(manager, "", "POST", payload);
    assert.equal(created.status, 201);
    assert.equal(created.data.data.variant.stockQuantity, 5);
    const vid = created.data.data.variant._id;
    assert.equal((await requestVariants(seller, `/${vid}`, "PATCH", { quantity: 9 })).status, 403);
    assert.equal((await requestVariants(followUp, `/${vid}`, "PATCH", { quantity: 9 })).status, 403);
    const updated = await requestVariants(manager, `/${vid}`, "PATCH", { quantity: 9 });
    assert.equal(updated.status, 200);
    assert.equal(updated.data.data.variant.stockQuantity, 9);
  });

  await t.test("Bulk variant endpoint enforces permissions, validation and duplicate detection over HTTP", async () => {
    const bulkProduct = await Product.create({ name: "Bulk shoe", modelCode: "BULK", createdBy: admin._id });
    const payload = { product: String(bulkProduct._id), color: "Black", sizes: [{ size: 36, quantity: 3 }, { size: 37, quantity: 5 }, { size: 38.5, quantity: 4 }] };

    assert.equal((await requestVariants(seller, "/bulk", "POST", payload)).status, 403);
    assert.equal((await requestVariants(followUp, "/bulk", "POST", payload)).status, 403);

    const missingSizes = await requestVariants(manager, "/bulk", "POST", { product: String(bulkProduct._id), color: "Black", sizes: [] });
    assert.equal(missingSizes.status, 400);

    const duplicateInForm = await requestVariants(manager, "/bulk", "POST", { ...payload, sizes: [{ size: 36, quantity: 1 }, { size: 36, quantity: 2 }] });
    assert.equal(duplicateInForm.status, 400);

    const invalidSize = await requestVariants(manager, "/bulk", "POST", { ...payload, sizes: [{ size: 99, quantity: 1 }] });
    assert.equal(invalidSize.status, 400);

    const created = await requestVariants(manager, "/bulk", "POST", payload);
    assert.equal(created.status, 201, JSON.stringify(created.data));
    assert.equal(created.data.data.variants.length, 3);
    assert.ok(created.data.data.variants.every((v) => v.color === "Black"));
    assert.equal(created.data.data.variants[0].product.name, "Bulk shoe");

    const byProduct = await requestVariants(manager, `/product/${bulkProduct._id}`, "GET");
    assert.equal(byProduct.data.data.variants.length, 3);
    assert.equal(byProduct.data.data.variants.reduce((sum, v) => sum + v.stockQuantity, 0), 12);

    const duplicateExisting = await requestVariants(manager, "/bulk", "POST", { ...payload, sizes: [{ size: 39, quantity: 1 }, { size: 36, quantity: 1 }] });
    assert.equal(duplicateExisting.status, 409);
    assert.equal(await Variant.countDocuments({ product: bulkProduct._id, size: 39 }), 0);
  });

  await t.test("DELETE variant endpoint enforces permissions and the same deletion rules over HTTP", async () => {
    const delProduct = await Product.create({ name: "Delete shoe", modelCode: "DELHTTP", createdBy: admin._id });
    const fresh = await requestVariants(manager, "", "POST", { product: String(delProduct._id), color: "Red", size: 36, quantity: 0 });
    assert.equal(fresh.status, 201);
    const freshId = fresh.data.data.variant._id;

    assert.equal((await requestVariants(seller, `/${freshId}`, "DELETE")).status, 403);
    assert.equal((await requestVariants(followUp, `/${freshId}`, "DELETE")).status, 403);

    const stocked = await requestVariants(manager, "", "POST", { product: String(delProduct._id), color: "Red", size: 37, quantity: 2 });
    const stockedId = stocked.data.data.variant._id;
    const blocked = await requestVariants(manager, `/${stockedId}`, "DELETE");
    assert.equal(blocked.status, 409);
    assert.ok(await Variant.exists({ _id: stockedId }));

    const removed = await requestVariants(manager, `/${freshId}`, "DELETE");
    assert.equal(removed.status, 200, JSON.stringify(removed.data));
    assert.equal(await Variant.exists({ _id: freshId }), null);

    assert.equal((await requestVariants(manager, `/${freshId}`, "DELETE")).status, 404);
  });

  await t.test("GET /inventory/transactions accepts multiple variant ids and returns their combined history", async () => {
    const a = await catalog.createVariant({ product: product._id, color: `inv-multi-a-${++sequence}`, size: 36, quantity: 2 }, { performedBy: admin._id });
    const b = await catalog.createVariant({ product: product._id, color: `inv-multi-b-${++sequence}`, size: 36, quantity: 3 }, { performedBy: admin._id });
    const c = await catalog.createVariant({ product: product._id, color: `inv-multi-c-${++sequence}`, size: 36, quantity: 1 }, { performedBy: admin._id });

    const combined = await requestInventory(manager, `/transactions?variant=${a._id}&variant=${b._id}`);
    assert.equal(combined.status, 200, JSON.stringify(combined.data));
    const variantIds = combined.data.data.transactions.map((t2) => String(t2.variant._id));
    assert.ok(variantIds.every((id) => [String(a._id), String(b._id)].includes(id)));
    assert.ok(variantIds.includes(String(a._id)));
    assert.ok(variantIds.includes(String(b._id)));
    assert.ok(!variantIds.includes(String(c._id)));

    const single = await requestInventory(manager, `/transactions?variant=${a._id}`);
    assert.equal(single.status, 200);
    assert.ok(single.data.data.transactions.every((t2) => String(t2.variant._id) === String(a._id)));

    const invalid = await requestInventory(manager, "/transactions?variant=not-an-id");
    assert.equal(invalid.status, 400);
  });

  await t.test("HTTP authorization, full sales-team order access/cancellation, and validation", async () => {
    const v = await variant(4);
    assert.equal((await request(null, "")).status, 401);
    assert.equal((await request(manager, "", "POST", body(v))).status, 201);
    assert.equal((await request(followUp, "", "POST", body(v))).status, 403);
    const created = await request(seller, "", "POST", body(v));
    assert.equal(created.status, 201);
    const id = created.data.data.order._id;

    // Full sales-team collaboration (Shared Order Management) - `other`
    // (a different saler) has complete view/list/cancel access to this
    // order even though `seller` created it. follow-up is unaffected
    // (its scope is status-based, and this order is "New").
    assert.equal((await request(other, `/${id}`)).status, 200);
    assert.equal((await request(followUp, `/${id}`)).status, 404);
    assert.equal((await request(manager, `/${id}`)).status, 200);
    const listing = await request(other, "");
    // createdBy is populated to {_id, fullName, avatar} on the list
    // endpoint (Orders page "Created By" column) - `other` now sees every
    // order, not just their own, including this one `seller` created.
    assert.ok(listing.data.data.orders.some((order) => String(order._id) === String(id)));
    assert.ok(
      listing.data.data.orders.some(
        (order) => String(order.createdBy?._id ?? order.createdBy) === String(seller._id),
      ),
    );

    const cancelledByOther = await request(other, `/${id}/cancel`, "PATCH", { reason: "Cancel" });
    assert.equal(cancelledByOther.status, 200, JSON.stringify(cancelledByOther.data));
    assert.equal(cancelledByOther.data.data.order.status, "Cancelled");
    // createdBy never transfers to whoever actually cancelled it.
    assert.equal(
      String(cancelledByOther.data.data.order.createdBy?._id ?? cancelledByOther.data.data.order.createdBy),
      String(seller._id),
    );

    assert.equal((await request(admin, "/?limit=101")).status, 400);
    assert.equal((await request(admin, "/invalid-id")).status, 400);
    assert.equal((await request(seller, "", "POST", { ...body(v), status: "Delivered" }, "fee-invalid")).status, 400);
  });

  await t.test("Order creation requires a governorate from the fixed list and rejects an invalid or missing one", async () => {
    const v = await variant(3);
    const valid = await request(manager, "", "POST", { ...body(v), customer: { ...body(v).customer, governorate: "البصرة" } }, "gov-valid");
    assert.equal(valid.status, 201, JSON.stringify(valid.data));
    assert.equal(valid.data.data.order.customer.governorate, "البصرة");

    const invalid = await request(manager, "", "POST", { ...body(v), customer: { ...body(v).customer, governorate: "لندن" } }, "gov-invalid");
    assert.equal(invalid.status, 400);

    const { governorate: _omitted, ...customerWithoutGovernorate } = body(v).customer;
    const missing = await request(manager, "", "POST", { ...body(v), customer: customerWithoutGovernorate }, "gov-missing");
    assert.equal(missing.status, 400);
  });

  await t.test("Order creation requires a non-empty, trimmed nearestLandmark and no longer accepts a delivery address", async () => {
    const v = await variant(3);
    const { nearestLandmark: _omitted, ...customerWithoutLandmark } = body(v).customer;
    const missing = await request(manager, "", "POST", { ...body(v), customer: customerWithoutLandmark }, "landmark-missing");
    assert.equal(missing.status, 400);

    const blank = await request(manager, "", "POST", { ...body(v), customer: { ...body(v).customer, nearestLandmark: "   " } }, "landmark-blank");
    assert.equal(blank.status, 400);

    const trimmed = await request(manager, "", "POST", { ...body(v), customer: { ...body(v).customer, nearestLandmark: "  Near the mosque  " } }, "landmark-trim");
    assert.equal(trimmed.status, 201, JSON.stringify(trimmed.data));
    assert.equal(trimmed.data.data.order.customer.nearestLandmark, "Near the mosque");
    assert.equal(trimmed.data.data.order.customer.address, undefined);

    const withAddress = await request(manager, "", "POST", { ...body(v), customer: { ...body(v).customer, address: "Some street" } }, "address-rejected");
    assert.equal(withAddress.status, 400);
  });

  await t.test("Order creation requires a non-empty city", async () => {
    const v = await variant(3);
    const { city: _omitted, ...customerWithoutCity } = body(v).customer;
    const missing = await request(manager, "", "POST", { ...body(v), customer: customerWithoutCity }, "city-missing");
    assert.equal(missing.status, 400);

    const blank = await request(manager, "", "POST", { ...body(v), customer: { ...body(v).customer, city: "   " } }, "city-blank");
    assert.equal(blank.status, 400);

    const trimmed = await request(manager, "", "POST", { ...body(v), customer: { ...body(v).customer, city: "  الرصافة  " } }, "city-trim");
    assert.equal(trimmed.status, 201, JSON.stringify(trimmed.data));
    assert.equal(trimmed.data.data.order.customer.city, "الرصافة");
  });

  await t.test("Order creation leaves the customer name optional but requires a valid, 11-digit, 07-prefixed primary mobile", async () => {
    const v = await variant(3);
    const { name: _omitted, ...customerWithoutName } = body(v).customer;
    const noName = await request(manager, "", "POST", { ...body(v), customer: customerWithoutName }, "name-optional");
    assert.equal(noName.status, 201, JSON.stringify(noName.data));
    assert.equal(noName.data.data.order.customer.name, "");

    const { phone: _omittedPhone, ...customerWithoutPhone } = body(v).customer;
    const missingPhone = await request(manager, "", "POST", { ...body(v), customer: customerWithoutPhone }, "phone-missing");
    assert.equal(missingPhone.status, 400);

    const badPhone = await request(manager, "", "POST", { ...body(v), customer: { ...body(v).customer, phone: "123" } }, "phone-malformed");
    assert.equal(badPhone.status, 400);

    const goodPhone = await request(manager, "", "POST", { ...body(v), customer: { ...body(v).customer, phone: "07711112222" } }, "phone-valid");
    assert.equal(goodPhone.status, 201, JSON.stringify(goodPhone.data));
    // Stored normalized to the canonical international form, regardless
    // of the local format it was submitted in.
    assert.equal(goodPhone.data.data.order.customer.phone, "+9647711112222");
  });

  await t.test("Secondary mobile is optional, rejects a duplicate of the primary (even across formats), and a bare prefix is treated as not provided", async () => {
    const v = await variant(4);
    const noSecondary = await request(manager, "", "POST", body(v), "secondary-absent");
    assert.equal(noSecondary.status, 201, JSON.stringify(noSecondary.data));
    assert.equal(noSecondary.data.data.order.customer.secondaryPhone, "");

    const bareDefault = await request(manager, "", "POST", { ...body(v), customer: { ...body(v).customer, secondaryPhone: "07" } }, "secondary-bare-prefix");
    assert.equal(bareDefault.status, 201, JSON.stringify(bareDefault.data));
    assert.equal(bareDefault.data.data.order.customer.secondaryPhone, "");

    const bareNewDefault = await request(manager, "", "POST", { ...body(v), customer: { ...body(v).customer, secondaryPhone: "+9647" } }, "secondary-bare-prefix-new");
    assert.equal(bareNewDefault.status, 201, JSON.stringify(bareNewDefault.data));
    assert.equal(bareNewDefault.data.data.order.customer.secondaryPhone, "");

    const duplicate = await request(manager, "", "POST", { ...body(v), customer: { ...body(v).customer, secondaryPhone: body(v).customer.phone } }, "secondary-duplicate");
    assert.equal(duplicate.status, 400);

    // Same real-world number as the primary, just typed in the other
    // accepted format - still a duplicate once both are normalized.
    const crossFormatDuplicate = await request(manager, "", "POST", { ...body(v), customer: { ...body(v).customer, secondaryPhone: "+9647701234567" } }, "secondary-duplicate-cross-format");
    assert.equal(crossFormatDuplicate.status, 400);

    const distinct = await request(manager, "", "POST", { ...body(v), customer: { ...body(v).customer, secondaryPhone: "07799998888" } }, "secondary-distinct");
    assert.equal(distinct.status, 201, JSON.stringify(distinct.data));
    assert.equal(distinct.data.data.order.customer.secondaryPhone, "+9647799998888");
  });

  await t.test("Preferred delivery time defaults to unspecified, accepts only known values, and can be edited afterwards", async () => {
    const v = await variant(3);
    const defaulted = await request(manager, "", "POST", body(v), "delivery-time-default");
    assert.equal(defaulted.status, 201, JSON.stringify(defaulted.data));
    assert.equal(defaulted.data.data.order.preferredDeliveryTime, "unspecified");

    const chosen = await request(manager, "", "POST", { ...body(v), preferredDeliveryTime: "evening" }, "delivery-time-evening");
    assert.equal(chosen.status, 201, JSON.stringify(chosen.data));
    assert.equal(chosen.data.data.order.preferredDeliveryTime, "evening");

    const invalid = await request(manager, "", "POST", { ...body(v), preferredDeliveryTime: "midnight" }, "delivery-time-invalid");
    assert.equal(invalid.status, 400);

    const id = chosen.data.data.order._id;
    const edited = await request(manager, `/${id}`, "PATCH", { preferredDeliveryTime: "morning" });
    assert.equal(edited.status, 200, JSON.stringify(edited.data));
    assert.equal(edited.data.data.order.preferredDeliveryTime, "morning");
    assert.equal((await Order.findById(id)).preferredDeliveryTime, "morning");
  });

  await t.test("A historical order created before secondaryPhone/preferredDeliveryTime existed still loads and can move through status transitions", async () => {
    const v = await variant(3);
    const created = await create(body(v), `legacy-fields-${++sequence}`);
    const id = String(created.order._id);
    await Order.updateOne(
      { _id: id },
      { $unset: { "customer.secondaryPhone": "", preferredDeliveryTime: "" } }
    );

    const stored = await Order.findById(id);
    assert.equal(stored.customer.secondaryPhone, undefined);
    // Mongoose re-applies the schema default on hydration for a path
    // missing from the stored document, so an unset field reads back as
    // "unspecified" rather than undefined - the intended backward-
    // compatible behavior for orders predating this field.
    assert.equal(stored.get("preferredDeliveryTime"), "unspecified");

    await helper.startPreparing({ user: manager, id });
    const updated = await Order.findById(id);
    assert.equal(updated.status, "Preparing");
  });

  await t.test("Editing an order's customer re-validates governorate and nearestLandmark the same way creation does", async () => {
    const v = await variant(3);
    const created = await request(seller, "", "POST", body(v), "edit-customer-base");
    const id = created.data.data.order._id;

    const okEdit = await request(seller, `/${id}`, "PATCH", { customer: { ...body(v).customer, governorate: "النجف", nearestLandmark: "Near the market" }, regionId: "3146" });
    assert.equal(okEdit.status, 200, JSON.stringify(okEdit.data));
    assert.equal(okEdit.data.data.order.customer.governorate, "النجف");

    const badEdit = await request(seller, `/${id}`, "PATCH", { customer: { ...body(v).customer, governorate: "Not a real place" } });
    assert.equal(badEdit.status, 400);
    assert.equal((await Order.findById(id)).customer.governorate, "النجف");
  });

  await t.test("A historical order with the old customer shape (no governorate/nearestLandmark, legacy address) still loads and can move through status transitions", async () => {
    const v = await variant(3);
    const created = await create(body(v), `legacy-customer-${++sequence}`);
    const id = String(created.order._id);
    await Order.updateOne(
      { _id: id },
      {
        $set: { "customer.address": "Old free-text address, no governorate" },
        $unset: { "customer.governorate": "", "customer.nearestLandmark": "" },
      },
    );
    const stored = await Order.findById(id);
    assert.equal(stored.customer.governorate, undefined);
    assert.equal(stored.customer.nearestLandmark, undefined);
    assert.equal(stored.customer.address, "Old free-text address, no governorate");

    // Every one of these calls re-saves (and so, by default, fully
    // revalidates) the document - this order predating governorate and
    // nearestLandmark must not block that.
    await helper.startPreparing({ user: manager, id });
    await helper.markPrepared({ user: manager, id });
    const result = await helper.dispatchOrder({ user: manager, id });
    assert.equal(result.order.status, "Out For Delivery");

    const detail = await request(manager, `/${id}`);
    assert.equal(detail.status, 200);
    assert.equal(detail.data.data.order.customer.address, "Old free-text address, no governorate");
    assert.equal(detail.data.data.order.customer.governorate, undefined);
  });

  await t.test("HTTP lifecycle permissions and repeated returns", async () => {
    const v = await variant(3);
    const data = body(v); data.items[0].quantity = 3;
    const created = await request(seller, "", "POST", data, "http-lifecycle");
    const id = created.data.data.order._id;
    const item = created.data.data.order.items[0]._id;
    assert.equal((await request(seller, `/${id}`, "PATCH", { notes: "Changed" })).status, 200);
    assert.equal((await request(seller, `/${id}/prepare`, "PATCH", {})).status, 403);
    for (const action of ["prepare", "prepared", "dispatch"]) assert.equal((await request(manager, `/${id}/${action}`, "PATCH", {})).status, 200);
    assert.equal((await request(followUp, `/${id}/cancel`, "PATCH", { reason: "No" })).status, 403);
    const value = { items: [{ orderItem: item, quantity: 1 }], reason: "REFUSED" };
    // Full sales-team collaboration - `other` (a different saler) can
    // return items on an order `seller` created.
    assert.equal((await request(other, `/${id}/returns`, "POST", value, "other-return")).status, 200);
    assert.equal((await request(followUp, `/${id}/deliver`, "PATCH", {})).status, 200);
    assert.equal((await request(manager, `/${id}/returns`, "POST", value, "http-return-2")).status, 200);
    const final = await request(seller, `/${id}/returns`, "POST", value, "http-return-3");
    assert.equal(final.data.data.order.status, "Returned");
    assert.equal((await request(seller, `/${id}/returns`, "POST", value, "other-return")).data.replayed, true);
    assert.equal((await request(seller, `/${id}/returns`, "POST", value, "")).status, 400);
    assert.equal((await request(other, `/${id}/history`)).status, 200);
    assert.equal((await request(followUp, `/${id}/history`)).status, 200);
  });
  await t.test("Dashboard financial fields are hidden from follow-up but visible to saler/manager/superadmin", async () => {
    const dashboardHelper = require("../src/helpers/dashboard.helper");
    const o = await dispatched(2, manager);
    await helper.deliverOrder({ user: followUp, id: o.id });

    for (const user of [admin, manager, seller]) {
      const data = await dashboardHelper.getOverview(user, {});
      assert.ok(Number.isInteger(data.statistics.deliveredItemValue));
      assert.ok(Number.isInteger(data.today.deliveredItemValue));
    }

    const followUpOverview = await dashboardHelper.getOverview(followUp, {});
    assert.ok(Number.isInteger(followUpOverview.statistics.totalOrders));
    for (const field of ["deliveredItemValue", "totalOrderValue", "returnedValue"]) {
      assert.equal(followUpOverview.statistics[field], undefined);
    }
    assert.equal(followUpOverview.today.deliveredItemValue, undefined);
    assert.equal(followUpOverview.today.returnedValue, undefined);

    const managerCharts = await dashboardHelper.getSalesCharts(manager, { days: 7 });
    assert.ok(managerCharts.summary.revenue > 0);

    const followUpCharts = await dashboardHelper.getSalesCharts(followUp, { days: 7 });
    assert.ok(Number.isInteger(followUpCharts.summary.soldQuantity));
    assert.equal(followUpCharts.summary.revenue, undefined);
    assert.equal(followUpCharts.summary.returnedValue, undefined);
    assert.ok(followUpCharts.dailySales.every((day) => day.revenue === undefined && Number.isInteger(day.soldQuantity)));
    assert.ok(followUpCharts.topModels.every((row) => row.revenue === undefined));
  });

  await t.test("Realized gross profit is delivered revenue minus each item's historical unit cost, hidden from follow-up", async () => {
    const dashboardHelper = require("../src/helpers/dashboard.helper");
    const costedProduct = await Product.create({ name: "Profit shoe", modelCode: `PROFIT${++sequence}`, costPrice: 70, defaultSalePrice: 100, createdBy: admin._id });
    const v = await Variant.create({ product: costedProduct._id, color: `profit-${sequence}`, size: 39, sku: `PROFIT-SKU-${sequence}`, stockQuantity: 5 });
    const data = { customer: { name: "Test", phone: "07701234567", instagramUsername: "test", governorate: "بغداد", city: "الكرخ", nearestLandmark: "Test landmark" }, items: [{ variant: String(v._id), quantity: 2, unitPrice: 100 }], regionId: "3146" };

    const before = await dashboardHelper.getOverview(manager, {});
    const created = await create(data, "profit-order-" + (++sequence), seller);
    const id = String(created.order._id);
    await helper.startPreparing({ user: manager, id });
    await helper.markPrepared({ user: manager, id });
    await helper.dispatchOrder({ user: manager, id });
    await helper.deliverOrder({ user: followUp, id });
    const after = await dashboardHelper.getOverview(manager, {});

    // 2 units delivered at 100 each = 200 revenue; cost 70 each = 140; profit 60.
    assert.equal(after.statistics.deliveredItemValue - before.statistics.deliveredItemValue, 200);
    assert.equal(after.statistics.realizedGrossProfit - before.statistics.realizedGrossProfit, 60);

    const followUpAfter = await dashboardHelper.getOverview(followUp, {});
    assert.equal(followUpAfter.statistics.realizedGrossProfit, undefined);
    assert.equal(followUpAfter.statistics.realizedGrossProfitMargin, undefined);
  });

  await t.test("Employee Sales Performance still attributes delivered units to the order's original creator, even when teammates prepared/shipped/delivered it", async () => {
    const dashboardHelper = require("../src/helpers/dashboard.helper");
    const before = await dashboardHelper.getEmployeePerformance(admin, {});
    const unitsFor = (rows, userId) =>
      rows.employees.find((e) => e._id === String(userId))?.unitsSold ?? 0;
    const sellerBefore = unitsFor(before, seller._id);
    const otherBefore = unitsFor(before, other._id);

    const v = await variant(2);
    const data = body(v);
    data.items[0].quantity = 2;
    const created = await create(data, `collab-attribution-${++sequence}`, seller);
    const id = String(created.order._id);

    await helper.startPreparing({ user: manager, id });
    await helper.markPrepared({ user: manager, id });
    await helper.dispatchOrder({ user: manager, id });
    // `other` - a different Sales Employee, not this order's creator -
    // confirms delivery. Section 3: editing/preparing/shipping/cancelling
    // a teammate's order must never transfer sales attribution.
    await helper.deliverOrder({ user: other, id });

    const after = await dashboardHelper.getEmployeePerformance(admin, {});
    assert.equal(unitsFor(after, seller._id) - sellerBefore, 2);
    assert.equal(unitsFor(after, other._id) - otherBefore, 0);

    // Returning 1 of the 2 delivered units: unitsSold (already net of
    // returns) drops by 1, and the new returnedUnits figure attributes the
    // return to the same original creator, not whoever filed it.
    const returnedUnitsFor = (rows, userId) =>
      rows.employees.find((e) => e._id === String(userId))?.returnedUnits ?? 0;
    const sellerReturnedBefore = returnedUnitsFor(after, seller._id);
    await helper.returnOrderItems({
      user: other,
      id,
      key: `collab-attribution-return-${sequence}`,
      body: { items: [{ orderItem: String(created.order.items[0]._id), quantity: 1 }], reason: "REFUSED" },
    });
    const afterReturn = await dashboardHelper.getEmployeePerformance(admin, {});
    assert.equal(unitsFor(afterReturn, seller._id) - sellerBefore, 1);
    assert.equal(returnedUnitsFor(afterReturn, seller._id) - sellerReturnedBefore, 1);
  });

  await t.test("Top Models includes the product's own current image, not a generic placeholder", async () => {
    const dashboardHelper = require("../src/helpers/dashboard.helper");
    const imagedProduct = await Product.create({
      name: "Imaged shoe", modelCode: `IMG${++sequence}`, images: [{ url: "https://cdn.example/imaged-shoe.jpg" }], createdBy: admin._id,
    });
    const v = await Variant.create({ product: imagedProduct._id, color: `imaged-${sequence}`, size: 40, sku: `IMG-SKU-${sequence}`, stockQuantity: 5 });
    const data = body(v);
    const created = await create(data, `imaged-model-${sequence}`, seller);
    const id = String(created.order._id);
    await helper.startPreparing({ user: manager, id });
    await helper.markPrepared({ user: manager, id });
    await helper.dispatchOrder({ user: manager, id });
    await helper.deliverOrder({ user: followUp, id });

    // Scoped to just this one order (not the full getSalesCharts top-10
    // cutoff) so this assertion can't be pushed out by every other order
    // the rest of this suite has already created in the same database.
    const rows = await dashboardHelper.getTopSalesAggregation(
      { _id: new mongoose.Types.ObjectId(id) },
      { product: "$items.product", name: "$items.productSnapshot.name", modelCode: "$items.productSnapshot.modelCode" },
      10,
      { includeProductImage: true },
    );
    const row = rows.find((r) => String(r._id.product) === String(imagedProduct._id));
    assert.ok(row, "expected the imaged product to appear in topModels");
    assert.deepEqual(row._id.images, [{ _id: imagedProduct.images[0]._id, url: "https://cdn.example/imaged-shoe.jpg", publicId: null }]);
    assert.equal(String(row._id.primaryImageId), String(imagedProduct.images[0]._id));
  });

  await t.test("Dashboard overview rejects a date range wider than 366 days, matching the sales-charts cap", async () => {
    const dashboardHelper = require("../src/helpers/dashboard.helper");
    await assert.rejects(
      dashboardHelper.getOverview(manager, { from: "2000-01-01", to: "2030-01-01" }),
      { statusCode: 400 }
    );
    const ok = await dashboardHelper.getOverview(manager, { from: "2026-01-01", to: "2026-06-30" });
    assert.ok(Number.isInteger(ok.statistics.totalOrders));
  });

  await t.test("Orders can be searched by order number, customer name, or phone", async () => {
    const v = await variant(5);
    const alice = await request(seller, "", "POST", {
      customer: { name: "Alice Johnson", phone: "07701234567", governorate: "بغداد", city: "الكرخ", nearestLandmark: "Test landmark" },
      items: [{ variant: String(v._id), quantity: 1, unitPrice: 100 }],
      regionId: "3146",
    }, "search-alice");
    const bob = await request(seller, "", "POST", {
      customer: { name: "Bob Smith", phone: "07709999999", governorate: "بغداد", city: "الكرخ", nearestLandmark: "Test landmark" },
      items: [{ variant: String(v._id), quantity: 1, unitPrice: 100 }],
      regionId: "3146",
    }, "search-bob");
    assert.equal(alice.status, 201, JSON.stringify(alice));
    assert.equal(bob.status, 201, JSON.stringify(bob));
    const aliceOrderNumber = alice.data.data.order.orderNumber;

    const byNumber = await request(seller, `?search=${aliceOrderNumber.slice(4, 10).toLowerCase()}`, "GET");
    assert.ok(byNumber.data.data.orders.some((o) => o.orderNumber === aliceOrderNumber));

    const byName = await request(seller, "?search=alice", "GET");
    assert.ok(byName.data.data.orders.some((o) => o.customer.name === "Alice Johnson"));
    assert.ok(!byName.data.data.orders.some((o) => o.customer.name === "Bob Smith"));

    const byPhone = await request(seller, "?search=07709999999", "GET");
    assert.ok(byPhone.data.data.orders.some((o) => o.customer.name === "Bob Smith"));
  });

  // ==================== Order Issues ====================

  await t.test("Issues can be created for shipped and delivered orders, support multiple per order, reject unsupported statuses, and never touch inventory, reservations, returns or the order's own status", async () => {
    const o = await dispatched(2); // created by seller, status: Out For Delivery
    const before = await Variant.findById(o.v._id);

    const created = await issueHelper.createIssue({
      user: seller,
      id: o.id,
      body: { type: "DELIVERY_DELAY", description: "تأخر الشحن عن الموعد", priority: "high" },
      key: `issue-create-${++sequence}`,
    });
    assert.equal(created.issue.type, "DELIVERY_DELAY");
    assert.equal(created.issue.status, "open");
    assert.equal(created.issue.priority, "high");
    assert.match(created.issue.issueNumber, /^ISS-/);

    const second = await issueHelper.createIssue({
      user: followUp,
      id: o.id,
      body: { type: "CUSTOMER_COMPLAINT", description: "اتصل الزبون للشكوى", priority: "urgent" },
      key: `issue-create-${++sequence}`,
    });
    assert.notEqual(String(second.issue._id), String(created.issue._id));

    const { issues } = await issueHelper.getIssuesForOrder({ user: manager, orderId: o.id });
    assert.equal(issues.length, 2);

    const orderAfter = await Order.findById(o.id);
    assert.equal(orderAfter.status, "Out For Delivery");
    assert.equal(orderAfter.items[0].returnedQuantity, 0);
    assert.equal(orderAfter.deliveredAmount, 0);
    const variantAfter = await Variant.findById(o.v._id);
    assert.equal(variantAfter.stockQuantity, before.stockQuantity);
    assert.equal(variantAfter.reservedQuantity, before.reservedQuantity);
    assert.equal(await Return.countDocuments({ order: o.id }), 0);

    const freshOrder = await create(body(await variant(1)), `issue-guard-${++sequence}`);
    await assert.rejects(
      issueHelper.createIssue({ user: manager, id: String(freshOrder.order._id), body: { type: "OTHER", description: "x" }, key: `issue-guard-${++sequence}` }),
      { statusCode: 409 },
    );
  });

  await t.test("Issue lifecycle: follow-up, notes, resolution (requires a resolution description), and reopening - every action preserved in append-only history", async () => {
    const o = await dispatched(1);
    const created = await issueHelper.createIssue({ user: seller, id: o.id, body: { type: "SIZE_ISSUE", description: "قياس غير صحيح" }, key: `lifecycle-${++sequence}` });
    const issueId = String(created.issue._id);

    await assert.rejects(issueHelper.resolveIssue({ user: manager, issueId, resolution: "" }), { statusCode: 400 });

    const followedUp = await issueHelper.startFollowUp({ user: followUp, issueId });
    assert.equal(followedUp.issue.status, "in_progress");
    await assert.rejects(issueHelper.startFollowUp({ user: manager, issueId }), { statusCode: 409 });

    const noted = await issueHelper.addNote({ user: followUp, issueId, note: "تم التواصل مع الزبون" });
    assert.equal(noted.issue.events.length, 3);

    const resolved = await issueHelper.resolveIssue({ user: manager, issueId, resolution: "تم استبدال المقاس" });
    assert.equal(resolved.issue.status, "resolved");
    assert.equal(resolved.issue.resolution, "تم استبدال المقاس");
    assert.ok(resolved.issue.resolvedAt);
    await assert.rejects(issueHelper.resolveIssue({ user: manager, issueId, resolution: "مجددًا" }), { statusCode: 409 });

    await assert.rejects(issueHelper.reopenIssue({ user: seller, issueId }), { statusCode: 403 });
    await assert.rejects(issueHelper.reopenIssue({ user: followUp, issueId }), { statusCode: 403 });

    const reopened = await issueHelper.reopenIssue({ user: manager, issueId, note: "الزبون أعاد الاتصال" });
    assert.equal(reopened.issue.status, "open");
    assert.equal(reopened.issue.resolvedBy, null);
    assert.equal(reopened.issue.resolvedAt, null);
    assert.equal(reopened.issue.resolution, null);

    const finalIssue = await OrderIssue.findById(issueId);
    assert.deepEqual(finalIssue.events.map((e) => e.action), ["created", "started_follow_up", "note_added", "resolved", "reopened"]);
    // The original resolution text is still recoverable from history even though the top-level field was cleared on reopen.
    assert.equal(finalIssue.events.find((e) => e.action === "resolved").resolution, "تم استبدال المقاس");
  });

  await t.test("Issue actions merge into the order's own chronological activity timeline via GET /orders/:id, without altering OrderStatusHistory itself", async () => {
    const o = await dispatched(1, manager);
    const statusHistoryCountBefore = await History.countDocuments({ order: o.id });
    const createdIssue = await issueHelper.createIssue({ user: manager, id: o.id, body: { type: "OTHER", description: "ملاحظة عامة" }, key: `merge-issue-${++sequence}` });
    await issueHelper.resolveIssue({ user: manager, issueId: String(createdIssue.issue._id), resolution: "تم الحل" });

    const detail = await request(manager, `/${o.id}`);
    assert.equal(detail.status, 200);
    assert.equal(detail.data.data.issues.length, 1);
    const issueEntries = detail.data.data.history.filter((h) => h.kind === "issue");
    assert.equal(issueEntries.length, 2);
    assert.equal(issueEntries[0].label, "تم تسجيل مشكلة");
    assert.equal(issueEntries[1].label, "تم حل المشكلة");
    assert.equal(await History.countDocuments({ order: o.id }), statusHistoryCountBefore);
  });

  await t.test("HTTP: issue routes enforce role permissions, scope access, and idempotent duplicate submissions", async () => {
    const o = await dispatched(1, seller);
    const payload = { type: "COURIER_ISSUE", description: "شركة التوصيل لم تصل", priority: "urgent" };
    const createdRes = await request(seller, `/${o.id}/issues`, "POST", payload, "http-issue-001");
    assert.equal(createdRes.status, 201);
    const issueId = createdRes.data.data.issue._id;

    const replay = await request(seller, `/${o.id}/issues`, "POST", payload, "http-issue-001");
    assert.equal(replay.status, 200);
    assert.equal(replay.data.replayed, true);
    assert.equal(await OrderIssue.countDocuments({ order: o.id }), 1);

    assert.equal((await request(manager, `/${o.id}/issues`)).status, 200);
    // Full sales-team collaboration - `other` can now see this order (and
    // so its issues) even though `seller` created it.
    assert.equal((await request(other, `/${o.id}/issues`)).status, 200);

    assert.equal((await request(manager, `/${o.id}/issues/${issueId}/resolve`, "PATCH", { resolution: "تم التواصل مع الشركة" })).status, 200);
    assert.equal((await request(followUp, `/${o.id}/issues/${issueId}/reopen`, "PATCH", {})).status, 403);
    assert.equal((await request(manager, `/${o.id}/issues/${issueId}/reopen`, "PATCH", {})).status, 200);
  });

  await t.test("Issues tab groups multiple issues per order into one row, filters by sub-status independently, and the Orders table carries the same bounded unresolved-issue summary", async () => {
    const o1 = await dispatched(1, manager);
    const o2 = await dispatched(1, manager);
    await issueHelper.createIssue({ user: manager, id: o1.id, body: { type: "OTHER", description: "a" }, key: `tab-issue-${++sequence}` });
    await issueHelper.createIssue({ user: manager, id: o1.id, body: { type: "OTHER", description: "b", priority: "urgent" }, key: `tab-issue-${++sequence}` });
    const o2Issue = await issueHelper.createIssue({ user: manager, id: o2.id, body: { type: "OTHER", description: "c" }, key: `tab-issue-${++sequence}` });
    await issueHelper.resolveIssue({ user: manager, issueId: String(o2Issue.issue._id), resolution: "تم الحل" });

    const listed = await issueHelper.listIssues(manager, { page: 1, limit: 50 });
    const row1 = listed.rows.find((r) => String(r.order._id) === o1.id);
    const row2 = listed.rows.find((r) => String(r.order._id) === o2.id);
    assert.equal(row1.issueCount, 2);
    assert.equal(row1.unresolvedCount, 2);
    assert.equal(row1.highestUnresolvedPriority, "urgent");
    assert.equal(row2.issueCount, 1);
    assert.equal(row2.unresolvedCount, 0);
    assert.equal(row2.highestUnresolvedPriority, null);

    const openOnly = await issueHelper.listIssues(manager, { status: "open", page: 1, limit: 50 });
    assert.ok(openOnly.rows.some((r) => String(r.order._id) === o1.id));
    assert.ok(!openOnly.rows.some((r) => String(r.order._id) === o2.id));

    const stats = await issueHelper.getIssuesStats(manager, {});
    assert.ok(stats.unresolvedOrders >= 1);

    const ordersRes = await request(manager, "?limit=50", "GET");
    const tableRow1 = ordersRes.data.data.orders.find((row) => row._id === o1.id);
    const tableRow2 = ordersRes.data.data.orders.find((row) => row._id === o2.id);
    assert.equal(tableRow1.issuesSummary.unresolvedCount, 2);
    assert.equal(tableRow1.issuesSummary.highestPriority, "urgent");
    assert.equal(tableRow2.issuesSummary, null);
  });

  // ==================== Al-Waseet Shipment Registration (Phase 4) ====================
  // Every test below mocks alwaseetService's network-facing functions -
  // no real call to Al-Waseet is ever made by this suite, matching the
  // "mocked responses only" safety requirement. `ALWASEET_ENABLED` is never
  // set to "true" anywhere in this process, so the real createOrder's hard
  // gate (tested explicitly below) stays active throughout.

  const withMockedAlwaseet = async (mocks, fn) => {
    const originals = {};
    for (const key of Object.keys(mocks)) {
      originals[key] = alwaseetService[key];
      alwaseetService[key] = mocks[key];
    }
    try {
      return await fn();
    } finally {
      for (const key of Object.keys(mocks)) alwaseetService[key] = originals[key];
    }
  };
  // `body(v)` already includes a regionId (global mock above), so order
  // creation itself now resolves `shipping` directly - no separate
  // setShippingLocation call needed here anymore.
  const prepareWithLocation = async (user = manager) => {
    const v = await variant(3);
    const created = await create(body(v), `alwaseet-prep-${++sequence}`);
    const id = String(created.order._id);
    await helper.markPrepared({ user, id });
    return { id, variantId: String(v._id) };
  };

  // ==================== Order-Form Shipping Integration ====================
  // Shipping fields (region/package size) are now collected directly on
  // order creation/editing instead of only afterward via the Shipping
  // Panel - these tests cover the resolution/revalidation logic added to
  // createOrder/updateOrder, independent of the registration tests above.

  await t.test("Creating an order for an unsupported governorate (حلبجة) leaves shipping unset, never an invented mapping", async () => {
    const v = await variant(2);
    const created = await create(
      { customer: { name: "Test", phone: "07701234567", governorate: "حلبجة", city: "المركز", nearestLandmark: "x" }, items: [{ variant: String(v._id), quantity: 1, unitPrice: 100 }] },
      `halabja-${++sequence}`
    );
    assert.equal(created.order.shipping, undefined);
    assert.equal(created.order.shippingMapping.supported, false);
  });

  await t.test("Creating an order for a supported governorate without a regionId is rejected with a clear Arabic reason", async () => {
    const v = await variant(2);
    await assert.rejects(
      create(
        { customer: { name: "Test", phone: "07701234567", governorate: "بغداد", city: "الكرخ", nearestLandmark: "x" }, items: [{ variant: String(v._id), quantity: 1, unitPrice: 100 }] },
        `noregion-create-${++sequence}`
      ),
      (error) => {
        assert.equal(error.statusCode, 422);
        assert.match(error.message, /منطقة شركة الوسيط/);
        return true;
      }
    );
  });

  await t.test("Creating an order with an invalid regionId is rejected, and a valid one resolves city/region/package size", async () => {
    const v1 = await variant(2);
    await assert.rejects(
      create(
        { customer: { name: "Test", phone: "07701234567", governorate: "بغداد", city: "الكرخ", nearestLandmark: "x" }, items: [{ variant: String(v1._id), quantity: 1, unitPrice: 100 }], regionId: "999999" },
        `badregion-create-${++sequence}`
      ),
      { statusCode: 422 }
    );

    const v2 = await variant(2);
    const valid = await create(
      { customer: { name: "Test", phone: "07701234567", governorate: "بغداد", city: "الكرخ", nearestLandmark: "x" }, items: [{ variant: String(v2._id), quantity: 1, unitPrice: 100 }], regionId: "3146" },
      `goodregion-create-${++sequence}`
    );
    assert.equal(valid.order.shipping.cityId, "1");
    assert.equal(valid.order.shipping.regionId, "3146");
    assert.equal(valid.order.shipping.packageSizeId, "1");
    assert.equal(valid.order.shipping.packageSizeLabel, "عادي");
    assert.equal(valid.order.shipping.integrationStatus, "not_registered");
  });

  await t.test("Editing an order's governorate invalidates the old region and requires a fresh one for the new city", async () => {
    const v = await variant(3);
    const created = await create(body(v), `gov-change-${++sequence}`);
    const id = String(created.order._id);
    assert.equal(created.order.shipping.cityId, "1"); // بغداد

    const withoutRegion = await request(seller, `/${id}`, "PATCH", { customer: { ...body(v).customer, governorate: "كربلاء" } });
    assert.equal(withoutRegion.status, 422, JSON.stringify(withoutRegion.data));

    const withRegion = await request(seller, `/${id}`, "PATCH", { customer: { ...body(v).customer, governorate: "كربلاء" }, regionId: "3146" });
    assert.equal(withRegion.status, 200, JSON.stringify(withRegion.data));
    assert.equal(withRegion.data.data.order.shipping.cityId, "2"); // كربلاء
  });

  await t.test("Once a shipment is registered, ANY edit touching the Al-Waseet payload is blocked - not just customer/region", async () => {
    const { id } = await prepareWithLocation();
    await withMockedAlwaseet(
      { createOrder: async () => ({ qr_id: 990010, qr_link: "https://alwaseet-iq.net/merchant/print-single-tcpdf?id=990010&token=@@secret990010" }) },
      () => helper.registerShipment({ user: manager, id })
    );

    await assert.rejects(helper.updateOrder({ user: manager, id, body: { notes: "late note" } }), { statusCode: 409 });
    await assert.rejects(helper.updateOrder({ user: manager, id, body: { discount: 5 } }), { statusCode: 409 });

    // The one field that never reaches Al-Waseet at all stays editable.
    const stillOk = await helper.updateOrder({ user: manager, id, body: { preferredDeliveryTime: "evening" } });
    assert.equal(stillOk.order.preferredDeliveryTime, "evening");
    assert.equal(stillOk.order.shipping.integrationStatus, "registered"); // untouched
  });

  await t.test("alwaseetService.createOrder refuses to run while ALWASEET_ENABLED is false - the real safety gate, not mocked", async () => {
    await assert.rejects(alwaseetService.createOrder({}), (error) => {
      assert.equal(error.code, "ALWASEET_DISABLED");
      assert.equal(error.statusCode, 403);
      return true;
    });
  });

  await t.test("Successful mocked registration sets the registered state without touching inventory, totals, or the order's own status", async () => {
    const { id, variantId } = await prepareWithLocation();
    const createOrderCalls = [];
    const result = await withMockedAlwaseet(
      {
        createOrder: async (payload) => {
          createOrderCalls.push(payload);
          return { qr_id: 990001, qr_link: "https://alwaseet-iq.net/merchant/print-single-tcpdf?id=990001&token=@@secret990001" };
        },
      },
      () => helper.registerShipment({ user: manager, id }),
    );

    assert.equal(createOrderCalls.length, 1);
    assert.equal(createOrderCalls[0].city_id, "1"); // بغداد
    assert.equal(createOrderCalls[0].region_id, "3146");
    assert.equal(createOrderCalls[0].client_mobile, "+9647701234567");
    assert.equal(createOrderCalls[0].package_size, "1");
    assert.equal(createOrderCalls[0].replacement, "0");
    assert.equal(createOrderCalls[0].price, String(result.order.totalAmount));

    assert.equal(result.order.shipping.integrationStatus, "registered");
    assert.equal(result.order.shipping.externalOrderId, "990001");
    assert.equal(result.order.shipping.hasReceipt, true);
    assert.equal(result.order.shipping.receiptUrl, undefined); // never leaves the Backend
    assert.equal(result.order.status, "Prepared"); // untouched by registration

    const variantAfter = await Variant.findById(variantId);
    assert.equal(variantAfter.reservedQuantity, 1); // unchanged - still only reserved
    assert.equal(variantAfter.stockQuantity, 3);
    assert.equal(await Movement.countDocuments({ order: id, type: "SALE" }), 0);

    const history = await History.find({ order: id }).sort({ createdAt: 1 });
    const entry = history.find((h) => h.reason === "تسجيل الشحنة لدى شركة الوسيط");
    assert.ok(entry);
    assert.equal(String(entry.changedBy), String(manager._id));
    assert.equal(entry.fromStatus, "Prepared");
    assert.equal(entry.toStatus, "Prepared"); // never implies a status change

    // The internal order lifecycle still works exactly as before, fully
    // independent of the now-"registered" shipping state.
    const dispatchResult = await helper.dispatchOrder({ user: manager, id });
    assert.equal(dispatchResult.order.status, "Out For Delivery");
    assert.equal(dispatchResult.order.shipping.integrationStatus, "registered");
  });

  await t.test("Registration stores Al-Waseet's financial breakdown for reconciliation, visible to financial roles and hidden from follow-up", async () => {
    const { id } = await prepareWithLocation();
    const result = await withMockedAlwaseet(
      {
        createOrder: async () => ({
          qr_id: 990020,
          qr_link: "https://alwaseet-iq.net/merchant/print-single-tcpdf?id=990020&token=@@secret990020",
          price: "25000",
          company_price: 4000,
          merchant_price: 21000,
          cash_fee: 0,
          city_fees: 0,
          pickup_id: "1",
          merchant_created_at: "2024-08-10 16:30:10",
        }),
      },
      () => helper.registerShipment({ user: manager, id }),
    );

    const financials = result.order.shipping.providerFinancials;
    assert.ok(financials);
    assert.equal(financials.price, 25000);
    assert.equal(financials.companyPrice, 4000);
    assert.equal(financials.merchantPrice, 21000);
    assert.equal(financials.cashFee, 0);
    assert.equal(financials.cityFees, 0);
    assert.equal(financials.pickupId, "1");
    assert.equal(financials.merchantCreatedAt, "2024-08-10 16:30:10");

    // order.totalAmount/subtotal/deliveryFee must never be derived from
    // this data - it's reconciliation-only.
    assert.notEqual(result.order.totalAmount, financials.merchantPrice);

    const stored = await Order.findById(id);
    assert.equal(stored.shipping.providerFinancials.merchantPrice, 21000);

    const followUpView = helper.serialize(stored, followUp);
    assert.equal(followUpView.shipping.providerFinancials, undefined);
  });

  await t.test("Registration is rejected with a clear Arabic reason when the customer name is missing", async () => {
    const { id } = await prepareWithLocation();
    await Order.updateOne({ _id: id }, { $set: { "customer.name": "" } });
    await assert.rejects(
      helper.registerShipment({ user: manager, id }),
      (error) => {
        assert.equal(error.statusCode, 422);
        assert.match(error.message, /اسم العميل/);
        return true;
      },
    );
  });

  await t.test("Registration is rejected when no Al-Waseet region has been set yet (legacy order predating region-at-creation)", async () => {
    const v = await variant(2);
    const created = await create(body(v), `alwaseet-noregion-${++sequence}`);
    const id = String(created.order._id);
    await helper.markPrepared({ user: manager, id });
    // Orders created today always resolve a region at creation time (see
    // the global mock/body() above) - simulate a legacy order that
    // predates this feature by clearing it directly.
    await Order.updateOne({ _id: id }, { $unset: { shipping: 1 } });
    await assert.rejects(
      helper.registerShipment({ user: manager, id }),
      (error) => {
        assert.equal(error.statusCode, 422);
        assert.match(error.message, /منطقة شركة الوسيط/);
        return true;
      },
    );
  });

  await t.test("Registration is rejected when the package size is missing (data-integrity guard)", async () => {
    const { id } = await prepareWithLocation();
    await Order.updateOne({ _id: id }, { $set: { "shipping.packageSizeId": null } });
    await assert.rejects(
      helper.registerShipment({ user: manager, id }),
      (error) => {
        assert.equal(error.statusCode, 422);
        assert.match(error.message, /حجم الطرد/);
        return true;
      },
    );
  });

  await t.test("Unauthorized roles cannot register a shipment over HTTP", async () => {
    const { id } = await prepareWithLocation();
    assert.equal((await request(seller, `/${id}/shipping/register`, "POST", {})).status, 403);
    assert.equal((await request(followUp, `/${id}/shipping/register`, "POST", {})).status, 403);
  });

  await t.test("Duplicate registration is rejected once an order is already registered", async () => {
    const { id } = await prepareWithLocation();
    await withMockedAlwaseet(
      { createOrder: async () => ({ qr_id: 990002, qr_link: "https://alwaseet-iq.net/merchant/print-single-tcpdf?id=990002&token=@@secret990002" }) },
      () => helper.registerShipment({ user: manager, id }),
    );
    await assert.rejects(
      helper.registerShipment({ user: manager, id }),
      (error) => {
        assert.equal(error.statusCode, 422);
        assert.match(error.message, /مسجَّلة مسبقًا|مسبقًا/);
        return true;
      },
    );
  });

  await t.test("Concurrent registration requests on the same order succeed exactly once (atomic duplicate-prevention guard)", async () => {
    const { id } = await prepareWithLocation();
    let createOrderCallCount = 0;
    const results = await withMockedAlwaseet(
      {
        createOrder: async () => {
          createOrderCallCount += 1;
          await new Promise((resolve) => setTimeout(resolve, 30));
          return { qr_id: 990003, qr_link: "https://alwaseet-iq.net/merchant/print-single-tcpdf?id=990003&token=@@secret990003" };
        },
      },
      () => Promise.allSettled([
        helper.registerShipment({ user: manager, id }),
        helper.registerShipment({ user: manager, id }),
      ]),
    );

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");
    assert.equal(fulfilled.length, 1);
    assert.equal(rejected.length, 1);
    assert.equal(rejected[0].reason.statusCode, 409);
    assert.equal(createOrderCallCount, 1); // never two external calls for one order
    assert.equal((await Order.findById(id)).shipping.integrationStatus, "registered");
  });

  await t.test("A confirmed external API rejection marks the shipment failed and allows a retry", async () => {
    const { id } = await prepareWithLocation();
    await assert.rejects(
      withMockedAlwaseet(
        { createOrder: async () => { throw Object.assign(new Error("المحافظة غير مخدومة"), { code: "ALWASEET_API_ERROR", statusCode: 502 }); } },
        () => helper.registerShipment({ user: manager, id }),
      ),
    );
    const afterFailure = await Order.findById(id);
    assert.equal(afterFailure.shipping.integrationStatus, "failed");
    assert.equal(afterFailure.shipping.lastError.message, "المحافظة غير مخدومة");
    assert.equal(afterFailure.shipping.registeringBy, null); // claim lock released

    // Retry is explicitly allowed after a confirmed (non-ambiguous) failure.
    const retried = await withMockedAlwaseet(
      { createOrder: async () => ({ qr_id: 990004, qr_link: "https://alwaseet-iq.net/merchant/print-single-tcpdf?id=990004&token=@@secret990004" }) },
      () => helper.registerShipment({ user: manager, id }),
    );
    assert.equal(retried.order.shipping.integrationStatus, "registered");
  });

  await t.test("An ambiguous timeout marks the shipment pending_unconfirmed and blocks further registration until reconciled", async () => {
    const { id } = await prepareWithLocation();
    await assert.rejects(
      withMockedAlwaseet(
        { createOrder: async () => { throw Object.assign(new Error("انتهت المهلة"), { code: "ALWASEET_TIMEOUT", ambiguous: true, statusCode: 504 }); } },
        () => helper.registerShipment({ user: manager, id }),
      ),
    );
    const afterTimeout = await Order.findById(id);
    assert.equal(afterTimeout.shipping.integrationStatus, "pending_unconfirmed");

    // Blocked outright - never an automatic retry, and no manual retry
    // either until this is reconciled (which this phase cannot do yet,
    // since /merchant-orders remains permission-blocked per Phase 2).
    await assert.rejects(
      helper.registerShipment({ user: manager, id }),
      (error) => {
        assert.equal(error.statusCode, 422);
        assert.match(error.message, /مراجعة يدوية/);
        return true;
      },
    );
  });

  await t.test("Receipt proxy streams the PDF through the Backend and never leaks the token-bearing qr_link to the Dashboard", async () => {
    const { id } = await prepareWithLocation();
    await withMockedAlwaseet(
      { createOrder: async () => ({ qr_id: 990005, qr_link: "https://alwaseet-iq.net/merchant/print-single-tcpdf?id=990005&token=@@verysecrettoken990005" }) },
      () => helper.registerShipment({ user: manager, id }),
    );

    const detail = await request(manager, `/${id}`);
    const detailText = JSON.stringify(detail.data);
    assert.ok(!detailText.includes("verysecrettoken990005"));
    assert.equal(detail.data.data.order.shipping.hasReceipt, true);
    assert.equal(detail.data.data.order.shipping.receiptUrl, undefined);
    assert.equal(detail.data.data.order.shipping.externalOrderId, "990005");

    const originalFetch = global.fetch;
    let fetchedReceiptUrl = null;
    global.fetch = async (url, init) => {
      const href = url.toString();
      if (href.includes("127.0.0.1")) return originalFetch(url, init);
      fetchedReceiptUrl = href;
      return {
        ok: true,
        status: 200,
        headers: { get: () => "application/pdf" },
        arrayBuffer: async () => new TextEncoder().encode("%PDF-FAKE-RECEIPT").buffer,
      };
    };
    let response, otherResponse;
    try {
      response = await fetch(`http://127.0.0.1:${server.address().port}/api/v1/orders/${id}/shipping/receipt`, {
        headers: { Authorization: `Bearer ${require("../src/utils/jwtService").generateAccessToken({ id: String(manager._id), role: manager.role, ver: 0 })}` },
      });
      // Full sales-team collaboration - `other` (a different saler, not
      // this order's creator) can now also reach its receipt; previously
      // blocked by order scope. Made with the same active fetch mock as
      // `response` above, never a real outbound call.
      otherResponse = await fetch(`http://127.0.0.1:${server.address().port}/api/v1/orders/${id}/shipping/receipt`, {
        headers: { Authorization: `Bearer ${require("../src/utils/jwtService").generateAccessToken({ id: String(other._id), role: other.role, ver: 0 })}` },
      });
    } finally {
      global.fetch = originalFetch;
    }

    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type") || "", /pdf/);
    const receivedBody = Buffer.from(await response.arrayBuffer()).toString();
    assert.equal(receivedBody, "%PDF-FAKE-RECEIPT");
    assert.ok(fetchedReceiptUrl.includes("verysecrettoken990005")); // used server-side only
    assert.ok(!receivedBody.includes("verysecrettoken990005")); // never echoed back to the client

    assert.equal(otherResponse.status, 200);
  });

  await t.test("The receipt proxy refuses an untrusted host even if a corrupted record somehow stored one", async () => {
    const { id } = await prepareWithLocation();
    await withMockedAlwaseet(
      { createOrder: async () => ({ qr_id: 990006, qr_link: "https://alwaseet-iq.net/merchant/print-single-tcpdf?id=990006&token=@@secret990006" }) },
      () => helper.registerShipment({ user: manager, id }),
    );
    // Simulate a corrupted/tampered record - direct DB write, never
    // reachable through the normal registration path.
    await Order.updateOne({ _id: id }, { $set: { "shipping.receiptUrl": "https://evil.example.com/receipt.pdf" } });

    const originalFetch = global.fetch;
    let calledEvilHost = false;
    global.fetch = async (url, init) => {
      const href = url.toString();
      if (href.includes("127.0.0.1")) return originalFetch(url, init);
      calledEvilHost = true;
      return { ok: true, status: 200, headers: { get: () => "application/pdf" }, arrayBuffer: async () => new ArrayBuffer(0) };
    };
    let response;
    try {
      response = await fetch(`http://127.0.0.1:${server.address().port}/api/v1/orders/${id}/shipping/receipt`, {
        headers: { Authorization: `Bearer ${require("../src/utils/jwtService").generateAccessToken({ id: String(manager._id), role: manager.role, ver: 0 })}` },
      });
    } finally {
      global.fetch = originalFetch;
    }

    assert.equal(response.status, 502);
    assert.equal(calledEvilHost, false); // refused before ever attempting the fetch
  });

  // ==================== Al-Waseet Delivery Issue Sync ====================
  // Every test below mocks alwaseetService.getOrdersByIdsBulk - no real
  // call to Al-Waseet is ever made, matching the "mocked responses only"
  // safety requirement. None of these ever touch order.status, inventory,
  // OrderReturn, or financial fields (section 8) - asserted explicitly
  // below, not just assumed.

  const registerForSync = async (qrId) => {
    const { id, variantId } = await prepareWithLocation();
    await withMockedAlwaseet(
      { createOrder: async () => ({ qr_id: qrId, qr_link: `https://alwaseet-iq.net/merchant/print-single-tcpdf?id=${qrId}` }) },
      () => helper.registerShipment({ user: manager, id }),
    );
    await helper.dispatchOrder({ user: manager, id }); // -> "Out For Delivery", an ACTIVE_SHIPMENT_STATUSES member
    return { id, variantId };
  };

  const bulkRecord = (qrId, overrides = {}) => ({
    id: qrId,
    status_id: "1",
    status: "فعال",
    issue_notes: "لا يوجد",
    updated_at: "2026-01-01 10:00:00",
    ...overrides,
  });

  await t.test("Sync creates an automatic issue from meaningful driver notes and updates shipping bookkeeping", async () => {
    const { id } = await registerForSync(770001);
    await withMockedAlwaseet(
      { getOrdersByIdsBulk: async () => [bulkRecord(770001, { issue_notes: "الزبون لا يرد على الاتصال" })] },
      () => issueHelper.syncOrderFromAlwaseet({ user: followUp, id }),
    );

    const order = await Order.findById(id);
    assert.equal(order.shipping.externalStatus, "فعال");
    assert.equal(order.shipping.externalStatusId, 1);
    assert.ok(order.shipping.lastSyncedAt);
    assert.equal(order.status, "Out For Delivery"); // untouched - section 8

    const issues = await OrderIssue.find({ order: id });
    assert.equal(issues.length, 1);
    const issue = issues[0];
    assert.equal(issue.source, "alwaseet");
    assert.equal(issue.sourceType, "automatic");
    assert.equal(issue.status, "open");
    assert.equal(issue.type, "COURIER_ISSUE");
    assert.equal(issue.description, "الزبون لا يرد على الاتصال");
    assert.equal(issue.externalShipmentId, "770001");
    assert.equal(issue.createdBy, null); // never a fictional employee
    assert.equal(issue.events.length, 1);
    assert.equal(issue.events[0].action, "alwaseet_detected");
    assert.equal(issue.events[0].performedBy, undefined);
    assert.equal(await AlwaseetSyncEvent.countDocuments({ order: id }), 1);
  });

  await t.test("Sync creates an automatic issue from the verified return status (id 16) even with placeholder notes", async () => {
    const { id } = await registerForSync(770002);
    await withMockedAlwaseet(
      { getOrdersByIdsBulk: async () => [bulkRecord(770002, { status_id: "16", status: "قيد الارجاع الى التاجر (في عهدة المندوب)" })] },
      () => issueHelper.syncOrderFromAlwaseet({ user: followUp, id }),
    );

    const issues = await OrderIssue.find({ order: id });
    assert.equal(issues.length, 1);
    assert.equal(issues[0].events[0].action, "alwaseet_return_status");
    assert.equal(issues[0].description, "تحديث حالة الشحنة لدى شركة الوسيط: قيد الارجاع الى التاجر (في عهدة المندوب)");
  });

  await t.test("Sync ignores placeholder notes and non-triggering statuses, but still updates externalStatus bookkeeping", async () => {
    const { id } = await registerForSync(770003);
    await withMockedAlwaseet(
      { getOrdersByIdsBulk: async () => [bulkRecord(770003, { status_id: "3", status: "قيد التوصيل الى الزبون (في عهدة المندوب)" })] },
      () => issueHelper.syncOrderFromAlwaseet({ user: followUp, id }),
    );

    assert.equal(await OrderIssue.countDocuments({ order: id }), 0);
    const order = await Order.findById(id);
    assert.equal(order.shipping.externalStatus, "قيد التوصيل الى الزبون (في عهدة المندوب)");
    assert.equal(order.shipping.externalStatusId, 3);
  });

  await t.test("Repeated identical sync is a safe no-op - no duplicate issue or event", async () => {
    const { id } = await registerForSync(770004);
    const record = () => [bulkRecord(770004, { issue_notes: "طرد تالف" })];
    await withMockedAlwaseet({ getOrdersByIdsBulk: async () => record() }, () =>
      issueHelper.syncOrderFromAlwaseet({ user: followUp, id }),
    );
    const result = await withMockedAlwaseet({ getOrdersByIdsBulk: async () => record() }, () =>
      issueHelper.syncOrderFromAlwaseet({ user: followUp, id }),
    );

    assert.equal(result.triggered, true);
    assert.equal(result.created, false); // duplicate, not a second issue
    const issues = await OrderIssue.find({ order: id });
    assert.equal(issues.length, 1);
    assert.equal(issues[0].events.length, 1); // no duplicate follow-up event either
  });

  await t.test("A driver's updated notes on an already-open automatic issue become a follow-up event, preserving the original description", async () => {
    const { id } = await registerForSync(770005);
    await withMockedAlwaseet(
      { getOrdersByIdsBulk: async () => [bulkRecord(770005, { issue_notes: "محاولة أولى فاشلة", updated_at: "2026-01-01 10:00:00" })] },
      () => issueHelper.syncOrderFromAlwaseet({ user: followUp, id }),
    );
    await withMockedAlwaseet(
      { getOrdersByIdsBulk: async () => [bulkRecord(770005, { issue_notes: "محاولة ثانية فاشلة ايضا", updated_at: "2026-01-01 14:00:00" })] },
      () => issueHelper.syncOrderFromAlwaseet({ user: followUp, id }),
    );

    const issues = await OrderIssue.find({ order: id });
    assert.equal(issues.length, 1); // follow-up, not a second issue
    assert.equal(issues[0].description, "محاولة أولى فاشلة"); // original preserved
    assert.equal(issues[0].events.length, 2);
    assert.equal(issues[0].events[1].action, "alwaseet_notes_updated");
    assert.equal(issues[0].events[1].note, "محاولة ثانية فاشلة ايضا");
  });

  await t.test("A new distinct automatic issue is created once a prior one is resolved", async () => {
    const { id } = await registerForSync(770006);
    await withMockedAlwaseet(
      { getOrdersByIdsBulk: async () => [bulkRecord(770006, { issue_notes: "مشكلة أولى", updated_at: "2026-01-01 10:00:00" })] },
      () => issueHelper.syncOrderFromAlwaseet({ user: followUp, id }),
    );
    const first = await OrderIssue.findOne({ order: id });
    await issueHelper.resolveIssue({ user: followUp, issueId: first._id, resolution: "تم التواصل مع الزبون" });

    await withMockedAlwaseet(
      { getOrdersByIdsBulk: async () => [bulkRecord(770006, { issue_notes: "مشكلة جديدة مختلفة", updated_at: "2026-01-02 10:00:00" })] },
      () => issueHelper.syncOrderFromAlwaseet({ user: followUp, id }),
    );

    const issues = await OrderIssue.find({ order: id }).sort({ createdAt: 1 });
    assert.equal(issues.length, 2);
    assert.equal(issues[0].status, "resolved");
    assert.equal(issues[1].status, "open");
    assert.equal(issues[1].description, "مشكلة جديدة مختلفة");
  });

  await t.test("Concurrent sync requests for the same new provider event create exactly one issue", async () => {
    const { id } = await registerForSync(770007);
    const record = () => [bulkRecord(770007, { issue_notes: "نفس الإشكال بالضبط" })];

    await withMockedAlwaseet({ getOrdersByIdsBulk: async () => record() }, () =>
      Promise.allSettled([
        issueHelper.syncOrderFromAlwaseet({ user: followUp, id }),
        issueHelper.syncOrderFromAlwaseet({ user: followUp, id }),
      ]),
    );

    assert.equal(await OrderIssue.countDocuments({ order: id }), 1);
    const only = await OrderIssue.findOne({ order: id });
    assert.equal(only.events.length, 1);
  });

  await t.test("A permission/API error during sync never fabricates an issue or shipment status, and propagates to the caller", async () => {
    const { id } = await registerForSync(770008);
    const before = await Order.findById(id);

    await assert.rejects(
      withMockedAlwaseet(
        { getOrdersByIdsBulk: async () => { throw Object.assign(new Error("ليس لديك صلاحية الوصول"), { code: "ALWASEET_API_ERROR", statusCode: 400 }); } },
        () => issueHelper.syncOrderFromAlwaseet({ user: followUp, id }),
      ),
      (error) => {
        assert.equal(error.code, "ALWASEET_API_ERROR");
        return true;
      },
    );

    assert.equal(await OrderIssue.countDocuments({ order: id }), 0);
    const after = await Order.findById(id);
    assert.equal(after.shipping.externalStatus, before.shipping.externalStatus); // untouched
    assert.ok(after.shipping.lastError.message.includes("صلاحية"));
  });

  await t.test("bulkSyncActiveShipments only considers registered, active-status shipments and tallies created/updated/failed", async () => {
    const { id: activeId } = await registerForSync(770009);
    // A registered-but-delivered-and-returned order is out of scope - not
    // "active" per ACTIVE_SHIPMENT_STATUSES, never queried at all.
    const { id: deliveredId } = await registerForSync(770010);
    await Order.updateOne({ _id: deliveredId }, { $set: { status: "Returned" } });

    const seen = [];
    const summary = await withMockedAlwaseet(
      {
        getOrdersByIdsBulk: async (ids) => {
          seen.push(...ids);
          return ids
            .filter((qid) => qid === "770009")
            .map((qid) => bulkRecord(qid, { issue_notes: "مشكلة في التسليم" }));
        },
      },
      () => issueHelper.bulkSyncActiveShipments(),
    );

    assert.ok(seen.includes("770009"));
    assert.ok(!seen.includes("770010"));
    assert.ok(summary.checked >= 1);
    assert.ok(summary.issuesCreated >= 1);
    assert.equal(await OrderIssue.countDocuments({ order: activeId }), 1);
  });

  await t.test("Manual single-order sync is reachable over HTTP, gated like other follow-up actions, and resolving an imported issue never touches the external shipment status", async () => {
    const { id } = await registerForSync(770011);

    const unauthorized = await request(seller, `/${id}/issues/sync-alwaseet`, "POST", {});
    // seller has no scope over a manager-created order - 403/404 either
    // way, never a successful sync for an inaccessible order.
    assert.notEqual(unauthorized.status, 200);

    const res = await withMockedAlwaseet(
      { getOrdersByIdsBulk: async () => [bulkRecord(770011, { issue_notes: "لم يتم العثور على العميل" })] },
      () => request(followUp, `/${id}/issues/sync-alwaseet`, "POST", {}),
    );
    assert.equal(res.status, 200);
    assert.equal(res.data.data.triggered, true);

    const issue = await OrderIssue.findOne({ order: id });
    await issueHelper.resolveIssue({ user: followUp, issueId: issue._id, resolution: "تم حل المشكلة مع الزبون" });

    const after = await Order.findById(id);
    assert.equal(after.shipping.integrationStatus, "registered"); // resolving never changes this
    assert.equal(after.shipping.externalStatus, "فعال"); // untouched by the internal resolve
  });

  await t.test("listIssues source filter separates internal vs. Al-Waseet-imported issues", async () => {
    const { id } = await registerForSync(770012);
    await withMockedAlwaseet(
      { getOrdersByIdsBulk: async () => [bulkRecord(770012, { issue_notes: "إشكال من الوسيط" })] },
      () => issueHelper.syncOrderFromAlwaseet({ user: followUp, id }),
    );
    await issueHelper.createIssue({
      user: followUp,
      id,
      body: { type: "OTHER", description: "إشكال داخلي يدوي" },
      key: `internal-issue-${id}`,
    });

    // Scoped by this order's own number so pagination over every other
    // order-with-issues accumulated earlier in this suite can't hide it.
    const { orderNumber } = await Order.findById(id).select("orderNumber");
    const all = await issueHelper.listIssues(manager, { source: "all", search: orderNumber });
    const onlyAlwaseet = await issueHelper.listIssues(manager, { source: "alwaseet", search: orderNumber });
    const onlyInternal = await issueHelper.listIssues(manager, { source: "internal", search: orderNumber });

    const row = (rows) => rows.find((r) => String(r.order._id) === id);
    assert.ok(row(all.rows));
    assert.ok(row(onlyAlwaseet.rows));
    assert.ok(row(onlyInternal.rows));

    await assert.rejects(issueHelper.listIssues(manager, { source: "bogus" }));
  });

  await t.test("Manually-created issues default to source=internal/manual and still require a real creator", async () => {
    const { id } = await registerForSync(770013);
    const { issue } = await issueHelper.createIssue({
      user: followUp,
      id,
      body: { type: "SIZE_ISSUE", description: "مقاس غير مطابق" },
      key: `internal-only-${id}`,
    });

    assert.equal(issue.source, "internal");
    assert.equal(issue.sourceType, "manual");
    assert.equal(String(issue.createdBy._id ?? issue.createdBy), String(followUp._id));
  });

  await t.test("Distinct provider-event categories stay independent, open issues; a repeat within the same category still follows up on the first", async () => {
    const { id } = await registerForSync(770014);

    await withMockedAlwaseet(
      { getOrdersByIdsBulk: async () => [bulkRecord(770014, { status_id: "1", issue_notes: "ملاحظة من المندوب" })] },
      () => issueHelper.syncOrderFromAlwaseet({ user: followUp, id }),
    );
    await withMockedAlwaseet(
      { getOrdersByIdsBulk: async () => [bulkRecord(770014, { status_id: "16", status: "قيد الارجاع الى التاجر (في عهدة المندوب)", issue_notes: "لا يوجد" })] },
      () => issueHelper.syncOrderFromAlwaseet({ user: followUp, id }),
    );
    await withMockedAlwaseet(
      { getOrdersByIdsBulk: async () => [bulkRecord(770014, { status_id: "1", issue_notes: "ملاحظة ثانية من المندوب" })] },
      () => issueHelper.syncOrderFromAlwaseet({ user: followUp, id }),
    );

    const issues = await OrderIssue.find({ order: id }).sort({ createdAt: 1 });
    assert.equal(issues.length, 2); // independent - never merged across categories
    assert.equal(issues[0].triggerCategory, "alwaseet_detected");
    assert.equal(issues[0].status, "open");
    assert.equal(issues[0].events.length, 2); // the 3rd sync followed up here, not a 3rd issue
    assert.equal(issues[0].events[1].action, "alwaseet_notes_updated");
    assert.equal(issues[0].events[1].note, "ملاحظة ثانية من المندوب");
    assert.equal(issues[1].triggerCategory, "alwaseet_return_status");
    assert.equal(issues[1].status, "open");
    assert.equal(issues[1].events.length, 1);
  });

  await t.test("bulkSyncActiveShipments persists sync status, and a permission error is never reported as a successful synchronization", async () => {
    await registerForSync(770015);

    await withMockedAlwaseet(
      { getOrdersByIdsBulk: async () => { throw Object.assign(new Error("ليس لديك صلاحية الوصول"), { code: "ALWASEET_API_ERROR", statusCode: 400 }); } },
      () => issueHelper.bulkSyncActiveShipments(),
    );

    const afterFailure = await issueHelper.getSyncStatus();
    assert.equal(afterFailure.connectionStatus, "permission_denied");
    assert.ok(afterFailure.lastSyncAt);
    assert.equal(afterFailure.lastSyncFailed > 0, true);
    assert.match(afterFailure.lastSyncError.message, /صلاحية/);

    await withMockedAlwaseet(
      { getOrdersByIdsBulk: async (ids) => ids.map((qid) => bulkRecord(qid)) },
      () => issueHelper.bulkSyncActiveShipments(),
    );

    const afterSuccess = await issueHelper.getSyncStatus();
    assert.equal(afterSuccess.connectionStatus, "ok");
    assert.equal(afterSuccess.lastSyncError, null);
    assert.equal(afterSuccess.lastSyncFailed, 0);
  });

  await t.test("GET /products strips the aggregate purchase/retail/profit/margin fields for Sales Employees, keeps them for Superadmin/Manager, and never restricts quantities", async () => {
    const product = await Product.create({ name: "Permission card shoe", modelCode: "PCARD", costPrice: 10000, defaultSalePrice: 20000, createdBy: admin._id });
    await catalog.createVariant({ product: product._id, color: "perm-color", size: 38, quantity: 5 }, { performedBy: admin._id });

    const requestProducts = async (user) => {
      const response = await fetch(`http://127.0.0.1:${server.address().port}/api/v1/products?search=PCARD`, {
        headers: { ...(user ? { Authorization: `Bearer ${require("../src/utils/jwtService").generateAccessToken({ id: String(user._id), role: user.role, ver: 0 })}` } : {}) },
      });
      const data = await response.json();
      return data.data.products.find((p) => p._id === String(product._id));
    };

    const asSeller = await requestProducts(seller);
    assert.equal(asSeller.inventorySummary.totalStockQuantity, 5);
    assert.equal("totalPurchaseValue" in asSeller.inventorySummary, false);
    assert.equal("totalRetailValue" in asSeller.inventorySummary, false);
    assert.equal("expectedGrossProfit" in asSeller.inventorySummary, false);
    assert.equal("grossProfitMargin" in asSeller.inventorySummary, false);

    const asFollowUp = await requestProducts(followUp);
    assert.equal("totalRetailValue" in asFollowUp.inventorySummary, false);

    const asManager = await requestProducts(manager);
    assert.equal(asManager.inventorySummary.totalPurchaseValue, 50000);
    assert.equal(asManager.inventorySummary.totalRetailValue, 100000);
    assert.equal(asManager.inventorySummary.expectedGrossProfit, 50000);

    const asAdmin = await requestProducts(admin);
    assert.equal(asAdmin.inventorySummary.totalPurchaseValue, 50000);
  });

  await require("./review.regressions")(t, { server, admin, manager, seller, followUp, create, body, variant, dispatched, returning });
});
