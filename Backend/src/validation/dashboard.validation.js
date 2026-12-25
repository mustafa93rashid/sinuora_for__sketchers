
const { query, param, validationResult } = require("express-validator");

// ==================== Validation Error Handler ====================

const validate = (req, res, next) => {
  const errors = validationResult(req);

  if (!errors.isEmpty()) {
    return res.status(400).json({
      success: false,
      message: "فشل التحقق من صحة البيانات",
      errors: errors.array(),
    });
  }

  next();
};

// ==================== Date Validation ====================

const isValidDate = (value) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;

  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));

  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
};

// ==================== Dashboard Overview Validation ====================

const dashboardOverviewValidation = [
  query("from")
    .optional()
    .isString()
    .custom(isValidDate)
    .withMessage("يجب أن يكون تاريخ البداية بصيغة صالحة YYYY-MM-DD"),

  query("to")
    .optional()
    .isString()
    .custom(isValidDate)
    .withMessage("يجب أن يكون تاريخ النهاية بصيغة صالحة YYYY-MM-DD"),

  validate,
];


// ==================== Sales Charts Validation ====================

const salesChartsValidation = [
  query("days")
    .optional()
    .isIn(["7", "30"])
    .withMessage("يجب أن تكون قيمة الأيام 7 أو 30"),

  query("from")
    .optional()
    .isString()
    .custom(isValidDate)
    .withMessage("يجب أن يكون تاريخ البداية بصيغة صالحة YYYY-MM-DD"),

  query("to")
    .optional()
    .isString()
    .custom(isValidDate)
    .withMessage("يجب أن يكون تاريخ النهاية بصيغة صالحة YYYY-MM-DD"),

  query()
    .custom((value) => {
      const hasFrom = value.from !== undefined;
      const hasTo = value.to !== undefined;

      if (hasFrom !== hasTo) {
        throw new Error("تاريخا البداية والنهاية مطلوبان معًا");
      }

      if (hasFrom && value.days !== undefined) {
        throw new Error(
          "استخدم إما days أو from/to، وليس كليهما معًا"
        );
      }

      return true;
    }),

  validate,
];


// ==================== Employee Session Detail Validation ====================

const employeeSessionsValidation = [
  param("userId").isMongoId().withMessage("معرّف الموظف غير صالح"),

  validate,
];

// ==================== Export Validation ====================

module.exports = {
  dashboardOverviewValidation,
  salesChartsValidation,
  employeeSessionsValidation,
};