const { body, param } = require("express-validator");
const handleValidationErrors = require("../middlewares/validate");

// ==================== Create Incoming Batch Validation ====================

const createIncomingBatchValidation = [
  param("variantId").isMongoId().withMessage("معرّف صنف المنتج غير صالح"),

  body("expectedQuantity")
    .exists()
    .withMessage("الكمية المتوقعة مطلوبة")
    .bail()
    .isInt({ min: 1 })
    .withMessage("يجب أن تكون الكمية المتوقعة عددًا صحيحًا موجبًا")
    .toInt(),

  body("estimatedArrivalDate")
    .exists({ checkFalsy: true })
    .withMessage("تاريخ الوصول المتوقع مطلوب")
    .bail()
    .isISO8601()
    .withMessage("تاريخ الوصول المتوقع غير صالح")
    .toDate(),

  body("notes")
    .optional()
    .isString()
    .withMessage("يجب أن تكون الملاحظات نصًا")
    .bail()
    .trim()
    .isLength({ max: 1000 })
    .withMessage("يجب ألا تتجاوز الملاحظات 1000 حرف"),

  handleValidationErrors,
];

// ==================== Update Incoming Batch Validation ====================

const updateIncomingBatchValidation = [
  param("batchId").isMongoId().withMessage("معرّف دفعة المخزون القادم غير صالح"),

  body("expectedQuantity")
    .optional()
    .isInt({ min: 1 })
    .withMessage("يجب أن تكون الكمية المتوقعة عددًا صحيحًا موجبًا")
    .toInt(),

  body("estimatedArrivalDate")
    .optional()
    .isISO8601()
    .withMessage("تاريخ الوصول المتوقع غير صالح")
    .toDate(),

  body("notes")
    .optional()
    .isString()
    .withMessage("يجب أن تكون الملاحظات نصًا")
    .bail()
    .trim()
    .isLength({ max: 1000 })
    .withMessage("يجب ألا تتجاوز الملاحظات 1000 حرف"),

  handleValidationErrors,
];

// ==================== Receive Incoming Batch Validation ====================

const receiveIncomingBatchValidation = [
  param("batchId").isMongoId().withMessage("معرّف دفعة المخزون القادم غير صالح"),

  body("receivedQuantity")
    .exists()
    .withMessage("الكمية المستلمة مطلوبة")
    .bail()
    .isInt({ min: 1 })
    .withMessage("يجب أن تكون الكمية المستلمة عددًا صحيحًا موجبًا")
    .toInt(),

  body("note")
    .optional()
    .isString()
    .withMessage("يجب أن تكون الملاحظة نصًا")
    .bail()
    .trim()
    .isLength({ max: 1000 })
    .withMessage("يجب ألا تتجاوز الملاحظة 1000 حرف"),

  handleValidationErrors,
];

// ==================== Cancel Incoming Batch Validation ====================

const cancelIncomingBatchValidation = [
  param("batchId").isMongoId().withMessage("معرّف دفعة المخزون القادم غير صالح"),

  body("reason")
    .exists({ checkFalsy: true })
    .withMessage("سبب الإلغاء مطلوب")
    .bail()
    .isString()
    .withMessage("يجب أن يكون السبب نصًا")
    .bail()
    .trim()
    .isLength({ min: 2, max: 500 })
    .withMessage("يجب أن يتكون السبب من 2 إلى 500 حرف"),

  handleValidationErrors,
];

// ==================== Id Validations ====================

const incomingBatchIdValidation = [
  param("batchId").isMongoId().withMessage("معرّف دفعة المخزون القادم غير صالح"),
  handleValidationErrors,
];

const variantIdValidation = [
  param("variantId").isMongoId().withMessage("معرّف صنف المنتج غير صالح"),
  handleValidationErrors,
];

module.exports = {
  createIncomingBatchValidation,
  updateIncomingBatchValidation,
  receiveIncomingBatchValidation,
  cancelIncomingBatchValidation,
  incomingBatchIdValidation,
  variantIdValidation,
};
