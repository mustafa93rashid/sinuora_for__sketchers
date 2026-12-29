const crypto = require("node:crypto");
const mongoose = require("mongoose");

const input = require("./orderInput.helper");
const { buildPagination, buildPaginationResponse } = require("./pagination.helper");

const Order = require("../models/order.model");
const {
  OrderIssue,
  ISSUE_TYPES,
  ISSUE_PRIORITIES,
  ISSUE_STATUSES,
  ISSUE_SOURCES,
} = require("../models/orderIssue.model");
const AlwaseetSyncEvent = require("../models/alwaseetSyncEvent.model");
const { AlwaseetSyncStatus, SINGLETON_ID } = require("../models/alwaseetSyncStatus.model");

const orderHelper = require("./order.helper");
const alwaseetService = require("../services/alwaseet.service");
const {
  RETURN_STATUS_IDS,
  DELIVERY_FAILURE_STATUS_IDS,
  CUSTOMER_REFUSAL_STATUS_IDS,
  getStatusLabel,
  isMeaningfulIssueNote,
} = require("../config/alwaseetStatuses");
const config = require("../config/alwaseet");

// ==================== Priority Ranking ====================
// Shared by every aggregation below that needs "highest unresolved
// priority" for an order (section 9's Orders-table indicator and section
// 7's Issues-tab row) - urgent always outranks high, which outranks normal.

const PRIORITY_RANK = { urgent: 3, high: 2, normal: 1 };
const PRIORITY_BY_RANK = { 3: "urgent", 2: "high", 1: "normal" };

const PRIORITY_RANK_EXPR = {
  $switch: {
    branches: [
      { case: { $eq: ["$priority", "urgent"] }, then: 3 },
      { case: { $eq: ["$priority", "high"] }, then: 2 },
    ],
    default: 1,
  },
};

// ==================== Activity Labels ====================
// Arabic labels for every append-only issue event, reused wherever an
// issue event is folded into the order's own chronological activity feed
// (section 6).

const ISSUE_EVENT_LABELS = {
  created: "تم تسجيل مشكلة",
  started_follow_up: "تم بدء متابعة المشكلة",
  note_added: "تمت إضافة ملاحظة",
  resolved: "تم حل المشكلة",
  reopened: "تمت إعادة فتح المشكلة",
  alwaseet_detected: "تم تسجيل إشكال تلقائياً من شركة الوسيط",
  alwaseet_notes_updated: "تم تحديث ملاحظات مندوب التوصيل",
  alwaseet_delivery_failed: "تعذر تسليم الطلب",
  alwaseet_customer_refused: "رفض الزبون استلام الطلب",
  alwaseet_return_status: "تم تحديث حالة المرتجع لدى شركة الوسيط",
};

// ==================== Order Issue Helper ====================

class OrderIssueHelper {
  // ==================== Error Handler ====================

  fail = (message, statusCode = 400) => {
    throw Object.assign(new Error(message), { statusCode });
  };

  // ==================== Generate Issue Number ====================

  generateIssueNumber = () =>
    `ISS-${crypto.randomUUID().replace(/-/g, "").slice(0, 16).toUpperCase()}`;

  // ==================== Idempotency Hash ====================

  createHash = (body) =>
    crypto.createHash("sha256").update(JSON.stringify(body)).digest("hex");

  // ==================== Serialize Document ====================

  serialize = (issue) => {
    if (!issue) return null;

    const value =
      typeof issue.toObject === "function"
        ? issue.toObject({ virtuals: true })
        : JSON.parse(JSON.stringify(issue));

    delete value.idempotencyKey;
    delete value.idempotencyHash;

    return value;
  };

  // ==================== Normalize Create Payload ====================

  normalizeCreate = (value) => {
    input.object(value, ["type", "description", "priority", "attachments"]);

    if (!ISSUE_TYPES.includes(value.type)) {
      this.fail("نوع المشكلة غير صالح");
    }

    const description = input.text(value.description, 1000, true);
    const priority = value.priority === undefined ? "normal" : value.priority;

    if (!ISSUE_PRIORITIES.includes(priority)) {
      this.fail("الأولوية غير صالحة");
    }

    return {
      type: value.type,
      description,
      priority,
      attachments: this.normalizeAttachments(value.attachments),
    };
  };

  normalizeAttachments = (value) => {
    if (value === undefined) return [];

    if (!Array.isArray(value) || value.length > 5) {
      this.fail("لا يمكن إرفاق أكثر من 5 مرفقات");
    }

    return value.map((attachment) => {
      input.object(attachment, ["url", "name"]);

      return {
        url: this.normalizeAttachmentUrl(attachment.url),
        name: input.text(attachment.name, 200),
      };
    });
  };

