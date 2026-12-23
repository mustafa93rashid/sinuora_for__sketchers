const { Server } = require("socket.io");

const User = require("../models/user.model");

const jwtService = require("../utils/jwtService");

let io;

// ==================== Allowed Socket Roles ====================

const ALLOWED_ROLES = [
        "superadmin",
        "manager",
        "saler",
        "follow-up",
];

// ==================== Get Allowed Origins ====================

const { getAllowedOrigins } = require("./origins");

// ==================== Extract Access Token From Cookie Header ====================

const extractAccessTokenFromCookieHeader = (cookieHeader) => {
  if (!cookieHeader) {
    return null;
  }

  const match = cookieHeader.match(/(?:^|;\s*)accessToken=([^;]+)/);

  return match ? decodeURIComponent(match[1]) : null;
};

// ==================== Extract Socket Token ====================

const extractSocketToken = (socket) => {
  const authToken = socket.handshake.auth?.token;

  if (authToken) {
    return authToken;
  }

  const authorizationHeader = socket.handshake.headers?.authorization;

  if (authorizationHeader) {
    const bearerMatch = authorizationHeader.match(/^Bearer\s+(.+)$/i);

    if (bearerMatch) {
      return bearerMatch[1].trim() || null;
    }
  }

  return extractAccessTokenFromCookieHeader(socket.handshake.headers?.cookie);
};

// ==================== Initialize Socket Server ====================

const initializeSocket = (httpServer) => {
  if (io) {
    return io;
  }

  io = new Server(httpServer, {
    cors: {
      origin: getAllowedOrigins(),
      credentials: true,
      methods: ["GET", "POST"],
    },

    allowRequest: (req, callback) => callback(null, !req.headers.origin || getAllowedOrigins().includes(req.headers.origin)),
    transports: ["websocket", "polling"],

    pingTimeout: 20000,

    pingInterval: 25000,
  });

  // ==================== Authenticate Socket Connection ====================

  io.use(async (socket, next) => {
    try {
      const accessToken = extractSocketToken(socket);

      if (!accessToken) {
        return next(new Error("رمز المصادقة مطلوب"));
      }

      let decodedToken;

      try {
        decodedToken = jwtService.verifyAccessToken(accessToken);
      } catch (error) {
        return next(
          new Error(
            error.name === "TokenExpiredError"
              ? "انتهت صلاحية رمز المصادقة"
              : "رمز المصادقة غير صالح",
          ),
        );
      }

      if (!decodedToken?.id) {
        return next(new Error("بيانات رمز المصادقة غير صالحة"));
      }

      const user = await User.findById(decodedToken.id)
        .select("_id role isActive isAccountActivated deletedAt tokenVersion")
        .lean();

      if (!user || user.deletedAt || decodedToken.ver !== (user.tokenVersion ?? 0)) {
        return next(new Error("المستخدم المصادق عليه غير موجود"));
      }

      if (!user.isAccountActivated) {
        return next(new Error("لم يتم تفعيل حساب المستخدم"));
      }

      if (!user.isActive) {
        return next(new Error("حساب المستخدم غير نشط"));
      }

      if (!ALLOWED_ROLES.includes(user.role)) {
        return next(new Error("دور المستخدم غير مخوّل"));
      }

      socket.user = {
        id: user._id.toString(),
        role: user.role,
        tokenVersion: user.tokenVersion ?? 0,
        expiresAt: decodedToken.exp * 1000,
      };

      return next();
    } catch (error) {
      return next(new Error("فشلت مصادقة الاتصال المباشر"));
    }
  });

  // ==================== Handle Socket Connection ====================

  io.on("connection", (socket) => {
    const expireTimer = setTimeout(() => socket.disconnect(true), Math.min(2147483647, Math.max(0, socket.user.expiresAt - Date.now())));
    expireTimer.unref();
    let checking = false;
    const sessionTimer = setInterval(async () => {
      if (checking) return;
      checking = true;
      try {
        const user = await User.findById(socket.user.id).select("role isActive isAccountActivated deletedAt tokenVersion").lean();
        if (!user || user.deletedAt || !user.isActive || !user.isAccountActivated || user.role !== socket.user.role ||
            (user.tokenVersion ?? 0) !== socket.user.tokenVersion || Date.now() >= socket.user.expiresAt) socket.disconnect(true);
      } catch { socket.disconnect(true); }
      finally { checking = false; }
    }, 5000);
    sessionTimer.unref();
    socket.once("disconnect", () => { clearTimeout(expireTimer); clearInterval(sessionTimer); });
    const userRoom = `user:${socket.user.id}`;

    const roleRoom = `role:${socket.user.role}`;

    socket.join(userRoom);

    socket.join(roleRoom);

    socket.emit("socket:connected", {
      success: true,
      message: "تم الاتصال بنجاح",
      data: {
        socketId: socket.id,
        userId: socket.user.id,
        role: socket.user.role,
      },
    });

    socket.on("disconnect", (reason) => {
      console.log(`Socket disconnected: ${socket.id} - ${reason}`);
    });

    socket.on("error", (error) => {
      console.error(`Socket error: ${socket.id}`, error);
    });
  });

  return io;
};

// ==================== Get Socket Server ====================

const getIO = () => {
  if (!io) {
    throw new Error("لم يتم تهيئة Socket.IO");
  }

  return io;
};

// ==================== Emit To User ====================

const emitToUser = (userId, eventName, payload) => {
  if (!userId || !eventName) {
    throw new Error("معرّف المستخدم واسم الحدث مطلوبان");
  }

  getIO().to(`user:${userId}`).emit(eventName, payload);
};

// ==================== Emit To Role ====================

const emitToRole = (role, eventName, payload) => {
  if (!ALLOWED_ROLES.includes(role)) {
    throw new Error("دور الإشعار غير صالح");
  }

  if (!eventName) {
    throw new Error("اسم الحدث مطلوب");
  }

  getIO().to(`role:${role}`).emit(eventName, payload);
};

// ==================== Emit To Multiple Roles ====================

const emitToRoles = (roles, eventName, payload) => {
  if (!Array.isArray(roles) || roles.length === 0) {
    throw new Error("مطلوب دور واحد على الأقل");
  }

  if (!eventName) {
    throw new Error("اسم الحدث مطلوب");
  }

  const validRoles = [
    ...new Set(roles.filter((role) => ALLOWED_ROLES.includes(role))),
  ];

  if (validRoles.length === 0) {
    throw new Error("لم يتم تقديم أي دور إشعار صالح");
  }

  const roleRooms = validRoles.map((role) => `role:${role}`);

  getIO().to(roleRooms).emit(eventName, payload);
};

// ==================== Exports ====================

const disconnectUser = userId => { if (io) io.in(`user:${userId}`).disconnectSockets(true); };

module.exports = {
  disconnectUser,
  initializeSocket,
  getIO,
  emitToUser,
  emitToRole,
  emitToRoles,
};
