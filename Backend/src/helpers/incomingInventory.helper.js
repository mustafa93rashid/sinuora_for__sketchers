const mongoose = require("mongoose");

const IncomingBatch = require("../models/incomingBatch.model");
const IncomingBatchHistory = require("../models/incomingBatchHistory.model");
const ProductVariant = require("../models/productVariant.model");
const InventoryTransaction = require("../models/inventoryTransaction.model");
const Order = require("../models/order.model");

const runTransaction = require("./transaction.helper");
const { lockProduct } = require("./catalog.helper");
const inventoryHelper = require("./inventory.helper");

// ==================== Incoming Inventory Helper ====================
// Manages IncomingBatch records (section 3) and pre-order reservations
// against them (section 7), kept as a separate but integrated business
// record from physical inventory (section 13) - physical stock itself is
// only ever touched through the existing inventoryHelper.moveStock
// mechanism, never duplicated here.

class IncomingInventoryHelper {
  // ==================== Error Handler ====================

  fail = (message, statusCode = 400) => {
    throw Object.assign(new Error(message), { statusCode });
  };

  // ==================== Validators ====================

  validateId = (value, field = "معرّف المورد") => {
    if (!mongoose.isValidObjectId(value)) {
      this.fail(`${field} غير صالح`);
    }

    return value;
  };

  validatePositiveInt = (value, field = "الكمية") => {
    if (!Number.isSafeInteger(value) || value < 1) {
      this.fail(`${field} يجب أن تكون عددًا صحيحًا موجبًا`);
    }

    return value;
  };

  validateDate = (value, field = "التاريخ") => {
    const date = value instanceof Date ? value : new Date(value);

    if (Number.isNaN(date.getTime())) {
      this.fail(`${field} غير صالح`);
    }

    return date;
  };

  // ==================== Snapshot ====================

  snapshot = (batch) => ({
    expectedQuantity: batch.expectedQuantity,
    receivedQuantity: batch.receivedQuantity,
    preReservedQuantity: batch.preReservedQuantity,
    cancelledQuantity: batch.cancelledQuantity,
    estimatedArrivalDate: batch.estimatedArrivalDate,
    status: batch.status,
  });

  // ==================== Record History ====================

  recordHistory = (batch, action, { before = null, after = null, changedBy, reason, note, session = null } = {}) =>
    new IncomingBatchHistory({
      batch: batch._id,
      action,
      before,
      after,
      changedBy,
      reason,
      note,
    }).save({ session });

  // ==================== Notify ====================
  // Best-effort, mirroring orderIssueHelper.notify - Socket.IO may not be
  // initialized (e.g. under test), and a missed notification must never
  // fail the underlying inventory action.

  notify = (event, payload, { toUser } = {}) => {
    try {
      const { emitToRoles, emitToUser } = require("../config/socket");

      emitToRoles(["superadmin", "manager"], event, payload);

      if (toUser) {
        emitToUser(toUser, event, payload);
      }
    } catch {
      // Notifications are best-effort.
    }
  };

  // ==================== Get Batch ====================

  getBatch = async (batchId, session = null) => {
    this.validateId(batchId, "معرّف دفعة المخزون القادم");

    const batch = await IncomingBatch.findById(batchId).session(session);

    if (!batch) {
      this.fail("دفعة المخزون القادم غير موجودة", 404);
    }

    return batch;
  };

  // ==================== Create Batch ====================

  createBatch = async (
    { variantId, expectedQuantity, estimatedArrivalDate, notes },
    { performedBy, session = null } = {},
  ) => {
    this.validateId(variantId, "معرّف صنف المنتج");
    this.validatePositiveInt(expectedQuantity, "الكمية المتوقعة");

    const arrivalDate = this.validateDate(estimatedArrivalDate, "تاريخ الوصول المتوقع");

    return runTransaction(async (activeSession) => {
      const variant = await ProductVariant.findOne({ _id: variantId, isActive: true }).session(activeSession);

      if (!variant) {
        this.fail("صنف المنتج النشط غير موجود", 404);
      }

      await lockProduct(variant.product, activeSession);

      const batch = new IncomingBatch({
        variant: variantId,
        expectedQuantity,
        estimatedArrivalDate: arrivalDate,
        notes: notes || "",
        createdBy: performedBy,
      });

      await batch.save({ session: activeSession });

      await this.recordHistory(batch, "created", {
        after: this.snapshot(batch),
        changedBy: performedBy,
        note: notes,
        session: activeSession,
      });

      batch.$session(null);

      return batch;
    }, session);
  };

