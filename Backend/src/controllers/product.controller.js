const catalog = require("../helpers/catalog.helper");
const { serializeProduct } = require("../helpers/serialization.helper");
const Product = require("../models/product.model");
const ProductVariant = require("../models/productVariant.model");

const { buildPagination, buildPaginationResponse } = require("../helpers/pagination.helper");
const { buildSearchFilter, escapeRegex } = require("../helpers/search.helper");

const { uploadImages, saveWithImages } = require("../services/cloudinary.service");

class ProductController {
  // ==================== Apply Primary Image Selection ====================
  // primaryImageIndex picks among the files just uploaded in this request
  // (they have no client-known id before upload). primaryImageId picks an
  // already-existing image by its stable id. Leaving both unset keeps
  // whatever primary the product already has - the model's pre-save hook
  // covers the rest (defaulting, orphan cleanup).

  applyPrimaryImageSelection = (product, newImages, body) => {
    if (body.primaryImageIndex !== undefined) {
      const picked = newImages[body.primaryImageIndex];

      if (!picked)
        throw Object.assign(new Error("انديكس الصورة الرئيسية غير صالح"), { statusCode: 400 });

      product.primaryImageId = picked._id;
    } else if (body.primaryImageId !== undefined) {
      if (!product.images.id(body.primaryImageId))
        throw Object.assign(new Error("الصورة الرئيسية المحددة غير موجودة لهذا المنتج"), { statusCode: 400 });

      product.primaryImageId = body.primaryImageId;
    }
  };

  // ==================== Create Product ====================

  createProduct = async (req, res) => {
    const { name, modelCode, description, brand, category, costPrice, defaultSalePrice } = req.body;

    const normalizedModelCode = modelCode.toUpperCase();

    const existingProduct = await Product.findOne({ modelCode: normalizedModelCode });

    if (existingProduct)
      return res.status(409).json({
        success: false,
        message: `رمز موديل المنتج ${normalizedModelCode} مستخدم مسبقًا`
      });

    const product = new Product({ name, modelCode: normalizedModelCode, description, brand, category, costPrice, defaultSalePrice, createdBy: req.user._id });
    await product.validate();
    const images = await uploadImages(req.files);
    product.images = images;
    // product.images (not the plain `images` array) holds the cast
    // subdocuments that actually have a generated _id.
    this.applyPrimaryImageSelection(product, product.images, req.body);
    await saveWithImages(product, images);

    await product.populate({
      path: "createdBy",
      select: "fullName role"
    });

    return res.status(201).json({
      success: true,
      message: `تم إنشاء المنتج ${product.name} بنجاح`,
      data: { product: serializeProduct(product, req.user) }
    });
  };

  // ==================== Get Products ====================

  getProducts = async (req, res) => {
    const { page = 1, limit = 20, search, brand, category, isActive } = (req.validatedQuery || {});

    const filter = {
      ...buildSearchFilter(search, ["name", "modelCode"])
    };

    if (brand)
      filter.brand = {
        $regex: `^${escapeRegex(brand)}$`,
        $options: "i"
      };

    if (category)
      filter.category = {
        $regex: `^${escapeRegex(category)}$`,
        $options: "i"
      };

    if (isActive !== undefined)
      filter.isActive = isActive;

    const { skip } = buildPagination(page, limit);

    const [products, totalProducts] = await Promise.all([
      Product.find(filter)
        .populate("createdBy", "fullName role")
        .populate("updatedBy", "fullName role")
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit),

      Product.countDocuments(filter)
    ]);

    // Product cards' inventory/financial summary - one batched aggregation
    // for this page's products only (never the whole catalog). The
    // aggregate purchase/retail/profit/margin figures are superadmin/
    // manager-only (same gate serializeProduct already applies to
    // costPrice) - explicitly hidden from Sales Employees and every other
    // non-admin role, unlike the per-product defaultSalePrice shown
    // directly on the card, which stays visible to everyone. Quantities
    // (stock/reserved/available/incoming) are never restricted.
    const canViewFinancialSummary = ["superadmin", "manager"].includes(req.user?.role);
    const summariesByProduct = await catalog.getInventorySummaryByProduct(products);

    const serialized = products.map((product) => {
      const { totalPurchaseValue, totalRetailValue, expectedGrossProfit, grossProfitMargin, ...summary } =
        summariesByProduct.get(String(product._id)) || {};

      return {
        ...serializeProduct(product, req.user),
        inventorySummary: canViewFinancialSummary
          ? { ...summary, totalPurchaseValue, totalRetailValue, expectedGrossProfit, grossProfitMargin }
          : summary,
      };
    });

