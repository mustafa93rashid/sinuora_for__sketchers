import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { AlertTriangle, Truck } from "lucide-react";
import { api, query, requestKey } from "../lib/api";
import { admin, available, cn, date, variantImage } from "../lib/utils";
import { useAuth } from "../lib/auth";
import type { Variant, Product, Movement } from "../lib/types";
import {
  PageTitle,
  Loading,
  ErrorBox,
  Pager,
  Button,
  Modal,
  FieldsForm,
  Badge,
  PANEL_CLASS,
  enumLabel,
} from "../components/ui";
import { DataTable } from "../components/DataTable";
import { IncomingBatchesManager } from "../components/IncomingBatches";
const AVAILABILITY_OPTIONS = [
  { value: "", label: "كل حالات التوفر" },
  { value: "available_now", label: "متوفر الآن" },
  { value: "incoming", label: "قيد الوصول" },
  { value: "available_now_and_incoming", label: "متوفر الآن وقيد الوصول" },
  { value: "preorder", label: "متاح للحجز المسبق" },
  { value: "out_of_stock", label: "نافد" },
  { value: "overdue", label: "متأخر الوصول" },
];
export function Inventory() {
  const { user } = useAuth(),
    cache = useQueryClient();
  const [params, setParams] = useSearchParams(),
    [selection, setSelection] = useState<{
      variant: Variant;
      mode: "add" | "adjust";
    } | null>(null),
    [key] = useState(() => requestKey());
  const page = Number(params.get("page")) || 1;
  const filter = {
    product: params.get("product") || "",
    color: params.get("color") || "",
    size: params.get("size") || "",
    sku: params.get("sku") || "",
    lowStock: params.get("lowStock") ?? "",
    isActive: params.get("isActive") || "true",
    availability: params.get("availability") || "",
  };
  const result = useQuery({
    queryKey: ["inventory", page, filter],
    queryFn: () =>
      api<{ variants: Variant[] }>(
        `/inventory${query({ ...filter, page, limit: 15 })}`,
      ),
  });
  const products = useQuery({
    queryKey: ["products", "inventory-filter"],
    queryFn: () => api<{ products: Product[] }>("/products?limit=100"),
  });
  function set(k: string, v: string) {
    setParams((prev) => {
      prev.set(k, v);
      if (k !== "page") prev.delete("page");
      return prev;
    });
  }
  return (
    <>
      <PageTitle
        title="المخزون"
        description="اطّلع على المتاح. حافظ على حركة مجموعتك."
      />
      <section className={PANEL_CLASS}>
        <div
          className={
            "toolbar [padding:18px_21px] [border-bottom:1px_solid_var(--border)] flex items-center justify-between gap-[15px] flex-wrap [&>input]:max-w-[350px] [&_select]:text-[11px] max-[768px]:[padding:14px] max-[768px]:gap-[15px] max-[768px]:items-stretch inventory-filters grid [grid-template-columns:1.1fr_.7fr_.6fr_.9fr_.7fr_.6fr_.9fr] [&_.field>span]:text-[10px] min-[768px]:max-[1200px]:grid-cols-[repeat(3,_1fr)] max-[768px]:grid max-[768px]:[grid-template-columns:1fr_1fr] max-[768px]:[&_.field:first-child]:col-span-2"
          }
        >
          <label
            className={
              "field flex flex-col gap-[7px] min-w-0 [&>span]:text-[11px] [&>span]:font-[550] [&>span]:text-[#607c7e] [&_select]:w-full [&_small]:text-[10px]"
            }
          >
            <span>المنتج</span>
            <select
              value={filter.product}
              onChange={(e) => set("product", e.target.value)}
              disabled={products.isError}
            >
              <option value="">جميع المنتجات</option>
              {products.data?.data.products.map((p) => (
                <option value={p._id} key={p._id}>
                  {p.name}
                </option>
              ))}
            </select>
            {products.isError && (
              <small className={"text-[#a24b43]"}>
                تعذّر تحميل قائمة المنتجات.{" "}
                <button
                  type="button"
                  className={"text-link text-primary font-semibold"}
                  onClick={() => void products.refetch()}
                >
                  إعادة المحاولة
                </button>
              </small>
            )}
          </label>
          <label
            className={
              "field flex flex-col gap-[7px] min-w-0 [&>span]:text-[11px] [&>span]:font-[550] [&>span]:text-[#607c7e] [&_select]:w-full [&_small]:text-[10px]"
            }
          >
            <span>اللون</span>
            <input
              placeholder="جميع الألوان"
              value={filter.color}
              onChange={(e) => set("color", e.target.value)}
            />
          </label>
          <label
            className={
              "field flex flex-col gap-[7px] min-w-0 [&>span]:text-[11px] [&>span]:font-[550] [&>span]:text-[#607c7e] [&_select]:w-full [&_small]:text-[10px]"
            }
          >
            <span>المقاس</span>
            <select
              value={filter.size}
              onChange={(e) => set("size", e.target.value)}
            >
              <option value="">جميع المقاسات</option>
              {Array.from({ length: 13 }, (_, i) => 36 + i * 0.5).map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
          <label
            className={
              "field flex flex-col gap-[7px] min-w-0 [&>span]:text-[11px] [&>span]:font-[550] [&>span]:text-[#607c7e] [&_select]:w-full [&_small]:text-[10px]"
            }
          >
            <span>رمز الصنف (SKU)</span>
            <input
              placeholder="بحث برمز الصنف"
              value={filter.sku}
              onChange={(e) => set("sku", e.target.value)}
            />
          </label>
          <label
            className={
              "field flex flex-col gap-[7px] min-w-0 [&>span]:text-[11px] [&>span]:font-[550] [&>span]:text-[#607c7e] [&_select]:w-full [&_small]:text-[10px]"
            }
          >
            <span>الحد الأقصى للمتاح</span>
            <input
              type="number"
              min="0"
              step="1"
              placeholder="أي كمية"
              value={filter.lowStock}
              onChange={(e) => set("lowStock", e.target.value)}
            />
          </label>
          <label
            className={
              "field flex flex-col gap-[7px] min-w-0 [&>span]:text-[11px] [&>span]:font-[550] [&>span]:text-[#607c7e] [&_select]:w-full [&_small]:text-[10px]"
            }
          >
            <span>الحالة</span>
            <select
              value={filter.isActive}
              onChange={(e) => set("isActive", e.target.value)}
            >
              <option value="true">نشط</option>
              <option value="false">مؤرشف</option>
            </select>
          </label>
          <label
            className={
              "field flex flex-col gap-[7px] min-w-0 [&>span]:text-[11px] [&>span]:font-[550] [&>span]:text-[#607c7e] [&_select]:w-full [&_small]:text-[10px]"
            }
          >
            <span>التوفر</span>
            <select
              value={filter.availability}
              onChange={(e) => set("availability", e.target.value)}
            >
              {AVAILABILITY_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        {result.isPending ? (
          <Loading />
        ) : result.error ? (
          <ErrorBox error={result.error} retry={() => void result.refetch()} />
        ) : (
          <>
            <DataTable
              rows={result.data.data.variants}
              columns={[
                {
                  header: "المنتج / الصنف",
                  cell: ({ row }) => {
                    const v = row.original,
                      p = v.product as Product,
                      img = variantImage(v);
                    return (
                      <div
                        className={
                          "flex items-center gap-[10px] [&_img]:w-[34px] [&_img]:h-[34px] [&_img]:rounded-[7px] [&_img]:object-cover [&_img]:shrink-0 [&_img]:[border:1px_solid_var(--border)]"
                        }
                      >
                        {img && <img src={img.url} alt="" />}
                        <div>
                          <Link
                            className={
                              "text-link text-primary font-semibold inline-flex items-center gap-[7px] [&:hover]:underline"
                            }
                            to={`/products/${p?._id}`}
                          >
                            {p?.name || "منتج غير متاح"}
                          </Link>
                          <small>
                            {v.color} · EU {v.size} · {v.sku || p?.modelCode}
                          </small>
                        </div>
                      </div>
                    );
                  },
                },
                { header: "في المخزون", accessorKey: "stockQuantity" },
                { header: "محجوز", accessorKey: "reservedQuantity" },
                {
                  header: "المتاح",
                  cell: ({ row }) => (
                    <span
                      className={
                        available(row.original) <= 5
                          ? "stock-count text-[10px] text-[#af803c] bg-[#fbf4e8] [padding:4px_7px] rounded-[5px] whitespace-nowrap"
                          : "available-count font-[650] text-primary"
                      }
                    >
                      {available(row.original)}
                    </span>
                  ),
                },
                {
                  header: "قيد الوصول",
                  cell: ({ row }) =>
                    row.original.incomingQuantity ? (
                      <span
                        className={
                          "inline-flex items-center gap-[4px] text-[10px] font-semibold text-[#2f6fb0] bg-[#eaf2fb] [padding:4px_7px] rounded-[5px] whitespace-nowrap"
                        }
                      >
                        <Truck size={11} /> {row.original.incomingQuantity}
                      </span>
                    ) : (
                      <span className={"text-[#b7c4c2]"}>—</span>
                    ),
                },
                {
                  header: "المحجوز مسبقاً",
                  cell: ({ row }) => row.original.preReservedQuantity || 0,
                },
                {
                  header: "المتاح للحجز المسبق",
                  cell: ({ row }) =>
                    row.original.availableForPreOrder ? (
                      <strong className={"text-[#2f6fb0]"}>
                        {row.original.availableForPreOrder}
                      </strong>
                    ) : (
                      0
                    ),
                },
                {
                  header: "تاريخ الوصول المتوقع",
                  cell: ({ row }) =>
                    row.original.nearestEstimatedArrivalDate ? (
                      <span
                        className={cn(
                          "inline-flex items-center gap-[4px] text-[10px] whitespace-nowrap",
                          (row.original.overdueIncomingBatches ?? 0) > 0
                            ? "text-[#af433a] font-semibold"
                            : "text-[#51706e]",
                        )}
                      >
                        {(row.original.overdueIncomingBatches ?? 0) > 0 && (
                          <AlertTriangle size={11} />
                        )}
                        {date(row.original.nearestEstimatedArrivalDate)}
                      </span>
                    ) : (
                      <span className={"text-[#b7c4c2]"}>—</span>
                    ),
                },
                { header: "محجور", accessorKey: "quarantinedQuantity" },
                {
                  header: "الإجراءات",
                  cell: ({ row }) => (
                    <div
                      className={
                        "inline-actions flex gap-[5px] items-center flex-wrap [&_.btn]:text-[10px] [&_.btn]:min-h-[35px] max-[768px]:gap-[8px] max-[768px]:[&_.btn]:min-h-[42px]"
                      }
                    >
                      {typeof row.original.product === "object" && (
                        <IncomingBatchesManager
                          variant={row.original}
                          product={row.original.product}
                        />
                      )}
                      {admin(user?.role) && (
                        <>
                          <Button
                            variant="ghost"
                            onClick={() =>
                              setSelection({
                                variant: row.original,
                                mode: "add",
                              })
                            }
                          >
                            إضافة
                          </Button>
                          <Button
                            variant="ghost"
                            onClick={() =>
                              setSelection({
                                variant: row.original,
                                mode: "adjust",
                              })
                            }
                          >
                            تسوية
                          </Button>
                        </>
                      )}
                    </div>
                  ),
                },
              ]}
            />
            <Pager
              page={page}
              pagination={result.data.pagination}
              onChange={(p) => set("page", String(p))}
            />
          </>
        )}
      </section>
      <p
        className={
          "muted text-muted-foreground font-normal helper-note text-[11px] max-[768px]:text-[10px]"
        }
      >
        المتاح = المخزون − المحجوز. تُتابَع العناصر المحجورة بشكل منفصل ولا يمكن
        بيعها.
      </p>
      <Modal
        title={selection?.mode === "add" ? "إضافة مخزون" : "تسوية المخزون"}
        open={!!selection}
        onOpenChange={(v) => !v && setSelection(null)}
        description={
          selection
            ? `${(selection.variant.product as Product).name} · ${selection.variant.color} · EU ${selection.variant.size}`
            : ""
        }
      >
        {selection && (
          <>
            {(() => {
              const img = variantImage(selection.variant);
              return img ? (
                <img
                  src={img.url}
                  alt=""
                  className={
                    "w-[56px] h-[56px] rounded-[8px] object-cover [border:1px_solid_var(--border)] mb-[14px]"
                  }
                />
              ) : null;
            })()}
            <FieldsForm
              key={`${selection.variant._id}-${selection.mode}`}
              submit={
                selection.mode === "add" ? "إضافة مخزون" : "تأكيد التسوية"
              }
              fields={[
                {
                  name: "quantity",
                  label:
                    selection.mode === "add"
                      ? "الكمية المُضافة"
                      : "إجمالي المخزون الجديد",
                  type: "number",
                  required: true,
                  min:
                    selection.mode === "add"
                      ? 1
                      : selection.variant.reservedQuantity,
                  step: 1,
                  value:
                    selection.mode === "add"
                      ? 1
                      : selection.variant.stockQuantity,
                  hint: `المخزون الحالي: ${selection.variant.stockQuantity}. المحجوز: ${selection.variant.reservedQuantity}.`,
                },
                { name: "reason", label: "السبب", required: true },
                { name: "note", label: "ملاحظة", type: "textarea" },
              ]}
              onSubmit={async (data) => {
                const body = {
                  ...(selection.mode === "add"
                    ? { quantity: Number(data.get("quantity")) }
                    : { newQuantity: Number(data.get("quantity")) }),
                  reason: String(data.get("reason")),
                  note: String(data.get("note")),
                };
                await api(
                  `/inventory/variant/${selection.variant._id}/${selection.mode}`,
                  {
                    method: selection.mode === "add" ? "POST" : "PATCH",
                    body,
                    key: key({
                      variant: selection.variant._id,
                      mode: selection.mode,
                      ...body,
                    }),
                  },
                );
                await Promise.all([
                  cache.invalidateQueries({ queryKey: ["inventory"] }),
                  cache.invalidateQueries({ queryKey: ["movements"] }),
                  cache.invalidateQueries({ queryKey: ["overview"] }),
                  cache.invalidateQueries({ queryKey: ["products"] }),
                ]);
                setSelection(null);
              }}
            />
          </>
        )}
      </Modal>
    </>
  );
}
export function Movements() {
  const [params, setParams] = useSearchParams();
  const page = Number(params.get("page")) || 1,
    type = params.get("type") || "";
  const result = useQuery({
    queryKey: ["movements", page, type],
    queryFn: () =>
      api<{ transactions: Movement[] }>(
        `/inventory/transactions${query({ page, type, limit: 20 })}`,
      ),
  });
  return (
    <>
      <PageTitle
        title="حركات المخزون"
        description="سجل قابل للتتبع لكل تغيير في المخزون."
      />
      <section className={PANEL_CLASS}>
        <div
          className={
            "toolbar [padding:18px_21px] [border-bottom:1px_solid_var(--border)] flex items-center justify-between gap-[15px] flex-wrap [&>input]:max-w-[350px] [&_select]:text-[11px] max-[768px]:[padding:14px] max-[768px]:gap-[15px] max-[768px]:items-stretch"
          }
        >
          <select
            aria-label="نوع الحركة"
            value={type}
            onChange={(e) => setParams({ type: e.target.value })}
          >
            <option value="">جميع أنواع الحركات</option>
            {[
              "IN",
              "RESERVE",
              "RELEASE_RESERVE",
              "SALE",
              "RETURN",
              "QUARANTINE_RETURN",
              "ADJUSTMENT",
            ].map((t) => (
              <option key={t} value={t}>
                {enumLabel(t.replaceAll("_", " "))}
              </option>
            ))}
          </select>
        </div>
        {result.isPending ? (
          <Loading />
        ) : result.error ? (
          <ErrorBox error={result.error} retry={() => void result.refetch()} />
        ) : (
          <>
            <DataTable
              rows={result.data.data.transactions}
              columns={[
                {
                  header: "الحركة",
                  cell: ({ row }) => (
                    <Badge>{row.original.type.replaceAll("_", " ")}</Badge>
                  ),
                },
                {
                  header: "الصنف",
                  cell: ({ row }) => {
                    const p = row.original.variant?.product as Product,
                      img = row.original.variant
                        ? variantImage(row.original.variant)
                        : undefined;
                    return (
                      <div
                        className={
                          "flex items-center gap-[10px] [&_img]:w-[34px] [&_img]:h-[34px] [&_img]:rounded-[7px] [&_img]:object-cover [&_img]:shrink-0 [&_img]:[border:1px_solid_var(--border)]"
                        }
                      >
                        {img && <img src={img.url} alt="" />}
                        <div>
                          {p?.name || "منتج غير متاح"}
                          <small>
                            {row.original.variant?.color} · EU{" "}
                            {row.original.variant?.size}
                          </small>
                        </div>
                      </div>
                    );
                  },
                },
                { header: "الكمية", accessorKey: "quantity" },
                { header: "السبب", accessorKey: "reason" },
                {
                  header: "عضو الفريق",
                  cell: ({ row }) => row.original.performedBy?.fullName || "—",
                },
                {
                  header: "التاريخ",
                  cell: ({ row }) => date(row.original.createdAt),
                },
                {
                  header: "الطلب",
                  cell: ({ row }) =>
                    typeof row.original.order === "object" &&
                    row.original.order ? (
                      <Link
                        className={
                          "text-link text-primary font-semibold inline-flex items-center gap-[7px] [&:hover]:underline"
                        }
                        to={`/orders/${row.original.order._id}`}
                      >
                        {row.original.order.orderNumber}
                      </Link>
                    ) : (
                      "—"
                    ),
                },
              ]}
            />
            <Pager
              page={page}
              pagination={result.data.pagination}
              onChange={(p) => setParams({ page: String(p), type })}
            />
          </>
        )}
      </section>
    </>
  );
}
