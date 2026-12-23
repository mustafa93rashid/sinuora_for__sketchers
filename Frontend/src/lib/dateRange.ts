// Baghdad-timezone date range utilities for the Orders page's date range
// picker. Iraq has used a single UTC+3 offset with no daylight saving since
// 2008, so every boundary below can be computed with a fixed "+03:00"
// instead of needing a timezone database.
export const BAGHDAD_TZ = "Asia/Baghdad";
export const BAGHDAD_OFFSET = "+03:00";
export const BAGHDAD_TIMEZONE_NOTE = "جميع التواريخ حسب توقيت بغداد.";
export type RangePreset =
  | "today"
  | "yesterday"
  | "today_and_yesterday"
  | "last_7_days"
  | "last_30_days"
  | "this_month"
  | "all_time"
  | "custom";
export interface RangePresetOption {
  value: RangePreset;
  label: string;
}
// Order matters: this is the picker's display order (shared, exact order,
// across every page that uses it - Orders and the Overview dashboard).
export const RANGE_PRESETS: RangePresetOption[] = [
  { value: "today", label: "اليوم" },
  { value: "yesterday", label: "أمس" },
  { value: "today_and_yesterday", label: "اليوم وأمس" },
  { value: "last_7_days", label: "آخر 7 أيام" },
  { value: "last_30_days", label: "آخر 30 يوماً" },
  { value: "this_month", label: "هذا الشهر" },
  { value: "all_time", label: "الحد الأقصى" },
  { value: "custom", label: "فترة مخصصة" },
];
export const presetLabel = (preset: RangePreset) =>
  RANGE_PRESETS.find((p) => p.value === preset)?.label ?? "";
// Inclusive Baghdad calendar-day bounds; null means unbounded (All Time).
export interface DateBounds {
  start: string | null;
  end: string | null;
}
// A resolved picker selection - the preset itself plus the exact bounds it
// resolved to (only meaningful on its own for "custom"; every other preset
// re-resolves its bounds dynamically against "today" on each read instead
// of trusting a possibly-stale stored start/end - see resolvePreset below
// and readStoredDateRange).
export interface DateRangeValue extends DateBounds {
  preset: RangePreset;
}
// ==================== Baghdad Calendar Day Helpers ====================
// All of these operate on plain "YYYY-MM-DD" strings representing a Baghdad
// calendar day - never a UTC one - so day arithmetic can't drift across the
// UTC/Baghdad boundary near midnight.
export function baghdadToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: BAGHDAD_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}
export function addDays(value: string, delta: number): string {
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  date.setUTCDate(date.getUTCDate() + delta);
  return date.toISOString().slice(0, 10);
}
export function isValidDateString(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}
export const compareDateStrings = (a: string, b: string) =>
  a < b ? -1 : a > b ? 1 : 0;
export const isFutureDate = (value: string, today = baghdadToday()) =>
  compareDateStrings(value, today) > 0;