  // Only http/https may be stored - every other scheme (javascript:, data:,
  // vbscript:, ...) is rejected outright, since this value is later
  // rendered as a clickable <a href> on the Order Details page (section 5)
  // and an unvalidated scheme there is a stored-XSS vector.

  normalizeAttachmentUrl = (value) => {
    const text = input.text(value, 2000, true);

    let parsed;

    try {
      parsed = new URL(text);
    } catch {
      this.fail("رابط المرفق غير صالح");
    }

    if (!["http:", "https:"].includes(parsed.protocol)) {
      this.fail("رابط المرفق غير صالح");
    }

    return text;
  };

  // ==================== Notify ====================
  // Best-effort - Socket.IO may not be initialized (e.g. under test), and a
  // missed notification must never fail the underlying issue action.

  notify = (order, issue, event) => {
    try {
      const { emitToRoles } = require("../config/socket");
      const roles = ["superadmin", "manager", "follow-up"];
      const payload = {
        orderId: String(order._id),
        orderNumber: order.orderNumber,
        issueId: String(issue._id),
        issueNumber: issue.issueNumber,
        priority: issue.priority,
      };

      if (event === "created") {
        emitToRoles(roles, "order-issue:created", payload);

        if (issue.priority === "urgent") {
          emitToRoles(roles, "order-issue:urgent", payload);
        }
      } else if (event === "resolved") {
        emitToRoles(roles, "order-issue:resolved", payload);
      } else if (event === "reopened") {
        emitToRoles(roles, "order-issue:reopened", payload);
      }
    } catch {
      // Notifications are best-effort.
    }
  };

  // ==================== Notify (Al-Waseet Provenance) ====================
  // Section 6 - "authorized managers and follow-up employees" (same
  // recipient set as `notify` above, deliberately excluding saler).
  // Duplicate-notification prevention comes from the duplicate-issue
  // prevention upstream (section 3): this is only ever called once per
  // successfully-recorded new issue or follow-up event, never for an
  // already-applied provider signature (see syncOrderFromAlwaseet).

  notifyAlwaseetEvent = (order, issue, action) => {
    try {
      const { emitToRoles } = require("../config/socket");
      const roles = ["superadmin", "manager", "follow-up"];
      const payload = {
        orderId: String(order._id),
        orderNumber: order.orderNumber,
        issueId: String(issue._id),
        issueNumber: issue.issueNumber,
        action,
        externalStatus: issue.externalStatus,
      };

      const eventByAction = {
        alwaseet_detected: "order-issue:alwaseet-detected",
        alwaseet_notes_updated: "order-issue:alwaseet-updated",
        alwaseet_delivery_failed: "order-issue:alwaseet-delivery-failed",
        alwaseet_customer_refused: "order-issue:alwaseet-customer-refused",
        alwaseet_return_status: "order-issue:alwaseet-return-status",
      };

      const eventName = eventByAction[action];
      if (eventName) emitToRoles(roles, eventName, payload);
    } catch {
      // Notifications are best-effort.
    }
  };

  // ==================== Accessible Issue ====================
  // Resolves an issue and re-validates the caller can still reach its
  // parent order under the SAME role-scoping rules as every other order
  // action (orderHelper.scope) - a saler can only manage issues on their
  // own orders, follow-up only on orders they can otherwise see, etc.

  getAccessibleIssue = async (user, issueId) => {
    if (!mongoose.isValidObjectId(issueId)) {
      this.fail("معرّف المشكلة غير صالح");
    }

    const issue = await OrderIssue.findById(issueId);

    if (!issue) {
      this.fail("المشكلة غير موجودة", 404);
    }

    await orderHelper.getAccessibleOrder(user, issue.order);

    return issue;
  };

  // ==================== Create Issue ====================
  // Deliberately NOT wrapped in a transaction and touches nothing on the
  // Order document itself - section 3 requires issue creation to be fully
  // independent of status, inventory, reservations, returns and financial
  // calculations. The unique (order, createdBy, idempotencyKey) index is
  // what actually guards against duplicate submissions.

