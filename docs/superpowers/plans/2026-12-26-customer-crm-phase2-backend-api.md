# Customer CRM — Phase 2: Backend API — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Expose the Phase 1 data layer as a REST API (`/api/v1/customers`) with role-based access, financial-field redaction for follow-up, audit-logged profile edits, and Excel export.

**Architecture:** Thin controller/router/validation files mirroring `order.controller.js`/`order.routes.js`/`order.validation.js` exactly. All actual logic (matching, sorting, stats, preferences, profile updates) lives in `customer.helper.js` alongside the Phase 1 functions, since that's this codebase's established convention (`OrderHelper` holds all order business logic; controllers are glue). Tests call helper functions directly with different `user` roles, matching how `orders.unit.test.js`/`orders.integration.test.js` test `order.helper.js` rather than going through HTTP — there is no existing HTTP-level test harness in this codebase to deviate from.

**Reference spec:** `docs/superpowers/specs/2026-12-26-customer-crm-phase2-backend-api-design.md`

---

## Task 1: List matching, sorting, and financial redaction

**Files:** Modify `Backend/src/helpers/customer.helper.js`; Test: `Backend/tests/customerQuery.unit.test.js`

Add to `customer.helper.js`:

```js
// ==================== List Matching ====================

const { buildSearchFilter } = require("./search.helper");

const SEGMENT_BUCKETS = { 1: 1, 2: 2, 3: 3, 4: 4, 5: 5 };

const buildCustomerMatch = ({ search, governorate, city, loyaltyTier, segment, registeredFrom, registeredTo, lastPurchaseFrom, lastPurchaseTo, inactiveDays } = {}) => {
  const match = {
    ...buildSearchFilter(search, ["name", "username", "normalizedPhone", "secondaryPhone"]),
  };

  if (governorate) match.governorate = governorate;
  if (city) match.city = city;
  if (loyaltyTier) match.loyaltyTier = loyaltyTier;

  if (segment && segment !== "all") {
    match.netUnits = segment === "6+" ? { $gte: 6 } : SEGMENT_BUCKETS[segment];
  }

  if (registeredFrom || registeredTo) {
    match.createdAt = {};
    if (registeredFrom) match.createdAt.$gte = new Date(registeredFrom);
    if (registeredTo) match.createdAt.$lte = new Date(registeredTo);
  }

  if (lastPurchaseFrom || lastPurchaseTo) {
    match.lastPurchaseAt = {};
    if (lastPurchaseFrom) match.lastPurchaseAt.$gte = new Date(lastPurchaseFrom);
    if (lastPurchaseTo) match.lastPurchaseAt.$lte = new Date(lastPurchaseTo);
  }

  if (inactiveDays) {
    const cutoff = new Date(Date.now() - Number(inactiveDays) * 24 * 60 * 60 * 1000);
    // A customer who never purchased (lastPurchaseAt null) is trivially
    // "inactive" too, not just one whose last purchase has aged past the
    // cutoff.
    match.$or = [...(match.$or ?? []), { lastPurchaseAt: { $lte: cutoff } }, { lastPurchaseAt: null }];
  }

  return match;
};

const SORT_FIELDS = { netUnits: "netUnits", merchandiseAmount: "merchandiseAmount", totalOrders: "totalOrders", lastPurchaseAt: "lastPurchaseAt" };

// Sorting by a financial field would leak its relative ordering even
// though the field itself is stripped from the response body - a caller
// without canViewFinancials requesting one falls back to createdAt.
const buildCustomerSort = ({ sortBy, sortOrder } = {}, canViewFinancials = true) => {
  const requestsFinancialSort = FINANCIAL_CUSTOMER_FIELDS.includes(SORT_FIELDS[sortBy]);
  const field = (!canViewFinancials && requestsFinancialSort) ? "createdAt" : (SORT_FIELDS[sortBy] ?? "createdAt");
  const direction = sortOrder === "asc" ? 1 : -1;
  return { [field]: direction, _id: direction };
};

// ==================== Financial Redaction ====================
// Mirrors dashboard.helper.js's redactOverviewFinancials: strip money
// fields for a role without canViewFinancials, keep everything else.

const FINANCIAL_CUSTOMER_FIELDS = ["merchandiseAmount", "discountTotal", "deliveryFeeTotal"];

const redactCustomerFinancials = (canViewFinancials, customer) => {
  if (canViewFinancials) return customer;
  const redacted = { ...customer };
  for (const field of FINANCIAL_CUSTOMER_FIELDS) delete redacted[field];
  return redacted;
};
```

