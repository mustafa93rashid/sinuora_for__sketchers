const Order = require("../models/order.model");
const OrderStatusHistory = require("../models/orderStatusHistory.model");

const orderHelper = require("../helpers/order.helper");
const orderIssueHelper = require("../helpers/orderIssue.helper");
const alwaseetService = require("../services/alwaseet.service");
const { buildPagination, buildPaginationResponse } = require("../helpers/pagination.helper");

// ==================== Order Controller ====================

class OrderController {


  // ==================== Create Order ====================

  createOrder = async (req, res) => {
    const result = await orderHelper.createOrder({ user: req.user, body: req.body, key: req.get("Idempotency-Key") });
    return res.status(result.replayed ? 200 : 201).json({ success: true, replayed: result.replayed, data: { order: result.order } });
  };

  // ==================== Get Orders ====================

  getOrders = async (req, res) => {
    const {
      page = 1, limit = 20, status, createdBy, search,
      governorate, dateFrom, dateTo, sortBy, sortOrder, awaitingStock,
    } = (req.validatedQuery || {});

    const filter = orderHelper.buildOrderMatch(req.user, { status, createdBy, governorate, search, dateFrom, dateTo, awaitingStock });
    const sort = orderHelper.buildOrderSort({ sortBy, sortOrder });
    const { skip } = buildPagination(page, limit);

    const [orders, totalOrders] = await Promise.all([
      Order.find(filter)
        .populate({ path: "items.product", select: "images primaryImageId" })
        .populate({ path: "items.variant", select: "imageId" })
        .populate({ path: "items.incomingBatch", select: "estimatedArrivalDate status" })
        .populate({ path: "createdBy", select: "fullName avatar" })
        .sort(sort)
        .skip(skip)
        .limit(Number(limit)),
      Order.countDocuments(filter),
    ]);

    // One aggregation bounded to this page's order ids - never one query
    // per row (section 10: no N+1) - powers the Orders table's compact
    // unresolved-issue indicator (section 9).
    const issuesByOrder = await orderIssueHelper.summarizeForOrders(orders.map((order) => order._id));

    return res.status(200).json({
      success: true,
      message: "تم جلب الطلبات بنجاح",
      results: orders.length,
      pagination: buildPaginationResponse(page, limit, totalOrders),
      data: {
        orders: orders.map((order) => ({
          ...orderHelper.serialize(order, req.user),
          issuesSummary: issuesByOrder.get(String(order._id)) || null,
        })),
      },
    });
  };

  // ==================== Get Order Statistics ====================

  getOrderStats = async (req, res) => {
    const { createdBy, search, governorate, dateFrom, dateTo } = (req.validatedQuery || {});

    const stats = await orderHelper.getOrderStats(req.user, { createdBy, search, governorate, dateFrom, dateTo });

    return res.status(200).json({
      success: true,
      message: "تم جلب إحصائيات الطلبات بنجاح",
      data: { stats },
    });
  };

  // ==================== Get Order By Id ====================

  getOrderById = async (req, res) => {
    const { id } = req.params;

    const order = await Order.findOne({ $and: [{ _id: id }, orderHelper.scope(req.user)] })
      .populate({ path: "items.product", select: "images primaryImageId" })
      .populate({ path: "items.variant", select: "imageId" })
      .populate({ path: "items.incomingBatch", select: "estimatedArrivalDate status" })
      .populate({ path: "createdBy", select: "fullName avatar" })
      .populate({ path: "scheduledBy", select: "fullName" })
      .populate({ path: "shipping.registeredBy", select: "fullName" });

    if (!order) {
      return res.status(404).json({
        success: false,
        message: "الطلب غير موجود",
      });
    }

    const [statusHistory, issueDocs] = await Promise.all([
      OrderStatusHistory.find({ order: order._id })
        .populate("changedBy", "fullName email role avatar")
        .sort({ createdAt: 1, _id: 1 }),
      orderIssueHelper.findForOrder(order._id),
    ]);

    const issues = issueDocs.map((issue) => orderIssueHelper.serialize(issue));
    // Folds every issue's append-only events into the same chronological
    // feed the order's own status history already renders (section 6),
    // without touching OrderStatusHistory's own strict schema.
    const history = orderIssueHelper.mergeActivity(statusHistory, issues);

    return res.status(200).json({
      success: true,
      message: "تم جلب الطلب بنجاح",
      data: { order: orderHelper.serialize(order, req.user), history, issues },
    });
  };

 // ==================== Update Order ====================

  // ==================== Update Order ====================

  updateOrder = async (req, res) => {
    const result = await orderHelper.updateOrder({ user: req.user, id: req.params.id, body: req.body });
    return res.status(200).json({ success: true, data: { order: result.order } });
  };


  // ==================== Cancel Order ====================

  cancelOrder = async (req, res) => {
    const { id } = req.params;
    const { reason, note } = req.body;

    const result = await orderHelper.cancelOrder({
      user: req.user,
      id,
      body: { reason, note },
    });

    return res.status(200).json({
      success: true,
      message: "تم إلغاء الطلب بنجاح",
      replayed: result.replayed,
      data: { order: result.order },
    });
  };

  // ==================== Start Preparing ====================

  startPreparing = async (req, res) => {
    const { id } = req.params;
    const { reason, note } = req.body;

    const result = await orderHelper.startPreparing({
      user: req.user,
      id,
      body: { reason, note },
    });

    return res.status(200).json({
      success: true,
      message: "الطلب الآن قيد التجهيز",
      data: { order: result.order },
    });
  };

  // ==================== Schedule / Reschedule Order ====================

