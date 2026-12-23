const {
  body,
  param,
  query,
} = require("express-validator");
const handleValidationErrors = require("../middlewares/validate");

// ==================== Inventory Transaction Types ====================

const INVENTORY_TRANSACTION_TYPES = [
  "IN",
  "RESERVE",
  "RELEASE_RESERVE",
  "SALE",
  "RETURN",
  "QUARANTINE_RETURN",
  "ADJUSTMENT",
];

// ==================== Add Stock Validation ====================

const addStockValidation = [
  param("variantId")
    .isMongoId()
    .withMessage(
      "معرّف صنف المنتج غير صالح",
    ),

  body("quantity")
    .exists()
    .withMessage("الكمية مطلوبة")
    .bail()
    .isInt({
      min: 1,
    })
    .withMessage(
      "يجب أن تكون الكمية عددًا صحيحًا موجبًا",
    )
    .toInt(),

  body("reason")
    .exists({
      checkFalsy: true,
    })
    .withMessage("السبب مطلوب")
    .bail()
    .isString()
    .withMessage(
      "يجب أن يكون السبب نصًا",
    )
    .bail()
    .trim()
    .isLength({
      min: 2,
      max: 500,
    })
    .withMessage(
      "يجب أن يتكون السبب من 2 إلى 500 حرف",
    ),

  body("note")
    .optional()
    .isString()
    .withMessage(
      "يجب أن تكون الملاحظة نصًا",
    )
    .bail()
    .trim()
    .isLength({
      max: 1000,
    })
    .withMessage(
      "يجب ألا تتجاوز الملاحظة 1000 حرف",
    ),

  handleValidationErrors,
];

// ==================== Adjust Stock Validation ====================

const adjustStockValidation = [
  param("variantId")
    .isMongoId()
    .withMessage(
      "معرّف صنف المنتج غير صالح",
    ),

  body("newQuantity")
    .exists()
    .withMessage(
      "الكمية الجديدة مطلوبة",
    )
    .bail()
    .isInt({
      min: 0,
    })
    .withMessage(
      "يجب أن تكون الكمية الجديدة 0 أو أكبر",
    )
    .toInt(),

  body("reason")
    .exists({
      checkFalsy: true,
    })
    .withMessage("السبب مطلوب")
    .bail()
    .isString()
    .withMessage(
      "يجب أن يكون السبب نصًا",
    )
    .bail()
    .trim()
    .isLength({
      min: 2,
      max: 500,
    })
    .withMessage(
      "يجب أن يتكون السبب من 2 إلى 500 حرف",
    ),

  body("note")
    .optional()
    .isString()
    .withMessage(
      "يجب أن تكون الملاحظة نصًا",
    )
    .bail()
    .trim()
    .isLength({
      max: 1000,
    })
    .withMessage(
      "يجب ألا تتجاوز الملاحظة 1000 حرف",
    ),

  handleValidationErrors,
];

// ==================== Variant Inventory Validation ====================

const variantInventoryValidation = [
  param("variantId")
    .isMongoId()
    .withMessage(
      "معرّف صنف المنتج غير صالح",
    ),

  handleValidationErrors,
];

// ==================== Get Inventory Validation ====================

const getInventoryValidation = [
  query("page")
    .optional()
    .isInt({
      min: 1,
      max: 1000000,
    })
    .withMessage(
      "يجب أن يكون رقم الصفحة عددًا صحيحًا موجبًا",
    )
    .toInt(),

  query("limit")
    .optional()
    .isInt({
      min: 1,
      max: 100,
    })
    .withMessage(
      "يجب أن يكون الحد بين 1 و100",
    )
    .toInt(),

  query("product")
    .optional()
    .isMongoId()
    .withMessage(
      "معرّف المنتج غير صالح",
    ),

  query("color")
    .optional()
    .isString()
    .withMessage(
      "يجب أن يكون اللون نصًا",
    )
    .trim().isLength({ max: 150 }),

  query("size")
    .optional()
    .isFloat()
    .withMessage(
      "يجب أن يكون المقاس رقمًا",
    )
    .toFloat(),

  query("sku")
    .optional()
    .isString()
    .withMessage(
      "يجب أن يكون رمز الصنف (SKU) نصًا",
    )
    .trim().isLength({ max: 100 }),

  query("isActive")
    .optional()
    .isBoolean()
    .withMessage(
      "يجب أن تكون قيمة isActive إما true أو false",
    )
    .toBoolean(),

  query("lowStock")
    .optional()
    .isInt({
      min: 0,
    })
    .withMessage(
      "يجب أن تكون قيمة المخزون المنخفض 0 أو أكبر",
    )
    .toInt(),

  query("availability")
    .optional()
    .isIn(["available_now", "incoming", "available_now_and_incoming", "out_of_stock", "preorder", "overdue"])
    .withMessage(
      "قيمة فلتر التوفر غير صالحة",
    ),

  handleValidationErrors,
];

// ==================== Get Inventory Transactions Validation ====================

const getInventoryTransactionsValidation = [
  query("page")
    .optional()
    .isInt({
      min: 1,
      max: 1000000,
    })
    .withMessage(
      "يجب أن يكون رقم الصفحة عددًا صحيحًا موجبًا",
    )
    .toInt(),

  query("limit")
    .optional()
    .isInt({
      min: 1,
      max: 100,
    })
    .withMessage(
      "يجب أن يكون الحد بين 1 و100",
    )
    .toInt(),

  query("variant")
    .optional()
    .custom((value) => {
      const values = Array.isArray(value) ? value : [value];

      if (!values.length || !values.every((v) => /^[0-9a-fA-F]{24}$/.test(v))) {
        throw new Error("معرّف صنف المنتج غير صالح");
      }

      return true;
    }),

  query("type")
    .optional()
    .isIn(
      INVENTORY_TRANSACTION_TYPES,
    )
    .withMessage(
      "نوع حركة المخزون غير صالح",
    ),

  query("order")
    .optional()
    .isMongoId()
    .withMessage(
      "معرّف الطلب غير صالح",
    ),

  query("performedBy")
    .optional()
    .isMongoId()
    .withMessage(
      "معرّف المستخدم غير صالح",
    ),

  handleValidationErrors,
];

// ==================== Get Variant Transactions Validation ====================

const getVariantTransactionsValidation = [
  param("variantId")
    .isMongoId()
    .withMessage(
      "معرّف صنف المنتج غير صالح",
    ),

  query("page")
    .optional()
    .isInt({
      min: 1,
      max: 1000000,
    })
    .withMessage(
      "يجب أن يكون رقم الصفحة عددًا صحيحًا موجبًا",
    )
    .toInt(),

  query("limit")
    .optional()
    .isInt({
      min: 1,
      max: 100,
    })
    .withMessage(
      "يجب أن يكون الحد بين 1 و100",
    )
    .toInt(),

  handleValidationErrors,
];

// ==================== Export ====================

module.exports = {
  addStockValidation,
  adjustStockValidation,
  variantInventoryValidation,
  getInventoryValidation,
  getInventoryTransactionsValidation,
  getVariantTransactionsValidation,
};