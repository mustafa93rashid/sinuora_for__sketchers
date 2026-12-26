const { param, query, body } = require("express-validator");
const validate = require("../middlewares/validate");
const { IRAQI_GOVERNORATES } = require("../config/governorates");
const { LOYALTY_TIERS } = require("../config/customerLoyalty.config");

// ==================== Customer Id ====================

const customerIdValidation = [param("id").isMongoId(), validate];

// ==================== List Filters (shared by list/stats/export) ====================

const listFilterValidators = [
  query("search").optional().isString().trim().isLength({ max: 100 }),
  query("governorate").optional().isIn(IRAQI_GOVERNORATES),
  query("city").optional().isString().trim().isLength({ max: 100 }),
  query("loyaltyTier").optional().isIn(LOYALTY_TIERS.map((tier) => tier.tier)),
  query("segment").optional().isIn(["all", "1", "2", "3", "4", "5", "6+"]),
  // Already UTC instants by the time they reach the API, same convention
  // as order.validation.js's dateFrom/dateTo.
  query("registeredFrom").optional().isISO8601(),
  query("registeredTo").optional().isISO8601(),
  query("lastPurchaseFrom").optional().isISO8601(),
  query("lastPurchaseTo").optional().isISO8601(),
  query("inactiveDays").optional().isIn(["30", "60", "90"]),
];

const getCustomersValidation = [
  query("page").optional().isInt({ min: 1, max: 1000000 }).toInt(),
  query("limit").optional().isInt({ min: 1, max: 100 }).toInt(),
  query("sortBy").optional().isIn(["netUnits", "merchandiseAmount", "totalOrders", "lastPurchaseAt"]),
  query("sortOrder").optional().isIn(["asc", "desc"]),
  ...listFilterValidators,
  validate,
];

const getCustomerStatsValidation = [validate];

const exportCustomersValidation = [...listFilterValidators, validate];

const searchCustomerValidation = [
  query("phone").isString().trim().isLength({ min: 1, max: 30 }),
  validate,
];

const getCustomerByIdValidation = [
  param("id").isMongoId(),
  query("page").optional().isInt({ min: 1, max: 1000000 }).toInt(),
  query("limit").optional().isInt({ min: 1, max: 100 }).toInt(),
  validate,
];

const getCustomerHistoryValidation = [...customerIdValidation];

const updateCustomerValidation = [
  param("id").isMongoId(),
  body("name").optional({ nullable: true }).isString().trim().isLength({ max: 100 }),
  body("username").optional({ nullable: true }).isString().trim().isLength({ max: 100 }),
  body("secondaryPhone").optional({ nullable: true }).isString().trim().isLength({ max: 30 }),
  body("governorate").optional({ nullable: true }).isIn(IRAQI_GOVERNORATES),
  body("city").optional({ nullable: true }).isString().trim().isLength({ max: 100 }),
  body("nearestLandmark").optional({ nullable: true }).isString().trim().isLength({ max: 300 }),
  body("notes").optional({ nullable: true }).isString().trim().isLength({ max: 2000 }),
  validate,
];

module.exports = {
  customerIdValidation,
  getCustomersValidation,
  getCustomerStatsValidation,
  exportCustomersValidation,
  searchCustomerValidation,
  getCustomerByIdValidation,
  getCustomerHistoryValidation,
  updateCustomerValidation,
};
