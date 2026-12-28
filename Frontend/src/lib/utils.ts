import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import type { Order, Product, Role, Variant } from "./types";
export const cn = (...inputs: ClassValue[]) => twMerge(clsx(inputs));
export const money = (n = 0) =>
  `${new Intl.NumberFormat("en", { maximumFractionDigits: 0 }).format(n)}${import.meta.env.VITE_CURRENCY_LABEL ? ` ${import.meta.env.VITE_CURRENCY_LABEL}` : ""}`;
export const date = (value: string) =>
  new Intl.DateTimeFormat("ar-IQ", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Baghdad",
    numberingSystem: "latn",
    calendar: "gregory",
  }).format(new Date(value));
export const dateTime = (value: string) =>
  new Intl.DateTimeFormat("ar-IQ", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Asia/Baghdad",
    numberingSystem: "latn",
    calendar: "gregory",
  }).format(new Date(value));
export const admin = (role?: Role) =>
  role === "superadmin" || role === "manager";
export const roleLabel = (role: Role) =>
  ({
    superadmin: "مشرف عام",
    manager: "مدير",
    saler: "مبيعات",
    "follow-up": "متابعة",
  })[role];
// wa.me expects the international form without a leading "+" - a stored
// local 07XXXXXXXXX becomes 964XXXXXXXXX (drop the leading 0, prepend the
// country code). Never throws on an unexpected shape; just falls back to
// stripping non-digits, so a malformed phone still opens *something*
// rather than crashing the click handler.
export const whatsappLink = (phone: string) => {
  const digits = phone.replace(/\D/g, "");
  const international = digits.startsWith("0") ? `964${digits.slice(1)}` : digits;
  return `https://wa.me/${international}`;
};
// ig.me's DM deep link takes a bare handle - no leading "@", no surrounding
// whitespace. Returns undefined (rather than a broken link) when there's no
// usable handle, so callers can disable the button instead of linking nowhere.
export const instagramDmLink = (username?: string) => {
  const handle = username?.trim().replace(/^@/, "");
  return handle ? `https://ig.me/m/${handle}` : undefined;
};
export const available = (v: Variant) =>
  v.availableQuantity ?? v.stockQuantity - v.reservedQuantity;
// Derived server-side from this variant's own incoming batches (section
// 4) - never recomputed here, just read with a safe fallback for a
// variant response that doesn't carry it (e.g. a bare order-item
// reference).
export const incomingAvailable = (v: Variant) => v.availableForPreOrder ?? 0;
export const primaryImage = (
  p?: Pick<Product, "images" | "primaryImageId"> | string | null,
) => {
  if (!p || typeof p === "string" || !p.images.length) return undefined;
  return p.images.find((img) => img._id === p.primaryImageId) ?? p.images[0];
};
// Resolves the specific product image a variant was assigned, falling back
// to the product's primary image (then nothing) when unset, removed, or the
// product itself isn't available. `product` overrides `v.product` for call
// sites (e.g. a product-detail page) where the variant's own `product` field
// is just an id string rather than the already-known, populated Product.
export const variantImage = (
  v: { imageId?: string | null; product?: Variant["product"] },
  product?: Pick<Product, "images" | "primaryImageId">,
) => {
  const p = product ?? (typeof v.product === "object" ? v.product : undefined);
  if (!p) return undefined;
  const chosen = v.imageId
    ? p.images.find((img) => img._id === v.imageId)
    : undefined;
  return chosen ?? primaryImage(p);
};
// Section 8 - a separate indicator layered on top of the order's own
// lifecycle status, computed fresh server-side on every read. Never a new
// order status value.
export const isAwaitingStock = (order: Order) =>
  order.fulfillmentStatus?.awaiting ?? false;
export function actionsFor(order: Order, role: Role, userId: string) {
  // Full sales-team collaboration - a saler can edit/cancel/schedule any
  // order, not just ones they created (the Backend enforces this with the
  // same rule, order.helper.js's canCreateOrder check). `userId` is kept
  // in this function's signature for compatibility with every call site,
  // even though it's unused now that this isn't an ownership check.
  void userId;
  const manager = admin(role),
    saler = role === "saler";
  const follow = manager || saler || role === "follow-up";
  const canManage = manager || saler;
  return {
    // Editable only up to Prepared - once an order has been shipped
    // ("Out For Delivery"), corrections go through the return workflow
    // instead.
    edit:
      canManage &&
      ["New", "Scheduled", "Preparing", "Prepared"].includes(order.status),
    cancel:
      canManage &&
      ["New", "Scheduled", "Preparing", "Prepared"].includes(order.status),
    // "Prepare Order" - takes New/Scheduled/legacy-Preparing straight to
    // Prepared (markPrepared on the Backend). Blocked while any item is
    // still only pre-reserved against incoming stock that hasn't
    // physically arrived yet (section 8) - the Backend enforces this too;
    // this only keeps the button/timeline-dot from offering an action that
    // would just come back rejected.
    prepare:
      manager &&
      ["New", "Scheduled", "Preparing"].includes(order.status) &&
      !isAwaitingStock(order),
    // "Schedule" (New) and "Reschedule" (Scheduled) both call the same
    // backend action - only the label and pre-filled values differ.
    schedule: canManage && order.status === "New",
    reschedule: canManage && order.status === "Scheduled",
    // "Ship Order" - Prepared -> Shipped ("Out For Delivery" internally),
    // confirming the physical stock-out (dispatchOrder on the Backend).
    // Same awaiting-stock gate as `prepare` - a Prepared order can still be
    // edited to add a new incoming-sourced item, which the Backend also
    // re-checks at dispatch, not just at the New/Scheduled -> Prepared step.
    ship: manager && order.status === "Prepared" && !isAwaitingStock(order),
    // Backward transitions along the same primary timeline - manager-level
    // like their forward counterparts, except reversing a delivery, which
    // is superadmin-only (Backend enforces all three independently).
    revertToNew: manager && order.status === "Prepared",
    revertToPrepared: manager && order.status === "Out For Delivery",
    revertToShipped: role === "superadmin" && order.status === "Delivered",
    // "Confirm Delivery".
    deliver:
      follow &&
      ["Out For Delivery", "Partially Returned"].includes(order.status) &&
      order.items.some(
        (i) => i.dispatchedQuantity > i.returnedQuantity + i.deliveredQuantity,
      ),
    returns:
      follow &&
      ["Out For Delivery", "Delivered", "Partially Returned"].includes(
        order.status,
      ) &&
      order.items.some((i) => i.dispatchedQuantity > i.returnedQuantity),
  };
}