  createIssue = async ({ user, id, body, key }) => {
    if (!orderHelper.isFollowUp(user)) {
      this.fail("ليست لديك صلاحية لتنفيذ هذا الإجراء", 403);
    }

    const normalized = this.normalizeCreate(body);
    key = input.key(key);
    const hash = this.createHash(normalized);

    const replay = async () => {
      const existing = await OrderIssue.findOne({
        order: id,
        createdBy: user._id,
        idempotencyKey: key,
      });

      if (!existing) return null;

      if (existing.idempotencyHash !== hash) {
        this.fail(
          "تم استخدام مفتاح Idempotency-Key نفسه مسبقًا ببيانات مختلفة",
          409
        );
      }

      return { issue: this.serialize(existing), replayed: true };
    };

    const existingReplay = await replay();
    if (existingReplay) return existingReplay;

    const order = await orderHelper.getAccessibleOrder(user, id);

    if (!["Out For Delivery", "Delivered"].includes(order.status)) {
      this.fail(
        "يمكن تسجيل مشكلة فقط للطلبات المشحونة أو المسلَّمة",
        409
      );
    }

    const issue = new OrderIssue({
      order: order._id,
      issueNumber: this.generateIssueNumber(),
      ...normalized,
      createdBy: user._id,
      idempotencyKey: key,
      idempotencyHash: hash,
      events: [{ action: "created", performedBy: user._id }],
    });

    try {
      await issue.save();
    } catch (error) {
      if (error.code === 11000) {
        const replayed = await replay();
        if (replayed) return replayed;
      }

      throw error;
    }

    this.notify(order, issue, "created");

    return { issue: this.serialize(issue), replayed: false };
  };

  // ==================== Add Follow-up Note ====================

  addNote = async ({ user, issueId, note }) => {
    if (!orderHelper.isFollowUp(user)) {
      this.fail("ليست لديك صلاحية لتنفيذ هذا الإجراء", 403);
    }

    const text = input.text(note, 1000, true);
    const issue = await this.getAccessibleIssue(user, issueId);

    issue.events.push({ action: "note_added", note: text, performedBy: user._id });

    await issue.save();

    return { issue: this.serialize(issue) };
  };

  // ==================== Start Follow-up ====================

  startFollowUp = async ({ user, issueId }) => {
    if (!orderHelper.isFollowUp(user)) {
      this.fail("ليست لديك صلاحية لتنفيذ هذا الإجراء", 403);
    }

    const issue = await this.getAccessibleIssue(user, issueId);

    if (issue.status !== "open") {
      this.fail("يمكن بدء المتابعة فقط لمشكلة مفتوحة", 409);
    }

    issue.status = "in_progress";
    issue.events.push({ action: "started_follow_up", performedBy: user._id });

    await issue.save();

    return { issue: this.serialize(issue) };
  };

  // ==================== Resolve Issue ====================

  resolveIssue = async ({ user, issueId, resolution }) => {
    if (!orderHelper.isFollowUp(user)) {
      this.fail("ليست لديك صلاحية لتنفيذ هذا الإجراء", 403);
    }

    const text = input.text(resolution, 1000, true);
    const issue = await this.getAccessibleIssue(user, issueId);

    if (issue.status === "resolved") {
      this.fail("المشكلة محلولة مسبقًا", 409);
    }

    issue.status = "resolved";
    issue.resolvedBy = user._id;
    issue.resolvedAt = new Date();
    issue.resolution = text;
    issue.events.push({ action: "resolved", resolution: text, performedBy: user._id });

    await issue.save();

    const order = await Order.findById(issue.order).select("orderNumber");
    if (order) this.notify(order, issue, "resolved");

    return { issue: this.serialize(issue) };
  };

  // ==================== Reopen Issue ====================
  // Stricter than the other issue actions (superadmin/manager only),
  // matching the same "reversals need stronger authorization" pattern
  // used for order-status backward transitions elsewhere in this module.

  reopenIssue = async ({ user, issueId, note }) => {
    if (!orderHelper.isAdmin(user)) {
      this.fail("ليست لديك صلاحية لتنفيذ هذا الإجراء", 403);
    }

    const issue = await this.getAccessibleIssue(user, issueId);

    if (issue.status !== "resolved") {
      this.fail("لا يمكن إعادة فتح مشكلة غير محلولة", 409);
    }

    issue.status = "open";
    issue.resolvedBy = null;
    issue.resolvedAt = null;
    issue.resolution = null;
    issue.events.push({
      action: "reopened",
      note: note ? input.text(note, 1000) : undefined,
      performedBy: user._id,
    });

    await issue.save();

    const order = await Order.findById(issue.order).select("orderNumber");
    if (order) this.notify(order, issue, "reopened");

    return { issue: this.serialize(issue) };
  };

