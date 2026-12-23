const { param, query, body } = require("express-validator");
const validate = require("../middlewares/validate");
const input = require("../helpers/orderInput.helper");
const { IRAQI_GOVERNORATES } = require("../config/governorates");

const ORDER_STATUS_VALUES = ["New", "Preparing", "Scheduled", "Prepared", "Out For Delivery", "Delivered", "Returned", "Partially Returned", "Cancelled"];

// ==================== Validate Order Payload ====================

const payload = (normalize, needsKey = false) => (req, res, next) => {
  try {
    req.body = normalize(req.body);
    if (needsKey) input.key(req.get("Idempotency-Key"));
    next();
  } catch (error) { next(error); }
};
const orderIdValidation = [param("id").isMongoId(), validate];
const setShippingLocationValidation = [
  ...orderIdValidation,
  body("regionId").isString().trim().isLength({ min: 1, max: 20 }),
  validate,
];
const createOrderValidation = [payload((body) => input.order(body), true)];
const updateOrderValidation = [...orderIdValidation, payload((body) => input.order(body, true))];
const orderActionValidation = [...orderIdValidation, payload((body) => input.action(body))];
const cancelOrderValidation = [...orderIdValidation, payload((body) => input.action(body, true))];
const returnOrderValidation = [...orderIdValidation, payload(input.returns, true)];
const scheduleOrderValidation = [...orderIdValidation, payload((body) => input.schedule(body))];

// ==================== Validate Order Filters ====================
// `status` accepts a comma-separated list (e.g. "Returned,Partially
// Returned") so the Dashboard's combined "Returns" tab can filter on both
// terminal return statuses with a single query param.

const statusListValidator = (value) => {
  const values = String(value).split(",").map((s) => s.trim()).filter(Boolean);
  if (!values.length || !values.every((s) => ORDER_STATUS_VALUES.includes(s))) {
    throw new Error("حالة الطلب غير صالحة");
  }
  return true;
};

const orderFilterValidators = [
  query("createdBy").optional().isMongoId(),
  query("search").optional().isString().trim().isLength({ max: 100 }),
  query("governorate").optional().isIn(IRAQI_GOVERNORATES),
  // Already UTC instants by the time they reach the API - the Dashboard's
  // date range picker converts the user's Asia/Baghdad calendar selection
  // itself, `dateTo` being the EXCLUSIVE start of the day after the
  // selected end date (see dateRange.helper.js).
  query("dateFrom").optional().isISO8601(),
  query("dateTo").optional().isISO8601(),
  query("awaitingStock").optional().isBoolean().toBoolean(),
];

const getOrdersValidation = [
  query("page").optional().isInt({ min: 1, max: 1000000 }).toInt(),
  query("limit").optional().isInt({ min: 1, max: 100 }).toInt(),
  query("status").optional().custom(statusListValidator),
  query("sortBy").optional().isIn(["createdAt", "totalAmount"]),
  query("sortOrder").optional().isIn(["asc", "desc"]),
  ...orderFilterValidators,
  validate,
];

const getOrderStatsValidation = [...orderFilterValidators, validate];

module.exports = { createOrderValidation, updateOrderValidation, orderIdValidation, orderActionValidation, cancelOrderValidation, returnOrderValidation, scheduleOrderValidation, getOrdersValidation, getOrderStatsValidation, setShippingLocationValidation };
