const {
  body,
  param,
  query,
} = require("express-validator");
const { PRODUCT_SIZES } = require("../config/productSizes");
const handleValidationErrors = require("../middlewares/validate");

// ==================== Create Product Variant Validation ====================

const createProductVariantValidation = [
  body("product")
    .exists({ checkFalsy: true })
    .withMessage("المنتج مطلوب")
    .bail()
    .isMongoId()
    .withMessage("معرّف المنتج غير صالح"),

  body("color")
    .exists({ checkFalsy: true })
    .withMessage("اللون مطلوب")
    .bail()
    .isString()
    .withMessage("يجب أن يكون اللون نصًا")
    .bail()
    .trim()
    .isLength({
      min: 1,
      max: 50,
    })
    .withMessage(
      "يجب ألا يتجاوز اللون 50 حرفًا",
    ),

  body("size")
    .exists()
    .withMessage("المقاس مطلوب")
    .bail()
    .isFloat()
    .withMessage("يجب أن يكون المقاس رقمًا")
    .bail()
    .toFloat()
    .custom((value) => {
      if (!PRODUCT_SIZES.includes(value)) {
        throw new Error(
          "مقاس المنتج غير صالح",
        );
      }

      return true;
    }),

  body("sku")
    .not()
    .exists()
    .withMessage(
      "رمز الصنف (SKU) يُنشأ تلقائيًا ولا يمكن تحديده يدويًا",
    ),

  body("quantity")
    .optional()
    .isInt({
      min: 0,
    })
    .withMessage(
      "يجب أن تكون الكمية عددًا صحيحًا غير سالب",
    )
    .toInt(),

  body("imageId")
    .custom((value) => {
      if (value === undefined || value === null || value === "") return true;

      if (!/^[0-9a-fA-F]{24}$/.test(value)) {
        throw new Error("معرّف الصورة غير صالح");
      }

      return true;
    }),

  // ==================== Incoming Inventory (Section 2) ====================

  body("incomingQuantity")
    .optional()
    .isInt({ min: 0 })
    .withMessage("يجب أن تكون الكمية القادمة عددًا صحيحًا غير سالب")
    .toInt(),

  body("estimatedArrivalDate")
    .if(body("incomingQuantity").custom((value) => Number(value) > 0))
    .exists({ checkFalsy: true })
    .withMessage("تاريخ الوصول المتوقع مطلوب عند إضافة كمية قادمة")
    .bail()
    .isISO8601()
    .withMessage("تاريخ الوصول المتوقع غير صالح")
    .toDate(),

  body("incomingNotes")
    .optional()
    .isString()
    .withMessage("يجب أن تكون ملاحظات الشحنة القادمة نصًا")
    .bail()
    .trim()
    .isLength({ max: 1000 })
    .withMessage("يجب ألا تتجاوز ملاحظات الشحنة القادمة 1000 حرف"),

  handleValidationErrors,
];

// ==================== Create Product Variants In Bulk Validation ====================

const createProductVariantsBulkValidation = [
  body("product")
    .exists({ checkFalsy: true })
    .withMessage("المنتج مطلوب")
    .bail()
    .isMongoId()
    .withMessage("معرّف المنتج غير صالح"),

  body("color")
    .exists({ checkFalsy: true })
    .withMessage("اللون مطلوب")
    .bail()
    .isString()
    .withMessage("يجب أن يكون اللون نصًا")
    .bail()
    .trim()
    .isLength({
      min: 1,
      max: 50,
    })
    .withMessage(
      "يجب ألا يتجاوز اللون 50 حرفًا",
    ),

  body("sizes")
    .isArray({ min: 1 })
    .withMessage("يجب إضافة مقاس واحد على الأقل"),

  body("sizes.*.size")
    .exists()
    .withMessage("المقاس مطلوب")
    .bail()
    .isFloat()
    .withMessage("يجب أن يكون المقاس رقمًا")
    .bail()
    .toFloat()
    .custom((value) => {
      if (!PRODUCT_SIZES.includes(value)) {
        throw new Error(
          "مقاس المنتج غير صالح",
        );
      }

      return true;
    }),

  body("sizes.*.quantity")
    .optional()
    .isInt({
      min: 0,
    })
    .withMessage(
      "يجب أن تكون الكمية عددًا صحيحًا غير سالب",
    )
    .toInt(),

  // ==================== Incoming Inventory (Section 2) ====================

  body("sizes.*.incomingQuantity")
    .optional()
    .isInt({ min: 0 })
    .withMessage("يجب أن تكون الكمية القادمة عددًا صحيحًا غير سالب")
    .toInt(),

  body("sizes.*.estimatedArrivalDate")
    .optional()
    .isISO8601()
    .withMessage("تاريخ الوصول المتوقع غير صالح")
    .toDate(),

  body("sizes.*.incomingNotes")
    .optional()
    .isString()
    .withMessage("يجب أن تكون ملاحظات الشحنة القادمة نصًا")
    .bail()
    .trim()
    .isLength({ max: 1000 })
    .withMessage("يجب ألا تتجاوز ملاحظات الشحنة القادمة 1000 حرف"),

  body("sizes")
    .custom((sizes) => {
      for (const entry of sizes) {
        if (Number(entry?.incomingQuantity) > 0 && !entry?.estimatedArrivalDate) {
          throw new Error("تاريخ الوصول المتوقع مطلوب عند إضافة كمية قادمة لأي مقاس");
        }
      }

      return true;
    }),

  body("sizes")
    .custom((sizes) => {
      const seen = new Set();

      for (const entry of sizes) {
        const key = String(entry?.size);

        if (seen.has(key)) {
          throw new Error(
            "لا يمكن اختيار نفس المقاس أكثر من مرة في النموذج",
          );
        }

        seen.add(key);
      }

      return true;
    }),

  body("imageId")
    .custom((value) => {
      if (value === undefined || value === null || value === "") return true;

      if (!/^[0-9a-fA-F]{24}$/.test(value)) {
        throw new Error("معرّف الصورة غير صالح");
      }

      return true;
    }),

  handleValidationErrors,
];

