const User = require("../models/user.model");
const jwt = require("../utils/jwtService");
const passwords = require("../utils/passwordService");
const cookies = require("../utils/cookiesService");
const codes = require("../utils/verificationCodeService");
const email = require("../services/email.service");
const { getFrontendUrl } = require("../config/frontend");
const {
  hashToken, versionFilter, tokensFor, disconnectUser, sensitiveUnset,
  openSession, closeOpenSession, recordHeartbeat,
} = require("../helpers/session.helper");
const loginAnomaly = require("../helpers/loginAnomaly.helper");
const fail = (message, statusCode = 400) => { throw Object.assign(new Error(message), { statusCode }); };
const active = { isActive: true, isAccountActivated: true, deletedAt: null };
const publicFields = "_id fullName email phone role avatar employeeId isAccountActivated isActive lastLoginAt createdBy createdAt updatedAt";

class AuthController {
  login = async (req, res) => {
    const { email, password } = req.body;
    // Count and delay this attempt before anything async runs, so
    // genuinely concurrent requests for the same account each see the
    // others' in-flight attempts instead of all reading the same
    // stale, below-threshold count.
    const delay = loginAnomaly.claimAttempt(email);
    if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
    const found = await User.findOne({ email, deletedAt: null }).select("+password");
    // Always run a real Argon2 verify, even for a nonexistent account,
    // so response time doesn't leak whether the email is registered.
    const passwordValid = await passwords.compare(password, found ? found.password : await passwords.getDummyHash());
    if (!found || !passwordValid) fail("البريد الإلكتروني أو كلمة المرور غير صحيحة");
    loginAnomaly.clearFailedLogins(email);
    if (!found.isActive || !found.isAccountActivated) fail("الحساب غير نشط", 403);
    // A successful login replaces the single existing session atomically.
    const user = await User.findOneAndUpdate(
      { _id: found._id, password: found.password, ...active },
      { $inc: { tokenVersion: 1 }, $unset: { refreshToken: 1 }, $set: { lastLoginAt: new Date() } },
      { returnDocument: "after" },
    );
    if (!user) fail("تغيّر الحساب؛ يرجى تسجيل الدخول مرة أخرى", 409);
    disconnectUser(user._id);
    // A new login always invalidates whatever session existed before (the
    // single-session-per-user policy above) - record that as a real
    // "superseded" session-history entry instead of leaving it open forever.
    const loginAt = new Date();
    await closeOpenSession(user._id, "superseded", loginAt);
    await openSession(user._id, loginAt);
    const tokens = tokensFor(user);
    const saved = await User.updateOne(
      { _id: user._id, tokenVersion: user.tokenVersion, ...active },
      { $set: { refreshToken: hashToken(tokens.refreshToken) } },
    );
    if (!saved.matchedCount) fail("تغيّرت الجلسة؛ يرجى تسجيل الدخول مرة أخرى", 409);
    cookies.setTokens(res, tokens.accessToken, tokens.refreshToken);
    const profile = await User.findById(user._id).select(publicFields);
    return res.json({ success: true, message: "تم تسجيل الدخول بنجاح", data: profile });
  };

  logout = async (req, res) => {
    await User.updateOne({ _id: req.user._id, ...versionFilter(req.user.tokenVersion ?? 0) }, {
      $inc: { tokenVersion: 1 }, $unset: { refreshToken: 1 },
    });
    await closeOpenSession(req.user._id, "manual");
    disconnectUser(req.user._id);
    cookies.clearTokens(res);
    return res.json({ success: true, message: "تم تسجيل الخروج بنجاح" });
  };

  // ==================== Activity Heartbeat ====================
  // Lightweight, authenticated-only signal that the caller is genuinely
  // active right now - the Frontend only sends this when the tab is
  // visible AND the user actually interacted within the last interval, so
  // this is real activity, never a synthetic tick.

  heartbeat = async (req, res) => {
    await recordHeartbeat(req.user._id);
    return res.json({ success: true, message: "تم تسجيل النشاط" });
  };

  getCurrentUser = async (req, res) => {
    const user = await User.findOne({ _id: req.user._id, deletedAt: null }).select(publicFields).populate("createdBy", "fullName email role");
    if (!user) fail("المستخدم غير موجود", 404);
    return res.json({ success: true, data: user });
  };

  requestPasswordChange = async (req, res) => {
    const user = await User.findOne({ _id: req.user._id, ...active }).select("+password");
    if (!user || !await passwords.compare(req.body.currentPassword, user.password)) fail("كلمة المرور الحالية غير صحيحة");
    const code = codes.generateVerificationCode();
    const hash = codes.hashVerificationCode(code);
    const result = await User.updateOne({ _id: user._id, password: user.password, ...active, ...versionFilter(req.user.tokenVersion ?? 0) }, {
      $set: { passwordChangeCode: hash, passwordChangeCodeExpires: new Date(Date.now() + 600000), passwordChangeAttempts: 0 },
    });
    if (!result.matchedCount) fail("تغيّرت الجلسة؛ يرجى تسجيل الدخول مرة أخرى", 401);
    try {
      await email.sendPasswordChangeVerificationEmail({ to: user.email, fullName: user.fullName, verificationCode: code });
    } catch (error) {
      await User.updateOne({ _id: user._id, passwordChangeCode: hash }, { $unset: { passwordChangeCode: 1, passwordChangeCodeExpires: 1, passwordChangeAttempts: 1 } });
      throw error;
    }
    return res.json({ success: true, message: "تم إرسال رمز التحقق بنجاح" });
  };

