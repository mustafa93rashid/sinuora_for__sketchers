// Single source of truth for Iraq's 19 governorates, shared by order
// validation (Backend) and the governorate dropdown (Dashboard) - keep this
// list in sync with Frontend/src/lib/governorates.ts. Order is not
// significant for validation; callers sort for display as needed.
const IRAQI_GOVERNORATES = [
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
];

module.exports = { IRAQI_GOVERNORATES };