  // ==================== List Issues For One Order ====================
  // Used internally by order.controller's getOrderById, which has already
  // validated scope access to the order itself - no redundant re-check.

  findForOrder = (orderId) =>
    OrderIssue.find({ order: orderId })
      .populate("createdBy", "fullName avatar")
      .populate("resolvedBy", "fullName avatar")
      .populate("events.performedBy", "fullName avatar")
      .sort({ createdAt: 1, _id: 1 });

  // ==================== Get Issues For Order (standalone) ====================

  getIssuesForOrder = async ({ user, orderId }) => {
    await orderHelper.getAccessibleOrder(user, orderId);

    const issues = await this.findForOrder(orderId);

    return { issues: issues.map((issue) => this.serialize(issue)) };
  };

  // ==================== Al-Waseet Delivery Issue Sync ====================
  // Section 1/2/3/8/9. The ONLY code path that ever creates a
  // source:"alwaseet" OrderIssue. Never touches order.status, inventory,
  // OrderReturn, or any financial field - it reads a shipment's current
  // provider status/notes and either leaves a bookkeeping trail
  // (order.shipping.externalStatus/externalStatusId/lastSyncedAt) or also
  // records/updates an OrderIssue, nothing else.

  // Decides whether a provider record is issue-worthy at all, and which of
  // the three verified categories it falls into when it is. Returns null
  // ("nothing to do") when neither meaningful notes nor a mapped status id
  // is present - never invents a trigger for an unmapped id (see
  // config/alwaseetStatuses.js).

  classifyProviderEvent = ({ statusId, issueNotes }) => {
    const id = statusId != null ? String(statusId) : null;
    const hasNotes = isMeaningfulIssueNote(issueNotes);
    const isReturn = Boolean(id) && RETURN_STATUS_IDS.includes(id);
    const isRefusal = Boolean(id) && CUSTOMER_REFUSAL_STATUS_IDS.includes(id);
    const isFailure = Boolean(id) && DELIVERY_FAILURE_STATUS_IDS.includes(id);

    if (!hasNotes && !isReturn && !isRefusal && !isFailure) return null;

    // A verified status transition is more specific than a free-text note,
    // so it drives the action/label when both fire on the same poll - the
    // driver's note (if any) still becomes/joins the description either way.
    if (isReturn) return "alwaseet_return_status";
    if (isRefusal) return "alwaseet_customer_refused";
    if (isFailure) return "alwaseet_delivery_failed";
    return "alwaseet_detected";
  };

  // Deterministic digest of the exact provider event - the actual
  // duplicate-prevention key (section 3), enforced by the unique partial
  // index on events.providerSignature, not by application-level locking.

  buildProviderSignature = ({ externalShipmentId, statusId, issueNotes, providerUpdatedAt }) =>
    crypto
      .createHash("sha256")
      .update(
        JSON.stringify([
          externalShipmentId,
          statusId ?? "",
          typeof issueNotes === "string" ? issueNotes.trim() : "",
          providerUpdatedAt || "",
        ])
      )
      .digest("hex");

  buildIssueDescription = ({ issueNotes, statusLabel }) => {
    if (isMeaningfulIssueNote(issueNotes)) return issueNotes.trim();
    if (statusLabel) return `تحديث حالة الشحنة لدى شركة الوسيط: ${statusLabel}`;
    return "تحديث تلقائي من شركة الوسيط";
  };

  // Applies ONE Al-Waseet order record (the shape returned by
  // getMerchantOrders/getOrdersByIdsBulk - id, status_id, status,
  // issue_notes, updated_at) to the matching Sinuora order: always
  // refreshes the shipment bookkeeping, and creates/follows-up an
  // OrderIssue only when classifyProviderEvent finds a real trigger.
  // Shared by both the manual single-order sync and the bulk sweep.

