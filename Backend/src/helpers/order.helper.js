const { lockProduct } = require("./catalog.helper");

const crypto = require("node:crypto");
const mongoose = require("mongoose");

const input = require("./orderInput.helper");
const { IRAQI_GOVERNORATES } = require("../config/governorates");

const Order = require("../models/order.model");
const OrderReturn = require("../models/orderReturn.model");
const OrderStatusHistory = require("../models/orderStatusHistory.model");
const ProductVariant = require("../models/productVariant.model");

const inventoryHelper = require("./inventory.helper");
const incomingInventory = require("./incomingInventory.helper");
const customerHelper = require("./customer.helper");
const { normalizeIraqiPhone } = require("./customerPhone.helper");
const IncomingBatch = require("../models/incomingBatch.model");
const runTransaction = require("./transaction.helper");
const { resolveDateRange } = require("./dateRange.helper");
const { buildSearchFilter } = require("./search.helper");
const alwaseetMapping = require("./alwaseetMapping.helper");
const alwaseetService = require("../services/alwaseet.service");

// ==================== Order Status Groups ====================
// "Returns" is a combined tab/card over both terminal return statuses - the
// Dashboard surfaces them as one concept everywhere else (Overview.tsx sums
// returnedOrders + partiallyReturnedOrders the same way).

const RETURN_STATUSES = ["Returned", "Partially Returned"];

// ==================== Order Helper ====================

class OrderHelper {
  // ==================== Error Handler ====================

  fail = (message, statusCode = 400) => {
    throw Object.assign(new Error(message), { statusCode });
  };

  // ==================== Ensure Indexes ====================

  ensureIndexes = async () => {
    if (!this.indexesReady) {
      this.indexesReady = Promise.all([
        Order.createIndexes(),
        OrderReturn.createIndexes(),
      ]).catch((error) => {
        this.indexesReady = null;
        throw error;
      });
    }

    await this.indexesReady;
  };

  // ==================== Roles ====================

  isAdmin = (user) =>
    ["superadmin", "manager"].includes(user?.role);

  isFollowUp = (user) =>
    ["superadmin", "manager", "saler", "follow-up"].includes(user?.role);

  canCreateOrder = (user) =>
    ["superadmin", "manager", "saler"].includes(user?.role);

  // ==================== Order Scope ====================
  // Full sales-team collaboration - a saler sees/accesses every order, not
  // just their own. createdBy is still recorded and preserved permanently
  // (Employee Sales Performance attribution, "من أنشأ الطلب" display), it
  // just no longer gates visibility for this role. Only this one case
  // changed from the prior ownership-restricted scope; admin/follow-up are
  // unchanged.

  scope = (user) => {
    if (this.isAdmin(user) || user?.role === "saler") return {};

    if (user?.role === "follow-up") {
      return {
        status: {
          $in: [
            "Prepared",
            "Out For Delivery",
            "Delivered",
            "Returned",
            "Partially Returned",
          ],
        },
      };
    }

    return { _id: { $in: [] } };
  };

  // ==================== Financial Visibility ====================
  // Mirrors dashboardHelper.canViewDashboardFinancials: follow-up gets
  // operational counts only, not confirmed revenue/returned value.

  canViewFinancials = (user) =>
    ["superadmin", "manager", "saler"].includes(user?.role);

  // ==================== Build Order Match ====================
  // Shared by both the orders list and the orders stats endpoint. `status`
  // is intentionally left out when building the stats match (the caller
  // omits it) so a single aggregation can compute the per-status counts
  // powering the status tabs and KPI cards independently of whichever
  // status tab is currently selected on the table itself.

  buildOrderMatch = (
    user,
    { status, createdBy, governorate, search, dateFrom, dateTo, awaitingStock } = {}
  ) => {
    const filters = {};

    // Section 11 - "بانتظار وصول البضاعة" filter. fulfillmentStatus itself
    // is computed on read (never stored), but it's a pure function of two
    // real, indexable item fields - expressible directly as a query filter
    // without needing a stored/duplicated flag. $ifNull mirrors the
    // order.model.js schema default for a pre-existing item that was
    // written before physicalReservedQuantity existed at all: $expr reads
    // the raw stored BSON (missing the field entirely there), bypassing
    // Mongoose's own hydration-time default - without this, every legacy
    // order would misread as "awaiting stock" here even though it
    // correctly reads as fully reserved everywhere else.
    if (awaitingStock) {
      filters.$expr = {
        $anyElementTrue: {
          $map: {
            input: "$items",
            as: "item",
            in: {
              $gt: [
                "$$item.quantity",
                { $ifNull: ["$$item.physicalReservedQuantity", "$$item.quantity"] },
              ],
            },
          },
        },
      };
    }

    if (status) {
      const values = [...new Set(String(status).split(",").map((s) => s.trim()).filter(Boolean))];

      if (values.length) {
        filters.status = values.length > 1 ? { $in: values } : values[0];
      }
    }

    if (createdBy) filters.createdBy = createdBy;
    if (governorate) filters["customer.governorate"] = governorate;

    const searchFilter = buildSearchFilter(search, [
      "orderNumber",
      "customer.name",
      "customer.phone",
      "customer.secondaryPhone",
      "customer.instagramUsername",
    ]);

    // The substring regex above only matches a phone typed in the SAME
    // format it's stored in (international). If the search term itself
    // normalizes to a complete phone number - regardless of which of the
    // 4 accepted formats it was typed in - also match it exactly, so
    // searching the Orders list by phone keeps working no matter which
    // format an employee is used to typing (same rule as
    // customer.helper.js's buildCustomerMatch).
    const { normalized: searchAsPhone, valid: searchIsPhone } = normalizeIraqiPhone(search || "");

    if (searchIsPhone) {
      searchFilter.$or = [
        ...(searchFilter.$or ?? []),
        { "customer.phone": searchAsPhone },
        { "customer.secondaryPhone": searchAsPhone },
      ];
    }

    Object.assign(filters, searchFilter);

    const { start, end } = resolveDateRange({ dateFrom, dateTo });

    if (start || end) {
      filters.createdAt = {};
      if (start) filters.createdAt.$gte = start;
      if (end) filters.createdAt.$lt = end;
    }

    return { $and: [this.scope(user), filters] };
  };

  // ==================== Build Order Sort ====================

  buildOrderSort = ({ sortBy, sortOrder } = {}) => {
    const field = sortBy === "totalAmount" ? "totalAmount" : "createdAt";
    const direction = sortOrder === "asc" ? 1 : -1;

    // `_id` as a tiebreaker keeps pagination stable across pages when many
    // orders share the exact same sort value (e.g. same totalAmount).
    return { [field]: direction, _id: direction };
  };

  // ==================== Order Statistics ====================
  // Computes KPI cards and per-status tab counts for the orders page in one
  // aggregation, across the entire matching dataset (not just the current
  // page). `status` is never applied here - every tab/card count must
  // reflect the same date range and other active filters regardless of
  // which status tab the table itself is currently showing.

  getOrderStats = async (user, filters = {}) => {
    const match = this.buildOrderMatch(user, { ...filters, status: undefined });

    const [result] = await Order.aggregate([
      { $match: match },
      {
        $group: {
          _id: null,
          totalOrders: { $sum: 1 },
          totalOrderValue: { $sum: "$totalAmount" },
          deliveredRevenue: { $sum: "$deliveredAmount" },
          returnedValue: { $sum: "$returnedAmount" },
          totalOrderedUnits: {
            $sum: {
              $reduce: {
                input: "$items",
                initialValue: 0,
                in: { $add: ["$$value", "$$this.quantity"] },
              },
            },
          },
          newOrders: { $sum: { $cond: [{ $eq: ["$status", "New"] }, 1, 0] } },
          scheduledOrders: { $sum: { $cond: [{ $eq: ["$status", "Scheduled"] }, 1, 0] } },
          preparingOrders: { $sum: { $cond: [{ $eq: ["$status", "Preparing"] }, 1, 0] } },
          preparedOrders: { $sum: { $cond: [{ $eq: ["$status", "Prepared"] }, 1, 0] } },
          dispatchedOrders: { $sum: { $cond: [{ $eq: ["$status", "Out For Delivery"] }, 1, 0] } },
          deliveredOrders: { $sum: { $cond: [{ $eq: ["$status", "Delivered"] }, 1, 0] } },
          returnedOrders: { $sum: { $cond: [{ $eq: ["$status", "Returned"] }, 1, 0] } },
          partiallyReturnedOrders: { $sum: { $cond: [{ $eq: ["$status", "Partially Returned"] }, 1, 0] } },
          cancelledOrders: { $sum: { $cond: [{ $eq: ["$status", "Cancelled"] }, 1, 0] } },
        },
      },
    ]);

    const stats = result || {
      totalOrders: 0,
      totalOrderValue: 0,
      deliveredRevenue: 0,
      returnedValue: 0,
      totalOrderedUnits: 0,
      newOrders: 0,
      scheduledOrders: 0,
      preparingOrders: 0,
      preparedOrders: 0,
      dispatchedOrders: 0,
      deliveredOrders: 0,
      returnedOrders: 0,
      partiallyReturnedOrders: 0,
      cancelledOrders: 0,
    };

    const returnedCount = stats.returnedOrders + stats.partiallyReturnedOrders;

    const statistics = {
      ...stats,
      cancellationRate:
        stats.totalOrders > 0
          ? Number(((stats.cancelledOrders / stats.totalOrders) * 100).toFixed(2))
          : 0,
      returnRate:
        stats.totalOrders > 0
          ? Number(((returnedCount / stats.totalOrders) * 100).toFixed(2))
          : 0,
      averageDeliveredOrderValue:
        stats.deliveredOrders > 0
          ? Math.round(stats.deliveredRevenue / stats.deliveredOrders)
          : 0,
    };

    if (this.canViewFinancials(user)) return statistics;

    const { totalOrderValue, deliveredRevenue, returnedValue, averageDeliveredOrderValue, ...operational } = statistics;
    return operational;
  };

