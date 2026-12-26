#!/usr/bin/env node
// ==================== Historical Customer Migration ====================
// Idempotent and safe to rerun. Defaults to --dry-run: scans and reports
// without writing anything. Pass --apply to perform real writes. Never
// deletes or modifies existing order/inventory/financial records - the
// only writes are: (1) populating a previously-null customerRef, (2)
// reformatting an existing customer/order's own stored phone VALUE to the
// canonical +9647XXXXXXXXX form (same real-world number, re-encoded - see
// "Reformat Phone Numbers" below), never anything else.
//
// PRODUCTION SAFETY: this script must never be pointed at the production
// MongoDB Atlas cluster without separate, explicit approval for that
// specific run - approving this migration's code is not approval to run
// it against prod. Point MONGODB_URL at a local/staging database.

require("dotenv").config();
const mongoose = require("mongoose");
const runTransaction = require("../src/helpers/transaction.helper");
const Order = require("../src/models/order.model");
const Customer = require("../src/models/customer.model");
const { findOrCreateCustomer, recomputeCustomerStats } = require("../src/helpers/customer.helper");
const { normalizeIraqiPhone } = require("../src/helpers/customerPhone.helper");

const DRY_RUN = !process.argv.includes("--apply");
const CANONICAL_PATTERN = /^\+9647[0-9]{9}$/;

// Finds the most recent order (by _id, i.e. insertion order) in this
// customer's group whose shipping was actually resolved against Al-Waseet
// (shipping.cityId/regionId both set - see order.helper.js's
// resolveShippingSelection, the only place these are ever written, and
// only after validating the region against the live Al-Waseet list).
// Returns null if none of the group's orders ever resolved shipping.
const findLatestWithShipping = (orders) => {
  const withShipping = orders.filter((o) => o.shipping?.cityId && o.shipping?.regionId);
  if (!withShipping.length) return null;
  return withShipping.reduce((a, b) => (a._id > b._id ? a : b));
};

