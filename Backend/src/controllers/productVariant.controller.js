const catalog = require("../helpers/catalog.helper");
const incomingInventory = require("../helpers/incomingInventory.helper");
const Product = require("../models/product.model");

const ProductVariant = require("../models/productVariant.model");

// ==================== Attach Incoming Summary ====================
// Section 4 - "Incoming Quantity", "Pre-Reserved Quantity", "Available for
// Pre-Order" and "Estimated Arrival Date" columns, derived from
// IncomingBatch records rather than stored on the variant itself.

const attachIncomingSummary = (variants) => incomingInventory.attachSummaryToVariants(variants);

const { buildPagination, buildPaginationResponse } = require("../helpers/pagination.helper");

const { escapeRegex } = require("../helpers/search.helper");

// ==================== Product Variant Controller ====================

class ProductVariantController {

  // ==================== Create Product Variant ====================

  createProductVariant = async (req, res) => {
    const { product, color, size, quantity, imageId, incomingQuantity, estimatedArrivalDate, incomingNotes } = req.body;
    const variant = await catalog.createVariant(
      { product, color, size, quantity, imageId, incomingQuantity, estimatedArrivalDate, incomingNotes },
      { performedBy: req.user._id },
    );
    await variant.populate("product", "name modelCode brand category images primaryImageId isActive");
    return res.status(201).json({ success: true, data: { variant: await attachIncomingSummary(variant) } });
  };

  // ==================== Create Product Variants In Bulk ====================

  createProductVariantsBulk = async (req, res) => {
    const { product, color, sizes, imageId } = req.body;
    const variants = await catalog.createVariantsBulk(
      {
        product,
        color,
        sizes: sizes.map(({ size, quantity, incomingQuantity, estimatedArrivalDate, incomingNotes }) => ({
          size,
          quantity: quantity ?? 0,
          incomingQuantity: incomingQuantity ?? 0,
          estimatedArrivalDate,
          incomingNotes,
        })),
        imageId,
      },
      { performedBy: req.user._id },
    );
    await ProductVariant.populate(variants, { path: "product", select: "name modelCode brand category images primaryImageId isActive" });
    return res.status(201).json({ success: true, message: "تم إنشاء الأصناف بنجاح", data: { variants: await attachIncomingSummary(variants) } });
  };

  // ==================== Get Product Variants ====================

  getProductVariants = async (req, res) => {
    const { page = 1, limit = 20, product, color, size, sku, isActive } = (req.validatedQuery || {});

    // ==================== Build Filter ====================

    const filter = {};

    if (product) {
      filter.product = product;
    }

    if (color) {
      filter.color = {
        $regex: `^${escapeRegex(color)}$`,
        $options: "i",
      };
    }

    if (size !== undefined) {
      filter.size = size;
    }

    if (sku) {
      filter.sku = {
        $regex: escapeRegex(sku),
        $options: "i",
      };
    }

    if (isActive !== undefined) {
      filter.isActive = isActive;
    }

    // ==================== Pagination ====================

    const { skip } = buildPagination(page, limit);

    // ==================== Get Variants ====================

    const [variants, totalVariants] = await Promise.all([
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

    // ==================== Response ====================

    return res.status(200).json({
      success: true,
      message: "تم جلب أصناف المنتج بنجاح",
      results: variants.length,
      pagination: buildPaginationResponse(page, limit, totalVariants),
      data: {
        variants: await attachIncomingSummary(variants),
      },
    });
  };

  // ==================== Get Variants By Product ====================

  getVariantsByProduct = async (req, res) => {
    const { productId } = req.params;

    const product = await Product.findById(productId);

    if (!product) {
      return res.status(404).json({
        success: false,
        message: "المنتج غير موجود",
      });
    }

    const variants = await ProductVariant.find({
      product: productId,
    })
      .populate({
        path: "product",
        select: "name modelCode brand category images primaryImageId isActive",
      })
      .sort({
        color: 1,
        size: 1,
      });


    return res.status(200).json({
      success: true,
      message: "تم جلب أصناف المنتج بنجاح",
      results: variants.length,
      data: {
        variants: await attachIncomingSummary(variants),
      },
    });
  };

  // ==================== Get Product Variant By Id ====================

  getProductVariantById = async (req, res) => {
    const { id } = req.params;

    const variant = await ProductVariant.findById(id).populate({
      path: "product",
      select: "name modelCode brand category images primaryImageId isActive",
    });

    if (!variant) {
      return res.status(404).json({
        success: false,
        message: "صنف المنتج غير موجود",
      });
    }

    return res.status(200).json({
      success: true,
      message: "تم جلب صنف المنتج بنجاح",
      data: {
        variant: await attachIncomingSummary(variant),
      },
    });
  };

  // ==================== Update Product Variant ====================

  updateProductVariant = async (req, res) => {
    const { color, size, quantity, expectedStockQuantity, imageId } = req.body;
    const variant = await catalog.updateVariant(
      req.params.id,
      { color, size, quantity, expectedStockQuantity, imageId },
      { performedBy: req.user._id },
    );
    await variant.populate("product", "name modelCode brand category images primaryImageId isActive");
    return res.json({ success: true, data: { variant: await attachIncomingSummary(variant) } });
  };

  // ==================== Delete Product Variant ====================

  deleteProductVariant = async (req, res) => {
    const variant = await catalog.deleteVariant(req.params.id);
    return res.json({ success: true, message: "تم حذف الصنف نهائيًا", data: { variant } });
  };

  // ==================== Archive Product Variant ====================

  archiveProductVariant = async (req, res) => {
    const variant = await catalog.setVariantActive(req.params.id, false);
    return res.json({ success: true, data: { variant } });
  };

  // ==================== Restore Product Variant ====================

  restoreProductVariant = async (req, res) => {
    const variant = await catalog.setVariantActive(req.params.id, true);
    return res.json({ success: true, data: { variant } });
  };
}

module.exports = new ProductVariantController();