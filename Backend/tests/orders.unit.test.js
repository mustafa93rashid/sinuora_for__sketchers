const { test } = require("node:test");
const assert = require("node:assert/strict");
const input = require("../src/helpers/orderInput.helper");
const Order = require("../src/models/order.model");
const helper = require("../src/helpers/order.helper");
const { resolveDateRange } = require("../src/helpers/dateRange.helper");

// ==================== Input And Permission Regression Tests ====================

const id = "abcdef123456abcdef123456";
const body = () => ({ customer: { name: "Customer", phone: "123", address: "Baghdad" }, items: [{ variant: id, quantity: 3, unitPrice: 100 }] });

test("Reject unknown fields, malformed customers and unsafe prices", () => {
  for (const field of ["status", "createdBy", "returnedQuantity", "totalAmount"]) assert.throws(() => input.order({ ...body(), [field]: 0 }));
  for (const customer of [null, [], "name", { name: {}, address: "a", phone: "123" }]) assert.throws(() => input.order({ ...body(), customer }), { statusCode: 400 });
  for (const quantity of [-1, 0, 1.5, "1", Number.MAX_SAFE_INTEGER + 1]) assert.throws(() => input.order({ ...body(), items: [{ variant: id, quantity, unitPrice: 1 }] }));
  assert.throws(() => input.order({ ...body(), items: [{ variant: id, quantity: 1, unitPrice: 0.1 }] }));
});

test("Customer name is optional but primary mobile is required, format-checked, and normalized to +964 international", () => {
  const validBase = () => ({ governorate: "بغداد", city: "الكرخ", nearestLandmark: "معلم قريب", phone: "07701234567" });
  const items = [{ variant: id, quantity: 1, unitPrice: 1 }];

  const result = input.order({ customer: validBase(), items });
  assert.equal(result.customer.name, "");
  assert.equal(result.customer.phone, "+9647701234567");

  // All 4 accepted input shapes converge on the same canonical output.
  for (const phone of ["07701234567", "+9647701234567", "9647701234567", "009647701234567"]) {
    assert.equal(input.order({ customer: { ...validBase(), phone }, items }).customer.phone, "+9647701234567");
  }

  for (const phone of ["", "123", "0770123456", "077012345678", "08701234567", "0770123456a", "+9647", "07"]) {
    assert.throws(() => input.order({ customer: { ...validBase(), phone }, items }), { statusCode: 400 });
  }
});

test("City is required alongside governorate and nearestLandmark", () => {
  const validBase = () => ({ governorate: "بغداد", city: "الكرخ", nearestLandmark: "معلم قريب", phone: "07701234567" });
  const items = [{ variant: id, quantity: 1, unitPrice: 1 }];

  assert.equal(input.order({ customer: validBase(), items }).customer.city, "الكرخ");
  for (const city of [undefined, "", "   "]) {
    assert.throws(() => input.order({ customer: { ...validBase(), city }, items }), { statusCode: 400 });
  }
});

test("Secondary mobile is optional, format-checked when present, rejects a duplicate of the primary (even across formats), and treats a bare prefix as empty", () => {
  const validBase = () => ({ governorate: "بغداد", city: "الكرخ", nearestLandmark: "معلم قريب", phone: "07701234567" });
  const items = [{ variant: id, quantity: 1, unitPrice: 1 }];
  const withSecondary = (secondaryPhone) => input.order({ customer: { ...validBase(), secondaryPhone }, items });

  // Bare leftover prefix (nothing typed beyond it) means "not filled in" -
  // both the current Frontend default (+9647) and the legacy one (07).
  assert.equal(withSecondary("07").customer.secondaryPhone, "");
  assert.equal(withSecondary("+9647").customer.secondaryPhone, "");
  assert.equal(withSecondary(undefined).customer.secondaryPhone, "");
  assert.equal(withSecondary("07709876543").customer.secondaryPhone, "+9647709876543");
  assert.throws(() => withSecondary("07701234567"), { statusCode: 400 });
  // Same real-world number as the primary, just typed in the OTHER
  // accepted format - still a duplicate once both are normalized.
  assert.throws(() => withSecondary("+9647701234567"), { statusCode: 400 });
  assert.throws(() => withSecondary("12345"), { statusCode: 400 });
});

