import { api } from "./api";

// ==================== Activity Heartbeat ====================
// Tracks genuine interaction (not just an open tab) and sends a throttled
// "I'm active" ping to the Backend, which is the only real activity signal
// behind the Online/Idle/Offline presence shown on the Employee ID Badge -
// never a timer that fires on its own regardless of what the user is doing.
//
// Real DOM activity updates `lastInteractionAt` locally (cheap, no network
// traffic). A repeating tick, every HEARTBEAT_INTERVAL_MS, only sends a
// request when the tab is visible AND an interaction happened within that
// same window - a tick with nothing to report is skipped entirely, which is
// exactly what lets the Backend's idle threshold reflect real inactivity.

export const HEARTBEAT_INTERVAL_MS = 60_000;

const INTERACTION_EVENTS = [
  "mousemove",
  "keydown",
  "scroll",
  "touchstart",
] as const;

// Pure - the actual send/skip decision, unit-testable without timers or a
// real DOM.
export function shouldSendHeartbeat({
  visible,
  lastInteractionAt,
  now,
  intervalMs = HEARTBEAT_INTERVAL_MS,
}: {
  visible: boolean;
  lastInteractionAt: number | null;
  now: number;
  intervalMs?: number;
}): boolean {
  if (!visible || lastInteractionAt === null) return false;
  return now - lastInteractionAt <= intervalMs;
}

export function startHeartbeat(): () => void {
  let lastInteractionAt: number | null = Date.now();
  const onInteraction = () => {
    lastInteractionAt = Date.now();
  };
  INTERACTION_EVENTS.forEach((event) =>
    window.addEventListener(event, onInteraction, { passive: true }),
  );

  const tick = () => {
    if (
      shouldSendHeartbeat({
        visible: document.visibilityState === "visible",
        lastInteractionAt,
        now: Date.now(),
      })
    ) {
      // Best-effort - a failed heartbeat just means this tick's activity
      // isn't recorded; it must never surface as a user-facing error.
      void api("/auth/heartbeat", { method: "POST" }).catch(() => {});
    }
  };
  const timer = window.setInterval(tick, HEARTBEAT_INTERVAL_MS);
  tick();

  return () => {
    window.clearInterval(timer);
    INTERACTION_EVENTS.forEach((event) =>
      window.removeEventListener(event, onInteraction),
    );
  };
}