  // ==================== Serialize Document ====================

  serialize = (document, user = null) => {
    if (!document) return null;

    const value =
      typeof document.toObject === "function"
        ? document.toObject({ virtuals: true })
        : JSON.parse(JSON.stringify(document));

    delete value.idempotencyKey;
    delete value.idempotencyHash;

    // ==================== Protect Cost Information ====================

    if (!this.isAdmin(user) && Array.isArray(value.items)) {
      for (const item of value.items) {
        delete item.unitCost;
        delete item.totalCost;
        delete item.priceException;
        delete item.priceExceptionReasons;
      }
    }

    if (!this.isAdmin(user)) {
      delete value.priceException;
      delete value.priceExceptionReasons;
    }

    // ==================== Al-Waseet Shipping Mapping ====================
    // Computed fresh from the current customer data on every read - never
    // stored - so it can't go stale and always reflects the live
    // governorate -> city mapping table (see alwaseetMapping.helper.js).

    value.shippingMapping = alwaseetMapping.buildShippingMapping(value.customer);

    // The raw qr_link is token-bearing (Phase 2 finding) and must never
    // leave the Backend - only a boolean flag does, and only the Backend's
    // own receipt-proxy route (getRawShippingReceiptUrl below) ever reads
    // the real value.

    if (value.shipping) {
      value.shipping.hasReceipt = Boolean(value.shipping.receiptUrl);
      delete value.shipping.receiptUrl;

      // Provider financial reconciliation data is revenue-shaped, same
      // visibility rule as order.totalOrderValue/deliveredRevenue above -
      // follow-up stays operational-only.
      if (!this.canViewFinancials(user)) {
        delete value.shipping.providerFinancials;
      }
    }

    value.shippingEligibility = this.checkShippingEligibility(value);

    // ==================== Fulfillment Availability (Section 8) ====================
    // A separate indicator layered on top of the existing order lifecycle
    // status - never a new status value - so "بانتظار وصول البضاعة" can be
    // shown/cleared purely from the items' own reservation state, without
    // touching order.status at all.

    value.fulfillmentStatus = this.buildFulfillmentStatus(value);

    return value;
  };

  // ==================== Build Fulfillment Status ====================

  buildFulfillmentStatus = (order) => {
    const items = (order.items || []).map((item) => ({
      orderItem: item._id,
      variant: item.variant,
      quantity: item.quantity,
      physicalReservedQuantity: item.physicalReservedQuantity ?? item.quantity,
      awaitingQuantity: Math.max(0, item.quantity - (item.physicalReservedQuantity ?? item.quantity)),
      reservationSource: item.reservationSource || "physical",
      incomingBatch: item.incomingBatch || null,
      estimatedArrivalDate: item.incomingBatch?.estimatedArrivalDate ?? null,
    }));

    const awaitingItems = items.filter((item) => item.awaitingQuantity > 0);

    if (!awaitingItems.length) {
      return { awaiting: false, label: null, items: [], nearestEstimatedArrivalDate: null };
    }

    const arrivalDates = awaitingItems
      .map((item) => item.estimatedArrivalDate)
      .filter(Boolean)
      .map((date) => new Date(date));

    return {
      awaiting: true,
      label: "بانتظار وصول البضاعة",
      items: awaitingItems,
      nearestEstimatedArrivalDate: arrivalDates.length
        ? new Date(Math.min(...arrivalDates.map((date) => date.getTime())))
        : null,
    };
  };

  // ==================== Has Awaiting Stock ====================
  // Shared gate (section 8) - "cannot be prepared, shipped, or registered
  // with Al-Waseet until all required items have been physically received
  // and successfully reserved". Only checked at markPrepared: dispatch and
  // Al-Waseet registration both already require status === "Prepared", so
  // blocking the one transition into it transitively blocks the rest
  // without duplicating the check three times.

  hasAwaitingStock = (order) =>
    order.items.some((item) => item.quantity > item.physicalReservedQuantity);

  // ==================== Idempotency Hash ====================

  createHash = (body) =>
    crypto
      .createHash("sha256")
      .update(JSON.stringify(body))
      .digest("hex");

  // ==================== Generate Order Number ====================

  generateOrderNumber = () =>
    `ORD-${crypto.randomUUID()
      .replace(/-/g, "")
      .slice(0, 16)
      .toUpperCase()}`;

  // ==================== Validate Amount ====================

  validateAmount = (amount, label = "المبلغ") => {
    if (!Number.isSafeInteger(amount) || amount < 0) {
      this.fail(`${label} غير صالح`, 400);
    }

    return amount;
  };

  multiplyAmount = (quantity, price, label = "المبلغ") =>
    this.validateAmount(quantity * price, label);

  sumAmount = (current, value, label = "المبلغ") =>
    this.validateAmount(current + value, label);

  // ==================== Pricing Policy ====================
  // Balanced governance policy (audit finding C-1): a saler-role price
  // or discount outside these bounds is rejected outright; the same
  // breach by an admin role (manager/superadmin) is allowed but marked
  // as a priceException on the order for later review, instead of
  // silently accepted.

  PRICE_TOLERANCE_RATIO = 0.15;
  DISCOUNT_CAP_RATIO = 0.2;

  evaluateItemPricing = ({ unitPrice, catalogPrice, catalogCost }) => {
    const reasons = [];

    if (Number.isSafeInteger(catalogCost) && catalogCost > 0 && unitPrice < catalogCost) {
      reasons.push("below_cost");
    }

    if (Number.isSafeInteger(catalogPrice) && catalogPrice > 0) {
      const deviation = Math.abs(unitPrice - catalogPrice);

      if (deviation > catalogPrice * this.PRICE_TOLERANCE_RATIO) {
        reasons.push("price_deviation");
      }
    }

    return reasons;
  };

  evaluateDiscountPolicy = ({ discount, baseAmount }) => {
    if (!Number.isSafeInteger(baseAmount) || baseAmount <= 0) {
      return [];
    }

    if (discount > baseAmount * this.DISCOUNT_CAP_RATIO) {
      return ["discount_exceeds_cap"];
    }

    return [];
  };

  enforcePricingPolicy = ({ user, reasons }) => {
    if (!reasons.length) {
      return { exception: false, reasons: [] };
    }

    if (!this.isAdmin(user)) {
      this.fail(
        `يتطلب هذا السعر موافقة المدير (${reasons.join(", ")})`,
        403
      );
    }

    return { exception: true, reasons };
  };

  // ==================== Product Cost ====================

  getProductCost = (product) => {
    const cost = product.costPrice;

    if (!Number.isSafeInteger(cost) || cost < 0) {
      this.fail("تكلفة المنتج غير صالحة", 409);
    }

    return cost;
  };

  // ==================== Validate Items ====================

  validateItems = (items) => {
    if (!Array.isArray(items) || !items.length || items.length > 100) {
      this.fail("يجب أن يحتوي الطلب على ما بين 1 و100 عنصر");
    }

    const variants = new Set();

    for (const item of items) {
      if (!mongoose.isValidObjectId(item.variant)) {
        this.fail("صنف المنتج غير صالح");
      }

      this.validateAmount(item.quantity, "كمية العنصر");

      if (item.quantity < 1) {
        this.fail("يجب أن تكون كمية العنصر أكبر من صفر");
      }

      this.validateAmount(item.unitPrice, "سعر العنصر");

      const variantId = String(item.variant);

      if (variants.has(variantId)) {
        this.fail("صنف مكرر في الطلب");
      }

      variants.add(variantId);
    }
  };

  // ==================== Validate Customer ====================

  validateCustomer = (customer) => {
    if (!customer?.governorate || !IRAQI_GOVERNORATES.includes(customer.governorate)) {
      this.fail("يجب اختيار محافظة صالحة من القائمة");
    }

    if (!customer?.nearestLandmark?.trim()) {
      this.fail("أقرب نقطة دالة مطلوبة");
    }

    if (!customer?.city?.trim()) {
      this.fail("المدينة مطلوبة");
    }

    // By the time this runs, orderInput.helper.js's `mobile()` has already
    // normalized this to the canonical +9647XXXXXXXXX form - this is a
    // sanity re-check via the same centralized helper, not a second
    // independent regex that could drift out of sync with it.
    const phone = customer?.phone?.trim() || "";

    if (!phone || !normalizeIraqiPhone(phone).valid) {
      this.fail("رقم الموبايل الأساسي مطلوب ويجب أن يكون رقمًا عراقيًا صالحًا بصيغة +9647XXXXXXXXX");
    }

    const secondaryPhone = customer?.secondaryPhone?.trim() || "";

    if (secondaryPhone && secondaryPhone === phone) {
      this.fail("رقم الموبايل الثاني يجب أن يختلف عن الأول");
    }
  };

  // ==================== Accessible Order ====================

  getAccessibleOrder = async (user, id, session = null) => {
    if (!mongoose.isValidObjectId(id)) {
      this.fail("معرّف الطلب غير صالح");
    }

    const order = await Order.findOne({
      $and: [{ _id: id }, this.scope(user)],
    }).session(session);

    if (!order) {
      this.fail("الطلب غير موجود", 404);
    }

    return order;
  };

  // ==================== Save Status History ====================

  saveHistory = async ({
    order,
    fromStatus,
    toStatus,
    user,
    reason,
    note,
    direction = "forward",
    session,
  }) => {
    const history = new OrderStatusHistory({
      order: order._id,
      fromStatus,
      toStatus,
      changedBy: user._id,
      reason,
      note,
      direction,
    });

    return history.save({ session });
  };

  // ==================== Get Existing Order ====================

  getExistingOrder = async (user, key, hash) => {
    const order = await Order.findOne({
      createdBy: user._id,
      idempotencyKey: key,
    });

    if (!order) return null;

    if (order.idempotencyHash !== hash) {
      this.fail(
        "تم استخدام مفتاح Idempotency-Key نفسه مسبقًا ببيانات مختلفة",
        409
      );
    }

    return {
      order: this.serialize(order, user),
      replayed: true,
    };
  };