  // ==================== List Batches For Variant ====================

  listBatchesForVariant = (variantId) => {
    this.validateId(variantId, "معرّف صنف المنتج");

    return IncomingBatch.find({ variant: variantId }).sort({ estimatedArrivalDate: 1, createdAt: 1 });
  };

  // ==================== Get Batch History ====================

  getBatchHistory = async (batchId) => {
    await this.getBatch(batchId);

    return IncomingBatchHistory.find({ batch: batchId })
      .populate("changedBy", "fullName email role")
      .sort({ createdAt: 1, _id: 1 });
  };

  // ==================== Update Batch ====================

  updateBatch = async (batchId, { expectedQuantity, estimatedArrivalDate, notes }, { performedBy }) => {
    let arrivalChanged = false;

    const result = await runTransaction(async (session) => {
      const batch = await this.getBatch(batchId, session);

      if (!["pending", "partially_received"].includes(batch.status)) {
        this.fail("لا يمكن تعديل دفعة تم استلامها بالكامل أو إلغاؤها", 409);
      }

      const before = this.snapshot(batch);

      if (expectedQuantity !== undefined) {
        this.validatePositiveInt(expectedQuantity, "الكمية المتوقعة");

        const committed = batch.receivedQuantity + batch.cancelledQuantity + batch.preReservedQuantity;

        if (expectedQuantity < committed) {
          this.fail(
            "لا يمكن تقليل الكمية المتوقعة إلى أقل من مجموع الكمية المستلمة والملغاة والمحجوزة مسبقًا",
            409,
          );
        }

        batch.expectedQuantity = expectedQuantity;
      }

      if (estimatedArrivalDate !== undefined) {
        const arrivalDate = this.validateDate(estimatedArrivalDate, "تاريخ الوصول المتوقع");

        arrivalChanged = +batch.estimatedArrivalDate !== +arrivalDate;
        batch.estimatedArrivalDate = arrivalDate;

        if (arrivalDate.getTime() >= Date.now()) {
          batch.overdueNotifiedAt = null;
        }
      }

      if (notes !== undefined) {
        batch.notes = notes;
      }

      batch.updatedBy = performedBy;

      await batch.save({ session });

      await this.recordHistory(batch, "updated", {
        before,
        after: this.snapshot(batch),
        changedBy: performedBy,
        note: notes,
        session,
      });

      batch.$session(null);

      return batch;
    });

    if (arrivalChanged) {
      this.notify("incoming:arrival-date-changed", {
        batchId: String(result._id),
        variantId: String(result.variant),
        estimatedArrivalDate: result.estimatedArrivalDate,
      });
    }

    return result;
  };

  // ==================== Pre-Reserve (Pre-Order) ====================
  // Atomic, concurrency-safe increment mirroring inventoryHelper's RESERVE
  // movement pattern - never allows preReservedQuantity to exceed what is
  // actually still remaining-and-unreserved on the batch (section 7:
  // "prevent concurrent overbooking").

  preReserve = async ({ batchId, quantity, order = null, performedBy, session }) => {
    this.validateId(batchId, "معرّف دفعة المخزون القادم");
    this.validatePositiveInt(quantity, "كمية الحجز المسبق");

    const batch = await IncomingBatch.findOneAndUpdate(
      {
        _id: batchId,
        status: { $in: ["pending", "partially_received"] },
        $expr: {
          $gte: [
            {
              $subtract: [
                { $subtract: ["$expectedQuantity", "$receivedQuantity"] },
                { $add: ["$cancelledQuantity", "$preReservedQuantity"] },
              ],
            },
            quantity,
          ],
        },
      },
      { $inc: { preReservedQuantity: quantity } },
      { session, returnDocument: "after" },
    );

    if (!batch) {
      this.fail("الكمية المتاحة للحجز المسبق غير كافية", 409);
    }

    await this.recordHistory(batch, "pre_reserved", {
      after: this.snapshot(batch),
      changedBy: performedBy,
      note: order ? `طلب ${order}` : undefined,
      session,
    });

    return batch;
  };

