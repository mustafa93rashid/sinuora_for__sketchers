const {
  body,
  param,
  query,
} = require("express-validator");

const validate = require("../middlewares/validate");

// ==================== Allowed User Roles ====================

const allowedRoles = [
        "superadmin",
        "manager",
        "saler",
        "follow-up",
];

// ==================== Update Profile Validation ====================

const updateProfileValidation = [
  body("fullName")
    .optional()
    .trim()
    .notEmpty()
    .withMessage(
      "الاسم الكامل لا يمكن أن يكون فارغًا",
    )
    .bail()
    .isLength({
      min: 3,
      max: 100,
    })
    .withMessage(
      "يجب أن يتكون الاسم الكامل من 3 إلى 100 حرف",
    ),

  // Email is intentionally NOT editable through this endpoint — changing it
  // requires verifying ownership of the new address first (see
  // requestEmailChangeValidation/verifyEmailChangeValidation below). This
  // guard is what actually closes the unverified-email-change gap: without
  // it, a client could still silently write `email` here even though the
  // dedicated flow exists.
  body("email").custom((value) => {
    if (value !== undefined) {
      throw new Error(
        "تغيير البريد الإلكتروني يتطلب تحققًا. استخدم مسار تغيير البريد الإلكتروني المخصص.",
      );
    }

    return true;
  }),

  body("phone")
    .optional()
    .trim()
    .notEmpty()
    .withMessage(
      "رقم الهاتف لا يمكن أن يكون فارغًا",
    )
    .bail()
    .matches(/^\+?[0-9]{7,15}$/)
    .withMessage(
      "يرجى إدخال رقم هاتف صالح",
    ),

  body("department").custom(value => { if (value !== undefined) throw new Error("حقل القسم غير مدعوم"); return true; }),

  body().custom(
    (value, { req }) => {
      const editableFields = [
        "fullName",
        "phone",
      ];

      const hasTextField =
        editableFields.some(
          (field) =>
            req.body[field] !==
            undefined,
        );

      if (
        !hasTextField &&
        !req.file
      ) {
        throw new Error(
          "مطلوب حقل أو صورة واحدة على الأقل من الملف الشخصي",
        );
      }

      return true;
    },
  ),

  validate,
];

// ==================== Request Email Change Validation ====================

const requestEmailChangeValidation = [
  body("currentPassword").isString().bail().isLength({ min: 1, max: 128 }),
  body("newEmail")
    .trim()
    .notEmpty()
    .withMessage("البريد الإلكتروني الجديد مطلوب")
    .bail()
    .isEmail()
    .withMessage("يرجى إدخال عنوان بريد إلكتروني صالح")
    .normalizeEmail(),

  validate,
];

// ==================== Verify Email Change Validation ====================

const verifyEmailChangeValidation = [
  body("verificationCode")
    .trim()
    .notEmpty()
    .withMessage("رمز التحقق مطلوب")
    .bail()
    .matches(/^\d{6}$/)
    .withMessage("يجب أن يتكون رمز التحقق من 6 أرقام بالضبط"),

  validate,
];

// ==================== Create User Validation ====================

const createUserValidation = [
  body("fullName")
    .trim()
    .notEmpty()
    .withMessage(
      "الاسم الكامل مطلوب",
    )
    .bail()
    .isLength({
      min: 3,
      max: 100,
    })
    .withMessage(
      "يجب أن يتكون الاسم الكامل من 3 إلى 100 حرف",
    ),

  body("email")
    .trim()
    .notEmpty()
    .withMessage(
      "البريد الإلكتروني مطلوب",
    )
    .bail()
    .isEmail()
    .withMessage(
      "يرجى إدخال عنوان بريد إلكتروني صالح",
    )
    .normalizeEmail(),

  body("role")
    .trim()
    .notEmpty()
    .withMessage(
      "الدور مطلوب",
    )
    .bail()
    .isIn(allowedRoles)
    .withMessage(
      `يجب أن يكون الدور أحد القيم التالية: ${allowedRoles.join(", ")}`,
    ),

  validate,
];

// ==================== Activate Account Validation ====================

const activateAccountValidation = [
  body("token")
    .isString().bail().isHexadecimal().isLength({ min: 64, max: 64 })
    .trim()
    .notEmpty()
    .withMessage("رمز التفعيل مطلوب"),

  body("password")
    .notEmpty()
    .withMessage("كلمة المرور مطلوبة")
    .bail()
    .isString()
    .withMessage("يجب أن تكون كلمة المرور نصًا")
    .bail()
    .isLength({ min: 8, max: 128 })
    .withMessage("يجب أن تتكون كلمة المرور من 8 إلى 128 حرفًا")
    .bail()
    .matches(/[a-z]/)
    .withMessage("يجب أن تحتوي كلمة المرور على حرف صغير واحد على الأقل")
    .bail()
    .matches(/[A-Z]/)
    .withMessage("يجب أن تحتوي كلمة المرور على حرف كبير واحد على الأقل")
    .bail()
    .matches(/\d/)
    .withMessage("يجب أن تحتوي كلمة المرور على رقم واحد على الأقل")
    .bail()
    .matches(/[@$!%*?&#^()_\-+=]/)
    .withMessage("يجب أن تحتوي كلمة المرور على رمز خاص واحد على الأقل"),

  body("confirmPassword")
    .notEmpty()
    .withMessage("تأكيد كلمة المرور مطلوب")
    .bail()
    .custom((value, { req }) => {
      if (value !== req.body.password) {
        throw new Error("تأكيد كلمة المرور غير مطابق");
      }

      return true;
    }),

  validate,
];

// ==================== User ID Validation ====================

const userIdValidation = [
  param("id")
    .notEmpty()
    .withMessage(
      "معرّف المستخدم مطلوب",
    )
    .bail()
    .isMongoId()
    .withMessage(
      "معرّف المستخدم غير صالح",
    ),

  validate,
];

// ==================== Update User Status Validation ====================

const updateUserStatusValidation = [
  body("isActive")
    .exists({
      checkNull: true,
    })
    .withMessage(
      "حالة الحساب مطلوبة",
    )
    .bail()
    .isBoolean({
      strict: true,
    })
    .withMessage(
      "يجب أن تكون حالة الحساب true أو false",
    )
    .toBoolean(),

  validate,
];

// ==================== Update User Role Validation ====================

const updateUserRoleValidation = [
  body("role")
    .trim()
    .notEmpty()
    .withMessage(
      "الدور مطلوب",
    )
    .bail()
    .isIn(allowedRoles)
    .withMessage(
      `يجب أن يكون الدور أحد القيم التالية: ${allowedRoles.join(", ")}`,
    ),

  validate,
];

// ==================== Exports ====================

const getUsersValidation = [
  query("page").optional().isInt({ min: 1, max: 1000000 }).toInt(),
  query("limit").optional().isInt({ min: 1, max: 100 }).toInt(),
  query("search").optional().isString().bail().trim().isLength({ max: 150 }),
  query("role").optional().isIn(allowedRoles),
  query("isActive").optional().isBoolean().toBoolean(),
  query("department").custom(value => { if (value !== undefined) throw new Error("حقل القسم غير مدعوم"); return true; }),
  validate,
];

module.exports = {
  allowedRoles,
  getUsersValidation,

  updateProfileValidation,
  requestEmailChangeValidation,
  verifyEmailChangeValidation,
  createUserValidation,
  activateAccountValidation,
  userIdValidation,
  updateUserStatusValidation,
  updateUserRoleValidation,
};