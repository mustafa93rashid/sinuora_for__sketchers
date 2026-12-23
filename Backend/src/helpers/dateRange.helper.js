// ==================== Date Range Helper ====================
// Resolves an already-UTC-converted `dateFrom`/`dateTo` pair (the Dashboard
// frontend's date range picker converts Asia/Baghdad calendar boundaries to
// UTC itself before calling the API) into Date bounds for a MongoDB query.
// `dateTo` is treated as an EXCLUSIVE upper bound (the instant the next
// calendar day starts), so callers filter with `$gte: start, $lt: end`
// instead of an inclusive end-of-day cutoff - this avoids missing orders
// created in the last millisecond of a day near midnight.

const fail = (message) =>
  Object.assign(new Error(message), { statusCode: 400 });

// ==================== Parse ISO Instant ====================

const parseInstant = (value, label) => {
  if (value === undefined || value === null || value === "") return null;

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    throw fail(`${label} غير صالح`);
  }

  return date;
};

// ==================== Resolve Date Range ====================

const resolveDateRange = ({ dateFrom, dateTo } = {}) => {
  const start = parseInstant(dateFrom, "تاريخ البداية");
  const end = parseInstant(dateTo, "تاريخ النهاية");

  if (start && end && start >= end) {
    throw fail("يجب أن يكون تاريخ النهاية بعد تاريخ البداية");
  }

  return { start, end };
};

// ==================== Export ====================

module.exports = { resolveDateRange };
