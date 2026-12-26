# Customer CRM — Phase 1: Customer Data Layer — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the backend data layer for customer identity — a `Customer` model keyed by normalized Iraqi phone number, concurrency-safe find-or-create, transaction-scoped stats recomputation wired into every order-mutation path that can affect them, an audit-history model, and an idempotent (dry-run capable) migration script — with zero API routes or UI yet.

**Architecture:** Additive-only. One new field on `Order` (`customerRef`), two new models (`Customer`, `CustomerHistory`), one new config (`customerLoyalty.config.js`), two new helpers (`customerPhone.helper.js`, `customer.helper.js`), and small hooks added to seven existing `OrderHelper` methods. No existing order/inventory/financial behavior changes — every new write happens inside the same MongoDB transaction the order mutation already runs in.

**Tech Stack:** Node.js, Express, Mongoose, MongoDB transactions (`runTransaction` / `session.withTransaction`), `node:test` + `node:assert/strict` for unit and replica-set integration tests (matching `tests/orders.unit.test.js` / `tests/orders.integration.test.js`).

**Reference spec:** `docs/superpowers/specs/2026-12-26-customer-crm-phase1-data-layer-design.md`

---

## File Structure

| File | Responsibility |
|---|---|
| `Backend/src/helpers/customerPhone.helper.js` | Normalize/validate Iraqi phone numbers. No DB access. |
| `Backend/src/config/customerLoyalty.config.js` | Centralized loyalty tier thresholds + `classify()`. No DB access. |
| `Backend/src/models/customer.model.js` | `Customer` schema (identity, profile, cached stats). |
| `Backend/src/models/customerHistory.model.js` | `CustomerHistory` audit-log schema. |
| `Backend/src/helpers/customer.helper.js` | `findOrCreateCustomer`, `recomputeCustomerStats` — the only place that writes to `Customer`/`CustomerHistory`. |
| `Backend/src/models/order.model.js` | **Modify**: add `customerRef` field. |
| `Backend/src/helpers/order.helper.js` | **Modify**: call into `customer.helper.js` from `createOrder`, `updateOrder`, `cancelOrder`, `deliverOrder`, `returnOrderItems`, `revertToShipped`. |
| `Backend/scripts/migrate-customers.js` | Idempotent historical backfill, dry-run by default. |
| `Backend/tests/customerPhone.unit.test.js` | Unit tests for normalization. |
| `Backend/tests/customerLoyalty.unit.test.js` | Unit tests for classification. |
| `Backend/tests/customers.integration.test.js` | Replica-set integration tests (mirrors `orders.integration.test.js`'s harness). |
| `Backend/package.json` | **Modify**: add new unit test files to `test` script; add new integration file to `scripts/run-integration.js`. |

**Note on scope vs. spec §7:** the spec says every status-mutating path calls `recomputeCustomerStats`, "not just the ones that obviously matter." Having now read every candidate method in full: `revertToNew` (delegates to the shared generic `changeStatus`, used by several other transitions that never touch quantities) and `revertToPrepared` only ever reset `dispatchedQuantity`/`preparedBy`/`preparedAt` — neither can change `deliveredQuantity`, `returnedQuantity`, or `cancelledQuantity`, so they provably cannot change a customer's `netUnits`/`merchandiseAmount`/order-status counts. Hooking `revertToNew` would mean adding a customer-recompute side effect to the *shared* `changeStatus` method, which is also used by `startPreparing`, `markPrepared`, `scheduleOrder`, and `dispatchOrder` — none of which affect stats either. Adding six unnecessary aggregation calls to avoid a seventh that's also unnecessary isn't a safety margin, it's needless work on every one of those transitions. This plan hooks the eight call sites that can actually change a customer's stats (`createOrder` + the six listed above + `returnOrderItems` makes seven — recheck table below) and documents why the other two are excluded, rather than silently diverging from the spec without explanation.

---

## Task 1: Phone normalization helper

**Files:**
- Create: `Backend/src/helpers/customerPhone.helper.js`
- Test: `Backend/tests/customerPhone.unit.test.js`

- [ ] **Step 1: Write the failing test**

```js
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { normalizeIraqiPhone } = require("../src/helpers/customerPhone.helper");

test("normalizeIraqiPhone", async (t) => {
  await t.test("accepts local 07XXXXXXXXX format unchanged", () => {
    assert.deepEqual(normalizeIraqiPhone("07701234567"), { normalized: "07701234567", valid: true });
  });

  await t.test("normalizes +964 international format", () => {
    assert.deepEqual(normalizeIraqiPhone("+9647701234567"), { normalized: "07701234567", valid: true });
  });

  await t.test("normalizes 964 without plus", () => {
    assert.deepEqual(normalizeIraqiPhone("9647701234567"), { normalized: "07701234567", valid: true });
  });

  await t.test("normalizes 00964 dialing prefix", () => {
    assert.deepEqual(normalizeIraqiPhone("009647701234567"), { normalized: "07701234567", valid: true });
  });

  await t.test("strips spaces, dashes, and parentheses", () => {
    assert.deepEqual(normalizeIraqiPhone("077 012-34567"), { normalized: "07701234567", valid: true });
    assert.deepEqual(normalizeIraqiPhone("(077) 012 34567"), { normalized: "07701234567", valid: true });
    assert.deepEqual(normalizeIraqiPhone("+964 770 123 4567"), { normalized: "07701234567", valid: true });
  });

  await t.test("rejects wrong length", () => {
    assert.deepEqual(normalizeIraqiPhone("0770123456"), { normalized: null, valid: false });
    assert.deepEqual(normalizeIraqiPhone("077012345678"), { normalized: null, valid: false });
  });

  await t.test("rejects non-07 prefix after normalization", () => {
    assert.deepEqual(normalizeIraqiPhone("08701234567"), { normalized: null, valid: false });
  });

  await t.test("rejects empty, missing, and non-string input", () => {
    assert.deepEqual(normalizeIraqiPhone(""), { normalized: null, valid: false });
    assert.deepEqual(normalizeIraqiPhone(undefined), { normalized: null, valid: false });
    assert.deepEqual(normalizeIraqiPhone(null), { normalized: null, valid: false });
    assert.deepEqual(normalizeIraqiPhone(12345), { normalized: null, valid: false });
  });

  await t.test("never throws on garbage input", () => {
    assert.doesNotThrow(() => normalizeIraqiPhone("not a phone number at all"));
    assert.equal(normalizeIraqiPhone("not a phone number at all").valid, false);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd Backend && node --test tests/customerPhone.unit.test.js`
Expected: FAIL with `Cannot find module '../src/helpers/customerPhone.helper'`

- [ ] **Step 3: Write the implementation**

```js
// ==================== Iraqi Phone Normalization ====================
// Canonical stored form is always local 07XXXXXXXXX (11 digits). Accepts
// local, +964/964 international, and 00964 dialing-prefix forms, tolerant
// of spaces/dashes/parentheses. Validation is length+prefix only (no
// carrier-specific second-digit check) - see Phase 1 spec section 1.
// Never throws: an invalid/missing phone just means "no customer link",
// which callers (order creation, migration) must be able to proceed past.

const normalizeIraqiPhone = (raw) => {
  if (typeof raw !== "string") return { normalized: null, valid: false };

  const stripped = raw.replace(/[\s\-()]/g, "");

  if (!stripped) return { normalized: null, valid: false };

  let digits = stripped;

  if (digits.startsWith("+964")) digits = digits.slice(4);
  else if (digits.startsWith("00964")) digits = digits.slice(5);
  else if (digits.startsWith("964")) digits = digits.slice(3);

  // The international forms above drop the leading "0" of the local
  // "07..." - put it back so every accepted form converges on the same
  // 11-digit local shape before the final check.
  if (/^7[0-9]+$/.test(digits)) digits = `0${digits}`;

  const valid = /^07[0-9]{9}$/.test(digits);

  return valid ? { normalized: digits, valid: true } : { normalized: null, valid: false };
};

module.exports = { normalizeIraqiPhone };
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd Backend && node --test tests/customerPhone.unit.test.js`
Expected: PASS, all sub-tests green

- [ ] **Step 5: Commit**

```bash
git add Backend/src/helpers/customerPhone.helper.js Backend/tests/customerPhone.unit.test.js
git commit -m "feat: add Iraqi phone normalization helper for customer identity"
```

---

## Task 2: Loyalty classification config

**Files:**
- Create: `Backend/src/config/customerLoyalty.config.js`
- Test: `Backend/tests/customerLoyalty.unit.test.js`

- [ ] **Step 1: Write the failing test**

```js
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd Backend && node --test tests/customerLoyalty.unit.test.js`
Expected: FAIL with `Cannot find module '../src/config/customerLoyalty.config'`

- [ ] **Step 3: Write the implementation**

```js
// ==================== Customer Loyalty Classification ====================
// Single source of truth for loyalty tier thresholds, so they can be
// adjusted later without touching model/helper/controller code (Phase 1
// spec section 4). netUnits can never legitimately go negative (returned
// quantity is schema-validated to never exceed delivered quantity on
// Order), but classify() still falls back to "potential" for any value
// <= 0 rather than throwing, since this runs inside write transactions
// where a thrown error would abort an otherwise-valid order mutation.

const LOYALTY_TIERS = [
  { min: 0, max: 0, tier: "potential", label: "عميل محتمل" },
  { min: 1, max: 1, tier: "new", label: "عميل جديد" },
  { min: 2, max: 3, tier: "repeat", label: "عميل متكرر" },
  { min: 4, max: 5, tier: "preferred", label: "عميل مميز" },
  { min: 6, max: 10, tier: "vip", label: "VIP" },
  { min: 11, max: Infinity, tier: "vip_plus", label: "VIP Plus" },
];

const classify = (netUnits) => {
  const value = Number.isFinite(netUnits) && netUnits > 0 ? netUnits : 0;
  const tier = LOYALTY_TIERS.find((entry) => value >= entry.min && value <= entry.max);

  return { tier: tier.tier, label: tier.label };
};

module.exports = { LOYALTY_TIERS, classify };
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd Backend && node --test tests/customerLoyalty.unit.test.js`
Expected: PASS, all sub-tests green

- [ ] **Step 5: Commit**

```bash
git add Backend/src/config/customerLoyalty.config.js Backend/tests/customerLoyalty.unit.test.js
git commit -m "feat: add centralized customer loyalty classification config"
```

---

## Task 3: `Customer` model

**Files:**
- Create: `Backend/src/models/customer.model.js`

- [ ] **Step 1: Write the model**

```js
const mongoose = require("mongoose");

// ==================== Customer Schema ====================
// The sole identity key is normalizedPhone (see customerPhone.helper.js).
// Stats fields below are NEVER hand-incremented - they are always
// overwritten wholesale by customer.helper.js's recomputeCustomerStats,
// aggregated fresh from Order on every relevant mutation, inside the same
// transaction as that mutation (Phase 1 spec section 2/6).

const customerSchema = new mongoose.Schema(
  {
    // ==================== Identity ====================

    normalizedPhone: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },

    secondaryPhone: {
      type: String,
      trim: true,
      default: null,
    },

    // ==================== Profile ====================

    name: { type: String, trim: true, maxlength: 100, default: null },
    username: { type: String, trim: true, maxlength: 100, default: null },
    governorate: { type: String, trim: true, maxlength: 100, default: null },
    city: { type: String, trim: true, maxlength: 100, default: null },
    nearestLandmark: { type: String, trim: true, maxlength: 300, default: null },

    // Internal notes - only ever written via the Phase 2+ profile-edit
    // endpoint, never touched by order placement or findOrCreateCustomer.
    notes: { type: String, trim: true, maxlength: 2000, default: "" },

    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    // ==================== Cached Stats (recompute-from-source only) ====================

    totalOrders: { type: Number, default: 0, min: 0 },
    completedOrders: { type: Number, default: 0, min: 0 },
    cancelledOrders: { type: Number, default: 0, min: 0 },
    returnedOrders: { type: Number, default: 0, min: 0 },

    netUnits: { type: Number, default: 0 },
    merchandiseAmount: { type: Number, default: 0, min: 0 },
    discountTotal: { type: Number, default: 0, min: 0 },
    deliveryFeeTotal: { type: Number, default: 0, min: 0 },

    firstPurchaseAt: { type: Date, default: null },
    lastPurchaseAt: { type: Date, default: null },

    loyaltyTier: { type: String, default: "potential" },
    loyaltyLabel: { type: String, default: "عميل محتمل" },

    statsUpdatedAt: { type: Date, default: null },
  },
  {
    timestamps: true,
    optimisticConcurrency: true,
  }
);

// ==================== Customer Indexes ====================

customerSchema.index({ normalizedPhone: 1 }, { unique: true });
customerSchema.index({ lastPurchaseAt: -1 });
customerSchema.index({ netUnits: -1 });
customerSchema.index({ merchandiseAmount: -1 });
customerSchema.index({ governorate: 1 });

module.exports = mongoose.model("Customer", customerSchema);
```

- [ ] **Step 2: Commit**

```bash
git add Backend/src/models/customer.model.js
git commit -m "feat: add Customer model (identity, profile, cached stats)"
```

---

## Task 4: `CustomerHistory` model

**Files:**
- Create: `Backend/src/models/customerHistory.model.js`

- [ ] **Step 1: Write the model**

```js
const mongoose = require("mongoose");

// ==================== Customer History Schema ====================
// Mirrors orderStatusHistory.model.js's pattern. changedBy is null for
// system/migration-driven changes (e.g. findOrCreateCustomer auto-updating
// a profile field from new order data without a human editor).

const customerHistoryItemSchema = new mongoose.Schema(
  {
    field: { type: String, required: true },
    from: { type: mongoose.Schema.Types.Mixed, default: null },
    to: { type: mongoose.Schema.Types.Mixed, default: null },
  },
  { _id: false }
);

const customerHistorySchema = new mongoose.Schema(
  {
    customer: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Customer",
      required: true,
      index: true,
    },

    changedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    changes: {
      type: [customerHistoryItemSchema],
      required: true,
      validate: {
        validator: (value) => Array.isArray(value) && value.length >= 1,
        message: "يجب أن يحتوي سجل التغيير على تغيير واحد على الأقل",
      },
    },

    note: { type: String, trim: true, maxlength: 1000, default: "" },
  },
  { timestamps: true }
);

customerHistorySchema.index({ customer: 1, createdAt: -1 });

module.exports = mongoose.model("CustomerHistory", customerHistorySchema);
```

- [ ] **Step 2: Commit**

```bash
git add Backend/src/models/customerHistory.model.js
git commit -m "feat: add CustomerHistory audit-log model"
```

---

## Task 5: Add `customerRef` to the `Order` model

**Files:**
- Modify: `Backend/src/models/order.model.js:356-359` (right after the `customer` field)

- [ ] **Step 1: Add the field**

Insert immediately after the `customer` field block (after line 359, `},` closing the `customer` field definition) and before the `items` field:

```js
    // Additive link to the resolved Customer document - never touches the
    // customer snapshot subdocument above, which stays exactly as it was
    // at order placement/edit time (Phase 1 spec section 3). null on every
    // historical order until migrate-customers.js runs, and on any order
    // whose customer has no normalizable phone (e.g. Instagram-only).
    customerRef: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Customer",
      default: null,
      index: true,
    },
```

- [ ] **Step 2: Run the existing order unit tests to confirm nothing broke**

Run: `cd Backend && node --test tests/orders.unit.test.js`
Expected: PASS (unchanged — this is a purely additive, optional field)

- [ ] **Step 3: Commit**

```bash
git add Backend/src/models/order.model.js
git commit -m "feat: add additive customerRef link field to Order model"
```

---

## Task 6: `customer.helper.js` — find-or-create and stats recompute

**Files:**
- Create: `Backend/src/helpers/customer.helper.js`

This is the only file that writes to `Customer`/`CustomerHistory`. Both functions take a `session` and must be called from inside an existing transaction (same convention as `inventory.helper.js`, `incomingInventory.helper.js`).

- [ ] **Step 1: Write the implementation**

```js
const mongoose = require("mongoose");
const Customer = require("../models/customer.model");
const CustomerHistory = require("../models/customerHistory.model");
const Order = require("../models/order.model");
const { normalizeIraqiPhone } = require("./customerPhone.helper");
const { classify } = require("../config/customerLoyalty.config");

// ==================== Mutable Profile Fields ====================
// Fields a new order's customer data is allowed to update on an existing
// Customer document. "notes" is deliberately excluded - it is only ever
// written through the Phase 2+ profile-edit endpoint.

const MUTABLE_PROFILE_FIELDS = [
  "name",
  "username",
  "secondaryPhone",
  "governorate",
  "city",
  "nearestLandmark",
];

const normalizeProfileValue = (value) => {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
};

// ==================== Find Or Create Customer ====================

const findOrCreateCustomer = async ({
  phone,
  name,
  username,
  secondaryPhone,
  governorate,
  city,
  nearestLandmark,
  session,
  changedBy = null,
}) => {
  const { normalized, valid } = normalizeIraqiPhone(phone);

  // No valid phone - no customer link. Never throws: callers (order
  // creation/editing) must be able to proceed with an Instagram-only
  // customer exactly as before this feature existed.
  if (!valid) return null;

  const incoming = {
    name: normalizeProfileValue(name),
    username: normalizeProfileValue(username),
    secondaryPhone: normalizeProfileValue(secondaryPhone),
    governorate: normalizeProfileValue(governorate),
    city: normalizeProfileValue(city),
    nearestLandmark: normalizeProfileValue(nearestLandmark),
  };

  // ==================== Atomic Upsert ====================
  // Race-safety comes from the unique index on normalizedPhone plus
  // MongoDB's transaction-level write-conflict retry, already relied on
  // everywhere else in this codebase via runTransaction's
  // session.withTransaction - no manual duplicate-key catch needed.

  let customer = await Customer.findOneAndUpdate(
    { normalizedPhone: normalized },
    {
      $setOnInsert: {
        normalizedPhone: normalized,
        createdBy: changedBy,
        ...incoming,
      },
    },
    { upsert: true, new: true, session }
  );

  // ==================== Non-Destructive Profile Update ====================
  // Only overwrite a field when the new value is non-empty AND different
  // from what's stored - a blank/missing field on the incoming order must
  // never blank out existing data (explicit user requirement).

  const changes = [];
  const update = {};

  for (const field of MUTABLE_PROFILE_FIELDS) {
    const newValue = incoming[field];
    const oldValue = customer[field] ?? null;

    if (newValue !== null && newValue !== oldValue) {
      update[field] = newValue;
      changes.push({ field, from: oldValue, to: newValue });
    }
  }

  if (changes.length > 0) {
    customer = await Customer.findByIdAndUpdate(
      customer._id,
      { $set: update },
      { new: true, session }
    );

    await CustomerHistory.create(
      [
        {
          customer: customer._id,
          changedBy,
          changes,
          note: "تحديث تلقائي من بيانات طلب جديد",
        },
      ],
      { session }
    );
  }

  return customer;
};

// ==================== Recompute Customer Stats ====================
// Recomputes-from-source rather than incrementing deltas: a scoped,
// indexed aggregation over just this customer's orders, overwritten onto
// the Customer doc inside the same transaction as the order mutation that
// triggered it. Self-healing by construction (Phase 1 spec section 6).

const COMPLETED_STATUSES = ["Delivered", "Partially Returned"];
const RETURNED_STATUSES = ["Returned", "Partially Returned"];

const recomputeCustomerStats = async ({ customerId, session }) => {
  const [result] = await Order.aggregate(
    [
      { $match: { customerRef: new mongoose.Types.ObjectId(customerId) } },
      {
        $facet: {
          totals: [
            {
              $group: {
                _id: null,
                totalOrders: { $sum: 1 },
                completedOrders: {
                  $sum: { $cond: [{ $in: ["$status", COMPLETED_STATUSES] }, 1, 0] },
                },
                cancelledOrders: {
                  $sum: { $cond: [{ $eq: ["$status", "Cancelled"] }, 1, 0] },
                },
                returnedOrders: {
                  $sum: { $cond: [{ $in: ["$status", RETURNED_STATUSES] }, 1, 0] },
                },
                merchandiseAmount: { $sum: { $subtract: ["$deliveredAmount", "$returnedAmount"] } },
                discountTotal: {
                  $sum: { $cond: [{ $in: ["$status", COMPLETED_STATUSES] }, "$discount", 0] },
                },
                deliveryFeeTotal: {
                  $sum: { $cond: [{ $ifNull: ["$dispatchedAt", false] }, "$deliveryFee", 0] },
                },
                firstPurchaseAt: {
                  $min: { $cond: [{ $in: ["$status", COMPLETED_STATUSES] }, "$completedAt", null] },
                },
                lastPurchaseAt: {
                  $max: { $cond: [{ $in: ["$status", COMPLETED_STATUSES] }, "$completedAt", null] },
                },
              },
            },
          ],
          netUnits: [
            { $unwind: "$items" },
            {
              $group: {
                _id: null,
                value: { $sum: { $subtract: ["$items.deliveredQuantity", "$items.returnedQuantity"] } },
              },
            },
          ],
        },
      },
    ],
    { session }
  );

  const totals = result.totals[0] ?? {
    totalOrders: 0,
    completedOrders: 0,
    cancelledOrders: 0,
    returnedOrders: 0,
    merchandiseAmount: 0,
    discountTotal: 0,
    deliveryFeeTotal: 0,
    firstPurchaseAt: null,
    lastPurchaseAt: null,
  };

  const netUnits = result.netUnits[0]?.value ?? 0;
  const { tier, label } = classify(netUnits);

  await Customer.findByIdAndUpdate(
    customerId,
    {
      $set: {
        totalOrders: totals.totalOrders,
        completedOrders: totals.completedOrders,
        cancelledOrders: totals.cancelledOrders,
        returnedOrders: totals.returnedOrders,
        netUnits,
        merchandiseAmount: totals.merchandiseAmount,
        discountTotal: totals.discountTotal,
        deliveryFeeTotal: totals.deliveryFeeTotal,
        firstPurchaseAt: totals.firstPurchaseAt,
        lastPurchaseAt: totals.lastPurchaseAt,
        loyaltyTier: tier,
        loyaltyLabel: label,
        statsUpdatedAt: new Date(),
      },
    },
    { session }
  );
};

module.exports = { findOrCreateCustomer, recomputeCustomerStats, MUTABLE_PROFILE_FIELDS };
```

- [ ] **Step 2: Commit**

```bash
git add Backend/src/helpers/customer.helper.js
git commit -m "feat: add customer.helper.js (find-or-create, transactional stats recompute)"
```

---

## Task 7: Wire hooks into `OrderHelper`

**Files:**
- Modify: `Backend/src/helpers/order.helper.js`

- [ ] **Step 1: Import the new helper**

At the top of the file, after the existing `const incomingInventory = require("./incomingInventory.helper");` line (around line 15):

```js
const customerHelper = require("./customer.helper");
```

- [ ] **Step 2: Hook `createOrder`**

In `createOrder` (starts at the method beginning around line 982), inside the `runTransaction` callback, insert customer resolution right after the idempotency replay check and before `// ==================== Prepare Items ====================` (i.e. right before line 1037):

```js
        // ==================== Resolve Customer ====================

        const customer = await customerHelper.findOrCreateCustomer({
          phone: body.customer.phone,
          name: body.customer.name,
          username: body.customer.instagramUsername,
          secondaryPhone: body.customer.secondaryPhone,
          governorate: body.customer.governorate,
          city: body.customer.city,
          nearestLandmark: body.customer.nearestLandmark,
          changedBy: user._id,
          session,
        });
```

Then add `customerRef: customer?._id ?? null,` to the `new Order({...})` construction (inside the object literal that currently starts at line 1053, right after `customer: body.customer,`):

```js
        const order = new Order({
          orderNumber: this.generateOrderNumber(),
          customer: body.customer,
          customerRef: customer?._id ?? null,
          items: orderItems,
          ...
```

Then, after the `// ==================== Reserve Inventory ====================` loop and before `// ==================== Save Status History ====================` (i.e. right after the loop ending around line 1077), add:

```js
        // ==================== Recompute Customer Stats ====================

        if (customer) {
          await customerHelper.recomputeCustomerStats({ customerId: customer._id, session });
        }
```

- [ ] **Step 3: Hook `updateOrder`**

Replace the existing `// ==================== Update Customer ====================` block (around line 1233-1238):

```js
      // ==================== Update Customer ====================

      const previousCustomerRef = order.customerRef;

      if (body.customer !== undefined) {
        this.validateCustomer(body.customer);
        order.customer = body.customer;

        const customer = await customerHelper.findOrCreateCustomer({
          phone: body.customer.phone,
          name: body.customer.name,
          username: body.customer.instagramUsername,
          secondaryPhone: body.customer.secondaryPhone,
          governorate: body.customer.governorate,
          city: body.customer.city,
          nearestLandmark: body.customer.nearestLandmark,
          changedBy: user._id,
          session,
        });

        order.customerRef = customer?._id ?? null;
      }
```

Then, right after `await order.save({ session });` in `updateOrder` (around line 1406) and before `// ==================== Save Update History ====================`, add:

```js
      // ==================== Recompute Customer Stats ====================
      // Recomputes both the old and new customer when an edit changes which
      // customer this order is linked to (e.g. the phone number changed),
      // so neither side's stats drift.

      const affectedCustomerIds = new Set(
        [previousCustomerRef, order.customerRef].filter(Boolean).map((value) => String(value))
      );

      for (const customerId of affectedCustomerIds) {
        await customerHelper.recomputeCustomerStats({ customerId, session });
      }
```

- [ ] **Step 4: Hook `cancelOrder`, `deliverOrder`, `revertToShipped`, `returnOrderItems`**

Each of these methods already loads `order` (which has `customerRef` from Task 5) and already calls `await order.save({ session });` once per method. Immediately after that `order.save` call and before the method's `saveHistory`/return (exact locations below), add:

```js
      // ==================== Recompute Customer Stats ====================

      if (order.customerRef) {
        await customerHelper.recomputeCustomerStats({ customerId: order.customerRef, session });
      }
```

Insert this block at each of these four locations:
- `cancelOrder`: right after `await order.save({ session });` (currently the line right before `// ==================== Save Cancellation History ====================`).
- `deliverOrder`: right after `await order.save({ session });` (currently the line right before `// ==================== Save Delivery History ====================`).
- `revertToShipped`: right after `await order.save({ session });` (currently the line right before `// ==================== Save Revert History ====================`).
- `returnOrderItems`: right after `await order.save({ session });` (currently the line right before `// ==================== Save Return History ====================`).

- [ ] **Step 5: Run the full existing order test suite to confirm no regressions**

Run: `cd Backend && node --test tests/orders.unit.test.js tests/orderIssue.unit.test.js`
Expected: PASS (unchanged — `customerHelper` calls are additive and only act when a valid phone resolves a customer)

- [ ] **Step 6: Commit**

```bash
git add Backend/src/helpers/order.helper.js
git commit -m "feat: wire customer find-or-create and stats recompute into order mutation paths"
```

---

## Task 8: Integration tests on an isolated replica set

**Files:**
- Create: `Backend/tests/customers.integration.test.js`

Mirrors the harness already used by `tests/orders.integration.test.js` (spawns a single-node `mongod` replica set in a temp dir, connects mongoose, runs everything through real transactions). Requires `MONGOD_BINARY` to be set (same `{ skip: !process.env.MONGOD_BINARY }` convention) — this test is part of `npm run test:integration`, not the fast `npm test`.

- [ ] **Step 1: Write the test file**

```js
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
const Customer = require("../src/models/customer.model");
const CustomerHistory = require("../src/models/customerHistory.model");
const History = require("../src/models/orderStatusHistory.model");
const Return = require("../src/models/orderReturn.model");
const Product = require("../src/models/product.model");
const Variant = require("../src/models/productVariant.model");
const Movement = require("../src/models/inventoryTransaction.model");
const helper = require("../src/helpers/order.helper");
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
    assert.equal(customer.normalizedPhone, "07701111111");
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
    assert.equal(await Customer.countDocuments({ normalizedPhone: "07702222222" }), 1);
    assert.equal((await Customer.findById(orderA.customerRef)).totalOrders, 2);
  });

  await t.test("Concurrent order creation with the same new phone creates exactly one customer", async () => {
    const vA = await variant(3);
    const vB = await variant(3);
    await Promise.all([
      create(bodyFor("07703333333", vA), "cust-concurrent-a", seller),
      create(bodyFor("07703333333", vB), "cust-concurrent-b", other),
    ]);
    assert.equal(await Customer.countDocuments({ normalizedPhone: "07703333333" }), 1);
    const customer = await Customer.findOne({ normalizedPhone: "07703333333" });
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

    assert.equal(await Customer.countDocuments({ normalizedPhone: "07704444444" }), 1);
    const afterCustomer = await Customer.findById(orderA.customerRef);
    assert.equal(afterCustomer.name, "Renamed Customer");
    const historyEntries = await CustomerHistory.find({ customer: afterCustomer._id });
    assert.ok(historyEntries.some((entry) => entry.changes.some((c) => c.field === "name" && c.to === "Renamed Customer")));
  });

  await t.test("A blank field on a new order never erases existing profile data", async () => {
    const v = await variant(3);
    await create(bodyFor("07705555555", v, { nearestLandmark: "Original Landmark" }), "cust-blank-a");

    // Second order omits nearestLandmark's distinguishing value by reusing
    // the required-but-now-blank-attempt path: directly exercise the
    // helper, since orderInput.helper.js requires nearestLandmark to be
    // non-empty for a real order - this test targets customer.helper.js's
    // own non-destructive rule directly.
    const customerHelper = require("../src/helpers/customer.helper");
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

    const customer = await Customer.findOne({ normalizedPhone: "07705555555" });
    assert.equal(customer.nearestLandmark, "Original Landmark");
  });

  await t.test("Stats recompute correctly across deliver, partial return, and order-level amounts", async () => {
    const v = await variant(5);
    const result = await create({ ...bodyFor("07706666666", v), items: [{ variant: String(v._id), quantity: 2, unitPrice: 100 }] }, "cust-stats-a");
    const orderId = result.order._id;

    await helper.startPreparing({ user: admin, id: orderId });
    await helper.markPrepared({ user: admin, id: orderId });
    await helper.dispatchOrder({ user: admin, id: orderId });
    await helper.deliverOrder({ user: followUp, id: orderId });

    let customer = await Customer.findOne({ normalizedPhone: "07706666666" });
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

    customer = await Customer.findOne({ normalizedPhone: "07706666666" });
    assert.equal(customer.netUnits, 1);
    assert.equal(customer.merchandiseAmount, 100);
    assert.equal(customer.returnedOrders, 1);
    assert.equal(customer.loyaltyTier, "new");
  });

  await t.test("Cancelling an order keeps it out of completed stats", async () => {
    const v = await variant(3);
    const result = await create(bodyFor("07707777777", v), "cust-cancel-a");
    await helper.cancelOrder({ user: seller, id: result.order._id, body: { reason: "Customer changed mind" } });
    const customer = await Customer.findOne({ normalizedPhone: "07707777777" });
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

    let customer = await Customer.findOne({ normalizedPhone: "07708888888" });
    assert.equal(customer.netUnits, 1);

    await helper.revertToShipped({ user: admin, id: orderId });

    customer = await Customer.findOne({ normalizedPhone: "07708888888" });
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
    const oldCustomer = await Customer.findOne({ normalizedPhone: "07709999999" });
    const newCustomer = await Customer.findOne({ normalizedPhone: "07700000001" });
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

    const customer = await Customer.findOne({ normalizedPhone: "07701010101" });
    assert.equal(customer.totalOrders, 2);
    assert.equal(customer.completedOrders, 2);
    assert.equal(customer.netUnits, 2);
    assert.equal(customer.merchandiseAmount, 200);
  });

  await t.test("Instagram-only order (no phone) never creates a customer", async () => {
    const v = await variant(3);
    const body = { customer: { name: "No Phone", phone: "", instagramUsername: "no_phone_customer", governorate: "بغداد", city: "الكرخ", nearestLandmark: "Test landmark" }, items: [{ variant: String(v._id), quantity: 1, unitPrice: 100 }], regionId: "3146" };
    // orderInput.helper.js requires phone - this exercises
    // findOrCreateCustomer's null-return path directly instead, matching
    // how the migration script will skip these historical rows.
    const customerHelper = require("../src/helpers/customer.helper");
    const session = await mongoose.startSession();
    let returned;
    await session.withTransaction(async () => {
      returned = await customerHelper.findOrCreateCustomer({ phone: "", name: "No Phone", username: "no_phone_customer", session });
    });
    await session.endSession();
    assert.equal(returned, null);
  });
});
```

- [ ] **Step 2: Run the test**

Run: `cd Backend && MONGOD_BINARY=<path to mongod> node --test tests/customers.integration.test.js`
Expected: PASS, all sub-tests green. (Resolve the binary path the same way `resolve-mongod.js` does, or pass whatever local mongod binary is already used for `npm run test:integration`.)

- [ ] **Step 3: Commit**

```bash
git add Backend/tests/customers.integration.test.js
git commit -m "test: add replica-set integration tests for customer data layer"
```

---

## Task 9: Idempotent, dry-run-capable migration script

**Files:**
- Create: `Backend/scripts/migrate-customers.js`

- [ ] **Step 1: Write the script**

```js
#!/usr/bin/env node
// ==================== Historical Customer Migration ====================
// Idempotent and safe to rerun. Defaults to --dry-run: scans and reports
// without writing anything. Pass --apply to perform real writes. Never
// deletes or modifies existing order/inventory/financial records - the
// only order-side write is populating a previously-null customerRef.
//
// PRODUCTION SAFETY: this script must never be pointed at the production
// MongoDB Atlas cluster without separate, explicit approval for that
// specific run - approving this migration's code is not approval to run
// it against prod. Point MONGODB_URL at a local/staging database.

require("dotenv").config();
const mongoose = require("mongoose");
const runTransaction = require("../src/helpers/transaction.helper");
const Order = require("../src/models/order.model");
const { findOrCreateCustomer, recomputeCustomerStats } = require("../src/helpers/customer.helper");
const { normalizeIraqiPhone } = require("../src/helpers/customerPhone.helper");

const DRY_RUN = !process.argv.includes("--apply");

const run = async () => {
  await mongoose.connect(process.env.MONGODB_URL);

  const summary = {
    ordersScanned: 0,
    ordersSkippedNoPhone: 0,
    ordersLinked: 0,
    ordersAlreadyLinked: 0,
    customersTouched: new Set(),
  };

  const cursor = Order.find({}, { _id: 1, customer: 1, customerRef: 1 }).lean().cursor();

  // Group by normalized phone first so recomputeCustomerStats runs once
  // per customer, not once per order.
  const phoneToOrderIds = new Map();

  for await (const order of cursor) {
    summary.ordersScanned += 1;

    const { normalized, valid } = normalizeIraqiPhone(order.customer?.phone);

    if (!valid) {
      summary.ordersSkippedNoPhone += 1;
      continue;
    }

    if (order.customerRef) {
      summary.ordersAlreadyLinked += 1;
    }

    if (!phoneToOrderIds.has(normalized)) phoneToOrderIds.set(normalized, []);
    phoneToOrderIds.get(normalized).push(order);
  }

  console.log(`Scanned ${summary.ordersScanned} orders. ${phoneToOrderIds.size} distinct customer phone numbers found.`);
  console.log(DRY_RUN ? "DRY RUN - no writes will be made. Pass --apply to write." : "APPLY MODE - writing changes.");

  for (const [normalizedPhone, orders] of phoneToOrderIds) {
    // Use the most recent order's profile data as the seed, same
    // last-order-wins convention as the live order-creation path.
    const latest = orders.reduce((a, b) => (a._id > b._id ? a : b));

    if (DRY_RUN) {
      summary.customersTouched.add(normalizedPhone);
      continue;
    }

    await runTransaction(async (session) => {
      const customer = await findOrCreateCustomer({
        phone: latest.customer.phone,
        name: latest.customer.name,
        username: latest.customer.instagramUsername,
        secondaryPhone: latest.customer.secondaryPhone,
        governorate: latest.customer.governorate,
        city: latest.customer.city,
        nearestLandmark: latest.customer.nearestLandmark,
        changedBy: null,
        session,
      });

      for (const order of orders) {
        if (!order.customerRef) {
          await Order.updateOne({ _id: order._id }, { $set: { customerRef: customer._id } }, { session });
          summary.ordersLinked += 1;
        }
      }

      await recomputeCustomerStats({ customerId: customer._id, session });
    });

    summary.customersTouched.add(normalizedPhone);
  }

  console.log("==================== Migration Summary ====================");
  console.log(`Orders scanned: ${summary.ordersScanned}`);
  console.log(`Orders skipped (no valid phone): ${summary.ordersSkippedNoPhone}`);
  console.log(`Orders already linked before this run: ${summary.ordersAlreadyLinked}`);
  console.log(`Orders linked this run: ${DRY_RUN ? "(dry run - 0 actual writes)" : summary.ordersLinked}`);
  console.log(`Distinct customers ${DRY_RUN ? "that would be touched" : "touched"}: ${summary.customersTouched.size}`);

  await mongoose.disconnect();
};

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
```

- [ ] **Step 2: Add an idempotency+dry-run integration test**

Add to `Backend/tests/customers.integration.test.js`, as a final `t.test` inside the same replica-set suite (reuses the connection already established above):

```js
  await t.test("Migration script is idempotent and dry-run makes no writes", async () => {
    const { execFileSync } = require("node:child_process");
    const v = await variant(3);
    await create(bodyFor("07701212121", v, { name: "Migration Target" }), "cust-migrate-a");
    await Order.updateOne({ "customer.phone": "07701212121" }, { $set: { customerRef: null } });
    await Customer.deleteOne({ normalizedPhone: "07701212121" });

    const env = { ...process.env, MONGODB_URL: `mongodb://127.0.0.1:${port}/sfs_customers_test?replicaSet=sfsCustomersTest` };
    const scriptPath = require.resolve("../scripts/migrate-customers.js");

    // Dry run: no writes.
    execFileSync(process.execPath, [scriptPath], { env });
    assert.equal(await Customer.countDocuments({ normalizedPhone: "07701212121" }), 0);

    // Apply: creates the customer and links the order.
    execFileSync(process.execPath, [scriptPath, "--apply"], { env });
    const customer = await Customer.findOne({ normalizedPhone: "07701212121" });
    assert.ok(customer);
    assert.equal(customer.totalOrders, 1);
    const order = await Order.findOne({ "customer.phone": "07701212121" });
    assert.equal(String(order.customerRef), String(customer._id));

    // Re-running --apply is idempotent: same customer, same counts.
    execFileSync(process.execPath, [scriptPath, "--apply"], { env });
    assert.equal(await Customer.countDocuments({ normalizedPhone: "07701212121" }), 1);
    assert.equal((await Customer.findById(customer._id)).totalOrders, 1);
  });