  // ==================== Prepare Order Item ====================

  // ==================== Resolve Reservation Source ====================
  // Section 7 - the sales employee explicitly picks "physical" (default,
  // reserved in full against real stock) or "incoming" (pre-reserved
  // against one specific batch). Never silently falls back from one to the
  // other - an incoming item that can't be pre-reserved fails outright
  // rather than quietly grabbing physical stock instead.

  resolveReservationSource = async ({ item, variant, previous, session }) => {
    const reservationSource = item.reservationSource === "incoming" ? "incoming" : "physical";

    if (reservationSource === "physical") {
      if (item.incomingBatch) {
        this.fail("لا يمكن ربط دفعة مخزون قادم بعنصر مصدره المخزون الفعلي");
      }

      return { reservationSource, incomingBatch: null, physicalReservedQuantity: item.quantity };
    }

    if (!mongoose.isValidObjectId(item.incomingBatch)) {
      this.fail("دفعة المخزون القادم مطلوبة لعنصر مصدره قيد الوصول");
    }

    const batch = await IncomingBatch.findOne({
      _id: item.incomingBatch,
      variant: variant._id,
      status: { $in: ["pending", "partially_received"] },
    }).session(session);

    if (!batch) {
      this.fail("دفعة المخزون القادم غير صالحة لهذا الصنف", 404);
    }

    // Carrying over physicalReservedQuantity only when the previous line
    // already pre-reserved against this exact batch - any partial
    // conversion that already happened (a prior receipt) must survive an
    // unrelated edit to this same order instead of resetting to zero.
    const carriedOver =
      previous?.reservationSource === "incoming" &&
      String(previous.incomingBatch) === String(batch._id)
        ? Math.min(previous.physicalReservedQuantity, item.quantity)
        : 0;

    return { reservationSource: "incoming", incomingBatch: batch._id, physicalReservedQuantity: carriedOver };
  };

  prepareOrderItem = async ({
    item,
    previous = null,
    session,
    user,
  }) => {
    const variant = await ProductVariant.findOne({
      _id: item.variant,
      isActive: true,
    }).session(session);

    if (!variant) {
      this.fail("صنف المنتج النشط غير موجود", 404);
    }

    const product = await lockProduct(variant.product, session);

    if (!product) {
      this.fail("المنتج النشط غير موجود", 404);
    }

    const { reservationSource, incomingBatch, physicalReservedQuantity } =
      await this.resolveReservationSource({ item, variant, previous, session });

    // ==================== Historical Cost Snapshot ====================

    let unitCost = null;

    if (previous) {
      // Preserve the original historical cost.
      // Do not replace missing old cost with current product cost.

      if (previous.unitCost != null) {
        unitCost = this.validateAmount(
          previous.unitCost,
          "تكلفة الوحدة التاريخية"
        );
      }
    } else {
      unitCost = this.getProductCost(product);
    }

    // ==================== Calculate Selling Amount ====================

    const totalPrice = this.multiplyAmount(
      item.quantity,
      item.unitPrice,
      "إجمالي سعر العنصر"
    );

    // ==================== Calculate Historical Cost ====================

    const totalCost =
      unitCost === null
        ? null
        : this.multiplyAmount(
            item.quantity,
            unitCost,
            "إجمالي تكلفة العنصر"
          );

    // ==================== Product Snapshot ====================

    const productSnapshot = previous?.productSnapshot
      ? {
          name: previous.productSnapshot.name,
          modelCode: previous.productSnapshot.modelCode,
          color: previous.productSnapshot.color,
          size: previous.productSnapshot.size,
          sku: previous.productSnapshot.sku,
        }
      : {
          name: product.name,
          modelCode: product.modelCode,
          color: variant.color,
          size: variant.size,
          sku: variant.sku,
        };

    // ==================== Pricing Policy ====================

    const pricingReasons = this.evaluateItemPricing({
      unitPrice: item.unitPrice,
      catalogPrice: product.defaultSalePrice,
      catalogCost: product.costPrice,
    });

    const { exception: priceException, reasons: priceExceptionReasons } =
      this.enforcePricingPolicy({ user, reasons: pricingReasons });

    return {
      _id: previous?._id ?? new mongoose.Types.ObjectId(),
      product: product._id,
      variant: variant._id,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      totalPrice,
      unitCost,
      totalCost,
      // Carried over for a matched item (by variant) so editing an order
      // that already has shipped/delivered/returned/cancelled quantity on
      // some of its items doesn't silently reset that history back to zero
      // - a brand new item (no `previous`) still starts untouched at 0.
      dispatchedQuantity: previous?.dispatchedQuantity ?? 0,
      deliveredQuantity: previous?.deliveredQuantity ?? 0,
      returnedQuantity: previous?.returnedQuantity ?? 0,
      cancelledQuantity: previous?.cancelledQuantity ?? 0,
      reservationSource,
      incomingBatch,
      physicalReservedQuantity,
      priceException,
      priceExceptionReasons,
      productSnapshot,
    };
  };

  // ==================== Reserve A Newly Prepared Item ====================
  // Shared by createOrder (every item is "new") and updateOrder (a brand
  // new line, or one whose source/batch just changed). Reserves the item's
  // FULL quantity against whichever source prepareOrderItem resolved.

  reserveNewItem = async ({ order, item, user, reason, session }) => {
    if (item.reservationSource === "incoming") {
      await incomingInventory.preReserve({
        batchId: item.incomingBatch,
        quantity: item.quantity,
        order: order._id,
        performedBy: user._id,
        session,
      });

      return;
    }

    await inventoryHelper.reserveStock({
      variantId: item.variant,
      quantity: item.quantity,
      order: order._id,
      orderItem: item._id,
      performedBy: user._id,
      reason,
      session,
    });
  };

  // ==================== Release An Item's Current Reservation ====================
  // Releases whatever is currently held for this line - the physical
  // portion (physicalReservedQuantity, via releaseReservedStock) and,
  // for an incoming-source item, whatever is still only pre-reserved on
  // the batch (quantity - physicalReservedQuantity, via
  // releasePreReservation). Safe to call on a fully-converted incoming
  // item (the incoming portion is simply 0) or a fully-physical item (the
  // incoming portion never existed).

  releaseItemReservation = async ({ order, item, user, reason, session }) => {
    if (item.physicalReservedQuantity > 0) {
      await inventoryHelper.releaseReservedStock({
        variantId: item.variant,
        quantity: item.physicalReservedQuantity,
        order: order._id,
        orderItem: item._id,
        performedBy: user._id,
        reason,
        session,
      });
    }

    const pending = item.quantity - item.physicalReservedQuantity;

    if (pending > 0 && item.reservationSource === "incoming") {
      await incomingInventory.releasePreReservation({
        batchId: item.incomingBatch,
        quantity: pending,
        order: order._id,
        performedBy: user._id,
        session,
      });
    }
  };

  // ==================== Calculate Order Totals ====================

  calculateTotals = (order, user) => {
    order.subtotal = order.items.reduce(
      (sum, item) =>
        this.sumAmount(sum, item.totalPrice, "المجموع الفرعي"),
      0
    );

    this.validateAmount(order.deliveryFee, "رسوم التوصيل");
    this.validateAmount(order.discount, "الخصم");

    const beforeDiscount = this.sumAmount(
      order.subtotal,
      order.deliveryFee,
      "مبلغ الطلب"
    );

    if (order.discount > beforeDiscount) {
      this.fail("الخصم يتجاوز مبلغ الطلب");
    }

    order.totalAmount = beforeDiscount - order.discount;

    // ==================== Pricing Policy (Order-Level Discount) ====================

    const discountReasons = this.evaluateDiscountPolicy({
      discount: order.discount,
      baseAmount: beforeDiscount,
    });

    const { exception: discountException, reasons: discountExceptionReasons } =
      this.enforcePricingPolicy({ user, reasons: discountReasons });

    const itemReasons = order.items.flatMap((item) =>
      (item.priceExceptionReasons ?? []).map(
        (reason) => `item:${item.variant}:${reason}`
      )
    );

    order.priceException =
      discountException || order.items.some((item) => item.priceException);

    order.priceExceptionReasons = [
      ...(discountException
        ? discountExceptionReasons.map((reason) => `order:${reason}`)
        : []),
      ...itemReasons,
    ];
  };

  // ==================== Calculate Follow-up Amounts ====================

  calculateFollowUpAmounts = (order) => {
    order.deliveredAmount = 0;
    order.returnedAmount = 0;

    for (const item of order.items) {
      order.deliveredAmount = this.sumAmount(
        order.deliveredAmount,
        this.multiplyAmount(
          item.deliveredQuantity,
          item.unitPrice,
          "المبلغ المُسلَّم"
        ),
        "المبلغ المُسلَّم"
      );

      order.returnedAmount = this.sumAmount(
        order.returnedAmount,
        this.multiplyAmount(
          item.returnedQuantity,
          item.unitPrice,
          "مبلغ الإرجاع"
        ),
        "مبلغ الإرجاع"
      );
    }
  };

  // ==================== Describe Order Edit ====================
  // Builds a human-readable before/after summary for the order-edit history
  // entry (section 10: "record the previous and updated values of relevant
  // changed fields"). Reuses the existing reason/note history fields rather
  // than introducing a new structured-diff schema.

  EDITABLE_FIELD_LABELS = {
    "customer.name": "اسم العميل",
    "customer.phone": "الهاتف الأساسي",
    "customer.secondaryPhone": "الهاتف الثانوي",
    "customer.instagramUsername": "إنستغرام",
    "customer.governorate": "المحافظة",
    "customer.city": "المدينة",
    "customer.nearestLandmark": "أقرب نقطة دالة",
    notes: "الملاحظات",
    preferredDeliveryTime: "وقت التوصيل المفضل",
    deliveryFee: "رسوم التوصيل",
    discount: "الخصم",
  };

