// ==================== Iraqi Phone Normalization ====================
// Canonical stored form is always local 07XXXXXXXXX (11 digits). Accepts
// local, +964/964 international, and 00964 dialing-prefix forms, tolerant
// of spaces/dashes/parentheses. Validation is length+prefix only (no
// carrier-specific second-digit check) - see Phase 1 spec section 1.
// Never throws: an invalid/missing phone just means "no customer link",
// which callers (order creation, migration) must be able to proceed past.

const normalizeIraqiPhone = (raw) => {
  if (typeof raw !== "string") return { normalized: null, valid: false };

  const stripped = raw.replace(/[\s\-()]/g, "");

  if (!stripped) return { normalized: null, valid: false };

  let digits = stripped;

  if (digits.startsWith("+964")) digits = digits.slice(4);
  else if (digits.startsWith("00964")) digits = digits.slice(5);
  else if (digits.startsWith("964")) digits = digits.slice(3);

  // The international forms above drop the leading "0" of the local
  // "07..." - put it back so every accepted form converges on the same
  // 11-digit local shape before the final check.
  if (/^7[0-9]+$/.test(digits)) digits = `0${digits}`;

  const valid = /^07[0-9]{9}$/.test(digits);

  return valid ? { normalized: digits, valid: true } : { normalized: null, valid: false };
};

module.exports = { normalizeIraqiPhone };
