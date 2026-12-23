// ==================== Al-Waseet API Verification Script ====================
// Phase 2 tool. Calls ONLY read-only Al-Waseet endpoints (login + lookups)
// against the real merchant account configured in .env, to verify the real
// API contract before any integration code is written against it.
//
// Safety: this script never calls create-order / edit-order / any mutating
// endpoint. It is safe to run repeatedly against production credentials.
//
// Usage: npm run alwaseet:verify

require("dotenv").config();

const config = require("../src/config/alwaseet");
const alwaseet = require("../src/services/alwaseet.service");
const { IRAQI_GOVERNORATES } = require("../src/config/governorates");

const results = [];

const step = async (label, fn) => {
  process.stdout.write(`\n— ${label} ... `);
  try {
    const value = await fn();
    console.log("OK");
    results.push({ label, ok: true });
    return value;
  } catch (error) {
    console.log(`FAILED (${error.code || error.name}): ${error.message}`);
    results.push({ label, ok: false, error: error.message, code: error.code });
    return null;
  }
};

const main = async () => {
  console.log("==================== Al-Waseet API Verification ====================");
  console.log(`Base URL: ${config.BASE_URL}`);
  console.log(`Timeout:  ${config.TIMEOUT_MS}ms`);
  console.log(`Enabled:  ${config.ENABLED} (verification runs regardless - this flag only gates future order registration)`);

  if (!config.isConfigured()) {
    console.log("\nALWASEET_USERNAME / ALWASEET_PASSWORD are not set in .env. Add real credentials and re-run.");
    process.exitCode = 1;
    return;
  }

  await step("Login (merchant authentication)", async () => {
    const token = await alwaseet.login();
    console.log(`\n  token received, length=${token.length} (value not printed)`);
  });

  const cities = await step("GET /citys", async () => {
    const data = await alwaseet.getCities();
    console.log(`\n  ${data.length} cities returned`);
    console.log("  " + data.map((c) => `${c.id}=${c.city_name}`).join(", "));
    return data;
  });

  await step("GET /package-sizes", async () => {
    const data = await alwaseet.getPackageSizes();
    console.log(`\n  ${data.length} package sizes: ` + data.map((p) => `${p.id}=${p.size}`).join(", "));
  });

  await step("GET /statuses (requires token)", async () => {
    const data = await alwaseet.getStatuses();
    console.log(`\n  ${data.length} statuses: ` + data.map((s) => `${s.id}=${s.status}`).join(" | "));
  });

  if (cities?.length) {
    const sampleCityIds = cities.slice(0, 2).map((c) => c.id);
    for (const cityId of sampleCityIds) {
      await step(`GET /regions?city_id=${cityId}`, async () => {
        const data = await alwaseet.getRegions(cityId);
        console.log(`\n  ${data.length} regions for city_id=${cityId} (first 5: ${data.slice(0, 5).map((r) => `${r.id}=${r.region_name}`).join(", ")})`);
      });
    }
  }

  const merchantOrders = await step("GET /merchant-orders (requires token)", async () => {
    const data = await alwaseet.getMerchantOrders();
    console.log(`\n  ${data.length} orders on this merchant account (customer data redacted below)`);
    for (const order of data.slice(0, 3)) {
      console.log("  " + JSON.stringify(alwaseet.redactOrder(order)));
    }
    return data;
  });

  if (merchantOrders?.length) {
    const sampleIds = merchantOrders.slice(0, 2).map((o) => o.id);
    await step(`POST /get-orders-by-ids-bulk (ids=${sampleIds.join(",")})`, async () => {
      const data = await alwaseet.getOrdersByIdsBulk(sampleIds);
      console.log("\n  " + JSON.stringify(alwaseet.redactPayload(data)));
    });
  } else {
    console.log("\n— POST /get-orders-by-ids-bulk ... SKIPPED (no existing orders to sample ids from)");
  }

  // ==================== Governorate / City Cross-Check ====================
  // Best-effort only - flags gaps for a human to resolve, never auto-maps.

  if (cities?.length) {
    console.log("\n==================== Governorate -> Al-Waseet City Cross-Check ====================");
    const cityNames = cities.map((c) => c.city_name);

    for (const governorate of IRAQI_GOVERNORATES) {
      const match = cityNames.find((name) => name.includes(governorate) || governorate.includes(name));
      console.log(`  ${governorate.padEnd(14, " ")} -> ${match ? `MATCHED: "${match}"` : "NO MATCH FOUND (needs manual decision)"}`);
    }
  }

  console.log("\n==================== Summary ====================");
  for (const r of results) console.log(`  [${r.ok ? "OK" : "FAIL"}] ${r.label}`);

  process.exitCode = results.every((r) => r.ok) ? 0 : 1;
};

main().catch((error) => {
  console.error("\nUnexpected error:", error.message);
  process.exitCode = 1;
});
