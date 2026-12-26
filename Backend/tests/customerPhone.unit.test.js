const { test } = require("node:test");
const assert = require("node:assert/strict");
const { normalizeIraqiPhone } = require("../src/helpers/customerPhone.helper");

test("normalizeIraqiPhone", async (t) => {
  await t.test("normalizes local 07XXXXXXXXX format to the international canonical form", () => {
    assert.deepEqual(normalizeIraqiPhone("07701234567"), { normalized: "+9647701234567", valid: true });
  });

  await t.test("accepts +964 international format unchanged (already canonical)", () => {
    assert.deepEqual(normalizeIraqiPhone("+9647701234567"), { normalized: "+9647701234567", valid: true });
  });

  await t.test("normalizes 964 without plus", () => {
    assert.deepEqual(normalizeIraqiPhone("9647701234567"), { normalized: "+9647701234567", valid: true });
  });

  await t.test("normalizes 00964 dialing prefix", () => {
    assert.deepEqual(normalizeIraqiPhone("009647701234567"), { normalized: "+9647701234567", valid: true });
  });

  await t.test("normalizes a bare subscriber number with no prefix at all", () => {
    assert.deepEqual(normalizeIraqiPhone("7701234567"), { normalized: "+9647701234567", valid: true });
  });

  await t.test("strips spaces, dashes, and parentheses", () => {
    assert.deepEqual(normalizeIraqiPhone("077 012-34567"), { normalized: "+9647701234567", valid: true });
    assert.deepEqual(normalizeIraqiPhone("(077) 012 34567"), { normalized: "+9647701234567", valid: true });
    assert.deepEqual(normalizeIraqiPhone("+964 770 123 4567"), { normalized: "+9647701234567", valid: true });
  });

  await t.test("rejects wrong length", () => {
    assert.deepEqual(normalizeIraqiPhone("0770123456"), { normalized: null, valid: false });
    assert.deepEqual(normalizeIraqiPhone("077012345678"), { normalized: null, valid: false });
  });

  await t.test("rejects non-07 prefix after normalization", () => {
    assert.deepEqual(normalizeIraqiPhone("08701234567"), { normalized: null, valid: false });
  });

  await t.test("rejects a bare prefix with nothing after it - never valid", () => {
    assert.deepEqual(normalizeIraqiPhone("07"), { normalized: null, valid: false });
    assert.deepEqual(normalizeIraqiPhone("+9647"), { normalized: null, valid: false });
    assert.deepEqual(normalizeIraqiPhone("9647"), { normalized: null, valid: false });
    assert.deepEqual(normalizeIraqiPhone("+964"), { normalized: null, valid: false });
  });

  await t.test("rejects empty, missing, and non-string input", () => {
    assert.deepEqual(normalizeIraqiPhone(""), { normalized: null, valid: false });
    assert.deepEqual(normalizeIraqiPhone(undefined), { normalized: null, valid: false });
    assert.deepEqual(normalizeIraqiPhone(null), { normalized: null, valid: false });
    assert.deepEqual(normalizeIraqiPhone(12345), { normalized: null, valid: false });
  });

  await t.test("never throws on garbage input", () => {
    assert.doesNotThrow(() => normalizeIraqiPhone("not a phone number at all"));
    assert.equal(normalizeIraqiPhone("not a phone number at all").valid, false);
  });
});
