const User = require("../models/user.model");
const SessionLog = require("../models/sessionLog.model");
const orderHelper = require("./order.helper");
const sessionHelper = require("./session.helper");

// ==================== User Activity Helper ====================
// Backs the Team Members (/users) page's activity modal - a member's real
// login/logout/session history and live presence, never sales figures
// (those stay in the Overview dashboard's separate Employee Performance
// section, untouched by this helper). Management-only (superadmin/manager,
// same isAdmin gate used across the app) - the Backend route this is
// called from enforces that independently too (defense in depth).

class UserActivityHelper {
  // ==================== Session Row ====================
  // Pure - unit-testable without a database. Wall-clock duration (loginAt
  // -> logoutAt/now) is a separate figure from activeDurationSeconds (only
  // ever grown by a real heartbeat, see session.helper.js's own comment).

  buildSessionRow = (session, now = new Date()) => {
    const ongoing = session.logoutAt === null;
    const endedAt = ongoing ? now : session.logoutAt;
    return {
      loginAt: session.loginAt,
      logoutAt: session.logoutAt,
      reason: session.logoutReason,
      ongoing,
      durationSeconds: Math.max(
        0,
        Math.round((endedAt.getTime() - session.loginAt.getTime()) / 1000),
      ),
      activeDurationSeconds: Math.round(session.activeDurationSeconds ?? 0),
    };
  };

  // ==================== Session Detail ====================

  getUserSessionDetail = async (viewer, targetUserId) => {
    if (!orderHelper.isAdmin(viewer)) return null;

    const target = await User.findOne({ _id: targetUserId, deletedAt: null })
      .select("fullName avatar employeeId lastActivityAt")
      .lean();
    if (!target) return null;

    await sessionHelper.lazyExpireOpenSession(targetUserId);

    const recentSessions = await SessionLog.find({ user: targetUserId })
      .sort({ loginAt: -1 })
      .limit(10)
      .lean();

    const now = new Date();
    const rows = recentSessions.map((session) => this.buildSessionRow(session, now));
    const currentSession = rows.find((row) => row.ongoing) ?? null;
    const lastSession = rows.find((row) => !row.ongoing) ?? null;
    const lastClosed = recentSessions.find((session) => session.logoutAt !== null) ?? null;

    return {
      employeeId: target.employeeId ?? null,
      fullName: target.fullName,
      avatar: target.avatar?.url || null,
      presence: sessionHelper.presenceFor(target._id, target.lastActivityAt),
      lastLogin: recentSessions[0] ? { at: recentSessions[0].loginAt } : null,
      lastLogout: lastClosed
        ? { at: lastClosed.logoutAt, reason: lastClosed.logoutReason }
        : null,
      currentSession,
      lastSession,
      activeWorkingTimeSeconds:
        (currentSession ?? lastSession)?.activeDurationSeconds ?? 0,
      recentSessions: rows,
    };
  };
}

module.exports = new UserActivityHelper();