  describeOrderEdit = (before, after) => {
    const get = (object, path) =>
      path.split(".").reduce((value, key) => value?.[key], object);

    const changes = [];

    for (const [path, label] of Object.entries(this.EDITABLE_FIELD_LABELS)) {
      const oldValue = get(before, path) ?? "";
      const newValue = get(after, path) ?? "";

      if (String(oldValue) !== String(newValue)) {
        changes.push(`${label}: «${oldValue || "—"}» ← «${newValue || "—"}»`);
      }
    }

    const beforeItems = new Map(
      before.items.map((item) => [String(item.variant), item])
    );
    const afterItems = new Map(
      after.items.map((item) => [String(item.variant), item])
    );

    for (const [variantId, item] of afterItems) {
      const previous = beforeItems.get(variantId);
      const name = item.productSnapshot?.name || item.productSnapshot?.sku || variantId;

      if (!previous) {
        changes.push(`إضافة ${name} × ${item.quantity}`);
        continue;
      }

      if (previous.quantity !== item.quantity) {
        changes.push(`كمية ${name}: ${previous.quantity} ← ${item.quantity}`);
      }

      if (previous.unitPrice !== item.unitPrice) {
        changes.push(`سعر ${name}: ${previous.unitPrice} ← ${item.unitPrice}`);
      }
    }

    for (const [variantId, item] of beforeItems) {
      if (!afterItems.has(variantId)) {
        changes.push(`إزالة ${item.productSnapshot?.name || variantId}`);
      }
    }

    return changes.join("؛ ").slice(0, 1000);
  };

  // ==================== Create Order ====================

  createOrder = async ({ user, body, key }) => {
    if (!this.canCreateOrder(user)) {
      this.fail("ليست لديك صلاحية لتنفيذ هذا الإجراء", 403);
    }

    body = input.order(body);
    key = input.key(key);

    await this.ensureIndexes();

    this.validateCustomer(body.customer);
    this.validateItems(body.items);

    const hash = this.createHash(body);

    const existing = await this.getExistingOrder(user, key, hash);

    if (existing) return existing;

    // Resolved OUTSIDE the transaction below - an external HTTP round trip
    // to Al-Waseet must never run inside a MongoDB session (Phase 4/6
    // convention, see resolveShippingSelection). Requires a region up front
    // for any Al-Waseet-supported governorate; silently stays unresolved
    // (no shipping subdocument at all) for an unsupported one like حلبجة -
    // never an invented mapping.

    const resolvedShipping = await this.resolveShippingSelection({
      governorate: body.customer.governorate,
      regionId: body.regionId,
      packageSizeId: body.packageSizeId,
    });

    try {
      return await runTransaction(async (session) => {
        // ==================== Check Existing Order ====================

        const replay = await Order.findOne({
          createdBy: user._id,
          idempotencyKey: key,
        }).session(session);

        if (replay) {
          if (replay.idempotencyHash !== hash) {
            this.fail(
              "تم استخدام مفتاح Idempotency-Key نفسه مسبقًا ببيانات مختلفة",
              409
            );
          }

          return {
            order: this.serialize(replay, user),
            replayed: true,
          };
        }

        // ==================== Resolve Customer ====================

        const customer = await customerHelper.findOrCreateCustomer({
          phone: body.customer.phone,
          name: body.customer.name,
          username: body.customer.instagramUsername,
          secondaryPhone: body.customer.secondaryPhone,
          governorate: body.customer.governorate,
          city: body.customer.city,
          nearestLandmark: body.customer.nearestLandmark,
          resolvedShipping,
          changedBy: user._id,
          session,
        });

        // ==================== Prepare Items ====================

        const orderItems = [];

        for (const item of body.items) {
          orderItems.push(
            await this.prepareOrderItem({
              item,
              session,
              user,
            })
          );
        }

        // ==================== Create Order Document ====================

        const order = new Order({
          orderNumber: this.generateOrderNumber(),
          customer: body.customer,
          customerRef: customer?._id ?? null,
          items: orderItems,
          status: "New",
          deliveryFee: body.deliveryFee ?? 0,
          discount: body.discount ?? 0,
          notes: body.notes,
          preferredDeliveryTime: body.preferredDeliveryTime ?? "unspecified",
          createdBy: user._id,
          updatedBy: user._id,
          idempotencyKey: key,
          idempotencyHash: hash,
        });

        this.applyResolvedShipping(order, resolvedShipping);
        this.calculateTotals(order, user);

        await order.save({ session });

        // ==================== Reserve Inventory ====================

        for (const item of order.items) {
          await this.reserveNewItem({ order, item, user, reason: "تم إنشاء الطلب", session });
        }

        // ==================== Recompute Customer Stats ====================

        if (customer) {
          await customerHelper.recomputeCustomerStats({ customerId: customer._id, session });
        }

        // ==================== Save Status History ====================

        await this.saveHistory({
          order,
          fromStatus: null,
          toStatus: "New",
          user,
          session,
        });

        return {
          order: this.serialize(order, user),
          replayed: false,
        };
      });
    } catch (error) {
      if (error.code === 11000) {
        const replay = await this.getExistingOrder(
          user,
          key,
          hash
        );

        if (replay) return replay;
      }

      throw error;
    }
  };

  // ==================== Update Order ====================

  updateOrder = async ({ user, id, body }) => {
    if (!this.canCreateOrder(user)) {
      this.fail("ليست لديك صلاحية لتنفيذ هذا الإجراء", 403);
    }

    body = input.order(body, true);

    // ==================== Resolve Shipping (outside the transaction) ====================
    // Mirrors createOrder: an external HTTP round trip to Al-Waseet must
    // never run inside a MongoDB session. Only touched when the request
    // actually changes something shipping-relevant - an unrelated edit
    // (e.g. notes only) never forces a region re-pick. Governorate/region/
    // package size revalidated fresh against the live (cached) lists -
    // never silently kept stale when the city actually changes.

    // Narrow: only these three actually require re-resolving the region/
    // city (governorate change invalidates the old region; an explicit
    // regionId/packageSizeId is a direct override).
    const shippingRelevantChange =
      body.customer !== undefined ||
      body.regionId !== undefined ||
      body.packageSizeId !== undefined;

    // Broader: every field that actually feeds buildAlwaseetOrderPayload
    // (customer, items, notes, deliveryFee/discount via totalAmount/COD,
    // region, package size) - the only field that never reaches Al-Waseet
    // at all is preferredDeliveryTime. Once a shipment is registered there
    // is no edit-order call implemented (flagged unverified, Phase 1), so
    // ANY of these would silently desync Sinuora's record from what
    // Al-Waseet actually has - blocked outright rather than permitted and
    // hoped for the best.

    const touchesAlwaseetPayload =
      shippingRelevantChange ||
      body.items !== undefined ||
      body.notes !== undefined ||
      body.deliveryFee !== undefined ||
      body.discount !== undefined;

    let resolvedShipping = null;

    if (touchesAlwaseetPayload) {
      const preflight = await this.getAccessibleOrder(user, id);

      if (preflight.shipping?.integrationStatus === "registered") {
        this.fail(
          "تم تسجيل الشحنة لدى شركة الوسيط بالفعل - لا يمكن تعديل بيانات قد تتعارض مع الشحنة المسجلة",
          409
        );
      }

      if (shippingRelevantChange) {
        const effectiveGovernorate =
          body.customer?.governorate ?? preflight.customer.governorate;

        const newCityId = alwaseetMapping.buildShippingMapping({
          governorate: effectiveGovernorate,
        }).cityId;

        // A real governorate/city change invalidates the previously saved
        // region - never silently keep a mismatched one. Only carried
        // over when the city is actually unchanged.
        const cityChanged = Boolean(
          body.customer !== undefined &&
            preflight.shipping?.cityId &&
            newCityId !== preflight.shipping.cityId
        );

        resolvedShipping = await this.resolveShippingSelection({
          governorate: effectiveGovernorate,
          regionId: body.regionId ?? (cityChanged ? undefined : preflight.shipping?.regionId),
          packageSizeId: body.packageSizeId ?? preflight.shipping?.packageSizeId,
        });
      }
    }

    return runTransaction(async (session) => {
      const order = await this.getAccessibleOrder(
        user,
        id,
        session
      );

      // Editable only up to Prepared - once an order has been shipped
      // ("Out For Delivery"), physical stock has already been confirmed
      // sold (dispatchOrder's SALE movement), so corrections go through the
      // return workflow instead. Re-checked fresh inside this transaction
      // on every attempt (including automatic retries after a write
      // conflict), so a concurrent edit racing an in-flight "ship" action
      // either lands before it (succeeds normally) or after it (rejected
      // here, never silently applied to an already-shipped order).
      if (!["New", "Preparing", "Scheduled", "Prepared"].includes(order.status)) {
        this.fail("لا يمكن تعديل الطلب في هذه المرحلة", 409);
      }

      // Re-checked fresh here too (not just in the preflight above) - a
      // concurrent registration racing this same edit must never be
      // silently overwritten by a shipping value resolved before it
      // happened.
      if (touchesAlwaseetPayload && order.shipping?.integrationStatus === "registered") {
        this.fail(
          "تم تسجيل الشحنة لدى شركة الوسيط بالفعل - لا يمكن تعديل بيانات قد تتعارض مع الشحنة المسجلة",
          409
        );
      }

      // Snapshot before any mutation, to describe what actually changed in
      // the history entry below (section 10).
      const before = order.toObject({ depopulate: true });

      // Full sales-team collaboration - any saler may act on any order,
      // not just the ones they created themselves (createdBy is still
      // preserved for attribution, just no longer an access gate here).
      // follow-up never reaches this branch with a match (they can't
      // create orders), so their existing restriction is unchanged.
      if (
        !this.canCreateOrder(user) &&
        String(order.createdBy) !== String(user._id)
      ) {
        this.fail("ليست لديك صلاحية لتنفيذ هذا الإجراء", 403);
      }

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
          resolvedShipping,
          changedBy: user._id,
          session,
        });

        order.customerRef = customer?._id ?? null;
      }

      // ==================== Update Notes ====================

      if (body.notes !== undefined) {
        order.notes = body.notes;
      }