// ==================== Update Product Variant Validation ====================

const updateProductVariantValidation = [
  param("id")
    .isMongoId()
    .withMessage("معرّف صنف المنتج غير صالح"),

  body("color")
    .optional()
    .isString()
    .withMessage("يجب أن يكون اللون نصًا")
    .bail()
    .trim()
    .notEmpty()
    .withMessage("اللون لا يمكن أن يكون فارغًا")
    .bail()
    .isLength({
      max: 50,
    })
    .withMessage(
      "يجب ألا يتجاوز اللون 50 حرفًا",
    ),

  body("size")
    .optional()
    .isFloat()
    .withMessage("يجب أن يكون المقاس رقمًا")
    .bail()
    .toFloat()
    .custom((value) => {
      if (!PRODUCT_SIZES.includes(value)) {
        throw new Error(
          "مقاس المنتج غير صالح",
        );
      }

      return true;
    }),

  body("sku")
    .not()
    .exists()
    .withMessage(
      "رمز الصنف (SKU) يُنشأ تلقائيًا ولا يمكن تعديله يدويًا",
    ),

  body("quantity")
    .optional()
    .isInt({
      min: 0,
    })
    .withMessage(
      "يجب أن تكون الكمية عددًا صحيحًا غير سالب",
    )
    .toInt(),

  body("expectedStockQuantity")
    .optional()
    .isInt({
      min: 0,
    })
    .withMessage(
      "قيمة كمية المخزون المتوقعة غير صالحة",
    )
    .toInt(),

  body("imageId")
    .custom((value) => {
      if (value === undefined || value === null || value === "") return true;

      if (!/^[0-9a-fA-F]{24}$/.test(value)) {
        throw new Error("معرّف الصورة غير صالح");
      }

      return true;
    }),

  handleValidationErrors,
];

// ==================== Product Variant Id Validation ====================

const productVariantIdValidation = [
  param("id")
    .isMongoId()
    .withMessage("معرّف صنف المنتج غير صالح"),

  handleValidationErrors,
];

// ==================== Product Id Validation ====================

const productIdValidation = [
  param("productId")
    .isMongoId()
    .withMessage("معرّف المنتج غير صالح"),

  handleValidationErrors,
];

// ==================== Get Product Variants Validation ====================

const getProductVariantsValidation = [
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
    .withMessage("معرّف المنتج غير صالح"),

  query("color")
    .optional()
    .isString()
    .withMessage("يجب أن يكون اللون نصًا")
    .trim().isLength({ max: 150 }),

  query("size")
    .optional()
    .isFloat()
    .withMessage("يجب أن يكون المقاس رقمًا")
    .bail()
    .toFloat()
    .custom((value) => {
      if (!PRODUCT_SIZES.includes(value)) {
        throw new Error(
          "مقاس المنتج غير صالح",
        );
      }

      return true;
    }),

  query("sku")
    .optional()
    .isString()
    .withMessage("يجب أن يكون رمز الصنف (SKU) نصًا")
    .trim().isLength({ max: 100 }),

  query("isActive")
    .optional()
    .isBoolean()
    .withMessage(
      "يجب أن تكون قيمة isActive إما true أو false",
    )
    .toBoolean(),

  handleValidationErrors,
];

// ==================== Export ====================

module.exports = {
  createProductVariantValidation,
  createProductVariantsBulkValidation,
  updateProductVariantValidation,
  productVariantIdValidation,
  productIdValidation,
  getProductVariantsValidation,
};