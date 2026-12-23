// src/variantSku.migration.js
require("dotenv").config();

const mongoose = require("mongoose");
// Registers the "Product" model so Variant.find().populate("product", ...)
// below can resolve it - required even though it's never used directly,
// since this script runs standalone and nothing else registers it first.
require("./models/product.model");
const Variant = require("./models/productVariant.model");
const skuHelper = require("./helpers/sku.helper");

const MAX_SKU_ATTEMPTS = 25;
const SKU_INDEX_NAME = "sku_1";

// ==================== Generate Unique Sku ====================

const generateUniqueSku = async (modelCode, color, size, excludeId) => {
  for (let attempt = 0; attempt < MAX_SKU_ATTEMPTS; attempt++) {
    const candidate = skuHelper.buildSku(modelCode, color, size, attempt);
    const taken = await Variant.exists({ sku: candidate, _id: { $ne: excludeId } });
    if (!taken) return candidate;
  }
  throw new Error(`تعذّر توليد رمز صنف فريد للصنف ${excludeId}`);
};

// ==================== Backfill Variant Skus ====================
// Safe to run any number of times: a variant whose sku is already present,
// correctly formatted, and unique is left completely untouched. Never
// deletes or recreates a document, never touches stockQuantity,
// reservedQuantity, identityLocked, or any order/inventory reference - only
// ever sets the `sku` field on an existing one. No filter on isActive, so
// archived variants are inspected and fixed exactly like active ones.
// Covers every situation left over from before this feature existed:
//   1. Missing/null/empty sku (the field used to be optional).
//   2. A non-string or otherwise invalid value.
//   3. Inconsistent formatting (stray whitespace, lowercase) that the
//      schema's trim/uppercase setters would normalize going forward but
//      never retroactively fixed in already-stored data - normalized in
//      place, without a full regeneration, as long as that doesn't collide.
//   4. Multiple variants that happen to share the same sku (the field used
//      to have a sparse-unique index, which tolerated duplicates that were
//      never filled in, or filled in by hand inconsistently).
// The oldest variant holding a given sku keeps it; every later duplicate or
// malformed value is regenerated, so historical records on the kept one are
// never disturbed.

const backfillVariantSkus = async ({ log = console.log } = {}) => {
  const variants = await Variant.find({})
    .sort({ createdAt: 1, _id: 1 })
    .populate("product", "modelCode");

  const seen = new Set();
  let generated = 0;
  let reassigned = 0;
  let normalized = 0;
  let skipped = 0;

  for (const variant of variants) {
    const modelCode = variant.product?.modelCode;

    if (!modelCode) {
      log(`تخطّي الصنف ${variant._id}: المنتج المرتبط غير موجود`);
      skipped++;
      continue;
    }

    const raw = variant.sku;
    const normalizedSku = typeof raw === "string" ? raw.trim().toUpperCase() : "";
    const hasValidFormat = normalizedSku.length > 0 && normalizedSku.length <= 100;
    const collides = hasValidFormat && seen.has(normalizedSku);

    if (!hasValidFormat || collides) {
      const sku = await generateUniqueSku(modelCode, variant.color, variant.size, variant._id);
      variant.sku = sku;
      await variant.save();
      seen.add(sku);
      if (!hasValidFormat) generated++; else reassigned++;
      log(`${!hasValidFormat ? "تم توليد" : "تم إعادة توليد"} رمز الصنف للعنصر ${variant._id}: ${sku}`);
    } else if (normalizedSku !== raw) {
      variant.sku = normalizedSku;
      await variant.save();
      seen.add(normalizedSku);
      normalized++;
      log(`تم تطبيع تنسيق رمز الصنف للعنصر ${variant._id}: ${normalizedSku}`);
    } else {
      seen.add(raw);
    }
  }

  log(`اكتمل ترحيل بيانات رموز الأصناف: ${generated} رمز جديد، ${reassigned} رمز مكرر أُعيد توليده، ${normalized} رمز طُبِّع تنسيقه، ${skipped} صنف متخطّى، من إجمالي ${variants.length}`);

  return { total: variants.length, generated, reassigned, normalized, skipped };
};

// ==================== Verify Every Variant Has A Valid, Unique Sku ====================
// The last gate before the unique index is touched. Throws (instead of
// returning a boolean) so the caller can never accidentally proceed past it.

const verifyAllVariantSkusValid = async () => {
  const invalid = await Variant.countDocuments({
    $or: [{ sku: { $exists: false } }, { sku: null }, { sku: "" }],
  });
  if (invalid > 0) throw new Error(`لا يزال هناك ${invalid} صنف بلا رمز صالح بعد الترحيل`);

  const duplicates = await Variant.aggregate([
    { $group: { _id: "$sku", count: { $sum: 1 } } },
    { $match: { count: { $gt: 1 } } },
  ]);
  if (duplicates.length) {
    throw new Error(`لا تزال هناك رموز مكررة بعد الترحيل: ${duplicates.map((d) => d._id).join(", ")}`);
  }
};

// ==================== Replace The Sku Index ====================
// Idempotent and targeted: only ever touches the single `sku_1` index by
// name, never a blanket syncIndexes(), and never any other index on this or
// any other collection. A no-op if the index is already the desired shape.

const replaceSkuIndex = async ({ log = console.log } = {}) => {
  const indexes = await Variant.collection.indexes();
  const current = indexes.find((i) => i.name === SKU_INDEX_NAME);
  const alreadyCorrect = !!current && current.unique === true && !current.sparse;

  if (alreadyCorrect) {
    log(`الفهرس ${SKU_INDEX_NAME} مطابق للمطلوب (unique، غير sparse) مسبقًا؛ لا حاجة لإعادة إنشائه`);
    return { indexReplaced: false };
  }

  // Only safe to make the index strict once every document already
  // satisfies it - otherwise createIndex below would just fail anyway, but
  // failing loudly here with a clear message is better than a raw duplicate
  // key error from the driver.
  await verifyAllVariantSkusValid();

  if (current) {
    log(`إزالة الفهرس القديم ${SKU_INDEX_NAME}: ${JSON.stringify(current)}`);
    await Variant.collection.dropIndex(SKU_INDEX_NAME);
  }

  log(`إنشاء الفهرس ${SKU_INDEX_NAME} (unique، غير sparse)`);
  await Variant.collection.createIndex({ sku: 1 }, { unique: true, name: SKU_INDEX_NAME });

  return { indexReplaced: true };
};

// ==================== Full Migration ====================
// The single entry point: fix the data, verify it, then - and only then -
// swap the index. Safe to run any number of times.

const migrateVariantSkuIndex = async ({ log = console.log } = {}) => {
  const backfill = await backfillVariantSkus({ log });
  const index = await replaceSkuIndex({ log });
  return { ...backfill, ...index };
};

module.exports = {
  backfillVariantSkus,
  generateUniqueSku,
  verifyAllVariantSkusValid,
  replaceSkuIndex,
  migrateVariantSkuIndex,
};

if (require.main === module) {
  (async () => {
    try {
      await mongoose.connect(process.env.MONGODB_URL);
      const result = await migrateVariantSkuIndex();
      console.log("نتيجة الترحيل:", result);
    } catch (error) {
      console.error("فشل ترحيل رموز الأصناف:", error.message);
      process.exitCode = 1;
    } finally {
      await mongoose.disconnect();
    }
  })();
}