Add to `module.exports`: `buildCustomerMatch, buildCustomerSort, redactCustomerFinancials`.

Test file covers: search matches name/username/phone substrings; governorate/city/loyaltyTier exact filters; each segment bucket boundary (1,2,3,4,5,6+,all); registeredFrom/To and lastPurchaseFrom/To ranges; inactiveDays includes both aged and never-purchased (`null`) customers; sort defaults to `createdAt desc` for an unknown `sortBy`; `redactCustomerFinancials` strips exactly the three financial fields and nothing else when `canViewFinancials` is false, passes through unchanged when true.

- [ ] Write the test file (one `test()` with sub-`t.test()`s per behavior above, plain objects — no DB needed, these are pure functions)
- [ ] Run: `cd Backend && node --test tests/customerQuery.unit.test.js` — expect FAIL (functions don't exist yet)
- [ ] Implement the code above in `customer.helper.js`
- [ ] Run again — expect PASS
- [ ] Commit: `git add Backend/src/helpers/customer.helper.js Backend/tests/customerQuery.unit.test.js && git commit -m "feat: add customer list matching, sorting, and financial redaction"`

---

## Task 2: Stats aggregation (overview cards + segment counts)

**Files:** Modify `Backend/src/helpers/customer.helper.js`; Test: extend `Backend/tests/customers.integration.test.js` (needs real `Customer` documents, so it's an integration test, not a unit test)

```js
const getCustomerStats = async ({ canViewFinancials }) => {
  const [result] = await Customer.aggregate([
    {
      $facet: {
        totals: [
          {
            $group: {
              _id: null,
              totalCustomers: { $sum: 1 },
              newCustomers: { $sum: { $cond: [{ $eq: ["$loyaltyTier", "new"] }, 1, 0] } },
              returningCustomers: { $sum: { $cond: [{ $in: ["$loyaltyTier", ["repeat", "preferred"]] }, 1, 0] } },
              vipCustomers: { $sum: { $cond: [{ $in: ["$loyaltyTier", ["vip", "vip_plus"]] }, 1, 0] } },
              totalCustomerPurchases: { $sum: "$merchandiseAmount" },
              totalCompletedOrders: { $sum: "$completedOrders" },
            },
          },
        ],
        segments: [
          {
            $bucket: {
              groupBy: "$netUnits",
              boundaries: [0, 1, 2, 3, 4, 5, 6, Infinity],
              default: "other",
              output: { count: { $sum: 1 } },
            },
          },
        ],
      },
    },
  ]);

  const totals = result.totals[0] ?? { totalCustomers: 0, newCustomers: 0, returningCustomers: 0, vipCustomers: 0, totalCustomerPurchases: 0, totalCompletedOrders: 0 };
  const segmentCounts = Object.fromEntries(result.segments.map((bucket) => [bucket._id, bucket.count]));
  const countFor = (boundary) => segmentCounts[boundary] ?? 0;

  const overview = {
    totalCustomers: totals.totalCustomers,
    newCustomers: totals.newCustomers,
    returningCustomers: totals.returningCustomers,
    vipCustomers: totals.vipCustomers,
    totalCustomerPurchases: totals.totalCustomerPurchases,
    averageOrderValue: totals.totalCompletedOrders > 0 ? Math.round(totals.totalCustomerPurchases / totals.totalCompletedOrders) : 0,
  };

  const segments = {
    all: totals.totalCustomers,
    1: countFor(1),
    2: countFor(2),
    3: countFor(3),
    4: countFor(4),
    5: countFor(5),
    "6+": countFor(6),
  };

  return {
    overview: canViewFinancials ? overview : (() => {
      const { totalCustomerPurchases, averageOrderValue, ...rest } = overview;
      return rest;
    })(),
    segments,
  };
};
```

Add `getCustomerStats` to `module.exports`.

- [ ] Add integration sub-tests (reusing the existing replica-set harness in `customers.integration.test.js`): create a handful of customers at different `netUnits` values (via the existing `create`/`deliverOrder` flow from Phase 1's tests) and assert `getCustomerStats` returns correct `overview` and `segments` counts; assert `canViewFinancials: false` omits `totalCustomerPurchases`/`averageOrderValue` but keeps everything else
- [ ] Run: `cd Backend && MONGOD_BINARY=<path> node --test tests/customers.integration.test.js` — expect FAIL until implemented, then PASS
- [ ] Commit: `git add Backend/src/helpers/customer.helper.js Backend/tests/customers.integration.test.js && git commit -m "feat: add customer overview stats and segmentation tab counts"`

---

## Task 3: Purchase preferences (sizes/colors/models)

**Files:** Modify `Backend/src/helpers/customer.helper.js`; Test: extend `customers.integration.test.js`

```js
const getCustomerPreferences = async (customerId) => {
  const [result] = await Order.aggregate([
    { $match: { customerRef: new mongoose.Types.ObjectId(customerId) } },
    { $unwind: "$items" },
    { $match: { "items.deliveredQuantity": { $gt: 0 } } },
    {
      $facet: {
        sizes: [
          { $group: { _id: "$items.productSnapshot.size", count: { $sum: "$items.deliveredQuantity" } } },
          { $sort: { count: -1 } },
          { $limit: 3 },
        ],
        colors: [
          { $group: { _id: "$items.productSnapshot.color", count: { $sum: "$items.deliveredQuantity" } } },
          { $sort: { count: -1 } },
          { $limit: 3 },
        ],
        models: [
          { $group: { _id: "$items.productSnapshot.name", count: { $sum: "$items.deliveredQuantity" } } },
          { $sort: { count: -1 } },
          { $limit: 3 },
        ],
      },
    },
  ]);

  const top = (rows) => rows.map((row) => ({ value: row._id, count: row.count }));

  return {
    sizes: top(result?.sizes ?? []),
    colors: top(result?.colors ?? []),
    models: top(result?.models ?? []),
  };
};
```

Add `getCustomerPreferences` to `module.exports`.

- [ ] Add an integration sub-test: deliver several orders with known sizes/colors/names for one customer, assert `getCustomerPreferences` ranks them correctly by summed delivered quantity, top 3 only
- [ ] Run, confirm FAIL then PASS
- [ ] Commit: `git add Backend/src/helpers/customer.helper.js Backend/tests/customers.integration.test.js && git commit -m "feat: add customer purchase preferences aggregation (sizes/colors/models)"`

---

## Task 4: Profile edit with audit logging

**Files:** Modify `Backend/src/helpers/customer.helper.js`; Test: extend `customers.integration.test.js`

```js
const EDITABLE_PROFILE_FIELDS = [...MUTABLE_PROFILE_FIELDS, "notes"];

const updateCustomerProfile = async ({ customerId, updates, changedBy }) => {
  const customer = await Customer.findById(customerId);
  if (!customer) return null;

  const changes = [];
  const set = {};

  for (const field of EDITABLE_PROFILE_FIELDS) {
    if (!(field in updates)) continue;
    const newValue = field === "notes" ? (updates.notes ?? "") : normalizeProfileValue(updates[field]);
    const oldValue = customer[field] ?? (field === "notes" ? "" : null);
    if (newValue !== oldValue) {
      set[field] = newValue;
      changes.push({ field, from: oldValue, to: newValue });
    }
  }

  if (changes.length === 0) return customer;

  const updated = await Customer.findByIdAndUpdate(customerId, { $set: set }, { new: true });

  await CustomerHistory.create([{ customer: customerId, changedBy, changes, note: "تعديل يدوي لبيانات العميل" }]);

  return updated;
};
```

Add `updateCustomerProfile` and `EDITABLE_PROFILE_FIELDS` to `module.exports`. Note this does **not** run inside a transaction/session like Phase 1's writes — there's no concurrent order-mutation to stay atomic with here (it's a standalone admin edit), matching how a plain settings update elsewhere in this codebase wouldn't need one either.

- [ ] Add integration sub-tests: editing `name` updates the field and writes exactly one `CustomerHistory` entry; editing `notes` works (the one field order placement never touches) and does NOT appear in `findOrCreateCustomer`'s history entries from Phase 1; submitting unchanged values writes zero history entries and still returns the customer; editing `secondaryPhone` to blank clears it (since this is an explicit admin edit, not an order-triggered non-destructive update — blank is a legitimate value here)
- [ ] Run, confirm FAIL then PASS
- [ ] Commit: `git add Backend/src/helpers/customer.helper.js Backend/tests/customers.integration.test.js && git commit -m "feat: add customer profile edit with audit-log write path"`

---

## Task 5: Validation, controller, router, app mount

**Files:**
- Create: `Backend/src/validation/customer.validation.js`
- Create: `Backend/src/controllers/customer.controller.js`
- Create: `Backend/src/routers/customer.routes.js`
- Modify: `Backend/src/app.js`

`customer.validation.js` (mirrors `order.validation.js`):

```js
const { param, query, body } = require("express-validator");
const validate = require("../middlewares/validate");
const { IRAQI_GOVERNORATES } = require("../config/governorates");
const { LOYALTY_TIERS } = require("../config/customerLoyalty.config");

const customerIdValidation = [param("id").isMongoId(), validate];

const listFilterValidators = [
  query("search").optional().isString().trim().isLength({ max: 100 }),
  query("governorate").optional().isIn(IRAQI_GOVERNORATES),
  query("city").optional().isString().trim().isLength({ max: 100 }),
  query("loyaltyTier").optional().isIn(LOYALTY_TIERS.map((t) => t.tier)),
  query("segment").optional().isIn(["all", "1", "2", "3", "4", "5", "6+"]),
  query("registeredFrom").optional().isISO8601(),
  query("registeredTo").optional().isISO8601(),
  query("lastPurchaseFrom").optional().isISO8601(),
  query("lastPurchaseTo").optional().isISO8601(),
  query("inactiveDays").optional().isIn(["30", "60", "90"]),
];

const getCustomersValidation = [
  query("page").optional().isInt({ min: 1, max: 1000000 }).toInt(),
  query("limit").optional().isInt({ min: 1, max: 100 }).toInt(),
  query("sortBy").optional().isIn(["netUnits", "merchandiseAmount", "totalOrders", "lastPurchaseAt"]),
  query("sortOrder").optional().isIn(["asc", "desc"]),
  ...listFilterValidators,
  validate,
];

const getCustomerStatsValidation = [validate];

const exportCustomersValidation = [...listFilterValidators, validate];

const searchCustomerValidation = [query("phone").isString().trim().isLength({ min: 1, max: 30 }), validate];

const getCustomerHistoryValidation = [...customerIdValidation];

const updateCustomerValidation = [
  ...customerIdValidation,
  body("name").optional({ nullable: true }).isString().trim().isLength({ max: 100 }),
  body("username").optional({ nullable: true }).isString().trim().isLength({ max: 100 }),
  body("secondaryPhone").optional({ nullable: true }).isString().trim().isLength({ max: 30 }),
  body("governorate").optional({ nullable: true }).isIn(IRAQI_GOVERNORATES),
  body("city").optional({ nullable: true }).isString().trim().isLength({ max: 100 }),
  body("nearestLandmark").optional({ nullable: true }).isString().trim().isLength({ max: 300 }),
  body("notes").optional({ nullable: true }).isString().trim().isLength({ max: 2000 }),
  validate,
];

module.exports = {
  customerIdValidation,
  getCustomersValidation,
  getCustomerStatsValidation,
  exportCustomersValidation,
  searchCustomerValidation,
  getCustomerHistoryValidation,
  updateCustomerValidation,
};
```

`customer.controller.js` (mirrors `order.controller.js`'s style — thin glue, financial redaction applied at the response boundary):

```js
const Customer = require("../models/customer.model");
const CustomerHistory = require("../models/customerHistory.model");
const Order = require("../models/order.model");
const orderHelper = require("../helpers/order.helper");
const customerHelper = require("../helpers/customer.helper");
const customerExportHelper = require("../helpers/customerExport.helper");
const { buildPagination, buildPaginationResponse } = require("../helpers/pagination.helper");

class CustomerController {
  getCustomers = async (req, res) => {
    const { page = 1, limit = 20, sortBy, sortOrder, ...filters } = req.validatedQuery || req.query;
    const canViewFinancials = orderHelper.canViewFinancials(req.user);
    const match = customerHelper.buildCustomerMatch(filters);
    const sort = customerHelper.buildCustomerSort({ sortBy, sortOrder }, canViewFinancials);
    const { skip } = buildPagination(page, limit);

    const [customers, total] = await Promise.all([
      Customer.find(match).sort(sort).skip(skip).limit(Number(limit)).lean(),
      Customer.countDocuments(match),
    ]);

    return res.status(200).json({
      success: true,
      message: "تم جلب العملاء بنجاح",
      results: customers.length,
      pagination: buildPaginationResponse(page, limit, total),
      data: { customers: customers.map((c) => customerHelper.redactCustomerFinancials(canViewFinancials, c)) },
    });
  };

  getCustomerStats = async (req, res) => {
    const stats = await customerHelper.getCustomerStats({ canViewFinancials: orderHelper.canViewFinancials(req.user) });
    return res.status(200).json({ success: true, message: "تم جلب إحصائيات العملاء بنجاح", data: { stats } });
  };

  searchCustomer = async (req, res) => {
    const { normalized, valid } = require("../helpers/customerPhone.helper").normalizeIraqiPhone(req.query.phone);
    if (!valid) return res.status(200).json({ success: true, data: { customer: null } });
    const customer = await Customer.findOne({ normalizedPhone: normalized }).lean();
    return res.status(200).json({ success: true, data: { customer: customer ? customerHelper.redactCustomerFinancials(orderHelper.canViewFinancials(req.user), customer) : null } });
  };

  exportCustomers = async (req, res) => {
    const canViewFinancials = orderHelper.canViewFinancials(req.user);
    const match = customerHelper.buildCustomerMatch(req.validatedQuery || req.query);
    const customers = await Customer.find(match).sort({ createdAt: -1 }).lean();
    const buffer = await customerExportHelper.buildWorkbook(customers.map((c) => customerHelper.redactCustomerFinancials(canViewFinancials, c)), canViewFinancials);

    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", 'attachment; filename="customers.xlsx"');
    return res.status(200).send(buffer);
  };

  getCustomerById = async (req, res) => {
    const { id } = req.params;
    const canViewFinancials = orderHelper.canViewFinancials(req.user);
    const { page = 1, limit = 10 } = req.query;
    const { skip } = buildPagination(Number(page), Number(limit));

    const customer = await Customer.findById(id).lean();
    if (!customer) return res.status(404).json({ success: false, message: "العميل غير موجود" });

    const [preferences, orders, totalOrders] = await Promise.all([
      customerHelper.getCustomerPreferences(id),
      Order.find({ customerRef: id })
        .populate({ path: "items.product", select: "images primaryImageId" })
        .populate({ path: "items.variant", select: "imageId" })
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(Number(limit)),
      Order.countDocuments({ customerRef: id }),
    ]);

    return res.status(200).json({
      success: true,
      message: "تم جلب بيانات العميل بنجاح",
      data: {
        customer: customerHelper.redactCustomerFinancials(canViewFinancials, customer),
        preferences,
        orders: orders.map((o) => orderHelper.serialize(o, req.user)),
        ordersPagination: buildPaginationResponse(Number(page), Number(limit), totalOrders),
      },
    });
  };

  updateCustomer = async (req, res) => {
    const updated = await customerHelper.updateCustomerProfile({ customerId: req.params.id, updates: req.body, changedBy: req.user._id });
    if (!updated) return res.status(404).json({ success: false, message: "العميل غير موجود" });
    return res.status(200).json({ success: true, message: "تم تحديث بيانات العميل بنجاح", data: { customer: updated } });
  };

  getCustomerHistory = async (req, res) => {
    const history = await CustomerHistory.find({ customer: req.params.id }).populate("changedBy", "fullName email role").sort({ createdAt: -1 });
    return res.status(200).json({ success: true, message: "تم جلب سجل تعديلات العميل بنجاح", results: history.length, data: { history } });
  };
}

module.exports = new CustomerController();
```

`customer.routes.js` (mirrors `order.routes.js`):

```js
const express = require("express");
const router = express.Router();

const auth = require("../middlewares/auth");
const role = require("../middlewares/role");
const { createGeneralApiLimiter } = require("../middlewares/limiter");
const asyncHandler = require("../utils/asyncHandler");

const customerController = require("../controllers/customer.controller");
const {
  customerIdValidation,
  getCustomersValidation,
  getCustomerStatsValidation,
  exportCustomersValidation,
  searchCustomerValidation,
  getCustomerHistoryValidation,
  updateCustomerValidation,
} = require("../validation/customer.validation");

router.use(auth);
router.use(createGeneralApiLimiter());

const VIEW_ROLES = ["superadmin", "manager", "saler", "follow-up"];
const EDIT_ROLES = ["superadmin", "manager", "saler"];
const FINANCIAL_ROLES = ["superadmin", "manager", "saler"];

router.get("/", role(VIEW_ROLES), getCustomersValidation, asyncHandler(customerController.getCustomers));

// Declared before "/:id" - same routing-order reason as order.routes.js's "/stats".
router.get("/stats", role(VIEW_ROLES), getCustomerStatsValidation, asyncHandler(customerController.getCustomerStats));
router.get("/search", role(EDIT_ROLES), searchCustomerValidation, asyncHandler(customerController.searchCustomer));
router.get("/export", role(FINANCIAL_ROLES), exportCustomersValidation, asyncHandler(customerController.exportCustomers));

router.get("/:id", role(VIEW_ROLES), customerIdValidation, asyncHandler(customerController.getCustomerById));
router.patch("/:id", role(EDIT_ROLES), updateCustomerValidation, asyncHandler(customerController.updateCustomer));
router.get("/:id/history", role(VIEW_ROLES), getCustomerHistoryValidation, asyncHandler(customerController.getCustomerHistory));

module.exports = router;
```

In `Backend/src/app.js`, add after the `/api/v1/orders` mount:

```js
app.use(
  "/api/v1/customers",
  require("./routers/customer.routes"),
);
```

- [ ] Write the three files and the app.js edit exactly as above
- [ ] Sanity-check: `cd Backend && node -e "require('./src/routers/customer.routes.js'); console.log('ok')"`
- [ ] Start the app locally against the Phase 1 isolated test stack (per the existing "Live test env setup" recipe) and hit each endpoint with `curl` for at least one role to confirm no 500s
- [ ] Commit: `git add Backend/src/validation/customer.validation.js Backend/src/controllers/customer.controller.js Backend/src/routers/customer.routes.js Backend/src/app.js && git commit -m "feat: add customer REST API (controller, routes, validation, app mount)"`

---

## Task 6: Excel export helper

**Files:** Create `Backend/src/helpers/customerExport.helper.js`; Test: `Backend/tests/customerExport.unit.test.js`

```js
const ExcelJS = require("exceljs");

const BASE_COLUMNS = [
  { header: "الاسم", key: "name", width: 24 },
  { header: "اسم المستخدم", key: "username", width: 20 },
  { header: "رقم الهاتف", key: "normalizedPhone", width: 16 },
  { header: "المحافظة", key: "governorate", width: 14 },
  { header: "المدينة", key: "city", width: 14 },
  { header: "الوحدات المشتراة", key: "netUnits", width: 16 },
  { header: "إجمالي الطلبات", key: "totalOrders", width: 14 },
  { header: "الطلبات المكتملة", key: "completedOrders", width: 16 },
  { header: "تصنيف الولاء", key: "loyaltyLabel", width: 16 },
  { header: "آخر عملية شراء", key: "lastPurchaseAt", width: 18 },
];

const FINANCIAL_COLUMNS = [
  { header: "إجمالي المشتريات", key: "merchandiseAmount", width: 18 },
];

const buildWorkbook = async (customers, canViewFinancials) => {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("العملاء");
  sheet.columns = canViewFinancials ? [...BASE_COLUMNS, ...FINANCIAL_COLUMNS] : BASE_COLUMNS;
  sheet.views = [{ rightToLeft: true }];

  for (const customer of customers) {
    sheet.addRow({
      ...customer,
      lastPurchaseAt: customer.lastPurchaseAt ? new Date(customer.lastPurchaseAt).toISOString().slice(0, 10) : "",
    });
  }

  return workbook.xlsx.writeBuffer();
};

module.exports = { buildWorkbook };
```

- [ ] Write a test that builds a workbook for 2 fake customers with `canViewFinancials: true`, reads it back with `ExcelJS.Workbook().xlsx.load(buffer)`, and asserts the financial column is present with the right value; repeat with `canViewFinancials: false` and assert the column is absent entirely (not just blanked)
- [ ] Run, confirm FAIL then PASS
- [ ] Commit: `git add Backend/src/helpers/customerExport.helper.js Backend/tests/customerExport.unit.test.js && git commit -m "feat: add customer Excel export helper"`

---

## Task 7: Wire new tests into npm scripts; full suite run

- [ ] Add `tests/customerQuery.unit.test.js tests/customerExport.unit.test.js` to `package.json`'s `test` script
- [ ] Run `cd Backend && npm test` — expect all green
- [ ] Run `cd Backend && npm run test:integration` (requires `MONGOD_BINARY`) — expect all green
- [ ] Commit: `git add Backend/package.json && git commit -m "test: wire Phase 2 customer API tests into npm test"`

## Phase 2 Completion Checklist

- [ ] All unit and integration tests pass
- [ ] Router loads without error; at least one live smoke-test per endpoint against the isolated local stack (never the real Atlas/.env — same rule as always)
- [ ] No unrelated file modified outside the "Files" tables in this plan and the Phase 2 design doc
- [ ] `npm audit` output for the new `exceljs` dependency reviewed and noted in the final report (flagged: `unzipper`/`uuid` transitive vulnerabilities exist but are in exceljs's zip-*reading* path, which this export-only usage never calls)

Proceed to Phase 3 (Customers list page, stats cards, segmentation tabs, filters, export UI) next, per the user's instruction to continue sequentially.