test("Preferred delivery time defaults to unspecified, only accepts known values, and is optional on partial update", () => {
  const validBase = () => ({ governorate: "بغداد", city: "الكرخ", nearestLandmark: "معلم قريب", phone: "07701234567" });
  const items = [{ variant: id, quantity: 1, unitPrice: 1 }];

  assert.equal(input.order({ customer: validBase(), items }).preferredDeliveryTime, "unspecified");
  assert.equal(input.order({ customer: validBase(), items, preferredDeliveryTime: "morning" }).preferredDeliveryTime, "morning");
  assert.throws(() => input.order({ customer: validBase(), items, preferredDeliveryTime: "midnight" }), { statusCode: 400 });
  assert.deepEqual(input.order({ preferredDeliveryTime: "evening" }, true), { preferredDeliveryTime: "evening" });
});

test("Partial update validates only supplied fields and prevents empty updates", () => {
  assert.deepEqual(input.order({ notes: " note " }, true), { notes: "note" });
  assert.deepEqual(input.order({ discount: 1 }, true), { discount: 1 });
  assert.throws(() => input.order({}, true));
});

test("Normalize return identity and reject duplicate IDs in different cases", () => {
  const items = [{ orderItem: id, quantity: 1 }, { orderItem: id.toUpperCase(), quantity: 1 }];
  assert.throws(() => input.returns({ items, reason: "REFUSED" }));
  const a = input.returns({ reason: "REFUSED", items: [{ quantity: 1, orderItem: id.toUpperCase() }] });
  const b = input.returns({ items: [{ orderItem: id, quantity: 1 }], reason: "REFUSED", note: "" });
  assert.equal(helper.createHash(a), helper.createHash(b));
  for (const key of [undefined, "", " ", "bad key", "x".repeat(129)]) assert.throws(() => input.key(key));
  assert.throws(() => input.action({ reason: "   " }, true));
});

test("validateCustomer requires a valid primary mobile, governorate and city, leaves name optional, and rejects a duplicate secondary mobile", () => {
  assert.throws(() => helper.validateCustomer({ governorate: "بغداد", city: "y", nearestLandmark: "x", phone: "123" }), { statusCode: 400 });
  assert.throws(() => helper.validateCustomer({ governorate: "unknown", city: "y", nearestLandmark: "x", phone: "07701234567" }), { statusCode: 400 });
  assert.throws(() => helper.validateCustomer({ governorate: "بغداد", city: "y", nearestLandmark: "", phone: "07701234567" }), { statusCode: 400 });
  assert.throws(() => helper.validateCustomer({ governorate: "بغداد", city: "", nearestLandmark: "x", phone: "07701234567" }), { statusCode: 400 });
  assert.throws(() => helper.validateCustomer({ governorate: "بغداد", city: "y", nearestLandmark: "x", phone: "07701234567", secondaryPhone: "07701234567" }), { statusCode: 400 });
  assert.doesNotThrow(() => helper.validateCustomer({ governorate: "بغداد", city: "y", nearestLandmark: "x", phone: "07701234567", secondaryPhone: "07709876543" }));
  assert.doesNotThrow(() => helper.validateCustomer({ governorate: "بغداد", city: "y", nearestLandmark: "x", phone: "07701234567" }));
  // By the time validateCustomer runs in real usage, orderInput.helper.js
  // has already normalized phone to +964 international - must accept it.
  assert.doesNotThrow(() => helper.validateCustomer({ governorate: "بغداد", city: "y", nearestLandmark: "x", phone: "+9647701234567" }));
});

test("Full sales-team collaboration: a saler's order scope is unrestricted like admin's, but they still can't prepare/ship/dispatch", async () => {
  // Shared Order Management - createdBy is still recorded (and still the
  // single-session-creation filter getExistingOrder relies on for replay
  // detection), it just no longer restricts which orders a saler can
  // see/access. Only this role's scope changed; manager's is unaffected.
  assert.deepEqual(helper.scope({ role: "saler", _id: id }), {});
  assert.deepEqual(helper.scope({ role: "manager" }), {});
  assert.equal(helper.isFollowUp({ role: "manager" }), true);
  assert.equal(helper.isFollowUp({ role: "saler" }), true);
  // prepare/ship remain admin-only by role, independent of ownership -
  // never something this collaboration feature extends to saler.
  for (const method of ["startPreparing", "markPrepared", "dispatchOrder"]) await assert.rejects(helper[method]({ user: { role: "saler" }, id }), { statusCode: 403 });
});

test("Backward status transitions enforce stricter permissions than their forward counterparts", async () => {
  for (const method of ["revertToNew", "revertToPrepared"]) {
    for (const role of ["saler", "follow-up"]) {
      await assert.rejects(helper[method]({ user: { role }, id }), { statusCode: 403 });
    }
  }

  // revertToShipped is superadmin-only - even manager (sufficient for every
  // other backward/forward transition) is rejected outright.
  for (const role of ["saler", "follow-up", "manager"]) {
    await assert.rejects(helper.revertToShipped({ user: { role }, id }), { statusCode: 403 });
  }
});

