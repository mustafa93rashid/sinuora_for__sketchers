const { body, param } = require("express-validator");

const validate = require("../middlewares/validate");

// ==================== Password Validation Rules ====================

const passwordValidationRules = (fieldName = "newPassword") => {
  return body(fieldName)
    .notEmpty()
    .withMessage("كلمة المرور الجديدة مطلوبة")
    .bail()
    .isString()
    .withMessage("يجب أن تكون كلمة المرور الجديدة نصًا")
    .bail()
    .isLength({ min: 8, max: 128 })
    .withMessage("يجب أن تتكون كلمة المرور الجديدة من 8 إلى 128 حرفًا")
    .bail()
    .matches(/[a-z]/)
    .withMessage("يجب أن تحتوي كلمة المرور الجديدة على حرف صغير واحد على الأقل")
    .bail()
    .matches(/[A-Z]/)
    .withMessage("يجب أن تحتوي كلمة المرور الجديدة على حرف كبير واحد على الأقل")
    .bail()
    .matches(/\d/)
    .withMessage("يجب أن تحتوي كلمة المرور الجديدة على رقم واحد على الأقل")
    .bail()
    .matches(/[@$!%*?&#^()_\-+=]/)
    .withMessage("يجب أن تحتوي كلمة المرور الجديدة على رمز خاص واحد على الأقل");
};

// ==================== Confirm Password Validation ====================

const confirmPasswordValidation = body("confirmPassword")
  .notEmpty()
  .withMessage("تأكيد كلمة المرور مطلوب")
  .bail()
  .isString()
  .withMessage("يجب أن يكون تأكيد كلمة المرور نصًا")
  .bail()
  .custom((value, { req }) => {
    if (value !== req.body.newPassword) {
      throw new Error("تأكيد كلمة المرور غير مطابق");
    }

    return true;
  });

// ==================== Login Validation ====================

const loginValidation = [
  body("email")
    .trim()
    .notEmpty()
    .withMessage("البريد الإلكتروني مطلوب")
    .bail()
    .isEmail()
    .withMessage("يرجى إدخال عنوان بريد إلكتروني صالح")
    .normalizeEmail(),

  body("password")
    .notEmpty()
    .withMessage("كلمة المرور مطلوبة")
    .bail()
    .isString()
    .withMessage("يجب أن تكون كلمة المرور نصًا").bail().isLength({ max: 128 }),

  validate,
];

// ==================== Request Password Change Validation ====================

const requestPasswordChangeValidation = [
  body("currentPassword")
    .notEmpty()
    .withMessage("كلمة المرور الحالية مطلوبة")
    .bail()
    .isString()
    .withMessage("يجب أن تكون كلمة المرور الحالية نصًا").bail().isLength({ max: 128 }),

  validate,
];

// ==================== Verify Password Change Validation ====================

const verifyPasswordChangeValidation = [
  body("verificationCode")
    .trim()
    .notEmpty()
    .withMessage("رمز التحقق مطلوب")
    .bail()
    .matches(/^\d{6}$/)
    .withMessage("يجب أن يتكون رمز التحقق من 6 أرقام بالضبط"),

  passwordValidationRules(),

  confirmPasswordValidation,

  validate,
];

// ==================== Forgot Password Validation ====================

const forgotPasswordValidation = [
  body("email")
    .trim()
    .notEmpty()
    .withMessage("البريد الإلكتروني مطلوب")
    .bail()
    .isEmail()
    .withMessage("يرجى إدخال عنوان بريد إلكتروني صالح")
    .normalizeEmail(),

  validate,
];

// ==================== Reset Password Validation ====================

const resetPasswordValidation = [
  param("token").isHexadecimal().isLength({ min: 64, max: 64 }),
  passwordValidationRules(),

  confirmPasswordValidation,

  validate,
];

module.exports = {
  loginValidation,
  requestPasswordChangeValidation,
  verifyPasswordChangeValidation,
  forgotPasswordValidation,
  resetPasswordValidation,
};