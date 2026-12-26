import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate, useSearchParams } from "react-router-dom";
import type { ColumnDef } from "@tanstack/react-table";
import {
  Search,
  MessageCircle,
  Download,
  Users,
  UserPlus,
  Repeat,
  Crown,
  Wallet,
  Receipt,
} from "lucide-react";
import { api, apiBase, query } from "../lib/api";
import { useAuth } from "../lib/auth";
import { money, date, whatsappLink, cn } from "../lib/utils";
import { sortedGovernorates } from "../lib/governorates";
import type { CustomerProfile, CustomerSegment, CustomerStats } from "../lib/types";
import {
  PageTitle,
  Loading,
  ErrorBox,
  Empty,
  Pager,
  Badge,
  Button,
  PANEL_CLASS,
} from "../components/ui";
import { StatCard } from "./Orders";
import { DataTable } from "../components/DataTable";

// ==================== Segmentation Tabs ====================
// Single source of truth shared by the tabs row and the segment counts -
// both read off the same /customers/stats response, matching the pattern
// Orders.tsx already uses for its own status tabs/KPI cards.

const SEGMENT_TABS: { value: CustomerSegment; label: string }[] = [
  { value: "all", label: "الكل" },
  { value: "1", label: "قطعة واحدة" },
  { value: "2", label: "قطعتان" },
  { value: "3", label: "3 قطع" },
  { value: "4", label: "4 قطع" },
  { value: "5", label: "5 قطع" },
  { value: "6+", label: "أكثر من 5 قطع" },
];

const SORT_OPTIONS: { value: string; label: string }[] = [
  { value: "lastPurchaseAt:desc", label: "الأحدث نشاطًا" },
  { value: "netUnits:desc", label: "الأكثر وحدات مشتراة" },
  { value: "merchandiseAmount:desc", label: "الأعلى قيمة شراء" },
  { value: "totalOrders:desc", label: "الأكثر طلبات" },
];

function CustomerTable({ rows }: { rows: CustomerProfile[] }) {
  const navigate = useNavigate();
  const hasFinancials = rows.some((c) => c.merchandiseAmount !== undefined);

  const columns: ColumnDef<CustomerProfile>[] = [
    {
      header: "العميل",
      cell: ({ row }) => (
        <div>
          <strong dir="auto">{row.original.name || "بدون اسم"}</strong>
          {row.original.username && <small dir="auto">@{row.original.username}</small>}
        </div>
      ),
    },
    {
      header: "رقم الهاتف",
      accessorKey: "normalizedPhone",
      cell: ({ row }) => (
        <span className={"tabular-nums"} dir="ltr">
          {row.original.normalizedPhone}
        </span>
      ),
    },
    {
      header: "المحافظة",
      cell: ({ row }) => row.original.governorate || "—",
    },
    {
      header: "المنطقة",
      cell: ({ row }) => row.original.city || "—",
    },
    {
      header: "الوحدات المشتراة",
      accessorKey: "netUnits",
      cell: ({ row }) => (
        <strong className={"tabular-nums"}>{row.original.netUnits}</strong>
      ),
    },
    { header: "إجمالي الطلبات", accessorKey: "totalOrders" },
    { header: "الطلبات المكتملة", accessorKey: "completedOrders" },
    // Omitted entirely (not just blanked) when the backend didn't send the
    // field at all - the follow-up role's financial-redaction rule.
    ...(hasFinancials
      ? [
          {
            header: "إجمالي المشتريات",
            accessorKey: "merchandiseAmount",
            cell: ({ row }: { row: { original: CustomerProfile } }) =>
              row.original.merchandiseAmount !== undefined
                ? money(row.original.merchandiseAmount)
                : "—",
          } satisfies ColumnDef<CustomerProfile>,
        ]
      : []),
    {
      header: "آخر عملية شراء",
      cell: ({ row }) =>
        row.original.lastPurchaseAt ? date(row.original.lastPurchaseAt) : "—",
    },
    {
      header: "تصنيف الولاء",
      cell: ({ row }) => <Badge>{row.original.loyaltyTier}</Badge>,
    },
    {
      header: "إجراءات",
      cell: ({ row }) => (
        <a
          href={whatsappLink(row.original.normalizedPhone)}
          target="_blank"
          rel="noreferrer"
          onClick={(e) => e.stopPropagation()}
          aria-label="تواصل عبر واتساب"
          className={
            "inline-flex items-center justify-center w-[30px] h-[30px] rounded-[7px] bg-[#eaf6f0] text-[#288475] [&:hover]:bg-[#dcf0e7]"
          }
        >
          <MessageCircle size={15} />
        </a>
      ),
    },
  ];

  return (
    <DataTable
      rows={rows}
      columns={columns}
      onRowClick={(c) => navigate(`/customers/${c._id}`)}
    />
  );
}

