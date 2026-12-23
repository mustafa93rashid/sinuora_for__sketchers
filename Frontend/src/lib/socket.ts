import { io, type Socket } from "socket.io-client";

// ==================== Socket.IO Client ====================
// Connects same-origin (matching `api.ts`'s own relative `VITE_API_BASE_URL`
// convention) with `withCredentials: true` so the browser sends the same
// httpOnly `accessToken` cookie the Backend's socket auth middleware
// already reads (config/socket.js extractSocketToken ->
// extractAccessTokenFromCookieHeader) - no token ever needs to be read or
// held in Frontend JS. `autoConnect: false` so a single shared instance
// can be created once and connected/disconnected by whoever actually
// needs it (NotificationCenter), rather than connecting at import time
// for every page, including the public login screen.

let socket: Socket | null = null;

export function getSocket(): Socket {
  socket ??= io({
    withCredentials: true,
    autoConnect: false,
    transports: ["websocket", "polling"],
  });

  return socket;
}
