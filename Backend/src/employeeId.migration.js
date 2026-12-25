// src/employeeId.migration.js
require("dotenv").config();

const mongoose = require("mongoose");
const User = require("./models/user.model");
const Counter = require("./models/counter.model");
const { formatEmployeeId } = require("./helpers/session.helper");

const EMPLOYEE_ID_PATTERN = /^SNR-(\d{4,})$/;

// ==================== Backfill Employee IDs ====================
// Safe to run any number of times: a user that already has an employeeId
// is left completely untouched. Assigns "SNR-0001", "SNR-0002", ... to
// every user missing one, in createdAt order (oldest first), then syncs
// the Counter so new hires created afterwards continue the same sequence
// instead of colliding with it.

const backfillEmployeeIds = async ({ log = console.log } = {}) => {
  const alreadyAssigned = await User.find({ employeeId: { $ne: null } })
    .select("employeeId")
    .lean();

  const maxAssigned = alreadyAssigned.reduce((max, user) => {
    const match = EMPLOYEE_ID_PATTERN.exec(user.employeeId || "");
    return match ? Math.max(max, Number(match[1])) : max;
  }, 0);

  await Counter.findOneAndUpdate(
    { _id: "employeeId" },
    { $max: { seq: maxAssigned } },
    { upsert: true },
  );

  const pending = await User.find({ employeeId: null })
    .sort({ createdAt: 1, _id: 1 })
    .select("_id fullName createdAt");

  let assigned = 0;

  for (const user of pending) {
    const counter = await Counter.findOneAndUpdate(
      { _id: "employeeId" },
      { $inc: { seq: 1 } },
      { upsert: true, returnDocument: "after" },
    );
    user.employeeId = formatEmployeeId(counter.seq);
    await user.save();
    assigned++;
    log(`تم تعيين الرقم الوظيفي ${user.employeeId} للموظف ${user.fullName}`);
  }

  log(
    `اكتمل ترحيل الأرقام الوظيفية: تم تعيين ${assigned} رقم جديد، ${alreadyAssigned.length} كان لديهم رقم مسبقًا`,
  );

  return { assigned, alreadyAssigned: alreadyAssigned.length };
};

module.exports = { backfillEmployeeIds };

if (require.main === module) {
  (async () => {
    try {
      await mongoose.connect(process.env.MONGODB_URL);
      const result = await backfillEmployeeIds();
      console.log("نتيجة الترحيل:", result);
    } catch (error) {
      console.error("فشل ترحيل الأرقام الوظيفية:", error.message);
      process.exitCode = 1;
    } finally {
      await mongoose.disconnect();
    }
  })();
}
