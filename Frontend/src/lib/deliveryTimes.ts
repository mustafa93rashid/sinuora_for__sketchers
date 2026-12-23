// Single source of truth for the order's preferred delivery time, shared by
// the Create Order dropdown and anywhere an order's delivery time is
// displayed - keep the values in sync with Backend's orderInput.helper.js.
export const PREFERRED_DELIVERY_TIMES = [
  { value: "unspecified", label: "غير محدد" },
  { value: "morning", label: "صباحاً" },
  { value: "noon", label: "ظهراً" },
  { value: "afternoon", label: "عصراً" },
  { value: "evening", label: "مساءً" },
] as const;
export type PreferredDeliveryTime =
  (typeof PREFERRED_DELIVERY_TIMES)[number]["value"];
export const deliveryTimeLabel = (value?: string) =>
  PREFERRED_DELIVERY_TIMES.find((d) => d.value === value)?.label ??
  PREFERRED_DELIVERY_TIMES[0].label;