  // ==================== Release Pre-Reservation ====================

  releasePreReservation = async ({ batchId, quantity, order = null, performedBy, session }) => {
    this.validateId(batchId, "معرّف دفعة المخزون القادم");
    this.validatePositiveInt(quantity, "كمية الحجز المسبق");

    const batch = await IncomingBatch.findOneAndUpdate(
      { _id: batchId, preReservedQuantity: { $gte: quantity } },
      { $inc: { preReservedQuantity: -quantity } },
      { session, returnDocument: "after" },
    );

    if (!batch) {
      this.fail("تعذّر تحرير الحجز المسبق: الكمية المحجوزة غير كافية", 409);
    }

    await this.recordHistory(batch, "pre_reservation_released", {
      after: this.snapshot(batch),
      changedBy: performedBy,
      note: order ? `طلب ${order}` : undefined,
      session,
    });

    return batch;
  };

  // ==================== Convert Pre-Orders (FIFO) ====================
  // Called only from receiveBatch, inside the same transaction, after the
  // batch's own receivedQuantity/status have been updated in memory but
  // before the single save at the end of that call - mutates
  // `batch.preReservedQuantity` in place and returns which orders just
  // became fully/partially physically reserved (sections 6 and 8).

  convertPreOrders = async (batch, availableQuantity, { performedBy, session }) => {
    const readyOrders = [];
    const partiallyReadyOrders = [];
    let remaining = availableQuantity;

    if (remaining <= 0) {
      return { readyOrders, partiallyReadyOrders };
    }

    const orders = await Order.find({
      "items.incomingBatch": batch._id,
      status: { $ne: "Cancelled" },
    })
      .sort({ createdAt: 1, _id: 1 })
      .session(session);

    for (const order of orders) {
      if (remaining <= 0) break;

      let orderChanged = false;

      for (const item of order.items) {
        if (remaining <= 0) break;
        if (!item.incomingBatch || String(item.incomingBatch) !== String(batch._id)) continue;

        const need = item.quantity - item.physicalReservedQuantity;
        if (need <= 0) continue;

        const take = Math.min(need, remaining);

        await inventoryHelper.reserveStock({
          variantId: item.variant,
          quantity: take,
          order: order._id,
          orderItem: item._id,
          performedBy,
          reason: "تحويل حجز مسبق إلى مخزون فعلي عند استلام الدفعة",
          session,
        });

        item.physicalReservedQuantity += take;
        batch.preReservedQuantity -= take;
        remaining -= take;
        orderChanged = true;
      }

      if (!orderChanged) continue;

      await order.save({ session });

      const stillAwaiting = order.items.some((item) => item.quantity > item.physicalReservedQuantity);

      if (stillAwaiting) partiallyReadyOrders.push(order);
      else readyOrders.push(order);
    }

    return { readyOrders, partiallyReadyOrders };
  };

  // ==================== Receive Batch (Full Or Partial) ====================

