import { beforeAll, describe, expect, it } from "vitest";
// This test file runs under vitest's default "node" environment (no DOM),
// which has no global `localStorage` - readStoredDateRange/
// writeStoredDateRange's own try/catch swallows that silently in
// production (storage unavailable, e.g. private browsing), which is
// exactly why a bare call here returns undefined instead of throwing. A
// minimal in-memory polyfill lets this suite actually exercise the
// read/write round-trip rather than only ever hitting the catch branch.
beforeAll(() => {
  if (typeof globalThis.localStorage !== "undefined") return;
  const store = new Map<string, string>();
  globalThis.localStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
    clear: () => store.clear(),
    key: (index: number) => Array.from(store.keys())[index] ?? null,
    get length() {
      return store.size;
    },
  } as Storage;
});
import {
  addDays,
  baghdadBoundaryUTC,
  baghdadToday,
  compareDateStrings,
  formatRangeLabel,
  isFutureDate,
  isValidDateString,
  RANGE_PRESETS,
  readStoredDateRange,
  resolvePreset,
  toApiDateRange,
  toChartSafeRange,
  writeStoredDateRange,
  type DateRangeValue,
} from "./dateRange";
describe("baghdadToday", () => {
  it("returns the Baghdad calendar day, not the UTC one, near the UTC date boundary", () => {
    // 23:30 UTC on Dec 31st is already 02:30 on Jan 1st in Baghdad (UTC+3).
    expect(baghdadToday(new Date("2025-12-31T23:30:00Z"))).toBe("2026-01-01");
    // 20:30 UTC on Dec 31st is still 23:30 on Dec 31st in Baghdad.
    expect(baghdadToday(new Date("2025-12-31T20:30:00Z"))).toBe("2025-12-31");
  });
});
describe("addDays / isValidDateString / compareDateStrings", () => {
  it("adds and subtracts days across month and year boundaries", () => {
    expect(addDays("2026-01-01", -1)).toBe("2025-12-31");
    expect(addDays("2026-02-28", 1)).toBe("2026-03-01");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });
  it("validates calendar dates and rejects impossible ones", () => {
    expect(isValidDateString("2026-02-29")).toBe(false); // 2026 isn't a leap year
    expect(isValidDateString("2024-02-29")).toBe(true);
    expect(isValidDateString("not-a-date")).toBe(false);
  });
  it("compares date strings lexicographically", () => {
    expect(compareDateStrings("2026-01-01", "2026-01-02")).toBeLessThan(0);
    expect(compareDateStrings("2026-01-02", "2026-01-01")).toBeGreaterThan(0);
    expect(compareDateStrings("2026-01-01", "2026-01-01")).toBe(0);
  });
});
describe("isFutureDate", () => {
  it("flags a date strictly after today, not today itself", () => {
    expect(isFutureDate("2026-01-02", "2026-01-01")).toBe(true);
    expect(isFutureDate("2026-01-01", "2026-01-01")).toBe(false);
    expect(isFutureDate("2025-12-31", "2026-01-01")).toBe(false);
  });
});
describe("RANGE_PRESETS", () => {
  it("lists presets in the exact required order", () => {
    expect(RANGE_PRESETS.map((p) => p.value)).toEqual([
      "today",
      "yesterday",
      "today_and_yesterday",
      "last_7_days",
      "last_30_days",
      "this_month",
      "all_time",
      "custom",
    ]);
  });
});
describe("resolvePreset", () => {
  const today = "2026-03-15";
  it("resolves every named preset relative to today", () => {
    expect(resolvePreset("today")).toEqual({
      start: baghdadToday(),
      end: baghdadToday(),
    });
    expect(resolvePreset("this_month")).toEqual({
      start: `${baghdadToday().slice(0, 7)}-01`,
      end: baghdadToday(),
    });
    expect(resolvePreset("all_time")).toEqual({ start: null, end: null });
  });
  it("resolves yesterday to exactly one calendar day before today, as a single day", () => {
    const yesterday = resolvePreset("yesterday");
    expect(yesterday.start).toBe(yesterday.end);
    expect(addDays(yesterday.start!, 1)).toBe(baghdadToday());
    expect(yesterday.start).not.toBe(baghdadToday());
  });
  it("today_and_yesterday/last_7_days/last_30_days span the right number of calendar days", () => {
    const yesterday = resolvePreset("today_and_yesterday");
    expect(addDays(yesterday.end!, -1)).toBe(yesterday.start);
    const last7 = resolvePreset("last_7_days");
    expect(addDays(last7.end!, -6)).toBe(last7.start);
    const last30 = resolvePreset("last_30_days");
    expect(addDays(last30.end!, -29)).toBe(last30.start);
  });
  it("custom falls back to today when no bounds are supplied, and passes through given bounds", () => {
    expect(resolvePreset("custom")).toEqual({
      start: baghdadToday(),
      end: baghdadToday(),
    });
    expect(
      resolvePreset("custom", { start: "2026-01-01", end: today }),
    ).toEqual({ start: "2026-01-01", end: today });
  });
});
describe("baghdadBoundaryUTC / toApiDateRange", () => {
  it("converts a Baghdad midnight into its UTC instant (3 hours earlier)", () => {
    expect(baghdadBoundaryUTC("2026-03-05")).toBe("2026-03-04T21:00:00.000Z");
  });
  it("treats the end bound as an exclusive next-day boundary", () => {
    expect(baghdadBoundaryUTC("2026-03-05", true)).toBe(
      "2026-03-05T21:00:00.000Z",
    );
  });
  it("produces inclusive dateFrom / exclusive dateTo for a single-day range", () => {
    expect(toApiDateRange({ start: "2026-03-05", end: "2026-03-05" })).toEqual({
      dateFrom: "2026-03-04T21:00:00.000Z",
      dateTo: "2026-03-05T21:00:00.000Z",
    });
  });
  it("omits both bounds for All Time", () => {
    expect(toApiDateRange({ start: null, end: null })).toEqual({
      dateFrom: undefined,
      dateTo: undefined,
    });
  });
});
describe("toChartSafeRange", () => {
  it("passes a bounded range through unchanged", () => {
    const bounds = { start: "2026-01-01", end: "2026-01-07" };
    expect(toChartSafeRange(bounds)).toEqual(bounds);
  });
  it("caps an unbounded (All Time) range to the most recent 366 days ending today", () => {
    const capped = toChartSafeRange({ start: null, end: null });
    expect(capped.end).toBe(baghdadToday());
    expect(addDays(capped.end!, -365)).toBe(capped.start);
  });
});
describe("formatRangeLabel", () => {
  it("shows the preset's own label for named presets", () => {
    expect(
      formatRangeLabel("today", { start: "2026-03-05", end: "2026-03-05" }),
    ).toBe("اليوم");
    expect(
      formatRangeLabel("last_7_days", {
        start: "2026-02-27",
        end: "2026-03-05",
      }),
    ).toBe("آخر 7 أيام");
  });
  it("shows a dedicated phrase, not the sidebar label, for All Time", () => {
    expect(formatRangeLabel("all_time", { start: null, end: null })).toBe(
      "جميع الطلبات",
    );
  });
  it("formats a custom single day without a dash, and a custom range with one", () => {
    expect(
      formatRangeLabel("custom", { start: "2026-03-05", end: "2026-03-05" }),
    ).not.toContain("–");
    expect(
      formatRangeLabel("custom", { start: "2026-03-01", end: "2026-03-05" }),
    ).toContain("–");
  });
});
describe("readStoredDateRange / writeStoredDateRange", () => {
  it("round-trips a written value for the same page and user", () => {
    const value: DateRangeValue = { preset: "custom", start: "2026-01-01", end: "2026-01-05" };
    writeStoredDateRange("overview", "user-1", value);
    expect(readStoredDateRange("overview", "user-1")).toEqual(value);
  });
  it("keeps each page's stored selection independent", () => {
    writeStoredDateRange("orders", "user-2", { preset: "last_7_days", start: null, end: null });
    writeStoredDateRange("overview", "user-2", { preset: "this_month", start: null, end: null });
    expect(readStoredDateRange("orders", "user-2")?.preset).toBe("last_7_days");
    expect(readStoredDateRange("overview", "user-2")?.preset).toBe("this_month");
  });
  it("keeps each user's stored selection independent on the same page", () => {
    writeStoredDateRange("overview", "user-3", { preset: "today", start: null, end: null });
    writeStoredDateRange("overview", "user-4", { preset: "all_time", start: null, end: null });
    expect(readStoredDateRange("overview", "user-3")?.preset).toBe("today");
    expect(readStoredDateRange("overview", "user-4")?.preset).toBe("all_time");
  });
  it("returns null for missing, corrupt, or unrecognized-preset stored values", () => {
    expect(readStoredDateRange("overview", "never-written")).toBe(null);
    localStorage.setItem("overview.dateRange.bad-json", "{not json");
    expect(readStoredDateRange("overview", "bad-json")).toBe(null);
    localStorage.setItem(
      "overview.dateRange.bad-preset",
      JSON.stringify({ preset: "not_a_real_preset", start: null, end: null }),
    );
    expect(readStoredDateRange("overview", "bad-preset")).toBe(null);
  });
  it("rejects a stored custom range missing its start/end bounds", () => {
    localStorage.setItem(
      "overview.dateRange.incomplete-custom",
      JSON.stringify({ preset: "custom", start: null, end: null }),
    );
    expect(readStoredDateRange("overview", "incomplete-custom")).toBe(null);
  });
});
