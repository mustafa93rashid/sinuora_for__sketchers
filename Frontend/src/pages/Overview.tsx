import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import {
  ArrowRight,
  ArrowUpRight,
  ShoppingBag,
  PackageCheck,
  Truck,
  Boxes,
  Plus,
  Wallet,
  Undo2,
  Percent,
  Clock,
  AlertTriangle,
  MapPinned,
  Trophy,
  Users,
} from "lucide-react";
import { api, query } from "../lib/api";
import { useAuth } from "../lib/auth";
import { available, admin, date, money } from "../lib/utils";
import {
  readStoredDateRange,
  resolvePreset,
  toChartSafeRange,
  writeStoredDateRange,
  type RangePreset,
} from "../lib/dateRange";
import type {
  Variant,
  Product,
  DashboardOverview,
  DashboardStatistics,
  InventorySummary,
  SalesCharts,
  GovernorateDistribution,
  EmployeePerformance,
} from "../lib/types";
import {
  Button,
  PageTitle,
  Loading,
  ErrorBox,
  Empty,
  BarChart,
  RankedList,
  PANEL_CLASS,
  PANEL_HEADING_CLASS,
} from "../components/ui";
import { cn } from "../lib/utils";
import { DateRangePicker, type DateRangeValue } from "../components/DateRangePicker";
import { IraqOrdersMap } from "../components/IraqOrdersMap";
import { EmployeePerformanceGrid } from "../components/EmployeePerformance";
const statusField: Record<string, keyof DashboardStatistics> = {
  New: "newOrders",
  Preparing: "preparingOrders",
  Prepared: "preparedOrders",
  "Out For Delivery": "outForDeliveryOrders",
};
export default function Overview() {
  const { user } = useAuth();
  const follow = user?.role === "follow-up";
  // The single global date filter for the whole page (section 1) - every
  // date-dependent query below reads from this one value. Restored from
  // this user's own last-applied Overview selection (independent of
  // whatever they last applied on the Orders page - see
  // lib/dateRange.ts's per-page storage key), falling back to a sensible
  // default on a first-ever visit. Current-state inventory queries
  // (lowStock/low/inventorySummary below) deliberately never read this -
  // they're live stock levels, not historical statistics.
  //
  // Only the applied *selection* (preset, plus real start/end for
  // "custom") lives in state/storage - the actual bounds are re-resolved
  // from it on every render via resolvePreset, exactly like Orders.tsx.
  // Otherwise a relative preset like "today" would freeze at whatever
  // instant it was applied/restored and go stale in a tab left open
  // across midnight, instead of recalculating dynamically.
  const overviewDefaultPreset: RangePreset = "last_30_days";
  const [overviewSelection, setOverviewSelection] = useState<DateRangeValue>(
    () =>
      (user && readStoredDateRange("overview", user._id)) ?? {
        preset: overviewDefaultPreset,
        ...resolvePreset(overviewDefaultPreset),
      },
  );
  const overviewRange: DateRangeValue = {
    preset: overviewSelection.preset,
    ...resolvePreset(overviewSelection.preset, overviewSelection),
  };
  function applyOverviewRange(next: DateRangeValue) {
    setOverviewSelection(next);
    if (user) writeStoredDateRange("overview", user._id, next);
  }
  const cards = [
    {
      label: follow ? "جاهز للمتابعة" : "طلبات جديدة",
      status: follow ? "Prepared" : "New",
      icon: ShoppingBag,
      note: follow ? "مجهّز وجاهز" : "في انتظار التجهيز",
    },
    {
      label: "قيد التجهيز",
      status: "Preparing",
      icon: PackageCheck,
      note: "يتم تعبئته بعناية",
    },
    {
      label: "مشحون",
      status: "Out For Delivery",
      icon: Truck,
      note: "في الطريق إلى العملاء",
    },
    {
      label: "أصناف منخفضة المخزون",
      status: "stock",
      icon: Boxes,
      note: "5 أو أقل من المتاح",
    },
  ].filter((c) => !follow || c.status !== "Preparing");
  // Reuses /dashboard/overview (built on the backend, previously had no
  // frontend consumer at all) instead of issuing one /orders?status=X&limit=1
  // request per status card, which duplicated the exact same counts the
  // dashboard aggregation already computes in one call. Synced to
  // overviewRange (section 1: "All KPI cards" / "Orders statistics and
  // status counts" / "Returned and cancelled orders" all come from here).
  const stats = useQuery({
    queryKey: ["overview", user?.role, overviewRange.start, overviewRange.end],
    queryFn: () =>
      api<DashboardOverview>(
        `/dashboard/overview${query({ from: overviewRange.start ?? undefined, to: overviewRange.end ?? undefined })}`,
      ),
  });
  const lowStock = useQuery({
    queryKey: ["inventory", "low", "count"],
    queryFn: () =>
      api<{ variants: Variant[] }>(
        "/inventory?lowStock=5&isActive=true&limit=1",
      ),
  });
  // Section 3 - synced to overviewRange, refetches automatically whenever
  // it changes (query key includes the resolved Baghdad-day bounds, not
  // just the preset, so editing a custom range's start/end also refetches).
  const geo = useQuery({
    queryKey: ["governorate-distribution", overviewRange.start, overviewRange.end],
    queryFn: () =>
      api<GovernorateDistribution>(
        `/dashboard/governorate-distribution${query({ from: overviewRange.start ?? undefined, to: overviewRange.end ?? undefined })}`,
      ),
  });
  // Admin-only (Backend returns data: null for any other role) - same
  // overviewRange sync as the geographic section (section 4).
  const employeePerf = useQuery({
    queryKey: ["employee-performance", overviewRange.start, overviewRange.end],
    queryFn: () =>
      api<EmployeePerformance | null>(
        `/dashboard/employee-performance${query({ from: overviewRange.start ?? undefined, to: overviewRange.end ?? undefined })}`,
      ),
    enabled: admin(user?.role),
  });
  const low = useQuery({
    queryKey: ["inventory", "low"],
    queryFn: () =>
      api<{ variants: Variant[] }>(
        "/inventory?lowStock=5&isActive=true&limit=4",
      ),
  });
  // The daily chart needs one bar per day, which All Time can't provide -
  // toChartSafeRange caps it to the same 366-day ceiling the Backend
  // already enforces on every explicit range (see its own comment). Every
  // other preset passes through unchanged, so the chart still tracks
  // overviewRange exactly for "today"/"last_7_days"/custom/etc.
  const chartRange = toChartSafeRange({
    start: overviewRange.start,
    end: overviewRange.end,
  });
  const charts = useQuery({
    queryKey: ["sales-charts", chartRange.start, chartRange.end],
    queryFn: () =>
      api<SalesCharts>(
        `/dashboard/sales-charts${query({ from: chartRange.start ?? undefined, to: chartRange.end ?? undefined })}`,
      ),
  });
  // Section 10/8 - product/inventory summary, extended with incoming
  // figures kept strictly separate from physical stock and realized sales.
  const inventorySummary = useQuery({
    queryKey: ["inventory-summary"],
    queryFn: () => api<{ summary: InventorySummary }>("/inventory/summary"),
  });
  const summary = inventorySummary.data?.data.summary;
  const statistics = stats.data?.data.statistics;
  return (
    <>
      <PageTitle
        title={`نظرة واضحة على يومك.`}
        description={`مرحبًا بعودتك، ${user?.fullName.split(" ")[0]}. إليك ما يحتاج انتباهك.`}
        action={
          <div className={"flex items-center gap-[10px] flex-wrap justify-end"}>
            <DateRangePicker value={overviewRange} onApply={applyOverviewRange} />
            {!follow && (
              <Button asChild>
                <Link to="/orders/new">
                  <Plus size={17} />
                  إنشاء طلب
                </Link>
              </Button>
            )}
          </div>
        }
      />
      <section
        className={
          "welcome-strip relative overflow-hidden flex items-center justify-between gap-[24px] [padding:27px_29px] bg-[#edf5f3] [border:1px_solid_#e1eeea] rounded-[12px] mb-[24px] [&_.eyebrow]:text-[8px] [&_.eyebrow]:block [&_.eyebrow]:mb-[9px] [&_h2]:text-[23px] [&_h2]:text-[#285857] [&_h2]:font-[550] [&_h2]:mb-[5px] [&_h2]:tracking-[-.6px] [&_p]:text-[11px] [&_p]:text-[#72918e] [&_p]:m-0 [&>a]:flex [&>a]:gap-[15px] [&>a]:items-center [&>a]:z-[1] [&>a]:text-[11px] [&>a]:text-primary [&>a]:font-semibold [&>a]:ms-[8px] min-[1600px]:[padding:32px] max-[768px]:[padding:23px_20px] max-[768px]:items-start max-[768px]:flex-col max-[768px]:gap-[15px] max-[768px]:mb-[18px] max-[768px]:[&_h2]:text-[21px] max-[768px]:[&_p]:text-[10px] max-[768px]:[&>a]:text-[10px]"
        }
      >
        <div>
          <span
            className={
              "eyebrow text-[10px] tracking-[1.8px] font-bold text-primary mb-[12px] max-[768px]:text-[9px]"
            }
          >
            متجرك في نظرة واحدة
          </span>
          <h2>حافظ على استمرار كل خطوة.</h2>
          <p>من أول طلب إلى آخر عملية توصيل.</p>
        </div>
        <Link to="/orders">
          انتقل إلى الطلبات <ArrowUpRight size={20} />
        </Link>
        <div
          className={
            "strip-decoration absolute end-[110px] top-[-40px] text-[#dcece6] [transform:rotate(-17deg)] [&_svg]:w-[210px] [&_svg]:h-[210px] [&_svg]:[stroke-width:.5] max-[768px]:end-[-25px] max-[768px]:top-[15px] max-[768px]:opacity-[.6] max-[768px]:[&_svg]:w-[170px] max-[768px]:[&_svg]:h-[170px]"
          }
          aria-hidden="true"
        >
          <ShoppingBag />
        </div>
      </section>
      {stats.error || lowStock.error ? (
        <ErrorBox
          error={stats.error || lowStock.error}
          retry={() => {
            void stats.refetch();
            void lowStock.refetch();
          }}
        />
      ) : (
        <div
          className={
            "stat-grid grid grid-cols-[repeat(4,_minmax(0,_1fr))] gap-[17px] mb-[28px] min-[768px]:max-[1200px]:[grid-template-columns:1fr_1fr] max-[768px]:[grid-template-columns:1fr_1fr] max-[768px]:gap-[11px] max-[768px]:mb-[20px]"
          }
        >
          {cards.map((c) => {
            const pending =
              c.status === "stock" ? lowStock.isPending : stats.isPending;
            const value =
              c.status === "stock"
                ? (lowStock.data?.pagination?.total ?? 0)
                : (statistics?.[statusField[c.status]] ?? 0);
            return (
              <Link
                className={
                  "stat-card [border:1px_solid_var(--border)] bg-white rounded-[10px] [padding:20px_19px] [transition:transform_.2s,_box-shadow_.2s] [&:hover]:[transform:translateY(-2px)] [&:hover]:[box-shadow:0_7px_20px_#123a3a08] [&>strong]:block [&>strong]:text-[31px] [&>strong]:leading-[1.2] [&>strong]:font-semibold [&>strong]:tracking-[-.8px] [&>strong]:[margin:16px_0_17px] min-[1600px]:[padding:25px] min-[1600px]:[&>strong]:text-[36px] max-[768px]:[padding:15px_13px] max-[768px]:[&>strong]:text-[29px] max-[768px]:[&>strong]:[margin:13px_0]"
                }
                key={c.label}
                to={
                  c.status === "stock"
                    ? "/inventory?lowStock=5"
                    : `/orders${query({ status: c.status })}`
                }
              >
                <div
                  className={
                    "stat-top flex items-center justify-between gap-[8px] text-[#748789] text-[11px] [&_svg]:text-[#6a9895] max-[768px]:text-[10px] max-[768px]:items-start max-[768px]:[&_svg]:w-[16px]"
                  }
                >
                  <span>{c.label}</span>
                  <c.icon size={19} />
                </div>
                <strong>{pending ? "—" : value}</strong>
                <div
                  className={
                    "stat-bottom flex items-center justify-between text-[9px] text-[#96a2a2] gap-[5px] [&_svg]:text-[#6f8e8c] max-[768px]:text-[8px] max-[768px]:leading-[1.5] max-[768px]:[&_svg]:hidden"
                  }
                >
                  <span>{c.note}</span>
                  <ArrowUpRight size={15} />
                </div>
              </Link>
            );
          })}
        </div>
      )}
      {statistics && (
        <div
          className={
            "stat-grid grid grid-cols-[repeat(4,_minmax(0,_1fr))] gap-[17px] mb-[28px] min-[768px]:max-[1200px]:[grid-template-columns:1fr_1fr] max-[768px]:[grid-template-columns:1fr_1fr] max-[768px]:gap-[11px] max-[768px]:mb-[20px] [&>div]:[border:1px_solid_var(--border)] [&>div]:bg-white [&>div]:rounded-[10px] [&>div]:[padding:20px_19px] [&_strong]:block [&_strong]:text-[25px] [&_strong]:font-semibold [&_strong]:tracking-[-.6px] [&_strong]:[margin:14px_0_3px] [&_.lbl]:flex [&_.lbl]:items-center [&_.lbl]:justify-between [&_.lbl]:gap-[8px] [&_.lbl]:text-[#748789] [&_.lbl]:text-[11px] [&_.lbl_svg]:text-[#6a9895] [&_small]:text-[9px] [&_small]:text-[#96a2a2]"
          }
        >
          <div>
            <div className="lbl">
              <span>إجمالي الطلبات</span>
              <ShoppingBag size={18} />
            </div>
            <strong>{statistics.totalOrders}</strong>
            <small>ضمن الفترة المحددة ونطاقك</small>
          </div>
          {statistics.deliveredItemValue !== undefined && (
            <div>
              <div className="lbl">
                <span>المبيعات المؤكدة</span>
                <Wallet size={18} />
              </div>
              <strong>{money(statistics.deliveredItemValue)}</strong>
              <small>قيمة العناصر المُسلَّمة، بعد خصم المرتجعات</small>
            </div>
          )}
          <div>
            <div className="lbl">
              <span>المرتجعات</span>
              <Undo2 size={18} />
            </div>
            <strong>
              {statistics.returnedOrders + statistics.partiallyReturnedOrders}
            </strong>
            <small>
              {statistics.returnedValue !== undefined
                ? `قيمة العناصر ${money(statistics.returnedValue)}`
                : "طلبات مرتجعة، كليًا أو جزئيًا"}
            </small>
          </div>
          <div>
            <div className="lbl">
              <span>نسبة الإرجاع</span>
              <Percent size={18} />
            </div>
            <strong>{statistics.returnRate}%</strong>
            <small>من إجمالي الطلبات ضمن النطاق</small>
          </div>
        </div>
      )}
      {summary && (
        <section className={PANEL_CLASS}>
          <div className={PANEL_HEADING_CLASS}>
            <div>
              <h2>
                <Truck size={17} /> المخزون القادم والمخزون الفعلي
              </h2>
              <p className={"muted text-muted-foreground font-normal"}>
                مفصولة تمامًا عن المخزون الفعلي والإيرادات المحققة.
              </p>
            </div>
            <Link
              className={
                "text-link text-primary font-semibold inline-flex items-center gap-[7px] [&:hover]:underline"
              }
              to="/inventory?availability=incoming"
            >
              عرض المخزون القادم <ArrowRight size={15} className="rotate-180" />
            </Link>
          </div>
          <div
            className={
              "grid grid-cols-6 gap-[13px] [padding:0_23px_23px] min-[768px]:max-[1200px]:grid-cols-3 max-[768px]:grid-cols-2 [&>div]:[border:1px_solid_var(--border)] [&>div]:rounded-[9px] [&>div]:[padding:14px] [&_span]:text-[10px] [&_span]:text-[#748789] [&_span]:block [&_strong]:block [&_strong]:text-[17px] [&_strong]:font-semibold [&_strong]:text-[#234d4d] [&_strong]:mt-[6px]"
            }
          >
            <div>
              <span>إجمالي المخزون الحالي</span>
              <strong>{summary.totalPhysicalStock}</strong>
            </div>
            <div>
              <span>إجمالي المحجوز</span>
              <strong>{summary.totalReservedPhysical}</strong>
            </div>
            <div>
              <span>إجمالي المتاح</span>
              <strong>{summary.totalAvailablePhysical}</strong>
            </div>
            <div>
              <span>إجمالي قيد الوصول</span>
              <strong className={"text-[#2f6fb0]"}>
                {summary.totalIncomingStock}
              </strong>
            </div>
            <div>
              <span>إجمالي المحجوز مسبقاً</span>
              <strong>{summary.totalPreReservedStock}</strong>
            </div>
            <div>
              <span>المتاح للحجز المسبق</span>
              <strong className={"text-[#2f6fb0]"}>
                {summary.totalAvailableIncomingStock}
              </strong>
            </div>
          </div>
          <div
            className={
              "flex flex-wrap gap-[14px] [padding:0_23px_23px] text-[10.5px] text-[#51706e] [&>span]:flex [&>span]:items-center [&>span]:gap-[6px]"
            }
          >
            <span>
              <Clock size={13} /> أقرب موعد وصول:{" "}
              {summary.nearestEstimatedArrivalDate
                ? date(summary.nearestEstimatedArrivalDate)
                : "لا توجد دفعات نشطة"}
            </span>
            <span className={summary.overdueIncomingBatches > 0 ? "text-[#af433a] font-semibold" : ""}>
              {summary.overdueIncomingBatches > 0 && <AlertTriangle size={13} />}
              الدفعات المتأخرة: {summary.overdueIncomingBatches} من{" "}
              {summary.incomingBatchCount}
            </span>
          </div>
          {summary.expectedIncomingCostValue !== undefined && (
            <div
              className={
                "grid grid-cols-3 gap-[13px] [padding:0_23px_23px] max-[768px]:grid-cols-1 [&>div]:[border:1px_solid_var(--border)] [&>div]:rounded-[9px] [&>div]:[padding:14px] [&_span]:text-[10px] [&_span]:text-[#748789] [&_span]:block [&_strong]:block [&_strong]:text-[16px] [&_strong]:font-semibold [&_strong]:text-[#234d4d] [&_strong]:mt-[6px]"
              }
            >
              <div>
                <span>إجمالي تكلفة البضاعة القادمة</span>
                <strong>{money(summary.expectedIncomingCostValue)}</strong>
              </div>
              <div>
                <span>إجمالي قيمة بيع البضاعة القادمة</span>
                <strong>{money(summary.expectedIncomingRetailValue)}</strong>
              </div>
              <div>
                <span>الربح المتوقع للبضاعة القادمة</span>
                <strong>{money(summary.expectedIncomingGrossProfit)}</strong>
              </div>
            </div>
          )}
        </section>
      )}
      <section className={PANEL_CLASS}>
        <div className={PANEL_HEADING_CLASS}>
          <div>
            <h2>
              <MapPinned size={17} /> التوزيع الجغرافي للطلبات
            </h2>
            <p className={"muted text-muted-foreground font-normal"}>
              عدد الطلبات حسب المحافظة، ضمن النطاق الزمني المحدد أعلاه.
            </p>
          </div>
        </div>
        <div className={"[padding:0_23px_23px]"}>
          {geo.error ? (
            <ErrorBox error={geo.error} retry={() => void geo.refetch()} />
          ) : geo.isPending ? (
            <Loading />
          ) : (
            <div
              className={
                "geo-grid grid grid-cols-[minmax(0,_2fr)_minmax(220px,_1fr)] gap-[22px] max-[1200px]:grid-cols-1"
              }
            >
              <IraqOrdersMap
                governorates={geo.data.data.governorates}
                dateRange={overviewRange}
              />
              <div
                className={
                  "geo-summary flex flex-col gap-[16px] [&_.stat-row]:flex [&_.stat-row]:items-center [&_.stat-row]:justify-between [&_.stat-row]:[border:1px_solid_var(--border)] [&_.stat-row]:rounded-[9px] [&_.stat-row]:[padding:11px_13px] [&_.stat-row_span]:text-[10.5px] [&_.stat-row_span]:text-[#748789] [&_.stat-row_strong]:text-[15px] [&_.stat-row_strong]:font-semibold [&_.stat-row_strong]:text-[#234d4d]"
                }
              >
                {geo.data.data.totalOrders === 0 ? (
                  <Empty
                    title="لا توجد طلبات ضمن هذه الفترة"
                    description="جرّب نطاقًا زمنيًا أوسع لرؤية التوزيع الجغرافي."
                  />
                ) : (
                  <>
                    <div className="stat-row">
                      <span>إجمالي الطلبات</span>
                      <strong>{geo.data.data.totalOrders}</strong>
                    </div>
                    <div className="stat-row">
                      <span>المحافظات التي سجلت طلبات</span>
                      <strong>{geo.data.data.governoratesWithOrders}</strong>
                    </div>
                    <div className="stat-row">
                      <span>المحافظة الأكثر طلباً</span>
                      <strong className={"text-[12px]"}>
                        {geo.data.data.topGovernorate ?? "—"}
                      </strong>
                    </div>
                    <div className="stat-row">
                      <span>نسبة طلبات المحافظة الأكثر طلباً</span>
                      <strong>{geo.data.data.topGovernoratePercentage}%</strong>
                    </div>
                  </>
                )}
                <div>
                  <p
                    className={
                      "flex items-center gap-[6px] text-[11px] font-semibold text-[#466a66] mb-[10px]"
                    }
                  >
                    <Trophy size={13} /> أعلى 5 محافظات
                  </p>
                  <RankedList
                    rows={geo.data.data.governorates
                      .slice(0, 5)
                      .filter((g) => g.totalOrders > 0)
                      .map((g) => ({ label: g.governorate, value: g.percentage }))}
                    emptyLabel="المحافظات"
                    formatValue={(v) => `${v}%`}
                  />
                </div>
              </div>
            </div>
          )}
        </div>
      </section>
      {admin(user?.role) && (
        <section className={PANEL_CLASS}>
          <div className={PANEL_HEADING_CLASS}>
            <div>
              <h2>
                <Users size={17} /> أداء الموظفين
              </h2>
              <p className={"muted text-muted-foreground font-normal"}>
                القطع المباعة والطلبات المسلّمة لكل موظف، ضمن نفس النطاق الزمني أعلاه.
              </p>
            </div>
          </div>
          <div className={"[padding:0_23px_23px]"}>
            {employeePerf.error ? (
              <ErrorBox
                error={employeePerf.error}
                retry={() => void employeePerf.refetch()}
              />
            ) : employeePerf.isPending ? (
              <Loading />
            ) : employeePerf.data.data ? (
              <EmployeePerformanceGrid employees={employeePerf.data.data.employees} />
            ) : null}
          </div>
        </section>
      )}
      <div
        className={
          "overview-grid grid grid-cols-1 gap-[23px] [&_.panel]:mb-0 max-[768px]:gap-[19px]"
        }
      >
        <section
          className={cn(
            PANEL_CLASS,
            "stock-watch [padding:0_21px_20px] [&_.panel-heading]:[padding:23px_0_0] [&>.muted]:text-[10px] [&>.muted]:[margin:9px_0_17px] [&_.eyebrow]:text-[8px] [&_.eyebrow]:mb-[7px] [&>.btn]:mt-[20px] [&>.btn]:text-[10px] [&>.btn]:min-h-[36px] min-[768px]:max-[1200px]:block",
          )}
        >
          <div className={PANEL_HEADING_CLASS}>
            <div>
              <p
                className={
                  "eyebrow text-[10px] tracking-[1.8px] font-bold text-primary mb-[12px] max-[768px]:text-[9px]"
                }
              >
                مراقبة المخزون
              </p>
              <h2>مخزون منخفض</h2>
            </div>
            <span
              className={
                "icon-tile flex items-center justify-center [border:1px_solid_#e0ebe8] bg-[#f4f9f7] w-[34px] h-[34px] rounded-[9px] text-[#6b9b91]"
              }
            >
              <Boxes size={19} />
            </span>
          </div>
          <p className={"muted text-muted-foreground font-normal"}>
            القليل من الانتباه يصنع فرقًا كبيرًا.
          </p>
          {low.isPending ? (
            <Loading />
          ) : low.error ? (
            <ErrorBox error={low.error} />
          ) : low.data.data.variants.length ? (
            low.data.data.variants.map((v) => (
              <Link
                to={
                  admin(user?.role)
                    ? "/inventory?lowStock=5"
                    : `/products/${(v.product as Product)?._id}`
                }
                className={
                  "stock-watch-row flex items-center gap-[10px] [border-bottom:1px_solid_#f0f3f3] [padding:13px_0] [&>div]:flex-1 [&>div]:min-w-0 [&_strong]:text-[11px] [&_strong]:block [&_small]:block [&_small]:text-[#92a09f] [&_small]:text-[9px] [&_small]:mt-[4px] min-[768px]:max-[1200px]:[padding:15px_0]"
                }
                key={v._id}
              >
                <span
                  className={
                    "product-monogram flex items-center justify-center w-[39px] h-[39px] shrink-0 [border:1px_solid_#e4ece7] rounded-[8px] bg-[#f1f5ef] text-[#9aaa98] [font-family:Georgia,_serif] text-[24px] italic"
                  }
                >
                  {(v.product as Product)?.name?.slice(0, 1) || "S"}
                </span>
                <div>
                  <strong>{(v.product as Product)?.name || "منتج"}</strong>
                  <small>
                    {v.color} · EU {v.size}
                  </small>
                </div>
                <span
                  className={
                    "stock-count text-[10px] text-[#af803c] bg-[#fbf4e8] [padding:4px_7px] rounded-[5px] whitespace-nowrap"
                  }
                >
                  {available(v)} متبقٍّ
                </span>
              </Link>
            ))
          ) : (
            <Empty
              title="المخزون في حالة جيدة"
              description="لا توجد أصناف نشطة أقل من هذا الحد."
            />
          )}
          <Button variant="secondary" asChild className={"full-width w-full"}>
            <Link to="/inventory?lowStock=5">
              مراجعة المخزون <ArrowRight size={16} className="rotate-180" />
            </Link>
          </Button>
        </section>
      </div>
      <section className={PANEL_CLASS}>
        <div
          className={
            "panel-heading flex items-center justify-between gap-[12px] [padding:24px_23px_19px] [&_h2]:text-[16px] [&_h2]:mb-[5px] [&_p]:text-[10px] [&_p]:mb-0 max-[768px]:[padding:20px_17px_17px] max-[768px]:flex-col max-[768px]:items-start max-[768px]:gap-[10px]"
          }
        >
          <div>
            <h2>اتجاه المبيعات</h2>
            <p className={"muted text-muted-foreground font-normal"}>
              الوحدات المُسلَّمة، حسب اليوم، ضمن النطاق الزمني المحدد أعلاه.
            </p>
          </div>
        </div>
        <div
          className={
            "[padding:4px_23px_24px] max-[768px]:[padding:4px_17px_20px]"
          }
        >
          {charts.isPending ? (
            <Loading />
          ) : charts.error ? (
            <ErrorBox
              error={charts.error}
              retry={() => void charts.refetch()}
            />
          ) : (
            <BarChart
              data={charts.data.data.dailySales.map((d) => ({
                label: d.date.slice(5),
                value: d.soldQuantity,
              }))}
              valueLabel="الوحدات المُسلَّمة"
            />
          )}
        </div>
      </section>
      <div
        className={
          "overview-grid grid grid-cols-3 gap-[23px] mb-[22px] max-[1200px]:grid-cols-1 max-[768px]:gap-[14px]"
        }
      >
        {(
          [
            [
              "الموديلات الأكثر مبيعًا",
              charts.data?.data.topModels,
              "الموديلات",
            ],
            ["الألوان الأكثر مبيعًا", charts.data?.data.topColors, "الألوان"],
            ["المقاسات الأكثر مبيعًا", charts.data?.data.topSizes, "المقاسات"],
          ] as const
        ).map(([title, rows, key]) => (
          <section
            key={key}
            className={
              "panel bg-white [border:1px_solid_var(--border)] rounded-[11px] overflow-hidden min-w-0 [padding:20px_21px]"
            }
          >
            <h2 className={"text-[13px] mb-[14px]"}>{title}</h2>
            {charts.isPending ? (
              <Loading />
            ) : (
              <RankedList
                rows={(rows ?? []).map((row) => ({
                  label:
                    typeof row._id === "object"
                      ? `${row._id.name} (${row._id.modelCode})`
                      : String(row._id),
                  value: row.soldQuantity,
                }))}
                emptyLabel={key}
              />
            )}
          </section>
        ))}
      </div>
      <div
        className={
          "quick-links grid [grid-template-columns:1fr_1fr] gap-[23px] mt-[25px] [&>a]:flex [&>a]:items-center [&>a]:gap-[17px] [&>a]:[border:1px_solid_var(--border)] [&>a]:rounded-[10px] [&>a]:[padding:19px_22px] [&>a]:bg-[#f9fbfb] [&>a>svg:first-child]:text-[#7f9b97] [&>a>svg:first-child]:w-[22px] [&_div]:flex-1 [&_strong]:text-[11px] [&_strong]:text-[#466a66] [&_p]:text-[10px] [&_p]:text-[#93a3a0] [&_p]:[margin:4px_0_0] [&>a>svg:last-child]:w-[16px] [&>a>svg:last-child]:text-[#79958e] min-[768px]:max-[1200px]:gap-[14px] min-[768px]:max-[1200px]:[&>a]:[padding:15px] min-[768px]:max-[1200px]:[&>a]:gap-[12px] max-[768px]:grid-cols-[1fr] max-[768px]:gap-[12px] max-[768px]:mt-[19px] max-[768px]:[&>a]:[padding:17px]"
        }
      >
        <Link to="/products">
          <PackageCheck />
          <div>
            <strong>مجموعة منظّمة بعناية</strong>
            <p>تصفّح منتجاتك وألوانها ومقاساتها.</p>
          </div>
          <ArrowUpRight />
        </Link>
        <Link to="/orders?status=Out%20For%20Delivery">
          <Truck />
          <div>
            <strong>كل عملية توصيل مهمة</strong>
            <p>تابع الطلبات في خطوتها التالية.</p>
          </div>
          <ArrowUpRight />
        </Link>
      </div>
    </>
  );
}