// ==================== Reformat Phone Numbers ====================
// Historical customers/orders were written back when the canonical stored
// form was local 07XXXXXXXXX - this pass re-encodes their stored phone
// VALUES to the current canonical +9647XXXXXXXXX form, in place, same
// document _id, never touching anything else (order amounts/statuses,
// customerRef links, inventory, financials are all untouched).
//
// Runs BEFORE the customer-linking pass below for a critical reason: if a
// Customer document still has its OLD-format normalizedPhone stored, and
// any order for that same real number was created or edited AFTER this
// codebase's canonical format flipped to international (before this
// migration ever ran), findOrCreateCustomer's upsert - which queries by
// the NEW normalized value - would not find that old-format document and
// would silently create a SECOND, duplicate Customer for the same
// real-world number. Reformatting existing customers in place first means
// the later linking pass finds and reuses them correctly instead.
//
// Detects two conflict shapes and never silently resolves either:
// - A stored value that doesn't normalize at all (left untouched, reported).
// - Two or more EXISTING Customer documents that would normalize to the
//   SAME canonical phone (a genuine duplicate-identity conflict - every
//   document in the group is left untouched until a human resolves it;
//   the conflict is reported on every subsequent run until then).
const reformatPhoneNumbers = async (summary) => {
  const customers = await Customer.find({}, { normalizedPhone: 1, secondaryPhone: 1 }).lean();

  const byNewNormalizedPhone = new Map(); // newNormalizedPhone -> [{ _id, oldNormalizedPhone, needsReformat }]
  let normalizationFailures = 0;

  for (const customer of customers) {
    const { normalized: newNormalizedPhone, valid } = normalizeIraqiPhone(customer.normalizedPhone);

    if (!valid) {
      // Already passed this exact validator's (earlier-format) rules once
      // before, at creation time - should never actually happen, but
      // never touch a value we can't confidently re-derive.
      normalizationFailures += 1;
      continue;
    }

    if (!byNewNormalizedPhone.has(newNormalizedPhone)) byNewNormalizedPhone.set(newNormalizedPhone, []);
    byNewNormalizedPhone.get(newNormalizedPhone).push({
      _id: customer._id,
      needsPhoneReformat: customer.normalizedPhone !== newNormalizedPhone,
      newNormalizedPhone,
      secondaryPhone: customer.secondaryPhone,
    });
  }

  const conflictGroups = [...byNewNormalizedPhone.values()].filter((group) => group.length > 1);
  const conflictedIds = new Set(conflictGroups.flat().map((entry) => String(entry._id)));

  let customersPhoneReformatted = 0;
  let customersSecondaryReformatted = 0;

  for (const [, group] of byNewNormalizedPhone) {
    const [entry] = group;

    if (group.length > 1) continue; // conflicted - never touched

    const set = {};

    if (entry.needsPhoneReformat) {
      set.normalizedPhone = entry.newNormalizedPhone;
      customersPhoneReformatted += 1;
    }

    if (entry.secondaryPhone) {
      const secondaryResult = normalizeIraqiPhone(entry.secondaryPhone);
      if (secondaryResult.valid && secondaryResult.normalized !== entry.secondaryPhone) {
        set.secondaryPhone = secondaryResult.normalized;
        customersSecondaryReformatted += 1;
      }
    }

    if (!DRY_RUN && Object.keys(set).length > 0) {
      await Customer.updateOne({ _id: entry._id }, { $set: set });
    }
  }

  // ==================== Orders Collection ====================

  const orders = await Order.find({}, { "customer.phone": 1, "customer.secondaryPhone": 1 }).lean();
  let ordersPhoneReformatted = 0;
  let ordersSecondaryReformatted = 0;
  let orderNormalizationFailures = 0;

  for (const order of orders) {
    const set = {};

    if (order.customer?.phone && !CANONICAL_PATTERN.test(order.customer.phone)) {
      const { normalized, valid } = normalizeIraqiPhone(order.customer.phone);
      if (valid) {
        set["customer.phone"] = normalized;
        ordersPhoneReformatted += 1;
      } else {
        orderNormalizationFailures += 1;
      }
    }

    if (order.customer?.secondaryPhone && !CANONICAL_PATTERN.test(order.customer.secondaryPhone)) {
      const { normalized, valid } = normalizeIraqiPhone(order.customer.secondaryPhone);
      if (valid) {
        set["customer.secondaryPhone"] = normalized;
        ordersSecondaryReformatted += 1;
      } else {
        orderNormalizationFailures += 1;
      }
    }

    if (!DRY_RUN && Object.keys(set).length > 0) {
      await Order.updateOne({ _id: order._id }, { $set: set });
    }
  }

  summary.customersPhoneReformatted = customersPhoneReformatted;
  summary.customersSecondaryReformatted = customersSecondaryReformatted;
  summary.customerNormalizationFailures = normalizationFailures;
  summary.customerIdentityConflicts = conflictGroups.length;
  summary.customerIdentityConflictDocuments = conflictedIds.size;
  summary.ordersPhoneReformatted = ordersPhoneReformatted;
  summary.ordersSecondaryReformatted = ordersSecondaryReformatted;
  summary.orderNormalizationFailures = orderNormalizationFailures;
};

