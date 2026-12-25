const mongoose = require("mongoose");

// ==================== User Schema ====================

const userSchema = new mongoose.Schema(
  {
    // ==================== Basic Information ====================

    tokenVersion: { type: Number, default: 0, min: 0 },
    deletedAt: { type: Date, default: null, index: true },

    // Permanent, human-readable ID badge number (e.g. "SNR-0001"), assigned
    // once at creation via the Counter model - never reassigned or reused.
    // No `default` on purpose: a sparse unique index only excludes documents
    // where the field is genuinely absent, not ones storing an explicit
    // `null` - a `default: null` would make Mongoose write that `null` on
    // every insert and collide the very first time two users lacked an ID.
    employeeId: { type: String, unique: true, sparse: true },

    // Denormalized copy of the open SessionLog's last heartbeat, kept here
    // so the roster-wide badge grid can compute presence for every employee
    // in the same query that already fetches the User list, instead of
    // joining SessionLog per employee.
    lastActivityAt: { type: Date, default: null },
    passwordChangeAttempts: { type: Number, default: 0, select: false },
    emailChangeAttempts: { type: Number, default: 0, select: false },
    fullName: {
      type: String,
      required: true,
      trim: true,
      minlength: 3,
      maxlength: 100,
    },

    email: {
      type: String,
      required: true,
      unique: true,
      index: true,
      lowercase: true,
      trim: true,
    },

    phone: {
      type: String,
      trim: true,
      default: null,
    },

    // ==================== Authentication ====================

    password: {
      type: String,
      required: true,
      select: false,
    },

    role: {
      type: String,
      enum: [
        "superadmin",
        "manager",
        "saler",
        "follow-up",
      ],
      required: true,
    },

    // ==================== Profile ====================

    avatar: {
      url: {
        type: String,
        default: null,
      },

      publicId: {
        type: String,
        default: null,
      },
    },

    // ==================== Refresh Token ====================

    refreshToken: {
      type: String,
      select: false,
      default: undefined,
    },

    // ==================== Password Reset ====================

    passwordResetToken: {
      type: String,
      select: false,
      default: undefined,
    },

    passwordResetExpires: {
      type: Date,
      select: false,
      default: undefined,
    },

    // ==================== Password Change ====================

    passwordChangeCode: {
      type: String,
      select: false,
      default: undefined,
    },

    passwordChangeCodeExpires: {
      type: Date,
      select: false,
      default: undefined,
    },

    pendingPassword: {
      type: String,
      select: false,
      default: undefined,
    },

    // ==================== Email Change ====================

    pendingEmail: {
      type: String,
      select: false,
      lowercase: true,
      trim: true,
      default: undefined,
    },

    emailChangeCode: {
      type: String,
      select: false,
      default: undefined,
    },

    emailChangeCodeExpires: {
      type: Date,
      select: false,
      default: undefined,
    },

    // ==================== Account Activation ====================

    activationToken: {
      type: String,
      select: false,
      default: undefined,
    },

    activationTokenExpires: {
      type: Date,
      select: false,
      default: undefined,
    },

    isAccountActivated: {
      type: Boolean,
      default: false,
    },

    // ==================== Account Status ====================

    isActive: {
      type: Boolean,
      default: true,
    },

    lastLoginAt: {
      type: Date,
      default: null,
    },

    // ==================== Audit Information ====================

    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
  },
  {
    timestamps: true,
    optimisticConcurrency: true,
  },
);

// ==================== User Model ====================

const User = mongoose.model("User", userSchema);

module.exports = User;