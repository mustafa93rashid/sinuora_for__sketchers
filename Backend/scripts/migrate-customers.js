#!/usr/bin/env node
// ==================== Historical Customer Migration ====================
// Idempotent and safe to rerun. Defaults to --dry-run: scans and reports
// without writing anything. Pass --apply to perform real writes. Never
// deletes or modifies existing order/inventory/financial records - the
// only order-side write is populating a previously-null customerRef.
//
// PRODUCTION SAFETY: this script must never be pointed at the production
// MongoDB Atlas cluster without separate, explicit approval for that
// specific run - approving this migration's code is not approval to run
// it against prod. Point MONGODB_URL at a local/staging database.

require("dotenv").config();
const mongoose = require("mongoose");
const runTransaction = require("../src/helpers/transaction.helper");
const Order = require("../src/models/order.model");
const { findOrCreateCustomer, recomputeCustomerStats } = require("../src/helpers/customer.helper");
const { normalizeIraqiPhone } = require("../src/helpers/customerPhone.helper");

const DRY_RUN = !process.argv.includes("--apply");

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

  await mongoose.disconnect();
};

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
