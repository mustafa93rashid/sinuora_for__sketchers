const crypto = require("node:crypto");

// ==================== Color Name -> Code Map ====================
// Centralized so both English and Arabic color names that mean the same
// thing collapse to the same 3-letter code. Keys are normalized (trimmed,
// uppercased for the Latin side - Arabic has no case) before lookup.
// Keep this in sync with Frontend/src/lib/sku.ts (preview only; this
// Backend copy is the authoritative generator).

const COLOR_CODE_MAP = {
  BLACK: "BLK",
  WHITE: "WHT",
  BLUE: "BLU",
  RED: "RED",
  GREEN: "GRN",
  YELLOW: "YLW",
  ORANGE: "ORG",
  PURPLE: "PPL",
  PINK: "PNK",
  BROWN: "BRN",
  GREY: "GRY",
  GRAY: "GRY",
  BEIGE: "BEG",
  NAVY: "NVY",
  GOLD: "GLD",
  SILVER: "SLV",
  MAROON: "MRN",
  TAN: "TAN",
  OLIVE: "OLV",
  CREAM: "CRM",
  TURQUOISE: "TRQ",
  MULTICOLOR: "MLT",
  MULTI: "MLT",

  "أسود": "BLK",
  "ابيض": "WHT",
  "أبيض": "WHT",
  "ازرق": "BLU",
  "أزرق": "BLU",
  "احمر": "RED",
  "أحمر": "RED",
  "اخضر": "GRN",
  "أخضر": "GRN",
  "اصفر": "YLW",
  "أصفر": "YLW",
  "برتقالي": "ORG",
  "بنفسجي": "PPL",
  "وردي": "PNK",
  "بني": "BRN",
  "رمادي": "GRY",
  "بيج": "BEG",
  "كحلي": "NVY",
  "ذهبي": "GLD",
  "فضي": "SLV",
  "عنابي": "MRN",
  "زيتي": "OLV",
  "كريمي": "CRM",
  "فيروزي": "TRQ",
  "متعدد": "MLT",
  "ملون": "MLT",
};

// ==================== Normalize Model Code ====================

const normalizeModelCode = (modelCode) =>
  String(modelCode || "").toUpperCase().replace(/[^A-Z0-9]/g, "");

// ==================== Resolve Color Code ====================
// Mapped colors (English or Arabic) collapse to their shared code. Anything
// unmapped still deterministically produces a valid 3-character [A-Z0-9]
// code - either the first 3 Latin/digit characters of the name, or (for
// names with no Latin/digit characters at all, e.g. unmapped Arabic) a
// short hash of the normalized name, so the same color text always yields
// the same code without ever throwing.

const colorCode = (color) => {
  const normalized = String(color || "").trim();
  const upper = normalized.toUpperCase();

  if (COLOR_CODE_MAP[upper]) return COLOR_CODE_MAP[upper];
  if (COLOR_CODE_MAP[normalized]) return COLOR_CODE_MAP[normalized];

  const ascii = upper.replace(/[^A-Z0-9]/g, "");

  if (ascii.length >= 3) return ascii.slice(0, 3);

  const hash = crypto
    .createHash("sha1")
    .update(normalized || "COLOR")
    .digest("hex")
    .toUpperCase();

  return (ascii + hash).slice(0, 3);
};

// ==================== Format Size ====================

const formatSize = (size) => String(Number(size));

// ==================== Build Sku ====================
// attempt 0 is the plain base candidate; every later attempt appends a
// disambiguating -2, -3, ... suffix for the collision-retry loop in
// catalog.helper.

const buildSku = (modelCode, color, size, attempt = 0) => {
  const base = `${normalizeModelCode(modelCode)}-${colorCode(color)}-${formatSize(size)}`;
  return attempt > 0 ? `${base}-${attempt + 1}` : base;
};

module.exports = { COLOR_CODE_MAP, normalizeModelCode, colorCode, formatSize, buildSku };
