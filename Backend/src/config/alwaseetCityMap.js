// ==================== Governorate -> Al-Waseet City Map ====================
// Verified twice against the real Al-Waseet API (Phase 2 docs/alwaseet-
// integration-phase1.md): once against the official Postman collection
// sample, once against this project's own live merchant account. Every
// entry below is a real `{id, city_name}` pair returned by `GET /citys`.
//
// حلبجة (Halabja) is deliberately ABSENT - Al-Waseet has no corresponding
// city (only 18 cities exist, ids 1-18). This is a real gap, not an
// oversight - do not add a fallback/best-guess entry for it. A governorate
// missing from this map must be treated as genuinely unsupported.

const GOVERNORATE_TO_ALWASEET_CITY = {
  "بغداد": { cityId: "1", cityName: "بغداد" },
  "كربلاء": { cityId: "2", cityName: "كربلاء" },
  "الأنبار": { cityId: "3", cityName: "الانبار - الرمادي" },
  "بابل": { cityId: "4", cityName: "الحلة - بابل" },
  "البصرة": { cityId: "5", cityName: "البصرة" },
  "دهوك": { cityId: "6", cityName: "دهوك" },
  "ديالى": { cityId: "7", cityName: "ديالى" },
  "أربيل": { cityId: "8", cityName: "اربيل" },
  "كركوك": { cityId: "9", cityName: "كركوك" },
  "ميسان": { cityId: "10", cityName: "العمارة - ميسان" },
  "المثنى": { cityId: "11", cityName: "السماوة - المثنى" },
  "النجف": { cityId: "12", cityName: "النجف" },
  "نينوى": { cityId: "13", cityName: "نينوى" },
  "القادسية": { cityId: "14", cityName: "الديوانية - القادسية" },
  "صلاح الدين": { cityId: "15", cityName: "صلاح الدين - تكريت" },
  "السليمانية": { cityId: "16", cityName: "السليمانية" },
  "ذي قار": { cityId: "17", cityName: "الناصرية - ذي قار" },
  "واسط": { cityId: "18", cityName: "الكوت - واسط" },
};

// Returns null (not a guess) when the governorate has no verified mapping.
const mapGovernorateToCity = (governorate) =>
  GOVERNORATE_TO_ALWASEET_CITY[governorate] || null;

module.exports = { GOVERNORATE_TO_ALWASEET_CITY, mapGovernorateToCity };