      // ==================== Update Preferred Delivery Time ====================

      if (body.preferredDeliveryTime !== undefined) {
        order.preferredDeliveryTime = body.preferredDeliveryTime;
      }

      // ==================== Update Items ====================

      if (body.items !== undefined) {
        this.validateItems(body.items);

        const oldItems = [...order.items];
        const newItems = [];

        for (const item of body.items) {
          const previous = oldItems.find(
            (old) =>
              String(old.variant) === String(item.variant)
          );

          const prepared = await this.prepareOrderItem({
            item,
            previous,
            session,
            user,
          });

          const sourceChanged =
            previous &&
            (previous.reservationSource !== prepared.reservationSource ||
              String(previous.incomingBatch || "") !== String(prepared.incomingBatch || ""));

          if (!previous) {
            // ==================== Brand New Item ====================

            await this.reserveNewItem({ order, item: prepared, user, reason: "إضافة عنصر إلى الطلب", session });
          } else if (sourceChanged) {
            // ==================== Reservation Source Changed ====================
            // Release whatever the old line held (physical and/or still-
            // incoming), then reserve the new line's full quantity fresh
            // against whichever source it now resolves to.

            await this.releaseItemReservation({ order, item: previous, user, reason: "تغيير مصدر حجز العنصر", session });
            await this.reserveNewItem({ order, item: prepared, user, reason: "تغيير مصدر حجز العنصر", session });
          } else {
            const difference = item.quantity - previous.quantity;

            if (prepared.reservationSource === "physical") {
              // ==================== Physical: Reserve/Release The Delta ====================

              if (difference > 0) {
                await inventoryHelper.reserveStock({
                  variantId: item.variant,
                  quantity: difference,
                  order: order._id,
                  orderItem: prepared._id,
                  performedBy: user._id,
                  reason: "زيادة كمية الطلب",
                  session,
                });
              }

              if (difference < 0) {
                await inventoryHelper.releaseReservedStock({
                  variantId: item.variant,
                  quantity: Math.abs(difference),
                  order: order._id,
                  orderItem: prepared._id,
                  performedBy: user._id,
                  reason: "تقليل كمية الطلب",
                  session,
                });
              }
            } else if (difference > 0) {
              // ==================== Incoming: Grow The Pre-Reservation ====================

              await incomingInventory.preReserve({
                batchId: prepared.incomingBatch,
                quantity: difference,
                order: order._id,
                performedBy: user._id,
                session,
              });
            } else if (difference < 0) {
              // ==================== Incoming: Shrink, Releasing The Still- ====
              // ==================== Pre-Reserved Portion First ====================
              // Only falls through to releasing already-converted physical
              // stock once the entire still-pending (unconverted) portion
              // has been released - minimizes disruption to stock already
              // committed by a prior partial receipt.

              const shrinkBy = Math.abs(difference);
              const pendingPortion = previous.quantity - previous.physicalReservedQuantity;
              const releaseFromPending = Math.min(shrinkBy, pendingPortion);
              const releaseFromPhysical = shrinkBy - releaseFromPending;

              if (releaseFromPending > 0) {
                await incomingInventory.releasePreReservation({
                  batchId: prepared.incomingBatch,
                  quantity: releaseFromPending,
                  order: order._id,
                  performedBy: user._id,
                  session,
                });
              }

              if (releaseFromPhysical > 0) {
                await inventoryHelper.releaseReservedStock({
                  variantId: item.variant,
                  quantity: releaseFromPhysical,
                  order: order._id,
                  orderItem: prepared._id,
                  performedBy: user._id,
                  reason: "تقليل كمية الطلب",
                  session,
                });
              }
            }
          }

          newItems.push(prepared);
        }

        // ==================== Release Removed Items ====================

        for (const previous of oldItems) {
          const exists = newItems.some(
            (item) =>
              String(item.variant) ===
              String(previous.variant)
          );

          if (!exists) {
            await this.releaseItemReservation({ order, item: previous, user, reason: "إزالة عنصر من الطلب", session });
          }
        }

        order.items = newItems;
      }

      // ==================== Update Financial Amounts ====================

      if (body.deliveryFee !== undefined) {
        order.deliveryFee = body.deliveryFee;
      }

      if (body.discount !== undefined) {
        order.discount = body.discount;
      }

      // ==================== Update Shipping ====================

      if (shippingRelevantChange) {
        this.applyResolvedShipping(order, resolvedShipping);
      }

      this.calculateTotals(order, user);

      order.updatedBy = user._id;

      await order.save({ session });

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

      // ==================== Save Update History ====================

      await this.saveHistory({
        order,
        fromStatus: order.status,
        toStatus: order.status,
        user,
        reason: "تحديث الطلب",
        note: this.describeOrderEdit(before, order.toObject({ depopulate: true })),
        session,
      });

