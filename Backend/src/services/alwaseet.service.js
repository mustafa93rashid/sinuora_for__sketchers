// ==================== Al-Waseet Merchant API Client ====================
// The ONLY module in this codebase allowed to talk to api.alwaseet-iq.net.
// Phase 2 scope: authentication + read-only lookups, used by
// scripts/alwaseet-verify.js to verify the real API contract. Order
// creation/editing/cancellation are deliberately NOT implemented here yet
// (Phase 3+, gated behind config.ENABLED) - this file must stay safe to
// import and exercise against a real merchant account without ever mutating
// anything on Al-Waseet's side.
//
// Verified against the official Postman collection
// (https://documenter.getpostman.com/view/5889333/2sA3QpCtuw) on 2026-12-19:
// every endpoint returns {status: boolean, errNum, msg, data}. `status` is
// the only reliable success indicator - `errNum` is inconsistently "S000",
// "", or a bare error number depending on the endpoint, so it must never be
// used alone to decide success/failure.
//
// Byte-verified against the real collection export: every POST with a body
// (`/login`, `/create-order`, `/edit-order`, `/get-orders-by-ids-bulk`) uses
// Postman's "formdata" body mode, i.e. real multipart/form-data - not
// application/x-www-form-urlencoded. `request()` below builds that body
// with the native `FormData`, letting fetch generate the multipart boundary
// itself; no Content-Type is ever set by hand. Every GET (`/statuses`,
// `/merchant-orders`, `/citys`, `/regions`, `/package-sizes`) has no body
// and no headers at all in the collection - the `token` query parameter is
// the only auth mechanism anywhere in this API; there is no collection- or
// request-level Postman `auth` block to mirror.

const config = require("../config/alwaseet");

let cachedToken = null;

// ==================== Lookup Cache ====================
// Cities, package sizes, and per-city regions are near-static reference
// data (verified Phase 2: Baghdad alone has 771 regions) - caching them
// avoids re-fetching hundreds of rows, and a full round trip, on every
// Dashboard page load, and keeps calls well under Al-Waseet's 30 req/30s
// rate limit.

const LOOKUP_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const lookupCache = new Map();

const cached = async (key, fetcher) => {
  const hit = lookupCache.get(key);
  if (hit && hit.expiresAt > Date.now()) return hit.value;

  const value = await fetcher();
  lookupCache.set(key, { value, expiresAt: Date.now() + LOOKUP_CACHE_TTL_MS });
  return value;
};

const clearLookupCache = () => lookupCache.clear();

// ==================== Redaction ====================
// Token/credentials and customer personal data must never reach logs.
// Mirrors the convention of never printing JWTs/passwords in this codebase.

const MASK = "«مخفي»";

const redactMobile = (value) => {
  const digits = String(value || "").replace(/\D/g, "");
  return digits.length >= 4 ? `***${digits.slice(-4)}` : MASK;
};

// Structural/business fields are safe to log; anything that identifies a
// person is stripped or masked.
const PII_FIELDS = ["client_name", "location", "merchant_notes", "issue_notes"];
const MOBILE_FIELDS = ["client_mobile", "client_mobile2", "merchant_mobile"];

const redactOrder = (order) => {
  if (!order || typeof order !== "object") return order;
  const copy = { ...order };
  for (const field of PII_FIELDS) if (field in copy) copy[field] = MASK;
  for (const field of MOBILE_FIELDS) if (field in copy) copy[field] = redactMobile(copy[field]);
  return copy;
};

const redactPayload = (data) => (Array.isArray(data) ? data.map(redactOrder) : redactOrder(data));

// ==================== Low-Level Request ====================

const fail = (message, extra = {}) => {
  throw Object.assign(new Error(message), { name: "AlwaseetError", ...extra });
};

const request = async ({ method = "GET", path, query = {}, form = null }) => {
  if (!config.BASE_URL) fail("ALWASEET_API_BASE_URL غير مُهيّأ");

  const url = new URL(`${config.BASE_URL}${path}`);
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== "") url.searchParams.set(key, value);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.TIMEOUT_MS);

  let response;
  try {
    const init = { method, signal: controller.signal };

    if (form) {
      // Real multipart/form-data (Postman body mode "formdata"), not
      // urlencoded - the native FormData makes fetch generate the boundary
      // itself; never set Content-Type by hand here.
      const body = new FormData();
      for (const [key, value] of Object.entries(form)) {
        if (value !== undefined && value !== null) body.set(key, String(value));
      }
      init.body = body;
    }

    response = await fetch(url, init);
  } catch (error) {
    if (error.name === "AbortError") {
      // Ambiguous outcome - the request may or may not have reached
      // Al-Waseet. Callers must treat this distinctly from a confirmed
      // failure and never blindly retry a mutating call on this path.
      fail("انتهت مهلة الاتصال بشركة الوسيط (نتيجة غير مؤكدة)", { code: "ALWASEET_TIMEOUT", ambiguous: true });
    }
    fail(`تعذّر الاتصال بشركة الوسيط: ${error.message}`, { code: "ALWASEET_NETWORK_ERROR" });
  } finally {
    clearTimeout(timer);
  }

  let body;
  try {
    body = await response.json();
  } catch {
    fail(`استجابة غير صالحة من شركة الوسيط (HTTP ${response.status})`, { code: "ALWASEET_BAD_RESPONSE", httpStatus: response.status });
  }

  if (!body || body.status !== true) {
    fail(body?.msg || `طلب شركة الوسيط فشل (HTTP ${response.status})`, {
      code: "ALWASEET_API_ERROR",
      httpStatus: response.status,
      errNum: body?.errNum,
    });
  }

  return body.data;
};

