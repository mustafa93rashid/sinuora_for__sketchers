// ==================== Role Authorization Middleware ====================

const role = (allowedRoles = []) => {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: "المصادقة مطلوبة",
      });
    }

    if (!Array.isArray(allowedRoles) || !allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: "ليست لديك صلاحية لتنفيذ هذا الإجراء",
      });
    }

    return next();
  };
};

module.exports = role;