      return {
        order: this.serialize(order, user),
      };
    });
  };

  // ==================== Change Order Status ====================
  // `fromStatus` accepts either a single status or an array of allowed
  // source statuses (e.g. markPrepared now accepts New, Scheduled, or the
  // legacy Preparing). The order's ACTUAL prior status is what gets
  // recorded in history, not just whichever one the caller expected, so a
  // "Scheduled" order shipped directly still shows "Scheduled -> Prepared"
  // in the timeline rather than a misleading hardcoded value.

  changeStatus = async ({
    user,
    id,
    fromStatus,
    toStatus,
    body = {},
    changes = {},
    direction = "forward",
  }) => {
    body = input.action(body);
    const allowedFrom = Array.isArray(fromStatus) ? fromStatus : [fromStatus];

    return runTransaction(async (session) => {
      const order = await this.getAccessibleOrder(
        user,
        id,
        session
      );

      if (!allowedFrom.includes(order.status)) {
        this.fail(`يجب أن تكون حالة الطلب ${allowedFrom.join(" أو ")}`, 409);
      }

      const actualFromStatus = order.status;

      Object.assign(order, {
        status: toStatus,
        ...changes,
        updatedBy: user._id,
      });

      await order.save({ session });

      await this.saveHistory({
        order,
        fromStatus: actualFromStatus,
        toStatus,
        user,
        reason: body.reason,
        note: body.note,
        direction,
        session,
      });

      return {
        order: this.serialize(order, user),
      };
    });
  };

  // ==================== Cancel Order ====================

  cancelOrder = async ({ user, id, body = {} }) => {
    if (!this.canCreateOrder(user)) {
      this.fail("ليست لديك صلاحية لتنفيذ هذا الإجراء", 403);
    }

    body = input.action(body, true);

    return runTransaction(async (session) => {
      const order = await this.getAccessibleOrder(
        user,
        id,
        session
      );

      // ==================== Already Cancelled ====================

      if (order.status === "Cancelled") {
        return {
          order: this.serialize(order, user),
          replayed: true,
        };
      }

      if (
        !["New", "Preparing", "Scheduled", "Prepared"].includes(
          order.status
        )
      ) {
        this.fail(
          "لا يمكن إلغاء الطلب بعد شحنه",
          409
        );
      }

      // Full sales-team collaboration - any saler may act on any order,
      // not just the ones they created themselves (createdBy is still
      // preserved for attribution, just no longer an access gate here).
      // follow-up never reaches this branch with a match (they can't
      // create orders), so their existing restriction is unchanged.
      if (
        !this.canCreateOrder(user) &&
        String(order.createdBy) !== String(user._id)
      ) {
        this.fail("ليست لديك صلاحية لتنفيذ هذا الإجراء", 403);
      }

      const fromStatus = order.status;

      // ==================== Release Reserved Inventory ====================
      // Releases both the physical portion and, for an incoming-source
      // item, whatever is still only pre-reserved against its batch
      // (section 9 - "release physical stock reservations where
      // applicable" / "release incoming reservations where applicable").

      for (const item of order.items) {
        await this.releaseItemReservation({ order, item, user, reason: body.reason || "إلغاء الطلب", session });

        item.cancelledQuantity = item.quantity;
      }

      // ==================== Update Order ====================

      order.status = "Cancelled";
      order.cancelledAt = new Date();
      order.cancelledBy = user._id;
      order.updatedBy = user._id;
      order.followUpCompleted = true;

      await order.save({ session });

      // ==================== Recompute Customer Stats ====================

      if (order.customerRef) {
        await customerHelper.recomputeCustomerStats({ customerId: order.customerRef, session });
      }

      // ==================== Save Cancellation History ====================

      await this.saveHistory({
        order,
        fromStatus,
        toStatus: "Cancelled",
        user,
        reason: body.reason,
        note: body.note,
        session,
      });

      return {
        order: this.serialize(order, user),
        replayed: false,
      };
    });
  };

  // ==================== Start Preparing ====================

  startPreparing = async ({ user, id, body = {} }) => {
    if (!this.isAdmin(user)) {
      this.fail("ليست لديك صلاحية لتنفيذ هذا الإجراء", 403);
    }

    return this.changeStatus({
      user,
      id,
      fromStatus: "New",
      toStatus: "Preparing",
      body,
    });
  };

  // ==================== Mark Prepared ("Ship Order") ====================
  // Simplified workflow: a New or Scheduled order goes straight to
  // Prepared - "Preparing" only remains a valid source for orders that
  // already reached it before this status was retired (audit/back-compat,
  // section 8). This does NOT touch inventory: items were already reserved
  // at creation, and physical stock is only confirmed later at dispatch
  // (dispatchOrder) - marking "ready to ship" must not look like a
  // completed sale.

  markPrepared = async ({ user, id, body = {} }) => {
    if (!this.isAdmin(user)) {
      this.fail("ليست لديك صلاحية لتنفيذ هذا الإجراء", 403);
    }

    // Section 8 - an order cannot be prepared (and therefore cannot be
    // shipped or registered with Al-Waseet either, both of which require
    // status === "Prepared") while any item is still only pre-reserved
    // against incoming stock that hasn't physically arrived yet.
    const order = await this.getAccessibleOrder(user, id);

    if (this.hasAwaitingStock(order)) {
      this.fail(
        "لا يمكن تجهيز الطلب - توجد عناصر بانتظار وصول البضاعة قيد الوصول",
        409
      );
    }

    return this.changeStatus({
      user,
      id,
      fromStatus: ["New", "Scheduled", "Preparing"],
      toStatus: "Prepared",
      body,
      changes: {
        preparedBy: user._id,
        preparedAt: new Date(),
      },
    });
  };

  // ==================== Revert To New ====================
  // Prepared -> New: the order hasn't shipped yet - inventory was only
  // reserved at creation and never confirmed-sold, so undoing "ready to
  // ship" is a pure status/label correction with no inventory movement.

  revertToNew = async ({ user, id, body = {} }) => {
    if (!this.isAdmin(user)) {
      this.fail("ليست لديك صلاحية لتنفيذ هذا الإجراء", 403);
    }

    return this.changeStatus({
      user,
      id,
      fromStatus: "Prepared",
      toStatus: "New",
      body,
      direction: "backward",
      changes: {
        preparedBy: null,
        preparedAt: null,
      },
    });
  };

  // ==================== Schedule / Reschedule Order ====================
  // One action backs both the "Schedule" button (New -> Scheduled) and the
  // "Reschedule" button (Scheduled -> Scheduled with updated details) -
  // both just overwrite the order's current scheduling fields and record a
  // new history entry, so earlier schedule/reschedule reasons stay
  // available in the timeline even though the banner only ever shows the
  // latest one.

  scheduleOrder = async ({ user, id, body = {} }) => {
    if (!this.canCreateOrder(user)) {
      this.fail("ليست لديك صلاحية لتنفيذ هذا الإجراء", 403);
    }

    body = input.schedule(body);

    return runTransaction(async (session) => {
      const order = await this.getAccessibleOrder(user, id, session);

      if (!["New", "Scheduled"].includes(order.status)) {
        this.fail("لا يمكن جدولة الطلب في هذه المرحلة", 409);
      }

      // Full sales-team collaboration - any saler may act on any order,
      // not just the ones they created themselves (createdBy is still
      // preserved for attribution, just no longer an access gate here).
      // follow-up never reaches this branch with a match (they can't
      // create orders), so their existing restriction is unchanged.
      if (
        !this.canCreateOrder(user) &&
        String(order.createdBy) !== String(user._id)
      ) {
        this.fail("ليست لديك صلاحية لتنفيذ هذا الإجراء", 403);
      }

      const fromStatus = order.status;

      Object.assign(order, {
        status: "Scheduled",
        scheduledFor: body.scheduledFor,
        schedulingReason: body.reason,
        schedulingNote: body.note,
        scheduledBy: user._id,
        scheduledAt: new Date(),
        updatedBy: user._id,
      });

      await order.save({ session });

      await this.saveHistory({
        order,
        fromStatus,
        toStatus: "Scheduled",
        user,
        reason: body.reason,
        note: body.note,
        session,
      });

      return {
        order: this.serialize(order, user),
      };
    });
  };

  // ==================== Dispatch Order ====================

  dispatchOrder = async ({ user, id, body = {} }) => {
    if (!this.isAdmin(user)) {
      this.fail("ليست لديك صلاحية لتنفيذ هذا الإجراء", 403);
    }

    body = input.action(body);

    return runTransaction(async (session) => {
      const order = await this.getAccessibleOrder(
        user,
        id,
        session
      );

      if (order.status !== "Prepared") {
        this.fail(
          "لا يمكن شحن الطلب إلا إذا كان مجهّزًا",
          409
        );
      }

      // Re-checked here too, not just at markPrepared - a Prepared order
      // can still be edited (updateOrder allows it), and an edit that adds
      // a new incoming-sourced item would otherwise leave the order
      // "awaiting stock" while still sitting in Prepared status (section 8).
      if (this.hasAwaitingStock(order)) {
        this.fail(
          "لا يمكن شحن الطلب - توجد عناصر بانتظار وصول البضاعة قيد الوصول",
          409
        );
      }

      // ==================== Confirm Stock Out ====================

      for (const item of order.items) {
        await inventoryHelper.confirmSale({
          variantId: item.variant,
          quantity: item.quantity,
          order: order._id,
          orderItem: item._id,
          performedBy: user._id,
          reason: "شحن الطلب للتوصيل",
          session,
        });

        item.dispatchedQuantity = item.quantity;
      }

      // ==================== Update Order ====================

      order.status = "Out For Delivery";
      order.dispatchedBy = user._id;
      order.dispatchedAt = new Date();
      order.updatedBy = user._id;

      await order.save({ session });

      // ==================== Save Dispatch History ====================

      await this.saveHistory({
        order,
        fromStatus: "Prepared",
        toStatus: "Out For Delivery",
        user,
        note: body.note,
        session,
      });

      return {
        order: this.serialize(order, user),
      };
    });
  };

  // ==================== Revert To Prepared ====================
  // Out For Delivery -> Prepared: recalls an order before any delivery or
  // return was recorded against it, reversing the SALE movement made at
  // dispatch so stock and reservations land back exactly where they were
  // pre-dispatch - a new compensating transaction, never an in-place
  // overwrite of the original confirmed sale (section 7).

  revertToPrepared = async ({ user, id, body = {} }) => {
    if (!this.isAdmin(user)) {
      this.fail("ليست لديك صلاحية لتنفيذ هذا الإجراء", 403);
    }

    body = input.action(body);

    return runTransaction(async (session) => {
      const order = await this.getAccessibleOrder(user, id, session);

      if (order.status !== "Out For Delivery") {
        this.fail("لا يمكن التراجع عن الشحن إلا لطلب قيد التوصيل", 409);
      }

      // ==================== Protect Existing Returns/Deliveries ====================

      const hasReturn = await OrderReturn.exists({ order: order._id }).session(session);

      if (
        hasReturn ||
        order.items.some(
          (item) => item.deliveredQuantity > 0 || item.returnedQuantity > 0
        )
      ) {
        this.fail(
          "لا يمكن التراجع عن الشحن لوجود عمليات تسليم أو إرجاع مسجّلة على الطلب",
          409
        );
      }

      // ==================== Reverse Confirmed Sale ====================

      for (const item of order.items) {
        if (item.dispatchedQuantity > 0) {
          await inventoryHelper.reverseSale({
            variantId: item.variant,
            quantity: item.dispatchedQuantity,
            order: order._id,
            orderItem: item._id,
            performedBy: user._id,
            reason: body.reason || "التراجع عن شحن الطلب",
            session,
          });
        }

        item.dispatchedQuantity = 0;
      }

      // ==================== Update Order ====================

      order.status = "Prepared";
      order.dispatchedBy = null;
      order.dispatchedAt = null;
      order.updatedBy = user._id;

      await order.save({ session });

      // ==================== Save Revert History ====================

      await this.saveHistory({
        order,
        fromStatus: "Out For Delivery",
        toStatus: "Prepared",
        user,
        reason: body.reason,
        note: body.note,
        direction: "backward",
        session,
      });

      return {
        order: this.serialize(order, user),
      };
    });
  };

  // ==================== Deliver Order ====================

  deliverOrder = async ({ user, id, body = {} }) => {
    if (!this.isFollowUp(user)) {
      this.fail("ليست لديك صلاحية لتنفيذ هذا الإجراء", 403);
    }

    body = input.action(body);

    return runTransaction(async (session) => {
      const order = await this.getAccessibleOrder(
        user,
        id,
        session
      );

      if (
        ![
          "Out For Delivery",
          "Partially Returned",
          "Delivered",
        ].includes(order.status)
      ) {
        this.fail(
          "يجب شحن الطلب قبل التسليم",
          409
        );
      }

      // ==================== Check Pending Quantities ====================

      const pending = order.items.some(
        (item) =>
          item.dispatchedQuantity >
          item.returnedQuantity +
            item.deliveredQuantity
      );

      if (!pending) {
        return {
          order: this.serialize(order, user),
          replayed: true,
        };
      }

      const fromStatus = order.status;

      // ==================== Confirm Remaining Delivery ====================

      for (const item of order.items) {
        item.deliveredQuantity =
          item.dispatchedQuantity -
          item.returnedQuantity;
      }

      this.calculateFollowUpAmounts(order);

      // ==================== Determine Final Status ====================

      const hasReturns = order.items.some(
        (item) => item.returnedQuantity > 0
      );

      order.status = hasReturns
        ? "Partially Returned"
        : "Delivered";

      order.completedBy = user._id;
      order.completedAt = new Date();
      order.followUpCompleted = true;
      order.updatedBy = user._id;

      await order.save({ session });

      // ==================== Recompute Customer Stats ====================

      if (order.customerRef) {
        await customerHelper.recomputeCustomerStats({ customerId: order.customerRef, session });
      }

      // ==================== Save Delivery History ====================

      await this.saveHistory({
        order,
        fromStatus,
        toStatus: order.status,
        user,
        note: body.note,
        session,
      });

      return {
        order: this.serialize(order, user),
        replayed: false,
      };
    });
  };

  // ==================== Revert To Shipped ====================
  // Delivered -> Out For Delivery: a stricter, superadmin-only reversal for
  // a mis-confirmed delivery. Never touches inventory - the goods already
  // physically left the warehouse at dispatch, and reversing a delivery
  // confirmation is not evidence they are physically back (section 7); it
  // only undoes the delivered-amount/follow-up bookkeeping. Rejected
  // outright if any return already exists for this order, protecting
  // those records from a conflicting backward transition.

  revertToShipped = async ({ user, id, body = {} }) => {
    if (user?.role !== "superadmin") {
      this.fail("هذا الإجراء مخصص للمشرف العام فقط", 403);
    }

    body = input.action(body);

    return runTransaction(async (session) => {
      const order = await this.getAccessibleOrder(user, id, session);

      if (order.status !== "Delivered") {
        this.fail("لا يمكن التراجع عن التسليم إلا لطلب مُسلَّم", 409);
      }

      // ==================== Protect Existing Returns ====================

      const hasReturn = await OrderReturn.exists({ order: order._id }).session(session);

      if (hasReturn) {
        this.fail(
          "لا يمكن التراجع عن التسليم لوجود سجلات إرجاع مرتبطة بالطلب",
          409
        );
      }

      // ==================== Reset Delivery Bookkeeping ====================

      for (const item of order.items) {
        item.deliveredQuantity = 0;
      }

      this.calculateFollowUpAmounts(order);

      // ==================== Update Order ====================

      order.status = "Out For Delivery";
      order.completedBy = null;
      order.completedAt = null;
      order.followUpCompleted = false;
      order.updatedBy = user._id;

      await order.save({ session });

      // ==================== Recompute Customer Stats ====================

      if (order.customerRef) {
        await customerHelper.recomputeCustomerStats({ customerId: order.customerRef, session });
      }

      // ==================== Save Revert History ====================

      await this.saveHistory({
        order,
        fromStatus: "Delivered",
        toStatus: "Out For Delivery",
        user,
        reason: body.reason,
        note: body.note,
        direction: "backward",
        session,
      });

      return {
        order: this.serialize(order, user),
      };
    });
  };

  // ==================== Return Order Items ====================

  returnOrderItems = async ({ user, id, body, key }) => {
    if (!this.isFollowUp(user)) {
      this.fail("ليست لديك صلاحية لتنفيذ هذا الإجراء", 403);
    }

    body = input.returns(body);
    key = input.key(key);
    id = input.id(id);

    await this.ensureIndexes();

    const hash = this.createHash(body);

    // ==================== Get Existing Return ====================

    const getExistingReturn = async () => {
      const existing = await OrderReturn.findOne({
        order: id,
        idempotencyKey: key,
      });

      if (!existing) return null;

      if (existing.idempotencyHash !== hash) {
        this.fail(
          "تم استخدام مفتاح Idempotency-Key نفسه مسبقًا ببيانات مختلفة",
          409
        );
      }

      const order = await this.getAccessibleOrder(user, id);

      return {
        order: this.serialize(order, user),
        orderReturn: this.serialize(existing, user),
        replayed: true,
      };
    };

    // ==================== Check Idempotency ====================

    const replay = await getExistingReturn();

    if (replay) return replay;

    try {
      return await runTransaction(async (session) => {
        const order = await this.getAccessibleOrder(
          user,
          id,
          session
        );

        // ==================== Check Existing Return In Transaction ====================

        const existing = await OrderReturn.findOne({
          order: id,
          idempotencyKey: key,
        }).session(session);

        if (existing) {
          if (existing.idempotencyHash !== hash) {
            this.fail(
              "تم استخدام مفتاح Idempotency-Key نفسه مسبقًا ببيانات مختلفة",
              409
            );
          }

          return {
            order: this.serialize(order, user),
            orderReturn: this.serialize(existing, user),
            replayed: true,
          };
        }

        // ==================== Validate Order Status ====================

        if (
          ![
            "Out For Delivery",
            "Delivered",
            "Partially Returned",
          ].includes(order.status)
        ) {
          this.fail(
            "يجب شحن الطلب قبل إرجاعه",
            409
          );
        }

        // ==================== Validate And Classify Return Items ====================

        const returnedItems = [];
        let returnedAmount = 0;

        for (const requested of body.items) {
          const item = order.items.id(
            requested.orderItem
          );

          if (!item) {
            this.fail("عنصر الطلب غير موجود", 404);
          }

          // ==================== Calculate Returnable Quantity ====================

          const availableToReturn =
            item.dispatchedQuantity -
            item.returnedQuantity;

          if (
            !Number.isSafeInteger(requested.quantity) ||
            requested.quantity < 1 ||
            requested.quantity > availableToReturn
          ) {
            this.fail(
              "كمية الإرجاع تتجاوز الكمية المتبقية من الشحنة",
              409
            );
          }

          // ==================== Calculate Pending Quantity ====================

          const pendingQuantity =
            item.dispatchedQuantity -
            item.returnedQuantity -
            item.deliveredQuantity;

          if (pendingQuantity < 0) {
            this.fail(
              "كميات عنصر الطلب غير متوافقة",
              409
            );
          }

          // ==================== Classify Return ====================

          const preDeliveryQuantity = Math.min(
            requested.quantity,
            pendingQuantity
          );

          const postDeliveryQuantity =
            requested.quantity -
            preDeliveryQuantity;

          if (
            postDeliveryQuantity >
            item.deliveredQuantity
          ) {
            this.fail(
              "كمية الإرجاع بعد التسليم غير صالحة",
              409
            );
          }

          // ==================== Calculate Return Amount ====================

          const totalPrice = this.multiplyAmount(
            requested.quantity,
            item.unitPrice,
            "مبلغ عنصر الإرجاع"
          );

          returnedAmount = this.sumAmount(
            returnedAmount,
            totalPrice,
            "مبلغ الإرجاع"
          );

          returnedItems.push({
            orderItem: item._id,
            variant: item.variant,
            quantity: requested.quantity,
            unitPrice: item.unitPrice,
            totalPrice,
            preDeliveryQuantity,
            postDeliveryQuantity,
            restockedQuantity: body.reason === "DAMAGED" ? 0 : requested.quantity,
            quarantinedQuantity: body.reason === "DAMAGED" ? requested.quantity : 0,
          });
        }

        // ==================== Calculate Return Classification ====================

        const totalDispatched = order.items.reduce(
          (sum, item) =>
            sum + BigInt(item.dispatchedQuantity),
          0n
        );

        const previousReturns = order.items.reduce(
          (sum, item) =>
            sum + BigInt(item.returnedQuantity),
          0n
        );

        const newReturns = returnedItems.reduce(
          (sum, item) =>
            sum + BigInt(item.quantity),
          0n
        );

        const cumulativeReturns =
          previousReturns + newReturns;

        // ==================== Create Return Document ====================

        const orderReturn = new OrderReturn({
          order: order._id,
          items: returnedItems,
          type:
            cumulativeReturns === totalDispatched
              ? "FULL"
              : "PARTIAL",
          reason: body.reason,
          note: body.note,
          returnedAmount,
          processedBy: user._id,
          idempotencyKey: key,
          idempotencyHash: hash,
        });

        await orderReturn.save({ session });

        // ==================== Restore Inventory ====================

        for (const returned of returnedItems) {
          const item = order.items.id(
            returned.orderItem
          );

          const receiveReturn = body.reason === "DAMAGED" ? inventoryHelper.quarantineStock : inventoryHelper.returnStock;
          await receiveReturn({
            variantId: item.variant,
            quantity: returned.quantity,
            order: order._id,
            orderItem: item._id,
            performedBy: user._id,
            reason: body.reason,
            note: body.note,
            session,
          });

          // ==================== Update Returned Quantity ====================

          item.returnedQuantity += returned.quantity;

          // ==================== Update Net Delivered Quantity ====================

          item.deliveredQuantity -=
            returned.postDeliveryQuantity;

          // ==================== Validate Updated Quantities ====================

          if (
            item.deliveredQuantity < 0 ||
            item.deliveredQuantity +
              item.returnedQuantity >
              item.dispatchedQuantity
          ) {
            this.fail(
              "كميات الإرجاع غير متوافقة",
              409
            );
          }
        }

        // ==================== Recalculate Financial Amounts ====================

        this.calculateFollowUpAmounts(order);

        const fromStatus = order.status;

        // ==================== Update Order Status ====================

        order.status =
          cumulativeReturns === totalDispatched
            ? "Returned"
            : "Partially Returned";

        // ==================== Update Follow-up Completion ====================

        order.followUpCompleted = order.items.every(
          (item) =>
            item.deliveredQuantity +
              item.returnedQuantity ===
            item.dispatchedQuantity
        );

        if (order.followUpCompleted) {
          order.completedBy = user._id;
          order.completedAt = new Date();
        } else {
          order.completedBy = null;
          order.completedAt = null;
        }

        order.updatedBy = user._id;

        await order.save({ session });

        // ==================== Recompute Customer Stats ====================

        if (order.customerRef) {
          await customerHelper.recomputeCustomerStats({ customerId: order.customerRef, session });
        }

        // ==================== Save Return History ====================

        await this.saveHistory({
          order,
          fromStatus,
          toStatus: order.status,
          user,
          reason: body.reason,
          note: body.note,
          session,
        });

        return {
          order: this.serialize(order, user),
          orderReturn: this.serialize(
            orderReturn,
            user
          ),
          replayed: false,
        };
      });
    } catch (error) {
      // ==================== Handle Duplicate Idempotency Key ====================

      if (error.code === 11000) {
        const replay = await getExistingReturn();

        if (replay) return replay;
      }

      throw error;
    }
  };
  // ==================== Resolve Al-Waseet Shipping Selection ====================
  // Single shared resolver used by createOrder, updateOrder, and
  // setShippingLocation - never duplicated three times. Pure in the sense
  // of having no side effects on the order itself; it only reads the live
  // (cached) Al-Waseet lookups and either returns a fully-resolved shipping
  // shape or throws a clear Arabic error. Deliberately called OUTSIDE any
  // Mongo transaction by every caller - an external HTTP round trip must
  // never run inside a MongoDB session.

  resolveShippingSelection = async ({ governorate, regionId, packageSizeId }) => {
    const mapping = alwaseetMapping.buildShippingMapping({ governorate });

    if (!mapping.supported) {
      return { supported: false };
    }

    const trimmedRegionId = typeof regionId === "string" ? regionId.trim() : "";

    if (!trimmedRegionId) {
      this.fail("يجب اختيار منطقة شركة الوسيط", 422);
    }

    // Verified server-side against the live region list for this city -
    // never trusts a client-supplied region name, only a region id that
    // actually exists in Al-Waseet's own data.
    const regions = await alwaseetService.getRegions(mapping.cityId);
    const region = regions.find((r) => String(r.id) === trimmedRegionId);

    if (!region) {
      this.fail("المنطقة المحددة غير صالحة", 422);
    }

    const trimmedPackageSizeId =
      (typeof packageSizeId === "string" && packageSizeId.trim()) ||
      alwaseetMapping.DEFAULT_PACKAGE_SIZE_ID;

    const packageSizes = await alwaseetService.getPackageSizes();
    const packageSize = packageSizes.find((p) => String(p.id) === trimmedPackageSizeId);

    if (!packageSize) {
      this.fail("حجم الطرد المحدد غير صالح", 422);
    }

    return {
      supported: true,
      cityId: mapping.cityId,
      cityName: mapping.cityName,
      regionId: String(region.id),
      regionName: region.region_name,
      packageSizeId: trimmedPackageSizeId,
      packageSizeLabel: packageSize.size,
    };
  };

  // Builds the plain shipping object to assign onto an order document from
  // a resolved selection, preserving any existing registration-related
  // fields (externalOrderId, receiptUrl, etc.) that resolveShippingSelection
  // itself knows nothing about.

  applyResolvedShipping = (order, resolved) => {
    if (!resolved.supported) {
      order.shipping = undefined;
      return;
    }

    order.shipping = {
      ...(order.shipping?.toObject?.() ?? order.shipping ?? {}),
      provider: "alwaseet",
      cityId: resolved.cityId,
      cityName: resolved.cityName,
      regionId: resolved.regionId,
      regionName: resolved.regionName,
      packageSizeId: resolved.packageSizeId,
      packageSizeLabel: resolved.packageSizeLabel,
      integrationStatus: order.shipping?.integrationStatus ?? "not_registered",
    };
  };

  // ==================== Set Al-Waseet Shipping Location ====================
  // Legacy/fallback path for an order that reached Prepared without
  // shipping info already attached (e.g. created before this feature, or
  // for a governorate that only became supported later). Order creation/
  // editing now resolve this directly - see createOrder/updateOrder below.
  // Never touches status, totals, or inventory. Gated to the same roles as
  // prepare/dispatch (isAdmin) since it's shipping-prep data, not something
  // every order-creating role needs to set.

  setShippingLocation = async ({ user, id, regionId }) => {
    if (!this.isAdmin(user)) {
      this.fail("ليست لديك صلاحية لتنفيذ هذا الإجراء", 403);
    }

    const order = await this.getAccessibleOrder(user, id);

    if (order.status === "Cancelled") {
      this.fail("لا يمكن تحديد موقع الشحن لطلب ملغى", 409);
    }

    if (order.shipping?.integrationStatus === "registered") {
      this.fail("تم تسجيل الشحنة لدى شركة الوسيط بالفعل - لا يمكن تغيير موقعها", 409);
    }

    const resolved = await this.resolveShippingSelection({
      governorate: order.customer.governorate,
      regionId,
      packageSizeId: order.shipping?.packageSizeId,
    });

    if (!resolved.supported) {
      this.fail(
        `لا تدعم شركة الوسيط محافظة "${order.customer.governorate}" حاليًا`,
        422
      );
    }

    this.applyResolvedShipping(order, resolved);
    order.updatedBy = user._id;

    await order.save();

    return { order: this.serialize(order, user) };
  };

  // ==================== Check Shipping Eligibility ====================
  // Pure, reusable business-rule check - used both to gate the
  // registration endpoint and to tell the Dashboard exactly why
  // registration isn't available yet, in clear Arabic, instead of just a
  // disabled button. Works on either a live Mongoose document (called from
  // registerShipment before the atomic claim) or an already-serialized
  // plain object (called from serialize() for display).

  checkShippingEligibility = (order) => {
    const reasons = [];

    if (order.status !== "Prepared") {
      reasons.push("يجب أن تكون حالة الطلب «مجهّز» لتسجيل الشحنة");
    }

    // Same re-check as dispatchOrder above - a Prepared order edited to add
    // a new incoming-sourced item must not be registerable with Al-Waseet
    // until that item's stock actually arrives (section 8).
    if (this.hasAwaitingStock(order)) {
      reasons.push("توجد عناصر بانتظار وصول البضاعة قيد الوصول");
    }

    const mapping = alwaseetMapping.buildShippingMapping(order.customer || {});

    if (!mapping.supported) {
      reasons.push(
        `لا تدعم شركة الوسيط محافظة "${order.customer?.governorate || ""}" حاليًا`
      );
    }

    if (!mapping.normalizedMobile) {
      reasons.push("رقم الهاتف الأساسي غير صالح لإرساله إلى شركة الوسيط");
    }

    if (!order.customer?.name?.trim()) {
      reasons.push("اسم العميل مطلوب لتسجيل الشحنة");
    }

    if (!order.customer?.nearestLandmark?.trim()) {
      reasons.push("أقرب نقطة دالة مطلوبة لتسجيل الشحنة");
    }

    const shipping = order.shipping;

    if (!shipping?.regionId) {
      reasons.push("يجب تحديد منطقة شركة الوسيط أولًا");
    } else if (!shipping?.packageSizeId) {
      reasons.push("حجم الطرد غير محدد");
    }

    const integrationStatus = shipping?.integrationStatus || "not_registered";

    if (integrationStatus === "registered") {
      reasons.push("تم تسجيل الشحنة مسبقًا لدى شركة الوسيط");
    } else if (integrationStatus === "registering") {
      reasons.push("تسجيل الشحنة قيد التنفيذ حاليًا");
    } else if (integrationStatus === "pending_unconfirmed") {
      reasons.push(
        "نتيجة محاولة التسجيل السابقة غير مؤكدة - يتطلب الأمر مراجعة يدوية قبل إعادة المحاولة"
      );
    }

    return { eligible: reasons.length === 0, reasons };
  };

  // ==================== Register Shipment (Al-Waseet) ====================
  // The only place that ever calls Al-Waseet's create-order. Hard-gated by
  // an atomic DB claim (findOneAndUpdate) so two concurrent requests - or
  // two clicks of the same button - can never both proceed to the external
  // call; Al-Waseet has no documented idempotency key to fall back on
  // (verified, Phase 1/2), so this atomic flip IS the entire duplicate-
  // prevention mechanism, not a UI-level nicety. An ambiguous (timed-out)
  // result is marked "pending_unconfirmed" and left there - this function
  // never retries on its own, and a human can't retry either until
  // eligibility (above) allows it again, i.e. never while unconfirmed.

  registerShipment = async ({ user, id }) => {
    if (!this.isAdmin(user)) {
      this.fail("ليست لديك صلاحية لتنفيذ هذا الإجراء", 403);
    }

    const order = await this.getAccessibleOrder(user, id);
    const eligibility = this.checkShippingEligibility(order);

    if (!eligibility.eligible) {
      this.fail(eligibility.reasons.join("؛ "), 422);
    }

    const claimed = await Order.findOneAndUpdate(
      {
        _id: order._id,
        status: "Prepared",
        "shipping.integrationStatus": { $in: ["not_registered", "failed"] },
      },
      {
        $set: {
          "shipping.integrationStatus": "registering",
          "shipping.registeringBy": user._id,
          updatedBy: user._id,
        },
      },
      { new: true }
    );

    if (!claimed) {
      this.fail(
        "تعذّر بدء تسجيل الشحنة - قد تكون قيد التسجيل بالفعل أو مُسجَّلة مسبقًا",
        409
      );
    }

    const payload = alwaseetMapping.buildAlwaseetOrderPayload(claimed);

    try {
      const data = await alwaseetService.createOrder(payload);

      await Order.updateOne(
        { _id: claimed._id },
        {
          $set: {
            "shipping.integrationStatus": "registered",
            "shipping.externalOrderId": String(data.qr_id),
            "shipping.receiptUrl": data.qr_link || null,
            "shipping.registeredAt": new Date(),
            "shipping.registeredBy": user._id,
            "shipping.registeringBy": null,
            "shipping.lastError": { message: null, at: null },
            // Stored for reconciliation only - see order.model.js
            // providerFinancials comment. Any field Al-Waseet omits stays
            // null rather than guessed.
            "shipping.providerFinancials": {
              price: data.price ?? null,
              companyPrice: data.company_price ?? null,
              merchantPrice: data.merchant_price ?? null,
              cashFee: data.cash_fee ?? null,
              cityFees: data.city_fees ?? null,
              pickupId: data.pickup_id != null ? String(data.pickup_id) : null,
              merchantCreatedAt: data.merchant_created_at ?? null,
            },
          },
        }
      );

      await this.saveHistory({
        order: claimed,
        fromStatus: claimed.status,
        toStatus: claimed.status,
        user,
        reason: "تسجيل الشحنة لدى شركة الوسيط",
        note: `رقم شحنة شركة الوسيط: ${data.qr_id}`,
      });
    } catch (error) {
      const isAmbiguous = error.ambiguous === true;

      await Order.updateOne(
        { _id: claimed._id },
        {
          $set: {
            "shipping.integrationStatus": isAmbiguous ? "pending_unconfirmed" : "failed",
            "shipping.registeringBy": null,
            "shipping.lastError": { message: error.message, at: new Date() },
          },
        }
      );

      await this.saveHistory({
        order: claimed,
        fromStatus: claimed.status,
        toStatus: claimed.status,
        user,
        reason: isAmbiguous
          ? "تسجيل الشحنة لدى شركة الوسيط - نتيجة غير مؤكدة"
          : "فشل تسجيل الشحنة لدى شركة الوسيط",
        note: error.message,
      });

      throw error;
    }

    const fresh = await this.getAccessibleOrder(user, id);

    return { order: this.serialize(fresh, user) };
  };

  // ==================== Raw Shipping Receipt URL ====================
  // The ONLY path that ever reads the real (token-bearing) qr_link -
  // everywhere else (serialize) strips it down to a boolean `hasReceipt`.
  // Used solely by the Backend's own receipt-proxy controller.

  getRawShippingReceiptUrl = async (user, id) => {
    const order = await this.getAccessibleOrder(user, id);
    return order.shipping?.receiptUrl || null;
  };
}

// ==================== Export Helper ====================

module.exports = new OrderHelper();