export function Customers() {
  const [search, setSearch] = useSearchParams();
  const { user } = useAuth();
  const canExport = user?.role !== "follow-up";

  const page = Number(search.get("page")) || 1,
    searchTerm = search.get("search") || "",
    governorate = search.get("governorate") || "",
    city = search.get("city") || "",
    loyaltyTier = search.get("loyaltyTier") || "",
    segment = (search.get("segment") as CustomerSegment) || "all",
    registeredFrom = search.get("registeredFrom") || "",
    registeredTo = search.get("registeredTo") || "",
    lastPurchaseFrom = search.get("lastPurchaseFrom") || "",
    lastPurchaseTo = search.get("lastPurchaseTo") || "",
    inactiveDays = search.get("inactiveDays") || "";
  const sortParam = search.get("sort") || "lastPurchaseAt:desc";
  const [sortBy, sortOrder] = sortParam.split(":") as [string, "asc" | "desc"];

  const [searchInput, setSearchInput] = useState(searchTerm);
  useEffect(() => setSearchInput(searchTerm), [searchTerm]);
  useEffect(() => {
    const handle = setTimeout(() => {
      if (searchInput !== searchTerm) set("search", searchInput);
    }, 400);
    return () => clearTimeout(handle);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchInput]);

  function set(k: string, v: string) {
    setSearch((prev) => {
      if (v) prev.set(k, v);
      else prev.delete(k);
      if (k !== "page") prev.delete("page");
      return prev;
    });
  }

  function clearFilters() {
    setSearch((prev) => {
      for (const k of [
        "search",
        "governorate",
        "city",
        "loyaltyTier",
        "segment",
        "sort",
        "page",
        "registeredFrom",
        "registeredTo",
        "lastPurchaseFrom",
        "lastPurchaseTo",
        "inactiveDays",
      ]) {
        prev.delete(k);
      }
      return prev;
    });
    setSearchInput("");
  }

  const hasActiveFilters = !!(
    searchTerm ||
    governorate ||
    city ||
    loyaltyTier ||
    (segment && segment !== "all") ||
    registeredFrom ||
    registeredTo ||
    lastPurchaseFrom ||
    lastPurchaseTo ||
    inactiveDays ||
    sortParam !== "lastPurchaseAt:desc"
  );

  const filterParams = {
    search: searchTerm,
    governorate,
    city,
    loyaltyTier,
    registeredFrom,
    registeredTo,
    lastPurchaseFrom,
    lastPurchaseTo,
    inactiveDays,
  };

  const statsQuery = useQuery({
    queryKey: ["customers", "stats"],
    queryFn: () => api<{ stats: CustomerStats }>("/customers/stats"),
  });

  const customersQuery = useQuery({
    queryKey: ["customers", { page, segment, sortBy, sortOrder, ...filterParams }],
    queryFn: () =>
      api<{ customers: CustomerProfile[] }>(
        `/customers${query({ page, limit: 20, segment, sortBy, sortOrder, ...filterParams })}`,
      ),
  });

  const stats = statsQuery.data?.data.stats;
  const customers = customersQuery.data?.data.customers ?? [];

  return (
    <>
      <PageTitle
        eyebrow="مساحة العمل"
        title="العملاء"
        description="إدارة بيانات العملاء، تصنيفاتهم، وسجل مشترياتهم."
      />
      {statsQuery.error ? (
        <ErrorBox error={statsQuery.error} retry={() => void statsQuery.refetch()} />
      ) : (
        <div
          className={
            "kpi-grid grid grid-cols-3 gap-[17px] mb-[28px] max-[1200px]:grid-cols-3 max-[768px]:grid-cols-2 max-[768px]:gap-[11px] max-[768px]:mb-[20px]"
          }
        >
          <StatCard label="إجمالي العملاء" value={stats?.overview.totalCustomers ?? "—"} icon={Users} />
          <StatCard label="العملاء الجدد" value={stats?.overview.newCustomers ?? "—"} icon={UserPlus} />
          <StatCard label="العملاء المتكررون" value={stats?.overview.returningCustomers ?? "—"} icon={Repeat} />
          <StatCard label="العملاء المميزون" value={stats?.overview.vipCustomers ?? "—"} icon={Crown} />
          {stats?.overview.totalCustomerPurchases !== undefined && (
            <StatCard
              label="إجمالي مشتريات العملاء"
              value={money(stats.overview.totalCustomerPurchases)}
              icon={Wallet}
            />
          )}
          {stats?.overview.averageOrderValue !== undefined && (
            <StatCard
              label="متوسط قيمة الطلب"
              value={money(stats.overview.averageOrderValue)}
              icon={Receipt}
            />
          )}
        </div>
      )}
      <section className={PANEL_CLASS}>
        <div
          className={
            "tabs flex gap-[5px] flex-wrap [padding:16px_21px_0] [&_button]:border-0 [&_button]:bg-transparent [&_button]:[padding:9px_12px] [&_button]:text-[11px] [&_button]:text-[#849596] [&_button]:rounded-[6px] [&_button]:min-h-[38px] [&_button.active]:text-primary [&_button.active]:bg-[#edf6f4] [&_button.active]:font-semibold max-[768px]:flex-nowrap max-[768px]:overflow-auto max-[768px]:[&_button]:whitespace-nowrap"
          }
        >
          {SEGMENT_TABS.map((t) => (
            <button
              key={t.value}
              className={segment === t.value ? "active" : ""}
              onClick={() => set("segment", t.value === "all" ? "" : t.value)}
            >
              {t.label}
              {stats && (
                <span className={"ms-[6px] text-[9px] opacity-70"}>
                  {stats.segments[t.value]}
                </span>
              )}
            </button>
          ))}
        </div>
        <div
          className={
            "toolbar [padding:16px_21px] [border-bottom:1px_solid_var(--border)] flex items-center justify-between gap-[15px] flex-wrap [&>input]:max-w-[350px] [&_select]:text-[11px] max-[768px]:[padding:14px] max-[768px]:gap-[12px] max-[768px]:items-stretch"
          }
        >
          <div
            className={
              "filters flex gap-[8px] flex-wrap [&_select]:text-[11px] max-[768px]:w-full max-[768px]:[&_select]:flex-1 max-[768px]:[&_select]:min-w-[130px]"
            }
          >
            <label
              className={
                "search-field relative max-w-[230px] w-full [&_svg]:absolute [&_svg]:start-[11px] [&_svg]:top-[11px] [&_svg]:text-[#95aaa7] [&_input]:ps-[33px] [&_input]:text-[11px] max-[768px]:max-w-none"
              }
            >
              <Search size={15} />
              <input
                aria-label="البحث في العملاء"
                placeholder="الاسم، اسم المستخدم، أو رقم الهاتف…"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
              />
            </label>
            <select
              aria-label="تصفية حسب المحافظة"
              value={governorate}
              onChange={(e) => set("governorate", e.target.value)}
            >
              <option value="">جميع المحافظات</option>
              {sortedGovernorates().map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
            <select
              aria-label="تصفية حسب تصنيف الولاء"
              value={loyaltyTier}
              onChange={(e) => set("loyaltyTier", e.target.value)}
            >
              <option value="">جميع التصنيفات</option>
              <option value="potential">عميل محتمل</option>
              <option value="new">عميل جديد</option>
              <option value="repeat">عميل متكرر</option>
              <option value="preferred">عميل مميز</option>
              <option value="vip">VIP</option>
              <option value="vip_plus">VIP Plus</option>
            </select>
            <select
              aria-label="تصفية العملاء غير النشطين"
              value={inactiveDays}
              onChange={(e) => set("inactiveDays", e.target.value)}
            >
              <option value="">كل العملاء (نشاط غير محدد)</option>
              <option value="30">غير نشط منذ 30 يومًا</option>
              <option value="60">غير نشط منذ 60 يومًا</option>
              <option value="90">غير نشط منذ 90 يومًا</option>
            </select>
            <select
              aria-label="الترتيب"
              value={sortParam}
              onChange={(e) => set("sort", e.target.value)}
            >
              {SORT_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
            {hasActiveFilters && (
              <Button variant="ghost" onClick={clearFilters}>
                مسح الفلاتر
              </Button>
            )}
          </div>
          {canExport && (
            <a
              href={`${apiBase}/customers/export${query(filterParams)}`}
              className={cn(
                "btn-secondary inline-flex items-center gap-[8px] [border:1px_solid_#dfe7e7] text-[#355052] rounded-[8px] text-[11px] font-semibold [padding:9px_14px] bg-white [&:hover]:bg-[#f3f8f7]",
              )}
            >
              <Download size={14} />
              تصدير Excel
            </a>
          )}
        </div>
        {customersQuery.error ? (
          <ErrorBox
            error={customersQuery.error}
            retry={() => void customersQuery.refetch()}
          />
        ) : customersQuery.isPending ? (
          <Loading />
        ) : !customers.length ? (
          <Empty
            title={hasActiveFilters ? "لا يوجد عملاء مطابقون للفلاتر الحالية" : "لا يوجد عملاء بعد"}
            description={
              hasActiveFilters
                ? "جرّب تعديل الفلاتر أو مسحها لعرض المزيد من النتائج."
                : "سيظهر العملاء هنا تلقائيًا عند إنشاء أول طلب لهم."
            }
          />
        ) : (
          <>
            <CustomerTable rows={customers} />
            <Pager
              pagination={customersQuery.data?.pagination}
              page={page}
              onChange={(n) => set("page", String(n))}
            />
          </>
        )}
      </section>
    </>
  );
}
