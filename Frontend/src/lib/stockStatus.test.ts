import { describe, expect, it } from "vitest";
import {
  stockStatusLevel,
  STOCK_STATUS_THRESHOLDS,
  STOCK_STATUS_LABELS,
  STOCK_STATUS_COLORS,
} from "./stockStatus";
describe("stockStatusLevel", () => {
  it("classifies high stock at/above the high threshold", () => {
    expect(stockStatusLevel(30, 0)).toBe("high");
    expect(stockStatusLevel(100, 0)).toBe("high");
  });
  it("classifies medium stock from the medium threshold up to (not including) high", () => {
    expect(stockStatusLevel(10, 0)).toBe("medium");
    expect(stockStatusLevel(29, 0)).toBe("medium");
  });
  it("classifies low stock from 1 up to (not including) the medium threshold", () => {
    expect(stockStatusLevel(1, 0)).toBe("low");
    expect(stockStatusLevel(9, 0)).toBe("low");
  });
  it("classifies zero available stock as out, when nothing is incoming", () => {
    expect(stockStatusLevel(0, 0)).toBe("out");
  });
  it("classifies zero (or negative) available stock with incoming stock as incoming, not out", () => {
    expect(stockStatusLevel(0, 5)).toBe("incoming");
    expect(stockStatusLevel(-2, 5)).toBe("incoming");
  });
  it("never reports out for a negative available quantity with no incoming either (still out, not a crash)", () => {
    expect(stockStatusLevel(-2, 0)).toBe("out");
  });
  it("uses the centralized thresholds, not separately hardcoded numbers", () => {
    expect(stockStatusLevel(STOCK_STATUS_THRESHOLDS.high - 1, 0)).not.toBe("high");
    expect(stockStatusLevel(STOCK_STATUS_THRESHOLDS.medium - 1, 0)).not.toBe("medium");
  });
});
describe("STOCK_STATUS_LABELS / STOCK_STATUS_COLORS", () => {
  it("has an Arabic label and a color entry for every status level", () => {
    const levels = Object.keys(STOCK_STATUS_LABELS) as (keyof typeof STOCK_STATUS_LABELS)[];
    expect(levels.sort()).toEqual(["high", "incoming", "low", "medium", "out"]);
    for (const level of levels) {
      expect(STOCK_STATUS_COLORS[level]).toBeTruthy();
    }
  });
});