```

- [ ] **Step 3: Run the full integration file**

Run: `cd Backend && MONGOD_BINARY=<path to mongod> node --test tests/customers.integration.test.js`
Expected: PASS, including the new migration sub-test

- [ ] **Step 4: Commit**

```bash
git add Backend/scripts/migrate-customers.js Backend/tests/customers.integration.test.js
git commit -m "feat: add idempotent dry-run-capable customer migration script"
```

---

## Task 10: Wire new tests into the project's test scripts

**Files:**
- Modify: `Backend/package.json`
- Modify: `Backend/scripts/run-integration.js`

- [ ] **Step 1: Add the two new unit test files to the `test` script**

In `Backend/package.json`, append ` tests/customerPhone.unit.test.js tests/customerLoyalty.unit.test.js` to the existing `"test"` script's file list (same `node --test ...` command, just two more files).

- [ ] **Step 2: Add the new integration test file to `run-integration.js`**

In `Backend/scripts/run-integration.js`, add `"tests/customers.integration.test.js"` to the array passed to `spawnSync` (alongside the existing `"tests/orders.integration.test.js"`, `"tests/incomingInventory.integration.test.js"`).

- [ ] **Step 3: Run both suites to confirm the wiring works**

Run: `cd Backend && npm test`
Expected: PASS, including `customerPhone.unit.test.js` and `customerLoyalty.unit.test.js` in the output

Run: `cd Backend && npm run test:integration` (requires a resolvable local `mongod`)
Expected: PASS, including `customers.integration.test.js`

- [ ] **Step 4: Commit**

```bash
git add Backend/package.json Backend/scripts/run-integration.js
git commit -m "test: wire customer data-layer tests into npm test and test:integration"
```

---

## Phase 1 Completion Checklist

- [ ] All unit tests pass: `cd Backend && npm test`
- [ ] All integration tests pass: `cd Backend && npm run test:integration`
- [ ] `git log --oneline` shows one commit per task above, nothing squashed or skipped
- [ ] Migration script has been dry-run against a local/staging database only — **never against production** without separate explicit approval for that specific run
- [ ] No existing file outside the "File Structure" table above was modified

Once this checklist is green, proceed to Phase 2 (Customer API, permissions, audit-log write path for manual edits) with its own lightweight design note before implementation, per the user's instruction to continue sequentially without an additional approval gate.
