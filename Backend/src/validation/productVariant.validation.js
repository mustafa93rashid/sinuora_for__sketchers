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
    .optional()
    .isString()
    .withMessage("يجب أن يكون رمز الصنف (SKU) نصًا")
    .bail()
    .trim()
    .isLength({
      min: 1,
      max: 100,
    })
    .withMessage(
      "يجب أن يتكون رمز الصنف (SKU) من 1 إلى 100 حرف",
    )
    .toUpperCase(),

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
    .optional()
    .isString()
    .withMessage("يجب أن يكون رمز الصنف (SKU) نصًا")
    .bail()
    .trim()
    .isLength({
      min: 1,
      max: 100,
    })
    .withMessage(
      "يجب أن يتكون رمز الصنف (SKU) من 1 إلى 100 حرف",
    )
    .toUpperCase(),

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
  updateProductVariantValidation,
  productVariantIdValidation,
  productIdValidation,
  getProductVariantsValidation,
};