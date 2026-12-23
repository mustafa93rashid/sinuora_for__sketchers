// ==================== Al-Waseet Order Statuses (Verified Reference) ====================
// Byte-verified from the official Postman collection's own captured
// `/statuses` response example
// (https://documenter.gw.postman.com/api/collections/5889333/2sA3QpCtuw) -
// the only 9 status ids Al-Waseet is documented to use anywhere. `/statuses`
// is itself the live, canonical source of truth; this list is a snapshot,
// not a guaranteed-exhaustive enum. If/when this merchant account regains
// `/statuses` access (currently permission-denied - see
// docs/alwaseet-integration-phase1.md), re-fetch it live and reconcile
// before trusting this file blindly for a new, unseen id.

const ALWASEET_STATUSES = [
  { id: "1", status: "فعال" },
  { id: "2", status: "تم الاستلام من قبل المندوب" },
  { id: "3", status: "قيد التوصيل الى الزبون (في عهدة المندوب)" },
  { id: "4", status: "تم التسليم للزبون" },
  { id: "5", status: "في موقع فرز بغداد" },
  { id: "7", status: "في الطريق الى مكتب المحافظة" },
  { id: "16", status: "قيد الارجاع الى التاجر (في عهدة المندوب)" },
  { id: "27", status: "مغلق" },
  { id: "29", status: "مؤجل" },
];

const getStatusLabel = (id) =>
  ALWASEET_STATUSES.find((s) => s.id === String(id))?.status || null;

// ==================== Status Trigger Sets ====================
// Each set below must contain ONLY ids whose own Arabic label unambiguously
// means that category - never a guess at an undocumented meaning. Checked
// against the official collection AND the al-waseet.com docs page on
// 2026-12-19: neither source defines any status beyond its bare id/label
// pair above, so a status cannot be classified unless its own text already
// says so.
//
// - RETURN: id 16's own label literally says "being returned to the
//   merchant, in the courier's custody" - the one unambiguous match.
// - DELIVERY_FAILURE / CUSTOMER_REFUSAL: no status in the verified list
//   above says anything resembling "failed to deliver" or "customer
//   refused" - ids 27 ("مغلق"/closed) and 29 ("مؤجل"/postponed) are
//   genuinely ambiguous (could mean many things) and are deliberately left
//   unmapped rather than guessed. These sets stay empty until Al-Waseet
//   confirms real ids for them - do not add an id here from inference.

const RETURN_STATUS_IDS = ["16"];
const DELIVERY_FAILURE_STATUS_IDS = [];
const CUSTOMER_REFUSAL_STATUS_IDS = [];

// ==================== Placeholder Driver Notes ====================
// Al-Waseet's own sample data (docs/alwaseet-integration-phase1.md §1a)
// shows couriers routinely leave "لا يوجد" ("none") as a non-answer rather
// than an empty string - treated the same as empty, never a real issue.

const IGNORABLE_ISSUE_NOTES = new Set([
  "",
  "-",
  "لا يوجد",
  "لا يوجد.",
  "لايوجد",
  "لايوجد.",
  "none",
  "n/a",
  "na",
]);

const isMeaningfulIssueNote = (value) => {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) return false;
  return !IGNORABLE_ISSUE_NOTES.has(text.toLowerCase());
};

module.exports = {
  ALWASEET_STATUSES,
  getStatusLabel,
  RETURN_STATUS_IDS,
  DELIVERY_FAILURE_STATUS_IDS,
  CUSTOMER_REFUSAL_STATUS_IDS,
  isMeaningfulIssueNote,
};
