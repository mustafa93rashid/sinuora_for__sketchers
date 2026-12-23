const Product = require("../models/product.model");
const Variant = require("../models/productVariant.model");
const Movement = require("../models/inventoryTransaction.model");
const Order = require("../models/order.model");
const runTransaction = require("./transaction.helper");
const skuHelper = require("./sku.helper");
const fail = (message, statusCode = 409) => { throw Object.assign(new Error(message), { statusCode }); };

// Pre-check-then-insert can still race, so the real authority is the unique
// index on sku: catching its duplicate-key error and retrying with the next
// -N suffix is what actually guarantees uniqueness under concurrent writes.
const MAX_SKU_ATTEMPTS = 25;
const isSkuCollision = (error, attempt) => error.code === 11000 && error.keyPattern?.sku && attempt < MAX_SKU_ATTEMPTS - 1;

// A variant image is just a stable reference to one of the parent product's
// own `images` subdocuments - never a second upload, never its own `ref`
// (there is nothing in a separate collection to populate). Falsy clears it;
// anything else must actually belong to this product's gallery.
const resolveImageId = (product, imageId) => {
  if (!imageId) return null;
  if (!product.images.id(imageId)) fail("الصورة المحددة لا تنتمي إلى هذا المنتج");
  return imageId;
};

// Every stock admission and catalog status change writes the parent document.
// Snapshot reads alone cannot prevent archiving a product during reservation.
const lockProduct = async (id, session, activeOnly = true) => {
  const product = await Product.findOneAndUpdate(
    { _id: id, ...(activeOnly && { isActive: true }) },
    { $inc: { inventoryRevision: 1 } },
    { session, returnDocument: "after" },
  );
  if (!product) fail("المنتج النشط غير موجود", 404);
  return product;
};

const setProductActive = (id, active, userId) => runTransaction(async session => {
  const product = await lockProduct(id, session, false);
  if (!active && await Variant.exists({ product: id, reservedQuantity: { $gt: 0 } }).session(session)) {
    fail("لا يمكن أرشفة منتج لديه مخزون محجوز");
  }
  product.isActive = active;
  product.updatedBy = userId;
  await product.save({ session });
  // Archiving a product used to leave its variants reporting isActive:true,
  // so inventory/variant listings filtered by isActive kept showing a
  // discontinued line as sellable. Cascade the archive down; restoring the
  // product does NOT cascade back on, since some variants may have been
  // individually archived on purpose before the product was.
  if (!active) {
    await Variant.updateMany({ product: id, isActive: true }, { $set: { isActive: false }, $inc: { __v: 1 } }).session(session);
  }
  product.$session(null);
  return product;
});

// createVariant/updateVariant lazily require inventory.helper (instead of at
// module scope) because inventory.helper already requires catalog.helper for
// lockProduct - a top-level require here would deadlock that circular import
// and leave one side holding an empty exports object.

const createVariant = async (data, { performedBy } = {}) => {
  const { quantity, imageId, incomingQuantity, estimatedArrivalDate, incomingNotes, ...fields } = data;
  let lastError;

  for (let attempt = 0; attempt < MAX_SKU_ATTEMPTS; attempt++) {
    try {
      return await runTransaction(async session => {
        const product = await lockProduct(fields.product, session);
        const sku = skuHelper.buildSku(product.modelCode, fields.color, fields.size, attempt);
        const variant = new Variant({ ...fields, sku, imageId: resolveImageId(product, imageId) });
        await variant.save({ session });
        let result = variant;
        if (quantity > 0) {
          result = await require("./inventory.helper").moveStock("IN", {
            variantId: variant._id,
            quantity,
            reason: "مخزون أولي عند إنشاء الصنف",
            performedBy,
            session,
          });
        }
        // Current and incoming stock are independent (section 2) - a batch
        // is created in the same transaction whenever an incoming quantity
        // is supplied, regardless of whether current stock was also given.
        if (incomingQuantity > 0) {
          await require("./incomingInventory.helper").createBatch(
            { variantId: variant._id, expectedQuantity: incomingQuantity, estimatedArrivalDate, notes: incomingNotes },
            { performedBy, session },
          );
        }
        result.$session(null);
        return result;
      });
    } catch (error) {
      if (isSkuCollision(error, attempt)) { lastError = error; continue; }
      throw error;
    }
  }
  throw lastError;
};