    return res.status(200).json({
      success: true,
      message: "تم جلب المنتجات بنجاح",
      results: products.length,
      pagination: buildPaginationResponse(page, limit, totalProducts),
      data: { products: serialized }
    });
  };

  // ==================== Get Product By Id ====================

  getProductById = async (req, res) => {
    const product = await Product.findById(req.params.id)
      .populate("createdBy", "fullName role")
      .populate("updatedBy", "fullName role");

    if (!product)
      return res.status(404).json({
        success: false,
        message: `المنتج ${req.params.id} غير موجود`
      });

    const variants = await ProductVariant.find({
      product: product._id
    }).sort({
      color: 1,
      size: 1
    });

    return res.status(200).json({
      success: true,
      message: `تم جلب المنتج ${product.name} بنجاح`,
      data: {
        product: serializeProduct(product, req.user),
        // Incoming Inventory feature, section 4 - the Colors/Sizes table on
        // the product detail page needs each variant's incoming/pre-
        // reserved/available-for-pre-order figures alongside its physical
        // stock, derived from IncomingBatch records.
        variants: await require("../helpers/incomingInventory.helper").attachSummaryToVariants(variants)
      }
    });
  };

  // ==================== Update Product ====================

  updateProduct = async (req, res) => {
    const { id } = req.params;

    const {
      name,
      modelCode,
      description,
      brand,
      category,
      costPrice,
      defaultSalePrice,
      isActive
    } = req.body;

    const product = await Product.findById(id);

    if (!product)
      return res.status(404).json({
        success: false,
        message: `المنتج ${id} غير موجود`
      });

    let modelCodeChanged = false;

    if (modelCode !== undefined) {
      const normalizedModelCode = modelCode.toUpperCase();

      const existingProduct = await Product.findOne({
        _id: { $ne: id },
        modelCode: normalizedModelCode
      });

      if (existingProduct)
        return res.status(409).json({
          success: false,
          message: `رمز موديل المنتج ${normalizedModelCode} مستخدم مسبقًا`
        });

      modelCodeChanged = normalizedModelCode !== product.modelCode;
      product.modelCode = normalizedModelCode;
    }

    if (name !== undefined)
      product.name = name;

    if (description !== undefined)
      product.description = description;

    if (brand !== undefined)
      product.brand = brand;

    if (category !== undefined)
      product.category = category;

    if (costPrice !== undefined)
      product.costPrice = costPrice;

    if (defaultSalePrice !== undefined)
      product.defaultSalePrice = defaultSalePrice;

    if (isActive !== undefined) throw Object.assign(new Error("استخدم الأرشفة أو الاستعادة"), { statusCode: 400 });

    await product.validate();
    const images = await uploadImages(req.files);
    const previousCount = product.images.length;
    product.images.push(...images);
    // Same reasoning as createProduct: look up by index among the cast
    // subdocuments that were just appended, not the pre-cast plain objects.
    this.applyPrimaryImageSelection(product, product.images.slice(previousCount), req.body);
    product.updatedBy = req.user._id;
    await saveWithImages(product, images);

    // The sku encodes modelCode, so every variant that isn't identityLocked
    // yet needs its sku regenerated to match. Locked variants keep theirs.
    if (modelCodeChanged) await catalog.resyncVariantSkusForProduct(product._id, product.modelCode);

    await product.populate([
      {
        path: "createdBy",
        select: "fullName role"
      },
      {
        path: "updatedBy",
        select: "fullName role"
      }
    ]);

    return res.status(200).json({
      success: true,
      message: `تم تحديث المنتج ${product.name} بنجاح`,
      data: { product: serializeProduct(product, req.user) }
    });
  };

  // ==================== Delete Product Image ====================

  deleteProductImage = async (req, res) => {
    const { id, imageId } = req.params;

    const product = await Product.findById(id);

    if (!product)
      return res.status(404).json({
        success: false,
        message: `المنتج ${id} غير موجود`
      });

    const image = product.images.id(imageId);

    if (!image)
      return res.status(404).json({
        success: false,
        message: "صورة المنتج غير موجودة"
      });

    const removedPublicId = image.publicId;

    product.images.pull(imageId);

    product.updatedBy = req.user._id;

    // A deleted image can still be referenced by any number of variants -
    // clear those references atomically with the deletion itself, so nothing
    // is ever left pointing at a photo that no longer exists. The variant
    // simply falls back to the product's primary image on display.
    await saveWithImages(product, [], [removedPublicId], (session) =>
      ProductVariant.updateMany(
        { product: product._id, imageId },
        { $set: { imageId: null } },
        { session },
      ),
    );

    return res.status(200).json({
      success: true,
      message: "تم حذف صورة المنتج بنجاح",
      data: {
        images: product.images,
        primaryImageId: product.primaryImageId
      }
    });
  };

  // ==================== Archive Product ====================

  archiveProduct = async (req, res) => {
    const product = await catalog.setProductActive(req.params.id, false, req.user._id);
    return res.json({ success: true, message: "تمت أرشفة المنتج", data: { product: serializeProduct(product, req.user) } });
  };

  // ==================== Restore Product ====================

  restoreProduct = async (req, res) => {
    const product = await catalog.setProductActive(req.params.id, true, req.user._id);
    return res.json({ success: true, message: "تمت استعادة المنتج", data: { product: serializeProduct(product, req.user) } });
  };
}

module.exports = new ProductController();