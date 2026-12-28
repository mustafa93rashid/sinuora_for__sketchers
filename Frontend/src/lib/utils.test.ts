import { describe, expect, it } from "vitest";
import {
  admin,
  available,
  actionsFor,
  date,
  money,
  roleLabel,
  primaryImage,
  whatsappLink,
  instagramDmLink,
} from "./utils";
import type { Order, OrderItem, Product, Variant } from "./types";

const item = (overrides: Partial<OrderItem> = {}): OrderItem => ({
  _id: "item-1",
  variant: "variant-1",
  quantity: 1,
  unitPrice: 10000,
  totalPrice: 10000,
  dispatchedQuantity: 0,
  deliveredQuantity: 0,
  returnedQuantity: 0,
  productSnapshot: {
    name: "Shoe",
    modelCode: "SK-1",
    color: "Black",
    size: 40,
  },
  ...overrides,
});
const order = (overrides: Partial<Order> = {}): Order => ({
  _id: "order-1",
  orderNumber: "SN-1",
  customer: { name: "Customer", phone: "0770", address: "Baghdad" },
  items: [item()],
  status: "New",
  totalAmount: 10000,
  deliveryFee: 0,
  discount: 0,
  notes: "",
  createdAt: new Date().toISOString(),
  createdBy: "user-1",
  ...overrides,
});

describe("admin", () => {
  it("treats superadmin and manager as admin", () => {
    expect(admin("superadmin")).toBe(true);
    expect(admin("manager")).toBe(true);
  });
  it("treats saler, follow-up, and missing role as non-admin", () => {
    expect(admin("saler")).toBe(false);
    expect(admin("follow-up")).toBe(false);
    expect(admin(undefined)).toBe(false);
  });
});

describe("roleLabel", () => {
  it("maps every role to its display label", () => {
    expect(roleLabel("superadmin")).toBe("مشرف عام");
    expect(roleLabel("manager")).toBe("مدير");
    expect(roleLabel("saler")).toBe("مبيعات");
    expect(roleLabel("follow-up")).toBe("متابعة");
  });
});

describe("available", () => {
  it("prefers the server-computed availableQuantity when present", () => {
    const v = {
      availableQuantity: 5,
      stockQuantity: 100,
      reservedQuantity: 1,
    } as Variant;
    expect(available(v)).toBe(5);
  });
  it("falls back to stockQuantity minus reservedQuantity otherwise", () => {
    const v = { stockQuantity: 12, reservedQuantity: 4 } as Variant;
    expect(available(v)).toBe(8);
  });
});

describe("primaryImage", () => {
  const img = (id: string, url = `${id}-url`) => ({ _id: id, url });
  it("returns the image matching primaryImageId", () => {
    const p = {
      images: [img("a"), img("b"), img("c")],
      primaryImageId: "b",
    } as Pick<Product, "images" | "primaryImageId">;
    expect(primaryImage(p)?._id).toBe("b");
  });
  it("falls back to the first image when primaryImageId is unset (pre-feature products)", () => {
    const p = { images: [img("a"), img("b")], primaryImageId: null } as Pick<
      Product,
      "images" | "primaryImageId"
    >;
    expect(primaryImage(p)?._id).toBe("a");
  });
  it("falls back to the first image when primaryImageId no longer matches any image", () => {
    const p = {
      images: [img("a"), img("b")],
      primaryImageId: "deleted-id",
    } as Pick<Product, "images" | "primaryImageId">;
    expect(primaryImage(p)?._id).toBe("a");
  });
  it("returns undefined when there are no images, a bare id string, or null", () => {
    expect(
      primaryImage({ images: [], primaryImageId: null } as Pick<
        Product,
        "images" | "primaryImageId"
      >),
    ).toBeUndefined();
    expect(primaryImage("product-id-only")).toBeUndefined();
    expect(primaryImage(null)).toBeUndefined();
    expect(primaryImage(undefined)).toBeUndefined();
  });
});

