// ==================== Order Input Validation ====================

const { IRAQI_GOVERNORATES } = require("../config/governorates");
const { normalizeIraqiPhone } = require("./customerPhone.helper");
const PREFERRED_DELIVERY_TIMES = ["unspecified", "morning", "noon", "afternoon", "evening"];
const fail = (message, statusCode = 400) => { throw Object.assign(new Error(message), { statusCode }); };
const object = (value, keys) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail("يجب أن تكون القيمة كائنًا");
  for (const key of Object.keys(value)) if (!keys.includes(key)) fail(`حقل غير معروف: ${key}`);
};
const text = (value, max, required = false) => {
  if (value === undefined && !required) return "";
  if (typeof value !== "string" || value.trim().length > max || (required && !value.trim())) fail("حقل نصي غير صالح");
  return value.trim();
};
const integer = (value, min = 0) => {
  if (!Number.isSafeInteger(value) || value < min) fail("يجب أن تكون القيمة عددًا صحيحًا آمنًا");
  return value;
};
const id = (value) => {
  if (typeof value !== "string" || !/^[a-f0-9]{24}$/i.test(value)) fail("معرّف المورد غير صالح");
  return value.toLowerCase();
};
const governorate = (value) => {
  if (typeof value !== "string" || !IRAQI_GOVERNORATES.includes(value.trim())) fail("يجب اختيار محافظة صالحة من القائمة");
  return value.trim();
};
// Delegates to the one centralized normalizer (customerPhone.helper.js) -
// accepts local 07XXXXXXXXX, +964/964 international, and 00964 forms, and
// always RETURNS the canonical international +9647XXXXXXXXX form, which
// is what gets stored on the order's customer snapshot.
const mobile = (value, required = false) => {
  const trimmed = typeof value === "string" ? value.trim() : "";
  if (!trimmed) {
    if (required) fail("رقم الموبايل مطلوب");
    return "";
  }
  const { normalized, valid } = normalizeIraqiPhone(trimmed);
  if (!valid) fail("رقم الموبايل غير صالح، يجب أن يكون رقمًا عراقيًا صالحًا بصيغة +9647XXXXXXXXX أو 07XXXXXXXXX");
  return normalized;
};
const deliveryTime = (value) => {
  if (value === undefined) return "unspecified";
  if (typeof value !== "string" || !PREFERRED_DELIVERY_TIMES.includes(value)) fail("وقت التوصيل غير صالح");
  return value;
};
const key = (value) => {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{8,128}$/.test(value)) fail("يجب أن يتكون مفتاح Idempotency-Key من 8 إلى 128 حرفًا أو رقمًا أو شرطة سفلية أو شرطة");
  return value;
};
const RESERVATION_SOURCES = ["physical", "incoming"];
const reservationSource = (value) => {
  if (value === undefined) return "physical";
  if (typeof value !== "string" || !RESERVATION_SOURCES.includes(value)) fail("مصدر الحجز غير صالح");
  return value;
};
const items = (values, returning = false) => {
  if (!Array.isArray(values) || !values.length || values.length > 100) fail("يجب أن يكون عدد العناصر بين 1 و100");
  const field = returning ? "orderItem" : "variant";
  const seen = new Set();
  return values.map((value) => {
    object(value, returning ? [field, "quantity"] : [field, "quantity", "unitPrice", "reservationSource", "incomingBatch"]);
    const itemId = id(value[field]);
    if (seen.has(itemId)) fail("عنصر مكرر");
    seen.add(itemId);
    const source = returning ? undefined : reservationSource(value.reservationSource);
    if (!returning && source === "incoming" && value.incomingBatch === undefined) fail("دفعة المخزون القادم مطلوبة لمصدر حجز قيد الوصول");
    if (!returning && source === "physical" && value.incomingBatch !== undefined) fail("لا يمكن تحديد دفعة مخزون قادم لمصدر حجز فعلي");
    return {
      [field]: itemId,
      quantity: integer(value.quantity, 1),
      ...(!returning && { unitPrice: integer(value.unitPrice) }),
      ...(!returning && { reservationSource: source }),
      ...(!returning && source === "incoming" && { incomingBatch: id(value.incomingBatch) }),
    };
  }).sort((a, b) => a[field].localeCompare(b[field]));
};
const order = (value, partial = false) => {
  object(value, ["customer", "items", "deliveryFee", "discount", "notes", "preferredDeliveryTime", "regionId", "packageSizeId"]);
  if (partial && !Object.keys(value).some((field) => value[field] !== undefined)) fail("يجب توفير حقل واحد على الأقل");
  const result = {};
  if (!partial || value.customer !== undefined) {
    object(value.customer, ["name", "phone", "secondaryPhone", "instagramUsername", "governorate", "city", "nearestLandmark"]);
    result.customer = {};
    for (const [field, max] of Object.entries({ name: 100, instagramUsername: 100, city: 100, nearestLandmark: 300 })) {
      result.customer[field] = text(value.customer[field], max, ["city", "nearestLandmark"].includes(field));
    }
    result.customer.governorate = governorate(value.customer.governorate);
    result.customer.phone = mobile(value.customer.phone, true);
    const secondaryRaw = typeof value.customer.secondaryPhone === "string" ? value.customer.secondaryPhone.trim() : "";
    // A bare leftover prefix (nothing typed beyond the Frontend's default)
    // means "not filled in", not "invalid" - "+9647" is the current
    // default; "07" is also tolerated in case an old cached bundle is
    // still in use right after this format change deploys.
    const BARE_PREFIXES = ["07", "+9647"];
    result.customer.secondaryPhone = mobile(BARE_PREFIXES.includes(secondaryRaw) ? "" : secondaryRaw, false);
    if (result.customer.secondaryPhone && result.customer.secondaryPhone === result.customer.phone) fail("رقم الموبايل الثاني يجب أن يختلف عن الأول");
  }
  if (!partial || value.items !== undefined) result.items = items(value.items);
  for (const field of ["deliveryFee", "discount"]) if (!partial || value[field] !== undefined) result[field] = integer(value[field] ?? 0);
  if (!partial || value.notes !== undefined) result.notes = text(value.notes, 1000);
  if (!partial || value.preferredDeliveryTime !== undefined) result.preferredDeliveryTime = deliveryTime(value.preferredDeliveryTime);
  // Shape-only validation - whether a region/package size actually exists on
  // Al-Waseet's live lists is a business-rule concern, checked server-side
  // by orderHelper.resolveShippingSelection, not here.
  if (!partial || value.regionId !== undefined) result.regionId = text(value.regionId, 20);
  if (!partial || value.packageSizeId !== undefined) result.packageSizeId = text(value.packageSizeId, 10);
  return result;
};
const action = (value = {}, cancel = false) => {
  object(value, ["reason", "note"]);
  return { reason: text(value.reason, 500, cancel), note: text(value.note, 1000) };
};
const RETURN_REASONS = ["SIZE_ISSUE", "COLOR_ISSUE", "NOT_AS_DESCRIBED", "DAMAGED", "PREPARATION_ERROR", "REFUSED", "CHANGED_MIND", "OTHER", "NO_ANSWER", "WRONG_ADDRESS"];
const returns = (value) => {
  object(value, ["items", "reason", "note"]);
  if (!RETURN_REASONS.includes(value.reason)) fail("سبب الإرجاع غير صالح");
  // "سبب آخر" requires the actual custom reason to be written somewhere -
  // the note is where the UI puts it, so it can't be left empty.
  return { items: items(value.items, true), reason: value.reason, note: text(value.note, 1000, value.reason === "OTHER") };
};
const SCHEDULE_TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;
const scheduledDateTime = (date, time) => {
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) fail("تاريخ الجدولة غير صالح");
  const timeValue = time === undefined || time === "" ? "00:00" : time;
  if (typeof timeValue !== "string" || !SCHEDULE_TIME_PATTERN.test(timeValue)) fail("وقت الجدولة غير صالح");
  // Baghdad is a fixed UTC+3 offset year-round (no DST since 2008) - same
  // convention as dashboardHelper.getDateRange.
  const value = new Date(`${date}T${timeValue}:00+03:00`);
  if (Number.isNaN(value.getTime())) fail("تاريخ الجدولة غير صالح");
  return value;
};
const schedule = (value = {}) => {
  object(value, ["reason", "scheduledDate", "scheduledTime", "note"]);
  return {
    reason: text(value.reason, 500, true),
    scheduledFor: scheduledDateTime(value.scheduledDate, value.scheduledTime),
    note: text(value.note, 1000),
  };
};

module.exports = { fail, object, text, integer, id, key, governorate, order, action, returns, schedule };
