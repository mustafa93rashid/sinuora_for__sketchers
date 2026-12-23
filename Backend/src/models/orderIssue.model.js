const mongoose = require("mongoose");

// ==================== Issue Enums ====================

const ISSUE_TYPES = [
  "DELIVERY_DELAY",
  "CUSTOMER_NOT_RESPONDING",
  "COURIER_ISSUE",
  "PRODUCT_ERROR",
  "SIZE_ISSUE",
  "COLOR_ISSUE",
  "AMOUNT_ISSUE",
  "PRODUCT_DAMAGE",
  "CUSTOMER_COMPLAINT",
  "OTHER",
];

const ISSUE_PRIORITIES = ["normal", "high", "urgent"];

const ISSUE_STATUSES = ["open", "in_progress", "resolved"];

// ==================== Issue Source ====================
// "internal" - a staff member filed it by hand (createIssue), unchanged
// behavior. "alwaseet" - automatically imported from a delivery-driver
// note or a verified Al-Waseet status transition (orderIssue.helper.js
// syncOrderFromAlwaseet) - never created through the manual createIssue
// path, and never attributed to a fictional employee (createdBy/
// performedBy stay null on these - see below).

const ISSUE_SOURCES = ["internal", "alwaseet"];
const ISSUE_SOURCE_TYPES = ["manual", "automatic"];

// Every action the append-only `events` log can record - mirrors
// OrderStatusHistory's own append-only convention for the order lifecycle,
// scoped to this one issue instead (section 6: "created"/"started_follow_
// up"/"note_added"/"resolved"/"reopened" map 1:1 to the Arabic activity
// labels the Dashboard renders). The "alwaseet_*" actions are only ever
// pushed by the automatic sync path, never by a human action.

const ISSUE_EVENT_ACTIONS = [
  "created",
  "started_follow_up",
  "note_added",
  "resolved",
  "reopened",
  "alwaseet_detected",
  "alwaseet_notes_updated",
  "alwaseet_delivery_failed",
  "alwaseet_customer_refused",
  "alwaseet_return_status",
];

// ==================== Attachment Schema ====================

const attachmentSchema = new mongoose.Schema(
  {
    url: { type: String, required: true, trim: true, maxlength: 2000 },
    name: { type: String, trim: true, maxlength: 200 },
  },
  { _id: false }
);

// ==================== Issue Event Schema ====================
// Append-only - entries are only ever pushed, never edited or removed, so
// every follow-up note and past resolution/reopening stays recoverable
// even after the issue's own top-level status/resolution fields move on.

const issueEventSchema = new mongoose.Schema(
  {
    action: { type: String, enum: ISSUE_EVENT_ACTIONS, required: true },
    note: { type: String, trim: true, maxlength: 1000 },
    resolution: { type: String, trim: true, maxlength: 1000 },
    // Absent (not null) for every provider-driven event ("alwaseet_*"
    // actions) - required for every human-performed action, so an
    // automatic event is never attributed to a fictional employee. The
    // actual duplicate-prevention/concurrency guard for repeated/
    // concurrent sync requests (section 3) is the separate
    // AlwaseetSyncEvent collection's unique `signature` index, not
    // anything stored on this event - a plain array field turned out to
    // be the wrong tool (see that model's comment).
    performedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: function () {
        return !this.action?.startsWith("alwaseet_");
      },
    },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: true }
);

// ==================== Order Issue Schema ====================