  receiveBatch = async (batchId, { receivedQuantity, note, key } = {}, { performedBy }) => {
    this.validateId(batchId, "معرّف دفعة المخزون القادم");
    this.validatePositiveInt(receivedQuantity, "الكمية المستلمة");

    let readyOrders = [];
    let partiallyReadyOrders = [];
    let replayed = false;

    // ==================== Duplicate Receipt Prevention ====================
    // inventoryHelper.addStock's own idempotency guard replays transparently
    // WITHIN ITS OWN transaction whenever a matching movement already
    // committed from an earlier request - it returns the current variant
    // without throwing, so this call site can never rely on a thrown error
    // to detect that. The explicit pre-check below (same session, before
    // any batch mutation is staged) is what actually keeps the BATCH's own
    // bookkeeping (receivedQuantity, status, FIFO conversion) a true no-op
    // on a retried sequential request. A genuinely concurrent duplicate
    // (two in-flight transactions neither has committed yet) still falls
    // through to the unique-index conflict below, caught in the outer catch.

    let result;

    try {
      result = await runTransaction(async (session) => {
        const batch = await this.getBatch(batchId, session);

        if (key) {
          const existingMovement = await InventoryTransaction.findOne({
            performedBy,
            variant: batch.variant,
            type: "IN",
            idempotencyKey: key,
          }).session(session);

          if (existingMovement) {
            const variant = await ProductVariant.findById(batch.variant).session(session);
            variant.$session(null);
            batch.$session(null);
            return { batch, variant, alreadyReplayed: true };
          }
        }

        if (batch.status === "cancelled") {
          this.fail("لا يمكن استلام دفعة ملغاة", 409);
        }

        if (batch.status === "received") {
          this.fail("تم استلام هذه الدفعة بالكامل بالفعل", 409);
        }

        const remainingExpected = batch.expectedQuantity - batch.receivedQuantity - batch.cancelledQuantity;

        if (receivedQuantity > remainingExpected) {
          this.fail(`الكمية المستلمة تتجاوز الكمية المتبقية قيد الوصول (${remainingExpected})`, 409);
        }

        const before = this.snapshot(batch);

        // ==================== Increase Physical Stock ====================
        // Reuses the existing inventoryHelper.moveStock mechanism (section
        // 13) - the IN transaction it records is tagged with this batch for
        // traceability, and its own idempotency-key guard is what actually
        // prevents a duplicate stock addition on a retried request.

        const variant = await inventoryHelper.addStock({
          variantId: batch.variant,
          quantity: receivedQuantity,
          reason: "استلام دفعة مخزون قيد الوصول",
          note,
          performedBy,
          session,
          key,
          incomingBatch: batch._id,
        });

        batch.receivedQuantity += receivedQuantity;

        if (!batch.actualArrivalDate) {
          batch.actualArrivalDate = new Date();
        }

        const accounted = batch.receivedQuantity + batch.cancelledQuantity;

        batch.status = accounted >= batch.expectedQuantity ? "received" : "partially_received";
        batch.updatedBy = performedBy;

        // ==================== Convert Eligible Pre-Orders (FIFO) ====================

        const conversion = await this.convertPreOrders(batch, receivedQuantity, { performedBy, session });

        readyOrders = conversion.readyOrders;
        partiallyReadyOrders = conversion.partiallyReadyOrders;

        await batch.save({ session });

        await this.recordHistory(batch, "received", {
          before,
          after: this.snapshot(batch),
          changedBy: performedBy,
          note,
          session,
        });

        // Re-fetched instead of reusing the `variant` reference returned by
        // addStock above - that snapshot predates convertPreOrders, which
        // can further increment reservedQuantity on this same variant via
        // its own atomic update outside this in-memory object.
        const freshVariant = await ProductVariant.findById(batch.variant).session(session);

        freshVariant.$session(null);
        batch.$session(null);

        return { batch, variant: freshVariant };
      });
    } catch (error) {
      if (key && error.code === 11000) {
        result = { alreadyReplayed: true };
      } else {
        throw error;
      }
    }

    if (result?.alreadyReplayed) {
      replayed = true;

      const batch = await this.getBatch(batchId);
      const variant = await ProductVariant.findById(batch.variant);

      result = { batch, variant };
    }

    // ==================== Notifications (Best-Effort, Outside Transaction) ====================
    // Skipped on a replayed (duplicate) request - section 12: "avoid
    // duplicate notifications".

    if (!replayed) {
      this.notify("incoming:received", {
        batchId: String(result.batch._id),
        variantId: String(result.batch.variant),
        receivedQuantity,
        status: result.batch.status,
      });

      for (const order of [...readyOrders, ...partiallyReadyOrders]) {
        this.notify(
          "incoming:preorder-available",
          { orderId: String(order._id), orderNumber: order.orderNumber },
          { toUser: String(order.createdBy) },
        );
      }

      for (const order of readyOrders) {
        this.notify("order:ready-for-preparation", {
          orderId: String(order._id),
          orderNumber: order.orderNumber,
        });
      }
    }

    return { ...result, replayed };
  };

  // ==================== Cancel Batch ====================

