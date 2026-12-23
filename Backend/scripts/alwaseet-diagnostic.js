// ==================== Al-Waseet Independent Auth Diagnostic ====================
// Standalone script - does NOT import src/services/alwaseet.service.js or
// src/config/alwaseet.js. Built from scratch against the exact official
// Postman collection (https://documenter.gw.postman.com/api/collections/5889333/2sA3QpCtuw)
// to check whether the "ليس لديك صلاحية الوصول" error seen on /statuses and
// /merchant-orders is caused by a request-format mismatch in the existing
// service, independent of it.
//
// Per the official collection export (verified byte-for-byte, see report):
//   - POST /login            body mode "formdata" (real multipart/form-data), no headers, no auth block
//   - GET  /statuses?token=  no body, no headers, no auth block
//   - GET  /merchant-orders?token=  no body, no headers, no auth block
// There is no collection-level or request-level Postman `auth` object anywhere
// in the export - the `token` query parameter is the ONLY auth mechanism.
//
// Safety: read-only. Never calls create-order/edit-order or any mutating
// endpoint. Never prints the token, password, or any customer data.
//
// Usage: node scripts/alwaseet-diagnostic.js

require("dotenv").config();

const BASE_URL = process.env.ALWASEET_API_BASE_URL || "https://api.alwaseet-iq.net/v1/merchant";
const USERNAME = process.env.ALWASEET_USERNAME || "";
const PASSWORD = process.env.ALWASEET_PASSWORD || "";

const line = () => console.log("-".repeat(70));

const summarize = async (label, response) => {
  const contentType = response.headers.get("content-type") || "(none)";
  let parsed = null;
  let parseError = null;
  const text = await response.text();
  try {
    parsed = JSON.parse(text);
  } catch (e) {
    parseError = e.message;
  }

  console.log(`\n[${label}]`);
  console.log(`  HTTP status:        ${response.status} ${response.statusText}`);
  console.log(`  Response URL:       ${response.url.replace(/token=[^&]+/, "token=«مخفي»")}`);
  console.log(`  Redirected:         ${response.redirected}`);
  console.log(`  Content-Type:       ${contentType}`);
  if (parsed) {
    console.log(`  API status:         ${parsed.status}`);
    console.log(`  errNum:             ${JSON.stringify(parsed.errNum)}`);
    console.log(`  msg:                ${parsed.msg}`);
  } else {
    console.log(`  JSON parse failed:  ${parseError}`);
    console.log(`  Raw body (first 200 chars): ${text.slice(0, 200)}`);
  }
  return parsed;
};

const main = async () => {
  console.log("==================== Al-Waseet Independent Diagnostic ====================");
  console.log(`Base URL: ${BASE_URL}`);
  console.log(`Username configured: ${Boolean(USERNAME)}`);
  console.log(`Password configured: ${Boolean(PASSWORD)}`);

  if (!USERNAME || !PASSWORD) {
    console.log("\nALWASEET_USERNAME / ALWASEET_PASSWORD not set in .env. Aborting.");
    process.exitCode = 1;
    return;
  }

  line();
  console.log("Step 1 - POST /login (real multipart/form-data, exactly as the official");
  console.log("collection's body mode \"formdata\" specifies - no headers set manually,");
  console.log("letting fetch generate the multipart boundary itself).");

  const loginForm = new FormData();
  loginForm.set("username", USERNAME);
  loginForm.set("password", PASSWORD);

  const loginResponse = await fetch(`${BASE_URL}/login`, {
    method: "POST",
    body: loginForm,
    redirect: "follow",
  });

  const loginBody = await summarize("POST /login", loginResponse);

  const token = loginBody?.data?.token;
  if (!token) {
    console.log("\nNo token received - cannot proceed to protected endpoints.");
    process.exitCode = 1;
    return;
  }

  console.log(`\n  Token received: yes (length=${token.length}, value not printed)`);

  line();
  console.log("Step 2 - GET /statuses?token=... (no body, no extra headers, exactly as");
  console.log("the official collection specifies: Header: [], Body: undefined).");

  const statusesUrl = new URL(`${BASE_URL}/statuses`);
  statusesUrl.searchParams.set("token", token);
  console.log(`  token query param present: ${statusesUrl.searchParams.has("token")}`);

  const statusesResponse = await fetch(statusesUrl, { method: "GET", redirect: "follow" });
  await summarize("GET /statuses", statusesResponse);

  line();
  console.log("Step 3 - GET /merchant-orders?token=... (same configuration as above).");

  const ordersUrl = new URL(`${BASE_URL}/merchant-orders`);
  ordersUrl.searchParams.set("token", token);
  console.log(`  token query param present: ${ordersUrl.searchParams.has("token")}`);

  const ordersResponse = await fetch(ordersUrl, { method: "GET", redirect: "follow" });
  await summarize("GET /merchant-orders", ordersResponse);

  line();
  console.log("Step 4 - Public endpoint comparison (no token at all): /citys, /regions,");
  console.log("/package-sizes. A successful response here does NOT prove authenticated");
  console.log("requests work - these never required a token in the first place.");

  const citysResponse = await fetch(`${BASE_URL}/citys`, { method: "GET", redirect: "follow" });
  await summarize("GET /citys (no token)", citysResponse);

  const packageSizesResponse = await fetch(`${BASE_URL}/package-sizes`, { method: "GET", redirect: "follow" });
  await summarize("GET /package-sizes (no token)", packageSizesResponse);

  const regionsResponse = await fetch(`${BASE_URL}/regions?city_id=1`, { method: "GET", redirect: "follow" });
  await summarize("GET /regions?city_id=1 (no token)", regionsResponse);

  line();
  console.log("Done. Compare this output against scripts/alwaseet-verify.js's results.");
};

main().catch((error) => {
  console.error("\nUnexpected error:", error.message);
  process.exitCode = 1;
});
