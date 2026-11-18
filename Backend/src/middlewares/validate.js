const { matchedData } = require("express-validator");
const { validationResult } = require("express-validator");

// ==================== Validation Middleware ====================

const validate = (req, res, next) => {
  const validationErrors = validationResult(req);

  if (!validationErrors.isEmpty()) {
    return res.status(400).json({
      success: false,
      message: "فشل التحقق من صحة البيانات",
      errors: validationErrors.array().map((error) => ({
        field: error.path,
        message: error.msg,
      })),
    });
  }

  req.validatedQuery = matchedData(req, { locations: ["query"] });
  return next();
};

module.exports = validate;