// ==================== Create Product Variants In Bulk ====================
// One color, many sizes: lets the dashboard create a whole size run for a
// color in a single atomic transaction instead of one request per size.
// Mirrors createVariant's per-attempt SKU-collision retry, but a collision
// anywhere in the batch restarts the whole batch (the transaction already
// has to roll back everything on any failure, so there is no cheaper way to
// retry only the colliding row).

const createVariantsBulk = async (data, { performedBy } = {}) => {
  const { product, color, sizes, imageId } = data;

  if (new Set(sizes.map(({ size }) => size)).size !== sizes.length) {
    fail("لا يمكن اختيار نفس المقاس أكثر من مرة في النموذج", 400);
  }

  let lastError;

  for (let attempt = 0; attempt < MAX_SKU_ATTEMPTS; attempt++) {
    try {
      return await runTransaction(async session => {
        const productDoc = await lockProduct(product, session);
        // Shared across the whole batch: every size created for this color
        // run starts out pointing at the same chosen product image.
        const resolvedImageId = resolveImageId(productDoc, imageId);

        const existing = await Variant.find({
          product,
          color,
          size: { $in: sizes.map(({ size }) => size) },
        }).session(session).select("size");

        if (existing.length) {
          fail(`المقاسات التالية مسجّلة بالفعل لهذا اللون: ${existing.map(({ size }) => size).join("، ")}`);
        }

        const created = [];
        for (const { size, quantity, incomingQuantity, estimatedArrivalDate, incomingNotes } of sizes) {
          const sku = skuHelper.buildSku(productDoc.modelCode, color, size, attempt);
          const variant = new Variant({ product, color, size, sku, imageId: resolvedImageId });
          await variant.save({ session });
          let result = variant;
          if (quantity > 0) {
            result = await require("./inventory.helper").moveStock("IN", {
              variantId: variant._id,
              quantity,
              reason: "مخزون أولي عند إنشاء الصنف",
              performedBy,
              session,
            });
          }
          if (incomingQuantity > 0) {
            await require("./incomingInventory.helper").createBatch(
              { variantId: variant._id, expectedQuantity: incomingQuantity, estimatedArrivalDate, notes: incomingNotes },
              { performedBy, session },
            );
          }
          result.$session(null);
          created.push(result);
        }
        return created;
      });
    } catch (error) {
      if (isSkuCollision(error, attempt)) { lastError = error; continue; }
      throw error;
    }
  }
  throw lastError;
};

// ==================== Variant "Used" Check ====================
// True once a variant has any footprint worth preserving: identity-locking
// stock movement, quarantine, or an order line referencing it. Shared by
// updateVariant (blocks changing color/size/sku) and deleteVariant (blocks
// permanent deletion in favor of archiving) - both need exactly the same
// definition of "this variant is no longer safe to mutate/erase its identity".

const isVariantUsed = async (variant, id, session) =>
  variant.identityLocked || variant.stockQuantity > 0 || variant.reservedQuantity > 0 ||
  variant.quarantinedQuantity > 0 || await Movement.exists({ variant: id }).session(session) ||
  await Order.exists({ "items.variant": id }).session(session);

