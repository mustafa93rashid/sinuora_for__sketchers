const { test } = require("node:test");
const assert = require("node:assert/strict");
const sku = require("../src/helpers/sku.helper");

// ==================== normalizeModelCode ====================

test("normalizeModelCode uppercases and strips everything but letters/digits", () => {
  assert.equal(sku.normalizeModelCode("125300"), "125300");
  assert.equal(sku.normalizeModelCode("abc-123!"), "ABC123");
  assert.equal(sku.normalizeModelCode("  sk 42  "), "SK42");
  assert.equal(sku.normalizeModelCode(null), "");
});

// ==================== colorCode ====================

test("colorCode maps common English color names, case-insensitively", () => {
  assert.equal(sku.colorCode("Black"), "BLK");
  assert.equal(sku.colorCode("  white  "), "WHT");
  assert.equal(sku.colorCode("BLUE"), "BLU");
});

test("colorCode maps common Arabic color names to the same codes as their English equivalents", () => {
  assert.equal(sku.colorCode("أسود"), "BLK");
  assert.equal(sku.colorCode("Black"), sku.colorCode("أسود"));
  assert.equal(sku.colorCode("أبيض"), "WHT");
  assert.equal(sku.colorCode("ابيض"), "WHT"); // without the hamza
  assert.equal(sku.colorCode("أزرق"), "BLU");
});

test("colorCode falls back to a 3-char ascii prefix for unmapped Latin names, padding short ones", () => {
  assert.equal(sku.colorCode("Turquoise Fade"), "TUR");
  assert.equal(sku.colorCode("Go").length, 3);
  assert.equal(sku.colorCode("Go"), sku.colorCode("Go")); // deterministic even when short
});

test("colorCode always returns exactly 3 characters, even for unmapped non-Latin text, deterministically", () => {
  const a = sku.colorCode("فيروزي غريب");
  const b = sku.colorCode("فيروزي غريب");
  assert.equal(a.length, 3);
  assert.equal(a, b);
  assert.match(a, /^[A-Z0-9]{3}$/);
});

test("colorCode never throws on empty, null, or non-string input", () => {
  for (const value of [null, undefined, "", 42, {}]) {
    assert.doesNotThrow(() => sku.colorCode(value));
    assert.match(sku.colorCode(value), /^[A-Z0-9]{3}$/);
  }
});

// ==================== formatSize ====================

test("formatSize preserves decimal sizes and strips trailing zeros from whole ones", () => {
  assert.equal(sku.formatSize(38), "38");
  assert.equal(sku.formatSize(38.5), "38.5");
  assert.equal(sku.formatSize(42), "42");
});

// ==================== buildSku ====================

test("buildSku composes MODEL-COLOR-SIZE in uppercase with no attempt suffix by default", () => {
  assert.equal(sku.buildSku("125300", "Black", 38), "125300-BLK-38");
  assert.equal(sku.buildSku("125300", "White", 39), "125300-WHT-39");
  assert.equal(sku.buildSku("125300", "Blue", 40), "125300-BLU-40");
});

test("buildSku supports decimal sizes", () => {
  assert.equal(sku.buildSku("125300", "Black", 38.5), "125300-BLK-38.5");
});

test("buildSku appends a disambiguating -N suffix for attempt > 0, without altering the base", () => {
  assert.equal(sku.buildSku("125300", "Black", 38, 0), "125300-BLK-38");
  assert.equal(sku.buildSku("125300", "Black", 38, 1), "125300-BLK-38-2");
  assert.equal(sku.buildSku("125300", "Black", 38, 2), "125300-BLK-38-3");
});

test("buildSku produces the same base for English and Arabic names of the same color (the real collision scenario between two differently-labeled variants)", () => {
  assert.equal(
    sku.buildSku("125300", "Black", 38),
    sku.buildSku("125300", "أسود", 38),
  );
});