const orderIssueSchema = new mongoose.Schema(
  {
    order: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Order",
      required: true,
      index: true,
    },

    issueNumber: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      uppercase: true,
    },

    type: { type: String, enum: ISSUE_TYPES, required: true },

    description: {
      type: String,
      required: true,
      trim: true,
      maxlength: 1000,
    },

    priority: {
      type: String,
      enum: ISSUE_PRIORITIES,
      default: "normal",
      index: true,
    },

    status: {
      type: String,
      enum: ISSUE_STATUSES,
      default: "open",
      index: true,
    },

    attachments: { type: [attachmentSchema], default: [] },

    // "internal" (default) - unchanged manual createIssue path.
    // "alwaseet" - automatically imported by orderIssue.helper.js's sync
    // path. sourceType mirrors this today (internal -> manual, alwaseet ->
    // automatic) but is stored as its own explicit field per spec rather
    // than derived, leaving room for a future manual alwaseet-side entry
    // without a schema change.
    source: { type: String, enum: ISSUE_SOURCES, default: "internal", index: true },
    sourceType: { type: String, enum: ISSUE_SOURCE_TYPES, default: "manual" },

    // ==================== Al-Waseet Provenance (source: "alwaseet" only) ====================
    // Snapshot of the shipment identity/status at the moment this issue was
    // first detected - kept even if order.shipping.externalOrderId/
    // externalStatus later change, so the issue's own record stays
    // self-describing.

    externalShipmentId: { type: String, default: null, index: true },
    externalStatus: { type: String, default: null },
    externalStatusId: { type: String, default: null },
    // The classifyProviderEvent() category that created this issue
    // ("alwaseet_detected"/"alwaseet_return_status"/
    // "alwaseet_delivery_failed"/"alwaseet_customer_refused") - the actual
    // "is this the same problem" key used to decide whether a later
    // provider event becomes a follow-up here or a separate, independent
    // issue (section 3 of the delivery-issue-sync spec: "allow multiple
    // independent unresolved issues for the same order when distinct
    // provider events can be reliably identified"). Only ever set once, at
    // creation - never reclassified afterward.
    triggerCategory: { type: String, default: null },
    // Al-Waseet's own `updated_at` for the record that triggered this
    // issue/follow-up - distinct from `syncedAt` (when Sinuora observed it).
    providerUpdatedAt: { type: Date, default: null },
    syncedAt: { type: Date, default: null },

    // Absent (not null) for a manually-filed issue - required unless
    // source is "alwaseet", so an automatic issue is attributed to the
    // Al-Waseet integration (via `source`/`sourceType`), never a
    // fictional employee.
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
      required: function () {
        return this.source !== "alwaseet";
      },
      index: true,
    },

    // Always reflects the CURRENT resolution only - cleared on reopen. The
    // original resolution text is never lost: the "resolved" event that
    // produced it stays in `events` forever (section 4: "preserve all
    // previous notes and status changes").

    resolvedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    resolvedAt: { type: Date, default: null },

    resolution: {
      type: String,
      trim: true,
      maxlength: 1000,
      default: null,
    },

    events: { type: [issueEventSchema], default: [] },

    // ==================== Idempotency ====================

    idempotencyKey: { type: String, trim: true },
    idempotencyHash: { type: String },
  },
  { timestamps: true }
);

// ==================== Validation ====================

orderIssueSchema.pre("validate", function () {
  if (this.status === "resolved" && !this.resolution?.trim()) {
    this.invalidate(
      "resolution",
      "يجب إدخال تفاصيل الحل عند إغلاق المشكلة"
    );
  }
});

// ==================== Indexes ====================

orderIssueSchema.index({ order: 1, createdAt: -1 });
orderIssueSchema.index({ status: 1, priority: 1, createdAt: -1 });
orderIssueSchema.index({ source: 1, status: 1, createdAt: -1 });

orderIssueSchema.index(
  { order: 1, createdBy: 1, idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: { idempotencyKey: { $type: "string" } },
  }
);

// ==================== Export Model ====================

module.exports = {
  OrderIssue: mongoose.model("OrderIssue", orderIssueSchema),
  ISSUE_TYPES,
  ISSUE_PRIORITIES,
  ISSUE_STATUSES,
  ISSUE_EVENT_ACTIONS,
  ISSUE_SOURCES,
  ISSUE_SOURCE_TYPES,
};
