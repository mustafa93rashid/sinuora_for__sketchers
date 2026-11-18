// ==================== Not Found Middleware ====================

const notFound = (req, res, next) => {
  return res.status(404).json({
    success: false,
    message: `المسار ${req.originalUrl} غير موجود`,
  });
};

module.exports = notFound;
