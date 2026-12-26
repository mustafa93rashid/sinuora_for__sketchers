const { test } = require("node:test");
const assert = require("node:assert/strict");
const { spawn, execFileSync } = require("node:child_process");
const { mkdtempSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { once } = require("node:events");
const net = require("node:net");
const mongoose = require("mongoose");
const { MongoClient } = require("mongodb");
const Order = require("../src/models/order.model");
const Customer = require("../src/models/customer.model");
const CustomerHistory = require("../src/models/customerHistory.model");
const History = require("../src/models/orderStatusHistory.model");
const Return = require("../src/models/orderReturn.model");
const Product = require("../src/models/product.model");
const Variant = require("../src/models/productVariant.model");
const Movement = require("../src/models/inventoryTransaction.model");
const helper = require("../src/helpers/order.helper");
const customerHelper = require("../src/helpers/customer.helper");
const customerController = require("../src/controllers/customer.controller");
const alwaseetService = require("../src/services/alwaseet.service");

process.env.ALWASEET_USERNAME ||= "test-user";
process.env.ALWASEET_PASSWORD ||= "test-pass";

test("Customer data layer on an isolated MongoDB replica set", { skip: !process.env.MONGOD_BINARY, timeout: 120000 }, async (t) => {
  const portServer = net.createServer().listen(0, "127.0.0.1");
  await once(portServer, "listening");
  const port = portServer.address().port;
  await new Promise((resolve) => portServer.close(resolve));
  const dataPath = mkdtempSync(join(tmpdir(), "sfs-customers-tests-"));
  const processHandle = spawn(process.env.MONGOD_BINARY, ["--dbpath", dataPath, "--port", String(port), "--bind_ip", "127.0.0.1", "--replSet", "sfsCustomersTest", "--logpath", join(dataPath, "mongo.log")], { windowsHide: true, stdio: "ignore" });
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
  await bootstrap.db("admin").command({ replSetInitiate: { _id: "sfsCustomersTest", members: [{ _id: 0, host: `127.0.0.1:${port}` }] } });
  await bootstrap.close();
  await mongoose.connect(`mongodb://127.0.0.1:${port}/sfs_customers_test?replicaSet=sfsCustomersTest`, { serverSelectionTimeoutMS: 20000 });
  for (const model of [Order, Customer, CustomerHistory, Return, History, Product, Variant, Movement]) { await model.init(); await model.createIndexes(); }

  const seller = { _id: new mongoose.Types.ObjectId(), role: "saler" };
  const other = { _id: new mongoose.Types.ObjectId(), role: "saler" };
  const followUp = { _id: new mongoose.Types.ObjectId(), role: "follow-up" };
  const admin = { _id: new mongoose.Types.ObjectId(), role: "superadmin" };
  const product = await Product.create({ name: "Test shoe", modelCode: "TEST", createdBy: admin._id });
  let sequence = 0;
  const variant = (stock) => { const n = ++sequence; return Variant.create({ product: product._id, color: `color-${n}`, size: 38, sku: `TEST-SKU-${n}`, stockQuantity: stock }); };
  const bodyFor = (phone, v, overrides = {}) => ({
    customer: { name: "Test Customer", phone, instagramUsername: "", governorate: "بغداد", city: "الكرخ", nearestLandmark: "Test landmark", ...overrides },
    items: [{ variant: String(v._id), quantity: 1, unitPrice: 100 }],
    regionId: "3146",
  });
  const create = (value, key, user = seller) => helper.createOrder({ user, body: value, key });

  const originalGetRegions = alwaseetService.getRegions;
  const originalGetPackageSizes = alwaseetService.getPackageSizes;
  alwaseetService.getRegions = async () => [{ id: "3146", region_name: "مركز" }];
  alwaseetService.getPackageSizes = async () => [{ id: "1", size: "عادي" }];
  t.after(() => {
    alwaseetService.getRegions = originalGetRegions;
    alwaseetService.getPackageSizes = originalGetPackageSizes;
  });

  await t.test("First order for a phone number creates a Customer and links it", async () => {
    const v = await variant(3);
    const result = await create(bodyFor("07701111111", v), "cust-create-001");
    const order = await Order.findById(result.order._id);
    assert.ok(order.customerRef);
    const customer = await Customer.findById(order.customerRef);
    assert.equal(customer.normalizedPhone, "+9647701111111");
    assert.equal(customer.name, "Test Customer");
    assert.equal(customer.totalOrders, 1);
    assert.equal(customer.loyaltyTier, "potential");
  });

  await t.test("Second order for the same phone links to the existing customer, not a new one", async () => {
    const v = await variant(3);
    const first = await create(bodyFor("07702222222", v), "cust-create-002a");
    const v2 = await variant(3);
    const second = await create(bodyFor("07702222222", v2), "cust-create-002b");
    const orderA = await Order.findById(first.order._id);
    const orderB = await Order.findById(second.order._id);
    assert.equal(String(orderA.customerRef), String(orderB.customerRef));
    assert.equal(await Customer.countDocuments({ normalizedPhone: "+9647702222222" }), 1);
    assert.equal((await Customer.findById(orderA.customerRef)).totalOrders, 2);
  });

  await t.test("The same real-world number typed in different formats links to one customer, never a duplicate", async () => {
    const v = await variant(3);
    const first = await create(bodyFor("07706060606", v), "cust-format-a"); // local
    const v2 = await variant(3);
    const second = await create(bodyFor("+9647706060606", v2), "cust-format-b"); // international
    const v3 = await variant(3);
    const third = await create(bodyFor("009647706060606", v3), "cust-format-c"); // 00-dialing-prefix

    const orderA = await Order.findById(first.order._id);
    const orderB = await Order.findById(second.order._id);
    const orderC = await Order.findById(third.order._id);
    assert.equal(String(orderA.customerRef), String(orderB.customerRef));
    assert.equal(String(orderB.customerRef), String(orderC.customerRef));
    assert.equal(await Customer.countDocuments({ normalizedPhone: "+9647706060606" }), 1);
    const customer = await Customer.findById(orderA.customerRef);
    assert.equal(customer.totalOrders, 3);
    // Every order's own stored snapshot is also normalized to the same
    // canonical form, regardless of which format it was submitted in.
    assert.equal(orderA.customer.phone, "+9647706060606");
    assert.equal(orderB.customer.phone, "+9647706060606");
    assert.equal(orderC.customer.phone, "+9647706060606");
  });

  await t.test("Concurrent order creation with the same new phone creates exactly one customer", async () => {
    const vA = await variant(3);
    const vB = await variant(3);
    await Promise.all([
      create(bodyFor("07703333333", vA), "cust-concurrent-a", seller),
      create(bodyFor("07703333333", vB), "cust-concurrent-b", other),
    ]);
    assert.equal(await Customer.countDocuments({ normalizedPhone: "+9647703333333" }), 1);
    const customer = await Customer.findOne({ normalizedPhone: "+9647703333333" });
    assert.equal(customer.totalOrders, 2);
  });

  await t.test("Changing the customer's name on a later order updates the profile without creating a duplicate, and logs history", async () => {
    const v = await variant(3);
    const first = await create(bodyFor("07704444444", v), "cust-name-a");
    const orderA = await Order.findById(first.order._id);
    const beforeCustomer = await Customer.findById(orderA.customerRef);
    assert.equal(beforeCustomer.name, "Test Customer");

    const v2 = await variant(3);
    await create(bodyFor("07704444444", v2, { name: "Renamed Customer" }), "cust-name-b");

    assert.equal(await Customer.countDocuments({ normalizedPhone: "+9647704444444" }), 1);
    const afterCustomer = await Customer.findById(orderA.customerRef);
    assert.equal(afterCustomer.name, "Renamed Customer");
    const historyEntries = await CustomerHistory.find({ customer: afterCustomer._id });
    assert.ok(historyEntries.some((entry) => entry.changes.some((c) => c.field === "name" && c.to === "Renamed Customer")));
  });

  await t.test("A blank field on a new order never erases existing profile data", async () => {
    const v = await variant(3);
    await create(bodyFor("07705555555", v, { nearestLandmark: "Original Landmark" }), "cust-blank-a");

    // orderInput.helper.js requires nearestLandmark to be non-empty for a
    // real order, so this test targets customer.helper.js's own
    // non-destructive rule directly rather than going through createOrder.
    const session = await mongoose.startSession();
    await session.withTransaction(async () => {
      await customerHelper.findOrCreateCustomer({
        phone: "07705555555",
        name: "Test Customer",
        username: "",
        secondaryPhone: "",
        governorate: "بغداد",
        city: "الكرخ",
        nearestLandmark: "",
        changedBy: seller._id,
        session,
      });
    });
    await session.endSession();

    const customer = await Customer.findOne({ normalizedPhone: "+9647705555555" });
    assert.equal(customer.nearestLandmark, "Original Landmark");
  });

  await t.test("Stats recompute correctly across deliver, partial return, and order-level amounts", async () => {
    const v = await variant(5);
    const result = await create({ ...bodyFor("07706666666", v), items: [{ variant: String(v._id), quantity: 2, unitPrice: 100 }] }, "cust-stats-a");
    const orderId = String(result.order._id);

    await helper.startPreparing({ user: admin, id: orderId });
    await helper.markPrepared({ user: admin, id: orderId });
    await helper.dispatchOrder({ user: admin, id: orderId });
    await helper.deliverOrder({ user: followUp, id: orderId });

    let customer = await Customer.findOne({ normalizedPhone: "+9647706666666" });
    assert.equal(customer.netUnits, 2);
    assert.equal(customer.merchandiseAmount, 200);
    assert.equal(customer.completedOrders, 1);
    assert.equal(customer.loyaltyTier, "repeat");

    const order = await Order.findById(orderId);
    await helper.returnOrderItems({
      user: followUp,
      id: orderId,
      body: { items: [{ orderItem: String(order.items[0]._id), quantity: 1 }], reason: "CHANGED_MIND", note: "" },
      key: "cust-stats-return-a",
    });

    customer = await Customer.findOne({ normalizedPhone: "+9647706666666" });
    assert.equal(customer.netUnits, 1);
    assert.equal(customer.merchandiseAmount, 100);
    assert.equal(customer.returnedOrders, 1);
    assert.equal(customer.loyaltyTier, "new");
  });

  await t.test("Cancelling an order keeps it out of completed stats", async () => {
    const v = await variant(3);
    const result = await create(bodyFor("07707777777", v), "cust-cancel-a");
    await helper.cancelOrder({ user: seller, id: result.order._id, body: { reason: "Customer changed mind" } });
    const customer = await Customer.findOne({ normalizedPhone: "+9647707777777" });
    assert.equal(customer.totalOrders, 1);
    assert.equal(customer.cancelledOrders, 1);
    assert.equal(customer.netUnits, 0);
    assert.equal(customer.loyaltyTier, "potential");
  });

  await t.test("Reverting a delivery (revertToShipped) removes the delivered units from stats", async () => {
    const v = await variant(5);
    const result = await create(bodyFor("07708888888", v), "cust-revert-a");
    const orderId = result.order._id;
    await helper.startPreparing({ user: admin, id: orderId });
    await helper.markPrepared({ user: admin, id: orderId });
    await helper.dispatchOrder({ user: admin, id: orderId });
    await helper.deliverOrder({ user: followUp, id: orderId });

    let customer = await Customer.findOne({ normalizedPhone: "+9647708888888" });
    assert.equal(customer.netUnits, 1);

    await helper.revertToShipped({ user: admin, id: orderId });

    customer = await Customer.findOne({ normalizedPhone: "+9647708888888" });
    assert.equal(customer.netUnits, 0);
    assert.equal(customer.completedOrders, 0);
  });

  await t.test("Editing an order's phone to a different number re-links and recomputes both customers", async () => {
    const v = await variant(3);
    const result = await create(bodyFor("07709999999", v), "cust-edit-a");
    const orderId = result.order._id;

    await helper.updateOrder({
      user: seller,
      id: orderId,
      body: { customer: { name: "Test Customer", phone: "07700000001", instagramUsername: "", governorate: "بغداد", city: "الكرخ", nearestLandmark: "Test landmark" } },
    });

    const order = await Order.findById(orderId);
    const oldCustomer = await Customer.findOne({ normalizedPhone: "+9647709999999" });
    const newCustomer = await Customer.findOne({ normalizedPhone: "+9647700000001" });
    assert.equal(String(order.customerRef), String(newCustomer._id));
    assert.equal(oldCustomer.totalOrders, 0);
    assert.equal(newCustomer.totalOrders, 1);
  });

  await t.test("Concurrent stats-affecting mutations against the same customer both land correctly", async () => {
    const vA = await variant(5);
    const vB = await variant(5);
    const orderA = await create(bodyFor("07701010101", vA), "cust-race-a");
    const orderB = await create(bodyFor("07701010101", vB), "cust-race-b");

    for (const id of [orderA.order._id, orderB.order._id]) {
      await helper.startPreparing({ user: admin, id });
      await helper.markPrepared({ user: admin, id });
      await helper.dispatchOrder({ user: admin, id });
    }

    // Deliver both orders for the same customer concurrently - each
    // recomputeCustomerStats call runs in its own transaction against the
    // same Customer document; MongoDB's write-conflict retry (already
    // relied on elsewhere via runTransaction) must serialize them without
    // a lost update.
    await Promise.all([
      helper.deliverOrder({ user: followUp, id: orderA.order._id }),
      helper.deliverOrder({ user: followUp, id: orderB.order._id }),
    ]);

    const customer = await Customer.findOne({ normalizedPhone: "+9647701010101" });
    assert.equal(customer.totalOrders, 2);
    assert.equal(customer.completedOrders, 2);
    assert.equal(customer.netUnits, 2);
    assert.equal(customer.merchandiseAmount, 200);
  });

  await t.test("getCustomerStats computes overview cards and segment-tab counts, redacting financials for follow-up", async () => {
    const before = await customerHelper.getCustomerStats({ canViewFinancials: true });

    // One potential customer (never delivered), one "new" (1 unit), one
    // "preferred" (4 units) - distinct phones so they can't collide with
    // any other sub-test's data.
    const vPotential = await variant(3);
    await create(bodyFor("07720000001", vPotential), "stats-potential");

    const vNew = await variant(3);
    const newOrder = await create(bodyFor("07720000002", vNew, { name: "Stats New" }), "stats-new");
    await helper.startPreparing({ user: admin, id: String(newOrder.order._id) });
    await helper.markPrepared({ user: admin, id: String(newOrder.order._id) });
    await helper.dispatchOrder({ user: admin, id: String(newOrder.order._id) });
    await helper.deliverOrder({ user: followUp, id: String(newOrder.order._id) });

    const vPreferred = await variant(5);
    const preferredOrder = await create({ ...bodyFor("07720000003", vPreferred), items: [{ variant: String(vPreferred._id), quantity: 4, unitPrice: 50 }] }, "stats-preferred");
    await helper.startPreparing({ user: admin, id: String(preferredOrder.order._id) });
    await helper.markPrepared({ user: admin, id: String(preferredOrder.order._id) });
    await helper.dispatchOrder({ user: admin, id: String(preferredOrder.order._id) });
    await helper.deliverOrder({ user: followUp, id: String(preferredOrder.order._id) });

    const after = await customerHelper.getCustomerStats({ canViewFinancials: true });

    assert.equal(after.overview.totalCustomers - before.overview.totalCustomers, 3);
    assert.equal(after.overview.newCustomers - before.overview.newCustomers, 1);
    assert.equal(after.overview.returningCustomers - before.overview.returningCustomers, 1);
    assert.equal(after.segments.all - before.segments.all, 3);
    assert.equal(after.segments[1] - before.segments[1], 1);
    assert.equal(after.segments[4] - before.segments[4], 1);

    const followUpStats = await customerHelper.getCustomerStats({ canViewFinancials: false });
    assert.equal("totalCustomerPurchases" in followUpStats.overview, false);
    assert.equal("averageOrderValue" in followUpStats.overview, false);
    assert.equal(followUpStats.overview.totalCustomers, after.overview.totalCustomers);
  });

  await t.test("getCustomerById scopes the order list the same way the orders endpoint does - follow-up never sees a 'New' order through the customer profile", async () => {
    const vHidden = await variant(3);
    const hidden = await create(bodyFor("07770000001", vHidden), "cust-scope-hidden");

    const vVisible = await variant(3);
    const visible = await create(bodyFor("07770000001", vVisible), "cust-scope-visible");
    await helper.startPreparing({ user: admin, id: String(visible.order._id) });
    await helper.markPrepared({ user: admin, id: String(visible.order._id) });
    await helper.dispatchOrder({ user: admin, id: String(visible.order._id) });
    await helper.deliverOrder({ user: followUp, id: String(visible.order._id) });

    const customerId = String((await Order.findById(hidden.order._id)).customerRef);
    assert.equal(String((await Order.findById(visible.order._id)).customerRef), customerId);

    const call = async (user) => {
      const res = {
        status(code) { this.statusCode = code; return this; },
        json(payload) { this.payload = payload; return this; },
      };
      await customerController.getCustomerById({ params: { id: customerId }, validatedQuery: { page: 1, limit: 10 }, user }, res);
      return res.payload.data;
    };

    const asFollowUp = await call(followUp);
    assert.equal(asFollowUp.ordersPagination.total, 1);
    assert.deepEqual(asFollowUp.orders.map((o) => String(o._id)), [String(visible.order._id)]);

    const asAdmin = await call(admin);
    assert.equal(asAdmin.ordersPagination.total, 2);
  });

  await t.test("getCustomerPreferences ranks sizes/colors/models by summed delivered quantity", async () => {
    const vA = await variant(5); // quantity 3 delivered
    const vB = await variant(5); // quantity 2 delivered
    const vC = await variant(5); // quantity 1 delivered

    const resultA = await create({ ...bodyFor("07730000001", vA), items: [{ variant: String(vA._id), quantity: 3, unitPrice: 50 }] }, "pref-order-a");
    const resultB = await create({ ...bodyFor("07730000001", vB), items: [{ variant: String(vB._id), quantity: 2, unitPrice: 50 }] }, "pref-order-b");
    const resultC = await create({ ...bodyFor("07730000001", vC), items: [{ variant: String(vC._id), quantity: 1, unitPrice: 50 }] }, "pref-order-c");

    for (const result of [resultA, resultB, resultC]) {
      const id = String(result.order._id);
      await helper.startPreparing({ user: admin, id });
      await helper.markPrepared({ user: admin, id });
      await helper.dispatchOrder({ user: admin, id });
      await helper.deliverOrder({ user: followUp, id });
    }

    const customer = await Customer.findOne({ normalizedPhone: "+9647730000001" });
    const preferences = await customerHelper.getCustomerPreferences(customer._id);

    assert.deepEqual(preferences.colors.map((c) => c.value), [vA.color, vB.color, vC.color]);
    assert.deepEqual(preferences.colors.map((c) => c.count), [3, 2, 1]);
    // Every variant shares size 38 and the same product name - ranking
    // collapses to one entry each, still correctly summed to 6 total units.
    assert.equal(preferences.sizes.length, 1);
    assert.equal(preferences.sizes[0].count, 6);
    assert.equal(preferences.models.length, 1);
    assert.equal(preferences.models[0].count, 6);
  });

  await t.test("updateCustomerProfile edits fields, logs one history entry, and is a no-op when nothing changed", async () => {
    const v = await variant(3);
    await create(bodyFor("07740000001", v, { name: "Original Name" }), "profile-edit-a");
    const customer = await Customer.findOne({ normalizedPhone: "+9647740000001" });

    const updated = await customerHelper.updateCustomerProfile({
      customerId: customer._id,
      updates: { name: "Edited Name", notes: "VIP, handle with care" },
      changedBy: admin._id,
    });

    assert.equal(updated.name, "Edited Name");
    assert.equal(updated.notes, "VIP, handle with care");

    const historyAfterEdit = await CustomerHistory.find({ customer: customer._id });
    assert.equal(historyAfterEdit.length, 1);
    assert.equal(historyAfterEdit[0].changes.length, 2);

    // Notes is never touched by order-triggered findOrCreateCustomer - a
    // second order for this phone must not blank it out or log it there.
    // (name is kept matching the just-edited value here so this order
    // doesn't itself trigger an unrelated findOrCreateCustomer history
    // entry - that path is already covered by Phase 1's own tests.)
    const v2 = await variant(3);
    await create(bodyFor("07740000001", v2, { name: "Edited Name" }), "profile-edit-b");
    const afterSecondOrder = await Customer.findById(customer._id);
    assert.equal(afterSecondOrder.notes, "VIP, handle with care");

    // Submitting the exact same values again writes zero new history.
    const noop = await customerHelper.updateCustomerProfile({
      customerId: customer._id,
      updates: { name: "Edited Name" },
      changedBy: admin._id,
    });
    assert.equal(noop.name, "Edited Name");
    assert.equal(await CustomerHistory.countDocuments({ customer: customer._id }), 1);

    // An explicit admin edit treats a blank value as a real change (unlike
    // findOrCreateCustomer's non-destructive rule).
    await customerHelper.updateCustomerProfile({
      customerId: customer._id,
      updates: { secondaryPhone: "" },
      changedBy: admin._id,
    });
    // secondaryPhone was never set, so clearing it to blank is still a
    // no-op (null -> null); confirm nearestLandmark, which WAS set, can be
    // explicitly blanked.
    await customerHelper.updateCustomerProfile({
      customerId: customer._id,
      updates: { nearestLandmark: "" },
      changedBy: admin._id,
    });
    // Non-"notes" profile fields use null (matching the schema default) as
    // their "cleared" representation, not an empty string.
    const afterBlank = await Customer.findById(customer._id);
    assert.equal(afterBlank.nearestLandmark, null);
  });

  await t.test("updateCustomerProfile normalizes secondaryPhone through the centralized helper, regardless of input format, and rejects garbage", async () => {
    const v = await variant(3);
    await create(bodyFor("07760000001", v), "secondary-edit-a");
    const customer = await Customer.findOne({ normalizedPhone: "+9647760000001" });

    for (const [input, expected] of [
      ["07701112233", "+9647701112233"],
      ["+9647701112233", "+9647701112233"],
      ["9647701112233", "+9647701112233"],
      ["009647701112233", "+9647701112233"],
    ]) {
      const updated = await customerHelper.updateCustomerProfile({
        customerId: customer._id,
        updates: { secondaryPhone: input },
        changedBy: admin._id,
      });
      assert.equal(updated.secondaryPhone, expected);
    }

    await assert.rejects(
      () => customerHelper.updateCustomerProfile({ customerId: customer._id, updates: { secondaryPhone: "12345" }, changedBy: admin._id }),
      { statusCode: 400 },
    );
  });

  await t.test("Creating an order for a supported governorate stores the validated Al-Waseet city/region ids on the Customer", async () => {
    const v = await variant(3);
    await create(bodyFor("07750000001", v), "alwaseet-ids-a");
    const customer = await Customer.findOne({ normalizedPhone: "+9647750000001" });
    assert.equal(customer.alwaseetCityId, "1");
    assert.equal(customer.alwaseetCityName, "بغداد");
    assert.equal(customer.alwaseetRegionId, "3146");
    assert.equal(customer.alwaseetRegionName, "مركز");
  });

  await t.test("Creating an order for an unsupported governorate (حلبجة) leaves the Al-Waseet ids null", async () => {
    const v = await variant(3);
    await create(bodyFor("07750000002", v, { governorate: "حلبجة" }), "alwaseet-ids-b");
    const customer = await Customer.findOne({ normalizedPhone: "+9647750000002" });
    assert.equal(customer.alwaseetCityId, null);
    assert.equal(customer.alwaseetCityName, null);
    assert.equal(customer.alwaseetRegionId, null);
    assert.equal(customer.alwaseetRegionName, null);
  });

  await t.test("Editing an order to a different supported governorate re-syncs the Customer's city id (never stale)", async () => {
    const v = await variant(3);
    const result = await create(bodyFor("07750000003", v), "alwaseet-ids-c");
    const orderId = String(result.order._id);

    await helper.updateOrder({
      user: seller,
      id: orderId,
      body: {
        customer: { name: "Test Customer", phone: "07750000003", instagramUsername: "", governorate: "كربلاء", city: "المركز", nearestLandmark: "Test landmark" },
        regionId: "3146",
      },
    });

    const customer = await Customer.findOne({ normalizedPhone: "+9647750000003" });
    assert.equal(customer.alwaseetCityId, "2");
    assert.equal(customer.alwaseetCityName, "كربلاء");
    assert.equal(customer.alwaseetRegionId, "3146");
  });

  await t.test("An edit that doesn't touch the customer block leaves the stored Al-Waseet ids untouched", async () => {
    const v = await variant(3);
    const result = await create(bodyFor("07750000004", v), "alwaseet-ids-d");
    const before = await Customer.findOne({ normalizedPhone: "+9647750000004" });

    await helper.updateOrder({ user: seller, id: String(result.order._id), body: { notes: "just a note" } });

    const after = await Customer.findOne({ normalizedPhone: "+9647750000004" });
    assert.equal(after.alwaseetCityId, before.alwaseetCityId);
    assert.equal(after.alwaseetRegionId, before.alwaseetRegionId);
  });

  await t.test("updateCustomerProfile clears the stored region (never carries it to a new city) when the governorate is manually edited", async () => {
    const v = await variant(3);
    await create(bodyFor("07750000005", v), "alwaseet-ids-e");
    const customer = await Customer.findOne({ normalizedPhone: "+9647750000005" });
    assert.equal(customer.alwaseetRegionId, "3146");

    const updated = await customerHelper.updateCustomerProfile({
      customerId: customer._id,
      updates: { governorate: "كربلاء" },
      changedBy: admin._id,
    });

    assert.equal(updated.alwaseetCityId, "2");
    assert.equal(updated.alwaseetCityName, "كربلاء");
    assert.equal(updated.alwaseetRegionId, null);
    assert.equal(updated.alwaseetRegionName, null);
  });

  await t.test("Instagram-only order (no phone) never creates a customer", async () => {
    // orderInput.helper.js requires phone for a real order - this
    // exercises findOrCreateCustomer's null-return path directly, matching
    // how the migration script will skip these historical rows.
    const session = await mongoose.startSession();
    let returned;
    await session.withTransaction(async () => {
      returned = await customerHelper.findOrCreateCustomer({ phone: "", name: "No Phone", username: "no_phone_customer", session });
    });
    await session.endSession();
    assert.equal(returned, null);
  });

  await t.test("Migration script is idempotent and dry-run makes no writes", async () => {
    const v = await variant(3);
    await create(bodyFor("07701212121", v, { name: "Migration Target" }), "cust-migrate-a");
    await Order.updateOne({ "customer.phone": "+9647701212121" }, { $set: { customerRef: null } });
    await Customer.deleteOne({ normalizedPhone: "+9647701212121" });

    const env = { ...process.env, MONGODB_URL: `mongodb://127.0.0.1:${port}/sfs_customers_test?replicaSet=sfsCustomersTest` };
    const scriptPath = require.resolve("../scripts/migrate-customers.js");

    // Dry run: no writes.
    execFileSync(process.execPath, [scriptPath], { env });
    assert.equal(await Customer.countDocuments({ normalizedPhone: "+9647701212121" }), 0);

    // Apply: creates the customer and links the order.
    execFileSync(process.execPath, [scriptPath, "--apply"], { env });
    const customer = await Customer.findOne({ normalizedPhone: "+9647701212121" });
    assert.ok(customer);
    assert.equal(customer.totalOrders, 1);
    const order = await Order.findOne({ "customer.phone": "+9647701212121" });
    assert.equal(String(order.customerRef), String(customer._id));
    // The order's own shipping (resolved at creation time against the
    // mocked but still-validated Al-Waseet region list) is recovered onto
    // the recreated Customer.
    assert.equal(customer.alwaseetCityId, "1");
    assert.equal(customer.alwaseetRegionId, "3146");

    // Re-running --apply is idempotent: same customer, same counts.
    execFileSync(process.execPath, [scriptPath, "--apply"], { env });
    assert.equal(await Customer.countDocuments({ normalizedPhone: "+9647701212121" }), 1);
    assert.equal((await Customer.findById(customer._id)).totalOrders, 1);
  });

  await t.test("Migration dry-run reports recoverable locations and flags a governorate conflict instead of guessing", async () => {
    const env = { ...process.env, MONGODB_URL: `mongodb://127.0.0.1:${port}/sfs_customers_test?replicaSet=sfsCustomersTest` };
    const scriptPath = require.resolve("../scripts/migrate-customers.js");
    const parseSummary = (output) => ({
      recoverable: Number(output.match(/Customers with a recoverable Al-Waseet location id: (\d+)/)[1]),
      conflicts: Number(output.match(/Potential location conflicts[^:]*: (\d+)/)[1]),
    });

    const before = parseSummary(execFileSync(process.execPath, [scriptPath], { env }).toString());

    // Same phone, two historical orders under different governorates - the
    // older one (Baghdad, Al-Waseet-supported) resolved shipping; the
    // newer, "latest" one (حلبجة, unsupported - no shipping of its own) is
    // what profile fields would be seeded from. The stored Baghdad region
    // id must never be attached to a حلبجة profile.
    const vOld = await variant(3);
    await create(bodyFor("07701313131", vOld), "conflict-old"); // بغداد, gets shipping resolved
    const vNew = await variant(3);
    await create(bodyFor("07701313131", vNew, { governorate: "حلبجة" }), "conflict-new");

    await Order.updateMany({ "customer.phone": "+9647701313131" }, { $set: { customerRef: null } });
    await Customer.deleteOne({ normalizedPhone: "+9647701313131" });

    const output = execFileSync(process.execPath, [scriptPath], { env }).toString();
    assert.match(output, /Unique customers \(distinct normalized phones\): \d+/);
    assert.match(output, /Orders eligible for linking \(valid phone\): \d+/);
    assert.match(output, /Orders without a valid mobile number: \d+/);

    const after = parseSummary(output);
    // This one customer contributes exactly one new conflict (two orders,
    // mismatched governorates) and zero new recoveries (the recoverable
    // order's governorate doesn't match the "latest" one, so it's withheld
    // rather than silently attached).
    assert.equal(after.conflicts, before.conflicts + 1);
    assert.equal(after.recoverable, before.recoverable);

    // Still a dry run - no writes, including no recovery actually applied.
    assert.equal(await Customer.countDocuments({ normalizedPhone: "+9647701313131" }), 0);
  });

  await t.test("Migration reformats a legacy local-format Customer/Order to the canonical international form, in place, preserving the link", async () => {
    const env = { ...process.env, MONGODB_URL: `mongodb://127.0.0.1:${port}/sfs_customers_test?replicaSet=sfsCustomersTest` };
    const scriptPath = require.resolve("../scripts/migrate-customers.js");

    // Simulate pre-existing legacy data: a Customer document stored in the
    // OLD local-format convention (bypassing findOrCreateCustomer, which
    // would already normalize to the new format) and an Order whose own
    // customer.phone snapshot is also still in the old format, already
    // linked to that same legacy customer document.
    const legacyCustomer = await Customer.create({
      normalizedPhone: "07790000001",
      secondaryPhone: "07790000002",
      name: "Legacy Customer",
      governorate: "بغداد",
      city: "الكرخ",
      createdAt: new Date(),
    });
    const v = await variant(3);
    const result = await create(bodyFor("07790000001", v), "legacy-format-order");
    const orderId = String(result.order._id);
    // Force the order back into the legacy format + re-link it to the
    // manually-created legacy customer doc, as if this were truly
    // historical, pre-standardization data.
    await Order.updateOne(
      { _id: orderId },
      { $set: { "customer.phone": "07790000001", customerRef: legacyCustomer._id } },
    );
    await Customer.deleteOne({ normalizedPhone: "+9647790000001" });

    const beforeCustomerId = legacyCustomer._id;

    execFileSync(process.execPath, [scriptPath, "--apply"], { env });

    // Same document _id - a true in-place reformat, not a replacement.
    const reformatted = await Customer.findById(beforeCustomerId);
    assert.equal(String(reformatted._id), String(beforeCustomerId));
    assert.equal(reformatted.normalizedPhone, "+9647790000001");
    assert.equal(reformatted.secondaryPhone, "+9647790000002");

    // No duplicate was created for the same real-world number.
    assert.equal(await Customer.countDocuments({ normalizedPhone: "+9647790000001" }), 1);

    // The order's own snapshot was reformatted too, and its link to the
    // SAME customer document survived untouched throughout.
    const reformattedOrder = await Order.findById(orderId);
    assert.equal(reformattedOrder.customer.phone, "+9647790000001");
    assert.equal(String(reformattedOrder.customerRef), String(beforeCustomerId));
  });

  await t.test("Migration prevents the duplicate-customer race: a legacy-format customer is reformatted BEFORE the linking pass runs", async () => {
    const env = { ...process.env, MONGODB_URL: `mongodb://127.0.0.1:${port}/sfs_customers_test?replicaSet=sfsCustomersTest` };
    const scriptPath = require.resolve("../scripts/migrate-customers.js");

    // A legacy-format Customer with no linked orders yet (as if it
    // predates this migration ever running) - if the linking pass ran
    // BEFORE the reformat pass, findOrCreateCustomer would query by the
    // NEW normalized value, miss this old-format document entirely, and
    // create a second, duplicate Customer for the same real number once
    // an order for it is scanned.
    const legacyCustomer = await Customer.create({ normalizedPhone: "07790000011", name: "Race Customer", governorate: "بغداد", city: "الكرخ" });
    const v = await variant(3);
    const result = await create(bodyFor("07790000011", v), "legacy-race-order");
    // createOrder itself ran BEFORE this migration exists, against the
    // live (already-standardized) codebase - it auto-created a SEPARATE,
    // new-format Customer for this number, since it couldn't find the
    // legacy old-format one. Clean that artifact up so the test starts
    // from exactly the single-legacy-customer state this migration must
    // handle correctly, then re-point the order back at the legacy doc.
    await Customer.deleteOne({ normalizedPhone: "+9647790000011" });
    await Order.updateOne({ _id: result.order._id }, { $set: { "customer.phone": "07790000011", customerRef: null } });

    execFileSync(process.execPath, [scriptPath, "--apply"], { env });

    assert.equal(await Customer.countDocuments({ normalizedPhone: "+9647790000011" }), 1);
    const customer = await Customer.findOne({ normalizedPhone: "+9647790000011" });
    assert.equal(customer.totalOrders, 1);
    const order = await Order.findById(result.order._id);
    assert.equal(String(order.customerRef), String(customer._id));
  });

  await t.test("Migration dry-run reports phone-reformat counts without writing, and detects a genuine duplicate-identity conflict", async () => {
    const env = { ...process.env, MONGODB_URL: `mongodb://127.0.0.1:${port}/sfs_customers_test?replicaSet=sfsCustomersTest` };
    const scriptPath = require.resolve("../scripts/migrate-customers.js");
    const parseSummary = (output) => ({
      conflicts: Number(output.match(/Customer identity conflicts detected[^:]*: (\d+)/)[1]),
    });

    const before = parseSummary(execFileSync(process.execPath, [scriptPath], { env }).toString());

    // Two separate Customer documents that both normalize to the SAME
    // real-world number - a genuine duplicate-identity conflict that must
    // never be silently merged.
    await Customer.create({ normalizedPhone: "07790000099", name: "Conflict A", governorate: "بغداد", city: "الكرخ" });
    await Customer.create({ normalizedPhone: "+9647790000099", name: "Conflict B", governorate: "بغداد", city: "الكرخ" });

    const dryOutput = execFileSync(process.execPath, [scriptPath], { env }).toString();
    const after = parseSummary(dryOutput);
    assert.equal(after.conflicts, before.conflicts + 1);

    // Still a dry run - neither conflicting document was touched.
    assert.equal(await Customer.countDocuments({ normalizedPhone: "07790000099" }), 1);
    assert.equal(await Customer.countDocuments({ normalizedPhone: "+9647790000099" }), 1);

    // Even in --apply mode, a conflicted pair is left untouched rather
    // than guessed at - both documents still exist afterward, unmerged.
    execFileSync(process.execPath, [scriptPath, "--apply"], { env });
    assert.equal(await Customer.countDocuments({ normalizedPhone: "07790000099" }), 1);
    assert.equal(await Customer.countDocuments({ normalizedPhone: "+9647790000099" }), 1);
  });
});
