const mongoose = require("mongoose");

// ==================== Session Log Schema ====================
// One document per real login - written only from actual auth events
// (login/logout/password-change/reset/heartbeat/lazy-expiry), never
// backfilled or synthesized. loginAt/logoutAt give wall-clock session
// duration; activeDurationSeconds (accumulated by the heartbeat) gives
// genuinely-active working time, a separate figure from the former.

const sessionLogSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },

    loginAt: { type: Date, required: true },

    logoutAt: { type: Date, default: null },

    lastActivityAt: { type: Date, required: true },

    activeDurationSeconds: { type: Number, default: 0, min: 0 },

    logoutReason: {
      type: String,
      enum: ["manual", "superseded", "expired"],
      default: null,
    },
  },
  { timestamps: true },
);

sessionLogSchema.index({ user: 1, loginAt: -1 });
sessionLogSchema.index({ user: 1, logoutAt: 1 });

const SessionLog = mongoose.model("SessionLog", sessionLogSchema);

module.exports = SessionLog;
