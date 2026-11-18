const User = require("../models/user.model");

const jwtService = require("../utils/jwtService");
const cookiesService = require("../utils/cookiesService");

// ==================== Extract Access Token ====================

const extractAccessToken = (req) => {
  const cookieToken = cookiesService.getAccessToken(req);

  if (cookieToken) {
    return cookieToken;
  }

  const authorizationHeader = req.headers.authorization;

  if (!authorizationHeader) {
    return null;
  }

  const bearerMatch = authorizationHeader.match(/^Bearer\s+(.+)$/i);

  if (!bearerMatch) {
    return null;
  }

  return bearerMatch[1].trim() || null;
};
 
// ==================== Authentication Middleware ====================

const auth = async (req, res, next) => {
  try {
    const accessToken = extractAccessToken(req);

    if (!accessToken) {
      return res.status(401).json({
        success: false,
        message: "مصادقة: تسجيل الدخول مطلوب",
      });
    }

    let decodedToken;

    try {
      decodedToken = jwtService.verifyAccessToken(accessToken);
    } catch (error) {
      return res.status(401).json({
        success: false,
        message:
          error.name === "TokenExpiredError"
            ? "مصادقة: انتهت صلاحية رمز الدخول"
            : "مصادقة: رمز الدخول غير صالح",
      });
    }

    if (!decodedToken?.id) {
      return res.status(401).json({
        success: false,
        message: "مصادقة: بيانات رمز الدخول غير صالحة",
      });
    }

    const user = await User.findById(decodedToken.id)
      .select(
        "_id fullName email phone role avatar isAccountActivated isActive deletedAt tokenVersion",
      )
      .lean();

    if (!user || user.deletedAt || decodedToken.ver !== (user.tokenVersion ?? 0)) {
      return res.status(401).json({
        success: false,
        message: "مصادقة: لم يتم العثور على المستخدم",
      });
    }

    if (!user.isAccountActivated) {
      return res.status(403).json({
        success: false,
        message: "مصادقة: لم يتم تفعيل حسابك",
      });
    }

    if (!user.isActive) {
      return res.status(403).json({
        success: false,
        message: "مصادقة: حسابك غير نشط",
      });
    }

    req.user = user;

    return next();
  } catch (error) {
    return next(error);
  }
};

module.exports = auth;