// ==================== Resolve A Preset Into Bounds ====================
export function resolvePreset(
  preset: RangePreset,
  custom?: { start: string | null; end: string | null },
): DateBounds {
  const today = baghdadToday();
  switch (preset) {
    case "today":
      return { start: today, end: today };
    case "yesterday":
      return { start: addDays(today, -1), end: addDays(today, -1) };
    case "today_and_yesterday":
      return { start: addDays(today, -1), end: today };
    case "last_7_days":
      return { start: addDays(today, -6), end: today };
    case "last_30_days":
      return { start: addDays(today, -29), end: today };
    case "this_month":
      return { start: `${today.slice(0, 7)}-01`, end: today };
    case "all_time":
      return { start: null, end: null };
    case "custom":
      return { start: custom?.start ?? today, end: custom?.end ?? today };
  }
}
// ==================== Convert To API Boundaries ====================
// `end` is treated as an EXCLUSIVE next-day boundary on the wire, so a
// single selected day can't miss orders created in its last millisecond.
export function baghdadBoundaryUTC(
  value: string,
  exclusiveNextDay = false,
): string {
  const day = exclusiveNextDay ? addDays(value, 1) : value;
  return new Date(`${day}T00:00:00${BAGHDAD_OFFSET}`).toISOString();
}
export function toApiDateRange(bounds: DateBounds): {
  dateFrom?: string;
  dateTo?: string;
} {
  return {
    dateFrom: bounds.start ? baghdadBoundaryUTC(bounds.start) : undefined,
    dateTo: bounds.end ? baghdadBoundaryUTC(bounds.end, true) : undefined,
  };
}
// ==================== Chart-Safe Range ====================
// The Overview dashboard's daily sales chart needs one labeled bar per day,
// which "All Time" (unbounded start/end) can't provide - and the Backend's
// own dashboard.helper.getDateRange already refuses any explicit from/to
// spanning more than 366 days (a deliberate full-collection-scan guard).
// Every other Overview section (KPI cards, governorate map, employee
// performance) reads All Time as genuinely unbounded; only the day-bucketed
// chart (and the best-selling lists computed alongside it in the same
// request) falls back to the most recent 366 days - the same ceiling the
// Backend already enforces everywhere, not a new arbitrary one.
export function toChartSafeRange(bounds: DateBounds): DateBounds {
  if (bounds.start && bounds.end) return bounds;
  const today = baghdadToday();
  return { start: addDays(today, -365), end: today };
}
// ==================== Display Formatting ====================
export function formatBaghdadDay(value: string): string {
  return new Intl.DateTimeFormat("ar-IQ", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: BAGHDAD_TZ,
    numberingSystem: "latn",
    calendar: "gregory",
  }).format(new Date(`${value}T12:00:00${BAGHDAD_OFFSET}`));
}
export function formatRangeLabel(
  preset: RangePreset,
  bounds: DateBounds,
): string {
  if (preset === "all_time" || !bounds.start || !bounds.end)
    return "جميع الطلبات";
  if (preset !== "custom") return presetLabel(preset);
  return bounds.start === bounds.end
    ? formatBaghdadDay(bounds.start)
    : `${formatBaghdadDay(bounds.start)} – ${formatBaghdadDay(bounds.end)}`;
}
// ==================== Per-Page, Per-User Persistence ====================
// Each page that uses the picker (Orders, the Overview dashboard, ...)
// keeps its own independently-applied selection, namespaced by `page` AND
// by user so switching accounts never leaks someone else's filter. Only
// the preset (plus exact custom/day bounds) is stored - relative presets
// like "today" are re-resolved against the current Baghdad date on every
// restore via resolvePreset, never frozen to a stale stored start/end.

function dateRangeStorageKey(page: string, userId: string) {
  return `${page}.dateRange.${userId}`;
}
export function readStoredDateRange(
  page: string,
  userId: string,
): DateRangeValue | null {
  try {
    const raw = localStorage.getItem(dateRangeStorageKey(page, userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<DateRangeValue>;
    if (!RANGE_PRESETS.some((p) => p.value === parsed.preset)) return null;
    const start =
      typeof parsed.start === "string" && isValidDateString(parsed.start)
        ? parsed.start
        : null;
    const end =
      typeof parsed.end === "string" && isValidDateString(parsed.end)
        ? parsed.end
        : null;
    if (parsed.preset === "custom" && (!start || !end)) return null;
    return { preset: parsed.preset as RangePreset, start, end };
  } catch {
    return null;
  }
}
export function writeStoredDateRange(
  page: string,
  userId: string,
  value: DateRangeValue,
) {
  try {
    localStorage.setItem(
      dateRangeStorageKey(page, userId),
      JSON.stringify(value),
    );
  } catch {
    // Storage can be unavailable (private browsing, quota) - persistence
    // is a convenience, not a hard requirement.
  }
}
