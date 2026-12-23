// src/seeds/superAdmin.seed.js
require("dotenv").config();

const mongoose = require("mongoose");
const User = require("..//src/models/user.model");
const passwordService = require("../src/utils/passwordService");

const createSuperAdmin = async () => {
  try {
    await mongoose.connect(process.env.MONGODB_URL);

    const email = process.env.SUPER_ADMIN_EMAIL;
    const password = process.env.SUPER_ADMIN_PASSWORD;

    if (!email || !password) {
      throw new Error(
        "متغيّرا SUPER_ADMIN_EMAIL و SUPER_ADMIN_PASSWORD مطلوبان",
      );
    }

    const existingSuperAdmin = await User.findOne({
      role: "superadmin",
    });

    if (existingSuperAdmin) {
      console.log("المشرف العام موجود مسبقًا");
      return;
    }

    const hashedPassword = await passwordService.hash(password);

    await User.create({
      fullName: "مشرف عام",
      email: email.toLowerCase().trim(),
      password: hashedPassword,
      role: "superadmin",
      isActive: true,
        isAccountActivated: true,

    });

    console.log("تم إنشاء المشرف العام بنجاح");
  } catch (error) {
    console.error("فشل إنشاء المشرف العام:", error.message);
  } finally {
    await mongoose.disconnect();
  }
};

createSuperAdmin();
