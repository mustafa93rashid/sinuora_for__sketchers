const input = require("../helpers/orderInput.helper");
const { escapeRegex } = require("../helpers/search.helper");
const ProductVariant = require("../models/productVariant.model");

const InventoryTransaction = require("../models/inventoryTransaction.model");

const inventoryHelper = require("../helpers/inventory.helper");
const incomingInventory = require("../helpers/incomingInventory.helper");

const { buildPagination, buildPaginationResponse } = require("../helpers/pagination.helper");

const attachIncomingSummary = (variants) => incomingInventory.attachSummaryToVariants(variants);

// ==================== Classify Availability (Section 9/11) ====================
// Pure classification over already-computed truths - stockQuantity/
// reservedQuantity straight off the variant, incoming/pre-reserved/overdue
// off the already-attached summary. Never a second, independent
// computation of what's actually available.

const matchesAvailability = (variant, availability) => {
  const availableNow = variant.stockQuantity - variant.reservedQuantity > 0;
  const hasIncoming = variant.incomingQuantity > 0;

  switch (availability) {
    case "available_now":
      return availableNow;
    case "incoming":
      return hasIncoming;
    case "available_now_and_incoming":
      return availableNow && hasIncoming;
    case "out_of_stock":
      return variant.stockQuantity === 0;
    case "preorder":
      return variant.availableForPreOrder > 0;
    case "overdue":
      return variant.overdueIncomingBatches > 0;
    default:
      return true;
  }
};

// ==================== Inventory Controller ====================

class InventoryController {

  // ==================== Get Inventory ====================

  getInventory = async (req, res) => {
    const { page = 1, limit = 20, product, color, size, sku, isActive, lowStock, availability } = (req.validatedQuery || {});

    // ==================== Build Filter ====================

    const filter = {};

    if (product) {
      filter.product = product;
    }

    if (color) {
      filter.color = { $regex: `^${escapeRegex(color)}$`, $options: "i" };
    }

    if (size !== undefined) {
      filter.size = size;
    }

    if (sku) {
      filter.sku = { $regex: escapeRegex(sku), $options: "i" };
    }

    if (isActive !== undefined) {
      filter.isActive = isActive;
    }

    if (lowStock !== undefined) {
      filter.$expr = {
        $lte: [
          {
            $subtract: ["$stockQuantity", "$reservedQuantity"],
          },
          lowStock,
        ],
      };
    }

    // ==================== Pagination ====================

    const { skip } = buildPagination(page, limit);

    // ==================== Get Inventory ====================
    // An availability filter depends on each variant's incoming-batch
    // summary, which only exists after attaching it - so that case loads
    // every matching variant (still bounded by the other filters above),
    // classifies, filters, and paginates the result in memory instead of
    // in the query itself.

    let variants, totalVariants;

    if (availability) {
      const allMatching = await ProductVariant.find(filter)
        .populate({
          path: "product",
          select: "name modelCode brand category images primaryImageId isActive",
        })
        .sort({ createdAt: -1 });

      const withSummary = await attachIncomingSummary(allMatching);
      const filtered = withSummary.filter((v) => matchesAvailability(v, availability));

      totalVariants = filtered.length;
      variants = filtered.slice(skip, skip + limit);
    } else {
      [variants, totalVariants] = await Promise.all([
        ProductVariant.find(filter)
          .populate({
            path: "product",
            select: "name modelCode brand category images primaryImageId isActive",
          })
          .sort({ createdAt: -1 })
          .skip(skip)
          .limit(limit),

        ProductVariant.countDocuments(filter),
      ]);
    }

    // ==================== Response ====================
    // Already summarized above when an availability filter was applied -
    // never re-run against the same (by then plain, already-merged) rows.

    return res.status(200).json({
      success: true,
      message: "تم جلب المخزون بنجاح",
      results: variants.length,
      pagination: buildPaginationResponse(page, limit, totalVariants),
      data: {
        variants: availability ? variants : await attachIncomingSummary(variants),
      },
    });
  };

