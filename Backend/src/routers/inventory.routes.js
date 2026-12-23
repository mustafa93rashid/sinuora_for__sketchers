const express = require("express");

const router = express.Router();

const auth = require("../middlewares/auth");

const role = require("../middlewares/role");

const { createGeneralApiLimiter } = require("../middlewares/limiter");

const asyncHandler = require("../utils/asyncHandler");

const inventoryController = require("../controllers/inventory.controller");

const { addStockValidation, adjustStockValidation, variantInventoryValidation, getInventoryValidation, getInventoryTransactionsValidation, getVariantTransactionsValidation } = require("../validation/inventory.validation");

const {
  createIncomingBatchValidation,
  updateIncomingBatchValidation,
  receiveIncomingBatchValidation,
  cancelIncomingBatchValidation,
  incomingBatchIdValidation,
  variantIdValidation: incomingVariantIdValidation,
} = require("../validation/incomingBatch.validation");

router.use(auth);
router.use(createGeneralApiLimiter());

// ==================== Inventory ====================

router.get("/", getInventoryValidation, asyncHandler(inventoryController.getInventory));

// ==================== Inventory Transactions ====================

router.get("/transactions", [role(["superadmin", "manager"])], getInventoryTransactionsValidation, asyncHandler(inventoryController.getInventoryTransactions));

// ==================== Variant Inventory ====================

router.get("/variant/:variantId", variantInventoryValidation, asyncHandler(inventoryController.getVariantInventory));

// ==================== Variant Transactions ====================

router.get("/variant/:variantId/transactions", [role(["superadmin", "manager"])], getVariantTransactionsValidation, asyncHandler(inventoryController.getVariantTransactions));

// ==================== Add Stock ====================

router.post("/variant/:variantId/add", [role(["superadmin", "manager"])], addStockValidation, asyncHandler(inventoryController.addStock));

// ==================== Adjust Stock ====================

router.patch("/variant/:variantId/adjust", [role(["superadmin", "manager"])], adjustStockValidation, asyncHandler(inventoryController.adjustStock));

// ==================== Inventory Summary (Section 10) ====================

router.get("/summary", asyncHandler(inventoryController.getInventorySummary));

// ==================== Incoming Inventory Batches (Sections 3, 5, 6) ====================

router.get("/variant/:variantId/incoming", incomingVariantIdValidation, asyncHandler(inventoryController.getIncomingBatches));

router.post("/variant/:variantId/incoming", [role(["superadmin", "manager"])], createIncomingBatchValidation, asyncHandler(inventoryController.createIncomingBatch));

router.patch("/incoming/:batchId", [role(["superadmin", "manager"])], updateIncomingBatchValidation, asyncHandler(inventoryController.updateIncomingBatch));

router.post("/incoming/:batchId/receive", [role(["superadmin", "manager"])], receiveIncomingBatchValidation, asyncHandler(inventoryController.receiveIncomingBatch));

router.patch("/incoming/:batchId/cancel", [role(["superadmin", "manager"])], cancelIncomingBatchValidation, asyncHandler(inventoryController.cancelIncomingBatch));

router.get("/incoming/:batchId/history", [role(["superadmin", "manager"])], incomingBatchIdValidation, asyncHandler(inventoryController.getIncomingBatchHistory));

// ==================== Export ====================

module.exports = router;
