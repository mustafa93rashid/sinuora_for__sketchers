const rateLimit = require("express-rate-limit");

// ==================== Rate Limiter Factory ====================

const createLimiter = ({
  windowMs,
  limit,
  message,
  skipSuccessfulRequests = false,
}) => {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    skipSuccessfulRequests,
    message: {
      success: false,
      message,
    },
  });
};

// ==================== General API Limiter ====================
// Product, variant, inventory, order and dashboard routes previously
// had no rate limiting at all - an authenticated session could issue
// unlimited catalog writes or stock adjustments (audit finding M-14).
// A generous per-IP cap well above normal interactive staff usage
// (300 requests / 15 min = ~1 every 3 seconds sustained) adds a
// backstop against a runaway script or compromised session without
// affecting legitimate use of an internal tool.
//
// A factory, not a shared singleton: every route this is mounted on
// already requires auth, so each router applies auth first via
// router.use(auth) and only then its own createGeneralApiLimiter()
// instance - unauthenticated requests are rejected before they can
// consume any budget, and each router gets its own independent budget
// instead of all five sharing one global counter.

const createGeneralApiLimiter = () => createLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 300,
  message: "طلبات كثيرة جدًا. يرجى التمهل والمحاولة مرة أخرى بعد قليل.",
});

// ==================== Login Limiter ====================

const signinLimiter = createLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  message: "محاولات تسجيل دخول كثيرة جدًا. يرجى المحاولة مرة أخرى بعد 15 دقيقة.",
});

// ==================== Password Change Request Limiter ====================

const passwordChangeRequestLimiter = createLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  message:
    "طلبات تغيير كلمة المرور كثيرة جدًا. يرجى المحاولة مرة أخرى بعد 15 دقيقة.",
});

// ==================== Password Change Verification Limiter ====================

const passwordChangeVerifyLimiter = createLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  message: "محاولات تحقق كثيرة جدًا. يرجى المحاولة مرة أخرى بعد 15 دقيقة.",
});

// ==================== Email Change Request Limiter ====================

const emailChangeRequestLimiter = createLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  message: "طلبات تغيير البريد الإلكتروني كثيرة جدًا. يرجى المحاولة مرة أخرى بعد 15 دقيقة.",
});

// ==================== Email Change Verification Limiter ====================

const emailChangeVerifyLimiter = createLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  message: "محاولات تحقق كثيرة جدًا. يرجى المحاولة مرة أخرى بعد 15 دقيقة.",
});

// ==================== Forgot Password Limiter ====================

const forgotPasswordLimiter = createLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  message:
    "طلبات إعادة تعيين كلمة المرور كثيرة جدًا. يرجى المحاولة مرة أخرى بعد 15 دقيقة.",
});

// ==================== Reset Password Limiter ====================

const resetPasswordLimiter = createLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  message:
    "محاولات إعادة تعيين كلمة المرور كثيرة جدًا. يرجى المحاولة مرة أخرى بعد 15 دقيقة.",
});

// ==================== Refresh Token Limiter ====================

const refreshTokenLimiter = createLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 100,
  message: "طلبات تحديث الرمز كثيرة جدًا. يرجى المحاولة مرة أخرى لاحقًا.",
});

const activationLimiter = createLimiter({ windowMs: 15 * 60 * 1000, limit: 10, message: "محاولات تفعيل كثيرة جدًا" });

// ==================== Activity Heartbeat Limiter ====================
// The Frontend sends at most one heartbeat/minute while active - this cap
// is generous headroom above that (one every ~15s sustained) purely as an
// abuse backstop, not a throttle on legitimate use.

const heartbeatLimiter = createLimiter({
  windowMs: 5 * 60 * 1000,
  limit: 20,
  message: "طلبات نشاط كثيرة جدًا. يرجى المحاولة مرة أخرى بعد قليل.",
});

module.exports = {
  activationLimiter,
  signinLimiter,
  createGeneralApiLimiter,
  passwordChangeRequestLimiter,
  passwordChangeVerifyLimiter,
  emailChangeRequestLimiter,
  emailChangeVerifyLimiter,
  forgotPasswordLimiter,
  resetPasswordLimiter,
  refreshTokenLimiter,
  heartbeatLimiter,
};
