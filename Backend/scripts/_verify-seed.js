const mongoose = require("mongoose");
const User = require("../src/models/user.model");
const Product = require("../src/models/product.model");
const Variant = require("../src/models/productVariant.model");
const Order = require("../src/models/order.model");
const passwordService = require("../src/utils/passwordService");

async function main() {
  await mongoose.connect("mongodb://127.0.0.1:56908/sfs_verify?replicaSet=sfsVerify", {
    serverSelectionTimeoutMS: 20000,
  });
  for (const model of [User, Product, Variant, Order]) {
    await model.init();
    await model.createIndexes();
  }

  const admin = await User.create({
    fullName: "مشرف التحقق",
    email: "verify@scratch.local",
    password: await passwordService.hash("VerifyPass123!"),
    role: "superadmin",
    isActive: true,
    isAccountActivated: true,
  });

  const product = await Product.create({
    name: "حذاء رياضي",
    modelCode: "VER-1",
    createdBy: admin._id,
  });
  const variants = [];
  for (let i = 0; i < 4; i++) {
    variants.push(
      await Variant.create({
        product: product._id,
        color: `لون-${i}`,
        size: 40,
        sku: `VER-SKU-${i}`,
        stockQuantity: 10,
      }),
    );
  }

  const item = (variant, idx) => ({
    product: product._id,
    variant: variant._id,
    quantity: 1,
    unitPrice: 25000,
    totalPrice: 25000,
    physicalReservedQuantity: 1,
    productSnapshot: {
      name: `حذاء رياضي ${idx}`,
      color: variant.color,
      size: 40,
    },
  });

  const baseOrder = (overrides) => ({
    orderNumber: overrides.orderNumber,
    customer: overrides.customer,
    items: overrides.items,
    status: "New",
    subtotal: overrides.items.reduce((s, i) => s + i.totalPrice, 0),
    deliveryFee: 0,
    discount: 0,
    totalAmount: overrides.items.reduce((s, i) => s + i.totalPrice, 0),
    createdBy: admin._id,
    notes: "",
  });

  await Order.create(
    baseOrder({
      orderNumber: "VER-1001",
      customer: {
        name: "سارة أحمد",
        phone: "+9647701234567",
        secondaryPhone: "+9647709876543",
        instagramUsername: "sara.shop",
        governorate: "بغداد",
        city: "الكرخ",
      },
      items: [item(variants[0], 1)],
    }),
  );

  await Order.create(
    baseOrder({
      orderNumber: "VER-1002",
      customer: {
        name: "محمد علي",
        phone: "+9647801112233",
        governorate: "البصرة",
      },
      items: [item(variants[1], 2), item(variants[2], 3), item(variants[3], 4), item(variants[0], 5)],
    }),
  );

  await Order.create(
    baseOrder({
      orderNumber: "VER-1003",
      customer: {
        name: "نور حسين",
        instagramUsername: "@noor.h",
        governorate: "أربيل",
      },
      items: [item(variants[2], 6)],
    }),
  );

  console.log("seed complete");
  await mongoose.disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