  // ==================== Get Variant Inventory ====================

  getVariantInventory = async (req, res) => {
    const { variantId } = req.params;

    // ==================== Get Variant ====================

    const variant = await ProductVariant.findById(variantId).populate({
      path: "product",
      select: "name modelCode brand category images primaryImageId isActive",
    });

    // ==================== Check Variant ====================

    if (!variant) {
      return res.status(404).json({
        success: false,
        message: "صنف المنتج غير موجود",
      });
    }

    // ==================== Response ====================

    return res.status(200).json({
      success: true,
      message: "تم جلب مخزون الصنف بنجاح",
      data: {
        variant: await attachIncomingSummary(variant),
      },
    });
  };

  // ==================== Get Inventory Summary (Section 10) ====================

  getInventorySummary = async (req, res) => {
    const summary = await incomingInventory.getInventorySummary(req.user);

    return res.status(200).json({
      success: true,
      message: "تم جلب ملخص المخزون بنجاح",
      data: { summary },
    });
  };

  // ==================== Incoming Batches ====================

  createIncomingBatch = async (req, res) => {
    const { variantId } = req.params;
    const { expectedQuantity, estimatedArrivalDate, notes } = req.body;

    const batch = await incomingInventory.createBatch(
      { variantId, expectedQuantity, estimatedArrivalDate, notes },
      { performedBy: req.user._id },
    );

    return res.status(201).json({
      success: true,
      message: "تمت إضافة دفعة المخزون القادم بنجاح",
      data: { batch },
    });
  };

  getIncomingBatches = async (req, res) => {
    const { variantId } = req.params;
    const batches = await incomingInventory.listBatchesForVariant(variantId);

    return res.status(200).json({
      success: true,
      message: "تم جلب دفعات المخزون القادم بنجاح",
      results: batches.length,
      data: { batches },
    });
  };

  updateIncomingBatch = async (req, res) => {
    const { batchId } = req.params;
    const { expectedQuantity, estimatedArrivalDate, notes } = req.body;

    const batch = await incomingInventory.updateBatch(
      batchId,
      { expectedQuantity, estimatedArrivalDate, notes },
      { performedBy: req.user._id },
    );

    return res.status(200).json({
      success: true,
      message: "تم تحديث دفعة المخزون القادم بنجاح",
      data: { batch },
    });
  };

  receiveIncomingBatch = async (req, res) => {
    const { batchId } = req.params;
    const { receivedQuantity, note } = req.body;

    const { batch, variant, replayed } = await incomingInventory.receiveBatch(
      batchId,
      { receivedQuantity, note, key: input.key(req.get("Idempotency-Key")) },
      { performedBy: req.user._id },
    );

    return res.status(200).json({
      success: true,
      message: "تم استلام المخزون بنجاح",
      replayed,
      data: { batch, variant },
    });
  };

  cancelIncomingBatch = async (req, res) => {
    const { batchId } = req.params;
    const { reason } = req.body;

    const batch = await incomingInventory.cancelBatch(batchId, { reason }, { performedBy: req.user._id });

    return res.status(200).json({
      success: true,
      message: "تم إلغاء دفعة المخزون القادم بنجاح",
      data: { batch },
    });
  };

  getIncomingBatchHistory = async (req, res) => {
    const { batchId } = req.params;
    const history = await incomingInventory.getBatchHistory(batchId);

    return res.status(200).json({
      success: true,
      message: "تم جلب سجل دفعة المخزون القادم بنجاح",
      results: history.length,
      data: { history },
    });
  };

  // ==================== Add Stock ====================

  addStock = async (req, res) => {
    const { variantId } = req.params;

    const { quantity, reason, note } = req.body;

    // ==================== Add Stock ====================

    const variant = await inventoryHelper.addStock({
      variantId,
      quantity,
      reason,
      note,
      performedBy: req.user._id,
      key: input.key(req.get("Idempotency-Key")),
    });

    // ==================== Populate Product ====================

    await variant.populate({
      path: "product",
      select: "name modelCode brand category images primaryImageId isActive",
    });

    // ==================== Response ====================

    return res.status(200).json({
      success: true,
      message: "تمت إضافة المخزون بنجاح",
      data: {
        variant,
      },
    });
  };

