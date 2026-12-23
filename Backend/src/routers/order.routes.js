
const express = require("express");
const router = express.Router();

const auth = require("../middlewares/auth");
const role = require("../middlewares/role");
const { createGeneralApiLimiter } = require("../middlewares/limiter");
const asyncHandler = require("../utils/asyncHandler");

const orderController = require("../controllers/order.controller");
const orderIssueController = require("../controllers/orderIssue.controller");

const {
  createOrderValidation,
  updateOrderValidation,
  orderIdValidation,
  orderActionValidation,
  cancelOrderValidation,
  returnOrderValidation,
  scheduleOrderValidation,
  getOrdersValidation,
  getOrderStatsValidation,
  setShippingLocationValidation,
} = require("../validation/order.validation");

const {
  issueIdValidation,
  listIssuesValidation,
} = require("../validation/orderIssue.validation");

router.use(auth);
router.use(createGeneralApiLimiter());

// ==================== Orders ====================

router.get("/", getOrdersValidation, asyncHandler(orderController.getOrders));

router.post("/", [role(["superadmin", "manager", "saler"])], createOrderValidation, asyncHandler(orderController.createOrder));

// ==================== Order Statistics ====================
// Must be declared before "/:id" - otherwise Express would route "/stats"
// into that param route first, where orderIdValidation's isMongoId() check
// would reject "stats" as an invalid id.

router.get("/stats", getOrderStatsValidation, asyncHandler(orderController.getOrderStats));

// ==================== Orders Management - Issues Tab ====================
// Must also be declared before "/:id" for the same routing-order reason as
// "/stats" above.

router.get("/issues", listIssuesValidation, asyncHandler(orderIssueController.listIssues));

// ==================== Order By Id ====================

router.get("/:id", orderIdValidation, asyncHandler(orderController.getOrderById));

router.patch("/:id", [role(["superadmin", "manager", "saler"])], updateOrderValidation, asyncHandler(orderController.updateOrder));

// ==================== Cancel Order ====================

router.patch("/:id/cancel", [role(["superadmin", "manager", "saler"])], cancelOrderValidation, asyncHandler(orderController.cancelOrder));

// ==================== Schedule / Reschedule Order ====================

router.patch("/:id/schedule", [role(["superadmin", "manager", "saler"])], scheduleOrderValidation, asyncHandler(orderController.scheduleOrder));

// ==================== Prepare Order ====================
// "/prepare" (New -> Preparing) is kept only so any already-in-flight
// client/integration using the old intermediate step keeps working - the
// new workflow's "Ship Order" action calls "/prepared" directly instead.

router.patch("/:id/prepare", [role(["superadmin", "manager"])], orderActionValidation, asyncHandler(orderController.startPreparing));

router.patch("/:id/prepared", [role(["superadmin", "manager"])], orderActionValidation, asyncHandler(orderController.markPrepared));

// ==================== Revert To New ====================

router.patch("/:id/revert-to-new", [role(["superadmin", "manager"])], orderActionValidation, asyncHandler(orderController.revertToNew));

// ==================== Dispatch Order ====================

router.patch("/:id/dispatch", [role(["superadmin", "manager"])], orderActionValidation, asyncHandler(orderController.dispatchOrder));

// ==================== Revert To Prepared ====================

router.patch("/:id/revert-to-prepared", [role(["superadmin", "manager"])], orderActionValidation, asyncHandler(orderController.revertToPrepared));

// ==================== Deliver Order ====================

router.patch("/:id/deliver", [role(["superadmin", "manager", "saler", "follow-up"])], orderActionValidation, asyncHandler(orderController.deliverOrder));

// ==================== Revert To Shipped ====================

router.patch("/:id/revert-to-shipped", [role(["superadmin"])], orderActionValidation, asyncHandler(orderController.revertToShipped));

// ==================== Return Order ====================

router.post("/:id/returns", [role(["superadmin", "manager", "saler", "follow-up"])], returnOrderValidation, asyncHandler(orderController.returnOrderItems));

// ==================== Set Al-Waseet Shipping Location ====================
// Stores the Al-Waseet city/region mapping for this order - never a live
// Al-Waseet call that registers anything. Gated to the same roles as
// prepare/dispatch (superadmin/manager), matching the architecture's
// shipping-prep role pattern.

router.patch("/:id/shipping/location", [role(["superadmin", "manager"])], setShippingLocationValidation, asyncHandler(orderController.setShippingLocation));

// ==================== Register Shipment (Al-Waseet) ====================
// Same role gate as prepare/dispatch - registering a shipment is
// shipping-prep/fulfillment work, not something every order-creating role
// should be able to trigger.

router.post("/:id/shipping/register", [role(["superadmin", "manager"])], orderIdValidation, asyncHandler(orderController.registerShipment));

// ==================== Get Shipping Receipt (Proxy) ====================
// No extra role restriction beyond auth + the order's own visibility scope
// (orderHelper.scope) - same as viewing the order itself.

router.get("/:id/shipping/receipt", orderIdValidation, asyncHandler(orderController.getShippingReceipt));

// ==================== Order Status History ====================

router.get("/:id/history", orderIdValidation, asyncHandler(orderController.getOrderStatusHistory));

// ==================== Order Issues ====================
// Create/view are open to the same roles that can already deliver/return an
// order (orderHelper.isFollowUp) - reopening is stricter (superadmin/
// manager only), matching the backward-transition permission pattern above.

router.post("/:id/issues", [role(["superadmin", "manager", "saler", "follow-up"])], orderIdValidation, asyncHandler(orderIssueController.createIssue));

router.get("/:id/issues", orderIdValidation, asyncHandler(orderIssueController.getOrderIssues));

router.patch("/:id/issues/:issueId/note", [role(["superadmin", "manager", "saler", "follow-up"])], issueIdValidation, asyncHandler(orderIssueController.addNote));

router.patch("/:id/issues/:issueId/follow-up", [role(["superadmin", "manager", "saler", "follow-up"])], issueIdValidation, asyncHandler(orderIssueController.startFollowUp));

router.patch("/:id/issues/:issueId/resolve", [role(["superadmin", "manager", "saler", "follow-up"])], issueIdValidation, asyncHandler(orderIssueController.resolveIssue));

router.patch("/:id/issues/:issueId/reopen", [role(["superadmin", "manager"])], issueIdValidation, asyncHandler(orderIssueController.reopenIssue));

// ==================== Manual Al-Waseet Issue Sync ====================
// Same role gate as createIssue (isFollowUp) - pulling the current
// shipment status/notes and importing any real issue is follow-up work,
// not a mutation of the order itself.

router.post("/:id/issues/sync-alwaseet", [role(["superadmin", "manager", "saler", "follow-up"])], orderIdValidation, asyncHandler(orderIssueController.syncAlwaseetIssues));

// ==================== Export Router ====================

module.exports = router;
