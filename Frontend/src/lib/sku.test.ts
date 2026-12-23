import { describe, expect, it } from "vitest";
import { buildSkuPreview } from "./sku";

describe("buildSkuPreview", () => {
  it("composes MODEL-COLOR-SIZE in uppercase", () => {
    expect(buildSkuPreview("125300", "Black", 38)).toBe("125300-BLK-38");
    expect(buildSkuPreview("125300", "White", 39)).toBe("125300-WHT-39");
  });

  it("supports decimal sizes", () => {
    expect(buildSkuPreview("125300", "Black", 38.5)).toBe("125300-BLK-38.5");
  });

  it("maps common Arabic color names the same as their English equivalents", () => {
    expect(buildSkuPreview("125300", "أسود", 38)).toBe(
      buildSkuPreview("125300", "Black", 38),
    );
  });

  it("normalizes a model code with separators and lowercase letters", () => {
    expect(buildSkuPreview("sk-125300!", "Blue", 40)).toBe(
      "SK125300-BLU-40",
    );
  });

  it("returns an empty string while required inputs are missing, instead of a malformed preview", () => {
    expect(buildSkuPreview("", "Black", 38)).toBe("");
    expect(buildSkuPreview("125300", "", 38)).toBe("");
    expect(buildSkuPreview("125300", "Black", "")).toBe("");
  });
});
