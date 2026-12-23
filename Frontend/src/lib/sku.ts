// Client-side preview only - the Backend (Backend/src/helpers/sku.helper.js)
// is the authoritative generator and has the final say (including collision
// disambiguation, which this preview intentionally does not attempt). Keep
// the color map in sync with that file.

const COLOR_CODE_MAP: Record<string, string> = {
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

  أسود: "BLK",
  ابيض: "WHT",
  أبيض: "WHT",
  ازرق: "BLU",
  أزرق: "BLU",
  احمر: "RED",
  أحمر: "RED",
  اخضر: "GRN",
  أخضر: "GRN",
  اصفر: "YLW",
  أصفر: "YLW",
  برتقالي: "ORG",
  بنفسجي: "PPL",
  وردي: "PNK",
  بني: "BRN",
  رمادي: "GRY",
  بيج: "BEG",
  كحلي: "NVY",
  ذهبي: "GLD",
  فضي: "SLV",
  عنابي: "MRN",
  زيتي: "OLV",
  كريمي: "CRM",
  فيروزي: "TRQ",
  متعدد: "MLT",
  ملون: "MLT",
};

const normalizeModelCode = (modelCode: string) =>
  modelCode.toUpperCase().replace(/[^A-Z0-9]/g, "");

export const colorCodePreview = (color: string) => {
  const normalized = color.trim();
  const upper = normalized.toUpperCase();

  if (COLOR_CODE_MAP[upper]) return COLOR_CODE_MAP[upper];
  if (COLOR_CODE_MAP[normalized]) return COLOR_CODE_MAP[normalized];

  const ascii = upper.replace(/[^A-Z0-9]/g, "");
  if (ascii.length >= 3) return ascii.slice(0, 3);
  // Unmapped, non-Latin color with no ascii fallback available: the final
  // code depends on the Backend's hash, so just show a placeholder.
  return ascii.length ? ascii.padEnd(3, "•") : "•••";
};

export function buildSkuPreview(
  modelCode: string,
  color: string,
  size: number | string,
): string {
  const model = normalizeModelCode(modelCode || "");
  const trimmedColor = (color || "").trim();
  if (!model || !trimmedColor || size === "") return "";
  return `${model}-${colorCodePreview(trimmedColor)}-${size}`;
}