test("Pricing policy flags below-cost and out-of-tolerance item prices, allows compliant and unset-catalog prices", () => {
  assert.deepEqual(helper.evaluateItemPricing({ unitPrice: 100, catalogPrice: 100, catalogCost: 70 }), []);
  assert.deepEqual(helper.evaluateItemPricing({ unitPrice: 115, catalogPrice: 100, catalogCost: 70 }), []);
  assert.deepEqual(helper.evaluateItemPricing({ unitPrice: 85, catalogPrice: 100, catalogCost: 70 }), []);
  assert.deepEqual(helper.evaluateItemPricing({ unitPrice: 60, catalogPrice: 100, catalogCost: 70 }), ["below_cost", "price_deviation"]);
  assert.deepEqual(helper.evaluateItemPricing({ unitPrice: 200, catalogPrice: 100, catalogCost: 70 }), ["price_deviation"]);
  assert.deepEqual(helper.evaluateItemPricing({ unitPrice: 80, catalogPrice: 0, catalogCost: 0 }), []);
});

test("Discount policy caps discount at 20% of the pre-discount order amount, ignores a zero base amount", () => {
  assert.deepEqual(helper.evaluateDiscountPolicy({ discount: 20, baseAmount: 100 }), []);
  assert.deepEqual(helper.evaluateDiscountPolicy({ discount: 21, baseAmount: 100 }), ["discount_exceeds_cap"]);
  assert.deepEqual(helper.evaluateDiscountPolicy({ discount: 0, baseAmount: 0 }), []);
});

test("Pricing policy enforcement blocks non-admin roles and records an exception for admin roles instead", () => {
  assert.throws(() => helper.enforcePricingPolicy({ user: { role: "saler" }, reasons: ["below_cost"] }), { statusCode: 403 });
  assert.deepEqual(helper.enforcePricingPolicy({ user: { role: "saler" }, reasons: [] }), { exception: false, reasons: [] });
  assert.deepEqual(helper.enforcePricingPolicy({ user: { role: "manager" }, reasons: ["below_cost"] }), { exception: true, reasons: ["below_cost"] });
  assert.deepEqual(helper.enforcePricingPolicy({ user: { role: "superadmin" }, reasons: [] }), { exception: false, reasons: [] });
});

test("Order scope restricts follow-up to post-preparation statuses and denies unknown roles entirely", () => {
  assert.deepEqual(helper.scope({ role: "follow-up" }), { status: { $in: ["Prepared", "Out For Delivery", "Delivered", "Returned", "Partially Returned"] } });
  assert.deepEqual(helper.scope({ role: "unknown" }), { _id: { $in: [] } });
  assert.deepEqual(helper.scope(undefined), { _id: { $in: [] } });
});

test("Serialize strips idempotency internals for every role, and cost/price-exception fields for non-admins only", () => {
  const raw = () => ({
    idempotencyKey: "key-1", idempotencyHash: "hash-1", priceException: true, priceExceptionReasons: ["below_cost"],
    items: [{ unitCost: 50, totalCost: 150, priceException: true, priceExceptionReasons: ["below_cost"], unitPrice: 100 }],
  });

  const forSaler = helper.serialize(raw(), { role: "saler" });
  assert.equal(forSaler.idempotencyKey, undefined);
  assert.equal(forSaler.idempotencyHash, undefined);
  assert.equal(forSaler.priceException, undefined);
  assert.equal(forSaler.priceExceptionReasons, undefined);
  assert.equal(forSaler.items[0].unitCost, undefined);
  assert.equal(forSaler.items[0].totalCost, undefined);
  assert.equal(forSaler.items[0].priceException, undefined);
  assert.equal(forSaler.items[0].unitPrice, 100); // non-cost fields survive

  const forManager = helper.serialize(raw(), { role: "manager" });
  assert.equal(forManager.idempotencyKey, undefined); // always stripped, even for admins
  assert.equal(forManager.priceException, true);
  assert.equal(forManager.items[0].unitCost, 50);
  assert.equal(forManager.items[0].priceExceptionReasons[0], "below_cost");

  assert.equal(helper.serialize(null), null);
});

// ==================== resolveDateRange ====================

test("resolveDateRange returns null bounds when neither date is given (All Time)", () => {
  assert.deepEqual(resolveDateRange({}), { start: null, end: null });
});

test("resolveDateRange rejects a malformed instant", () => {
  assert.throws(() => resolveDateRange({ dateFrom: "not-a-date" }), { statusCode: 400 });
});