  cancelBatch = async (batchId, { reason } = {}, { performedBy }) => {
    this.validateId(batchId, "معرّف دفعة المخزون القادم");

    return runTransaction(async (session) => {
      const batch = await this.getBatch(batchId, session);

      if (!["pending", "partially_received"].includes(batch.status)) {
        this.fail("لا يمكن إلغاء دفعة تم استلامها بالكامل أو ملغاة بالفعل", 409);
      }

      // Section 5: reducing/cancelling incoming quantity that is already
      // reserved is blocked unless those reservations are explicitly
      // released or reassigned first (through order cancellation/editing,
      // or a manual release) - never silently dropped here.
      if (batch.preReservedQuantity > 0) {
        this.fail(
          "توجد حجوزات مسبقة مرتبطة بهذه الدفعة؛ يجب تحريرها أو إعادة تخصيصها أولاً قبل الإلغاء",
          409,
        );
      }

      const remaining = batch.expectedQuantity - batch.receivedQuantity - batch.cancelledQuantity;

      if (remaining <= 0) {
        this.fail("لا توجد كمية متبقية قيد الوصول لإلغائها", 409);
      }

      const before = this.snapshot(batch);

      batch.cancelledQuantity += remaining;
      batch.status = batch.receivedQuantity > 0 ? "received" : "cancelled";
      batch.updatedBy = performedBy;

      await batch.save({ session });

      await this.recordHistory(batch, "cancelled", {
        before,
        after: this.snapshot(batch),
        changedBy: performedBy,
        reason,
        session,
      });

      batch.$session(null);

      return batch;
    });
  };

  // ==================== Attach Incoming Summary To Variant(s) ====================
  // Shared by productVariant.controller and inventory.controller - section
  // 4's "Incoming Quantity" / "Pre-Reserved Quantity" / "Available for
  // Pre-Order" / "Estimated Arrival Date" columns, merged onto one or many
  // already-loaded ProductVariant documents without duplicating this logic
  // per controller.

  EMPTY_SUMMARY = {
    incomingQuantity: 0,
    preReservedQuantity: 0,
    availableForPreOrder: 0,
    incomingBatchCount: 0,
    nearestEstimatedArrivalDate: null,
    overdueIncomingBatches: 0,
  };

  attachSummaryToVariants = async (variants) => {
    const list = Array.isArray(variants) ? variants : [variants];
    const summaries = await this.summarizeForVariants(list.map((variant) => variant._id));

    const attached = list.map((variant) => {
      const value = variant.toObject ? variant.toObject({ virtuals: true }) : variant;
      return { ...value, ...(summaries.get(String(variant._id)) || this.EMPTY_SUMMARY) };
    });

    return Array.isArray(variants) ? attached : attached[0];
  };

  // ==================== Summarize For Variants (Colors/Sizes Table) ====================

  summarizeForVariants = async (variantIds) => {
    const ids = [...new Set(variantIds.map(String))]
      .filter((id) => mongoose.isValidObjectId(id))
      .map((id) => new mongoose.Types.ObjectId(id));

    const map = new Map();

    if (!ids.length) return map;

    const rows = await IncomingBatch.aggregate([
      { $match: { variant: { $in: ids }, status: { $in: ["pending", "partially_received"] } } },
      {
        $addFields: {
          remaining: {
            $subtract: [{ $subtract: ["$expectedQuantity", "$receivedQuantity"] }, "$cancelledQuantity"],
          },
        },
      },
      {
        $group: {
          _id: "$variant",
          incomingQuantity: { $sum: "$remaining" },
          preReservedQuantity: { $sum: "$preReservedQuantity" },
          batchCount: { $sum: 1 },
          nearestArrivalDate: { $min: "$estimatedArrivalDate" },
          overdueCount: {
            $sum: { $cond: [{ $lt: ["$estimatedArrivalDate", new Date()] }, 1, 0] },
          },
        },
      },
    ]);

    for (const row of rows) {
      map.set(String(row._id), {
        incomingQuantity: row.incomingQuantity,
        preReservedQuantity: row.preReservedQuantity,
        availableForPreOrder: row.incomingQuantity - row.preReservedQuantity,
        incomingBatchCount: row.batchCount,
        nearestEstimatedArrivalDate: row.nearestArrivalDate,
        overdueIncomingBatches: row.overdueCount,
      });
    }

    return map;
  };

  // ==================== Inventory Summary (Section 10) ====================

