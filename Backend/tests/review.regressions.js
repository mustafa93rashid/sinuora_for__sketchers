const assert = require("node:assert/strict");
const { once } = require("node:events");
const { Writable } = require("node:stream");

module.exports = async (t, { server, admin, manager, seller, followUp, create, body, variant, dispatched, returning }) => {
  const Product = require("../src/models/product.model");
  const Variant = require("../src/models/productVariant.model");
  const Order = require("../src/models/order.model");
  const Movement = require("../src/models/inventoryTransaction.model");
  const User = require("../src/models/user.model");
  const Job = require("../src/models/maintenanceJob.model");
  const catalog = require("../src/helpers/catalog.helper");
  const inventory = require("../src/helpers/inventory.helper");
  const jwt = require("../src/utils/jwtService");
  const passwords = require("../src/utils/passwordService");
  const codes = require("../src/utils/verificationCodeService");
  const { hashToken } = require("../src/helpers/session.helper");
  const { changeUser } = require("../src/helpers/userAdmin.helper");
  const email = require("../src/services/email.service");
  const cloudinary = require("../src/config/cloudinary");
  const media = require("../src/services/cloudinary.service");
  const maintenance = require("../src/services/maintenance.service");
  const { backfillVariantSkus } = require("../src/variantSku.migration");
  const skuHelper = require("../src/helpers/sku.helper");
  const modelPrefix = (p) => skuHelper.normalizeModelCode(p.modelCode);
  await Job.init();
  let sequence = 0;
  const token = user => jwt.generateAccessToken({ id: String(user._id), role: user.role, ver: user.tokenVersion ?? 0 });
  const api = async (user, path, method = "GET", data, extraHeaders = {}) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/v1${path}`, {
      method, headers: { "Content-Type": "application/json", ...(user && { Authorization: `Bearer ${typeof user === "string" ? user : token(user)}` }), ...extraHeaders },
      ...(data !== undefined && { body: JSON.stringify(data) }),
    });
    return { status: response.status, data: await response.json(), cookies: response.headers.getSetCookie().map(cookie => cookie.split(";")[0]).join("; ") };
  };
  const newProduct = () => Product.create({ name: "Regression shoe", modelCode: `REVIEW-${++sequence}`, costPrice: 70, defaultSalePrice: 100, createdBy: admin._id });
  const makeUser = async (role = "saler") => User.create({
    fullName: "Review User", email: `review-${++sequence}@example.test`, role,
    password: await passwords.hash("Abcd123!<b>X</b>"), isActive: true, isAccountActivated: true,
  });

  await t.test("Sku is generated automatically from MODEL-COLOR-SIZE, supports decimals and Arabic color names, and cannot be set manually", async () => {
    const p = await newProduct();
    const black = await catalog.createVariant({ product: p._id, color: "Black", size: 38 }, { performedBy: admin._id });
    assert.equal(black.sku, `${modelPrefix(p)}-BLK-38`);

    const white = await catalog.createVariant({ product: p._id, color: "White", size: 38.5 }, { performedBy: admin._id });
    assert.equal(white.sku, `${modelPrefix(p)}-WHT-38.5`);

    const arabicBlue = await catalog.createVariant({ product: p._id, color: "أزرق", size: 39 }, { performedBy: admin._id });
    assert.equal(arabicBlue.sku, `${modelPrefix(p)}-BLU-39`);

    const rejected = await api(manager, "/product-variants", "POST", { product: String(p._id), color: "Red", size: 40, sku: "HACKED-SKU" });
    assert.equal(rejected.status, 400);
    assert.equal(await Variant.countDocuments({ sku: "HACKED-SKU" }), 0);
  });

  await t.test("Different colors/sizes on one product get distinct skus; an identical color+size combination is still blocked", async () => {
    const p = await newProduct();
    const a = await catalog.createVariant({ product: p._id, color: "Green", size: 38 }, { performedBy: admin._id });
    const b = await catalog.createVariant({ product: p._id, color: "Green", size: 39 }, { performedBy: admin._id });
    const c = await catalog.createVariant({ product: p._id, color: "Red", size: 38 }, { performedBy: admin._id });
    assert.notEqual(a.sku, b.sku);
    assert.notEqual(a.sku, c.sku);
    assert.notEqual(b.sku, c.sku);

    // Called directly (not through HTTP), so this is the raw Mongoose
    // duplicate-key error, not the HTTP layer's statusCode-409 translation.
    await assert.rejects(
      catalog.createVariant({ product: p._id, color: "Green", size: 38 }, { performedBy: admin._id }),
      { code: 11000 },
    );
  });

  await t.test("Two differently-labeled variants that resolve to the same color code get disambiguated skus, even created concurrently", async () => {
    const p = await newProduct();
    // "Black" and its Arabic equivalent "أسود" are different color strings
    // (so the product+color+size uniqueness rule allows both at the same
    // size) but resolve to the same BLK code - a genuine sku base collision.
    const [first, second] = await Promise.all([
      catalog.createVariant({ product: p._id, color: "Black", size: 40 }, { performedBy: admin._id }),
      catalog.createVariant({ product: p._id, color: "أسود", size: 40 }, { performedBy: admin._id }),
    ]);
    assert.notEqual(first.sku, second.sku);
    const [base, suffixed] = first.sku.length <= second.sku.length ? [first, second] : [second, first];
    assert.equal(base.sku, `${modelPrefix(p)}-BLK-40`);
    assert.ok(suffixed.sku.startsWith(`${modelPrefix(p)}-BLK-40-`));
  });

  await t.test("Sku regenerates when color/size change on an unlocked variant, stays fixed once identityLocked, and is untouched by quantity-only edits", async () => {
    const p = await newProduct();
    const v = await catalog.createVariant({ product: p._id, color: "Orange", size: 38 }, { performedBy: admin._id });
    const originalSku = v.sku;
    assert.equal(originalSku, `${modelPrefix(p)}-ORG-38`);

    const recolored = await catalog.updateVariant(v._id, { color: "Purple" }, { performedBy: admin._id });
    assert.equal(recolored.sku, `${modelPrefix(p)}-PPL-38`);
    assert.notEqual(recolored.sku, originalSku);

    // Adding stock locks identity.
    const stocked = await catalog.updateVariant(v._id, { quantity: 5 }, { performedBy: admin._id });
    assert.equal((await Variant.findById(v._id)).identityLocked, true);
    assert.equal(stocked.sku, recolored.sku);

    await assert.rejects(catalog.updateVariant(v._id, { color: "Teal" }, { performedBy: admin._id }), { statusCode: 409 });
    assert.equal((await Variant.findById(v._id)).sku, recolored.sku);

    const requantified = await catalog.updateVariant(v._id, { quantity: 9 }, { performedBy: admin._id });
    assert.equal(requantified.sku, recolored.sku); // quantity-only change never touches sku
  });

  await t.test("Changing a product's model code resyncs unlocked variants' skus but leaves locked variants' skus untouched", async () => {
    const p = await newProduct();
    const unlocked = await catalog.createVariant({ product: p._id, color: "Silver", size: 38 }, { performedBy: admin._id });
    const locked = await catalog.createVariant({ product: p._id, color: "Gold", size: 38, quantity: 2 }, { performedBy: admin._id });
    assert.equal((await Variant.findById(locked._id)).identityLocked, true);

    const newModelCode = `REVIEW-RENAMED-${++sequence}`;
    const renamed = await api(manager, `/products/${p._id}`, "PATCH", { modelCode: newModelCode });
    assert.equal(renamed.status, 200);

    assert.equal((await Variant.findById(unlocked._id)).sku, `${skuHelper.normalizeModelCode(newModelCode)}-SLV-38`);
    assert.equal((await Variant.findById(locked._id)).sku, locked.sku); // unchanged, still the old modelCode prefix
  });

  await t.test("An archived variant's sku is never reused by a later colliding variant on the same product", async () => {
    const p = await newProduct();
    const original = await catalog.createVariant({ product: p._id, color: "Black", size: 41 }, { performedBy: admin._id });
    await catalog.setVariantActive(original._id, false);
    assert.equal((await Variant.findById(original._id)).isActive, false);

    const later = await catalog.createVariant({ product: p._id, color: "أسود", size: 41 }, { performedBy: admin._id });
    assert.notEqual(later.sku, original.sku);
    assert.ok(later.sku.startsWith(`${modelPrefix(p)}-BLK-41`));
  });

  await t.test("Variants and inventory can be searched by (partial) sku", async () => {
    const p = await newProduct();
    const v = await catalog.createVariant({ product: p._id, color: "Crimson", size: 38 }, { performedBy: admin._id });
    const fragment = v.sku.slice(-6);

    const byVariants = await api(manager, `/product-variants?sku=${fragment}`);
    assert.equal(byVariants.status, 200);
    assert.ok(byVariants.data.data.variants.some(x => x._id === String(v._id)));

    const byInventory = await api(manager, `/inventory?sku=${fragment}`);
    assert.equal(byInventory.status, 200);
    assert.ok(byInventory.data.data.variants.some(x => x._id === String(v._id)));
  });

  await t.test("Existing variants without a sku are backfilled, pre-existing duplicate skus are resolved, and the migration is idempotent", async () => {
    const p = await newProduct();
    const kept = await Variant.create({ product: p._id, color: "Legacy1", size: 38, sku: `LEGACY-DUP-${++sequence}` });
    const duplicateSku = kept.sku;
    const duplicated = new Variant({ product: p._id, color: "Legacy2", size: 38 });
    const missing = new Variant({ product: p._id, color: "Legacy3", size: 39 });

    // Simulate the pre-migration world: this schema already enforces a
    // strict unique index on sku, but the duplicate this test needs to
    // reproduce could only ever have existed under the old sparse-unique
    // index (before this feature). Drop it just long enough to insert the
    // scenario directly and run the backfill against the dirty data, then
    // rebuild it - proving the backfilled data is clean enough to support
    // the strict index again, which other tests rely on being active.
    await Variant.collection.dropIndex("sku_1");
    let first;
    try {
      await Variant.collection.insertOne({ ...duplicated.toObject(), sku: duplicateSku });
      const missingDoc = missing.toObject();
      delete missingDoc.sku;
      await Variant.collection.insertOne(missingDoc);

      const silent = () => {};
      first = await backfillVariantSkus({ log: silent });
    } finally {
      await Variant.syncIndexes();
    }
    assert.ok(first.generated >= 1);
    assert.ok(first.reassigned >= 1);

    // Raw-inserted docs have no real createdAt, so don't assume which side
    // of the duplicate pair "wins" the original sku - just that exactly one
    // keeps it and the other is reassigned to something different.
    const keptAfter = await Variant.findById(kept._id);
    const duplicatedAfter = await Variant.findById(duplicated._id);
    const stillHoldingOriginal = [keptAfter, duplicatedAfter].filter(v => v.sku === duplicateSku);
    assert.equal(stillHoldingOriginal.length, 1);
    const reassigned = keptAfter.sku === duplicateSku ? duplicatedAfter : keptAfter;
    assert.notEqual(reassigned.sku, duplicateSku);
    assert.ok(reassigned.sku);

    const fixedMissing = await Variant.findById(missing._id);
    assert.ok(fixedMissing.sku);

    const skus = [keptAfter.sku, duplicatedAfter.sku, fixedMissing.sku];
    assert.equal(new Set(skus).size, skus.length); // all distinct

    const second = await backfillVariantSkus({ log: () => {} });
    assert.equal(second.generated, 0);
    assert.equal(second.reassigned, 0);
  });

  await t.test("migrateVariantSkuIndex safely transitions a stale sparse sku index to the required unique one, verifying data first and staying idempotent", async () => {
    const { migrateVariantSkuIndex, replaceSkuIndex } = require("../src/variantSku.migration");
    const p = await newProduct();

    // Recreate the exact pre-existing-database shape from the reported
    // crash: a sparse unique sku_1 index (which, unlike a plain unique
    // index, tolerates more than one variant with no sku at all - the
    // realistic state a legacy database is actually in, since a sparse
    // *unique* index could never have let two variants share one real sku
    // value in the first place).
    await Variant.collection.dropIndex("sku_1");
    await Variant.collection.createIndex({ sku: 1 }, { unique: true, sparse: true, name: "sku_1" });
    const missingA = new Variant({ product: p._id, color: "Idx1", size: 38 });
    const missingADoc = missingA.toObject(); delete missingADoc.sku;
    await Variant.collection.insertOne(missingADoc);
    const missingB = new Variant({ product: p._id, color: "Idx2", size: 39 });
    const missingBDoc = missingB.toObject(); delete missingBDoc.sku;
    await Variant.collection.insertOne(missingBDoc);

    const before = (await Variant.collection.indexes()).find(i => i.name === "sku_1");
    assert.equal(before.sparse, true);

    const silent = () => {};
    const result = await migrateVariantSkuIndex({ log: silent });
    assert.equal(result.indexReplaced, true);
    assert.ok(result.generated >= 2);

    const after = (await Variant.collection.indexes()).find(i => i.name === "sku_1");
    assert.equal(after.unique, true);
    assert.equal(after.sparse, undefined);

    assert.ok((await Variant.findById(missingA._id)).sku);
    assert.ok((await Variant.findById(missingB._id)).sku);
    assert.notEqual((await Variant.findById(missingA._id)).sku, (await Variant.findById(missingB._id)).sku);

    // No duplicate or missing sku remains anywhere, including every variant
    // created by every test that ran before this one.
    const dupes = await Variant.aggregate([{ $group: { _id: "$sku", count: { $sum: 1 } } }, { $match: { count: { $gt: 1 } } }]);
    assert.deepEqual(dupes, []);
    assert.equal(await Variant.countDocuments({ $or: [{ sku: { $exists: false } }, { sku: null }, { sku: "" }] }), 0);

    // Idempotent: index is already correct, nothing more to do.
    const second = await replaceSkuIndex({ log: silent });
    assert.equal(second.indexReplaced, false);
  });

  await t.test("Application startup tolerates exactly the known stale sku_1 transition, warning instead of crashing, until the migration replaces it", async () => {
    const { initializeDatabase } = require("../src/config/startup");
    await Variant.collection.dropIndex("sku_1");
    await Variant.collection.createIndex({ sku: 1 }, { unique: true, sparse: true, name: "sku_1" });

    const originalWarn = console.warn;
    const warnings = [];
    console.warn = (...args) => warnings.push(args.join(" "));
    try {
      await assert.doesNotReject(initializeDatabase());
    } finally {
      console.warn = originalWarn;
    }
    assert.ok(warnings.some(w => w.includes("sku_1") && w.includes("migrate:variant-skus")));

    // Leave the index correct for every test that runs after this one.
    const { replaceSkuIndex } = require("../src/variantSku.migration");
    await replaceSkuIndex({ log: () => {} });
  });

  await t.test("Startup's index-conflict tolerance is narrowly scoped: any other index conflict, on any model, still fails loudly", async () => {
    const { initializeDatabase } = require("../src/config/startup");
    const isIndexConflict = (error) => error.code === 85 || error.code === 86;

    // A conflict on productVariant for an index OTHER than sku_1 must still
    // crash - the tolerance is keyed to that specific transition, not a
    // blanket "ignore any index conflict on this model" escape hatch.
    await Variant.collection.dropIndex("product_1_color_1_size_1");
    await Variant.collection.createIndex({ product: 1, color: 1, size: 1 }, { name: "product_1_color_1_size_1", unique: true, sparse: true });
    try {
      await assert.rejects(initializeDatabase(), isIndexConflict);
    } finally {
      await Variant.collection.dropIndex("product_1_color_1_size_1");
      await Variant.createIndexes();
    }

    // A conflict on an unrelated model's own real index must also still
    // crash - the tolerance isn't "any model, as long as something matches
    // an expected shape," it's specifically productVariant's sku_1.
    await User.collection.dropIndex("email_1");
    await User.collection.createIndex({ email: 1 }, { name: "email_1", unique: true, sparse: true });
    try {
      await assert.rejects(initializeDatabase(), isIndexConflict);
    } finally {
      await User.collection.dropIndex("email_1");
      await User.createIndexes();
    }
  });

  await t.test("Product costs and historical order costs follow role permissions", async () => {
    const p = await newProduct();
    const v = await Variant.create({ product: p._id, color: "Black", size: 38, sku: `TEST-${++sequence}`, stockQuantity: 2 });
    const o = await create(body(v), "regression-costs");
    for (const user of [seller, followUp]) {
      assert.equal((await api(user, `/products/${p._id}`)).data.data.product.costPrice, undefined);
      const list = await api(user, `/products?search=${p.modelCode}`);
      assert.equal(list.data.data.products[0].costPrice, undefined);
    }
    assert.equal((await api(manager, `/products/${p._id}`)).data.data.product.costPrice, 70);
    assert.equal((await api(manager, `/orders/${o.order._id}`)).data.data.order.items[0].unitCost, 70);
    assert.equal((await api(seller, `/orders/${o.order._id}`)).data.data.order.items[0].unitCost, undefined);
  });

  await t.test("Order endpoints expose the ordered variant's selected image id for display", async () => {
    const p = await newProduct();
    const imageId = (await Product.findByIdAndUpdate(p._id, { $push: { images: { url: "https://example.test/order-img", publicId: "review/order-img" } } }, { new: true })).images[0]._id;
    const v = await Variant.create({ product: p._id, color: "Imaged", size: 38, sku: `TEST-${++sequence}`, stockQuantity: 2, imageId });
    const o = await create(body(v), "regression-order-image");
    const detail = await api(manager, `/orders/${o.order._id}`);
    assert.equal(detail.status, 200);
    assert.equal(detail.data.data.order.items[0].variant.imageId, String(imageId));
    const list = await api(manager, "/orders?limit=50");
    const listed = list.data.data.orders.find((order) => order._id === String(o.order._id));
    assert.equal(listed.items[0].variant.imageId, String(imageId));
  });

  const mockUploads = () => {
    const original = cloudinary.uploader.upload_stream;
    cloudinary.uploader.upload_stream = (options, callback) => new Writable({
      write(chunk, encoding, done) { done(); },
      final(done) { callback(null, { secure_url: `https://example.test/${options.public_id}`, public_id: options.public_id }); done(); },
    });
    return () => { cloudinary.uploader.upload_stream = original; };
  };
  const multipart = async (user, path, method, fields = {}, fileCount = 0) => {
    const form = new FormData();
    for (const [key, value] of Object.entries(fields)) form.append(key, String(value));
    for (let i = 0; i < fileCount; i++) form.append("images", new Blob([`img-${i}`], { type: "image/png" }), `img-${i}.png`);
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/v1${path}`, {
      method, headers: { Authorization: `Bearer ${token(user)}` }, body: form,
    });
    return { status: response.status, data: await response.json() };
  };

  await t.test("Primary image defaults to the first upload and honors an explicit index/out-of-range rejection", async () => {
    const restore = mockUploads();
    try {
      const defaulted = await multipart(manager, "/products", "POST", { name: "Primary shoe", modelCode: `PRIMARY-${++sequence}`, costPrice: 10, defaultSalePrice: 20 }, 2);
      assert.equal(defaulted.status, 201);
      const product = defaulted.data.data.product;
      assert.equal(product.images.length, 2);
      assert.equal(product.primaryImageId, product.images[0]._id);

      const indexed = await multipart(manager, "/products", "POST", { name: "Primary shoe 2", modelCode: `PRIMARY-${++sequence}`, primaryImageIndex: 2 }, 3);
      assert.equal(indexed.status, 201);
      assert.equal(indexed.data.data.product.primaryImageId, indexed.data.data.product.images[2]._id);

      const badIndex = await multipart(manager, "/products", "POST", { name: "Primary shoe bad", modelCode: `PRIMARY-${++sequence}`, primaryImageIndex: 5 }, 1);
      assert.equal(badIndex.status, 400);
    } finally { restore(); }
  });

  await t.test("Uploading more images on update preserves the existing primary; explicit selection and foreign ids are validated", async () => {
    const restore = mockUploads();
    try {
      const created = await multipart(manager, "/products", "POST", { name: "Edit primary shoe", modelCode: `PRIMARY-${++sequence}` }, 2);
      const originalPrimary = created.data.data.product.primaryImageId;

      const updated = await multipart(manager, `/products/${created.data.data.product._id}`, "PATCH", {}, 1);
      assert.equal(updated.status, 200);
      assert.equal(updated.data.data.product.images.length, 3);
      assert.equal(updated.data.data.product.primaryImageId, originalPrimary);

      const secondImageId = updated.data.data.product.images[1]._id;
      const switched = await multipart(manager, `/products/${created.data.data.product._id}`, "PATCH", { primaryImageId: secondImageId });
      assert.equal(switched.status, 200);
      assert.equal(switched.data.data.product.primaryImageId, secondImageId);

      const mongoose = require("mongoose");
      const foreign = await multipart(manager, `/products/${created.data.data.product._id}`, "PATCH", { primaryImageId: String(new mongoose.Types.ObjectId()) });
      assert.equal(foreign.status, 400);
    } finally { restore(); }
  });

  await t.test("Deleting the primary image reassigns it to the next remaining image; deleting a non-primary leaves it untouched; emptying the gallery nulls it", async () => {
    const restore = mockUploads();
    try {
      const created = await multipart(manager, "/products", "POST", { name: "Delete primary shoe", modelCode: `PRIMARY-${++sequence}` }, 3);
      const product = created.data.data.product;
      const [first, second, third] = product.images;
      assert.equal(product.primaryImageId, first._id);

      const afterPrimaryDeleted = await api(manager, `/products/${product._id}/images/${first._id}`, "DELETE");
      assert.equal(afterPrimaryDeleted.status, 200);
      assert.equal(afterPrimaryDeleted.data.data.primaryImageId, second._id);

      const afterOtherDeleted = await api(manager, `/products/${product._id}/images/${third._id}`, "DELETE");
      assert.equal(afterOtherDeleted.status, 200);
      assert.equal(afterOtherDeleted.data.data.primaryImageId, second._id);
      assert.equal(afterOtherDeleted.data.data.images.length, 1);

      const afterLastDeleted = await api(manager, `/products/${product._id}/images/${second._id}`, "DELETE");
      assert.equal(afterLastDeleted.status, 200);
      assert.equal(afterLastDeleted.data.data.images.length, 0);
      assert.equal(afterLastDeleted.data.data.primaryImageId, null);
    } finally { restore(); }
  });

  await t.test("A product saved before this feature existed still loads safely with no primaryImageId", async () => {
    const mongoose = require("mongoose");
    const legacyId = new mongoose.Types.ObjectId();
    await Product.collection.insertOne({
      _id: legacyId, name: "Legacy shoe", modelCode: `LEGACY-${++sequence}`, description: "", brand: "Skechers", category: "Shoes",
      images: [{ _id: new mongoose.Types.ObjectId(), url: "https://example.test/legacy", publicId: null }],
      costPrice: 0, defaultSalePrice: 0, inventoryRevision: 0, isActive: true, createdBy: admin._id,
      createdAt: new Date(), updatedAt: new Date(), __v: 0,
    });
    const legacy = await Product.findById(legacyId);
    // The schema's `default: null` applies on hydration even though the raw
    // document never stored the field - either way it's not a real image id.
    assert.equal(legacy.primaryImageId, null);
    const fetched = await api(manager, `/products/${legacyId}`);
    assert.equal(fetched.status, 200);
    assert.equal(fetched.data.data.product.images.length, 1);
  });

  await t.test("Product price validation and archive endpoint cannot be bypassed", async () => {
    const p = await newProduct();
    const v = await Variant.create({ product: p._id, color: "Blue", size: 38, sku: `TEST-${++sequence}`, stockQuantity: 1 });
    await create(body(v), "archive-bypass");
    assert.equal((await api(manager, `/products/${p._id}`, "PATCH", { isActive: false })).status, 400);
    assert.equal((await api(manager, `/products/${p._id}/archive`, "PATCH", {})).status, 409);
    assert.equal((await api(manager, `/products/${p._id}`, "PATCH", { costPrice: 10.5 })).status, 400);
    assert.equal((await Product.findById(p._id)).isActive, true);
    const invalid = new Product({ name: "Fraction", modelCode: "FRACTION", costPrice: 0.1, createdBy: admin._id });
    await assert.rejects(invalid.validate(), /غير سالب/);
  });

  await t.test("Express 5 uses validated numeric and boolean query parameters", async () => {
    const p = await newProduct();
    const empty = await Variant.create({ product: p._id, color: "Empty", size: 38, sku: `TEST-${++sequence}` });
    await Variant.create({ product: p._id, color: "Full", size: 38, sku: `TEST-${++sequence}`, stockQuantity: 20 });
    const result = await api(manager, `/inventory?product=${p._id}&lowStock=0&limit=2&isActive=true`);
    assert.equal(result.status, 200);
    assert.deepEqual(result.data.data.variants.map(v => v._id), [String(empty._id)]);
    assert.equal(typeof result.data.pagination.limit, "number");
    assert.equal((await api(manager, "/inventory?lowStock=invalid")).status, 400);
    assert.equal((await api(manager, "/users?page=invalid")).status, 400);
    assert.equal((await api(manager, "/users?search=%5B")).status, 200);
  });

  await t.test("Users pagination matches the same shape as every other list endpoint", async () => {
    const result = await api(manager, "/users?limit=5");
    assert.equal(result.status, 200);
    assert.deepEqual(Object.keys(result.data.pagination).sort(), ["hasNextPage", "hasPreviousPage", "limit", "page", "total", "totalPages"]);
    assert.equal(result.data.pagination.currentPage, undefined);
    assert.equal(result.data.pagination.totalUsers, undefined);
  });

  await t.test("Inventory color filter is case-insensitive, matching the product-variant listing endpoint", async () => {
    const p = await newProduct();
    const v = await Variant.create({ product: p._id, color: "Black", size: 38, sku: `TEST-${++sequence}` });
    const result = await api(manager, `/inventory?product=${p._id}&color=black`);
    assert.equal(result.status, 200);
    assert.deepEqual(result.data.data.variants.map(row => row._id), [String(v._id)]);
  });

  await t.test("Inventory ledger is restricted and manual additions replay exactly once", async () => {
    const v = await variant(0);
    for (const user of [seller, followUp]) {
      assert.equal((await api(user, "/inventory/transactions")).status, 403);
      assert.equal((await api(user, `/inventory/variant/${v._id}/transactions`)).status, 403);
    }
    const path = `/inventory/variant/${v._id}/add`;
    const data = { quantity: 3, reason: "Receiving" };
    assert.equal((await api(manager, path, "POST", data)).status, 400);
    const headers = { "Idempotency-Key": "manual-stock-001" };
    const results = await Promise.all([api(manager, path, "POST", data, headers), api(manager, path, "POST", data, headers)]);
    assert.ok(results.every(r => r.status === 200), JSON.stringify(results));
    assert.equal((await Variant.findById(v._id)).stockQuantity, 3);
    assert.equal(await Movement.countDocuments({ variant: v._id }), 1);
    assert.equal((await api(manager, path, "POST", { ...data, quantity: 4 }, headers)).status, 409);
    const ledger = await api(manager, `/inventory/variant/${v._id}/transactions`);
    assert.equal(ledger.status, 200);
    assert.equal(ledger.data.data.transactions[0].idempotencyHash, undefined);
  });

  await t.test("Concurrent archiving and reservation never leave archived stock reserved", async () => {
    for (const parent of [true, false]) {
      for (let i = 0; i < 5; i++) {
        const p = await newProduct();
        const v = await Variant.create({ product: p._id, color: "Race", size: 38, sku: `TEST-${++sequence}`, stockQuantity: 1 });
        await Promise.allSettled([
          create(body(v), `archive-race-${sequence}`),
          parent ? catalog.setProductActive(p._id, false, admin._id) : catalog.setVariantActive(v._id, false),
        ]);
        const current = await Variant.findById(v._id);
        const product = await Product.findById(p._id);
        assert.ok(current.reservedQuantity === 0 || (current.isActive && product.isActive));
      }
    }
  });

  await t.test("Archiving a product cascades isActive:false to its variants; restoring the product does not cascade back on", async () => {
    const p = await newProduct();
    const v1 = await Variant.create({ product: p._id, color: "Cascade1", size: 38, sku: `TEST-${++sequence}` });
    const v2 = await Variant.create({ product: p._id, color: "Cascade2", size: 38, sku: `TEST-${++sequence}` });
    await catalog.setVariantActive(v2._id, false);
    await catalog.setProductActive(p._id, false, admin._id);
    assert.equal((await Variant.findById(v1._id)).isActive, false);
    assert.equal((await Variant.findById(v2._id)).isActive, false);
    await catalog.setProductActive(p._id, true, admin._id);
    assert.equal((await Variant.findById(v1._id)).isActive, false, "restoring the product must not reactivate variants");
    assert.equal((await Variant.findById(v2._id)).isActive, false);
  });

  await t.test("Variant identity is immutable after use, including legacy history and races", async () => {
    const p = await newProduct();
    const unused = await catalog.createVariant({ product: p._id, color: "Original", size: 38 });
    assert.equal((await catalog.updateVariant(unused._id, { color: "Renamed" })).color, "Renamed");
    await inventory.addStock({ variantId: unused._id, quantity: 1, performedBy: admin._id });
    await inventory.adjustStock({ variantId: unused._id, newQuantity: 0, performedBy: admin._id });
    await Variant.updateOne({ _id: unused._id }, { $unset: { identityLocked: 1 } });
    await assert.rejects(catalog.updateVariant(unused._id, { size: 39 }), { statusCode: 409 });
    const race = await catalog.createVariant({ product: p._id, color: "Concurrent", size: 38 });
    await Promise.allSettled([
      catalog.updateVariant(race._id, { size: 39 }),
      inventory.addStock({ variantId: race._id, quantity: 1, performedBy: admin._id }),
    ]);
    assert.equal((await Variant.findById(race._id)).stockQuantity, 1);
    await assert.rejects(catalog.updateVariant(race._id, { color: "Later" }), { statusCode: 409 });
  });

  await t.test("Damaged returns are quarantined and retries cannot restock or duplicate them", async () => {
    const o = await dispatched(2);
    const result = await api(seller, `/orders/${o.id}/returns`, "POST", {
      items: [{ orderItem: o.item, quantity: 1 }], reason: "DAMAGED",
    }, { "Idempotency-Key": "damaged-return-001" });
    assert.equal(result.status, 200, JSON.stringify(result));
    assert.equal(result.data.data.orderReturn.items[0].restockedQuantity, 0);
    assert.equal(result.data.data.orderReturn.items[0].quarantinedQuantity, 1);
    await api(seller, `/orders/${o.id}/returns`, "POST", { items: [{ orderItem: o.item, quantity: 1 }], reason: "DAMAGED" }, { "Idempotency-Key": "damaged-return-001" });
    const v = await Variant.findById(o.v._id);
    assert.equal(v.stockQuantity, 0);
    assert.equal(v.quarantinedQuantity, 1);
    assert.equal(await Movement.countDocuments({ variant: v._id, type: "QUARANTINE_RETURN" }), 1);
    await assert.rejects(create(body(v), "cannot-sell-damaged"), { statusCode: 409 });
  });

  await t.test("Adjustment can correct stock on an archived variant without restoring it first", async () => {
    const p = await newProduct();
    const v = await Variant.create({ product: p._id, color: "Correctable", size: 38, sku: `TEST-${++sequence}`, stockQuantity: 5 });
    await catalog.setVariantActive(v._id, false);
    await inventory.adjustStock({ variantId: v._id, newQuantity: 0, performedBy: admin._id });
    const updated = await Variant.findById(v._id);
    assert.equal(updated.stockQuantity, 0);
    assert.equal(updated.isActive, false);
  });

  await t.test("Adjustment also works after the whole product is archived (cascading the variant inactive)", async () => {
    const p = await newProduct();
    const v = await Variant.create({ product: p._id, color: "CorrectableCascade", size: 38, sku: `TEST-${++sequence}`, stockQuantity: 5 });
    await catalog.setProductActive(p._id, false, admin._id);
    await inventory.adjustStock({ variantId: v._id, newQuantity: 0, performedBy: admin._id });
    const updated = await Variant.findById(v._id);
    assert.equal(updated.stockQuantity, 0);
    assert.equal(updated.isActive, false);
  });

  await t.test("A resellable return intentionally still restocks an archived variant, so staff can process a customer return after discontinuation", async () => {
    const o = await dispatched(2);
    await catalog.setVariantActive(o.v._id, false);
    const result = await returning(o, 1, "archived-return-001");
    assert.equal(result.order.status, "Partially Returned");
    const v = await Variant.findById(o.v._id);
    assert.equal(v.stockQuantity, 1);
    assert.equal(v.isActive, false, "the variant stays archived; only its stock figure is corrected");
  });

  await t.test("Logout revokes access and refresh tokens while passwords retain their exact bytes", async () => {
    const user = await makeUser();
    const wrong = await api(null, "/auth/login", "POST", { email: user.email, password: "Abcd123!X" });
    assert.equal(wrong.status, 400);
    const login = await api(null, "/auth/login", "POST", { email: user.email, password: "Abcd123!<b>X</b>" });
    assert.equal(login.status, 200, JSON.stringify(login));
    assert.equal((await api(null, "/auth/me", "GET", undefined, { Cookie: login.cookies })).status, 200);
    assert.equal((await api(null, "/auth/logout", "POST", {}, { Cookie: login.cookies })).status, 200);
    assert.equal((await api(null, "/auth/me", "GET", undefined, { Cookie: login.cookies })).status, 401);
    assert.equal((await api(null, "/auth/refresh-token", "POST", {}, { Cookie: login.cookies })).status, 401);
  });

  await t.test("Login takes a comparably expensive password check whether or not the email exists", async () => {
    const user = await makeUser();
    const time = async (payload) => {
      const start = process.hrtime.bigint();
      await api(null, "/auth/login", "POST", payload);
      return Number(process.hrtime.bigint() - start) / 1e6;
    };
    const existingEmailWrongPassword = await time({ email: user.email, password: "wrong-password" });
    const nonExistentEmail = await time({ email: `missing-${++sequence}@example.test`, password: "wrong-password" });
    assert.ok(existingEmailWrongPassword > 20, `expected a real password hash comparison (>20ms), took ${existingEmailWrongPassword}ms`);
    assert.ok(nonExistentEmail > 20, `expected a dummy password hash comparison (>20ms) even for an unknown email, took ${nonExistentEmail}ms`);
  });

  await t.test("An account with anomalous failed-login activity is slowed, never blocked, and a correct password still succeeds", async () => {
    const user = await makeUser();
    const loginAnomaly = require("../src/helpers/loginAnomaly.helper");
    for (let i = 0; i < 12; i++) loginAnomaly.recordFailedLogin(user.email);
    const login = await api(null, "/auth/login", "POST", { email: user.email, password: "Abcd123!<b>X</b>" });
    assert.equal(login.status, 200, JSON.stringify(login));
    loginAnomaly.clearFailedLogins(user.email);
  });

  await t.test("Legacy users without version fields can update a profile and log in", async () => {
    const user = await makeUser();
    await User.collection.updateOne({ _id: user._id }, { $unset: { __v: 1, tokenVersion: 1, deletedAt: 1 } });
    const profile = await api(user, "/users/profile", "PATCH", { fullName: "Updated Legacy User" });
    assert.equal(profile.status, 200, JSON.stringify(profile));
    assert.equal((await User.findById(user._id)).fullName, "Updated Legacy User");
    const login = await api(null, "/auth/login", "POST", { email: user.email, password: "Abcd123!<b>X</b>" });
    assert.equal(login.status, 200, JSON.stringify(login));
  });

  await t.test("Concurrent refresh consumes once and does not revoke the winning session", async () => {
    const user = await makeUser();
    const refresh = jwt.generateRefreshToken({ id: String(user._id), role: user.role, ver: 0 });
    assert.notEqual(refresh, jwt.generateRefreshToken({ id: String(user._id), role: user.role, ver: 0 }));
    await User.updateOne({ _id: user._id }, { $set: { refreshToken: hashToken(refresh) } });
    const calls = await Promise.all([1, 2].map(() => api(null, "/auth/refresh-token", "POST", {}, { Cookie: `refreshToken=${refresh}` })));
    assert.deepEqual(calls.map(r => r.status).sort(), [200, 401]);
    const winner = calls.find(r => r.status === 200);
    assert.equal((await api(null, "/auth/refresh-token", "POST", {}, { Cookie: winner.cookies })).status, 200);
  });

  await t.test("Password reset is single-use and revokes earlier access tokens", async () => {
    const user = await makeUser();
    const oldToken = token(user);
    const reset = codes.generateResetToken();
    await User.updateOne({ _id: user._id }, { $set: { passwordResetToken: codes.hashResetToken(reset), passwordResetExpires: new Date(Date.now() + 60000) } });
    const calls = await Promise.all([1, 2].map(() => api(null, `/auth/reset-password/${reset}`, "POST", { newPassword: "Changed123!", confirmPassword: "Changed123!" })));
    assert.equal(calls.filter(r => r.status === 200).length, 1);
    assert.ok(calls.every(r => [200, 400, 409].includes(r.status)), JSON.stringify(calls));
    assert.equal((await api(oldToken, "/auth/me")).status, 401);
  });

  await t.test("Password change codes are atomically consumed and attempts are bounded", async () => {
    const user = await makeUser();
    await User.updateOne({ _id: user._id }, { $set: { passwordChangeCode: codes.hashVerificationCode("123456"), passwordChangeCodeExpires: new Date(Date.now() + 60000), passwordChangeAttempts: 0 } });
    const value = { verificationCode: "123456", newPassword: "Changed123!", confirmPassword: "Changed123!" };
    const calls = await Promise.all([api(user, "/auth/change-password/verify", "POST", value), api(user, "/auth/change-password/verify", "POST", value)]);
    assert.equal(calls.filter(r => r.status === 200).length, 1);
    assert.equal((await api(user, "/auth/me")).status, 401);
    const exhausted = await makeUser();
    await User.updateOne({ _id: exhausted._id }, { $set: { passwordChangeCode: codes.hashVerificationCode("123456"), passwordChangeCodeExpires: new Date(Date.now() + 60000), passwordChangeAttempts: 5 } });
    assert.equal((await api(exhausted, "/auth/change-password/verify", "POST", value)).status, 400);
  });

  await t.test("Email changes require password reauthentication, notify the old address and revoke sessions", async () => {
    const user = await makeUser();
    const newEmail = `changed-${sequence}@example.test`;
    assert.equal((await api(user, "/users/profile/email-change/request", "POST", { newEmail })).status, 400);
    assert.equal((await api(user, "/users/profile/email-change/request", "POST", { newEmail, currentPassword: "Wrong123!" })).status, 400);
    const original = email.sendEmailChangeVerificationEmail;
    let verificationCode;
    email.sendEmailChangeVerificationEmail = async value => { verificationCode = value.verificationCode; };
    try {
      assert.equal((await api(user, "/users/profile/email-change/request", "POST", { newEmail, currentPassword: "Abcd123!<b>X</b>" })).status, 200);
      const calls = await Promise.all([1, 2].map(() => api(user, "/users/profile/email-change/verify", "POST", { verificationCode })));
      assert.equal(calls.filter(r => r.status === 200).length, 1, JSON.stringify(calls));
      assert.equal((await User.findById(user._id)).email, newEmail);
      assert.equal((await api(user, "/auth/me")).status, 401);
      assert.equal(await Job.countDocuments({ kind: "securityEmail", "payload.to": user.email }), 1);
    } finally { email.sendEmailChangeVerificationEmail = original; }
  });

  await t.test("Self-management is blocked and soft deletion preserves audit references", async () => {
    assert.equal((await api(admin, `/users/${admin._id}/role`, "PATCH", { role: "manager" })).status, 400);
    assert.equal((await api(admin, `/users/${admin._id}/status`, "PATCH", { isActive: false })).status, 400);
    const user = await makeUser();
    const v = await variant(1);
    const o = await create(body(v), "deleted-actor-order", user);
    assert.equal((await api(admin, `/users/${user._id}`, "DELETE")).status, 200);
    const stored = await User.findById(user._id);
    assert.ok(stored.deletedAt);
    assert.equal(stored.isActive, false);
    assert.equal((await Order.findById(o.order._id).populate("createdBy")).createdBy.fullName, "Review User");
    assert.equal((await api(user, "/auth/me")).status, 401);
    const list = await api(manager, `/users?search=${encodeURIComponent(user.email)}`);
    assert.equal(list.data.results, 0);
  });

  await t.test("Concurrent administrator changes retain an active administrator", async () => {
    const a = await makeUser("superadmin");
    const b = await makeUser("superadmin");
    const results = await Promise.allSettled([changeUser(a, b._id, { isActive: false }), changeUser(b, a._id, { isActive: false })]);
    assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
    assert.equal(await User.countDocuments({ _id: { $in: [a._id, b._id] }, isActive: true }), 1);
  });

  await t.test("Activation has one validated POST entrypoint and consumes its token once", async () => {
    const raw = codes.generateResetToken();
    const user = await makeUser();
    await User.updateOne({ _id: user._id }, { $set: { isActive: false, isAccountActivated: false, activationToken: codes.hashResetToken(raw), activationTokenExpires: new Date(Date.now() + 60000) } });
    assert.equal((await api(null, "/users/activate-account/token")).status, 404);
    assert.equal((await api(null, "/users/activate-account", "POST", { token: raw, password: "weak", confirmPassword: "weak" })).status, 400);
    const value = { token: raw, password: "Active123!", confirmPassword: "Active123!" };
    const calls = await Promise.all([1, 2].map(() => api(null, "/users/activate-account", "POST", value)));
    assert.deepEqual(calls.map(r => r.status).sort(), [200, 400]);
  });

  await t.test("Image replacement commits the reference first; failures retain old media and durable cleanup", async () => {
    const originalUpload = cloudinary.uploader.upload_stream;
    const originalDestroy = cloudinary.uploader.destroy;
    const deleted = [];
    cloudinary.uploader.upload_stream = (options, callback) => new Writable({ write(chunk, encoding, done) { done(); }, final(done) { callback(null, { secure_url: `https://example.test/${options.public_id}`, public_id: options.public_id }); done(); } });
    cloudinary.uploader.destroy = async publicId => { deleted.push(publicId); return { result: "ok" }; };
    const p = await newProduct();
    p.images = [{ url: "https://example.test/old", publicId: "review/old" }];
    await p.save();
    const fakeFile = { buffer: Buffer.from("test-image") };
    try {
      const uploaded = await media.uploadImage(fakeFile, "review");
      p.images = [uploaded];
      await media.saveWithImages(p, [uploaded], ["review/old"]);
      assert.equal(deleted.length, 0);
      assert.equal((await Product.findById(p._id)).images[0].publicId, uploaded.publicId);
      const stale = await Product.findById(p._id);
      await Product.updateOne({ _id: p._id }, { $inc: { __v: 1 } });
      const abandoned = await media.uploadImage(fakeFile, "review");
      stale.images = [abandoned];
      await assert.rejects(media.saveWithImages(stale, [abandoned], [uploaded.publicId]), /version/i);
      assert.equal((await Product.findById(p._id)).images[0].publicId, uploaded.publicId);
      assert.equal((await Job.findOne({ publicId: abandoned.publicId })).state, "pending");
      // Ignore security-email jobs here: no network side effects in tests.
      const send = email.sendEmail;
      email.sendEmail = async () => ({});
      try { await maintenance.runMaintenance(); } finally { email.sendEmail = send; }
      assert.ok(deleted.includes("review/old"));
      assert.ok(deleted.includes(abandoned.publicId));
      assert.ok(!deleted.includes(uploaded.publicId));
    } finally { cloudinary.uploader.upload_stream = originalUpload; cloudinary.uploader.destroy = originalDestroy; }
  });

  await t.test("Partial image uploads are queued for cleanup without saving an incomplete product", async () => {
    const original = cloudinary.uploader.upload_stream;
    let calls = 0;
    const ids = [];
    cloudinary.uploader.upload_stream = (options, callback) => new Writable({ write(chunk, encoding, done) { done(); }, final(done) {
      ids.push(options.public_id);
      if (++calls === 2) callback(new Error("Injected upload failure"));
      else callback(null, { secure_url: "https://example.test/image", public_id: options.public_id });
      done();
    } });
    try {
      await assert.rejects(media.uploadImages([{ buffer: Buffer.from("a") }, { buffer: Buffer.from("b") }]), /Injected upload failure/);
      assert.equal(await Job.countDocuments({ publicId: { $in: ids }, state: "pending" }), 2);
    } finally { cloudinary.uploader.upload_stream = original; }
  });

  await t.test("Creating a variant can select an existing product image, and rejects an image id from another product", async () => {
    const restore = mockUploads();
    try {
      const created = await multipart(manager, "/products", "POST", { name: "Variant image shoe", modelCode: `VARIMG-${++sequence}` }, 2);
      const p = created.data.data.product;
      const other = await multipart(manager, "/products", "POST", { name: "Other shoe", modelCode: `VARIMG-${++sequence}` }, 1);

      const picked = await api(manager, "/product-variants", "POST", { product: p._id, color: "Black", size: 36, imageId: p.images[1]._id });
      assert.equal(picked.status, 201, JSON.stringify(picked.data));
      assert.equal(picked.data.data.variant.imageId, p.images[1]._id);

      const foreign = await api(manager, "/product-variants", "POST", { product: p._id, color: "Red", size: 36, imageId: other.data.data.product.images[0]._id });
      assert.equal(foreign.status, 409);
      assert.equal(await Variant.countDocuments({ product: p._id, color: "Red" }), 0);

      const invalidFormat = await api(manager, "/product-variants", "POST", { product: p._id, color: "Green", size: 36, imageId: "not-an-id" });
      assert.equal(invalidFormat.status, 400);
    } finally { restore(); }
  });

  await t.test("Bulk creation assigns the same selected image to every size in the color batch", async () => {
    const restore = mockUploads();
    try {
      const created = await multipart(manager, "/products", "POST", { name: "Bulk variant image shoe", modelCode: `VARIMG-${++sequence}` }, 2);
      const p = created.data.data.product;
      const chosenImageId = p.images[0]._id;

      const bulk = await api(manager, "/product-variants/bulk", "POST", {
        product: p._id, color: "Black", imageId: chosenImageId,
        sizes: [{ size: 36, quantity: 1 }, { size: 37, quantity: 0 }, { size: 38, quantity: 2 }],
      });
      assert.equal(bulk.status, 201, JSON.stringify(bulk.data));
      assert.equal(bulk.data.data.variants.length, 3);
      assert.ok(bulk.data.data.variants.every((v) => v.imageId === chosenImageId));

      const secondColor = await api(manager, "/product-variants/bulk", "POST", {
        product: p._id, color: "White", imageId: p.images[1]._id,
        sizes: [{ size: 36, quantity: 0 }],
      });
      assert.equal(secondColor.status, 201);
      assert.equal(secondColor.data.data.variants[0].imageId, p.images[1]._id);
      assert.notEqual(secondColor.data.data.variants[0].imageId, chosenImageId);
    } finally { restore(); }
  });

  await t.test("An existing variant's image can be changed, cleared, or updated while identity-locked, but still rejects a foreign image", async () => {
    const restore = mockUploads();
    try {
      const created = await multipart(manager, "/products", "POST", { name: "Edit variant image shoe", modelCode: `VARIMG-${++sequence}` }, 2);
      const p = created.data.data.product;
      const other = await multipart(manager, "/products", "POST", { name: "Other shoe 2", modelCode: `VARIMG-${++sequence}` }, 1);

      const createdVariant = await catalog.createVariant({ product: p._id, color: "Locked", size: 38, quantity: 3 }, { performedBy: manager._id });
      assert.equal(createdVariant.identityLocked, true);
      assert.equal(createdVariant.imageId, null);

      const changed = await api(manager, `/product-variants/${createdVariant._id}`, "PATCH", { imageId: p.images[1]._id });
      assert.equal(changed.status, 200, JSON.stringify(changed.data));
      assert.equal(changed.data.data.variant.imageId, p.images[1]._id);
      assert.equal(changed.data.data.variant.color, "Locked"); // identity itself stayed untouched

      const foreignOnUpdate = await api(manager, `/product-variants/${createdVariant._id}`, "PATCH", { imageId: other.data.data.product.images[0]._id });
      assert.equal(foreignOnUpdate.status, 409);
      assert.equal((await Variant.findById(createdVariant._id)).imageId.toString(), p.images[1]._id);

      const cleared = await api(manager, `/product-variants/${createdVariant._id}`, "PATCH", { imageId: "" });
      assert.equal(cleared.status, 200, JSON.stringify(cleared.data));
      assert.equal(cleared.data.data.variant.imageId, null);
    } finally { restore(); }
  });

  await t.test("Deleting a referenced product image clears only the variants that referenced it", async () => {
    const restore = mockUploads();
    try {
      const created = await multipart(manager, "/products", "POST", { name: "Clear-on-delete shoe", modelCode: `VARIMG-${++sequence}` }, 2);
      const p = created.data.data.product;
      const [imgA, imgB] = p.images;

      const usesA = await catalog.createVariant({ product: p._id, color: "UsesA", size: 36 }, { performedBy: manager._id });
      const usesB = await catalog.createVariant({ product: p._id, color: "UsesB", size: 36 }, { performedBy: manager._id });
      await catalog.updateVariant(usesA._id, { imageId: imgA._id }, { performedBy: manager._id });
      await catalog.updateVariant(usesB._id, { imageId: imgB._id }, { performedBy: manager._id });

      const deletion = await api(manager, `/products/${p._id}/images/${imgA._id}`, "DELETE");
      assert.equal(deletion.status, 200, JSON.stringify(deletion.data));

      assert.equal((await Variant.findById(usesA._id)).imageId, null);
      assert.equal((await Variant.findById(usesB._id)).imageId.toString(), imgB._id);
    } finally { restore(); }
  });

  await t.test("A variant on a product with no images at all can still be created and updated with no image selected", async () => {
    const p = await newProduct();
    assert.equal(p.images.length, 0);
    const created = await api(manager, "/product-variants", "POST", { product: p._id, color: "Plain", size: 36 });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    assert.equal(created.data.data.variant.imageId, null);

    const mongoose = require("mongoose");
    const rejectedImage = await api(manager, "/product-variants", "POST", { product: p._id, color: "PlainTwo", size: 36, imageId: String(new mongoose.Types.ObjectId()) });
    assert.equal(rejectedImage.status, 409);
  });

  await t.test("Startup accepts replica sets and rejects a simulated standalone server", async () => {
    const mongoose = require("mongoose");
    const { assertTransactionsAvailable } = require("../src/config/startup");
    await assertTransactionsAvailable();
    const original = mongoose.connection.db.admin;
    mongoose.connection.db.admin = () => ({ command: async () => ({ ok: 1 }) });
    try { await assert.rejects(assertTransactionsAvailable(), /standalone/); }
    finally { mongoose.connection.db.admin = original; }
  });

  await t.test("Socket connections close on logout and reject revoked tokens", async () => {
    const WebSocket = require("ws");
    const user = await makeUser();
    const access = token(user);
    const socket = new WebSocket(`ws://127.0.0.1:${server.address().port}/socket.io/?EIO=4&transport=websocket`);
    try {
      const connected = new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error("Socket authentication timeout")), 4000);
        socket.on("message", data => {
          const value = String(data);
          if (value.startsWith("0")) socket.send(`40${JSON.stringify({ token: access })}`);
          if (value.startsWith("40")) { clearTimeout(timeout); resolve(); }
          if (value === "2") socket.send("3");
        });
      });
      await connected;
      const closed = once(socket, "close");
      assert.equal((await api(access, "/auth/logout", "POST", {})).status, 200);
      await closed;
      assert.equal((await api(access, "/auth/me")).status, 401);
    } finally { socket.terminate(); }
  });
};