  applyProviderRecord = async ({ order, record }) => {
    const externalShipmentId = String(record.id ?? order.shipping.externalOrderId);
    const statusId = record.status_id != null ? String(record.status_id) : null;
    const statusLabel = record.status || getStatusLabel(statusId) || null;
    const providerUpdatedAt = record.updated_at ? new Date(record.updated_at) : null;

    // Section 8 - this is the entire effect on the Order document itself:
    // three read-only-from-Al-Waseet bookkeeping fields, never status,
    // inventory, returns, or totals.
    await Order.updateOne(
      { _id: order._id },
      {
        $set: {
          "shipping.externalStatus": statusLabel,
          "shipping.externalStatusId": statusId !== null ? Number(statusId) : null,
          "shipping.lastSyncedAt": new Date(),
        },
      }
    );

    const action = this.classifyProviderEvent({ statusId, issueNotes: record.issue_notes });
    if (!action) return { triggered: false };

    const signature = this.buildProviderSignature({
      externalShipmentId,
      statusId,
      issueNotes: record.issue_notes,
      providerUpdatedAt: record.updated_at,
    });

    // The actual atomic duplicate-prevention/concurrency guard (section 3):
    // claim this exact signature first, via AlwaseetSyncEvent's unique
    // index, before touching OrderIssue at all. A repeated sync (or a
    // concurrent request that loses the race) fails here with a Mongo
    // duplicate-key error - treated as a safe no-op, never a real failure.
    try {
      await AlwaseetSyncEvent.create({ signature, order: order._id });
    } catch (error) {
      if (error.code === 11000) {
        return { triggered: true, created: false, duplicate: true };
      }

      throw error;
    }

    // An still-open automatic issue gets a follow-up event only when the
    // new event is reliably the SAME problem - matched on `triggerCategory`
    // (the classifyProviderEvent() category it was created under), not
    // merely "any open automatic issue on this shipment." A distinct
    // category (e.g. a verified return-status event while a notes-only
    // issue is still open) is a genuinely different, independent problem
    // and gets its own issue instead of being folded into the unrelated
    // open one - "allow multiple independent unresolved issues for the
    // same order when distinct provider events can be reliably identified."
    const existing = await OrderIssue.findOne({
      order: order._id,
      source: "alwaseet",
      externalShipmentId,
      triggerCategory: action,
      status: { $ne: "resolved" },
    });

    // A follow-up on an existing (same-category) issue is labeled with the
    // category action again only when that category is status-driven AND
    // the status id actually changed since last time (a genuine new
    // transition) - "alwaseet_detected" is pure notes by definition, and
    // an unchanged status id on any category means the real news is just
    // the notes text, not a new transition.
    const isStatusDrivenCategory = action !== "alwaseet_detected";
    const statusActuallyChanged = Boolean(existing) && existing.externalStatusId !== statusId;
    const eventAction = !existing
      ? action
      : isStatusDrivenCategory && statusActuallyChanged
        ? action
        : "alwaseet_notes_updated";

    const eventPayload = {
      action: eventAction,
      note: isMeaningfulIssueNote(record.issue_notes) ? record.issue_notes.trim() : undefined,
    };

    if (existing) {
      existing.events.push(eventPayload);
      existing.externalStatus = statusLabel;
      existing.externalStatusId = statusId;
      existing.providerUpdatedAt = providerUpdatedAt;
      existing.syncedAt = new Date();

      await existing.save();
      await AlwaseetSyncEvent.updateOne({ signature }, { $set: { issue: existing._id } });
      this.notifyAlwaseetEvent(order, existing, eventAction);

      return { triggered: true, created: false, issue: existing };
    }

    const issue = new OrderIssue({
      order: order._id,
      issueNumber: this.generateIssueNumber(),
      type: "COURIER_ISSUE",
      description: this.buildIssueDescription({ issueNotes: record.issue_notes, statusLabel }),
      priority: "normal",
      source: "alwaseet",
      sourceType: "automatic",
      triggerCategory: action,
      externalShipmentId,
      externalStatus: statusLabel,
      externalStatusId: statusId,
      providerUpdatedAt,
      syncedAt: new Date(),
      events: [eventPayload],
    });

    await issue.save();
    await AlwaseetSyncEvent.updateOne({ signature }, { $set: { issue: issue._id } });
    this.notifyAlwaseetEvent(order, issue, eventAction);

    return { triggered: true, created: true, issue };
  };

  // ==================== Manual Single-Order Sync ====================

