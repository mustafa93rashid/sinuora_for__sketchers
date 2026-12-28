const mongoose = require("mongoose");
const Order = require("../src/models/order.model");
const User = require("../src/models/user.model");
const { OrderIssue } = require("../src/models/orderIssue.model");

async function main() {
  await mongoose.connect("mongodb://127.0.0.1:56908/sfs_verify?replicaSet=sfsVerify", {
    serverSelectionTimeoutMS: 20000,
  });
  await OrderIssue.init();
  await OrderIssue.createIndexes();

  const admin = await User.findOne({ role: "superadmin" });
  const order1001 = await Order.findOne({ orderNumber: "VER-1001" });
  const order1002 = await Order.findOne({ orderNumber: "VER-1002" });
  const order1003 = await Order.findOne({ orderNumber: "VER-1003" });

  await OrderIssue.create({
    order: order1001._id,
    issueNumber: "ISS-1001-1",
    type: "COURIER_ISSUE",
    description: "تأخر المندوب عن الموعد المحدد للتسليم",
    priority: "urgent",
    status: "open",
    source: "alwaseet",
    sourceType: "automatic",
  });
  await OrderIssue.create({
    order: order1001._id,
    issueNumber: "ISS-1001-2",
    type: "CUSTOMER_COMPLAINT",
    description: "طلبت الزبونة توضيح موعد التسليم البديل",
    priority: "normal",
    status: "resolved",
    source: "internal",
    sourceType: "manual",
    createdBy: admin._id,
    resolvedBy: admin._id,
    resolvedAt: new Date(),
    resolution: "تم التواصل مع الزبونة وتحديد موعد جديد",
  });

  await OrderIssue.create({
    order: order1002._id,
    issueNumber: "ISS-1002-1",
    type: "SIZE_ISSUE",
    description: "الزبون يطلب استبدال المقاس",
    priority: "normal",
    status: "open",
    source: "internal",
    sourceType: "manual",
    createdBy: admin._id,
  });

  await OrderIssue.create({
    order: order1003._id,
    issueNumber: "ISS-1003-1",
    type: "OTHER",
    description: "استفسار الزبونة عن حالة الطلب",
    priority: "normal",
    status: "resolved",
    source: "internal",
    sourceType: "manual",
    createdBy: admin._id,
    resolvedBy: admin._id,
    resolvedAt: new Date(),
    resolution: "تم الرد على الزبونة عبر إنستغرام",
  });

  console.log("issue seed complete");
  await mongoose.disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
