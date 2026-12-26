import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "react-router-dom";
import type { ColumnDef } from "@tanstack/react-table";
import { ArrowUpRight, MessageCircle, Pencil, Plus, StickyNote } from "lucide-react";
import { api, query } from "../lib/api";
import { useAuth } from "../lib/auth";
import { money, date, whatsappLink, variantImage } from "../lib/utils";
import { sortedGovernorates } from "../lib/governorates";
import type { CustomerProfile, CustomerPreferences, Order } from "../lib/types";
import {
  PageTitle,
  Loading,
  ErrorBox,
  Empty,
  Pager,
  Badge,
  Button,
  Modal,
  FieldsForm,
  RankedList,
  PANEL_CLASS,
  PANEL_PADDED_CLASS,
  PANEL_HEADING_CLASS,
} from "../components/ui";
import { DataTable } from "../components/DataTable";

interface CustomerDetailResponse {
  customer: CustomerProfile;
  preferences: CustomerPreferences;
  orders: Order[];
  ordersPagination: { page: number; limit: number; total: number; totalPages: number; hasNextPage: boolean; hasPreviousPage: boolean };
}

function OrderHistoryTable({ rows }: { rows: Order[] }) {
  const columns: ColumnDef<Order>[] = [
    {
      header: "الطلب",
      accessorKey: "orderNumber",
      cell: ({ row }) => (
        <Link
          className={
            "[&:hover]:underline flex gap-[7px] items-center text-[#467b79] text-[10px] font-semibold whitespace-nowrap"
          }
          to={`/orders/${row.original._id}`}
        >
          {row.original.orderNumber}
          <ArrowUpRight size={13} />
        </Link>
      ),
    },
    {
      header: "المنتجات",
      cell: ({ row }) => (
        <div className={"flex flex-col gap-[6px]"}>
          {row.original.items.map((i) => {
            const img = variantImage({
              imageId: typeof i.variant === "string" ? null : i.variant.imageId,
              product: i.product,
            });
            return (
              <div key={i._id} className={"flex items-center gap-[8px]"}>
                {img ? (
                  <img
                    className={"w-[26px] h-[26px] shrink-0 rounded-[6px] object-cover [border:1px_solid_#e4ece7]"}
                    src={img.url}
                    alt=""
                  />
                ) : (
                  <span
                    className={
                      "flex items-center justify-center w-[26px] h-[26px] shrink-0 [border:1px_solid_#e4ece7] rounded-[6px] bg-[#f1f5ef] text-[#9aaa98] text-[11px]"
                    }
                  >
                    {i.productSnapshot.name[0]}
                  </span>
                )}
                <small className={"text-[10px] text-[#637a7d]"}>
                  {i.productSnapshot.name} · {i.productSnapshot.color} · EU {i.productSnapshot.size} × {i.quantity}
                </small>
              </div>
            );
          })}
        </div>
      ),
    },
    {
      header: "تاريخ الطلب",
      accessorKey: "createdAt",
      cell: ({ row }) => date(row.original.createdAt),
    },
    {
      header: "مبلغ الطلب",
      cell: ({ row }) => money(row.original.totalAmount - row.original.deliveryFee),
    },
    {
      header: "رسوم التوصيل",
      accessorKey: "deliveryFee",
      cell: ({ row }) => money(row.original.deliveryFee),
    },
    {
      header: "الحالة",
      cell: ({ row }) => <Badge>{row.original.status}</Badge>,
    },
  ];
  return <DataTable rows={rows} columns={columns} />;
}

