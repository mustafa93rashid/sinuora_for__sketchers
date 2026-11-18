const multer = require("multer");
const { MAX_IMAGE_SIZE } = require("./upload.middleware");

// ==================== Global Error Handler ====================

const errorHandler = (err, req, res, next) => {
  if (res.headersSent) {
    return next(err);
  }

  // ==================== Multer Errors ====================

  if (err instanceof multer.MulterError) {
    let message = "خطأ في الرفع";

    switch (err.code) {
      case "LIMIT_FILE_SIZE":
        message = `يجب ألا يتجاوز حجم الملف ${MAX_IMAGE_SIZE / (1024 * 1024)} MB`;
        break;

      case "LIMIT_FILE_COUNT":
        message = "تم رفع عدد كبير جدًا من الملفات";
        break;

      case "LIMIT_UNEXPECTED_FILE":
        message = "حقل ملف غير متوقع";
        break;

      default:
        message = err.message;
    }

    return res.status(400).json({
      success: false,
      message,
    });
  }

  // ==================== Custom Application Errors ====================

  if (err.statusCode) {
    return res.status(err.statusCode).json({
      success: false,
      message: err.message,
    });
  }

  if (err.name === "VersionError") {
    return res.status(409).json({ success: false, message: "تم تغيير المورد؛ أعد التحميل وحاول مرة أخرى" });
  }

  // ==================== Mongoose Validation Error ====================

  if (err.name === "ValidationError") {
    return res.status(400).json({
      success: false,
      message: err.message,
    });
  }

  // ==================== Invalid ObjectId ====================

  if (err.name === "CastError") {
    return res.status(400).json({
      success: false,
      message: "معرّف المورد غير صالح",
    });
  }

  // ==================== Duplicate Key ====================

  if (err.code === 11000) {
    const field = Object.keys(err.keyPattern || {})[0] || "Resource";

    return res.status(409).json({
      success: false,
      message: `${field} موجود مسبقًا`,
    });
  }

  // ==================== Internal Server Error ====================

  console.error(err);

  return res.status(500).json({
    success: false,
    message: "خطأ داخلي في الخادم",
    ...(process.env.NODE_ENV === "development" && {
      stack: err.stack,
    }),
  });
};

module.exports = errorHandler;
