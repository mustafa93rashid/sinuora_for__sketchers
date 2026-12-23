const express = require("express");
const router = express.Router();
const { query } = require("express-validator");

const auth = require("../middlewares/auth");
const role = require("../middlewares/role");
const validate = require("../middlewares/validate");
const { createGeneralApiLimiter } = require("../middlewares/limiter");
const asyncHandler = require("../utils/asyncHandler");
const alwaseetController = require("../controllers/alwaseet.controller");
const { IRAQI_GOVERNORATES } = require("../config/governorates");

// ==================== Al-Waseet Reference Lookups ====================
// Read-only, non-mutating, no customer data involved - open to any
// authenticated role (same as e.g. the governorate list), not role-gated
// like the order-mutating /shipping/location route.

router.use(auth);
router.use(createGeneralApiLimiter());

router.get("/cities", asyncHandler(alwaseetController.getCities));

router.get(
  "/regions",
  [query("cityId").isString().trim().isLength({ min: 1, max: 10 }), validate],
  asyncHandler(alwaseetController.getRegions)
);

router.get("/package-sizes", asyncHandler(alwaseetController.getPackageSizes));

router.get(
  "/shipping-mapping",
  [query("governorate").isIn(IRAQI_GOVERNORATES), validate],
  asyncHandler(alwaseetController.getShippingMapping)
);

router.get("/status", asyncHandler(alwaseetController.getStatus));

// ==================== Manual Bulk Issue Sync ====================
// Admin-only - forces an immediate run of the same background sweep
// (services/alwaseetSync.service.js), e.g. after confirming merchant-API
// permissions have been restored, instead of waiting for the next tick.

router.post("/sync-issues", [role(["superadmin", "manager"])], asyncHandler(alwaseetController.bulkSyncIssues));

// ==================== Sync Status (Issues Tab Panel) ====================
// Read-only, open to any authenticated role that can see the Issues tab -
// same visibility as the reference lookups above. Only the "Sync Now"
// action itself (bulkSyncIssues) is admin-restricted.

router.get("/sync-status", asyncHandler(alwaseetController.getSyncStatus));

module.exports = router;