// ==================== Authentication ====================
// Token lifetime/expiry is NOT documented anywhere in the official
// collection or docs portal - this cache has no TTL by design. Callers
// that get an auth-shaped failure should re-login once and retry once,
// never in an unbounded loop.

const login = async ({ forceRefresh = false } = {}) => {
  if (!forceRefresh && cachedToken) return cachedToken;

  if (!config.isConfigured()) {
    fail("بيانات اعتماد شركة الوسيط غير مهيأة (ALWASEET_USERNAME / ALWASEET_PASSWORD)", { code: "ALWASEET_NOT_CONFIGURED" });
  }

  const data = await request({
    method: "POST",
    path: "/login",
    form: { username: config.USERNAME, password: config.PASSWORD },
  });

  if (!data?.token) fail("لم يتم استلام رمز الدخول من شركة الوسيط", { code: "ALWASEET_NO_TOKEN" });

  cachedToken = data.token;
  return cachedToken;
};

const withToken = async (fn) => {
  const token = await login();
  try {
    return await fn(token);
  } catch (error) {
    // Single retry after a fresh login, only on an auth-shaped failure -
    // never an unbounded retry loop, and never retried on ambiguous timeouts.
    if (error.code === "ALWASEET_API_ERROR" && !error.ambiguous) {
      const freshToken = await login({ forceRefresh: true });
      return fn(freshToken);
    }
    throw error;
  }
};

// ==================== Read-Only Lookups ====================

const getCities = () => cached("cities", () => request({ path: "/citys" }));

const getRegions = (cityId) =>
  cached(`regions:${cityId}`, () => request({ path: "/regions", query: { city_id: cityId } }));

const getPackageSizes = () => cached("package-sizes", () => request({ path: "/package-sizes" }));

const getStatuses = () => withToken((token) => request({ path: "/statuses", query: { token } }));

const getMerchantOrders = () => withToken((token) => request({ path: "/merchant-orders", query: { token } }));

// `ids`: array of Al-Waseet order ids (qr_id), max 25 - extra ids beyond 25
// are silently ignored by the API, not rejected.
const getOrdersByIdsBulk = (ids) =>
  withToken((token) =>
    request({
      method: "POST",
      path: "/get-orders-by-ids-bulk",
      query: { token },
      form: { ids: ids.slice(0, 25).join(",") },
    })
  );

// ==================== Create Order (Phase 4) ====================
// Deliberately bypasses `withToken`'s auto-relogin-and-retry: that retry is
// safe for idempotent GETs, never for a mutating, non-idempotent call like
// this one - Al-Waseet has no documented idempotency key (verified, Phase
// 1), so a second automatic attempt could create a real duplicate shipment.
// A failed/ambiguous call here is surfaced to the caller as-is; any retry
// is a brand-new, explicitly human-triggered call to this same function,
// never something this module does on its own.
//
// Hard-gated on config.ENABLED regardless of who calls this - the
// Dashboard/route-level checks are a second layer, not the only one.

const createOrder = async (payload) => {
  if (!config.ENABLED) {
    fail("تسجيل الشحنات لدى شركة الوسيط غير مُفعّل حاليًا (ALWASEET_ENABLED=false)", {
      code: "ALWASEET_DISABLED",
      statusCode: 403,
    });
  }

  const token = await login();
  const data = await request({ method: "POST", path: "/create-order", query: { token }, form: payload });

  // The byte-verified collection example returns `data` as a single order
  // object; the official order-creation docs describe it as an array. Both
  // are accepted so neither shape can silently break this call - never
  // guess/fabricate a record if neither shape is present.
  const record = Array.isArray(data) ? data[0] : data;

  if (!record || record.qr_id === undefined || record.qr_id === null) {
    fail("استجابة غير متوقعة من شركة الوسيط عند إنشاء الطلب", { code: "ALWASEET_BAD_RESPONSE" });
  }

  return record;
};

// ==================== Receipt Proxy ====================
// The only place a raw `qr_link` is ever fetched. Refuses anything outside
// the verified Al-Waseet host allowlist before making the request - the
// token in that URL is never forwarded to the Dashboard, only used here,
// server-side, to pull the PDF bytes.

const fetchReceiptPdf = async (url) => {
  if (!config.isTrustedReceiptUrl(url)) {
    fail("رابط الإيصال غير موثوق به", { code: "ALWASEET_UNTRUSTED_RECEIPT_URL", statusCode: 502 });
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.TIMEOUT_MS);

  let response;
  try {
    response = await fetch(url, { signal: controller.signal });
  } catch (error) {
    if (error.name === "AbortError") {
      fail("انتهت مهلة جلب الإيصال من شركة الوسيط", { code: "ALWASEET_TIMEOUT", ambiguous: true, statusCode: 504 });
    }
    fail(`تعذّر جلب الإيصال: ${error.message}`, { code: "ALWASEET_NETWORK_ERROR", statusCode: 502 });
  } finally {
    clearTimeout(timer);
  }

  if (!response.ok) {
    fail(`تعذّر جلب الإيصال من شركة الوسيط (HTTP ${response.status})`, {
      code: "ALWASEET_RECEIPT_FETCH_FAILED",
      httpStatus: response.status,
      statusCode: 502,
    });
  }

  const buffer = Buffer.from(await response.arrayBuffer());
  return { buffer, contentType: response.headers.get("content-type") || "application/pdf" };
};

module.exports = {
  login,
  getCities,
  getRegions,
  getPackageSizes,
  getStatuses,
  getMerchantOrders,
  getOrdersByIdsBulk,
  createOrder,
  fetchReceiptPdf,
  redactOrder,
  redactPayload,
  clearLookupCache,
};