  getInventorySummary = async (user) => {
    const canViewFinancials = ["superadmin", "manager"].includes(user?.role);

    const [physicalRows, incomingRows] = await Promise.all([
      ProductVariant.aggregate([
        { $match: { isActive: true } },
        {
          $group: {
            _id: null,
            totalPhysicalStock: { $sum: "$stockQuantity" },
            totalReservedPhysical: { $sum: "$reservedQuantity" },
          },
        },
      ]),
      IncomingBatch.aggregate([
        { $match: { status: { $in: ["pending", "partially_received"] } } },
        {
          $lookup: {
            from: ProductVariant.collection.name,
            localField: "variant",
            foreignField: "_id",
            as: "variantDoc",
          },
        },
        { $unwind: "$variantDoc" },
        {
          $lookup: {
            from: mongoose.model("Product").collection.name,
            localField: "variantDoc.product",
            foreignField: "_id",
            as: "productDoc",
          },
        },
        { $unwind: "$productDoc" },
        {
          $addFields: {
            remaining: {
              $subtract: [{ $subtract: ["$expectedQuantity", "$receivedQuantity"] }, "$cancelledQuantity"],
            },
          },
        },
        {
          $group: {
            _id: null,
            totalIncomingStock: { $sum: "$remaining" },
            totalPreReserved: { $sum: "$preReservedQuantity" },
            batchCount: { $sum: 1 },
            nearestArrivalDate: { $min: "$estimatedArrivalDate" },
            overdueBatches: {
              $sum: { $cond: [{ $lt: ["$estimatedArrivalDate", new Date()] }, 1, 0] },
            },
            expectedCostValue: { $sum: { $multiply: ["$remaining", "$productDoc.costPrice"] } },
            expectedRetailValue: { $sum: { $multiply: ["$remaining", "$productDoc.defaultSalePrice"] } },
          },
        },
      ]),
    ]);

    const physical = physicalRows[0] || { totalPhysicalStock: 0, totalReservedPhysical: 0 };

    const incoming = incomingRows[0] || {
      totalIncomingStock: 0,
      totalPreReserved: 0,
      batchCount: 0,
      nearestArrivalDate: null,
      overdueBatches: 0,
      expectedCostValue: 0,
      expectedRetailValue: 0,
    };

    const summary = {
      totalPhysicalStock: physical.totalPhysicalStock,
      totalReservedPhysical: physical.totalReservedPhysical,
      totalAvailablePhysical: physical.totalPhysicalStock - physical.totalReservedPhysical,
      totalIncomingStock: incoming.totalIncomingStock,
      totalPreReservedStock: incoming.totalPreReserved,
      totalAvailableIncomingStock: incoming.totalIncomingStock - incoming.totalPreReserved,
      incomingBatchCount: incoming.batchCount,
      nearestEstimatedArrivalDate: incoming.nearestArrivalDate,
      overdueIncomingBatches: incoming.overdueBatches,
    };

    // Section 10 - keep incoming valuations separate from realized revenue,
    // and gated by the same financial-visibility rule as product costPrice
    // (serializeProduct) and order financials (orderHelper.canViewFinancials).
    if (canViewFinancials) {
      summary.expectedIncomingCostValue = incoming.expectedCostValue;
      summary.expectedIncomingRetailValue = incoming.expectedRetailValue;
      summary.expectedIncomingGrossProfit = incoming.expectedRetailValue - incoming.expectedCostValue;
    }

    return summary;
  };

  // ==================== Overdue Sweep (Section 12) ====================
  // Called periodically from maintenance.service.js. Bounded per call like
  // maintenance.service's own processPending loop; the overdueNotifiedAt
  // guard (atomically claimed below) is what prevents the same batch from
  // notifying twice.

  sweepOverdueBatches = async () => {
    for (let count = 0; count < 50; count++) {
      const batch = await IncomingBatch.findOneAndUpdate(
        {
          status: { $in: ["pending", "partially_received"] },
          estimatedArrivalDate: { $lt: new Date() },
          overdueNotifiedAt: null,
        },
        { $set: { overdueNotifiedAt: new Date() } },
        { returnDocument: "after" },
      );

      if (!batch) break;

      this.notify("incoming:overdue", {
        batchId: String(batch._id),
        variantId: String(batch.variant),
        estimatedArrivalDate: batch.estimatedArrivalDate,
      });
    }
  };
}

// ==================== Export Helper ====================

module.exports = new IncomingInventoryHelper();
