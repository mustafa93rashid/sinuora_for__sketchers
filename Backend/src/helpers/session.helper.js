const crypto = require("node:crypto");
const jwt = require("../utils/jwtService");
const hashToken = token => crypto.createHash("sha256").update(token).digest("hex");
const versionFilter = version => version === 0
  ? { $or: [{ tokenVersion: 0 }, { tokenVersion: { $exists: false } }] }
  : { tokenVersion: version };
const tokensFor = user => {
  const payload = { id: String(user._id), role: user.role, ver: user.tokenVersion ?? 0 };
  return { accessToken: jwt.generateAccessToken(payload), refreshToken: jwt.generateRefreshToken(payload) };
};
const disconnectUser = id => require("../config/socket").disconnectUser(id);
const sensitiveUnset = {
  refreshToken: 1, passwordResetToken: 1, passwordResetExpires: 1,
  passwordChangeCode: 1, passwordChangeCodeExpires: 1, passwordChangeAttempts: 1,
  pendingEmail: 1, emailChangeCode: 1, emailChangeCodeExpires: 1, emailChangeAttempts: 1,
};

// ==================== Activity Heartbeat / Session History ====================
// Session duration (loginAt -> logoutAt/now) is pure wall clock. Active
// working time (activeDurationSeconds) only grows while the heartbeat
// actually fires - the Frontend only sends one when the tab is visible AND
// the user genuinely interacted within the last HEARTBEAT_INTERVAL_SECONDS,
// so a gap always means real inactivity, never a fabricated number.

const HEARTBEAT_INTERVAL_SECONDS = 60;

// Two missed heartbeat cycles - tolerant of one delayed/dropped beat while
// still reflecting genuine inactivity within a couple of minutes.
const IDLE_THRESHOLD_SECONDS = 120;

// ==================== Duration String Parsing ====================
// Mirrors the limited "<number><s|m|h|d>" format this codebase's own
// JWT_*_EXPIRES_IN env vars already use (see jwtService.js/.env.example) -
// not a general-purpose parser, just enough to turn that same config value
// into a millisecond TTL for the lazy-expiry check below.

const DURATION_UNIT_MS = { s: 1000, m: 60000, h: 3600000, d: 86400000 };

const parseDurationMs = (value) => {
  if (typeof value === "number") return value;
  const match = /^(\d+)(s|m|h|d)$/.exec(String(value).trim());
  if (!match) throw new Error(`صيغة مدة غير صالحة: ${value}`);
  return Number(match[1]) * DURATION_UNIT_MS[match[2]];
};

const refreshTokenTtlMs = () =>
  parseDurationMs(process.env.JWT_REFRESH_EXPIRES_IN || "7d");

// ==================== Employee ID Generation ====================

const formatEmployeeId = (seq) => `SNR-${String(seq).padStart(4, "0")}`;

const nextEmployeeId = async () => {
  const Counter = require("../models/counter.model");
  const counter = await Counter.findOneAndUpdate(
    { _id: "employeeId" },
    { $inc: { seq: 1 } },
    { upsert: true, returnDocument: "after" },
  );
  return formatEmployeeId(counter.seq);
};

// ==================== Session Lifecycle ====================

const openSession = async (userId, at = new Date()) => {
  const SessionLog = require("../models/sessionLog.model");
  await SessionLog.create({ user: userId, loginAt: at, lastActivityAt: at });
};

const closeOpenSession = async (userId, reason, at = new Date()) => {
  const SessionLog = require("../models/sessionLog.model");
  await SessionLog.updateOne(
    { user: userId, logoutAt: null },
    { $set: { logoutAt: at, logoutReason: reason } },
  );
};

// ==================== Heartbeat ====================
// A single atomic pipeline update: capping each tick's contribution at
// HEARTBEAT_INTERVAL_SECONDS means one slow/late beat can't inflate active
// time, while a real gap (tab backgrounded, machine asleep, genuinely idle)
// contributes nothing - the bounded-tick approach standard web-analytics
// engagement-time tracking already uses.

const activeContributionSeconds = (gapMs) =>
  Math.max(0, Math.min(gapMs / 1000, HEARTBEAT_INTERVAL_SECONDS));

const recordHeartbeat = async (userId, at = new Date()) => {
  const SessionLog = require("../models/sessionLog.model");
  const User = require("../models/user.model");
  await SessionLog.updateOne(
    { user: userId, logoutAt: null },
    [{
      $set: {
        activeDurationSeconds: {
          $add: ["$activeDurationSeconds",
            { $min: [
              { $max: [{ $divide: [{ $subtract: [at, "$lastActivityAt"] }, 1000] }, 0] },
              HEARTBEAT_INTERVAL_SECONDS,
            ] },
          ],
        },
        lastActivityAt: at,
      },
    }],
    { updatePipeline: true },
  );
  await User.updateOne({ _id: userId }, { $set: { lastActivityAt: at } });
};

// ==================== Lazy Expiry ====================
// There is no background job runner in this codebase, so an abandoned open
// session (app closed without logout) is only ever discovered when read -
// here, when an admin opens that employee's activity modal. Closed purely
// from the session's own recorded lastActivityAt plus the server's own
// configured refresh-token TTL, never a guess.

const lazyExpireOpenSession = async (userId) => {
  const SessionLog = require("../models/sessionLog.model");
  const open = await SessionLog.findOne({ user: userId, logoutAt: null });
  if (!open) return;
  if (isUserOnline(userId)) return;
  const expiresAt = new Date(open.lastActivityAt.getTime() + refreshTokenTtlMs());
  if (expiresAt >= new Date()) return;
  await SessionLog.updateOne(
    { _id: open._id, logoutAt: null },
    { $set: { logoutAt: expiresAt, logoutReason: "expired" } },
  );
};

// ==================== Presence ====================

const isUserOnline = (userId) => {
  try {
    const { getIO } = require("../config/socket");
    return (getIO().sockets.adapter.rooms.get(`user:${userId}`)?.size ?? 0) > 0;
  } catch {
    return false;
  }
};

// Pure - takes already-known inputs so it's unit-testable without a socket
// server or a database.
const derivePresence = ({ online, lastActivityAt, now = new Date() }) => {
  if (!online) return "offline";
  if (!lastActivityAt) return "idle";
  const idleSeconds = (now.getTime() - new Date(lastActivityAt).getTime()) / 1000;
  return idleSeconds > IDLE_THRESHOLD_SECONDS ? "idle" : "online";
};

const presenceFor = (userId, lastActivityAt) =>
  derivePresence({ online: isUserOnline(userId), lastActivityAt });

module.exports = {
  hashToken, versionFilter, tokensFor, disconnectUser, sensitiveUnset,
  HEARTBEAT_INTERVAL_SECONDS, IDLE_THRESHOLD_SECONDS,
  parseDurationMs, refreshTokenTtlMs,
  formatEmployeeId, nextEmployeeId,
  openSession, closeOpenSession,
  activeContributionSeconds, recordHeartbeat,
  lazyExpireOpenSession,
  isUserOnline, derivePresence, presenceFor,
};