test("resolveDateRange rejects dateTo at or before dateFrom", () => {
  const dateFrom = "2026-03-05T00:00:00.000Z";
  assert.throws(() => resolveDateRange({ dateFrom, dateTo: dateFrom }), { statusCode: 400 });
  assert.throws(() => resolveDateRange({ dateFrom, dateTo: "2026-03-04T00:00:00.000Z" }), { statusCode: 400 });
});

test("resolveDateRange accepts an exclusive end-of-range instant and an open-ended single bound", () => {
  const { start, end } = resolveDateRange({ dateFrom: "2026-03-05T00:00:00.000Z", dateTo: "2026-03-06T00:00:00.000Z" });
  assert.equal(start.toISOString(), "2026-03-05T00:00:00.000Z");
  assert.equal(end.toISOString(), "2026-03-06T00:00:00.000Z");
  assert.deepEqual(resolveDateRange({ dateTo: "2026-03-06T00:00:00.000Z" }).start, null);
  assert.deepEqual(resolveDateRange({ dateFrom: "2026-03-05T00:00:00.000Z" }).end, null);
});

// ==================== buildOrderMatch / buildOrderSort ====================

test("buildOrderMatch combines role scope with status/createdBy/governorate/search/date filters", () => {
  const match = helper.buildOrderMatch({ role: "saler", _id: id }, {
    status: "Delivered",
    createdBy: "employee-999",
    governorate: "بغداد",
    search: "077",
    dateFrom: "2026-01-01T00:00:00.000Z",
  });
  // Full sales-team collaboration - a saler's own scope no longer forces
  // createdBy to themselves; the explicit createdBy filter (the Orders
  // page's "طلباتي"/individual-employee picker) is the only thing that
  // narrows by employee for this role now.
  assert.deepEqual(match.$and[0], {});
  assert.equal(match.$and[1].createdBy, "employee-999");
  assert.equal(match.$and[1].status, "Delivered");
  assert.equal(match.$and[1]["customer.governorate"], "بغداد");
  assert.ok(match.$and[1].createdAt.$gte instanceof Date);
  assert.ok(Array.isArray(match.$and[1].$or));
});

test("buildOrderMatch turns a comma-separated status into a deduplicated $in list", () => {
  const match = helper.buildOrderMatch({ role: "manager" }, { status: "Returned,Partially Returned,Returned" });
  assert.deepEqual(match.$and[1].status, { $in: ["Returned", "Partially Returned"] });
});

test("buildOrderMatch omits the status filter entirely when status is not provided", () => {
  const match = helper.buildOrderMatch({ role: "manager" }, {});
  assert.equal("status" in match.$and[1], false);
});

test("buildOrderSort defaults to newest-first and supports totalAmount with a stable _id tiebreaker", () => {
  assert.deepEqual(helper.buildOrderSort({}), { createdAt: -1, _id: -1 });
  assert.deepEqual(helper.buildOrderSort({ sortBy: "totalAmount", sortOrder: "asc" }), { totalAmount: 1, _id: 1 });
  assert.deepEqual(helper.buildOrderSort({ sortBy: "totalAmount" }), { totalAmount: -1, _id: -1 });
});

// ==================== canViewFinancials ====================

test("canViewFinancials allows superadmin/manager/saler and denies follow-up", () => {
  for (const role of ["superadmin", "manager", "saler"]) assert.equal(helper.canViewFinancials({ role }), true);
  assert.equal(helper.canViewFinancials({ role: "follow-up" }), false);
  assert.equal(helper.canViewFinancials(undefined), false);
});

// ==================== describeOrderEdit ====================

test("describeOrderEdit summarizes changed customer/notes/financial fields and item additions/removals/changes", () => {
  const before = {
    customer: { name: "Old Name", phone: "07701234567", secondaryPhone: "", instagramUsername: "", governorate: "بغداد", city: "الكرخ", nearestLandmark: "x" },
    notes: "old note",
    preferredDeliveryTime: "unspecified",
    deliveryFee: 0,
    discount: 0,
    items: [
      { variant: "v1", quantity: 1, unitPrice: 100, productSnapshot: { name: "Shoe A" } },
      { variant: "v2", quantity: 2, unitPrice: 50, productSnapshot: { name: "Shoe B" } },
    ],
  };
  const after = {
    ...before,
    customer: { ...before.customer, name: "New Name" },
    notes: "new note",
    discount: 10,
    items: [
      { variant: "v1", quantity: 3, unitPrice: 120, productSnapshot: { name: "Shoe A" } },
      { variant: "v3", quantity: 1, unitPrice: 70, productSnapshot: { name: "Shoe C" } },
    ],
  };
  const summary = helper.describeOrderEdit(before, after);
  assert.ok(summary.includes("اسم العميل: «Old Name» ← «New Name»"));
  assert.ok(summary.includes("الملاحظات: «old note» ← «new note»"));
  assert.ok(summary.includes("الخصم: «—» ← «10»")); // 0 is falsy, renders as the "—" placeholder
  assert.ok(summary.includes("كمية Shoe A: 1 ← 3"));
  assert.ok(summary.includes("سعر Shoe A: 100 ← 120"));
  assert.ok(summary.includes("إضافة Shoe C"));
  assert.ok(summary.includes("إزالة Shoe B"));
});

