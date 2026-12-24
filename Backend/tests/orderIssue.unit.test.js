const { test } = require("node:test");
const assert = require("node:assert/strict");
const helper = require("../src/helpers/orderIssue.helper");

const id = "abcdef123456abcdef123456";

// ==================== Permission Checks ====================

test("createIssue/addNote/startFollowUp/resolveIssue require an isFollowUp role (superadmin/manager/saler/follow-up)", async () => {
  for (const method of ["createIssue", "addNote", "startFollowUp", "resolveIssue"]) {
    await assert.rejects(helper[method]({ user: { role: "unknown" }, id, issueId: id }), { statusCode: 403 });
  }
});

test("reopenIssue is restricted to admin roles (superadmin/manager) - saler and follow-up are rejected", async () => {
  await assert.rejects(helper.reopenIssue({ user: { role: "saler" }, issueId: id }), { statusCode: 403 });
  await assert.rejects(helper.reopenIssue({ user: { role: "follow-up" }, issueId: id }), { statusCode: 403 });
});

// ==================== Normalize Create Payload ====================

test("normalizeCreate requires a known type and description, defaults priority to normal, and rejects an unknown priority", () => {
  assert.throws(() => helper.normalizeCreate({ type: "NOT_A_TYPE", description: "x" }));
  assert.throws(() => helper.normalizeCreate({ type: "OTHER", description: "" }));
  assert.throws(() => helper.normalizeCreate({ type: "OTHER", description: "x", priority: "critical" }));

  const result = helper.normalizeCreate({ type: "OTHER", description: " وصف المشكلة " });
  assert.equal(result.type, "OTHER");
  assert.equal(result.description, "وصف المشكلة");
  assert.equal(result.priority, "normal");
  assert.deepEqual(result.attachments, []);

  const withPriority = helper.normalizeCreate({ type: "COURIER_ISSUE", description: "x", priority: "urgent" });
  assert.equal(withPriority.priority, "urgent");
});

test("normalizeCreate rejects unknown fields, matching every other input normalizer in this codebase", () => {
  assert.throws(() => helper.normalizeCreate({ type: "OTHER", description: "x", status: "resolved" }));
});

// ==================== Normalize Attachments ====================

test("normalizeAttachments accepts up to 5 {url,name} pairs, defaults to an empty array, and rejects more than 5 or a malformed entry", () => {
  assert.deepEqual(helper.normalizeAttachments(undefined), []);
  const five = Array.from({ length: 5 }, (_, i) => ({ url: `https://example.test/${i}`, name: `file-${i}` }));
  assert.equal(helper.normalizeAttachments(five).length, 5);
  const six = [...five, { url: "https://example.test/6" }];
  assert.throws(() => helper.normalizeAttachments(six));
  assert.throws(() => helper.normalizeAttachments([{ name: "missing-url" }]));
  assert.throws(() => helper.normalizeAttachments("not-an-array"));
});

test("normalizeAttachmentUrl only accepts http/https - javascript:, data: and malformed values are rejected (XSS guard)", () => {
  assert.equal(helper.normalizeAttachmentUrl("https://example.test/file.png"), "https://example.test/file.png");
  assert.equal(helper.normalizeAttachmentUrl("http://example.test/file.png"), "http://example.test/file.png");
  for (const unsafe of ["javascript:alert(1)", "data:text/html,<script>alert(1)</script>", "vbscript:msgbox(1)", "not-a-url", ""]) {
    assert.throws(() => helper.normalizeAttachmentUrl(unsafe), { statusCode: 400 });
  }
});

// ==================== Merge Activity ====================

test("mergeActivity folds every issue event into the status-history feed, sorted chronologically, tagged kind:'issue', without mutating the status entries", () => {
  const statusHistory = [
    { toObject: () => ({ _id: "h1", fromStatus: null, toStatus: "New", createdAt: "2026-01-01T00:00:00.000Z" }) },
    { toObject: () => ({ _id: "h2", fromStatus: "New", toStatus: "Prepared", createdAt: "2026-01-03T00:00:00.000Z" }) },
  ];
  const issues = [
    {
      _id: "iss1",
      issueNumber: "ISS-AAA",
      events: [
        { _id: "e1", action: "created", performedBy: { fullName: "Mona" }, createdAt: "2026-01-02T00:00:00.000Z" },
        { _id: "e2", action: "resolved", resolution: "تم الحل", performedBy: { fullName: "Ali" }, createdAt: "2026-01-04T00:00:00.000Z" },
      ],
    },
  ];

  const merged = helper.mergeActivity(statusHistory, issues);

  assert.equal(merged.length, 4);
  assert.deepEqual(merged.map((m) => m._id), ["h1", "e1", "h2", "e2"]);
  assert.equal(merged[1].kind, "issue");
  assert.equal(merged[1].label, "تم تسجيل مشكلة");
  assert.equal(merged[1].issueNumber, "ISS-AAA");
  assert.equal(merged[3].label, "تم حل المشكلة");
  assert.equal(merged[3].resolution, "تم الحل");
  assert.equal(merged[0].kind, undefined); // status entries are untagged
});

