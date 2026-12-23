const orderIssueHelper = require("../helpers/orderIssue.helper");

// ==================== Order Issue Controller ====================

class OrderIssueController {
  // ==================== Create Issue ====================

  createIssue = async (req, res) => {
    const { id } = req.params;

    const result = await orderIssueHelper.createIssue({
      user: req.user,
      id,
      body: req.body,
      key: req.get("Idempotency-Key"),
    });

    return res.status(result.replayed ? 200 : 201).json({
      success: true,
      message: "تم تسجيل المشكلة بنجاح",
      replayed: result.replayed,
      data: { issue: result.issue },
    });
  };

  // ==================== Get Issues For Order ====================

  getOrderIssues = async (req, res) => {
    const { id } = req.params;

    const result = await orderIssueHelper.getIssuesForOrder({
      user: req.user,
      orderId: id,
    });

    return res.status(200).json({
      success: true,
      message: "تم جلب إشكالات الطلب بنجاح",
      results: result.issues.length,
      data: { issues: result.issues },
    });
  };

  // ==================== Add Follow-up Note ====================

  addNote = async (req, res) => {
    const { issueId } = req.params;

    const result = await orderIssueHelper.addNote({
      user: req.user,
      issueId,
      note: req.body.note,
    });

    return res.status(200).json({
      success: true,
      message: "تمت إضافة الملاحظة بنجاح",
      data: { issue: result.issue },
    });
  };

  // ==================== Start Follow-up ====================

  startFollowUp = async (req, res) => {
    const { issueId } = req.params;

    const result = await orderIssueHelper.startFollowUp({
      user: req.user,
      issueId,
    });

    return res.status(200).json({
      success: true,
      message: "تم بدء متابعة المشكلة",
      data: { issue: result.issue },
    });
  };

  // ==================== Resolve Issue ====================

  resolveIssue = async (req, res) => {
    const { issueId } = req.params;

    const result = await orderIssueHelper.resolveIssue({
      user: req.user,
      issueId,
      resolution: req.body.resolution,
    });

    return res.status(200).json({
      success: true,
      message: "تم حل المشكلة بنجاح",
      data: { issue: result.issue },
    });
  };

  // ==================== Reopen Issue ====================

  reopenIssue = async (req, res) => {
    const { issueId } = req.params;

    const result = await orderIssueHelper.reopenIssue({
      user: req.user,
      issueId,
      note: req.body.note,
    });

    return res.status(200).json({
      success: true,
      message: "تمت إعادة فتح المشكلة",
      data: { issue: result.issue },
    });
  };

  // ==================== Issues Tab Listing ====================

  listIssues = async (req, res) => {
    const {
      status,
      type,
      priority,
      source,
      createdBy,
      search,
      dateFrom,
      dateTo,
      page = 1,
      limit = 20,
    } = req.validatedQuery || {};

    const [result, stats] = await Promise.all([
      orderIssueHelper.listIssues(req.user, {
        status,
        type,
        priority,
        source,
        createdBy,
        search,
        dateFrom,
        dateTo,
        page,
        limit,
      }),
      orderIssueHelper.getIssuesStats(req.user, { search, dateFrom, dateTo }),
    ]);

    return res.status(200).json({
      success: true,
      message: "تم جلب الطلبات ذات الإشكالات بنجاح",
      results: result.rows.length,
      pagination: result.pagination,
      data: { rows: result.rows, stats },
    });
  };

  // ==================== Manual Al-Waseet Issue Sync ====================

  syncAlwaseetIssues = async (req, res) => {
    const { id } = req.params;

    const result = await orderIssueHelper.syncOrderFromAlwaseet({
      user: req.user,
      id,
    });

    return res.status(200).json({
      success: true,
      message: result.triggered
        ? "تمت المزامنة وتسجيل/تحديث إشكال تلقائياً"
        : "تمت المزامنة - لا يوجد إشكال جديد",
      data: { order: result.order, synced: result.synced, triggered: Boolean(result.triggered) },
    });
  };
}

// ==================== Export Controller ====================

module.exports = new OrderIssueController();