  syncOrderFromAlwaseet = async ({ user, id }) => {
    if (!orderHelper.isFollowUp(user)) {
      this.fail("ليست لديك صلاحية لتنفيذ هذا الإجراء", 403);
    }

    const order = await orderHelper.getAccessibleOrder(user, id);

    if (!order.shipping?.externalOrderId) {
      this.fail("لا يوجد رقم شحنة شركة الوسيط مُسجَّل لهذا الطلب لمزامنته", 422);
    }

    let records;

    try {
      records = await alwaseetService.getOrdersByIdsBulk([order.shipping.externalOrderId]);
    } catch (error) {
      // Section 9 - a permission/API error must never fabricate an issue
      // or a shipment status; record it for visibility (reusing the same
      // shipping.lastError slot registerShipment uses) and propagate the
      // real error to the caller as-is.
      await Order.updateOne(
        { _id: order._id },
        { $set: { "shipping.lastError": { message: error.message, at: new Date() } } }
      );

      throw error;
    }

    const record = records.find((r) => String(r.id) === order.shipping.externalOrderId);

    if (!record) {
      return { synced: false, order: orderHelper.serialize(order, user) };
    }

    const result = await this.applyProviderRecord({ order, record });
    const fresh = await orderHelper.getAccessibleOrder(user, id);

    return {
      synced: true,
      triggered: result.triggered,
      created: Boolean(result.created),
      order: orderHelper.serialize(fresh, user),
    };
  };

  // ==================== Bulk Background Sync ====================
  // Section 9 - "bulk synchronization of active shipments where
  // supported." "Active" is scoped to registered shipments whose internal
  // order status is still post-dispatch and not yet a definitive internal
  // return (Returned) or Cancelled - syncing an order Sinuora has already
  // fully closed out internally adds no value. Chunks ids into groups of
  // 25 (get-orders-by-ids-bulk's own documented max) with a delay between
  // chunks (config.SYNC_BATCH_DELAY_MS) to stay comfortably under
  // Al-Waseet's 30 req/30s limit even with many active shipments. Never
  // throws - a permission/API error on one chunk is counted as `failed`
  // and the sweep continues; nothing here is fabricated on failure.

  ACTIVE_SHIPMENT_STATUSES = ["Out For Delivery", "Delivered", "Partially Returned"];

  bulkSyncActiveShipments = async () => {
    const startedAt = new Date();
    const orders = await Order.find({
      "shipping.integrationStatus": "registered",
      "shipping.externalOrderId": { $ne: null },
      status: { $in: this.ACTIVE_SHIPMENT_STATUSES },
    }).select("_id orderNumber shipping status");

    const summary = { checked: orders.length, issuesCreated: 0, issuesUpdated: 0, failed: 0 };
    let lastError = null;

    const byShipmentId = new Map(orders.map((order) => [order.shipping.externalOrderId, order]));
    const ids = [...byShipmentId.keys()];

    for (let i = 0; i < ids.length; i += 25) {
      const chunkIds = ids.slice(i, i + 25);
      let records;

      try {
        records = await alwaseetService.getOrdersByIdsBulk(chunkIds);
      } catch (error) {
        summary.failed += chunkIds.length;
        lastError = { message: error.message, code: error.code || null };
        continue;
      }

      const recordByShipmentId = new Map(records.map((record) => [String(record.id), record]));

      for (const shipmentId of chunkIds) {
        const order = byShipmentId.get(shipmentId);
        const record = recordByShipmentId.get(shipmentId);
        if (!order || !record) continue;

        try {
          const result = await this.applyProviderRecord({ order, record });
          if (result.triggered && result.created) summary.issuesCreated += 1;
          else if (result.triggered && !result.created && !result.duplicate) summary.issuesUpdated += 1;
        } catch (error) {
          summary.failed += 1;
          lastError = { message: error.message, code: error.code || null };
        }
      }

      if (i + 25 < ids.length) {
        await new Promise((resolve) => setTimeout(resolve, config.SYNC_BATCH_DELAY_MS));
      }
    }

    // Persisted so the Issues tab's sync-status panel (section 2) survives
    // a restart - never gates or feeds back into any business logic.
    // `lastSyncOk` is false whenever anything in this run failed, which is
    // exactly what makes "never report success on a permission error"
    // true regardless of how many other shipments checked out fine.
    await AlwaseetSyncStatus.findOneAndUpdate(
      { _id: SINGLETON_ID },
      {
        $set: {
          lastSyncAt: startedAt,
          lastSyncOk: summary.failed === 0,
          lastSyncError: lastError,
          lastSyncChecked: summary.checked,
          lastSyncIssuesCreated: summary.issuesCreated,
          lastSyncIssuesUpdated: summary.issuesUpdated,
          lastSyncFailed: summary.failed,
        },
      },
      { upsert: true }
    );

    return summary;
  };

  // ==================== Sync Status (section 2) ====================
  // Read-only snapshot for the Issues tab's sync-status panel - combines
  // the persisted result of the last run with the live config/interval so
  // "next scheduled synchronization" and "connection status" are always
  // current even if the last run is old or never happened.