// ==================== Issue Number / Hash ====================

test("generateIssueNumber always starts with ISS- and is unique across calls", () => {
  const a = helper.generateIssueNumber();
  const b = helper.generateIssueNumber();
  assert.match(a, /^ISS-[A-F0-9]{16}$/);
  assert.notEqual(a, b);
});

test("createHash is deterministic for the same payload and differs for a different one", () => {
  const payload = { type: "OTHER", description: "x", priority: "normal" };
  assert.equal(helper.createHash(payload), helper.createHash({ ...payload }));
  assert.notEqual(helper.createHash(payload), helper.createHash({ ...payload, priority: "high" }));
});

// ==================== Al-Waseet Delivery Issue Sync ====================

test("mergeActivity propagates the issue's source onto every one of its activity entries", () => {
  const issues = [
    {
      _id: "iss1",
      issueNumber: "ISS-AAA",
      source: "alwaseet",
      events: [{ _id: "e1", action: "alwaseet_detected", performedBy: null, createdAt: "2026-01-02T00:00:00.000Z" }],
    },
  ];

  const merged = helper.mergeActivity([], issues);

  assert.equal(merged[0].source, "alwaseet");
  assert.equal(merged[0].changedBy, null); // never a fictional employee
  assert.equal(merged[0].label, "تم تسجيل إشكال تلقائياً من شركة الوسيط");
});

test("classifyProviderEvent returns null when neither meaningful notes nor a mapped status id is present", () => {
  assert.equal(helper.classifyProviderEvent({ statusId: "1", issueNotes: "لا يوجد" }), null);
  assert.equal(helper.classifyProviderEvent({ statusId: null, issueNotes: "" }), null);
  assert.equal(helper.classifyProviderEvent({ statusId: "27", issueNotes: "" }), null); // "مغلق" - deliberately unmapped
  assert.equal(helper.classifyProviderEvent({ statusId: "29", issueNotes: "-" }), null); // "مؤجل" - deliberately unmapped
});

test("classifyProviderEvent detects meaningful driver notes regardless of status", () => {
  assert.equal(helper.classifyProviderEvent({ statusId: "1", issueNotes: "الزبون غير موجود" }), "alwaseet_detected");
});

test("classifyProviderEvent recognizes the one verified return status (id 16) even with placeholder notes", () => {
  assert.equal(helper.classifyProviderEvent({ statusId: "16", issueNotes: "لا يوجد" }), "alwaseet_return_status");
});

test("classifyProviderEvent prioritizes a verified status trigger over a plain notes-only trigger when both fire together", () => {
  assert.equal(helper.classifyProviderEvent({ statusId: "16", issueNotes: "ملاحظة من المندوب" }), "alwaseet_return_status");
});

test("buildProviderSignature is deterministic for the same event and differs when any one field changes", () => {
  const base = { externalShipmentId: "123", statusId: "1", issueNotes: "x", providerUpdatedAt: "2026-01-01 10:00:00" };
  assert.equal(helper.buildProviderSignature(base), helper.buildProviderSignature({ ...base }));
  assert.notEqual(helper.buildProviderSignature(base), helper.buildProviderSignature({ ...base, issueNotes: "y" }));
  assert.notEqual(helper.buildProviderSignature(base), helper.buildProviderSignature({ ...base, statusId: "2" }));
  assert.notEqual(helper.buildProviderSignature(base), helper.buildProviderSignature({ ...base, providerUpdatedAt: "2026-01-01 11:00:00" }));
  // Notes whitespace alone must not change the signature - same real event.
  assert.equal(helper.buildProviderSignature(base), helper.buildProviderSignature({ ...base, issueNotes: " x " }));
});

test("buildIssueDescription prefers the driver's real note, falls back to the status label, then a generic line", () => {
  assert.equal(helper.buildIssueDescription({ issueNotes: "الزبون مسافر", statusLabel: "فعال" }), "الزبون مسافر");
  assert.equal(
    helper.buildIssueDescription({ issueNotes: "لا يوجد", statusLabel: "قيد الارجاع الى التاجر (في عهدة المندوب)" }),
    "تحديث حالة الشحنة لدى شركة الوسيط: قيد الارجاع الى التاجر (في عهدة المندوب)",
  );
  assert.equal(helper.buildIssueDescription({ issueNotes: "", statusLabel: null }), "تحديث تلقائي من شركة الوسيط");
});
