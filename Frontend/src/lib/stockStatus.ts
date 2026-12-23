// Centralized, configurable stock-health thresholds for the Products page's
// card border/badge - tune these two numbers to change every card at once,
// rather than hardcoding "30"/"10" separately in each component that needs
// to classify a product's stock level.
export const STOCK_STATUS_THRESHOLDS = {
  high: 30, // available quantity >= this -> "مخزون مرتفع"
  medium: 10, // available quantity >= this (and < high) -> "مخزون متوسط"
  // available quantity >= 1 (and < medium) -> "مخزون منخفض"
  // available quantity <= 0 -> "نافد", or "قيد الوصول" if incoming > 0
};

export type StockStatusLevel = "high" | "medium" | "low" | "out" | "incoming";

export function stockStatusLevel(
  availableQuantity: number,
  incomingQuantity: number,
): StockStatusLevel {
  if (availableQuantity >= STOCK_STATUS_THRESHOLDS.high) return "high";
  if (availableQuantity >= STOCK_STATUS_THRESHOLDS.medium) return "medium";
  if (availableQuantity >= 1) return "low";
  return incomingQuantity > 0 ? "incoming" : "out";
}

export const STOCK_STATUS_LABELS: Record<StockStatusLevel, string> = {
  high: "مخزون مرتفع",
  medium: "مخزون متوسط",
  low: "مخزون منخفض",
  out: "نافد",
  incoming: "قيد الوصول",
};

// Border color communicates the same status the badge text already states
// in words - never the only signal (the badge label is always rendered
// alongside it).
export const STOCK_STATUS_COLORS: Record<
  StockStatusLevel,
  { border: string; badgeBg: string; badgeFg: string }
> = {
  high: { border: "#1f9d6c", badgeBg: "#e7f7ef", badgeFg: "#1f9d6c" },
  medium: { border: "#2f6fb0", badgeBg: "#eaf2fb", badgeFg: "#2f6fb0" },
  low: { border: "#c97a1f", badgeBg: "#fdf1e3", badgeFg: "#c97a1f" },
  out: { border: "#af433a", badgeBg: "#fceeed", badgeFg: "#af433a" },
  incoming: { border: "#8062a7", badgeBg: "#f1ecf8", badgeFg: "#8062a7" },
};
