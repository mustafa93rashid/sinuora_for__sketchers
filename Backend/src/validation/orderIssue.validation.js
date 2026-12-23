const { param, query } = require("express-validator");
const validate = require("../middlewares/validate");
const {
  ISSUE_TYPES,
  ISSUE_PRIORITIES,
  ISSUE_STATUSES,
  ISSUE_SOURCES,
} = require("../models/orderIssue.model");

// ==================== Validate Order/Issue Ids ====================

const orderIdValidation = [param("id").isMongoId(), validate];

const issueIdValidation = [
  param("id").isMongoId(),
  param("issueId").isMongoId(),
  validate,
];

// ==================== Validate Issues Tab Filters ====================

const listIssuesValidation = [
  query("status").optional().isIn([...ISSUE_STATUSES, "all"]),
  query("type").optional().isIn(ISSUE_TYPES),
  query("priority").optional().isIn(ISSUE_PRIORITIES),
  query("source").optional().isIn([...ISSUE_SOURCES, "all"]),
  query("createdBy").optional().isMongoId(),
  query("search").optional().isString().trim().isLength({ max: 100 }),
  query("dateFrom").optional().isISO8601(),
  query("dateTo").optional().isISO8601(),
  query("page").optional().isInt({ min: 1, max: 1000000 }).toInt(),
  query("limit").optional().isInt({ min: 1, max: 100 }).toInt(),
  validate,
];

// ==================== Export ====================

module.exports = {
  orderIdValidation,
  issueIdValidation,
  listIssuesValidation,
};
