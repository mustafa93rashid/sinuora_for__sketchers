import { describe, expect, it } from "vitest";
import { heatBucket, heatColor, HEAT_COLORS } from "./governorateHeat";
describe("heatBucket", () => {
  it("buckets zero or negative values (and a zero max) as zero", () => {
    expect(heatBucket(0, 100)).toBe("zero");
    expect(heatBucket(-1, 100)).toBe("zero");
    expect(heatBucket(5, 0)).toBe("zero");
  });
  it("buckets low/medium/high relative to the max, inclusive at the 1/3 and 2/3 boundaries", () => {
    expect(heatBucket(1, 3)).toBe("low");
    expect(heatBucket(2, 3)).toBe("medium");
    expect(heatBucket(3, 3)).toBe("high");
  });
  it("re-buckets the same absolute value differently depending on the current max", () => {
    expect(heatBucket(10, 10)).toBe("high");
    expect(heatBucket(10, 100)).toBe("low");
  });
});
describe("heatColor", () => {
  it("maps each bucket to its fixed brand-tint color", () => {
    expect(heatColor(0, 10)).toBe(HEAT_COLORS.zero);
    expect(heatColor(10, 10)).toBe(HEAT_COLORS.high);
  });
});
