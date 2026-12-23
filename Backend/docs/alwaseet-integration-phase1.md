# Al-Waseet Shipping Integration — Phase 1 (Analysis & Architecture Only)

**Status:** No code written. No live shipments created. No production data touched.
This document is the Phase 1 deliverable: verified API surface, field mapping, proposed
architecture, and an implementation plan. Implementation starts only after a human
confirms real credentials and the gaps flagged below.

---

## 1. Verified API Endpoint Reference (Phase 2 update — byte-verified)

**Source note (superseded):** the PDF 404'd and the documenter SPA page returned no
content to a plain fetch, as recorded in the original Phase 1 pass below. **This has
since been resolved**: the documenter page loads its data from
`https://documenter.gw.postman.com/api/collections/5889333/2sA3QpCtuw`, a plain JSON
endpoint. The full official Postman collection ("Alwaseet- merchant-apis") was pulled
from there directly, giving byte-exact request fields and real (if redacted) example
responses — not a scrape. Everything in this section is now verified against that
collection, not inferred.

Base URL: `https://api.alwaseet-iq.net/v1/merchant`

**Response envelope — every endpoint returns this shape:**
```json
{ "status": true, "errNum": "S000", "msg": "...", "data": ... }
```
`status` (boolean) is the **only** reliable success indicator. `errNum` is inconsistent
across endpoints — `"S000"` on most successes, but an **empty string `""`** on
`edit-order` success, and a bare number (`2`) on login failure. Never gate success/failure
on `errNum` alone. HTTP status also varies meaningfully: login failure returns **HTTP 400**
with `status:false`.

| # | Purpose | Method & Path | Auth | Request fields | Response `data` |
|---|---|---|---|---|---|
| 1 | Merchant login | `POST /login` (form-data) | none | `username`, `password` | `{ token }` |
| 2 | Cities | `GET /citys` | none | — | `[{id, city_name}]` — **18 entries**, ids 1–18 |
| 3 | Regions | `GET /regions?city_id=ID` | none | `city_id` | `[{id, region_name}]` |
| 4 | Package sizes | `GET /package-sizes` | none | — | `[{id, size}]` — **exactly 4**: `1=عادي, 2=متوسط, 3=كبير, 4=كبير جدا` |
| 5 | Create order | `POST /create-order?token=` (form-data) | token | `client_name`, `client_mobile`, `client_mobile2?`, `city_id`, `region_id`, `type_name`, `items_number`, `price`, `location`, `package_size`, `merchant_notes?`, `replacement` (`0`/`1`) | full order echo incl. `qr_id`, `qr_link`, `merchant_price`, `company_price`, `city_fees`, `cash_fee` |
| 6 | Edit order | `POST /edit-order?token=` (form-data) | token | same as create **+ `qr_id`** | `{ msg: "تم التعديل بنجاح" }` (no data echo) |
| 7 | List merchant orders | `GET /merchant-orders?token=` | token | — | array, see §1a below |
| 8 | Order statuses (lookup) | `GET /statuses?token=` | token | — | `[{id, status}]` — **9 real values**, ids are non-sequential: `1, 2, 3, 4, 5, 7, 16, 27, 29` |
| 9 | Bulk order retrieval | `POST /get-orders-by-ids-bulk?token=` (form-data) | token | `ids` (comma-separated string, **max 25**, extras silently ignored) | array, same shape as #7 |
| 10 | Merchant invoices | `GET /get_merchant_invoices?token=` | merchant token | — | **no example in the official collection — still unverified, needs a live call** |
| 11 | Orders for an invoice | `GET /get_merchant_invoice_orders?token=&invoice_id=` | merchant token | `invoice_id` | **unverified — same gap as #10** |
| 12 | Confirm invoice receipt | `GET /receive_merchant_invoice?token=&invoice_id=` | merchant token | `invoice_id` | **unverified — same gap as #10** |

### 1a. `merchant-orders` / bulk retrieval — real field list (per order)

`client_name`, `client_mobile` (**`+964XXXXXXXXXX` international format**),
`client_mobile2`, `items_number`, `created_at`, `updated_at`, `city_id`, `city_name`,
`region_id`, `region_name`, `status_id`, `status` (Arabic text), `price`, `location`,
`merchant_notes`, `issue_notes`, `replacement` (`"0"`/`"1"` string), `type_name`, `id`
(this is the same value as `qr_id`), `delivery_price`, `package_size` (**denormalized as
the Arabic label, e.g. `"عادي"`, not the numeric id**), `has_merchant_fin_record`,
`deliver_confirmed_fin`, `merchant_invoice_id`.

**Confirmed real findings that change or sharpen the original Phase 1 assumptions:**

1. **Mobile format is international, not local.** Every `client_mobile`/`client_mobile2`
   example is `+964` + the 10-digit number **without** the leading `0`
   (e.g. `+9647704723599`). Sinuora stores `07XXXXXXXXX` (11 digits, local). The mapping
   helper **must** convert `07XXXXXXXXX` → `+964XXXXXXXXX` before calling `create-order`.
2. **`package_size` is asymmetric.** The request takes the numeric id (`1`–`4`); the
   response/list views return the Arabic label instead (`"عادي"`). A mapping table from
   id → label is required for display, separate from the id used on write.