test("describeOrderEdit returns an empty string when nothing actually changed", () => {
  const order = {
    customer: { name: "A", phone: "07701234567", secondaryPhone: "", instagramUsername: "", governorate: "بغداد", city: "الكرخ", nearestLandmark: "x" },
    notes: "",
    preferredDeliveryTime: "unspecified",
    deliveryFee: 0,
    discount: 0,
    items: [{ variant: "v1", quantity: 1, unitPrice: 100, productSnapshot: { name: "Shoe A" } }],
  };
  assert.equal(helper.describeOrderEdit(order, structuredClone(order)), "");
});

// ==================== input.schedule ====================

test("input.schedule requires a reason and a valid scheduled date, defaults the time, and rejects a malformed time", () => {
  assert.throws(() => input.schedule({ scheduledDate: "2026-03-10" }), { statusCode: 400 }); // missing reason
  assert.throws(() => input.schedule({ reason: "بناءً على طلب الزبون" }), { statusCode: 400 }); // missing date
  assert.throws(() => input.schedule({ reason: "سبب آخر", scheduledDate: "not-a-date" }), { statusCode: 400 });
  assert.throws(() => input.schedule({ reason: "سبب آخر", scheduledDate: "2026-03-10", scheduledTime: "25:00" }), { statusCode: 400 });

  const withoutTime = input.schedule({ reason: "بناءً على طلب الزبون", scheduledDate: "2026-03-10" });
  assert.equal(withoutTime.reason, "بناءً على طلب الزبون");
  assert.equal(withoutTime.scheduledFor.toISOString(), "2026-03-09T21:00:00.000Z"); // 00:00 Baghdad (+03:00)

  const withTime = input.schedule({ reason: "سبب آخر", scheduledDate: "2026-03-10", scheduledTime: "14:30", note: " ملاحظة " });
  assert.equal(withTime.scheduledFor.toISOString(), "2026-03-10T11:30:00.000Z");
  assert.equal(withTime.note, "ملاحظة");
});

// ==================== input.returns reason list ====================

test("input.returns accepts the new suggested reasons and the legacy ones, and requires a written reason when OTHER is chosen", () => {
  const items = [{ orderItem: id, quantity: 1 }];
  for (const reason of ["SIZE_ISSUE", "COLOR_ISSUE", "NOT_AS_DESCRIBED", "DAMAGED", "PREPARATION_ERROR", "REFUSED", "CHANGED_MIND", "NO_ANSWER", "WRONG_ADDRESS"]) {
    assert.equal(input.returns({ items, reason }).reason, reason);
  }
  assert.throws(() => input.returns({ items, reason: "UNKNOWN_CODE" }), { statusCode: 400 });
  assert.throws(() => input.returns({ items, reason: "OTHER" }), { statusCode: 400 }); // no custom text in note
  assert.equal(input.returns({ items, reason: "OTHER", note: "باقي الأحذية غير مرغوب بها" }).note, "باقي الأحذية غير مرغوب بها");
});

test("Order model rejects quantities and amounts that cannot be represented safely", async () => {
  const order = new Order({ orderNumber: "TEST", customer: body().customer, createdBy: id, subtotal: 100, totalAmount: 100,
    items: [{ variant: id, product: id, quantity: 1, unitPrice: 100, totalPrice: 100, dispatchedQuantity: 1, returnedQuantity: 1, deliveredQuantity: 1, productSnapshot: { name: "Shoe", color: "Black", size: 38 } }] });
  await assert.rejects(order.validate(), /كميتا التسليم والإرجاع/);
  order.items[0].deliveredQuantity = 0;
  order.totalAmount = Number.MAX_SAFE_INTEGER + 1;
  await assert.rejects(order.validate(), /غير سالب|المبلغ الإجمالي للطلب غير صالح/);
});
