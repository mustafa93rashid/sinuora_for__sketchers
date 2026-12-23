const { test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");

process.env.ALWASEET_API_BASE_URL = "https://api.alwaseet-iq.net/v1/merchant";
process.env.ALWASEET_USERNAME = "test-user";
process.env.ALWASEET_PASSWORD = "test-pass";
process.env.ALWASEET_ENABLED = "true";

const alwaseet = require("../src/services/alwaseet.service");

const jsonResponse = (body, { ok = true, status = 200 } = {}) => ({
  ok,
  status,
  json: async () => body,
});

let originalFetch;
let calls;

beforeEach(() => {
  originalFetch = global.fetch;
  calls = [];
  alwaseet.clearLookupCache();
});

afterEach(() => {
  global.fetch = originalFetch;
});

// ==================== Login ====================

test("login posts real multipart/form-data credentials (matching the official collection's body mode) and returns the token", async () => {
  global.fetch = async (url, init) => {
    calls.push({ url: url.toString(), init });
    return jsonResponse({ status: true, errNum: "S000", msg: "ok", data: { token: "abc123" } });
  };

  const token = await alwaseet.login({ forceRefresh: true });

  assert.equal(token, "abc123");
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /\/login$/);
  assert.equal(calls[0].init.method, "POST");
  // Real multipart/form-data (FormData), not application/x-www-form-urlencoded
  // - fetch generates the Content-Type/boundary itself from this body type.
  assert.ok(calls[0].init.body instanceof FormData);
  assert.equal(calls[0].init.body.get("username"), "test-user");
  assert.equal(calls[0].init.body.get("password"), "test-pass");
});

test("login throws a structured error (never the raw credentials) on a failed login", async () => {
  global.fetch = async () =>
    jsonResponse({ status: false, errNum: 2, msg: "يرجى التاكد من اسم المستخدم و رمز الدخول جيدا" }, { ok: false, status: 400 });

  await assert.rejects(
    () => alwaseet.login({ forceRefresh: true }),
    (error) => {
      assert.equal(error.code, "ALWASEET_API_ERROR");
      assert.ok(!error.message.includes("test-pass"));
      return true;
    }
  );
});

// ==================== Lookup Caching ====================

test("getCities only hits the network once across repeated calls (cached)", async () => {
  global.fetch = async (url) => {
    calls.push(url.toString());
    return jsonResponse({
      status: true,
      errNum: "S000",
      msg: "تم",
      data: [{ id: "1", city_name: "بغداد" }],
    });
  };

  const first = await alwaseet.getCities();
  const second = await alwaseet.getCities();

  assert.equal(calls.length, 1);
  assert.deepEqual(first, second);
  assert.equal(first[0].city_name, "بغداد");
});

test("getRegions caches per city id independently", async () => {
  global.fetch = async (url) => {
    calls.push(url.toString());
    const cityId = new URL(url).searchParams.get("city_id");
    return jsonResponse({
      status: true,
      errNum: "S000",
      msg: "تم",
      data: [{ id: `${cityId}00`, region_name: `region-${cityId}` }],
    });
  };

  await alwaseet.getRegions("1");
  await alwaseet.getRegions("1");
  await alwaseet.getRegions("2");

  // Two distinct city ids -> two network calls; the repeated city_id=1 call
  // is served from cache, not a third request.
  assert.equal(calls.length, 2);
});

// ==================== Redaction ====================

test("redactOrder masks mobiles to their last 4 digits and strips name/location/notes", () => {
  const redacted = alwaseet.redactOrder({
    client_name: "مرتضى",
    client_mobile: "+9647704723599",
    location: "الكاظمية شارع 60",
    merchant_notes: "ملاحظات حساسة",
    status_id: "2",
    price: "20000",
  });

  assert.notEqual(redacted.client_name, "مرتضى");
  assert.notEqual(redacted.location, "الكاظمية شارع 60");
  assert.notEqual(redacted.merchant_notes, "ملاحظات حساسة");
  assert.equal(redacted.client_mobile, "***3599");
  assert.equal(redacted.status_id, "2");
  assert.equal(redacted.price, "20000");
});

// ==================== Create Order ====================

// Branches on path (not call order) so these tests are correct regardless
// of whether `login()` already has a cached token from an earlier test in
// this file.
const routedFetch = (createOrderBody) => async (url, init) => {
  calls.push({ url: url.toString(), init });
  const path = new URL(url).pathname;
  if (path.endsWith("/login")) {
    return jsonResponse({ status: true, errNum: "S000", msg: "ok", data: { token: "abc123" } });
  }
  return jsonResponse(createOrderBody);
};

test("createOrder posts multipart/form-data with the token as a query param, no auth header", async () => {
  global.fetch = routedFetch({
    status: true,
    errNum: "S000",
    msg: "تمت الاضافة بنجاح.",
    data: { qr_id: 38799216, qr_link: "https://alwaseet-iq.net/merchant/print-single-tcpdf?id=38799216&token=abc123" },
  });

  const record = await alwaseet.createOrder({ client_name: "test" });

  assert.equal(record.qr_id, 38799216);
  const createCall = calls.find((c) => c.url.includes("/create-order"));
  assert.match(createCall.url, /\/create-order\?token=[^&]+$/);
  assert.ok(createCall.init.body instanceof FormData);
  assert.equal(createCall.init.headers, undefined);
});

test("createOrder safely extracts data[0] when Al-Waseet returns data as an array instead of a single object", async () => {
  global.fetch = routedFetch({
    status: true,
    errNum: "S000",
    msg: "تمت الاضافة بنجاح.",
    data: [{ qr_id: 999, qr_link: "https://alwaseet-iq.net/merchant/print-single-tcpdf?id=999" }],
  });

  const record = await alwaseet.createOrder({ client_name: "test" });

  assert.equal(record.qr_id, 999);
});

test("createOrder rejects with a clear error instead of returning undefined when the response has neither shape", async () => {
  global.fetch = routedFetch({ status: true, errNum: "S000", msg: "ok", data: [] });

  await assert.rejects(
    () => alwaseet.createOrder({ client_name: "test" }),
    (error) => {
      assert.equal(error.code, "ALWASEET_BAD_RESPONSE");
      return true;
    }
  );
});

// ==================== Ambiguous Timeout ====================

test("an aborted/timed-out request surfaces as an ambiguous failure, not a generic one", async () => {
  global.fetch = async () => {
    const error = new Error("The operation was aborted");
    error.name = "AbortError";
    throw error;
  };

  await assert.rejects(
    () => alwaseet.getPackageSizes(),
    (error) => {
      assert.equal(error.code, "ALWASEET_TIMEOUT");
      assert.equal(error.ambiguous, true);
      return true;
    }
  );
});