3. **`type_name` is free text, not a lookup-table value.** Real examples include `"ملابس"`
   (clothes), `"ملابس رجالية"` (men's clothing), and plain test strings like `"test"`,
   `"b"`, `"."`. There is **no `/type-names` or equivalent endpoint** — merchants just
   type a category string. The response echoes it back as `type_name` alongside a
   derived numeric `type_id` nobody documents the meaning of. Recommendation: hardcode a
   single sensible default (e.g. `"أحذية"` — Sinuora sells shoes) rather than exposing
   this as a user-facing field in Phase 1.
4. **`qr_link` embeds the merchant's auth token in the URL**, e.g.
   `https://alwaseet-iq.net/merchant/print-single-tcpdf?id=38799216&token=@@8277...`.
   **This is a credential-bearing URL.** Handing this link to the Dashboard verbatim
   would expose a working Al-Waseet token to whoever has the link (copy/paste, shared
   screen, browser history). The Backend must either proxy/stream the PDF itself (fetch
   server-side, serve bytes to the Dashboard without the token in the URL the browser
   sees) or otherwise avoid forwarding the raw `qr_link`. This directly affects the "never
   expose tokens" requirement and changes the Dashboard design in §6.
5. **Some observed `city_id` values (e.g. `26`, name `"محطة الكاظمية"` — a Kadhimiya
   transit/pickup point) do not appear in the live `/citys` list (ids 1–18).** These look
   like internal waypoint codes on older orders, not deliverable destinations. Treat
   `/citys`' own output as the authoritative deliverable-city list; don't assume every
   `city_id` ever seen in order history is a valid one to create a new order against.
6. **Token expiry is still undocumented** — nothing in the collection states a TTL or
   refresh mechanism. This remains an open question for the live login test in §Phase 2
   Results below (login response does not include an `expires_in` or similar field).
7. **No order cancellation endpoint still confirmed absent** from the real collection —
   not just missing from the scraped docs page. Al-Waseet cancellation stays
   **out of scope** until proven otherwise via direct contact with Al-Waseet.
8. **No dedicated receipt-generation or tracking endpoint** — confirmed, same conclusion
   as the original Phase 1 pass: `qr_link` IS the receipt (see point 4 above for the
   token-exposure complication), and tracking is reading `status_id`/`status` off
   `merchant-orders` or the bulk endpoint.
9. Rate limit note (30 req/30s) was not independently re-confirmed in the collection
   itself — still carried over from the original docs-portal scrape, still assumed true.

---

## 2. Existing Sinuora Order Model — What's Already There

Reviewed: `Backend/src/models/order.model.js`, `order.controller.js`, `order.helper.js`,
`orderInput.helper.js`, `order.routes.js`, `order.validation.js`, `productVariant.model.js`,
`config/governorates.js`, `Frontend/src/pages/OrderForm.tsx`.

**Customer (`customerSchema`):** `name` (optional), `phone` (required for new orders,
regex `^07[0-9]{9}$`, 11 digits), `secondaryPhone` (optional, same format),
`instagramUsername`, `governorate` (required, must be one of 19 `IRAQI_GOVERNORATES`
constants — Arabic names), `city` (required free text, **not** an enum/id), `address`
(legacy, superseded), `nearestLandmark` (required free text).

**Order lifecycle (`ORDER_STATUSES`):** `New → Scheduled → Prepared → Out For Delivery →
Delivered | Returned | Partially Returned`, with `Cancelled` reachable from any
pre-dispatch state. (`Preparing` is a retired legacy status kept only for old records —
`orderHelper.markPrepared` accepts it as a source but new orders never enter it.)

**Role gating (`orderHelper.js`):**
- `canCreateOrder` → `superadmin, manager, saler` (create/edit/cancel/schedule orders)
- `isAdmin` → `superadmin, manager` (prepare, dispatch, revert-to-new, revert-to-prepared)
- `isFollowUp` → `superadmin, manager, saler, follow-up` (deliver, return)
- `revertToShipped` → `superadmin` only

**Totals:** `subtotal` (sum of item `totalPrice`), `deliveryFee`, `discount`,
`totalAmount = subtotal + deliveryFee - discount`, `deliveredAmount`, `returnedAmount` —
all re-derived and re-validated server-side on every save (`order.helper.js`
`calculateTotals`/`calculateFollowUpAmounts`). Inventory is reserved at creation
(`inventoryHelper.reserveStock`) and only confirmed-sold at dispatch
(`inventoryHelper.confirmSale`).

**Activity trail:** `OrderStatusHistory` (append-only, `fromStatus`/`toStatus`/`reason`/
`note`/`direction`) is merged with `OrderIssue` events by `orderIssueHelper.mergeActivity`
into one chronological feed already shown on the order detail page — this is the existing
extensibility point for adding non-status activity entries.

**What's structurally missing for Al-Waseet, confirmed by code inspection — not guessed:**
- No `city_id`/`region_id` concept anywhere. `governorate` is a closed 19-value enum;
  `city` is free text. Al-Waseet's city/region IDs almost certainly need a **manual
  mapping table** seeded from the real `/citys` and `/regions` responses — this cannot be
  derived automatically from the existing Arabic governorate strings without a live call,
  and partial name matches can silently pick the wrong city.
- No `package_size` concept at all — `Product`/`ProductVariant` carry no weight or
  dimensions (only `color`, `size` [EU shoe size], `sku`). A per-order package size is a
  **business decision**, not something inferable from existing data — Phase 1
  recommendation is a single configurable default package size, not a new per-product field.
- No `type_name`/`replacement` concept. Every Sinuora order created through `OrderForm.tsx`
  is a standard sale; nothing currently represents "this shipment is a replacement/exchange."
  Phase 1 should hardcode `replacement = false` and a fixed `type_name` until a real
  exchange-order flow exists.
- `items_number` maps cleanly to `order.items.reduce((s,i) => s + i.quantity, 0)`.
- `price` (the COD amount Al-Waseet collects) maps to `order.totalAmount` — there is no
  partial-payment/prepaid field in the schema, so the full `totalAmount` is the only
  correct value today.

---

## 3. Saniora → Al-Waseet Field Mapping (verified)

| Al-Waseet field | Sinuora source | Notes |
|---|---|---|
| `client_name` | `order.customer.name` | `name` is optional in Sinuora; require it before shipping registration or Al-Waseet gets an empty name |
| `client_mobile` | `order.customer.phone`, converted | **Confirmed format change required**: `07XXXXXXXXX` (11 digits) → `+964XXXXXXXXX` (strip leading `0`, prepend `+964`) |
| `client_mobile2` | `order.customer.secondaryPhone`, same conversion | Optional |
| `city_id` | `order.customer.governorate`, via mapping table | **Table now verified**, see below — 18 of 19 governorates match |
| `region_id` | **not representable today** | `order.customer.city` is free text; Al-Waseet regions are a fixed per-city lookup (e.g. Karbala alone has 30+ regions: `3146=مركز, 3147=منطقة الجماليه, ...`). The Dashboard needs a real region picker (populated from `GET /regions?city_id=`) — free text can't map to this reliably |
| `location` | `order.customer.nearestLandmark` (+ `address` if present) | Al-Waseet's own examples use short free text (`"market"`, `"b"`, `"نن"`) — concatenation is fine |
| `type_name` | fixed default, e.g. `"أحذية"` | Confirmed free text, no lookup endpoint exists (§1a point 3) |
| `items_number` | `sum(order.items[].quantity)` | Direct |
| `price` | `order.totalAmount` | Full COD amount; no partial-payment concept in either system |
| `package_size` | fixed default `1` (`عادي`/normal) | Only 4 real values exist (§1); `1` fits Sinuora's shoe-box-sized products as a starting default, pending merchant confirmation |
| `replacement` | `0` (fixed) | Confirmed to be literally `0`/`1`, not boolean |
| `merchant_notes` | `order.notes` (optional) | Direct; no documented length limit found |
| `qr_id` (response) | → `order.shipping.externalOrderId` | See §4 |
| `qr_link` (response) | → `order.shipping.receiptUrl` | **Contains an embedded auth token (§1a point 4) — must be proxied, never forwarded raw to the Dashboard** |

### Verified governorate → `city_id` mapping

| Sinuora governorate | Al-Waseet `city_id` | Al-Waseet `city_name` |
|---|---|---|
| بغداد | 1 | بغداد |
| كربلاء | 2 | كربلاء |
| الأنبار | 3 | الانبار |
| بابل | 4 | الحلة - بابل |
| البصرة | 5 | البصرة |
| دهوك | 6 | دهوك |
| ديالى | 7 | ديالى |
| أربيل | 8 | اربيل |
| كركوك | 9 | كركوك |
| ميسان | 10 | العمارة - ميسان |
| المثنى | 11 | السماوة - المثنى |
| النجف | 12 | النجف |
| نينوى | 13 | نينوى |
| القادسية | 14 | الديوانية - القادسية |
| صلاح الدين | 15 | صلاح الدين |
| السليمانية | 16 | السليمانية |
| ذي قار | 17 | الناصرية - ذي قار |
| واسط | 18 | الكوت - واسط |
| **حلبجة** | **none** | **Al-Waseet has no city for Halabja at all (only 18 cities exist, ids 1–18).** This is a real gap, not a lookup failure — a human must decide whether Halabja orders fall back to Sulaymaniyah's region list, get a different carrier, or are blocked from Al-Waseet registration entirely. Do not guess this. |

---

## 4. Proposed Order Schema Addition (Additive Only)

A single optional, `_id: false` subdocument on `Order`, default `undefined` so every
historical order is untouched and nothing becomes newly required:

```js
shipping: {
  type: new mongoose.Schema({
    provider: { type: String, enum: ["alwaseet"], default: undefined },
    externalOrderId: { type: String, default: null },       // qr_id
    receiptUrl: { type: String, default: null },            // qr_link
    externalStatus: { type: String, default: null },        // text from /statuses
    externalStatusId: { type: Number, default: null },
    integrationStatus: {
      type: String,
      enum: ["not_registered", "pending", "registered", "failed", "pending_unconfirmed"],
      default: "not_registered",
    },
    lastSyncedAt: { type: Date, default: null },
    registeredAt: { type: Date, default: null },
    lastError: {
      message: { type: String, default: null },
      at: { type: Date, default: null },
    },
  }, { _id: false }),
  default: undefined,
}
```

This satisfies every field the task requirements list (provider, external id, receipt
URL, external status + id, integration status, last sync date, creation date, error info)
without touching `status`, totals, inventory, or any existing index. No other schema
changes are proposed.

---

## 5. Proposed Backend Architecture

All new code lives behind the existing conventions already used for other external
integrations (`cloudinary.service.js`, `maintenance.service.js`'s job-queue pattern):

- **`config/alwaseet.js`** — reads `ALWASEET_BASE_URL`, `ALWASEET_USERNAME`,
  `ALWASEET_PASSWORD`, `ALWASEET_REQUEST_TIMEOUT_MS`, `ALWASEET_DEFAULT_PACKAGE_SIZE_ID`,
  `ALWASEET_DEFAULT_TYPE_NAME` from env (pattern matches `.env.example`'s existing
  `CLOUDINARY_*` block). Credentials never leave this module.
- **`services/alwaseet.service.js`** — the only module that ever calls
  `api.alwaseet-iq.net`:
  - In-memory cached token with TTL; on a `999`/401-shaped failure, re-login **once**
    and retry the original call once — never an unbounded retry loop.
  - A single request wrapper enforcing a timeout (e.g. 15s) and a self-imposed rate cap
    comfortably under 30 req/30s.
  - Every outbound/inbound log line goes through a redaction step that strips
    `username`/`password`/`token` and masks `client_mobile`/`client_name` (e.g. last 4
    digits only) before anything is written to logs.
  - On an ambiguous failure (timeout/`ECONNABORTED`, i.e. "request may or may not have
    reached Al-Waseet"), the call returns a distinct `ambiguous` result — it never
    silently retries `create-order`, because a blind retry is exactly how a duplicate
    shipment gets created.
- **`helpers/alwaseetMapping.helper.js`** — pure mapping functions (Sinuora order →
  Al-Waseet payload) plus the city/region lookup table described in §2/§3. The lookup
  table is seeded once real `/citys` + `/regions` data is available (Phase 2 task), not
  guessed now.
- **New order-helper actions**, following the exact pattern `order.helper.js` already
  uses for `markPrepared`/`dispatchOrder` (role check → `runTransaction` → mutate →
  `saveHistory`):
  - `registerShipment({ user, id })` — gated to `isAdmin` (superadmin/manager), same as
    `markPrepared`/`dispatchOrder`. Preconditions: order status must be `Prepared` or
    later (not `New`/`Scheduled`/`Cancelled`); `order.shipping` must be
    `undefined`/`not_registered`/`failed` — **never** re-register an order whose
    `integrationStatus` is `registered` or `pending`. This is the core duplicate-shipment
    guard, enforced inside the same transaction as the order read, so a concurrent
    double-click can't race past it.
  - `syncShipmentStatus({ user, id })` — manual pull of current status via bulk-by-ids or
    merchant-orders, updates only `shipping.*` fields, never touches `order.status`.
- **No new background polling job in Phase 1** — reconciliation stays a manual,
  staff-triggered action (`syncShipmentStatus`) until the manual flow is validated.
  Automating it later follows the exact job-queue shape already in
  `maintenance.service.js` (staged → processing → done/pending-with-backoff).

**Dashboard never talks to Al-Waseet directly** — every call above is Backend-only,
matching the task requirement and the existing pattern where Cloudinary credentials also
never reach the Frontend.

---

## 6. Proposed Dashboard Integration

- Order detail page gains a "Shipping" panel, visible once an order reaches `Prepared`
  (mirrors how the dispatch/deliver actions are already gated by status in
  `actionsFor`-style helpers referenced in `OrderForm.tsx`).
- Panel shows: integration status badge (separate from the existing internal status
  badge — **never conflated**), a "Register with Al-Waseet" button (role-gated client-side
  the same way existing admin-only actions are, enforced server-side regardless), the
  `qr_id`, a "Print Receipt" action, last synced timestamp, and a manual "Refresh Status"
  button. **"Print Receipt" must call a Backend endpoint that streams the PDF bytes
  through the server** (fetch `qr_link` server-side, pipe the response to the Dashboard) —
  confirmed in §1a point 4 that `qr_link` carries a live Al-Waseet auth token in its query
  string, so the raw URL can never be handed to the browser directly.
- The existing horizontal status timeline and the chronological activity feed
  (`orderIssueHelper.mergeActivity`) are **not modified** — shipping integration state
  lives only in the new panel, satisfying the requirement to keep both timelines intact
  and the internal lifecycle independent of external status.

---

## 7. Duplicate Shipment Prevention

1. Schema-level guard: `registerShipment` only proceeds when
   `shipping` is absent or `integrationStatus` is `not_registered`/`failed`.
2. Transaction-level guard: the status check and the write happen inside the same
   `runTransaction` session already used elsewhere in `order.helper.js`, so two
   concurrent register attempts can't both pass the check.
3. Ambiguous-timeout handling: a request that times out without a confirmed
   success/failure response sets `integrationStatus = "pending_unconfirmed"` and
   **blocks further automatic registration attempts** — a human must reconcile (check
   Al-Waseet's merchant-orders list for a matching order before deciding to retry or
   not) before the system will try again. This directly satisfies requirement 5's "no
   automatic retry after an ambiguous timeout without reconciliation."
4. Known limitation to flag back to Al-Waseet/verify: nothing in the scraped docs shows
   a merchant-supplied idempotency/reference field on `create-order`. If none exists,
   reconciliation after an ambiguous timeout has to match by `client_mobile` + `price` +
   a tight time window, which is inherently fuzzy — worth confirming directly with
   Al-Waseet support before Phase 2 implementation.

---

## 8. Error Handling & Synchronization Strategy

- All Al-Waseet errors are caught in `alwaseet.service.js` and re-thrown as a typed error
  (`{ statusCode, code: "ALWASEET_*" }`) matching the existing `fail()` convention used
  throughout `order.helper.js`/`orderInput.helper.js`, so controllers don't need
  Al-Waseet-specific error handling.
- `shipping.lastError` always stores the last failure's message + timestamp, visible to
  staff in the Dashboard panel, without ever rolling back the parent order's own state.
- Status sync is pull-only and manual in Phase 1 (`syncShipmentStatus`); only `shipping.*`
  fields change, `order.status` is never driven by it.

---

## 9. Credentials & Configuration Variables — implemented in Phase 2

Added to `.env.example` (blank placeholders) and to `src/config/alwaseet.js`:

```
ALWASEET_API_BASE_URL=https://api.alwaseet-iq.net/v1/merchant
ALWASEET_USERNAME=
ALWASEET_PASSWORD=
ALWASEET_TIMEOUT_MS=15000
ALWASEET_ENABLED=false
```

Real values are entered directly into the local, git-ignored `Backend/.env` only — never
by this agent, never into `.env.example`, never logged. `ALWASEET_ENABLED` is a master
switch for the future order-registration flow (Phase 3+); it does not gate the read-only
verification script in §Phase 2 below. No credential is ever referenced from
Frontend/Dashboard code, matching the existing `CLOUDINARY_*`/`JWT_*` pattern.

---

## 10. Implementation Plan

| Phase | Scope | Exit criteria |
|---|---|---|
| **0 (this doc)** | Analysis, architecture, field mapping | Reviewed and approved by a human; no code |
| **1** | Verify real API contract: import the Postman collection and/or make one live call per endpoint with a real test merchant account; confirm city/region ID shapes, auth error shape, and whether an idempotency field exists on `create-order` | Written confirmation of exact request/response schemas, replacing the "unverified" caveats in §1 |
| **2** | Backend foundation: `config/alwaseet.js`, `alwaseet.service.js` (login/token/http wrapper only, mocked tests), additive `shipping` subdocument on `Order` | Unit tests pass against mocked Al-Waseet responses; no route wired yet; no schema regression on existing order tests |
| **3** | `alwaseetMapping.helper.js` + `registerShipment`/`syncShipmentStatus` order-helper actions, role-gated routes, duplicate-shipment guard, structured error handling | Integration tests (mocked API) cover: happy path register, duplicate-register rejection, ambiguous-timeout → `pending_unconfirmed`, status sync |
| **4** | Dashboard "Shipping" panel: register button, receipt link, status badge, manual refresh | Manually tested end-to-end against the mocked backend; existing timelines unchanged |
| **5** | Pilot: enable for a small, explicitly chosen set of real orders with real credentials, under close monitoring | No duplicate shipments, no incorrect COD amounts, reconciliation flow exercised at least once |
| **6** | Full rollout | — |

Phases 2–6 require the gaps in §1/§2 (city/region mapping, package size decision,
idempotency field) resolved first — do not start Phase 2 coding on assumed field names.

---

## Phase 2 — Authentication & Read-Only Verification

**Status:** Foundation code written (config + read-only API client + verification
script). No order was created, edited, or cancelled on Al-Waseet. No MongoDB write, no
inventory change, no order-lifecycle change. `ALWASEET_ENABLED` stays `false` — nothing
in this phase can register a real shipment even if invoked by mistake, because the
registration flow itself doesn't exist yet.

### What changed since Phase 1

The PDF 404 and the unreadable documenter SPA (§1, original note) are resolved: the
documenter page loads its data from a plain JSON endpoint
(`https://documenter.gw.postman.com/api/collections/5889333/2sA3QpCtuw`), which was
fetched directly. §1, §1a, and §3's field mapping and city table above are now marked
**verified** against that real collection export, not scraped guesses.

### Modified / added files

| File | Purpose |
|---|---|
| `Backend/.env.example` | Added `ALWASEET_API_BASE_URL`, `ALWASEET_USERNAME`, `ALWASEET_PASSWORD`, `ALWASEET_TIMEOUT_MS`, `ALWASEET_ENABLED` placeholders |
| `Backend/src/config/alwaseet.js` | Reads the above from env; `isConfigured()` helper |
| `Backend/src/services/alwaseet.service.js` | The only module allowed to call `api.alwaseet-iq.net`. Implements **only** `login`, `getCities`, `getRegions`, `getPackageSizes`, `getStatuses`, `getMerchantOrders`, `getOrdersByIdsBulk` — deliberately no create/edit/cancel yet. Token cached in-memory (no TTL — undocumented by Al-Waseet); single re-login-and-retry on an auth-shaped failure, never on an ambiguous timeout; redacts customer name/mobile/notes before anything is logged |
| `Backend/scripts/alwaseet-verify.js` | Verification script — calls every read-only endpoint once, prints a sanitized report, cross-checks `IRAQI_GOVERNORATES` against the real `/citys` response |
| `Backend/package.json` | Added `"alwaseet:verify": "node scripts/alwaseet-verify.js"` |

### Running the verification

```
cd Backend
# Add real credentials to the local .env (never committed):
#   ALWASEET_USERNAME=...
#   ALWASEET_PASSWORD=...
npm run alwaseet:verify
```

The script exits non-zero if any step fails and never prints the token value, password,
or raw customer PII — mobiles are masked to their last 4 digits and names/notes/location
are redacted before printing.

### Authentication test results — LIVE, run against the real merchant account

```
[OK]   Login (merchant authentication)       — token received, length 52
[OK]   GET /citys                             — 18 cities (ids 1-18, no token needed)
[OK]   GET /package-sizes                     — 4 sizes (no token needed)
[FAIL] GET /statuses                          — "ليس لديك صلاحية الوصول" (no access permission)
[OK]   GET /regions?city_id=1 (Baghdad)        — 771 regions
[OK]   GET /regions?city_id=2 (Karbala)        — 255 regions
[FAIL] GET /merchant-orders                   — "ليس لديك صلاحية الوصول" (no access permission)
       POST /get-orders-by-ids-bulk           — skipped (no order ids available to sample)
```

**Critical new finding: this merchant account's token is rejected with a permission
error on both `/statuses` and `/merchant-orders`**, while `/citys`, `/package-sizes`,
and `/regions` all work fine with the same token. This is not a bug in the verification
script — it's the live API telling us this specific account (`099@sinuora`) does not
currently have merchant-order read access. Two real possibilities, not guessed: either
this is a newly-provisioned account still missing a permission grant on Al-Waseet's side,
or merchant-employee accounts have narrower scope than a primary merchant account (the
original docs portal noted invoice endpoints specifically require "merchant token, not
merchant-user" — the same two-tier distinction may apply here). **Action needed before
Phase 3**: confirm with whoever set up this Al-Waseet account (or Al-Waseet support)
whether it has full merchant-API scope, since the sync flow designed in §7/§8 depends
entirely on `/merchant-orders` and `/statuses` working. Untested and unknown as a result:
token expiry/refresh behavior — no TTL was observed in the login response, and no
long-running test was done to see when/if the cached token stops working. **Receipt PDF
(`qr_link`) availability was not verified** — it's only returned by `create-order`
(which this phase never calls) or by listing/retrieving existing orders, which is
exactly what `/merchant-orders` denies for this account; there is no standalone
"get receipt for order X" endpoint to try instead.

**Live city list — small corrections to the Phase 2 mapping table above** (the earlier
table used the Postman collection's older sample names; the live account returns
slightly different labels for 2 of the 18 cities):
- id 3 is now `"الانبار - الرمادي"` (was `"الانبار"` in the sample)
- id 15 is now `"صلاح الدين - تكريت"` (was `"صلاح الدين"` in the sample)
- all other 16 city names match the sample exactly

The automated governorate cross-check in the verification script flagged `أربيل` and
`الأنبار` as "no match" — this is a false negative in the script's plain substring
match, caused by Arabic hamza spelling differences (`أ`/`ا`), not a real gap: `أربيل`
↔ `اربيل` (city id 8) and `الأنبار` ↔ `الانبار - الرمادي` (city id 3) are the same
place. **The only genuine, twice-confirmed gap is حلبجة (Halabja)** — absent from both
the sample collection and this live account's 18-city list. That decision (§3) still
needs a human call before Phase 3.

### Remaining API limitations (unchanged from §1, still unverified)

- Merchant invoice endpoints (`get_merchant_invoices`, `get_merchant_invoice_orders`,
  `receive_merchant_invoice`) have **no example response** in the official collection —
  still need a live call with an account that has at least one invoice.
- Token expiry/refresh behavior is undocumented anywhere — only a live, time-delayed test
  can confirm it.
- No order cancellation endpoint exists in the verified collection — confirmed absent,
  not just undocumented.

### Required changes to the order form (confirmed, not new)

No changes to `OrderForm.tsx` are needed for Phase 2 (read-only verification only). For
the eventual registration flow (Phase 3+), confirmed by this phase's findings:
- A **searchable region picker** is required once an order reaches "Prepared" — today's
  free-text `city` field cannot address Al-Waseet's per-governorate region lists, which
  are far larger than assumed: the live account returned **771 regions for Baghdad** and
  **255 for Karbala** alone. A plain `<select>` is not usable at that size; this needs a
  searchable/autocomplete component, fetched and cached per `city_id`. This is new UI,
  not a relabeling of an existing field.
- No change needed for `type_name`/`package_size`/`replacement` — all three are
  Backend-only fixed defaults per §3, invisible to the order form.

### Recommended architecture (unchanged, now backed by verified data)

§5–§8 above stand as written. The one addition: the "Print Receipt" action must be a
Backend-proxied download, not a direct link to `qr_link`, because that URL carries a live
Al-Waseet auth token (§1a point 4).

---

## Phase 3 — Location Mapping & Dashboard Foundation

**Status:** Implemented and tested. `ALWASEET_ENABLED` stays `false`. No shipment was
created/edited/cancelled on Al-Waseet. No MongoDB production data was touched (the
`shipping` field is additive and `undefined` on every existing order until a staff
member explicitly sets a location on a specific order). No inventory or financial logic
was touched. Only the two endpoints already verified safe in Phase 2 as not requiring
special permission (`/citys`, `/regions`, `/package-sizes`) are called live; `/statuses`
and `/merchant-orders` are still permission-blocked (Phase 2 finding) and nothing in this
phase calls them.

### What was built

**Backend**
| File | Purpose |
|---|---|
| `src/config/alwaseetCityMap.js` | The verified governorate → `city_id` table from §3 as code. حلبجة is absent on purpose — `mapGovernorateToCity` returns `null`, never a guess. |
| `src/helpers/alwaseetMapping.helper.js` | Pure functions: `normalizeMobileForAlwaseet` (`07XXXXXXXXX` → `+964XXXXXXXXX`), `buildShippingMapping(customer)` (computed fresh every read, never stored — can't go stale) |
| `src/services/alwaseet.service.js` | Added an in-memory, 24h-TTL cache (`cached()`) around `getCities`/`getRegions`/`getPackageSizes` — verified by test to only hit the network once per city even across repeated calls |
| `src/models/order.model.js` | Additive `shipping` subdocument (`_id:false`, `default: undefined`) exactly as designed in §4 |
| `src/helpers/order.helper.js` | `serialize()` now attaches a computed `shippingMapping` to every order response; new `setShippingLocation({user, id, regionId})` — validates the governorate is supported, validates `regionId` against the *live* region list for that city (never trusts a client-supplied region name), gated to `isAdmin` (superadmin/manager) |
| `src/controllers/alwaseet.controller.js`, `src/routers/alwaseet.routes.js` | New `/api/v1/alwaseet/cities`, `/regions?cityId=`, `/package-sizes` — Backend-proxied, auth-only, read-only, mounted in `app.js` |
| `src/routers/order.routes.js`, `src/controllers/order.controller.js`, `src/validation/order.validation.js` | New `PATCH /orders/:id/shipping/location`, role-gated to `superadmin`/`manager` |
| `tests/alwaseetMapping.unit.test.js`, `tests/alwaseetService.unit.test.js` | 13 new tests — all against **mocked** `fetch`, matching the "mocked responses for unavailable/untested-live paths" requirement; added to `npm test` |

**Frontend**
| File | Purpose |
|---|---|
| `src/lib/types.ts` | `ShippingMapping`, `OrderShipping`, `IntegrationStatus`, `AlwaseetRegion`/`City`/`PackageSize`; `Order.shippingMapping`/`Order.shipping` |
| `src/pages/Orders.tsx` | New `ShippingPanel` component in `OrderDetail`'s aside, visible from `Prepared` onward. Shows the mapped city, saved region (or "not set"), package size, integration status, and the normalized outbound mobile number for staff transparency. Explicitly renders "واسعيت does not support this governorate" for Halabja instead of hiding the gap. A "Set region" action (admin-only) opens a dependent, searchable `<select>` of regions fetched live (cached) for the order's mapped city, via `FieldsForm`/`Modal` — the same primitives every other order action already uses, not a new component pattern. |

### Live/mocked distinction (as required)

- **Live, verified in this phase**: `GET /alwaseet/cities`, `GET /alwaseet/regions`,
  `GET /alwaseet/package-sizes` call the real Al-Waseet API when exercised through the
  Dashboard — these are exactly the three endpoints Phase 2 confirmed work without a
  permission error.
- **Mocked only**: all 13 new automated tests mock `global.fetch` — no test run touches
  the real Al-Waseet API. `/statuses` and `/merchant-orders` remain untouched by any
  production code path in this phase (still permission-blocked per Phase 2).
- **Not implemented at all**: shipment creation/registration (`create-order`), editing,
  cancellation. `order.shipping.integrationStatus` can only ever read `not_registered` in
  this phase — nothing in the codebase can change it yet.

### Test results

```
Backend: npm test            → 139 passed, 0 failed (incl. 13 new Al-Waseet tests)
Backend: npm run test:integration → 164 passed, 0 failed (real in-memory MongoDB,
                                     confirms the new `shipping` field doesn't break
                                     the existing order lifecycle)
Frontend: npm run build      → tsc -b + vite build succeeded, no type errors
Frontend: npm test (vitest)  → 51 passed, 0 failed
```

No ESLint config/script exists in this repo (confirmed — `npm run lint` is not defined
and no `.eslintrc`/`eslint.config.*` is present), so `tsc -b` is this project's only
static frontend check; it passed cleanly.

### Preserved, unchanged (verified by the passing test suites above)

- Existing order statuses, horizontal timeline, and chronological activity history —
  `ShippingPanel` is a separate aside card, never merged into either.
- `order.shipping.integrationStatus` is fully independent of `order.status` — nothing in
  `setShippingLocation` reads or writes `order.status`.
- Existing permissions model — the new mutation route reuses `isAdmin` (superadmin/
  manager), the same gate as `prepare`/`dispatch`; the new lookup routes require only
  `auth`, same as other non-sensitive reference data.
- Existing inventory and financial calculations — `setShippingLocation` touches only
  `order.shipping` and `order.updatedBy`.

---

## Phase 4 — Shipment Registration & Receipt Foundation

**Status:** Implemented and tested with **mocked Al-Waseet responses only**. No real
shipment was created, edited, or cancelled. `ALWASEET_ENABLED` is still `false`, and this
is now enforced at the lowest layer: `alwaseetService.createOrder` refuses to run at all
while the flag is false, regardless of which route or role calls it — verified by its own
test, not just asserted. No production data, inventory, or financial calculation was
touched; no inventory/sales movement is created by registration.

### 1–2. Shipment registration & eligibility

`helpers/alwaseetMapping.helper.js` gained `buildAlwaseetOrderPayload(order)`, a pure
mapper to the exact fields verified in Phase 2's Postman export: `client_name`,
`client_mobile`/`client_mobile2` (converted to `+964…`), `city_id`, `region_id`,
`location` (from `nearestLandmark`), `type_name` (fixed default, no lookup endpoint
exists), `items_number`, `price`, `package_size`, `merchant_notes`, `replacement` (fixed
`"0"`).

**COD/price semantics — explicitly flagged, not assumed.** `computeCodAmount` currently
returns `order.totalAmount`, documented in code as **unverified**: Al-Waseet's own sample
data shows it tracks its own delivery fee separately (`company_price`/`delivery_price`,
deducted from `price` to produce `merchant_price`), and whether Sinuora's own
`deliveryFee` should be included, excluded, or reconciled against that is a real business
question this code cannot answer on its own. Until that's resolved with Al-Waseet or the
business, the exact COD figure is shown to a human in the confirmation dialog **every
single time**, so a person reviews it before every registration rather than the system
deciding silently.

`helpers/order.helper.js` gained `checkShippingEligibility(order)` — a pure function
returning `{eligible, reasons[]}` covering every criterion in the spec (status must be
exactly `Prepared`, governorate supported, valid mobile, name, nearest landmark present,
region + package size set, not already registered/registering/unconfirmed). It's attached
to every serialized order as `shippingEligibility`, so the Dashboard shows the Backend's
own reasons verbatim rather than guessing why a button is disabled.

### 3. Shipping Panel (Dashboard)

`ShippingPanel` in `Orders.tsx` now shows: integration status badge (including the new
`registering` state), city/region/package size, **رقم شحنة الوسيط** (`externalOrderId`),
**تاريخ التسجيل** (`registeredAt`), **الموظف المسؤول** (`registeredBy`, populated server-
side), the live `shippingEligibility.reasons` list whenever ineligible, a **"تسجيل الشحنة
لدى الوسيط"** / **"إعادة المحاولة"** button (role- and eligibility-gated), and **"طباعة
وصل التوصيل"** once `hasReceipt` is true. Clicking register opens a confirmation dialog
(**معاينة بيانات الشحنة**) listing every field that will be sent — name, both mobiles,
city/region, package size, item count, replacement flag, and the exact COD amount in
bold — before the real `تأكيد التسجيل` submit.

### 4. Integration statuses

Renamed `pending` → `registering` (matching the spec exactly) across the schema, service,
and Frontend types: `not_registered | registering | registered | failed |
pending_unconfirmed`. Fully independent of `order.status` — verified by test (dispatching
an order after registration changes `order.status` without touching
`shipping.integrationStatus`, and vice versa).

### 5. Duplicate shipment prevention

- **Atomic DB guard**: `registerShipment` claims the order via a single
  `Order.findOneAndUpdate({_id, status:"Prepared", "shipping.integrationStatus":{$in:
  ["not_registered","failed"]}}, {$set:{"shipping.integrationStatus":"registering", ...}})`.
  MongoDB's single-document `findOneAndUpdate` is inherently atomic, so two concurrent
  requests can never both pass — verified by test: two simultaneous `registerShipment`
  calls on the same order produce exactly one success and one `409`, and the mocked
  `createOrder` is called exactly once.
- **No idempotency key assumed**: confirmed (again) that Al-Waseet's `create-order` has no
  documented idempotency field — duplicate prevention is entirely Sinuora-side.
- **No auto-retry, ever, for this call**: `alwaseetService.createOrder` deliberately
  bypasses the generic `withToken` auto-relogin-and-retry wrapper used by the read-only
  lookups — a mutating, non-idempotent call must never be retried automatically for any
  reason, not just on an ambiguous timeout.
- **Ambiguous timeout → `pending_unconfirmed`, and then genuinely stuck**: an
  `ALWASEET_TIMEOUT`/`ambiguous:true` failure sets `pending_unconfirmed`; `
  checkShippingEligibility` then refuses *any* further registration attempt on that order
  while in that state — verified by test. Since `/merchant-orders` remains permission-
  blocked (Phase 2), there is currently no way to reconcile such an order at all; it stays
  blocked until that permission is resolved or someone manually corrects the record.
- **Confirmed (non-ambiguous) failures set `failed`** and are explicitly retryable —
  verified by test (retry after a confirmed rejection succeeds with a fresh mock).

### 6. Receipt and barcode

- `order.shipping.receiptUrl` (the raw, token-bearing `qr_link`) is stored but **never**
  serialized to the Dashboard — `serialize()` strips it and exposes only a boolean
  `hasReceipt`. Verified by test: the order-detail JSON for a registered order does not
  contain the mocked token substring anywhere.
- New `GET /orders/:id/shipping/receipt` — Backend-only proxy. Validates the stored URL
  against a `alwaseet-iq.net`-only host allowlist (`config.isTrustedReceiptUrl`) **before**
  attempting any fetch — verified by test: a record manually tampered to point at
  `evil.example.com` is refused (502) with the external host never actually called.
  Access is restricted to the same per-role order-visibility scope as viewing the order
  itself (a role that can't see the order gets 404, verified by test).
- No substitute barcode/receipt is generated — the proxy only ever streams Al-Waseet's own
  PDF bytes through.

### 7–8. Order editing, synchronization, lifecycle & inventory

Not yet implemented (out of scope for Phase 4 per the live permission blocker): detecting
drift between a registered shipment and a later order edit, and blocking unsafe edits,
require `edit-order`/status sync against Al-Waseet, which still needs the account's
`/merchant-orders` permission fixed first (Phase 2 finding, unresolved). Flagging this
explicitly rather than building a sync mechanism against data this account can't read.
What *is* verified by test: registering a shipment never changes `order.status`, never
touches inventory (`reservedQuantity`/`stockQuantity` unchanged, zero `SALE` movements),
never affects totals, and the existing `dispatchOrder`/`deliverOrder` lifecycle still works
unmodified afterward.

### 9. Activity history

Reuses the existing `OrderStatusHistory` mechanism exactly as the order-edit flow already
does (same-status entries, i.e. `fromStatus === toStatus`) — no new model. Every
registration attempt (success, confirmed failure, or ambiguous timeout) records the acting
user, timestamp, and a sanitized reason/note (the error message or the external order id —
never a token or raw customer PII beyond what's already on the order).

### Modified / added files (Phase 4 delta only)

| File | Change |
|---|---|
| `src/config/alwaseet.js` | `isTrustedReceiptUrl` + the `alwaseet-iq.net` host allowlist |
| `src/services/alwaseet.service.js` | `createOrder` (hard-gated, no auto-retry), `fetchReceiptPdf` (host-validated, timeout-guarded) |
| `src/helpers/alwaseetMapping.helper.js` | `DEFAULT_TYPE_NAME`, `computeCodAmount`, `buildAlwaseetOrderPayload` |
| `src/models/order.model.js` | `pending` → `registering`; added `registeringBy`/`registeredBy` |
| `src/helpers/order.helper.js` | `checkShippingEligibility`, `registerShipment`, `getRawShippingReceiptUrl`; `serialize()` now strips `receiptUrl` → `hasReceipt` and attaches `shippingEligibility` |
| `src/controllers/order.controller.js`, `src/routers/order.routes.js` | `POST /orders/:id/shipping/register`, `GET /orders/:id/shipping/receipt`; `getOrderById` now populates `shipping.registeredBy` |
| `tests/orders.integration.test.js` | 12 new tests (real in-memory MongoDB + real HTTP routes, mocked Al-Waseet calls) |
| `Frontend/src/lib/api.ts` | exported `apiBase` for the one non-JSON (PDF) endpoint |
| `Frontend/src/lib/types.ts` | `registering` status, `ShippingEligibility`, `hasReceipt`, `registeredBy`/`registeringBy` |
| `Frontend/src/pages/Orders.tsx` | `ShippingPanel` register/confirm/receipt UI |

### Test results

```
Backend  npm test                 → 139 passed, 0 failed
Backend  npm run test:integration → 176 passed, 0 failed (12 new: success path, missing
                                     name/region/package size, unauthorized, duplicate,
                                     concurrent (atomic guard), confirmed failure + retry,
                                     ambiguous timeout + blocked retry, receipt proxy +
                                     token non-exposure, untrusted-host rejection, and the
                                     ENABLED=false hard gate itself)
Frontend npm run build (tsc -b + vite) → succeeded, no type errors
Frontend npm test (vitest)        → 51 passed, 0 failed
```

### Remaining live API verification requirements

1. **COD/price semantics** — needs a real conversation with Al-Waseet (or a live test
   order once authorized) to confirm whether `price` should include Sinuora's own
   `deliveryFee` or not, given Al-Waseet deducts its own delivery fee separately.
2. **`/statuses` and `/merchant-orders` permission** — still blocked for this merchant
   account (Phase 2 finding). Blocks any real synchronization/reconciliation feature and
   is the reason `pending_unconfirmed` orders currently have no recovery path.
3. **A real `create-order` call has never been made.** Everything in Phase 4 is tested
   against mocked responses shaped like the verified Postman examples — the exact
   request/response behavior of a live call (including whether `type_name`/`package_size`
   defaults are accepted, and the true token-expiry behavior noted as unverified since
   Phase 2) remains unconfirmed until `ALWASEET_ENABLED` is deliberately turned on against
   a real test order.

---

## Phase 5 — Live Activation & End-to-End Verification

**Status:** `ALWASEET_ENABLED=true` is live in `Backend/.env`. One real `create-order` call
was made against the real Al-Waseet API, with the human account owner's explicit,
order-specific confirmation beforehand (name, destination, COD amount shown before
submitting). **The account was refused by Al-Waseet itself** — no shipment exists on
Al-Waseet's side as a result of this phase.

### 1. Live activation

- `ALWASEET_ENABLED=true` and real credentials were already present in `Backend/.env`
  (set directly by the account owner, never by this agent).
- Live-verified again (read-only): login ✅, `/citys` ✅, `/package-sizes` ✅, `/regions` ✅
  (Baghdad 771, Karbala 255 — unchanged from Phase 2). **`/statuses` and
  `/merchant-orders` are still permission-denied**, identical to Phase 2.
- New `GET /alwaseet/status` (`{enabled, configured}`, no secrets) lets the Dashboard
  show whether live registration is actually switched on, rather than only finding out
  after a failed attempt.
- No process-manager restart was performed by this agent — wherever the Backend actually
  runs persistently (outside this session), it needs its own restart/redeploy to pick up
  the `.env` change. Verification here was done by invoking the same code paths directly
  against the same `.env`/database, which exercises identical logic but is not a
  substitute for restarting your actual running server process if one exists.

### 2. Shipment registration — the critical new finding

**The real `create-order` call was rejected: `"ليس لديك صلاحية الوصول"` (no permission) —
the exact same error already seen on `/statuses` and `/merchant-orders`.** This means the
permission restriction on this merchant account (`099@sinuora`) is **not limited to the
two read endpoints already flagged in Phase 2** — it extends to shipment creation itself.
Of the eight endpoints this integration needs, only three (`/citys`, `/regions`,
`/package-sizes`) are actually usable by this account today.

This was reproduced twice in a row (both attempts on the confirmed test order below),
and the order's own history shows the account owner had already hit the same wall several
times via the Dashboard before this session, going back to when `ALWASEET_ENABLED` was
still `false` (those earlier attempts correctly returned the Backend's own
"not enabled" message, not a live API error — proof the hard gate worked as designed
before being switched on).

No shipment was created on Al-Waseet's side by either attempt (the request was refused
before anything was created), so no COD obligation or courier dispatch exists as a result
of this phase. The order itself was left in a clean `failed` state afterward — no stuck
`registering` lock, `order.status` unchanged (`Prepared`), totals unchanged, inventory
untouched — consistent with the duplicate-prevention design verified by mocked tests.

**Action needed before this integration can ever go live**: contact Al-Waseet (or whoever
provisioned this account) to confirm `099@sinuora` has full merchant-API scope, including
`create-order`. Until then, no amount of further Sinuora-side work can make registration
succeed — the blocker is entirely on Al-Waseet's/the account's side.

### 3. Official receipt and barcode

**Not verifiable this phase** — a receipt only exists after a successful `create-order`,
which has never happened. The receipt-proxy infrastructure (host-allowlist, secure
streaming, inline preview/print, and the new `?download=1` attachment mode) is built and
tested against mocked PDF responses (Phase 4), but the *real* PDF/barcode rendering
remains unverified until a registration actually succeeds.

### 4. Shipment status synchronization

`/statuses`, `/merchant-orders`, and bulk retrieval are **still permission-denied**,
rechecked live in this phase with an identical result to Phase 2. Per the explicit
instruction not to fabricate data or bypass authorization, no sync/reconciliation feature
was built. The Dashboard instead shows this honestly: a disabled "تحديث الحالة" button
with a tooltip explaining the restriction, and an "الحالة الخارجية" row that states
plainly it's unavailable rather than showing nothing or a fake value.

### 5. Dashboard panel — final state

All items from the spec are present: integration status, governorate/region, package
size, register/retry button, official shipment number (blank until a registration ever
succeeds), registration date, external status (explicitly "unavailable" with the reason),
print button, **new download button**, a disabled refresh-status button with an
explanatory tooltip, and the Backend's own Arabic eligibility reasons shown verbatim.

### 6–8. Integrity, final verification

No change to status timeline, activity history mechanism, inventory, financial
calculations, returns/cancellations, permissions, or filters/statistics — registration
continues to touch only `order.shipping` and record a same-status history entry, verified
by the same Phase 4 test suite (unchanged, still passing) plus this phase's live
read-only confirmation.

```
Backend  npm test                 → 139 passed, 0 failed
Backend  npm run test:integration → 176 passed, 0 failed (unchanged by Phase 5 - no new
                                     mocked scenarios were needed; the live call used the
                                     exact same registerShipment code path already tested)
Frontend npm run build (tsc -b + vite) → succeeded, no type errors
Frontend npm test (vitest)        → 51 passed, 0 failed
```

### Summary: what Phase 5 actually proved live vs. what remains unverified

| Capability | Live-verified | Notes |
|---|---|---|
| Config loads, `ALWASEET_ENABLED` hard gate | ✅ | Confirmed via the order's own history (pre-enable attempts correctly blocked) |
| Merchant login | ✅ | Unchanged since Phase 2 |
| `/citys`, `/regions`, `/package-sizes` | ✅ | Unchanged since Phase 2 |
| `create-order` | ❌ **Refused by Al-Waseet** | `"ليس لديك صلاحية الوصول"` — account-level permission gap |
| Receipt PDF / barcode | ❌ Unverifiable | No successful registration to produce one |
| `/statuses`, `/merchant-orders`, bulk retrieval | ❌ **Still permission-denied** | Identical to Phase 2 |
| Atomic duplicate-prevention guard | ✅ (via mocks, Phase 4) | Could not be live-tested against a *successful* registration, since none occurred |
| Receipt proxy security (host allowlist, no token exposure) | ✅ (via mocks, Phase 4) | Logic unchanged; no real receipt existed to re-verify live |

**Bottom line**: every piece of Sinuora-side code is built, tested, and ready. The entire
remaining blocker is external — this Al-Waseet merchant account does not currently have
permission to create shipments, check statuses, or list orders. Nothing further can be
implemented on this side until that's resolved with Al-Waseet.

---

## Phase 6 — Shipping Fields Moved into the Create/Edit Order Form

**Status:** Implemented and tested with mocked Al-Waseet responses. No real shipment
created. `ALWASEET_ENABLED` unchanged. No production data migration needed or performed -
every change is additive/backward-compatible with existing orders.

### What changed

Shipping (city/region/package size) is now resolved **at order creation/edit time**,
not only afterward via the Shipping Panel. A single shared resolver,
`orderHelper.resolveShippingSelection({governorate, regionId, packageSizeId})`, is now
used by `createOrder`, `updateOrder`, and the legacy `setShippingLocation` fallback -
never duplicated three times. Exactly as in Phase 4/5, it always runs **outside** any
MongoDB transaction (an external HTTP round trip must never hold a DB session open).

- **Create**: for an Al-Waseet-supported governorate, a `regionId` is now required in the
  same request - rejected with a clear Arabic 422 otherwise. For an unsupported one
  (حلبجة), `order.shipping` is left entirely `undefined` - never an invented mapping.
- **Edit**: re-resolves automatically whenever the request touches `customer`, `regionId`,
  or `packageSizeId`. A real governorate/city change invalidates the previously saved
  region - it is never silently carried over; a fresh one is required in the same request.
  Moving a supported→unsupported governorate clears `order.shipping` entirely.
- **Once registered, edits are blocked more broadly than before**: any field that
  actually feeds `buildAlwaseetOrderPayload` - customer, items, notes, deliveryFee,
  discount, region, or package size - is rejected with 409 once
  `shipping.integrationStatus === "registered"`, re-checked both before and inside the
  transaction (race-safe). The one field that never reaches Al-Waseet at all,
  `preferredDeliveryTime`, stays editable regardless.
- New `GET /alwaseet/shipping-mapping?governorate=` lets the Create/Edit form know,
  before any order exists, whether a governorate is supported and which city it maps to -
  reusing `alwaseetMapping.buildShippingMapping` rather than duplicating the table
  client-side.

### Dashboard

`OrderForm.tsx`: the free-text city field is replaced by a searchable region `<select>`
(populated from `/alwaseet/regions`, dependent on the selected governorate) whenever that
governorate is Al-Waseet-supported; it resets automatically on every governorate change
and auto-fills the underlying `customer.city` with the chosen region's display name (no
duplicate typing, and every existing display/filter that reads `customer.city` keeps
working unchanged). For an unsupported governorate (حلبجة), the original free-text input
is shown instead, with an explicit "not supported" hint - never a guessed region. A
package-size `<select>` (`حجم الطرد`, default عادي) was added to both forms. On edit,
existing `shipping.regionId`/`packageSizeId` populate these controls automatically.

`ShippingPanel` is simplified per spec: it no longer offers to set/edit the region as a
routine action (that now happens on the order form itself) - the "تحديد المنطقة" button
only appears as a fallback for a legacy order that predates this feature and has no
region at all, and disappears once registered. Everything else (status, city/region/
package size, register button, shipment number, registration date, print/download
receipt, external status) is unchanged from Phase 4/5.

### Backward compatibility

No schema change. Historical orders without a `shipping` subdocument continue to load,
display, and progress through their lifecycle exactly as before; the legacy
`PATCH /orders/:id/shipping/location` endpoint still exists for them.

### Test results

```
Backend  npm test                 → 139 passed, 0 failed
Backend  npm run test:integration → 181 passed, 0 failed (5 new: unsupported-governorate
                                     create, missing-region-at-create rejection, invalid-
                                     region rejection, governorate-change revalidation,
                                     and the broadened post-registration edit block).
                                     Required updating the shared test fixtures
                                     (`body()`/`makeBody()`/`pricedBody()`) to include a
                                     regionId and a new file-wide mocked
                                     getRegions/getPackageSizes, since every existing
                                     order-creation test uses a real (supported)
                                     governorate and now must resolve a region - no
                                     existing test's actual assertions changed.
Frontend npm run build (tsc -b + vite) → succeeded, no type errors
Frontend npm test (vitest)        → 51 passed, 0 failed
```

### Modified files

`src/helpers/orderInput.helper.js` (regionId/packageSizeId shape validation),
`src/helpers/order.helper.js` (`resolveShippingSelection`, `applyResolvedShipping`,
`createOrder`/`updateOrder`/`setShippingLocation` rewired), `src/controllers/
alwaseet.controller.js` + `src/routers/alwaseet.routes.js` (`/shipping-mapping`),
`tests/orders.integration.test.js` (fixtures + 5 new tests), `Frontend/src/pages/
OrderForm.tsx` (region/package-size fields), `Frontend/src/pages/Orders.tsx`
(`ShippingPanel` simplified).

---

## Phase 7 — Official Order-Creation Documentation Update (COD, Request Format, Response Handling, Receipts)

**Status:** Implemented and tested with mocked Al-Waseet responses only. No real
`create-order` call was made. `ALWASEET_ENABLED` stays `false` in `Backend/.env`
(unchanged). No MongoDB production data touched beyond the additive schema fields
described below (`undefined`/`null` on every existing order until a shipment is
actually registered again).

### 1. COD calculation — confirmed, no behavior change

The official order-creation documentation defines `price` as "the total price of
the order, including delivery." That is exactly `order.totalAmount`'s existing
definition (`subtotal + deliveryFee - discount`, enforced by `order.model.js`'s
own validation) - `alwaseetMapping.helper.js`'s `computeCodAmount` already returned
`order.totalAmount` unchanged since Phase 4. The only change is removing the
"UNVERIFIED FINANCIAL MAPPING" warning comment and replacing it with the confirmed
rationale: the delivery fee must stay included exactly once (never deducted before
submitting, never added a second time on top of `totalAmount`) - Al-Waseet's own
`company_price`/`delivery_price` is its own separate carrier-side accounting, not
something Sinuora subtracts from what it sends.

### 2. Request format — byte-verified against the real collection, one real gap found

Re-verified byte-for-byte against the official Postman collection export
(`https://documenter.gw.postman.com/api/collections/5889333/2sA3QpCtuw`):
`/login`, `/create-order`, `/edit-order`, and `/get-orders-by-ids-bulk` all use
Postman's `formdata` body mode - **real `multipart/form-data`, not
`application/x-www-form-urlencoded`**. The existing service built these bodies with
`URLSearchParams` (urlencoded) since Phase 2. This never broke login (Al-Waseet's
PHP backend accepts both encodings for authentication) and was not the cause of the
`/statuses`/`/merchant-orders` permission error (independently confirmed before this
phase, see the diagnostic report), but it was a real deviation from the documented
spec. `services/alwaseet.service.js`'s `request()` now builds every form body with
the native `FormData`, letting `fetch` generate the multipart boundary itself -
no `Content-Type` is ever set by hand, matching the collection exactly. `create-order`'s
required/optional field list (`client_name`, `client_mobile`, `city_id`, `region_id`,
`location`, `type_name`, `items_number`, `price`, `package_size`, `replacement`
required; `client_mobile2`, `merchant_notes` optional) already matched
`buildAlwaseetOrderPayload` exactly - no field changes were needed.

### 3. Response handling — tolerant of both documented shapes

The byte-verified collection's own `create-order` example returns `data` as a
single order object; the official order-creation docs describe it as an array. Both
are now accepted: `alwaseetService.createOrder` extracts `data[0]` when `data` is an
array, uses `data` directly otherwise, and fails explicitly with
`ALWASEET_BAD_RESPONSE` if neither shape yields a record with a `qr_id` - it never
returns `undefined` or fabricates a record. A new `shipping.providerFinancials`
subdocument (`order.model.js`) stores Al-Waseet's financial breakdown from a
successful registration - `price`, `companyPrice` (`company_price`),
`merchantPrice` (`merchant_price`), `cashFee` (`cash_fee`), `cityFees` (`city_fees`),
`pickupId` (`pickup_id`), `merchantCreatedAt` (`merchant_created_at`) - verbatim, for
reconciliation display only. It is never fed back into `order.totalAmount`/
`subtotal`/`deliveryFee`, and `merchant_price` is never treated as a confirmed final
settlement on its own. Numeric fields accept Al-Waseet's mix of numbers and numeric
strings (Mongoose `Number` casts either); `pickupId`/`merchantCreatedAt` are kept as
plain strings since neither format is documented. Visibility in `serialize()`
follows the same `canViewFinancials` rule as other revenue-shaped fields - a
follow-up-role response never includes `shipping.providerFinancials`.

### 4. Official and custom receipts

Confirmed: the official docs explicitly allow a merchant to design their own
receipt using the generated `qr_id`. The Dashboard's Shipping panel now offers two
print actions, both gated to `integrationStatus === "registered"` with a real
`externalOrderId` present (`canPrintSinuoraReceipt` - never a placeholder id):

- **طباعة وصل الوسيط** (renamed from "طباعة وصل التوصيل") - unchanged official PDF,
  still streamed through the existing Backend receipt-proxy route so the
  token-bearing `qr_link` is never exposed to the Dashboard.
- **طباعة وصل سينيورا** (new) - a self-contained, Frontend-only thermal (80mm)
  receipt built entirely from data already on the order: Sinuora logo, internal
  order number, the real Al-Waseet `qr_id`, a scannable QR code encoding that exact
  `qr_id` (generated client-side with the `qrcode` package, no network call, no
  third-party image service), the plain-text `qr_id` below it, customer info,
  delivery info (city/region/nearest landmark), total item quantity, the COD amount,
  and merchant notes. Implemented in `Frontend/src/lib/sinuoraReceipt.ts`, built with
  DOM methods (`createElement`/`textContent`), not `document.write`/interpolated
  `innerHTML`, so customer-entered text can never be interpreted as markup; the only
  injected markup is the QR library's own SVG output, parsed via `DOMParser` rather
  than assigned through `innerHTML`.

### 5. Replacement orders — confirmed, no behavior change

`replacement` stays fixed at `"0"`. Sinuora has no replacement-order workflow (an
ordinary return is modeled entirely by `OrderReturn`, a separate concept that never
reaches Al-Waseet) - there is currently nothing to "explicitly identify" as a
replacement, so `"1"` is never sent. This is documented in code as a deliberate,
confirmed default, not an oversight.

### 6. Authentication — multipart alignment, no auth mechanism change

`/login` now sends real `multipart/form-data` (see §2). The query-parameter `token`
authentication on every protected GET/POST is unchanged - no `Authorization`
header, no Bearer token, and no undocumented header was introduced anywhere.

### 7. Existing permission error — unchanged, re-verified live (read-only)

`GET /statuses` and `GET /merchant-orders` still return
`errNum:21 / "ليس لديك صلاحية الوصول"` for this merchant account, re-confirmed live
via `npm run alwaseet:verify` after switching login to multipart - identical result
to every prior phase. This is an account-side permission restriction, not a request-
format issue (independently confirmed via a standalone diagnostic script using
byte-exact multipart encoding before this phase). Nothing in this phase bypasses,
retries, or alters that error handling.

### Modified / added files (Phase 7 delta only)

| File | Change |
|---|---|
| `src/services/alwaseet.service.js` | `request()` builds form bodies with `FormData` (multipart) instead of `URLSearchParams`; `createOrder` normalizes an array-or-object `data` response and fails explicitly on neither shape |
| `src/helpers/alwaseetMapping.helper.js` | `computeCodAmount`/`replacement` comments updated to confirmed rationale; no logic change |
| `src/models/order.model.js` | `shipping.providerFinancials` subdocument (additive, default `null`) |
| `src/helpers/order.helper.js` | `registerShipment` stores `providerFinancials`; `serialize()` strips it for non-financial-viewing roles |
| `Frontend/src/lib/sinuoraReceipt.ts` | New - builds and prints the custom Sinuora receipt |
| `Frontend/src/lib/types.ts` | `OrderShipping.providerFinancials` |
| `Frontend/src/pages/Orders.tsx` | `ShippingPanel`: official receipt button relabeled, new Sinuora receipt button |
| `Frontend/package.json` | Added `qrcode` (+ `@types/qrcode`) for client-side QR generation |
| `tests/alwaseetService.unit.test.js` | Updated login test to assert real `FormData`; 3 new `createOrder` tests (multipart body, array-shaped `data`, neither-shape rejection) |
| `tests/orders.integration.test.js` | 1 new test: `providerFinancials` storage + financial-role visibility |

### Test results

```
Backend  npm test                 → 142 passed, 0 failed
Backend  npm run test:integration → 182 passed, 0 failed
Frontend npx tsc -b                → succeeded, no type errors
Frontend npm run build (tsc -b + vite) → succeeded
Frontend npm test (vitest)        → 51 passed, 0 failed
```

### Still true, unchanged by this phase

`/statuses`, `/merchant-orders`, and `create-order` itself remain permission-denied
for account `099@sinuora` (Phase 2/5 findings). Contacting Al-Waseet (or whoever
provisioned this account) to confirm full merchant-API scope is still the only
remaining blocker before this integration can go live - no further Sinuora-side
request-format work can change that outcome.

---

## Phase 8 — Automatic Al-Waseet Delivery Issue Synchronization

**Status:** Implemented and tested with mocked `getOrdersByIdsBulk` responses only.
No real shipment was created/edited/cancelled. `ALWASEET_ENABLED` unchanged. No
internal order status, inventory, `OrderReturn`, or financial field is ever touched
by this feature - verified by test, not just asserted.

### Critical honesty finding: two of the three requested status triggers have no
### verified mapping and were deliberately left empty

Re-checked the byte-verified `/statuses` sample (§1) and the al-waseet.com docs
page: **only one of the 9 real status ids is unambiguous from its own label** -
`16` = `"قيد الارجاع الى التاجر (في عهدة المندوب)"` ("being returned to the
merchant, in the courier's custody"), used as the verified `RETURN` trigger. No
status anywhere in the verified data literally means "delivery failed" or
"customer refused" - ids `27` (`"مغلق"`/closed) and `29` (`"مؤجل"`/postponed) are
genuinely ambiguous and are **not** mapped to either category
(`config/alwaseetStatuses.js`'s `DELIVERY_FAILURE_STATUS_IDS`/
`CUSTOMER_REFUSAL_STATUS_IDS` stay empty arrays, with that reasoning in a comment).
Per the explicit "do not invent status IDs or assume undocumented mappings"
instruction, this was not guessed. In practice, the dominant real-world trigger -
a meaningful `issue_notes` value from the driver - works regardless of status id,
so detection isn't actually blind; only the two specific status-only triggers are
currently dormant, ready to activate the moment Al-Waseet confirms real ids for
them (or `/statuses` access is restored and real observed data clarifies it).

### What was built

**Backend**

| File | Purpose |
|---|---|
| `src/config/alwaseetStatuses.js` | The verified 9-status table, the three trigger id sets (see finding above), and `isMeaningfulIssueNote` (filters placeholder notes like `"لا يوجد"`) |
| `src/models/orderIssue.model.js` | `source` (`internal`/`alwaseet`), `sourceType` (`manual`/`automatic`), `externalShipmentId`/`externalStatus`/`externalStatusId`/`providerUpdatedAt`/`syncedAt`; `createdBy`/`performedBy` are required only for non-provider actions - an automatic issue/event is never attributed to a fictional employee; 5 new `ISSUE_EVENT_ACTIONS` (`alwaseet_detected`/`_notes_updated`/`_delivery_failed`/`_customer_refused`/`_return_status`) |
| `src/models/alwaseetSyncEvent.model.js` | New - one row per applied provider-event signature, the actual duplicate-prevention/concurrency guard (see below) |
| `src/helpers/orderIssue.helper.js` | `classifyProviderEvent`, `buildProviderSignature`, `buildIssueDescription`, `applyProviderRecord`, `syncOrderFromAlwaseet` (manual single-order), `bulkSyncActiveShipments` (chunked, rate-limit-respecting sweep); `notifyAlwaseetEvent`; `listIssues` gained a `source` filter; the Issues-tab aggregation gained `hasAlwaseetSource` for the table badge |
| `src/services/alwaseetSync.service.js` | New - background interval (`ALWASEET_SYNC_INTERVAL_MS`, default 10 min), mirrors `maintenance.service.js`'s setInterval+unref+overlap-guard shape; wired into `app.js` start/stop |
| `src/config/alwaseet.js` | `SYNC_INTERVAL_MS`, `SYNC_BATCH_DELAY_MS` |
| `src/controllers/orderIssue.controller.js`, `src/routers/order.routes.js` | `POST /orders/:id/issues/sync-alwaseet` (manual, `isFollowUp`-gated) |
| `src/controllers/alwaseet.controller.js`, `src/routers/alwaseet.routes.js` | `POST /alwaseet/sync-issues` (manual bulk trigger, admin-only) |

**Duplicate prevention (section 3) - the real design, including one false start:**
a per-array-element unique index on `events.providerSignature` was tried first and
rejected after empirical testing against the real MongoDB cluster: an empty (or
entirely field-absent) array still indexes as a single `undefined` key, so every
issue that never recorded a signature collided with every other one. The actual
mechanism is `AlwaseetSyncEvent`, a new flat collection with a single unique
`signature` field - no array involved, no false-collision mode. A sync event is
claimed there *before* any `OrderIssue` is touched; a repeated or concurrent sync
hits a Mongo duplicate-key error and is treated as a safe no-op.

**Frontend**

| File | Change |
|---|---|
| `src/lib/types.ts` | `issueSources`/`IssueSource`, `OrderIssue.source`/`sourceType`/`externalShipmentId`/`externalStatus`/`externalStatusId`/`providerUpdatedAt`/`syncedAt`, 5 new `IssueEvent.action` values, `createdBy`/`performedBy`/`changedBy` widened to allow `null`, `IssueOrderRow.hasAlwaseetSource` |
| `src/pages/Orders.tsx` | New `issueSource` filter (`جميع الإشكالات`/`إشكالات الوسيط`/`الإشكالات الداخلية`); `SourceBadge` (`شركة الوسيط`/`تسجيل داخلي`) in the Issues-tab table and the Order Detail issue cards; `attributedTo()` helper so a provider-driven event/issue/activity-entry reads "واسعيت," never falls through to a "team member" placeholder; Order Detail issue cards show the Al-Waseet shipment status + last-synced time for imported issues; the old disabled "تحديث الحالة" placeholder button (which existed specifically because this feature wasn't built yet) is now a real "مزامنة الإشكالات" button calling the new manual sync route |

### Safety (section 8) - verified by test, not just asserted

`applyProviderRecord`'s only effect on `Order` is three fields
(`shipping.externalStatus`/`externalStatusId`/`lastSyncedAt`); `order.status`,
inventory, `OrderReturn`, and every financial field are untouched in every test
below, including the ones that trigger a return-status detection. Resolving an
imported issue internally never changes `shipping.externalStatus` or
`integrationStatus` - the two lifecycles stay independent, exactly as the existing
Al-Waseet shipping integration already guarantees elsewhere.

### Permission errors (section 9)

`syncOrderFromAlwaseet`/`bulkSyncActiveShipments` use `getOrdersByIdsBulk`, which
requires the same token-authenticated scope already confirmed permission-denied
for this account (`errNum:21`) since Phase 2. A failed sync call never creates an
issue or fabricates a status - it records the error on `shipping.lastError` and
either propagates it (manual single-order sync) or tallies it as `failed` and
moves on to the next chunk (bulk sweep). The background interval itself is cheap
and safe to leave running even in this state: `bulkSyncActiveShipments` only ever
queries orders with `shipping.integrationStatus === "registered"`, and since
`ALWASEET_ENABLED` has always been `false` in the real `.env`, there are currently
zero such orders - every tick is a no-op until that changes.

### Notifications (section 6) - scope decision

The Backend emits the required Socket.IO events (`order-issue:alwaseet-detected`/
`-updated`/`-delivery-failed`/`-customer-refused`/`-return-status`) to
`superadmin`/`manager`/`follow-up`, reusing the exact existing `emitToRoles`
mechanism and recipient set as the pre-existing `order-issue:created`/`resolved`/
`reopened` events. No Frontend toast/notification UI was added for them: the
Dashboard currently has **no** Frontend listener for any `order-issue:*` event,
including the long-existing internal ones - building a new notification-consumer
pattern for only the Al-Waseet events while internal issues still have none would
be inventing new, inconsistent UI rather than reusing something that exists.
Duplicate-notification prevention falls out of the duplicate-issue prevention
above for free: `notifyAlwaseetEvent` is only ever reached on a successfully
newly-applied signature.

### Test results

```
Backend  npm test                 → 149 passed, 0 failed (7 new: classifyProviderEvent,
                                     buildProviderSignature, buildIssueDescription,
                                     mergeActivity source propagation)
Backend  npm run test:integration → 194 passed, 0 failed (12 new: notes-triggered
                                     creation, verified-return-status creation,
                                     placeholder-notes/non-triggering-status no-op,
                                     repeated-sync dedup, notes-update follow-up,
                                     new-issue-after-resolution, concurrent-sync
                                     dedup, permission-error handling, bulk sync
                                     scoping/tallying, manual HTTP route + resolve
                                     independence, source filter, manual-issue
                                     regression)
Frontend npx tsc -b                → succeeded, no type errors
Frontend npm run build (tsc -b + vite) → succeeded
Frontend npm test (vitest)        → 51 passed, 0 failed
```

### Still blocked

Exactly as every prior phase: `/statuses`, `/merchant-orders`, and now
`get-orders-by-ids-bulk` for sync purposes remain permission-denied for account
`099@sinuora`. The entire sync feature is built, tested, and ready - it will start
producing real imported issues the moment that permission is resolved, with
nothing further to build on Sinuora's side.

---

## Phase 9 — Final UX Improvements (Notifications, Sync Status, Independent Issue Classification)

**Status:** Implemented and tested with mocked `getOrdersByIdsBulk` responses only.
No real shipment created/edited/cancelled. No internal order status, inventory,
`OrderReturn`, or financial field touched. Live-verified against the real running
dev stack (real Atlas DB, real authenticated session) via direct HTTP/Socket.IO
calls - interactive browser verification was attempted but the Chrome automation
extension was unreachable in this environment after several retries, so the UI
itself was reviewed by code and confirmed end-to-end at the API/socket level
instead, not clicked through visually.

### 1. Real-time Dashboard notifications

New `Frontend/src/lib/socket.ts` (a `socket.io-client` singleton, same-origin,
`withCredentials: true` - the Backend's existing cookie-based socket auth
(`config/socket.js`) needs nothing else, since the Frontend never holds the
JWT in readable JS) and `Frontend/src/components/NotificationCenter.tsx`, mounted
once inside `Layout` (which only renders while authenticated). Subscribes to both
internal (`order-issue:created/resolved/reopened`) and Al-Waseet
(`order-issue:alwaseet-detected/-updated/-delivery-failed/-customer-refused/
-return-status`) events the Backend already emits - `order-issue:urgent` is
deliberately *not* subscribed to separately, since it fires for the exact same
issue as `created` with `priority` already in that payload; subscribing to both
would show the same new issue as two toasts. Clicking a toast navigates to
`/orders/:orderId`; every event invalidates the `issues`/`orders`/`order` query
prefixes so counts and detail views refresh without a manual reload. Role-based
permission needs no new Frontend check: the Backend only emits into the
`role:<role>` Socket.IO rooms it already uses for every other real-time feature,
so a socket for an unauthorized role simply never receives these events.
Live-verified: a cookie-authenticated Engine.IO polling handshake against
`/socket.io/` on the real running server succeeded.

### 2. Synchronization status (Issues tab)

New `AlwaseetSyncStatus` model (`src/models/alwaseetSyncStatus.model.js`) - a
single persisted document (not in-memory) so the panel survives a restart/
redeploy instead of reading "never synced" after every deploy. `
bulkSyncActiveShipments` now writes it at the end of every run (manual or
background): `lastSyncOk` is `false` whenever that run's own `failed` tally is
greater than zero, which is exactly what makes "never report success on a
permission error" true regardless of how many other shipments checked out fine
in the same run. New `orderIssueHelper.getSyncStatus()` derives a
`connectionStatus` (`not_configured`/`never_run`/`ok`/`permission_denied`/
`error`) by combining that persisted result with the live `config.isConfigured()`/
`ENABLED` state, plus a computed `nextSyncAt` (`lastSyncAt + SYNC_INTERVAL_MS`).
Exposed read-only at `GET /alwaseet/sync-status` (open to any authenticated role
that can see the Issues tab); `POST /alwaseet/sync-issues` (admin-only, from
Phase 8) is the "Sync Now" action. `Orders.tsx` gained `SyncStatusPanel`: last
sync, next scheduled sync, a connection-status chip, synced-shipment count,
newly-detected-issue count, and the sync error message when present, with the
"مزامنة الآن" button shown only to `admin()` roles. Live-verified against the
real server: `GET /alwaseet/sync-status` returned `connectionStatus: "ok"` with
real `lastSyncAt`/`nextSyncAt` values (zero shipments checked, since
`ALWASEET_ENABLED` has always been `false` so nothing is ever "registered" to
sync - a true, non-fabricated "ok," not a false positive), and `POST
/alwaseet/sync-issues` returned a real summary.

### 3. Issue classification - independent issues for distinct provider events

Re-examined the duplicate-prevention design from Phase 8: it previously folded
*every* new provider event for an open shipment into whichever single automatic
issue happened to already be open, even when the new event was a reliably
different kind of problem. New `OrderIssue.triggerCategory` (set once, at
creation, to the `classifyProviderEvent()` result) is now the actual "is this the
same problem" key: a follow-up only lands on an existing issue whose
`triggerCategory` matches the newly-classified one; a different category (e.g. a
verified return-status event while a notes-only issue is still open) creates its
own independent issue instead. Within a matching category, a follow-up is
labeled with the category action again only when that category is status-driven
*and* the status id actually changed since last recorded - otherwise (including
always, for the pure-notes category) it's `alwaseet_notes_updated`. Nothing about
the actual provider-event identity is invented: `triggerCategory` is always one
of the four values `classifyProviderEvent` already derives from real
`status_id`/`issue_notes`, never a guess. Atomicity is unaffected - the
`AlwaseetSyncEvent` signature claim still happens before any `OrderIssue` read or
write, regardless of which issue (or whether a new one) the event ends up
attached to.

### Modified / added files (Phase 9 delta only)

| File | Change |
|---|---|
| `src/models/alwaseetSyncStatus.model.js` | New - persisted singleton sync-status document |
| `src/models/orderIssue.model.js` | `triggerCategory` field |
| `src/helpers/orderIssue.helper.js` | `applyProviderRecord`'s existing-issue lookup now matches on `triggerCategory`; `bulkSyncActiveShipments` persists `AlwaseetSyncStatus`; new `getSyncStatus()` |
| `src/controllers/alwaseet.controller.js`, `src/routers/alwaseet.routes.js` | `GET /alwaseet/sync-status` |
| `Frontend/src/lib/socket.ts` | New - shared `socket.io-client` singleton |
| `Frontend/src/components/NotificationCenter.tsx` | New - real-time toast stack wired to all `order-issue:*` events |
| `Frontend/src/components/Layout.tsx` | Mounts `NotificationCenter` (outside preview mode) |
| `Frontend/src/lib/types.ts` | `AlwaseetSyncStatus`/`AlwaseetConnectionStatus` |
| `Frontend/src/pages/Orders.tsx` | `SyncStatusPanel` in the Issues tab |
| `Frontend/vite.config.ts` | Dev proxy for `/socket.io` (with `ws: true`), alongside the existing `/api` proxy |
| `Frontend/package.json` | Added `socket.io-client` |
| `tests/orders.integration.test.js` | 3 new tests: independent-categories classification, sync-status persistence + permission-error-never-reported-as-success |

### Test results

```
Backend  npm test                 → 149 passed, 0 failed
Backend  npm run test:integration → 196 passed, 0 failed
Frontend npx tsc -b                → succeeded, no type errors
Frontend npm run build (tsc -b + vite) → succeeded
Frontend npm test (vitest)        → 51 passed, 0 failed
```
Plus live verification against the real running dev stack (authenticated HTTP
session + Socket.IO handshake), since interactive browser click-through wasn't
available this session.

### Still blocked

Unchanged: this merchant account still has no permission for
`get-orders-by-ids-bulk`/`/statuses`/`/merchant-orders`/`create-order`. Every
piece built in Phases 8-9 is ready and will start reflecting real data the moment
that's resolved.

---

## Phase 10 — Full Documentation Re-Verification (al-waseet.com/apis-main/index)

**Status:** Read-only review. No code change was required - every area checked
against the official docs page matched the existing implementation exactly. No
real shipment was created or edited; `create-order` was not re-exercised live
(already confirmed rejected once in Phase 5 - re-testing it would be a second
real attempt for no new information).

### What was checked against the live docs page, point by point

| Area | Docs says | Implementation | Result |
|---|---|---|---|
| `/login` | No token, `multipart/form-data` | Matches (Phase 7) | ✅ |
| `/citys`, `/regions`, `/package-sizes` | No token in the example requests (a separate auto-generated summary table had claimed "token required" - the actual request examples on the page contradict that table, and this was independently re-confirmed by the live diagnostic script: both endpoints return real data with zero token) | No token sent | ✅ |
| Rate limit | "30 requests per 30 seconds for each user... enforced across all endpoints" | Lookups cached 24h; sync chunks 25 ids with a configurable delay between chunks | ✅ (best-effort, no hard global limiter - unchanged scope) |
| `/create-order` fields | `client_name`, `client_mobile` (+964 + 10 digits), `client_mobile2?`, `city_id`, `region_id`, `location`, `type_name`, `items_number`, `price` ("total price... including delivery"), `package_size`, `merchant_notes?`, `replacement` (0/1) - `multipart/form-data` | `buildAlwaseetOrderPayload` matches field-for-field; `computeCodAmount` already returns the full total including delivery | ✅ |
| `/create-order` response shape | "a single order object within an array" (docs' own example) | `createOrder` already accepts array-or-object (Phase 7) | ✅ (now independently confirmed from the primary doc itself, not just inferred) |
| `/edit-order` | Same fields + `qr_id` first | Not implemented - never called, nothing to fix | N/A (out of scope, not a discrepancy) |
| Mobile format | `07XXXXXXXXX` (11 digits) → `+964` + 10 digits | `normalizeMobileForAlwaseet` produces exactly that | ✅ |
| `/merchant-orders`, `/get-orders-by-ids-bulk` fields | `issue_notes`, `status_id`, `status`, `updated_at`, `has_merchant_fin_record`, `deliver_confirmed_fin`, `merchant_invoice_id` (`-1` = not invoiced) | Sync (Phase 8) reads exactly `id`/`status_id`/`status`/`issue_notes`/`updated_at`; the financial fields are documented but never consumed (no invoice feature built - out of scope) | ✅ |
| `/statuses` | `[{id, status}]`, no full table published on the docs page itself (defers to the live endpoint) | Verified status table (`config/alwaseetStatuses.js`) came from the Postman collection's captured live example, not the docs page - still the best available source; unchanged | ✅ |
| Receipts/QR | `qr_link` = official PDF; `qr_id` = for a merchant-designed receipt | Matches exactly (Phase 7: proxy + custom Sinuora receipt) | ✅ |
| Error handling | Only `S000` (success) and a generic `999` documented; no error-code table exists | `status` boolean already treated as the sole reliable signal, never `errNum` | ✅ |
| Cancellation, webhooks, IP whitelisting, extra API keys | Not mentioned anywhere on the page | Not implemented/assumed | ✅ (correctly never invented) |

### errNum:21 re-investigated against the primary documentation

The docs page's only documented permission distinction is: *"To use the Invoice
APIs, only the Merchant token is accepted... If a Merchant user token is used
instead, an authentication error will be returned."* That rule is scoped
explicitly to the three Invoice/Finance endpoints - **not** `/statuses`,
`/merchant-orders`, `/get-orders-by-ids-bulk`, or `create-order`. A full-page
search found zero mention of error code `21`, "صلاحية" (permission), account
activation/approval, or any precondition beyond a valid login.

Live re-test just now (read-only, no shipment created):
```
POST /login                    → OK, token received
GET  /statuses?token=          → errNum:21 "ليس لديك صلاحية الوصول"
GET  /merchant-orders?token=   → errNum:21 "ليس لديك صلاحية الوصول"
POST /get-orders-by-ids-bulk   → errNum:21 "ليس لديك صلاحية الوصول"  (newly re-checked this phase)
GET  /citys, /regions, /package-sizes (no token) → all OK
```
Four separate token-authenticated endpoints fail identically; the three
no-token endpoints all succeed. Combined with Phase 5's one real `create-order`
attempt (also rejected with the same error) and the fact that the request
format is now byte-verified against two independent official sources (the
Postman collection and this docs page) plus a from-scratch diagnostic script -
**this is conclusively an account-side permission/provisioning gap, not a
request-format or code defect.** Since the documentation itself never defines
error 21 or any activation step, no further code-side investigation is
possible; this has to be resolved directly with Al-Waseet (confirm whether
account `099@sinuora` has full merchant-API scope beyond the three public
lookups).

### Test results

```
Backend  npm test                 → 149 passed, 0 failed (unchanged)
Backend  npm run test:integration → 196 passed, 0 failed (unchanged)
Frontend npx tsc -b / build        → unchanged, clean
Frontend npm test                  → 51 passed, 0 failed (unchanged)
```
No new tests were needed since no code changed.
