# Standardize Iraqi Mobile Numbers to International Format (+9647XXXXXXXXX)

**Status:** Approved (user-specified, 6 concrete requirement sections)
**Date:** 2026-12-27
**Scope:** Flip the system's canonical phone representation from local `07XXXXXXXXX` to international `+9647XXXXXXXXX`, everywhere customer-facing phone numbers are accepted, validated, stored, or displayed. Employee/user phone numbers (`User.phone`, Team Members/Profile pages) are explicitly **out of scope** (confirmed with the user) - unrelated to the CRM/Order phone pipeline.

## The one centralized helper

`Backend/src/helpers/customerPhone.helper.js`'s `normalizeIraqiPhone` already *is* the single normalization point this codebase built in Phase 1 - it just needs its output format flipped from local to international. Everything else in this change is consolidating the 2-3 other places that currently hand-roll their own `/^07[0-9]{9}$/` regex (duplicated, and now the actual "conflicting logic" the request refers to - they accept/reject differently and would drift from the new canonical format if left alone) into calling this one function instead.

```js
// Before: accepts the same 4 input shapes, returns local "07XXXXXXXXX".
// After: accepts the same 4 input shapes, returns international "+9647XXXXXXXXX".
const normalizeIraqiPhone = (raw) => {
  if (typeof raw !== "string") return { normalized: null, valid: false };
  const stripped = raw.replace(/[\s\-()]/g, "");
  if (!stripped) return { normalized: null, valid: false };
  let digits = stripped;
  if (digits.startsWith("+964")) digits = digits.slice(4);
  else if (digits.startsWith("00964")) digits = digits.slice(5);
  else if (digits.startsWith("964")) digits = digits.slice(3);
  else if (digits.startsWith("0")) digits = digits.slice(1);
  const valid = /^7[0-9]{9}$/.test(digits); // 10 digits: "7" + 9 more
  return valid ? { normalized: `+964${digits}`, valid: true } : { normalized: null, valid: false };
};
```

A bare prefix (`+964`, `07`, with nothing after) always fails this - `digits` ends up shorter than 10, so the regex rejects it. This is what makes "a prefix without remaining digits must not be treated as valid" true, for free, with no special-casing.

## Backend call sites consolidated onto it

| File | Before | After |
|---|---|---|
| `orderInput.helper.js`'s `mobile()` | Hand-rolled `/^07[0-9]{9}$/`, accepts **local only**, returns the raw trimmed string unchanged | Delegates to `normalizeIraqiPhone`, accepts all 4 shapes, **returns the normalized `+964...` value** - this is what makes new/edited `Order.customer.phone` get stored in the new canonical format |
| `order.helper.js`'s `validateCustomer()` | Hand-rolled `/^07[0-9]{9}$/` re-checking the already-normalized value | Delegates to `normalizeIraqiPhone(...).valid` - a sanity re-check, not a second independent implementation |
| `alwaseetMapping.helper.js`'s `normalizeMobileForAlwaseet()` | Hand-rolled `/^07[0-9]{9}$/`, **rejects already-international input** (today's data is never `+964` yet, so this never mattered - it will once storage changes) | Delegates to `normalizeIraqiPhone`, returns `.normalized` - since storage is already `+964...` going forward this becomes close to a passthrough, but stays defensive against any un-migrated legacy record it might still encounter |
| `customer.helper.js` | Already built entirely around `normalizeIraqiPhone`'s return value | **No code change at all** - `Customer.normalizedPhone` becomes `+964...` automatically the moment the shared helper's output format flips. This is the payoff of having centralized it in Phase 1. |