  getSyncStatus = async () => {
    const status = await AlwaseetSyncStatus.findById(SINGLETON_ID).lean();

    let connectionStatus = "not_configured";

    if (config.isConfigured()) {
      if (!status || status.lastSyncAt === null) {
        connectionStatus = "never_run";
      } else if (status.lastSyncOk) {
        connectionStatus = "ok";
      } else if (status.lastSyncError?.code === "ALWASEET_API_ERROR") {
        connectionStatus = "permission_denied";
      } else {
        connectionStatus = "error";
      }
    }

    const nextSyncAt = status?.lastSyncAt
      ? new Date(status.lastSyncAt.getTime() + config.SYNC_INTERVAL_MS)
      : null;

    return {
      configured: config.isConfigured(),
      enabled: config.ENABLED,
      connectionStatus,
      intervalMs: config.SYNC_INTERVAL_MS,
      lastSyncAt: status?.lastSyncAt || null,
      nextSyncAt,
      lastSyncChecked: status?.lastSyncChecked ?? 0,
      lastSyncIssuesCreated: status?.lastSyncIssuesCreated ?? 0,
      lastSyncIssuesUpdated: status?.lastSyncIssuesUpdated ?? 0,
      lastSyncFailed: status?.lastSyncFailed ?? 0,
      lastSyncError: status?.lastSyncOk === false ? status.lastSyncError : null,
    };
  };

  // ==================== Merge Activity ====================
  // Folds every issue's append-only events into the order's own
  // chronological OrderStatusHistory feed (section 6) without touching
  // that model's strict order-status schema - each issue event becomes a
  // lightweight, distinctly-tagged ("kind: issue") entry in the same
  // array, sorted back into place by timestamp.

  mergeActivity = (statusHistory, issues) => {
    const issueEntries = issues.flatMap((issue) =>
      (issue.events || []).map((event) => ({
        _id: String(event._id),
        kind: "issue",
        issueId: String(issue._id),
        issueNumber: issue.issueNumber,
        issueAction: event.action,
        label: ISSUE_EVENT_LABELS[event.action] || event.action,
        // null (never a fictional employee) for every provider-driven
        // event - the Frontend attributes these to "واسعيت" by checking
        // `source`, not by falling back to a generic "team member" label.
        changedBy: event.performedBy,
        source: issue.source,
        createdAt: event.createdAt,
        reason: undefined,
        note: event.note,
        resolution: event.resolution,
      }))
    );

    return [
      ...statusHistory.map((entry) =>
        typeof entry.toObject === "function" ? entry.toObject() : entry
      ),
      ...issueEntries,
    ].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
  };

  // ==================== Matching Order Ids ====================
  // Reuses the exact same scope/search/date-range rules as the standard
  // Orders list (orderHelper.buildOrderMatch) so the Issues tab and
  // per-order indicator always agree with what a given role/date-range/
  // search can otherwise see - deliberately omitting `status`, since
  // issues are independent of the order lifecycle status filter.

  matchingOrderIds = async (user, { search, dateFrom, dateTo } = {}) => {
    const orderFilter = orderHelper.buildOrderMatch(user, {
      search,
      dateFrom,
      dateTo,
    });

    return Order.distinct("_id", orderFilter);
  };

  // ==================== Issues Tab Listing ====================
  // Groups by order so a multi-issue order surfaces exactly once (section
  // 7), paginating across ORDERS rather than raw issue rows.

  listIssues = async (user, filters = {}) => {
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
    } = filters;

    const orderIds = await this.matchingOrderIds(user, { search, dateFrom, dateTo });

    const issueMatch = { order: { $in: orderIds } };

    if (status && status !== "all") {
      if (!ISSUE_STATUSES.includes(status)) this.fail("حالة المشكلة غير صالحة");
      issueMatch.status = status;
    }

    // "جميع الإشكالات" / "إشكالات الوسيط" / "الإشكالات الداخلية" (section 4).
    // Deliberately excluded from getIssuesStats below, same treatment as
    // status/type/priority - the tab's unresolved-order badge doesn't shift
    // just because this sub-filter changed.
    if (source && source !== "all") {
      if (!ISSUE_SOURCES.includes(source)) this.fail("مصدر المشكلة غير صالح");
      issueMatch.source = source;
    }

    if (type) {
      if (!ISSUE_TYPES.includes(type)) this.fail("نوع المشكلة غير صالح");
      issueMatch.type = type;
    }

    if (priority) {
      if (!ISSUE_PRIORITIES.includes(priority)) this.fail("الأولوية غير صالحة");
      issueMatch.priority = priority;
    }

