
const express = require("express");
const router = express.Router();

const auth = require("../middlewares/auth");
const role = require("../middlewares/role");
const { createGeneralApiLimiter } = require("../middlewares/limiter");
const asyncHandler = require("../utils/asyncHandler");

const dashboardController = require("../controllers/dashboard.controller");
const { dashboardOverviewValidation, salesChartsValidation, employeeSessionsValidation } = require("../validation/dashboard.validation");

router.use(auth);
router.use(createGeneralApiLimiter());

// ==================== Dashboard Overview ====================

router.get("/overview", [role(["superadmin", "manager", "saler", "follow-up"])], dashboardOverviewValidation, asyncHandler(dashboardController.getOverview));

// ==================== Sales Charts ====================

router.get("/sales-charts", [role(["superadmin", "manager", "saler", "follow-up"])], salesChartsValidation, asyncHandler(dashboardController.getSalesCharts));

// ==================== Governorate Distribution ====================
// Same from/to shape and permission set as /overview - reuses its
// validation rather than duplicating the identical from/to date rules.

router.get("/governorate-distribution", [role(["superadmin", "manager", "saler", "follow-up"])], dashboardOverviewValidation, asyncHandler(dashboardController.getGovernorateDistribution));

// ==================== Employee Performance ====================
// Open to all 4 roles at the route level (same from/to shape as /overview)
// - the helper itself withholds the actual data (returns null) for a
// non-admin, same pattern as getOverview's own inventory/low-stock figures.

router.get("/employee-performance", [role(["superadmin", "manager", "saler", "follow-up"])], dashboardOverviewValidation, asyncHandler(dashboardController.getEmployeePerformance));

// ==================== Employee Session Detail ====================
// Management-only (superadmin/manager) - session history and activity
// details are more sensitive than the aggregate performance numbers above,
// so this route is restricted at the route level, not just redacted in
// the helper.

router.get("/employee-sessions/:userId", [role(["superadmin", "manager"])], employeeSessionsValidation, asyncHandler(dashboardController.getEmployeeSessionDetail));

// ==================== Export Router ====================

module.exports = router;