const updateVariant = async (id, fields, { performedBy } = {}) => {
  const { quantity, expectedStockQuantity, imageId, ...identityFields } = fields;
  let lastError;

  for (let attempt = 0; attempt < MAX_SKU_ATTEMPTS; attempt++) {
    try {
      return await runTransaction(async session => {
        const variant = await Variant.findById(id).session(session);
        if (!variant) fail("صنف المنتج غير موجود", 404);
        const product = await lockProduct(variant.product, session, false);
        const changed = Object.entries(identityFields).some(([key, value]) => value !== undefined && variant[key] !== value);
        if (changed) {
          if (await isVariantUsed(variant, id, session)) fail("لا يمكن تغيير اللون أو المقاس لصنف تم استخدامه؛ أنشئ صنفًا جديدًا");
          for (const [key, value] of Object.entries(identityFields)) if (value !== undefined) variant[key] = value;
          // Color/size are what the sku encodes, so a legitimate change to
          // either regenerates it. Never reached once identityLocked (the
          // "used" check above already blocked the change), so a locked
          // variant's sku is never touched here.
          variant.sku = skuHelper.buildSku(product.modelCode, variant.color, variant.size, attempt);
        }
        // Deliberately outside the identity "used" gate above: swapping which
        // product photo represents this variant touches neither its color,
        // size, nor sku, so it stays editable for the variant's whole life,
        // identity-locked or not. Only assigned when it actually differs, so
        // a client that always resubmits the current value (e.g. untouched
        // in an edit form) never forces a save/version bump by itself.
        if (imageId !== undefined) {
          const resolved = resolveImageId(product, imageId);
          if (String(resolved || "") !== String(variant.imageId || "")) variant.imageId = resolved;
        }
        if (variant.isModified()) await variant.save({ session });
        let result = variant;
        if (quantity !== undefined && quantity !== variant.stockQuantity) {
          // The client submits the stock figure it had on screen when the edit form
          // was opened. If that no longer matches what's live right now (a sale,
          // reservation, return or another adjustment landed in the meantime),
          // reject instead of silently overwriting a stock movement we never saw.
          if (expectedStockQuantity !== undefined && expectedStockQuantity !== variant.stockQuantity) {
            fail("تم تغيير كمية المخزون منذ فتح نموذج التعديل؛ يرجى تحديث الصفحة ثم إعادة المحاولة");
          }
          result = await require("./inventory.helper").moveStock("ADJUSTMENT", {
            variantId: id,
            newQuantity: quantity,
            reason: "تعديل الكمية من صفحة المنتجات",
            performedBy,
            session,
          });
        }
        result.$session(null);
        return result;
      });
    } catch (error) {
      if (isSkuCollision(error, attempt)) { lastError = error; continue; }
      throw error;
    }
  }
  throw lastError;
};

// ==================== Resync Variant Skus For Product ====================
// Called when a product's modelCode changes - every unlocked variant's sku
// encodes the old modelCode, so it's regenerated to match. Locked variants
// (the common case once a line has any stock history) keep their original
// sku permanently, by design.

const resyncVariantSkusForProduct = (productId, modelCode) => runTransaction(async session => {
  const unlocked = await Variant.find({ product: productId, identityLocked: { $ne: true } }).session(session);

  for (const variant of unlocked) {
    for (let attempt = 0; attempt < MAX_SKU_ATTEMPTS; attempt++) {
      const candidate = skuHelper.buildSku(modelCode, variant.color, variant.size, attempt);
      if (candidate === variant.sku) break;
      if (!(await Variant.exists({ sku: candidate, _id: { $ne: variant._id } }).session(session))) {
        variant.sku = candidate;
        break;
      }
    }
    if (variant.isModified("sku")) await variant.save({ session });
  }
});

const setVariantActive = (id, active) => runTransaction(async session => {
  const variant = await Variant.findById(id).session(session);
  if (!variant) fail("صنف المنتج غير موجود", 404);
  await lockProduct(variant.product, session, active);
  const updated = await Variant.findOneAndUpdate(
    { _id: id, ...(!active && { reservedQuantity: 0 }) },
    { $set: { isActive: active }, $inc: { __v: 1 } },
    { session, returnDocument: "after" },
  );
  if (!updated) fail("لا يمكن أرشفة صنف لديه مخزون محجوز");
  updated.$session(null);
  return updated;
});

// ==================== Delete Product Variant ====================
// Permanent deletion is reserved for a variant that was never actually used
// for anything - zero stock, zero reservations, no movements, no order
// references. Anything else keeps its row (and its sku) forever and must go
// through archiving instead, so order/inventory history never dangles a
// reference at a deleted document.

const deleteVariant = (id) => runTransaction(async session => {
  const variant = await Variant.findById(id).session(session);
  if (!variant) fail("صنف المنتج غير موجود", 404);
  await lockProduct(variant.product, session, false);

  if (variant.reservedQuantity > 0) fail("لا يمكن حذف صنف لديه مخزون محجوز؛ يجب إلغاء الحجز أولاً");
  if (variant.stockQuantity > 0) fail("يجب تصفير المخزون عبر تسوية المخزون أولاً قبل حذف هذا الصنف نهائيًا");
  if (await isVariantUsed(variant, id, session)) fail("لا يمكن حذف هذا الصنف نهائيًا لوجود سجل مخزون أو طلبات سابقة له؛ استخدم خيار الأرشفة بدلاً من ذلك");

  const deleted = await Variant.findOneAndDelete(
    { _id: id, reservedQuantity: 0, stockQuantity: 0, quarantinedQuantity: 0, identityLocked: { $ne: true } },
    { session },
  );
  if (!deleted) fail("تم تغيير حالة الصنف منذ التحقق؛ يرجى إعادة التحميل والمحاولة مرة أخرى", 409);
  return deleted;
});