  // ==================== Adjust Stock ====================

  adjustStock = async (req, res) => {
    const { variantId } = req.params;

    const { newQuantity, reason, note } = req.body;

    // ==================== Adjust Stock ====================

    const variant = await inventoryHelper.adjustStock({
      variantId,
      newQuantity,
      reason,
      note,
      performedBy: req.user._id,
      key: input.key(req.get("Idempotency-Key")),
    });

    // ==================== Populate Product ====================

    await variant.populate({
      path: "product",
      select: "name modelCode brand category images primaryImageId isActive",
    });

    // ==================== Response ====================

    return res.status(200).json({
      success: true,
      message: "تمت تسوية المخزون بنجاح",
      data: {
        variant,
      },
    });
  };

  // ==================== Get Inventory Transactions ====================

  getInventoryTransactions = async (req, res) => {
    const { page = 1, limit = 20, variant, type, order, performedBy } = (req.validatedQuery || {});

    // ==================== Build Filter ====================

    const filter = {};

    if (variant) {
      filter.variant = Array.isArray(variant) ? { $in: variant } : variant;
    }

    if (type) {
      filter.type = type;
    }

    if (order) {
      filter.order = order;
    }

    if (performedBy) {
      filter.performedBy = performedBy;
    }

    // ==================== Pagination ====================

    const { skip } = buildPagination(page, limit);

    // ==================== Get Transactions ====================

    const [transactions, totalTransactions] = await Promise.all([
      InventoryTransaction.find(filter).select("-idempotencyKey -idempotencyHash")
        .populate({
          path: "variant",
          select: "product color size sku stockQuantity reservedQuantity imageId",
          populate: {
            path: "product",
            select: "name modelCode images primaryImageId",
          },
        })
        .populate({
          path: "performedBy",
          select: "fullName email role",
        })
        .populate({
          path: "order",
          select: "orderNumber status",
        })
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit),

      InventoryTransaction.countDocuments(filter),
    ]);

    // ==================== Response ====================

    return res.status(200).json({
      success: true,
      message: "تم جلب حركات المخزون بنجاح",
      results: transactions.length,
      pagination: buildPaginationResponse(page, limit, totalTransactions),
      data: {
        transactions,
      },
    });
  };

  // ==================== Get Variant Transactions ====================

  getVariantTransactions = async (req, res) => {
    const { variantId } = req.params;

    const { page = 1, limit = 20 } = (req.validatedQuery || {});

    // ==================== Check Variant ====================

    const variant = await ProductVariant.findById(variantId);

    if (!variant) {
      return res.status(404).json({
        success: false,
        message: "صنف المنتج غير موجود",
      });
    }

    // ==================== Pagination ====================

    const { skip } = buildPagination(page, limit);

    // ==================== Get Transactions ====================

    const [transactions, totalTransactions] = await Promise.all([
      InventoryTransaction.find({
        variant: variantId,
      }).select("-idempotencyKey -idempotencyHash")
        .populate({
          path: "performedBy",
          select: "fullName email role",
        })
        .populate({
          path: "order",
          select: "orderNumber status",
        })
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit),

      InventoryTransaction.countDocuments({
        variant: variantId,
      }).select("-idempotencyKey -idempotencyHash"),
    ]);

    // ==================== Response ====================

    return res.status(200).json({
      success: true,
      message: "تم جلب حركات مخزون الصنف بنجاح",
      results: transactions.length,
      pagination: buildPaginationResponse(page, limit, totalTransactions),
      data: {
        transactions,
      },
    });
  };
}

// ==================== Export Controller ====================
// matchesAvailability is attached directly for unit testing - it stays a
// plain internal function everywhere else in this file.

module.exports = Object.assign(new InventoryController(), { matchesAvailability });