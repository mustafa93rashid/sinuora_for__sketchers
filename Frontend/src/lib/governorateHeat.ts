// Choropleth color scale for the Overview page's "التوزيع الجغرافي للطلبات"
// Iraq map - 4 fixed buckets (no orders / low / medium / high), using tints
// and shades of the existing brand primary (--primary: #007478 in
// styles.css) rather than an unrelated palette.
export type HeatBucket = "zero" | "low" | "medium" | "high";

export const HEAT_COLORS: Record<HeatBucket, string> = {
  zero: "#eef1f1",
  low: "#bfe0dd",
  medium: "#4a9c97",
  high: "#00484b",
};

export const HEAT_TEXT_COLORS: Record<HeatBucket, string> = {
  zero: "#5c7170",
  low: "#1d4a48",
  medium: "#ffffff",
  high: "#ffffff",
};

export const HEAT_LEGEND: { bucket: HeatBucket; label: string }[] = [
  { bucket: "zero", label: "لا طلبات" },
  { bucket: "low", label: "منخفض" },
  { bucket: "medium", label: "متوسط" },
  { bucket: "high", label: "مرتفع" },
];

// Dynamic, relative to the busiest governorate in the current date range -
// the same governorate can land in a different bucket on a different range.
export function heatBucket(value: number, max: number): HeatBucket {
  if (value <= 0 || max <= 0) return "zero";
  const ratio = value / max;
  if (ratio <= 1 / 3) return "low";
  if (ratio <= 2 / 3) return "medium";
  return "high";
}

export function heatColor(value: number, max: number): string {
  return HEAT_COLORS[heatBucket(value, max)];
}

export function heatTextColor(value: number, max: number): string {
  return HEAT_TEXT_COLORS[heatBucket(value, max)];
}