The bare-prefix-means-"not filled in" special case for an optional secondary phone (`orderInput.helper.js`, today checks for a literal `"07"` left over from the Frontend's old default) is updated to check for `"+9647"` (the new default) - both are additionally tolerated for one deploy cycle in case a client has the old bundle cached.

## Customer search stays format-agnostic (section 3)

`/customers/search` (exact lookup, used by the Order Form's phone-trigger) already normalizes its query param through the shared helper before matching `normalizedPhone` - already correct for any input format, no change needed.

The Customers list's free-text search box (`buildCustomerMatch`'s `search` param) does a **regex substring** match today, which would stop finding a customer if an employee types the number in the *old* local format after storage has moved to international (no "0770..." substring exists inside "+9647701234567"). Fixed by also trying an **exact** match against the normalized form whenever the typed search term itself normalizes successfully as a complete phone number - on top of (not replacing) the existing substring match, which still handles partial name/username text and partial digit-prefix searches typed in the new format.

## Frontend (`OrderForm.tsx`)

- `MOBILE_PATTERN`: `/^07[0-9]{9}$/` → `/^\+9647[0-9]{9}$/`.
- `defaultValues.customer.phone`/`secondaryPhone`: `"07"` → `"+9647"`.
- The existing-order reset effect's fallback (`o.customer.phone || "07"`): → `"+9647"`.
- `normalizeMobileInput`/`normalizeMobilePaste`: same live-typing/paste-normalization behavior as today (strip non-digits, reconstruct the fixed prefix, cap length), just operating on the new 5-character `+9647` prefix and emitting the full `+964` + 10-digit canonical form - still accepts a bare local paste (`07701234567`), a `964`/`00964`-prefixed paste, or live incremental typing, converging on the same canonical output either way.
- `maxLength`/placeholder on the phone `<input>`: `11` / `"07xxxxxxxxx"` → `14` / `"+9647XXXXXXXXX"`.
- `dir="ltr"` / `text-left` on the phone fields: **already present**, no change - this requirement was already satisfied.

`CustomerDetail.tsx`'s profile-edit modal gets `type: "tel"` added to its `secondaryPhone` field spec, which makes the shared `FieldsForm` component apply `dir="ltr"` automatically (it already branches on `type` for exactly this). `FieldsForm` renders this one field as a plain, uncontrolled input with no live-reformat-as-you-type hook (that component has no controlled-value path to support one without risking every other place it's used) - normalization/validation for this field happens on submit, same as the rest of the manual-edit form today. `whatsappLink` (`lib/utils.ts`) already handles both formats correctly without any change - stripping `+` from an already-international number is a no-op, and it still converts a legacy local number too.

## Migration (section 5)

Historical `customers.normalizedPhone`/`secondaryPhone` and `orders.customer.phone`/`secondaryPhone` were written in local format before this change. A normalized-but-unformatted number is still the *same real-world phone number* - re-encoding its stored representation doesn't alter history in the sense the rest of this system cares about (order amounts, statuses, product/inventory data are completely untouched); it's a pure representational fix, done with the same dry-run-first, conflict-detecting discipline as every other migration in this project.

`migrate-customers.js` gains a new, separate pass (run before the existing customer-linking pass) that:
1. Scans `customers` and `orders` for any stored phone value that is **not already** in canonical `+9647XXXXXXXXX` form but **does** normalize successfully - these get rewritten in `--apply` mode.
2. Flags, but never auto-resolves, two conflict shapes: (a) a value that fails to normalize at all (kept as-is, reported, never silently dropped), (b) two different stored values that would normalize to the **same** canonical number under two different `Customer` documents (a duplicate-identity conflict that must be resolved by a human, not merged automatically).
3. Dry-run reports: customers needing reformat, orders needing reformat, values that fail to normalize, and duplicate-identity conflicts detected - all as aggregate counts, never raw phone numbers.
4. Never touches anything else on the order/customer documents it reformats - same one-field-at-a-time discipline as the rest of this migration.

## Testing

Every existing test that asserts a literal `"07..."` phone value as **expected output** (not just as a valid input to feed in) needs updating to expect `"+9647..."` instead - this is a refactor of existing assertions, not purely additive. Inputs in the old local format stay as test inputs throughout (proving backward-compatible acceptance), only the expected *stored/returned* values change. New tests cover: all 4 input formats converging on the same canonical output, a bare prefix never validating, the consolidated validators producing identical accept/reject decisions, customer search matching regardless of input format, Al-Waseet payload building rejecting un-migrated legacy data gracefully (returns `null`, same as today for anything unparseable) rather than crashing, and the migration's reformat-plus-conflict-detection dry-run.
