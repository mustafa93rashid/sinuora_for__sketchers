// ==================== Al-Waseet Configuration ====================
// Single source of truth for Al-Waseet merchant API settings. Credentials are
// read from the environment only - never hardcoded, never committed (see
// .env.example for the placeholder block).

const BASE_URL =
  process.env.ALWASEET_API_BASE_URL ||
  "https://api.alwaseet-iq.net/v1/merchant";

const USERNAME = process.env.ALWASEET_USERNAME || "";
const PASSWORD = process.env.ALWASEET_PASSWORD || "";

const TIMEOUT_MS = Number(process.env.ALWASEET_TIMEOUT_MS) || 15000;

// ==================== Delivery Issue Sync ====================
// Background sweep interval for pulling shipment status/issue_notes updates
// (orderIssue.helper.js syncOrderFromAlwaseet/bulkSyncActiveShipments).
// Deliberately generous by default - well under Al-Waseet's documented
// 30 req/30s rate limit even accounting for the per-chunk delay below.
const SYNC_INTERVAL_MS = Number(process.env.ALWASEET_SYNC_INTERVAL_MS) || 10 * 60 * 1000;

// Delay between successive `/get-orders-by-ids-bulk` chunks (25 ids each)
// within one bulk sync sweep - a second, independent guard against bursting
// the rate limit even if a merchant account ever has hundreds of active
// shipments at once.
const SYNC_BATCH_DELAY_MS = Number(process.env.ALWASEET_SYNC_BATCH_DELAY_MS) || 1500;

// Master switch - the real order-registration flow (Phase 3+) will refuse to
// run at all unless this is explicitly "true". Read-only verification
// (Phase 2) does not depend on this flag.
const ENABLED = process.env.ALWASEET_ENABLED === "true";

const isConfigured = () => Boolean(USERNAME && PASSWORD);

// ==================== Trusted Receipt Hosts ====================
// Verified (Phase 2): `qr_link` from create-order points at
// alwaseet-iq.net and carries a live auth token in its query string. The
// Backend receipt proxy must refuse to fetch any URL outside this
// allowlist, even though every stored value originates from Al-Waseet's
// own API response - defense in depth against a corrupted/tampered record.

const TRUSTED_RECEIPT_HOST_PATTERNS = [/^https:\/\/([a-z0-9-]+\.)*alwaseet-iq\.net(\/|$)/i];

const isTrustedReceiptUrl = (url) =>
  typeof url === "string" && TRUSTED_RECEIPT_HOST_PATTERNS.some((pattern) => pattern.test(url));

module.exports = {
  BASE_URL,
  USERNAME,
  PASSWORD,
  TIMEOUT_MS,
  ENABLED,
  SYNC_INTERVAL_MS,
  SYNC_BATCH_DELAY_MS,
  isConfigured,
  isTrustedReceiptUrl,
};
