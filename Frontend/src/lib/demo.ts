import type { Product, Variant, Order, OrderStats, User } from "./types";
export const demoUser: User = {
  _id: "demo-user",
  fullName: "أحمد كريم",
  email: "ahmed@example.com",
  role: "superadmin",
  isActive: true,
  isAccountActivated: true,
};
export const demoProducts: Product[] = [
  ["Go Walk Flex", "124952", "Walking", 79000],
  ["Uno Stand on Air", "73690", "Lifestyle", 95000],
  ["Arch Fit 2.0", "150067", "Walking", 110000],
  ["D’Lites Fresh Start", "11931", "Lifestyle", 89000],
  ["Summits Daily", "12980", "Training", 69000],
  ["Slip-ins Ultra Flex", "149710", "Walking", 99000],
].map((p, i) => ({
  _id: `product-${i}`,
  name: String(p[0]),
  modelCode: String(p[1]),
  category: String(p[2]),
  brand: "Skechers",
  description: "راحة يومية بتصميم مدروس.",
  defaultSalePrice: Number(p[3]),
  costPrice: 45000,
  images: [],
  isActive: true,
}));
export const demoVariants: Variant[] = demoProducts.flatMap((p, i) =>
  [38, 39, 40].map((size, j) => ({
    _id: `variant-${i}-${j}`,
    product: p,
    color: ["Ivory", "Black", "Sage"][j],
    size,
    sku: `SK-${p.modelCode}-${size}`,
    stockQuantity: i === 2 ? j + 1 : 12 + i * 3 + j,
    reservedQuantity: i === 2 ? 0 : j + 2,
    quarantinedQuantity: 0,
    isActive: true,
  })),
);
// Products page's card redesign needs an inventorySummary - mirrors the
// Backend's catalogHelper.buildProductInventorySummary math (sum active
// variants' stock/reserved, stock x price for the money fields) so the
// offline preview mode shows the same shape of data as the real API,
// rather than silently rendering a zeroed-out card.
function demoInventorySummaryFor(product: Product): NonNullable<Product["inventorySummary"]> {
  const variants = demoVariants.filter(
    (v) =>
      (typeof v.product === "object" ? v.product._id : v.product) ===
        product._id && v.isActive,
  );
  const totalStockQuantity = variants.reduce((sum, v) => sum + v.stockQuantity, 0);
  const totalReservedQuantity = variants.reduce((sum, v) => sum + v.reservedQuantity, 0);
  const totalPurchaseValue = totalStockQuantity * (product.costPrice ?? 0);
  const totalRetailValue = totalStockQuantity * product.defaultSalePrice;
  const expectedGrossProfit = totalRetailValue - totalPurchaseValue;

  return {
    totalStockQuantity,
    totalReservedQuantity,
    totalAvailableQuantity: totalStockQuantity - totalReservedQuantity,
    totalIncomingQuantity: 0,
    totalPurchaseValue,
    totalRetailValue,
    expectedGrossProfit,
    grossProfitMargin:
      totalRetailValue > 0
        ? Number(((expectedGrossProfit / totalRetailValue) * 100).toFixed(2))
        : 0,
  };
}
export const demoOrders: Order[] = [
  "New",
  "Preparing",
  "Prepared",
  "Out For Delivery",
  "Delivered",
  "Partially Returned",
  "Scheduled",
  "Delivered",
].map((status, i) => ({
  _id: `order-${i}`,
  orderNumber: `SN-104${8 - i}`,
  customer: {
    name: [
      "نور حسن",
      "عمر علي",
      "سارة أحمد",
      "زيد كريم",
      "لينا خالد",
      "حسن عباس",
      "مايا سعد",
      "علي مصطفى",
    ][i],
    phone: "07700000000",
    address: "عنوان توصيل تجريبي",
    governorate: ["بغداد", "أربيل", "البصرة", "بغداد"][i % 4],
    city: "وسط المدينة",
  },
  items: [
    {
      _id: `item-${i}`,
      variant: demoVariants[i]._id,
      quantity: 1,
      unitPrice: 79000,
      totalPrice: 79000,
      dispatchedQuantity: i >= 3 ? 1 : 0,
      deliveredQuantity: status === "Delivered" ? 1 : 0,
      returnedQuantity: 0,
      productSnapshot: {
        name: demoProducts[i % 6].name,
        modelCode: demoProducts[i % 6].modelCode,
        color: "Ivory",
        size: 39,
      },
    },
  ],
  status: status as Order["status"],
  totalAmount: 84000,
  deliveryFee: 5000,
  discount: 0,
  notes: "",
  createdAt: new Date(Date.UTC(2026, 9, 26 - i, 10)).toISOString(),
  createdBy: "demo-user",
  ...(status === "Scheduled" && {
    schedulingReason: "انتظار تأكيد الزبون",
    scheduledFor: new Date(Date.UTC(2026, 9, 30, 11)).toISOString(),
    scheduledBy: demoUser,
  }),
}));
export async function demoRequest(path: string, method: string) {
  if (method !== "GET")
    throw new Error(
      "المعاينة للقراءة فقط. سجّل الدخول إلى خادمك لحفظ التغييرات.",
    );
  const url = new URL(path, "https://preview.local");
  const p = url.pathname,
    q = url.searchParams;
  const paginate = (rows: unknown[], key: string) => {
    const page = Number(q.get("page") || 1),
      limit = Number(q.get("limit") || 20);
    return {
      success: true,
      data: { [key]: rows.slice((page - 1) * limit, page * limit) },
      pagination: {
        page,
        total: rows.length,
        totalPages: Math.ceil(rows.length / limit),
      },
    };
  };
  if (p === "/orders/stats") {
    const rows = demoOrders;
    const count = (s: string) => rows.filter((o) => o.status === s).length;
    const deliveredRows = rows.filter((o) => o.status === "Delivered");
    const deliveredRevenue = deliveredRows.reduce(
      (sum, o) => sum + (o.deliveredAmount ?? o.totalAmount),
      0,
    );
    const stats: OrderStats = {
      totalOrders: rows.length,
      newOrders: count("New"),
      scheduledOrders: count("Scheduled"),
      preparingOrders: count("Preparing"),
      preparedOrders: count("Prepared"),
      dispatchedOrders: count("Out For Delivery"),
      deliveredOrders: deliveredRows.length,
      returnedOrders: count("Returned"),
      partiallyReturnedOrders: count("Partially Returned"),
      cancelledOrders: count("Cancelled"),
      totalOrderedUnits: rows.reduce(
        (sum, o) => sum + o.items.reduce((s, i) => s + i.quantity, 0),
        0,
      ),
      cancellationRate:
        Math.round((count("Cancelled") / rows.length) * 10000) / 100,
      returnRate:
        Math.round(
          ((count("Returned") + count("Partially Returned")) / rows.length) *
            10000,
        ) / 100,
      totalOrderValue: rows.reduce((sum, o) => sum + o.totalAmount, 0),
      deliveredRevenue,
      averageDeliveredOrderValue: deliveredRows.length
        ? Math.round(deliveredRevenue / deliveredRows.length)
        : 0,
    };
    return { success: true, data: { stats } };
  }
  if (p === "/orders")
    return paginate(
      demoOrders.filter((o) => {
        const status = q.get("status");
        return !status || status.split(",").includes(o.status);
      }),
      "orders",
    );
  if (p.startsWith("/orders/")) {
    const order = demoOrders.find((o) => o._id === p.split("/")[2]);
    if (!order) throw new Error("الطلب غير موجود");
    return {
      success: true,
      data: {
        order,
        history: [
          {
            _id: "history",
            fromStatus: "New",
            toStatus: order.status,
            changedBy: demoUser,
            createdAt: order.createdAt,
          },
        ],
      },
    };
  }
  if (p === "/products")
    return paginate(
      demoProducts
        .filter((p) =>
          `${p.name} ${p.modelCode}`
            .toLowerCase()
            .includes((q.get("search") || "").toLowerCase()),
        )
        .map((p) => ({ ...p, inventorySummary: demoInventorySummaryFor(p) })),
      "products",
    );
  if (p.startsWith("/products/")) {
    const product = demoProducts.find((x) => x._id === p.split("/")[2]);
    return {
      success: true,
      data: {
        product,
        variants: demoVariants.filter(
          (v) => (v.product as Product)._id === product?._id,
        ),
      },
    };
  }
  if (p === "/inventory/transactions") return paginate([], "transactions");
  if (p === "/inventory" || p === "/product-variants")
    return paginate(
      demoVariants.filter(
        (v) =>
          (!q.has("lowStock") ||
            v.stockQuantity - v.reservedQuantity <=
              Number(q.get("lowStock"))) &&
          (!q.get("product") ||
            (v.product as Product)._id === q.get("product")),
      ),
      "variants",
    );
  if (p.startsWith("/product-variants/product/"))
    return {
      success: true,
      data: {
        variants: demoVariants.filter(
          (v) => (v.product as Product)._id === p.split("/").pop(),
        ),
      },
    };
  if (p === "/users")
    return {
      success: true,
      data: [demoUser],
      pagination: {
        page: 1,
        limit: 1,
        total: 1,
        totalPages: 1,
        hasNextPage: false,
        hasPreviousPage: false,
      },
    };
  throw new Error("هذا العرض غير متاح في وضع المعاينة.");
}
