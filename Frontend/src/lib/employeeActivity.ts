import type { Presence, SessionEndReason } from "./types";

// ==================== Presence Labels ====================

export const PRESENCE_LABEL: Record<Presence, string> = {
  online: "متصل الآن",
  idle: "خامل",
  offline: "غير متصل",
};

// ==================== Session End Reason Labels ====================

export const SESSION_END_REASON_LABEL: Record<SessionEndReason, string> = {
  manual: "تسجيل خروج يدوي",
  superseded: "استُبدلت بجلسة جديدة",
  expired: "انتهت بسبب عدم النشاط",
};

// ==================== Duration Formatting ====================
// Pure, locale-specific (Arabic) formatting for a duration already computed
// server-side (session wall-clock duration or active working time) - never
// recomputes or guesses the duration itself.

export function formatDuration(totalSeconds: number): string {
  const seconds = Math.max(0, Math.round(totalSeconds));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (hours > 0) return `${hours} س ${minutes} د`;
  if (minutes > 0) return `${minutes} د`;
  return "أقل من دقيقة";
}
