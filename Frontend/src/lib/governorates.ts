// Keep this list in sync with Backend/src/config/governorates.js - the
// Backend is the authoritative source and has the final say on which values
// are actually accepted. Order isn't significant; sort for display via
// `sortedGovernorates()` below.
export const IRAQI_GOVERNORATES = [
  "بغداد",
  "البصرة",
  "نينوى",
  "أربيل",
  "السليمانية",
  "دهوك",
  "حلبجة",
  "كركوك",
  "ديالى",
  "صلاح الدين",
  "الأنبار",
  "واسط",
  "بابل",
  "كربلاء",
  "النجف",
  "القادسية",
  "المثنى",
  "ذي قار",
  "ميسان",
] as const;
export const sortedGovernorates = () =>
  [...IRAQI_GOVERNORATES].sort((a, b) => a.localeCompare(b, "ar"));