    if (createdBy) {
      if (!mongoose.isValidObjectId(createdBy)) this.fail("معرّف الموظف غير صالح");
      issueMatch.createdBy = new mongoose.Types.ObjectId(createdBy);
    }

    const { skip } = buildPagination(page, limit);

    const [grouped, totalResult] = await Promise.all([
      OrderIssue.aggregate([
        { $match: issueMatch },
        { $addFields: { priorityRank: PRIORITY_RANK_EXPR } },
        {
          $group: {
            _id: "$order",
            issueCount: { $sum: 1 },
            unresolvedCount: {
              $sum: { $cond: [{ $ne: ["$status", "resolved"] }, 1, 0] },
            },
            highestUnresolvedPriorityRank: {
              $max: {
                $cond: [{ $ne: ["$status", "resolved"] }, "$priorityRank", 0],
              },
            },
            // Section 4's table source badge - true if ANY issue on this
            // order (resolved or not) came from Al-Waseet.
            hasAlwaseetSource: { $max: { $eq: ["$source", "alwaseet"] } },
            latestIssueAt: { $max: "$createdAt" },
          },
        },
        { $sort: { latestIssueAt: -1 } },
        { $skip: skip },
        { $limit: Number(limit) },
      ]),
      OrderIssue.aggregate([
        { $match: issueMatch },
        { $group: { _id: "$order" } },
        { $count: "total" },
      ]),
    ]);

    const total = totalResult[0]?.total ?? 0;
    const resultOrderIds = grouped.map((group) => group._id);

    const orders = await Order.find({ _id: { $in: resultOrderIds } }).populate({
      path: "createdBy",
      select: "fullName",
    });
    const orderById = new Map(orders.map((order) => [String(order._id), order]));

    const rows = grouped
      .map((group) => {
        const order = orderById.get(String(group._id));
        if (!order) return null;

        return {
          order: orderHelper.serialize(order, user),
          issueCount: group.issueCount,
          unresolvedCount: group.unresolvedCount,
          highestUnresolvedPriority:
            PRIORITY_BY_RANK[group.highestUnresolvedPriorityRank] || null,
          hasAlwaseetSource: Boolean(group.hasAlwaseetSource),
        };
      })
      .filter(Boolean);

    return { rows, pagination: buildPaginationResponse(page, limit, total) };
  };

  // ==================== Issues Tab Stats ====================
  // The "orders with unresolved issues" count shown beside the tab -
  // respects search/date-range like the rows above, but intentionally
  // ignores the status/type/priority/createdBy sub-filters so the badge
  // doesn't shift just because the user narrowed the table.

  getIssuesStats = async (user, { search, dateFrom, dateTo } = {}) => {
    const orderIds = await this.matchingOrderIds(user, { search, dateFrom, dateTo });

    const [result] = await OrderIssue.aggregate([
      { $match: { order: { $in: orderIds } } },
      {
        $group: {
          _id: "$order",
          unresolvedCount: {
            $sum: { $cond: [{ $ne: ["$status", "resolved"] }, 1, 0] },
          },
        },
      },
      {
        $group: {
          _id: null,
          totalOrders: { $sum: 1 },
          unresolvedOrders: {
            $sum: { $cond: [{ $gt: ["$unresolvedCount", 0] }, 1, 0] },
          },
        },
      },
    ]);

    return {
      totalOrders: result?.totalOrders ?? 0,
      unresolvedOrders: result?.unresolvedOrders ?? 0,
    };
  };

  // ==================== Orders-table Issue Summary ====================
  // Bounded to the given (page-sized) set of order ids - one aggregation
  // for the whole page, never one query per row (section 10: no N+1).

  summarizeForOrders = async (orderIds) => {
    if (!orderIds.length) return new Map();

    const rows = await OrderIssue.aggregate([
      { $match: { order: { $in: orderIds }, status: { $ne: "resolved" } } },
      { $addFields: { priorityRank: PRIORITY_RANK_EXPR } },
      {
        $group: {
          _id: "$order",
          unresolvedCount: { $sum: 1 },
          highestPriorityRank: { $max: "$priorityRank" },
        },
      },
    ]);

    return new Map(
      rows.map((row) => [
        String(row._id),
        {
          unresolvedCount: row.unresolvedCount,
          highestPriority: PRIORITY_BY_RANK[row.highestPriorityRank] || null,
        },
      ])
    );
  };
}

// ==================== Export Helper ====================

module.exports = new OrderIssueHelper();
