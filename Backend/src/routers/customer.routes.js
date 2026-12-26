const express = require("express");
const router = express.Router();

const auth = require("../middlewares/auth");
const role = require("../middlewares/role");
const { createGeneralApiLimiter } = require("../middlewares/limiter");
const asyncHandler = require("../utils/asyncHandler");

const customerController = require("../controllers/customer.controller");

const {
  customerIdValidation,
  getCustomersValidation,
  getCustomerStatsValidation,
  exportCustomersValidation,
  searchCustomerValidation,
  getCustomerByIdValidation,
  getCustomerHistoryValidation,
  updateCustomerValidation,
} = require("../validation/customer.validation");

router.use(auth);
router.use(createGeneralApiLimiter());

// ==================== Role Groups ====================
// Reused from order.helper.js's role groupings rather than redefined here -
// VIEW mirrors isFollowUp (every role that already needs order-follow-up
// visibility), EDIT/FINANCIAL mirror canCreateOrder/canViewFinancials.

const VIEW_ROLES = ["superadmin", "manager", "saler", "follow-up"];
const EDIT_ROLES = ["superadmin", "manager", "saler"];
const FINANCIAL_ROLES = ["superadmin", "manager", "saler"];

// ==================== List Customers ====================

router.get("/", role(VIEW_ROLES), getCustomersValidation, asyncHandler(customerController.getCustomers));

// ==================== Customer Statistics ====================
// Must be declared before "/:id" - same routing-order reason as
// order.routes.js's "/stats".

router.get("/stats", role(VIEW_ROLES), getCustomerStatsValidation, asyncHandler(customerController.getCustomerStats));

// ==================== Search By Phone (Order Form Integration) ====================

router.get("/search", role(EDIT_ROLES), searchCustomerValidation, asyncHandler(customerController.searchCustomer));

// ==================== Export (Excel) ====================

router.get("/export", role(FINANCIAL_ROLES), exportCustomersValidation, asyncHandler(customerController.exportCustomers));

// ==================== Customer By Id ====================

router.get("/:id", role(VIEW_ROLES), getCustomerByIdValidation, asyncHandler(customerController.getCustomerById));

router.patch("/:id", role(EDIT_ROLES), updateCustomerValidation, asyncHandler(customerController.updateCustomer));

// ==================== Customer History ====================

router.get("/:id/history", role(VIEW_ROLES), getCustomerHistoryValidation, asyncHandler(customerController.getCustomerHistory));

// ==================== Export Router ====================

module.exports = router;