  scheduleOrder = async (req, res) => {
    const { id } = req.params;
    const { reason, scheduledDate, scheduledTime, note } = req.body;

    const result = await orderHelper.scheduleOrder({
      user: req.user,
      id,
      body: { reason, scheduledDate, scheduledTime, note },
    });

    return res.status(200).json({
      success: true,
      message: "تم جدولة الطلب بنجاح",
      data: { order: result.order },
    });
  };

  // ==================== Mark Prepared ====================

  markPrepared = async (req, res) => {
    const { id } = req.params;
    const { reason, note } = req.body;

    const result = await orderHelper.markPrepared({
      user: req.user,
      id,
      body: { reason, note },
    });

    return res.status(200).json({
      success: true,
      message: "تم تجهيز الطلب بنجاح",
      data: { order: result.order },
    });
  };

  // ==================== Revert To New ====================

  revertToNew = async (req, res) => {
    const { id } = req.params;
    const { reason, note } = req.body;

    const result = await orderHelper.revertToNew({
      user: req.user,
      id,
      body: { reason, note },
    });

    return res.status(200).json({
      success: true,
      message: "تمت إعادة الطلب إلى جديد",
      data: { order: result.order },
    });
  };

  // ==================== Revert To Prepared ====================

  revertToPrepared = async (req, res) => {
    const { id } = req.params;
    const { reason, note } = req.body;

    const result = await orderHelper.revertToPrepared({
      user: req.user,
      id,
      body: { reason, note },
    });

    return res.status(200).json({
      success: true,
      message: "تم التراجع عن شحن الطلب",
      data: { order: result.order },
    });
  };

  // ==================== Revert To Shipped ====================

  revertToShipped = async (req, res) => {
    const { id } = req.params;
    const { reason, note } = req.body;

    const result = await orderHelper.revertToShipped({
      user: req.user,
      id,
      body: { reason, note },
    });

    return res.status(200).json({
      success: true,
      message: "تم التراجع عن تسليم الطلب",
      data: { order: result.order },
    });
  };

  // ==================== Dispatch Order ====================

  dispatchOrder = async (req, res) => {
    const { id } = req.params;
    const { reason, note } = req.body;

    const result = await orderHelper.dispatchOrder({
      user: req.user,
      id,
      body: { reason, note },
    });

    return res.status(200).json({
      success: true,
      message: "تم شحن الطلب بنجاح",
      data: { order: result.order },
    });
  };

  // ==================== Deliver Order ====================

  deliverOrder = async (req, res) => {
    const { id } = req.params;
    const { reason, note } = req.body;

    const result = await orderHelper.deliverOrder({
      user: req.user,
      id,
      body: { reason, note },
    });

    return res.status(200).json({
      success: true,
      message: "تم تسليم الطلب بنجاح",
      data: { order: result.order },
    });
  };

  // ==================== Return Order Items ====================

  returnOrderItems = async (req, res) => {
    const { id } = req.params;
    const { items, reason, note } = req.body;

    const result = await orderHelper.returnOrderItems({
      user: req.user,
      id,
      body: { items, reason, note },
      key: req.get("Idempotency-Key"),
    });

    return res.status(200).json({
      success: true,
      message: "تم إرجاع عناصر الطلب بنجاح",
      replayed: result.replayed,
      data: {
        order: result.order,
        ...(result.orderReturn && { orderReturn: result.orderReturn }),
      },
    });
  };

  // ==================== Set Al-Waseet Shipping Location ====================

  setShippingLocation = async (req, res) => {
    const { id } = req.params;
    const { regionId } = req.body;

    const result = await orderHelper.setShippingLocation({
      user: req.user,
      id,
      regionId,
    });

    return res.status(200).json({
      success: true,
      message: "تم تحديد موقع الشحن بنجاح",
      data: { order: result.order },
    });
  };

  // ==================== Register Shipment (Al-Waseet) ====================

  registerShipment = async (req, res) => {
    const { id } = req.params;

    const result = await orderHelper.registerShipment({ user: req.user, id });

    return res.status(200).json({
      success: true,
      message: "تم تسجيل الشحنة بنجاح",
      data: { order: result.order },
    });
  };

  // ==================== Get Shipping Receipt (Proxy) ====================
  // Streams the official Al-Waseet receipt PDF through the Backend - the
  // raw, token-bearing qr_link is never sent to the Dashboard (see
  // orderHelper.getRawShippingReceiptUrl / alwaseetService.fetchReceiptPdf).

  getShippingReceipt = async (req, res) => {
    const { id } = req.params;

    const url = await orderHelper.getRawShippingReceiptUrl(req.user, id);

    if (!url) {
      return res.status(404).json({
        success: false,
        message: "لا يوجد إيصال متاح لهذا الطلب",
      });
    }

    const { buffer, contentType } = await alwaseetService.fetchReceiptPdf(url);
    const disposition = req.query.download === "1" ? "attachment" : "inline";

    res.setHeader("Content-Type", contentType);
    res.setHeader(
      "Content-Disposition",
      `${disposition}; filename="alwaseet-receipt.pdf"`
    );

    return res.status(200).send(buffer);
  };

  // ==================== Get Order Status History ====================

  getOrderStatusHistory = async (req, res) => {
    const { id } = req.params;

    const order = await Order.findOne({
      $and: [{ _id: id }, orderHelper.scope(req.user)],
    }).select("_id");

    if (!order) {
      return res.status(404).json({
        success: false,
        message: "الطلب غير موجود",
      });
    }

    const history = await OrderStatusHistory.find({ order: order._id })
      .populate("changedBy", "fullName email role")
      .sort({ createdAt: 1, _id: 1 });

    return res.status(200).json({
      success: true,
      message: "تم جلب سجل حالة الطلب بنجاح",
      results: history.length,
      data: { history },
    });
  };
}

// ==================== Export Controller ====================

module.exports = new OrderController();