describe("money", () => {
  it("formats a number with thousands separators, no decimals, and the configured currency label", () => {
    expect(money(84000)).toBe("84,000 د.ع");
    expect(money(0)).toBe("0 د.ع");
  });
});

describe("date", () => {
  it("formats an ISO timestamp using the Baghdad timezone", () => {
    // ICU joins this compound month name with a NBSP (U+00A0), not a regular space.
    expect(date("2026-10-26T12:00:00.000Z")).toBe("26 تشرين الأول 2026");
  });
});

describe("actionsFor", () => {
  it("lets a manager edit, cancel, prepare, and schedule a New order", () => {
    const a = actionsFor(order({ status: "New" }), "manager", "other-user");
    expect(a.edit).toBe(true);
    expect(a.cancel).toBe(true);
    expect(a.schedule).toBe(true);
    expect(a.reschedule).toBe(false);
    expect(a.prepare).toBe(true);
    expect(a.ship).toBe(false);
  });
  it("lets a manager edit, reschedule, prepare, or cancel a Scheduled order, but not schedule it again", () => {
    const a = actionsFor(
      order({ status: "Scheduled" }),
      "manager",
      "other-user",
    );
    expect(a.edit).toBe(true);
    expect(a.cancel).toBe(true);
    expect(a.schedule).toBe(false);
    expect(a.reschedule).toBe(true);
    expect(a.prepare).toBe(true);
    expect(a.ship).toBe(false);
  });
  it("lets a manager prepare a legacy Preparing order straight to Prepared", () => {
    const a = actionsFor(
      order({ status: "Preparing" }),
      "manager",
      "other-user",
    );
    expect(a.edit).toBe(true);
    expect(a.prepare).toBe(true);
  });
  it("lets a manager edit, ship, or cancel a Prepared order, but not prepare/schedule it", () => {
    const a = actionsFor(
      order({ status: "Prepared" }),
      "manager",
      "other-user",
    );
    expect(a.edit).toBe(true);
    expect(a.cancel).toBe(true);
    expect(a.schedule).toBe(false);
    expect(a.prepare).toBe(false);
    expect(a.ship).toBe(true);
  });
  it("blocks editing and cancelling a Shipped (Out For Delivery) order - only Confirm Delivery/Return apply from here", () => {
    const a = actionsFor(
      order({ status: "Out For Delivery" }),
      "manager",
      "other-user",
    );
    expect(a.edit).toBe(false);
    expect(a.cancel).toBe(false);
    expect(a.ship).toBe(false);
  });
  it("lets a manager revert Prepared back to New, and Shipped back to Prepared, but not a superadmin-only Delivered reversal", () => {
    expect(actionsFor(order({ status: "Prepared" }), "manager", "x").revertToNew).toBe(true);
    expect(actionsFor(order({ status: "New" }), "manager", "x").revertToNew).toBe(false);
    expect(actionsFor(order({ status: "Out For Delivery" }), "manager", "x").revertToPrepared).toBe(true);
    expect(actionsFor(order({ status: "Prepared" }), "manager", "x").revertToPrepared).toBe(false);
    expect(actionsFor(order({ status: "Delivered" }), "manager", "x").revertToShipped).toBe(false);
  });
  it("restricts reverting a Delivered order back to Shipped to superadmin only", () => {
    expect(actionsFor(order({ status: "Delivered" }), "superadmin", "x").revertToShipped).toBe(true);
    for (const role of ["manager", "saler", "follow-up"] as const) {
      expect(actionsFor(order({ status: "Delivered" }), role, "x").revertToShipped).toBe(false);
    }
    expect(actionsFor(order({ status: "Out For Delivery" }), "superadmin", "x").revertToShipped).toBe(false);
  });
  it("lets a saler edit, cancel, and schedule a New order regardless of who created it, but never prepare/ship", () => {
    const a = actionsFor(
      order({ status: "New", createdBy: "saler-1" }),
      "saler",
      "saler-1",
    );
    expect(a.edit).toBe(true);
    expect(a.cancel).toBe(true);
    expect(a.schedule).toBe(true);
    expect(a.prepare).toBe(false);
    expect(a.ship).toBe(false);
  });
  it("full sales-team collaboration: a different saler gets the exact same actions on a teammate's order, not fewer", () => {
    const owner = actionsFor(
      order({ status: "New", createdBy: "saler-1" }),
      "saler",
      "saler-1",
    );
    const teammate = actionsFor(
      order({ status: "New", createdBy: "saler-1" }),
      "saler",
      "saler-2",
    );
    expect(teammate).toEqual(owner);
    expect(teammate).toEqual({
      edit: true,
      cancel: true,
      schedule: true,
      reschedule: false,
      prepare: false,
      ship: false,
      revertToNew: false,
      revertToPrepared: false,
      revertToShipped: false,
      deliver: false,
      returns: false,
    });
  });
  it("lets follow-up mark delivery only while stock is actually out and undelivered", () => {
    const outstanding = order({
      status: "Out For Delivery",
      items: [
        item({
          dispatchedQuantity: 3,
          deliveredQuantity: 1,
          returnedQuantity: 0,
        }),
      ],
    });
    const a = actionsFor(outstanding, "follow-up", "follow-1");
    expect(a.deliver).toBe(true);
    expect(a.returns).toBe(true);
  });
  it("hides deliver once every dispatched unit has been accounted for", () => {
    const settled = order({
      status: "Out For Delivery",
      items: [
        item({
          dispatchedQuantity: 3,
          deliveredQuantity: 3,
          returnedQuantity: 0,
        }),
      ],
    });
    const a = actionsFor(settled, "follow-up", "follow-1");
    expect(a.deliver).toBe(false);
  });
  it("still allows returns on a Delivered order while units remain unreturned", () => {
    const delivered = order({
      status: "Delivered",
      items: [
        item({
          dispatchedQuantity: 5,
          deliveredQuantity: 5,
          returnedQuantity: 0,
        }),
      ],
    });
    const a = actionsFor(delivered, "follow-up", "follow-1");
    expect(a.deliver).toBe(false);
    expect(a.returns).toBe(true);
  });
  it("hides returns once everything dispatched has already been returned", () => {
    const fullyReturned = order({
      status: "Delivered",
      items: [
        item({
          dispatchedQuantity: 5,
          deliveredQuantity: 0,
          returnedQuantity: 5,
        }),
      ],
    });
    const a = actionsFor(fullyReturned, "follow-up", "follow-1");
    expect(a.returns).toBe(false);
  });
});
describe("whatsappLink", () => {
  it("converts a local 07XXXXXXXXX number to the wa.me international form", () => {
    expect(whatsappLink("07701234567")).toBe("https://wa.me/9647701234567");
  });
  it("strips non-digit characters before converting", () => {
    expect(whatsappLink("077-012 34567")).toBe("https://wa.me/9647701234567");
  });
  it("falls back to stripped digits unchanged when there's no leading 0", () => {
    expect(whatsappLink("9647701234567")).toBe("https://wa.me/9647701234567");
  });
});
describe("instagramDmLink", () => {
  it("builds an ig.me DM link from a bare username", () => {
    expect(instagramDmLink("sinuora.shop")).toBe("https://ig.me/m/sinuora.shop");
  });
  it("strips a leading @ before building the link", () => {
    expect(instagramDmLink("@sinuora.shop")).toBe("https://ig.me/m/sinuora.shop");
  });
  it("trims surrounding whitespace", () => {
    expect(instagramDmLink("  sinuora.shop  ")).toBe("https://ig.me/m/sinuora.shop");
  });
  it("returns undefined for an undefined username", () => {
    expect(instagramDmLink(undefined)).toBeUndefined();
  });
  it("returns undefined for an empty or whitespace-only username", () => {
    expect(instagramDmLink("")).toBeUndefined();
    expect(instagramDmLink("   ")).toBeUndefined();
  });
});