export function CustomerDetail() {
  const { id } = useParams();
  const { user } = useAuth();
  const cache = useQueryClient();
  const navigate = useNavigate();
  const canManage = user?.role !== "follow-up";
  const [page, setPage] = useState(1);
  const [modal, setModal] = useState<"" | "profile" | "notes">("");

  const result = useQuery({
    queryKey: ["customer", id, page],
    queryFn: () => api<CustomerDetailResponse>(`/customers/${id}${query({ page, limit: 10 })}`),
  });

  const data = result.data?.data;
  const customer = data?.customer;

  const done = () => {
    void cache.invalidateQueries({ queryKey: ["customer", id] });
    setModal("");
  };

  if (result.isPending) return <Loading />;
  if (result.error) return <ErrorBox error={result.error} retry={() => void result.refetch()} />;
  if (!customer) return <Empty title="العميل غير موجود" />;

  const completedOrders = customer.completedOrders;
  const averageCompletedOrderValue =
    customer.merchandiseAmount !== undefined && completedOrders > 0
      ? Math.round(customer.merchandiseAmount / completedOrders)
      : undefined;
  const returnRate = completedOrders > 0 ? Math.round((customer.returnedOrders / completedOrders) * 100) : 0;

  return (
    <>
      <PageTitle
        title={customer.name || "بدون اسم"}
        description={customer.username ? `@${customer.username}` : customer.normalizedPhone}
        action={
          <div className={"flex gap-[10px] flex-wrap"}>
            <a
              href={whatsappLink(customer.normalizedPhone)}
              target="_blank"
              rel="noreferrer"
              className={
                "btn inline-flex items-center gap-[8px] [border:1px_solid_#dfe7e7] text-[#355052] rounded-[8px] text-[12px] font-semibold [padding:10px_16px] bg-white [&:hover]:bg-[#f3f8f7]"
              }
            >
              <MessageCircle size={15} />
              واتساب
            </a>
            {canManage && (
              <>
                <Button variant="secondary" onClick={() => setModal("profile")}>
                  <Pencil size={14} />
                  تعديل
                </Button>
                <Button
                  onClick={() =>
                    navigate("/orders/new", {
                      state: {
                        prefillCustomer: {
                          name: customer.name,
                          username: customer.username,
                          normalizedPhone: customer.normalizedPhone,
                          secondaryPhone: customer.secondaryPhone,
                          governorate: customer.governorate,
                          city: customer.city,
                          nearestLandmark: customer.nearestLandmark,
                          alwaseetCityId: customer.alwaseetCityId,
                          alwaseetRegionId: customer.alwaseetRegionId,
                        },
                      },
                    })
                  }
                >
                  <Plus size={15} />
                  طلب جديد
                </Button>
              </>
            )}
          </div>
        }
      />
      <div className={"flex items-center gap-[10px] mb-[22px]"}>
        <Badge>{customer.loyaltyTier}</Badge>
        <span className={"tabular-nums text-[12px] text-[#637a7d]"} dir="ltr">
          {customer.normalizedPhone}
        </span>
      </div>
      <div className={"grid grid-cols-3 gap-[20px] max-[1100px]:grid-cols-1"}>
        <div className={"min-w-0"}>
          <section className={PANEL_PADDED_CLASS}>
            <h2>المعلومات الشخصية</h2>
            <dl className={"grid grid-cols-2 gap-[14px] text-[11px] [&_dt]:text-[#8a9a9c] [&_dt]:mb-[4px] [&_dd]:text-[#2c4345] [&_dd]:font-medium"}>
              <div><dt>الاسم الكامل</dt><dd dir="auto">{customer.name || "—"}</dd></div>
              <div><dt>اسم المستخدم</dt><dd dir="auto">{customer.username ? `@${customer.username}` : "—"}</dd></div>
              <div><dt>الهاتف الأساسي</dt><dd className={"tabular-nums"} dir="ltr">{customer.normalizedPhone}</dd></div>
              <div><dt>الهاتف الثانوي</dt><dd className={"tabular-nums"} dir="ltr">{customer.secondaryPhone || "—"}</dd></div>
              <div><dt>المحافظة</dt><dd>{customer.governorate || "—"}</dd></div>
              <div><dt>المنطقة</dt><dd>{customer.city || "—"}</dd></div>
              <div className={"col-span-2"}><dt>أقرب نقطة دالة</dt><dd>{customer.nearestLandmark || "—"}</dd></div>
              <div className={"col-span-2"}><dt>تاريخ التسجيل</dt><dd>{date(customer.createdAt)}</dd></div>
            </dl>
            <div className={"mt-[18px] [border-top:1px_solid_var(--border)] pt-[16px]"}>
              <div className={"flex items-center justify-between mb-[8px]"}>
                <strong className={"text-[11px] text-[#2c4345]"}>الملاحظات الداخلية</strong>
                {canManage && (
                  <button
                    type="button"
                    aria-label="تعديل الملاحظات"
                    onClick={() => setModal("notes")}
                    className={"inline-flex items-center gap-[5px] text-[10px] text-primary font-semibold"}
                  >
                    <StickyNote size={13} />
                    تعديل
                  </button>
                )}
              </div>
              <p className={"text-[11px] text-[#637a7d] whitespace-pre-wrap [overflow-wrap:anywhere]"}>
                {customer.notes || "لا توجد ملاحظات."}
              </p>
            </div>
          </section>
          <section className={PANEL_PADDED_CLASS}>
            <h2>إحصائيات المشتريات</h2>
            <dl className={"grid grid-cols-2 gap-[14px] text-[11px] [&_dt]:text-[#8a9a9c] [&_dt]:mb-[4px] [&_dd]:text-[#2c4345] [&_dd]:font-semibold"}>
              <div><dt>إجمالي الطلبات</dt><dd>{customer.totalOrders}</dd></div>
              <div><dt>الطلبات المكتملة</dt><dd>{customer.completedOrders}</dd></div>
              <div><dt>الطلبات الملغاة</dt><dd>{customer.cancelledOrders}</dd></div>
              <div><dt>الطلبات المرتجعة</dt><dd>{customer.returnedOrders}</dd></div>
              <div><dt>الوحدات المشتراة الصافية</dt><dd>{customer.netUnits}</dd></div>
              <div><dt>معدل الإرجاع</dt><dd>{returnRate}%</dd></div>
              {customer.merchandiseAmount !== undefined && (
                <div><dt>إجمالي قيمة المشتريات</dt><dd>{money(customer.merchandiseAmount)}</dd></div>
              )}
              {averageCompletedOrderValue !== undefined && (
                <div><dt>متوسط قيمة الطلب المكتمل</dt><dd>{money(averageCompletedOrderValue)}</dd></div>
              )}
              <div><dt>أول عملية شراء</dt><dd>{customer.firstPurchaseAt ? date(customer.firstPurchaseAt) : "—"}</dd></div>
              <div><dt>آخر عملية شراء</dt><dd>{customer.lastPurchaseAt ? date(customer.lastPurchaseAt) : "—"}</dd></div>
            </dl>
          </section>
        </div>
        <div className={"col-span-2 min-w-0 max-[1100px]:col-span-1"}>
          <section className={PANEL_PADDED_CLASS}>
            <h2>تفضيلات العميل</h2>
            <div className={"grid grid-cols-3 gap-[20px] max-[768px]:grid-cols-1"}>
              <div>
                <p className={"text-[10px] text-[#8a9a9c] mb-[10px] font-semibold"}>المقاسات الأكثر شراءً</p>
                <RankedList
                  rows={data.preferences.sizes.map((s) => ({ label: `EU ${s.value}`, value: s.count }))}
                  emptyLabel="المقاسات"
                />
              </div>
              <div>
                <p className={"text-[10px] text-[#8a9a9c] mb-[10px] font-semibold"}>الألوان الأكثر شراءً</p>
                <RankedList
                  rows={data.preferences.colors.map((c) => ({ label: String(c.value), value: c.count }))}
                  emptyLabel="الألوان"
                />
              </div>
              <div>
                <p className={"text-[10px] text-[#8a9a9c] mb-[10px] font-semibold"}>الموديلات الأكثر شراءً</p>
                <RankedList
                  rows={data.preferences.models.map((m) => ({ label: String(m.value), value: m.count }))}
                  emptyLabel="الموديلات"
                />
              </div>
            </div>
          </section>
          <section className={PANEL_CLASS}>
            <div className={PANEL_HEADING_CLASS}>
              <div>
                <h2>سجل الطلبات</h2>
                <p className={"muted text-muted-foreground font-normal"}>كل طلبات هذا العميل، الأحدث أولًا.</p>
              </div>
            </div>
            {!data.orders.length ? (
              <Empty title="لا توجد طلبات بعد" description="سيظهر هنا أول طلب لهذا العميل." />
            ) : (
              <>
                <OrderHistoryTable rows={data.orders} />
                <Pager pagination={data.ordersPagination} page={page} onChange={setPage} />
              </>
            )}
          </section>
        </div>
      </div>
      <Modal
        open={modal === "profile"}
        onOpenChange={(v) => !v && setModal("")}
        title="تعديل بيانات العميل"
      >
        <FieldsForm
          key={`profile-${customer._id}`}
          fields={[
            { name: "name", label: "الاسم الكامل", value: customer.name ?? "" },
            { name: "username", label: "اسم المستخدم", value: customer.username ?? "" },
            { name: "secondaryPhone", label: "الهاتف الثانوي", type: "tel", value: customer.secondaryPhone ?? "" },
            {
              name: "governorate",
              label: "المحافظة",
              value: customer.governorate ?? "",
              options: sortedGovernorates().map((g) => ({ value: g, label: g })),
            },
            { name: "city", label: "المنطقة", value: customer.city ?? "" },
            { name: "nearestLandmark", label: "أقرب نقطة دالة", value: customer.nearestLandmark ?? "" },
          ]}
          onSubmit={async (data) => {
            await api(`/customers/${id}`, { method: "PATCH", body: Object.fromEntries(data) });
            done();
          }}
        />
      </Modal>
      <Modal
        open={modal === "notes"}
        onOpenChange={(v) => !v && setModal("")}
        title="تعديل الملاحظات الداخلية"
      >
        <FieldsForm
          key={`notes-${customer._id}`}
          fields={[{ name: "notes", label: "الملاحظات", type: "textarea", value: customer.notes }]}
          onSubmit={async (data) => {
            await api(`/customers/${id}`, { method: "PATCH", body: Object.fromEntries(data) });
            done();
          }}
        />
      </Modal>
    </>
  );
}
