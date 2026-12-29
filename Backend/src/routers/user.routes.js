const express = require("express");

const router = express.Router();

const userController = require("../controllers/user.controller");

const auth = require("../middlewares/auth");
const role = require("../middlewares/role");
const { uploadUserAvatar } = require("../middlewares/upload.middleware");
const {
  activationLimiter,
  emailChangeRequestLimiter,
  emailChangeVerifyLimiter,
} = require("../middlewares/limiter");

const asyncHandler = require("../utils/asyncHandler");

const {
  getUsersValidation, updateProfileValidation, requestEmailChangeValidation, verifyEmailChangeValidation, createUserValidation, activateAccountValidation, userIdValidation, updateUserStatusValidation, updateUserRoleValidation} = require("../validation/user.validate");

// ==================== Current User Routes ====================

router.get("/profile", [auth], asyncHandler(userController.getProfile));

router.patch("/profile", [auth, uploadUserAvatar(), ...updateProfileValidation], asyncHandler(userController.updateProfile));

router.delete("/profile/image", [auth], asyncHandler(userController.deleteProfileImage));

// ==================== Email Change Routes ====================

router.post("/profile/email-change/request", [auth, emailChangeRequestLimiter, ...requestEmailChangeValidation], asyncHandler(userController.requestEmailChange));

router.post("/profile/email-change/verify", [auth, emailChangeVerifyLimiter, ...verifyEmailChangeValidation], asyncHandler(userController.verifyEmailChange));

// ==================== Account Activation Route ====================

router.post("/activate-account", [activationLimiter, ...activateAccountValidation], asyncHandler(userController.activateAccount));

// ==================== User Management Routes ====================

router.get("/", [auth, role(["superadmin", "manager"])], getUsersValidation, asyncHandler(userController.getAllUsers));

router.post("/", [auth, role(["superadmin"]), ...createUserValidation], asyncHandler(userController.createUser));

// Must stay registered before "/:id" - otherwise that route's :id param
// would greedily match the literal "team" segment first. Open to every
// authenticated role (not just superadmin/manager/saler) since the
// Overview dashboard's team-presence strip needs it for every role,
// including follow-up - safe because getTeamDirectory only ever returns
// name/role/avatar/presence, never anything sensitive.
router.get("/team", [auth, role(["superadmin", "manager", "saler", "follow-up"])], asyncHandler(userController.getTeamDirectory));

router.get("/:id", [auth, role(["superadmin"]), ...userIdValidation], asyncHandler(userController.getUserById));

// Team Members page's activity modal - same superadmin/manager access as
// the list route above (GET "/"), since viewing the page at all already
// requires that.

router.get("/:id/sessions", [auth, role(["superadmin", "manager"]), ...userIdValidation], asyncHandler(userController.getUserSessions));

router.patch("/:id/status", [auth, role(["superadmin"]), ...userIdValidation, ...updateUserStatusValidation], asyncHandler(userController.updateUserStatus));

router.patch("/:id/role", [auth, role(["superadmin"]), ...userIdValidation, ...updateUserRoleValidation], asyncHandler(userController.updateUserRole));

router.delete("/:id", [auth, role(["superadmin"]), ...userIdValidation], asyncHandler(userController.deleteUser));

module.exports = router;