  verifyPasswordChange = async (req, res) => {
    const user = await User.findOneAndUpdate({
      _id: req.user._id, ...active, ...versionFilter(req.user.tokenVersion ?? 0),
      passwordChangeCodeExpires: { $gt: new Date() }, passwordChangeAttempts: { $lt: 5 },
    }, { $inc: { passwordChangeAttempts: 1 } }, { returnDocument: "after" }).select("+password +passwordChangeCode");
    if (!user || !user.passwordChangeCode || !codes.verifyVerificationCode(req.body.verificationCode, user.passwordChangeCode)) fail("رمز التحقق غير صالح أو منتهي الصلاحية أو تم استنفاد محاولاته");
    if (await passwords.compare(req.body.newPassword, user.password)) fail("يجب أن تكون كلمة المرور الجديدة مختلفة");
    const password = await passwords.hash(req.body.newPassword);
    const result = await User.updateOne({
      _id: user._id, ...active, ...versionFilter(user.tokenVersion ?? 0), password: user.password,
      passwordChangeCode: user.passwordChangeCode, passwordChangeCodeExpires: { $gt: new Date() },
    }, { $set: { password }, $inc: { tokenVersion: 1 }, $unset: sensitiveUnset });
    if (!result.matchedCount) fail("تم استخدام رمز التحقق مسبقًا أو انتهت صلاحيته", 409);
    await closeOpenSession(user._id, "manual");
    disconnectUser(user._id);
    cookies.clearTokens(res);
    return res.json({ success: true, message: "تم تغيير كلمة المرور. يرجى تسجيل الدخول مرة أخرى." });
  };

  forgotPassword = async (req, res) => {
    const message = "إذا كان هذا البريد الإلكتروني مسجلاً، ستتلقى تعليمات إعادة تعيين كلمة المرور قريبًا.";
    const token = codes.generateResetToken();
    const hash = codes.hashResetToken(token);
    const user = await User.findOneAndUpdate({ email: req.body.email, ...active }, {
      $set: { passwordResetToken: hash, passwordResetExpires: new Date(Date.now() + 900000) },
    }, { returnDocument: "after" });
    if (user) {
      try {
        await email.sendPasswordResetEmail({ to: user.email, fullName: user.fullName, resetUrl: `${getFrontendUrl()}/reset-password/${token}` });
      } catch (error) {
        await User.updateOne({ _id: user._id, passwordResetToken: hash }, { $unset: { passwordResetToken: 1, passwordResetExpires: 1 } });
        console.error("فشل إرسال بريد إعادة تعيين كلمة المرور:", error.message);
      }
    }
    return res.json({ success: true, message });
  };

  resetPassword = async (req, res) => {
    const hash = codes.hashResetToken(req.params.token);
    const user = await User.findOne({ ...active, passwordResetToken: hash, passwordResetExpires: { $gt: new Date() } }).select("+password");
    if (!user) fail("رمز إعادة تعيين كلمة المرور غير صالح أو منتهي الصلاحية");
    if (await passwords.compare(req.body.newPassword, user.password)) fail("يجب أن تكون كلمة المرور الجديدة مختلفة");
    const password = await passwords.hash(req.body.newPassword);
    const result = await User.updateOne({
      _id: user._id, ...active, passwordResetToken: hash, passwordResetExpires: { $gt: new Date() },
      ...versionFilter(user.tokenVersion ?? 0),
    }, { $set: { password }, $inc: { tokenVersion: 1 }, $unset: sensitiveUnset });
    if (!result.matchedCount) fail("تم استخدام رمز إعادة تعيين كلمة المرور مسبقًا أو انتهت صلاحيته", 409);
    await closeOpenSession(user._id, "manual");
    disconnectUser(user._id);
    cookies.clearTokens(res);
    return res.json({ success: true, message: "تمت إعادة تعيين كلمة المرور. يرجى تسجيل الدخول مرة أخرى." });
  };

  refreshToken = async (req, res) => {
    const token = cookies.getRefreshToken(req);
    let decoded;
    try { decoded = jwt.verifyRefreshToken(token); }
    catch { cookies.clearTokens(res); fail("رمز التحديث غير صالح أو منتهي الصلاحية", 401); }
    const user = await User.findOne({ _id: decoded.id, ...active, ...versionFilter(decoded.ver), refreshToken: hashToken(token) });
    if (!user) fail("جلسة التحديث لم تعد صالحة", 401);
    const tokens = tokensFor(user);
    const result = await User.updateOne({
      _id: user._id, ...active, ...versionFilter(decoded.ver), refreshToken: hashToken(token),
    }, { $set: { refreshToken: hashToken(tokens.refreshToken) } });
    // A losing concurrent request must not clear or revoke the winning session.
    if (!result.matchedCount) fail("تم استخدام رمز التحديث مسبقًا؛ استخدم الجلسة الأحدث", 401);
    cookies.setTokens(res, tokens.accessToken, tokens.refreshToken);
    return res.json({ success: true, message: "تم تحديث الرمز بنجاح" });
  };
}
module.exports = new AuthController();
