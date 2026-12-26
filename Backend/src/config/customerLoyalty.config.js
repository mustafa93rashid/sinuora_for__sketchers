// ==================== Customer Loyalty Classification ====================
// Single source of truth for loyalty tier thresholds, so they can be
// adjusted later without touching model/helper/controller code (Phase 1
// spec section 4). netUnits can never legitimately go negative (returned
// quantity is schema-validated to never exceed delivered quantity on
// Order), but classify() still falls back to "potential" for any value
// <= 0 rather than throwing, since this runs inside write transactions
// where a thrown error would abort an otherwise-valid order mutation.

const LOYALTY_TIERS = [
  { min: 0, max: 0, tier: "potential", label: "عميل محتمل" },
  { min: 1, max: 1, tier: "new", label: "عميل جديد" },
  { min: 2, max: 3, tier: "repeat", label: "عميل متكرر" },
  { min: 4, max: 5, tier: "preferred", label: "عميل مميز" },
  { min: 6, max: 10, tier: "vip", label: "VIP" },
  { min: 11, max: Infinity, tier: "vip_plus", label: "VIP Plus" },
];

const classify = (netUnits) => {
  const value = Number.isFinite(netUnits) && netUnits > 0 ? netUnits : 0;
  const tier = LOYALTY_TIERS.find((entry) => value >= entry.min && value <= entry.max);

  return { tier: tier.tier, label: tier.label };
};

module.exports = { LOYALTY_TIERS, classify };
