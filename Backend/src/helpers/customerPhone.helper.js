// ==================== Iraqi Phone Normalization ====================
// Canonical stored form is always international +9647XXXXXXXXX (14
// characters: "+964" plus the 10-digit subscriber number, which always
// starts with "7"). Accepts local (07XXXXXXXXX), +964/964 international,
// 00964 dialing-prefix, and even a bare subscriber number with no prefix
// at all, tolerant of spaces/dashes/parentheses. Validation is
// length+prefix only (no carrier-specific second-digit check). Never
// throws: an invalid/missing phone just means "no customer link", which
// callers (order creation, migration) must be able to proceed past.
//
// This is the ONE place Iraqi phone numbers are parsed/validated in this
// codebase - every other call site (order input validation, order-level
// customer validation, the Al-Waseet payload builder) delegates here
// rather than re-implementing the same regex, so they can never drift out
// of sync with each other or with the canonical stored format.

const normalizeIraqiPhone = (raw) => {
  if (typeof raw !== "string") return { normalized: null, valid: false };

  const stripped = raw.replace(/[\s\-()]/g, "");

  if (!stripped) return { normalized: null, valid: false };

  let digits = stripped;

  if (digits.startsWith("+964")) digits = digits.slice(4);
  else if (digits.startsWith("00964")) digits = digits.slice(5);
  else if (digits.startsWith("964")) digits = digits.slice(3);
  else if (digits.startsWith("0")) digits = digits.slice(1);

  // Every accepted form converges on the bare 10-digit subscriber number
  // ("7" followed by 9 more digits) before the final check - a bare
  // prefix with nothing after it always ends up shorter than this and
  // therefore never valid.
  const valid = /^7[0-9]{9}$/.test(digits);

  return valid ? { normalized: `+964${digits}`, valid: true } : { normalized: null, valid: false };
};

module.exports = { normalizeIraqiPhone };
