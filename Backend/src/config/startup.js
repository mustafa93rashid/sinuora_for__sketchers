const mongoose = require("mongoose");
const { getAllowedOrigins } = require("./origins");
const { getDashboardUrl } = require("./frontend");
const validateConfiguration = () => {
  const required = ["MONGODB_URL", "JWT_SECRET_KEY", "REFRESH_JWT_SECRET_KEY", "EMAIL_HOST", "EMAIL_PORT", "EMAIL_USER", "EMAIL_PASSWORD", "CLOUDINARY_CLOUD_NAME", "CLOUDINARY_API_KEY", "CLOUDINARY_API_SECRET"];
  const missing = required.filter(name => !process.env[name]);
  if (missing.length) throw new Error(`تهيئة مفقودة: ${missing.join(", ")}`);
  if (!getDashboardUrl()) throw new Error("يجب تعيين DASHBOARD_URL أو FRONTEND_URL (يُقبل أيضًا DASHBOARD_URL_LOCAL في بيئة التطوير)");
  if (!/^mongodb(?:\+srv)?:\/\//.test(process.env.MONGODB_URL)) throw new Error("مخطط رابط MongoDB غير صالح");
  if (process.env.JWT_SECRET_KEY.length < 32 || process.env.REFRESH_JWT_SECRET_KEY.length < 32 || process.env.JWT_SECRET_KEY === process.env.REFRESH_JWT_SECRET_KEY) throw new Error("يجب أن تكون أسرار JWT مختلفة عن بعضها ولا تقل عن 32 حرفًا");
  for (const key of ["JWT_ACCESS_EXPIRES_IN", "JWT_REFRESH_EXPIRES_IN"]) {
    if (process.env[key] && !/^[1-9]\d*(s|m|h|d)$/.test(process.env[key])) throw new Error(`${key} يجب أن تكون مدة مثل 15m أو 7d`);
  }
  const port = Number(process.env.EMAIL_PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("قيمة EMAIL_PORT غير صالحة");
  if (process.env.EMAIL_SECURE && !["true", "false"].includes(process.env.EMAIL_SECURE)) throw new Error("يجب أن تكون قيمة EMAIL_SECURE true أو false");
  const hops = Number(process.env.TRUST_PROXY_HOPS || 0);
  if (!Number.isInteger(hops) || hops < 0 || hops > 5) throw new Error("قيمة TRUST_PROXY_HOPS غير صالحة");
  const origins = getAllowedOrigins();
  for (const origin of origins) {
    if (!/^https?:\/\//.test(origin)) throw new Error("يجب أن تستخدم مصادر الواجهة الأمامية HTTP أو HTTPS");
  }
};
const assertTransactionsAvailable = async () => {
  const hello = await mongoose.connection.db.admin().command({ hello: 1 });
  if (!hello.setName && hello.msg !== "isdbgrid") throw new Error("يجب أن يكون MongoDB مجموعة نسخ متماثلة (replica set) أو عنقودًا مجزّأً؛ الوضع المستقل (standalone) لا يدعم المعاملات (transactions) المطلوبة");
};
const initializeDatabase = async () => {
  await assertTransactionsAvailable();
  const models = ["user", "product", "productVariant", "order", "orderReturn", "orderStatusHistory", "inventoryTransaction", "maintenanceJob", "incomingBatch", "incomingBatchHistory", "counter", "sessionLog"];
  for (const name of models) {
    try {
      await require(`../models/${name}.model`).createIndexes();
    } catch (error) {
      // Narrowly scoped, temporary tolerance for exactly one known,
      // understood transition: productVariant's sku_1 index, pre-dating
      // this feature as sparse, which `npm run migrate:variant-skus`
      // replaces with the required non-sparse unique one. A sparse unique
      // index still rejects any real duplicate sku - it only tolerates
      // multiple variants with none at all - so this is not a silent
      // weakening of the uniqueness guarantee, just a temporarily looser
      // one until the migration runs. This must NOT become a blanket
      // "ignore index conflicts" - every other model, and any conflict on
      // productVariant that isn't this specific known index, still throws
      // and fails startup, exactly as before.
      const isKnownSkuIndexTransition =
        name === "productVariant" &&
        (error.code === 85 || error.code === 86) &&
        /\bsku_1\b/.test(error.message || "");

      if (isKnownSkuIndexTransition) {
        console.warn(`تحذير: الفهرس sku_1 لصنف المنتج ما زال بالتهيئة القديمة (sparse)؛ شغّل "npm run migrate:variant-skus" لاستكمال الترحيل (${error.message})`);
      } else {
        throw error;
      }
    }
  }
  const { Guard } = require("../helpers/userAdmin.helper");
  await Guard.init();
};
module.exports = { validateConfiguration, assertTransactionsAvailable, initializeDatabase };