const run = async () => {
  await mongoose.connect(process.env.MONGODB_URL);

  const summary = {
    ordersScanned: 0,
    ordersSkippedNoPhone: 0,
    ordersLinked: 0,
    ordersAlreadyLinked: 0,
    customersTouched: new Set(),
    customersWithRecoverableLocation: 0,
    potentialLocationConflicts: 0,
  };

  await reformatPhoneNumbers(summary);

  const cursor = Order.find({}, { _id: 1, customer: 1, customerRef: 1, shipping: 1 }).lean().cursor();

  // Group by normalized phone first so recomputeCustomerStats runs once
  // per customer, not once per order.
  const phoneToOrderIds = new Map();

  for await (const order of cursor) {
    summary.ordersScanned += 1;

    const { normalized, valid } = normalizeIraqiPhone(order.customer?.phone);

    if (!valid) {
      summary.ordersSkippedNoPhone += 1;
      continue;
    }

    if (order.customerRef) {
      summary.ordersAlreadyLinked += 1;
    }

    if (!phoneToOrderIds.has(normalized)) phoneToOrderIds.set(normalized, []);
    phoneToOrderIds.get(normalized).push(order);
  }

  console.log(`Scanned ${summary.ordersScanned} orders. ${phoneToOrderIds.size} distinct customer phone numbers found.`);
  console.log(DRY_RUN ? "DRY RUN - no writes will be made. Pass --apply to write." : "APPLY MODE - writing changes.");

  for (const [, orders] of phoneToOrderIds) {
    // Use the most recent order's profile data as the seed, same
    // last-order-wins convention as the live order-creation path.
    const latest = orders.reduce((a, b) => (a._id > b._id ? a : b));

    // ==================== Recover Al-Waseet Location Ids ====================
    // Only applied when the shipping-resolved order's governorate matches
    // the profile governorate we're about to use - a region id from a
    // DIFFERENT city is actively wrong, not just stale, so it's counted as
    // a conflict instead of silently attached. Every id here was already
    // validated against the live Al-Waseet region list at the moment the
    // original order resolved it - this never introduces a new guess.
    const latestWithShipping = findLatestWithShipping(orders);
    let resolvedShipping;

    if (latestWithShipping) {
      if (latestWithShipping.customer.governorate === latest.customer.governorate) {
        resolvedShipping = {
          supported: true,
          cityId: latestWithShipping.shipping.cityId,
          cityName: latestWithShipping.shipping.cityName,
          regionId: latestWithShipping.shipping.regionId,
          regionName: latestWithShipping.shipping.regionName,
        };
        summary.customersWithRecoverableLocation += 1;
      } else {
        summary.potentialLocationConflicts += 1;
      }
    }

    if (DRY_RUN) {
      summary.customersTouched.add(String(latest._id));
      continue;
    }

    await runTransaction(async (session) => {
      const customer = await findOrCreateCustomer({
        phone: latest.customer.phone,
        name: latest.customer.name,
        username: latest.customer.instagramUsername,
        secondaryPhone: latest.customer.secondaryPhone,
        governorate: latest.customer.governorate,
        city: latest.customer.city,
        nearestLandmark: latest.customer.nearestLandmark,
        resolvedShipping,
        changedBy: null,
        session,
      });

      for (const order of orders) {
        if (!order.customerRef) {
          await Order.updateOne({ _id: order._id }, { $set: { customerRef: customer._id } }, { session });
          summary.ordersLinked += 1;
        }
      }

      await recomputeCustomerStats({ customerId: customer._id, session });
    });

    summary.customersTouched.add(String(latest._id));
  }

  const ordersEligible = summary.ordersScanned - summary.ordersSkippedNoPhone;

  console.log("==================== Migration Summary ====================");
  console.log(`Orders scanned: ${summary.ordersScanned}`);
  console.log(`Unique customers (distinct normalized phones): ${phoneToOrderIds.size}`);
  console.log(`Orders eligible for linking (valid phone): ${ordersEligible}`);
  console.log(`Orders without a valid mobile number: ${summary.ordersSkippedNoPhone}`);
  console.log(`Orders already linked before this run: ${summary.ordersAlreadyLinked}`);
  console.log(`Orders linked this run: ${DRY_RUN ? "(dry run - 0 actual writes)" : summary.ordersLinked}`);
  console.log(`Distinct customers ${DRY_RUN ? "that would be touched" : "touched"}: ${summary.customersTouched.size}`);
  console.log(`Customers with a recoverable Al-Waseet location id: ${summary.customersWithRecoverableLocation}`);
  console.log(`Potential location conflicts (shipping resolved under a different governorate than the latest profile): ${summary.potentialLocationConflicts}`);
  console.log("---- Phone format standardization (+9647XXXXXXXXX) ----");
  console.log(`Customers ${DRY_RUN ? "needing" : "reformatted -"} primary phone: ${summary.customersPhoneReformatted}`);
  console.log(`Customers ${DRY_RUN ? "needing" : "reformatted -"} secondary phone: ${summary.customersSecondaryReformatted}`);
  console.log(`Customer phone values that failed to normalize (left untouched): ${summary.customerNormalizationFailures}`);
  console.log(`Customer identity conflicts detected (duplicate real-world numbers across separate Customer documents - left untouched, resolve manually): ${summary.customerIdentityConflicts} (${summary.customerIdentityConflictDocuments} documents)`);
  console.log(`Orders ${DRY_RUN ? "needing" : "reformatted -"} primary phone: ${summary.ordersPhoneReformatted}`);
  console.log(`Orders ${DRY_RUN ? "needing" : "reformatted -"} secondary phone: ${summary.ordersSecondaryReformatted}`);
  console.log(`Order phone values that failed to normalize (left untouched): ${summary.orderNormalizationFailures}`);

  await mongoose.disconnect();
};

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