// ==================== Product Inventory/Financial Summary (Product Cards) ====================
// Pure - combines one product's active-variant quantity totals with its own
// (single, product-level - ProductVariant has no price fields of its own)
// costPrice/salePrice into the Products-page card's inventory + financial
// summary. Kept separate from the DB-touching aggregation below so the
// money math itself is unit-testable without a database, same pattern as
// dashboard.helper's buildGovernorateRows/buildEmployeePerformanceRows.
//
// totalIncomingQuantity is informational only here - it is never added into
// totalStockQuantity/totalPurchaseValue/totalRetailValue, which must stay
// physical-stock-only (section: "Do not include incoming quantities in
// physical stock valuations" / "Keep incoming inventory valuations separate
// from physical inventory valuations").

const buildProductInventorySummary = ({
  totalStockQuantity,
  totalReservedQuantity,
  totalIncomingQuantity,
  costPrice,
  salePrice,
}) => {
  const totalAvailableQuantity = totalStockQuantity - totalReservedQuantity;
  const totalPurchaseValue = totalStockQuantity * costPrice;
  const totalRetailValue = totalStockQuantity * salePrice;
  const expectedGrossProfit = totalRetailValue - totalPurchaseValue;
  const grossProfitMargin =
    totalRetailValue > 0
      ? Number(((expectedGrossProfit / totalRetailValue) * 100).toFixed(2))
      : 0;

  return {
    totalStockQuantity,
    totalReservedQuantity,
    totalAvailableQuantity,
    totalIncomingQuantity,
    totalPurchaseValue,
    totalRetailValue,
    expectedGrossProfit,
    grossProfitMargin,
  };
};

// DB-touching - one variant aggregation (no $unwind, grouped by product -
// avoids an N+1 query per product on the listing page) plus ONE call to
// incomingInventory.helper's own already-batched summarizeForVariants
// (lazily required - it requires catalog.helper for lockProduct, so a
// top-level require here would deadlock the circular import, same reasoning
// as createVariant/updateVariant's lazy require of inventory.helper above).
// `products` only needs to be the current page's products - never the
// whole catalog - each with _id/costPrice/defaultSalePrice.

const getInventorySummaryByProduct = async (products) => {
  const ids = products.map((p) => p._id);
  const result = new Map();

  if (!ids.length) return result;

  const rows = await Variant.aggregate([
    { $match: { product: { $in: ids }, isActive: true } },
    {
      $group: {
        _id: "$product",
        totalStockQuantity: { $sum: "$stockQuantity" },
        totalReservedQuantity: { $sum: "$reservedQuantity" },
        variantIds: { $push: "$_id" },
      },
    },
  ]);

  const byProduct = new Map(rows.map((row) => [String(row._id), row]));
  const incomingInventory = require("./incomingInventory.helper");
  const incomingSummaries = await incomingInventory.summarizeForVariants(
    rows.flatMap((row) => row.variantIds),
  );

  for (const product of products) {
    const row = byProduct.get(String(product._id));
    const totalIncomingQuantity = (row?.variantIds ?? []).reduce(
      (sum, variantId) =>
        sum + (incomingSummaries.get(String(variantId))?.incomingQuantity ?? 0),
      0,
    );

    result.set(
      String(product._id),
      buildProductInventorySummary({
        totalStockQuantity: row?.totalStockQuantity ?? 0,
        totalReservedQuantity: row?.totalReservedQuantity ?? 0,
        totalIncomingQuantity,
        costPrice: product.costPrice,
        salePrice: product.defaultSalePrice,
      }),
    );
  }

  return result;
};

module.exports = { lockProduct, setProductActive, createVariant, createVariantsBulk, updateVariant, deleteVariant, setVariantActive, resyncVariantSkusForProduct, buildProductInventorySummary, getInventorySummaryByProduct };
