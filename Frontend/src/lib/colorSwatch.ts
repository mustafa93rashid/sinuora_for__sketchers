// Best-effort Arabic/English color-name -> hex lookup for the Overview
// dashboard's "Best Selling Colors" swatch. Product variant colors are
// free text (no enum - productVariant.validation.js just caps length), so
// this can only ever be a best guess for common names; anything unmatched
// still shows its real name text, just with a neutral placeholder swatch
// instead of a fabricated color.
const COLOR_HEX: Record<string, string> = {
  أسود: "#1c1c1c",
  اسود: "#1c1c1c",
  أبيض: "#f5f5f5",
  ابيض: "#f5f5f5",
  بني: "#6b4a2f",
  "بني فاتح": "#a9754f",
  "بني غامق": "#4a3220",
  أحمر: "#c23b3b",
  احمر: "#c23b3b",
  أزرق: "#2f6fb0",
  ازرق: "#2f6fb0",
  كحلي: "#1f3a63",
  أخضر: "#3f7d4f",
  اخضر: "#3f7d4f",
  أصفر: "#d9b23c",
  اصفر: "#d9b23c",
  برتقالي: "#d9772f",
  وردي: "#d77fa1",
  بيج: "#d8c6a7",
  رمادي: "#8a8f8f",
  فضي: "#b9bfbf",
  ذهبي: "#c9a24a",
  بنفسجي: "#7c4dab",
  black: "#1c1c1c",
  white: "#f5f5f5",
  brown: "#6b4a2f",
  red: "#c23b3b",
  blue: "#2f6fb0",
  navy: "#1f3a63",
  green: "#3f7d4f",
  yellow: "#d9b23c",
  orange: "#d9772f",
  pink: "#d77fa1",
  beige: "#d8c6a7",
  gray: "#8a8f8f",
  grey: "#8a8f8f",
  silver: "#b9bfbf",
  gold: "#c9a24a",
  purple: "#7c4dab",
};
export function colorSwatchHex(name: string): string | null {
  return COLOR_HEX[name.trim().toLowerCase()] ?? COLOR_HEX[name.trim()] ?? null;
}
