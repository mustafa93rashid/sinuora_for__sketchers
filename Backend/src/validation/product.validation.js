const {
  body,
  param,
  query,
} = require("express-validator");
const handleValidationErrors = require("../middlewares/validate");

// ==================== Create Product Validation ====================

const createProductValidation = [
  body("name")
    .exists({ checkFalsy: true })
    .withMessage("اسم المنتج مطلوب")
    .bail()
    .isString()
    .withMessage(
      "يجب أن يكون اسم المنتج نصًا",
    )
    .bail()
    .trim()
    .isLength({
      min: 2,
      max: 150,
    })
    .withMessage(
      "يجب أن يتكون اسم المنتج من 2 إلى 150 حرفًا",
    ),

  body("modelCode")
    .exists({ checkFalsy: true })
    .withMessage("رمز الموديل مطلوب")
    .bail()
    .isString()
    .withMessage(
      "يجب أن يكون رمز الموديل نصًا",
    )
    .bail()
    .trim()
    .isLength({
      min: 1,
      max: 100,
    })
    .withMessage(
      "يجب ألا يتجاوز رمز الموديل 100 حرف",
    ),

  body("description")
    .optional()
    .isString()
    .withMessage(
      "يجب أن يكون الوصف نصًا",
    )
    .bail()
    .trim()
    .isLength({
      max: 2000,
    })
    .withMessage(
      "يجب ألا يتجاوز الوصف 2000 حرف",
    ),

  body("brand")
    .optional()
    .isString()
    .withMessage("يجب أن تكون العلامة التجارية نصًا")
    .bail()
    .trim()
    .isLength({
      max: 100,
    })
    .withMessage(
      "يجب ألا تتجاوز العلامة التجارية 100 حرف",
    ),

  body("category")
    .optional()
    .isString()
    .withMessage(
      "يجب أن تكون الفئة نصًا",
    )
    .bail()
    .trim()
    .isLength({
      max: 100,
    })
    .withMessage(
      "يجب ألا تتجاوز الفئة 100 حرف",
    ),

  body("costPrice")
    .optional()
    .isInt({ min: 0, max: Number.MAX_SAFE_INTEGER })
    .withMessage(
      "يجب أن تكون تكلفة المنتج 0 أو أكبر",
    )
    .toInt(),

  body("defaultSalePrice")
    .optional()
    .isInt({ min: 0, max: Number.MAX_SAFE_INTEGER })
    .withMessage(
      "يجب أن يكون سعر البيع 0 أو أكبر",
    )
    .toInt(),

  body("primaryImageIndex")
    .optional()
    .isInt({ min: 0 })
    .withMessage(
      "انديكس الصورة الرئيسية غير صالح",
    )
    .toInt(),

  handleValidationErrors,
];

// ==================== Update Product Validation ====================

const updateProductValidation = [
  param("id")
    .isMongoId()
    .withMessage("معرّف المنتج غير صالح"),

  body("name")
    .optional()
    .isString()
    .withMessage(
      "يجب أن يكون اسم المنتج نصًا",
    )
    .bail()
    .trim()
    .isLength({
      min: 2,
      max: 150,
    })
    .withMessage(
      "يجب أن يتكون اسم المنتج من 2 إلى 150 حرفًا",
    ),

  body("modelCode")
    .optional()
    .isString()
    .withMessage(
      "يجب أن يكون رمز الموديل نصًا",
    )
    .bail()
    .trim()
    .notEmpty()
    .withMessage(
      "رمز الموديل لا يمكن أن يكون فارغًا",
    )
    .bail()
    .isLength({
      max: 100,
    })
    .withMessage(
      "يجب ألا يتجاوز رمز الموديل 100 حرف",
    ),

  body("description")
    .optional()
    .isString()
    .withMessage(
      "يجب أن يكون الوصف نصًا",
    )
    .bail()
    .trim()
    .isLength({
      max: 2000,
    })
    .withMessage(
      "يجب ألا يتجاوز الوصف 2000 حرف",
    ),

  body("brand")
    .optional()
    .isString()
    .withMessage("يجب أن تكون العلامة التجارية نصًا")
    .bail()
    .trim()
    .isLength({
      max: 100,
    })
    .withMessage(
      "يجب ألا تتجاوز العلامة التجارية 100 حرف",
    ),

  body("category")
    .optional()
    .isString()
    .withMessage(
      "يجب أن تكون الفئة نصًا",
    )
    .bail()
    .trim()
    .isLength({
      max: 100,
    })
    .withMessage(
      "يجب ألا تتجاوز الفئة 100 حرف",
    ),

  body("costPrice")
    .optional()
    .isInt({ min: 0, max: Number.MAX_SAFE_INTEGER })
    .withMessage(
      "يجب أن تكون تكلفة المنتج 0 أو أكبر",
    )
    .toInt(),

  body("defaultSalePrice")
    .optional()
    .isInt({ min: 0, max: Number.MAX_SAFE_INTEGER })
    .withMessage(
      "يجب أن يكون سعر البيع 0 أو أكبر",
    )
    .toInt(),

  body("isActive").custom(value => { if (value !== undefined) throw new Error("استخدم الأرشفة أو الاستعادة لتغيير حالة المنتج"); return true; }),

  body("primaryImageId")
    .optional()
    .isMongoId()
    .withMessage(
      "معرّف الصورة الرئيسية غير صالح",
    ),

  body("primaryImageIndex")
    .optional()
    .isInt({ min: 0 })
    .withMessage(
      "انديكس الصورة الرئيسية غير صالح",
    )
    .toInt(),

  handleValidationErrors,
];

// ==================== Product Id Validation ====================

const productIdValidation = [
  param("id")
    .isMongoId()
    .withMessage("معرّف المنتج غير صالح"),

  handleValidationErrors,
];

// ==================== Product Image Validation ====================

const productImageValidation = [
  param("id")
    .isMongoId()
    .withMessage("معرّف المنتج غير صالح"),

  param("imageId")
    .isMongoId()
    .withMessage("معرّف صورة المنتج غير صالح"),

  handleValidationErrors,
];

// ==================== Get Products Validation ====================

const getProductsValidation = [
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

  query("search")
    .optional()
    .isString()
    .withMessage(
      "يجب أن يكون البحث نصًا",
    )
    .trim().isLength({ max: 150 }),

  query("brand")
    .optional()
    .isString()
    .withMessage("يجب أن تكون العلامة التجارية نصًا")
    .trim().isLength({ max: 150 }),

  query("category")
    .optional()
    .isString()
    .withMessage(
      "يجب أن تكون الفئة نصًا",
    )
    .trim().isLength({ max: 150 }),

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
  createProductValidation,
  updateProductValidation,
  productIdValidation,
  productImageValidation,
  getProductsValidation,
};