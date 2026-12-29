import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Link,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import {
  Plus,
  ArrowUpRight,
  ArrowRight,
  Clock,
  MapPin,
  Search,
  RefreshCw,
  PackageCheck,
  Truck,
  CheckCircle2,
  XCircle,
  ShoppingBag,
  Boxes,
  Wallet,
  Percent,
  CalendarClock,
  AlertTriangle,
  Layers,
  CircleCheck,
  CircleX,
  PackageMinus,
  TriangleAlert,
  SlidersHorizontal,
  ListFilter,
  UsersRound,
  ArrowDownWideNarrow,
  Building2,
} from "lucide-react";
import type { ColumnDef } from "@tanstack/react-table";
import { api, apiBase, query, requestKey } from "../lib/api";
import { useAuth } from "../lib/auth";
import {
  actionsFor,
  cn,
  date,
  dateTime,
  money,
  admin,
  isAwaitingStock,
  variantImage,
} from "../lib/utils";
import {
  statuses,
  type Order,
  type History,
  type User,
  type OrderStats,
  type Status,
  issueTypes,
  issuePriorities,
  type IssueOrderRow,
  type IssuesStats,
  type IssueType,
  type IssuePriority,
  type IssueSource,
  type AlwaseetSyncStatus,
} from "../lib/types";
import { sortedGovernorates } from "../lib/governorates";
import {
  RANGE_PRESETS,
  isValidDateString,
  readStoredDateRange,
  resolvePreset,
  toApiDateRange,
  writeStoredDateRange,
  type RangePreset,
} from "../lib/dateRange";
import { DataTable } from "../components/DataTable";
import {
  DateRangePicker,
  type DateRangeValue,
} from "../components/DateRangePicker";
import { OrderContactActions } from "../components/OrderContactActions";
import {
  Button,
  Badge,
  PageTitle,
  Pager,
  Loading,
  ErrorBox,
  Modal,
  FieldsForm,
  PANEL_CLASS,
  PANEL_PADDED_CLASS,
  enumLabel,
} from "../components/ui";
// ==================== Order Issues ====================
export const ISSUE_TYPE_LABELS: Record<IssueType, string> = {
  DELIVERY_DELAY: "تأخر التوصيل",
  CUSTOMER_NOT_RESPONDING: "عدم الرد من الزبون",
  COURIER_ISSUE: "مشكلة مع شركة التوصيل",
  PRODUCT_ERROR: "خطأ في المنتج",
  SIZE_ISSUE: "خطأ في القياس",
  COLOR_ISSUE: "خطأ في اللون",
  AMOUNT_ISSUE: "مشكلة في المبلغ",
  PRODUCT_DAMAGE: "تلف المنتج",
  CUSTOMER_COMPLAINT: "شكوى الزبون",
  OTHER: "أخرى",
};
export const ISSUE_PRIORITY_LABELS: Record<IssuePriority, string> = {
  normal: "عادية",
  high: "عالية",
  urgent: "عاجلة",
};
export const ISSUE_PRIORITY_CLASS: Record<IssuePriority, string> = {
  normal: "text-[#607c7e] bg-[#eef2f3]",
  high: "text-[#af8131] bg-[#fff6e3]",
  urgent: "text-[#af433a] bg-[#fff0ef]",
};
// "شركة الوسيط" / "تسجيل داخلي" (section 4/5).
const ISSUE_SOURCE_LABELS: Record<IssueSource, string> = {
  alwaseet: "شركة الوسيط",
  internal: "تسجيل داخلي",
};
const ISSUE_SOURCE_CLASS: Record<IssueSource, string> = {
  alwaseet: "text-[#467b79] bg-[#eaf3f2]",
  internal: "text-[#607c7e] bg-[#eef2f3]",
};
export function SourceBadge({ value }: { value: IssueSource }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-[5px] [padding:3px_7px] text-[10px] font-semibold whitespace-nowrap",
        ISSUE_SOURCE_CLASS[value],
      )}
    >
      {ISSUE_SOURCE_LABELS[value]}
    </span>
  );
}
// Order.createdBy, populated or not (section 5: "display the original
// order creator's name and profile image"). Used both in the Orders
// table's "أنشئ بواسطة" column and the Order Detail page.
export function CreatorBadge({
  createdBy,
  size = 20,
}: {
  createdBy: Order["createdBy"];
  size?: number;
}) {
  if (typeof createdBy !== "object") {
    return <span dir="auto">—</span>;
  }
  return (
    <span className={"inline-flex items-center gap-[6px]"}>
      {createdBy.avatar?.url ? (
        <img
          src={createdBy.avatar.url}
          alt=""
          className={"rounded-full object-cover shrink-0 [border:1px_solid_var(--border)]"}
          style={{ width: size, height: size }}
        />
      ) : (
        <span
          className={
            "avatar inline-flex items-center justify-center rounded-full bg-[#e8f1ef] text-primary font-[650] shrink-0"
          }
          style={{ width: size, height: size, fontSize: size * 0.45 }}
        >
          {createdBy.fullName[0]}
        </span>
      )}
      <span dir="auto">{createdBy.fullName}</span>
    </span>
  );
}
export function OrderTable({
  rows,
  compact = false,
}: {
  rows: Order[];
  compact?: boolean;
}) {
  const columns: ColumnDef<Order>[] = [
    {
      header: "الطلب",
      accessorKey: "orderNumber",
      cell: ({ row }) => (
        <Link
          className={
            "order-number [&:hover]:underline flex gap-[7px] items-center text-[#467b79] text-[10px] font-semibold whitespace-nowrap max-[768px]:text-[11px]"
          }
          to={`/orders/${row.original._id}`}
        >
          {row.original.orderNumber}
          <ArrowUpRight size={13} />
        </Link>
      ),
    },
    {
      header: "العميل",
      cell: ({ row }) => (
        <div>
          <div className={"flex gap-[5px] flex-col "}>
            <strong dir="auto">{row.original.customer.name}</strong>
            <strong dir="auto">
              {row.original.customer.instagramUsername}
            </strong>
          </div>

          <small>
            {row.original.customer.governorate || row.original.customer.phone}
          </small>
        </div>
      ),
    },
    {
      header: "الحالة",
      accessorKey: "status",
      cell: ({ row }) => <Badge>{row.original.status}</Badge>,
    },
    {
      header: "الإجمالي",
      accessorKey: "totalAmount",
      cell: ({ row }) => (
        <strong className={"numeric tabular-nums whitespace-nowrap"}>
          {money(row.original.totalAmount)}
        </strong>
      ),
    },
    ...(!compact
      ? [
          {
            header: "تاريخ الإنشاء",
            accessorKey: "createdAt",
            cell: ({ row }: { row: { original: Order } }) =>
              date(row.original.createdAt),
          },
        ]
      : []),
  ];
  return <DataTable rows={rows} columns={columns} />;
}
// ==================== Status Tab Definitions ====================
// Single source of truth for the status tab bar - reads counts off the
// /orders/stats response and writes to the `status` URL param.
const STATUS_TABS: {
  value: string;
  label: string;
  statKey: keyof OrderStats | "returnedCombined";
}[] = [
  { value: "", label: "الكل", statKey: "totalOrders" },
  { value: "New", label: "الجديدة", statKey: "newOrders" },
  { value: "Scheduled", label: "المجدولة", statKey: "scheduledOrders" },
  { value: "Prepared", label: "تم التجهيز", statKey: "preparedOrders" },
  { value: "Out For Delivery", label: "مشحون", statKey: "dispatchedOrders" },
  { value: "Delivered", label: "تم التسليم", statKey: "deliveredOrders" },
  { value: "Cancelled", label: "الملغاة", statKey: "cancelledOrders" },
  {
    value: "Returned,Partially Returned",
    label: "المرتجعات",
    statKey: "returnedCombined",
  },
];
function tabCount(
  statKey: (typeof STATUS_TABS)[number]["statKey"],
  stats?: OrderStats,
) {
  if (!stats) return undefined;
  if (statKey === "returnedCombined")
    return stats.returnedOrders + stats.partiallyReturnedOrders;
  return stats[statKey] as number;
}
// Icon + subtle inactive-state tint for each status tab (section: Status
// Tabs redesign). The active tab always goes solid brand teal regardless
// of this tint - these colors only distinguish tabs from one another
// while inactive.
const STATUS_TAB_STYLE: Record<string, { icon: typeof ShoppingBag; tint: string }> = {
  "": { icon: Layers, tint: "#6b7a7c" },
  New: { icon: ShoppingBag, tint: "#3d7dbf" },
  Scheduled: { icon: CalendarClock, tint: "#8b5fbf" },
  Prepared: { icon: PackageCheck, tint: "#2f9b8f" },
  "Out For Delivery": { icon: Truck, tint: "#5a67d8" },
  Delivered: { icon: CircleCheck, tint: "#2f9e5a" },
  Cancelled: { icon: CircleX, tint: "#c0392b" },
  "Returned,Partially Returned": { icon: PackageMinus, tint: "#d98933" },
};
const ISSUES_TAB_STYLE = { icon: TriangleAlert, tint: "#c2410c" };
// Single compact segmented bar replacing both the old large KPI-card grid
// and the old separate text-only tabs strip - one row of up to 9 tabs
// (8 status tabs, role-filtered, plus the always-present Issues tab),
// evenly distributed on desktop/tablet, horizontally scrollable without
// wrapping on mobile.
function StatusTab({
  icon: Icon,
  tint,
  label,
  count,
  active,
  onClick,
}: {
  icon: typeof ShoppingBag;
  tint: string;
  label: string;
  count?: number;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "status-tab inline-flex items-center justify-center gap-[6px] rounded-[9px] [padding:9px_8px] text-[11px] font-semibold whitespace-nowrap min-h-[40px] [transition:background-color_.15s,color_.15s] max-[768px]:text-[10px] max-[768px]:[padding:9px_12px]",
        active
          ? "bg-primary text-white"
          : "bg-[#fafcfc] text-[#4c6264] [border:1px_solid_var(--border)] [&:hover]:bg-[#f1f6f5]",
      )}
    >
      <Icon size={14} style={active ? undefined : { color: tint }} />
      <span className={"truncate"}>{label}</span>
      {count !== undefined && (
        <span
          className={cn(
            "inline-flex items-center justify-center rounded-full min-w-[18px] h-[18px] [padding:0_5px] text-[9px] font-bold",
            active ? "bg-white/25 text-white" : "bg-[#eef2f3] text-[#65777a]",
          )}
        >
          {count}
        </span>
      )}
    </button>
  );
}
function StatusTabBar({
  tabs,
  stats,
  status,
  view,
  issuesCount,
  onSelectStatus,
  onSelectIssues,
}: {
  tabs: typeof STATUS_TABS;
  stats?: OrderStats;
  status: string;
  view: "orders" | "issues";
  issuesCount?: number;
  onSelectStatus: (value: string) => void;
  onSelectIssues: () => void;
}) {
  return (
    <div
      className={
        "status-tabs grid gap-[6px] [padding:16px_21px_0] max-[768px]:flex max-[768px]:flex-nowrap max-[768px]:overflow-x-auto max-[768px]:gap-[8px]"
      }
      style={{ gridTemplateColumns: `repeat(${tabs.length + 1}, minmax(0, 1fr))` }}
    >
      {tabs.map((t) => (
        <StatusTab
          key={t.value}
          icon={STATUS_TAB_STYLE[t.value].icon}
          tint={STATUS_TAB_STYLE[t.value].tint}
          label={t.label}
          count={tabCount(t.statKey, stats)}
          active={view !== "issues" && status === t.value}
          onClick={() => onSelectStatus(t.value)}
        />
      ))}
      <StatusTab
        icon={ISSUES_TAB_STYLE.icon}
        tint={ISSUES_TAB_STYLE.tint}
        label="الإشكالات"
        count={issuesCount}
        active={view === "issues"}
        onClick={onSelectIssues}
      />
    </div>
  );
}
export function StatCard({
  label,
  value,
  icon: Icon,
  active,
  onClick,
  note,
}: {
  label: string;
  value: React.ReactNode;
  icon: typeof ShoppingBag;
  active?: boolean;
  onClick?: () => void;
  note?: string;
}) {
  const Comp = onClick ? "button" : "div";
  return (
    <Comp
      type={onClick ? "button" : undefined}
      onClick={onClick}
      aria-pressed={onClick ? active : undefined}
      className={cn(
        "stat-card text-start [border:1px_solid_var(--border)] bg-white rounded-[10px] [padding:16px_17px] min-w-0 [transition:border-color_.15s,_box-shadow_.15s]",
        onClick &&
          "[&:hover]:border-[#bcdbd6] [&:hover]:[box-shadow:0_6px_16px_#12353008]",
        active && "border-primary bg-[#f3faf9] [box-shadow:0_0_0_1px_#007478]",
      )}
    >
      <div
        className={
          "stat-top flex items-center justify-between gap-[8px] text-[#748789] text-[10px] [&_svg]:text-[#6a9895]"
        }
      >
        <span className={"truncate"}>{label}</span>
        <Icon size={16} />
      </div>
      <strong
        className={
          "block text-[21px] font-semibold tracking-[-.5px] [margin:11px_0_2px] text-[#213335] truncate"
        }
      >
        {value ?? "—"}
      </strong>
      {note && <small className={"text-[9px] text-[#96a2a2]"}>{note}</small>}
    </Comp>
  );
}
// Leading icon for a filter <select> - absolutely positioned at the
// logical "start" edge (the right side under RTL), matching the search
// field's own icon treatment. The select itself gets ps-[30px] (scoped
// via the wrapper below) to make room, and the browser's own dropdown
// arrow already renders on the logical "end" edge (the left side under
// RTL) with no extra styling needed.
function FilterSelect({
  icon: Icon,
  children,
}: {
  icon: typeof MapPin;
  children: React.ReactNode;
}) {
  return (
    <span
      className={
        "relative inline-block [&_svg]:absolute [&_svg]:start-[10px] [&_svg]:top-1/2 [&_svg]:-translate-y-1/2 [&_svg]:pointer-events-none [&_svg]:text-primary [&_select]:ps-[30px]"
      }
    >
      <Icon size={14} />
      {children}
    </span>
  );
}
function OrdersTable({ rows }: { rows: Order[] }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const columns: ColumnDef<Order>[] = [
    {
      header: "العميل",
      cell: ({ row }) => (
        <strong dir="auto" className={"text-[12px] text-foreground font-semibold"}>
          {row.original.customer.name || "—"}
        </strong>
      ),
    },
    {
      header: "المنتجات",
      cell: ({ row }) => {
        const items = row.original.items;
        const shown = items.slice(0, 3);
        const extra = items.length - shown.length;
        return (
          <div className={"flex items-center gap-[4px]"}>
            {shown.map((i) => {
              const img = variantImage(
                {
                  imageId:
                    typeof i.variant === "string" ? null : i.variant.imageId,
                },
                typeof i.product === "object" ? i.product : undefined,
              );
              return img ? (
                <img
                  key={i._id}
                  src={img.url}
                  alt=""
                  className={
                    "w-[28px] h-[28px] rounded-[6px] object-cover [border:1px_solid_#e4ece7]"
                  }
                />
              ) : (
                <span
                  key={i._id}
                  className={
                    "flex items-center justify-center w-[28px] h-[28px] rounded-[6px] bg-[#f1f5ef] text-[#9aaa98] text-[13px] italic [font-family:Georgia,_serif] [border:1px_solid_#e4ece7]"
                  }
                >
                  {i.productSnapshot.name[0]}
                </span>
              );
            })}
            {extra > 0 && (
              <span
                className={
                  "flex items-center justify-center w-[28px] h-[28px] rounded-[6px] bg-[#eef2f3] text-[#65777a] text-[10px] font-semibold"
                }
              >
                +{extra}
              </span>
            )}
          </div>
        );
      },
    },
    {
      header: "عدد القطع",
      cell: ({ row }) => (
        <span className={"tabular-nums text-muted-foreground text-[11px]"}>
          {row.original.items.reduce((sum, i) => sum + i.quantity, 0)}
        </span>
      ),
    },
    {
      header: "الإجمالي",
      accessorKey: "totalAmount",
      cell: ({ row }) => (
        <strong className={"numeric tabular-nums whitespace-nowrap text-end block"}>
          {money(row.original.totalAmount)}
        </strong>
      ),
    },
    {
      header: "الحالة",
      accessorKey: "status",
      cell: ({ row }) => (
        <div className={"flex items-center gap-[6px] flex-wrap"}>
          <Badge>{row.original.status}</Badge>
          <IssueIndicator summary={row.original.issuesSummary} />
          {isAwaitingStock(row.original) && (
            <span
              title="بانتظار وصول البضاعة"
              className={
                "inline-flex items-center gap-[4px] rounded-[5px] [padding:3px_7px] text-[9px] font-semibold text-[#af8131] bg-[#fff6e3] whitespace-nowrap"
              }
            >
              <Truck size={10} />
            </span>
          )}
        </div>
      ),
    },
    {
      header: "تاريخ الإنشاء",
      accessorKey: "createdAt",
      cell: ({ row }) => (
        <span className={"whitespace-nowrap"}>
          {dateTime(row.original.createdAt)}
        </span>
      ),
    },
    {
      header: "أنشئ بواسطة",
      cell: ({ row }) => <CreatorBadge createdBy={row.original.createdBy} />,
    },
    {
      header: "إجراءات",
      meta: { mobileFullWidth: true },
      cell: ({ row }) => (
        <OrderContactActions
          orderId={row.original._id}
          phone={row.original.customer.phone}
          instagramUsername={row.original.customer.instagramUsername}
          allowEdit={actionsFor(row.original, user!.role, user!._id).edit}
        />
      ),
    },
  ];
  return (
    <DataTable
      rows={rows}
      columns={columns}
      onRowClick={(order) => navigate(`/orders/${order._id}`)}
    />
  );
}
// Compact unresolved-issue indicator for the standard Orders table (section
// 9) - count + highest unresolved priority + a single warning icon,
// deliberately not a full breakdown, to avoid overcrowding the row.
function IssueIndicator({
  summary,
}: {
  summary: Order["issuesSummary"];
}) {
  if (!summary || summary.unresolvedCount <= 0) return null;
  const priority = summary.highestPriority ?? "normal";
  return (
    <span
      title={`${summary.unresolvedCount} إشكال غير محلول - أعلى أولوية: ${ISSUE_PRIORITY_LABELS[priority]}`}
      className={cn(
        "inline-flex items-center gap-[3px] rounded-[5px] [padding:2px_6px] text-[9px] font-semibold whitespace-nowrap",
        ISSUE_PRIORITY_CLASS[priority],
      )}
    >
      <AlertTriangle size={10} /> {summary.unresolvedCount}
    </span>
  );
}
// ==================== Al-Waseet Sync Status (section 2) ====================
const CONNECTION_STATUS_LABELS: Record<AlwaseetSyncStatus["connectionStatus"], string> = {
  not_configured: "غير مُهيّأ",
  never_run: "لم تتم المزامنة بعد",
  ok: "متصل",
  permission_denied: "مرفوض من شركة الوسيط (صلاحيات)",
  error: "خطأ في الاتصال",
};
const CONNECTION_STATUS_ICON: Record<
  AlwaseetSyncStatus["connectionStatus"],
  { Icon: typeof CheckCircle2; className: string }
> = {
  not_configured: { Icon: Clock, className: "text-[#8b9999]" },
  never_run: { Icon: Clock, className: "text-[#8b9999]" },
  ok: { Icon: CheckCircle2, className: "text-[#288475]" },
  permission_denied: { Icon: XCircle, className: "text-[#af433a]" },
  error: { Icon: XCircle, className: "text-[#af433a]" },
};
function SyncStat({
  icon: Icon,
  label,
  value,
}: {
  icon: typeof Clock;
  label: string;
  value: string | number;
}) {
  return (
    <span className={"inline-flex items-center gap-[6px] whitespace-nowrap"}>
      <Icon size={13} className={"text-muted-foreground"} />
      <span className={"text-[10.5px] text-muted-foreground"}>{label}</span>
      <strong className={"text-[12px] text-foreground"}>{value}</strong>
    </span>
  );
}
function SyncStatusPanel({ status }: { status: AlwaseetSyncStatus }) {
  const { user } = useAuth();
  const cache = useQueryClient();
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { Icon, className } = CONNECTION_STATUS_ICON[status.connectionStatus];
  return (
    <div
      className={
        "sync-status-panel bg-[#f8faf9] [border:1px_solid_#e9eeeb] rounded-[10px] [padding:12px_16px] mb-[16px] flex flex-col gap-[8px]"
      }
    >
      <div
        className={
          "flex items-center justify-between gap-[14px] flex-wrap max-[768px]:flex-nowrap max-[768px]:overflow-x-auto"
        }
      >
        <div className={"flex items-center gap-[14px] flex-wrap"}>
          <span className={cn("inline-flex items-center gap-[6px] whitespace-nowrap", className)}>
            <Icon size={14} />
            <strong className={className}>{CONNECTION_STATUS_LABELS[status.connectionStatus]}</strong>
          </span>
          <SyncStat icon={Clock} label="آخر مزامنة" value={status.lastSyncAt ? dateTime(status.lastSyncAt) : "—"} />
          <SyncStat icon={CalendarClock} label="المزامنة القادمة" value={status.nextSyncAt ? dateTime(status.nextSyncAt) : "—"} />
          <SyncStat icon={PackageCheck} label="شحنات مُزامَنة" value={status.lastSyncChecked} />
          <SyncStat icon={TriangleAlert} label="إشكالات جديدة" value={status.lastSyncIssuesCreated} />
        </div>
        {admin(user?.role) && (
          <Button
            variant="secondary"
            disabled={syncing}
            onClick={async () => {
              setSyncing(true);
              setError(null);
              try {
                await api("/alwaseet/sync-issues", { method: "POST", body: {} });
                await Promise.all([
                  cache.invalidateQueries({ queryKey: ["alwaseet", "sync-status"] }),
                  cache.invalidateQueries({ queryKey: ["issues"] }),
                  cache.invalidateQueries({ queryKey: ["orders"] }),
                ]);
              } catch (e) {
                setError(e instanceof Error ? e.message : "تعذّرت المزامنة");
              } finally {
                setSyncing(false);
              }
            }}
          >
            <RefreshCw size={14} className={syncing ? "animate-spin" : ""} /> مزامنة الآن
          </Button>
        )}
      </div>
      {(error || (status.lastSyncFailed > 0) || status.lastSyncError?.message) && (
        <div className={"flex items-center gap-[10px] flex-wrap text-[10px] text-[#af433a]"}>
          {error && <span>{error}</span>}
          {status.lastSyncFailed > 0 && <span>أخطاء المزامنة: {status.lastSyncFailed}</span>}
          {status.lastSyncError?.message && <span dir="auto">{status.lastSyncError.message}</span>}
        </div>
      )}
    </div>
  );
}
function IssuesTable({ rows }: { rows: IssueOrderRow[] }) {
  const navigate = useNavigate();
  const columns: ColumnDef<IssueOrderRow>[] = [
    {
      header: "العميل",
      cell: ({ row }) => (
        <div>
          <strong dir="auto" className={"text-[12px] text-foreground font-semibold"}>
            {row.original.order.customer.name || "—"}
          </strong>
          {row.original.order.customer.instagramUsername && (
            <small dir="ltr">{row.original.order.customer.instagramUsername}</small>
          )}
        </div>
      ),
    },
    {
      header: "حالة الطلب",
      cell: ({ row }) => <Badge>{row.original.order.status}</Badge>,
    },
    {
      header: "المصدر",
      cell: ({ row }) => (
        <span className={"inline-flex items-center gap-[5px]"}>
          {row.original.hasAlwaseetSource ? (
            <Truck size={11} className={"text-[#467b79]"} />
          ) : (
            <Building2 size={11} className={"text-[#607c7e]"} />
          )}
          <SourceBadge value={row.original.hasAlwaseetSource ? "alwaseet" : "internal"} />
        </span>
      ),
    },
    {
      header: "عدد الإشكالات",
      cell: ({ row }) => (
        <span className={"tabular-nums text-muted-foreground text-[11px]"}>
          {row.original.issueCount}
        </span>
      ),
    },
    {
      header: "الإشكالات غير المحلولة",
      cell: ({ row }) =>
        row.original.unresolvedCount > 0 ? (
          <span
            className={cn(
              "inline-flex items-center gap-[4px] rounded-[5px] [padding:3px_7px] text-[10px] font-semibold whitespace-nowrap",
              ISSUE_PRIORITY_CLASS[row.original.highestUnresolvedPriority ?? "normal"],
            )}
          >
            <AlertTriangle size={11} /> {row.original.unresolvedCount}
          </span>
        ) : (
          <span
            className={
              "inline-flex items-center rounded-[5px] [padding:3px_7px] text-[10px] font-semibold text-[#288475] bg-[#eaf6f0]"
            }
          >
            تم حل الكل
          </span>
        ),
    },
    {
      header: "تاريخ الإنشاء",
      cell: ({ row }) => (
        <span className={"whitespace-nowrap text-muted-foreground text-[11px]"}>
          {dateTime(row.original.order.createdAt)}
        </span>
      ),
    },
    {
      header: "الإجراءات",
      meta: { mobileFullWidth: true },
      cell: ({ row }) => (
        <OrderContactActions
          orderId={row.original.order._id}
          phone={row.original.order.customer.phone}
          instagramUsername={row.original.order.customer.instagramUsername}
          allowEdit={false}
        />
      ),
    },
  ];
  return (
    <DataTable
      rows={rows}
      columns={columns}
      onRowClick={(row) => navigate(`/orders/${row.order._id}`)}
    />
  );
}
export function Orders() {
  const [search, setSearch] = useSearchParams();
  const { user } = useAuth();
  const page = Number(search.get("page")) || 1,
    status = search.get("status") || "",
    createdBy = search.get("createdBy") || "",
    searchTerm = search.get("search") || "",
    governorate = search.get("governorate") || "",
    awaitingStock = search.get("awaitingStock") === "1";
  // The Issues tab is a separate view, not an order-status filter (section
  // 7) - switching into/out of it never touches `status`, and vice versa
  // (see `set` below).
  const view = search.get("view") === "issues" ? "issues" : "orders";
  const issueStatus = search.get("issueStatus") || "all",
    issueType = search.get("issueType") || "",
    issuePriority = search.get("issuePriority") || "",
    issueSource = search.get("issueSource") || "all";
  const sortParam = search.get("sort") || "createdAt:desc";
  const [sortBy, sortOrder] = sortParam.split(":") as [
    "createdAt" | "totalAmount",
    "asc" | "desc",
  ];
  const validPresets = RANGE_PRESETS.map((p) => p.value) as string[];
  // No "range" in the URL means a fresh load of this page (first visit,
  // refresh, back from another section/Order Details) - fall back to the
  // user's last-applied range before defaulting to "today".
  const hasUrlRange = search.has("range");
  const storedRange = !hasUrlRange && user ? readStoredDateRange("orders", user._id) : null;
  const rangeRaw = search.get("range") || storedRange?.preset || "today";
  const rangePreset: RangePreset = (
    validPresets.includes(rangeRaw) ? rangeRaw : "today"
  ) as RangePreset;
  const rawStart = search.get("start") ?? storedRange?.start ?? null;
  const rawEnd = search.get("end") ?? storedRange?.end ?? null;
  const customStart = rawStart && isValidDateString(rawStart) ? rawStart : null;
  const customEnd = rawEnd && isValidDateString(rawEnd) ? rawEnd : null;
  const bounds = resolvePreset(rangePreset, {
    start: customStart,
    end: customEnd,
  });
  const dateRangeValue: DateRangeValue = { preset: rangePreset, ...bounds };
  const apiRange = toApiDateRange(bounds);
  const [searchInput, setSearchInput] = useState(searchTerm);
  const [filtersOpen, setFiltersOpen] = useState(false);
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
      // The standard status filter and the Issues tab are mutually
      // exclusive views (section 7) - picking one always drops the other.
      if (k === "status") prev.delete("view");
      return prev;
    });
  }
  function setView(next: "orders" | "issues") {
    setSearch((prev) => {
      if (next === "issues") prev.set("view", "issues");
      else prev.delete("view");
      prev.delete("status");
      prev.delete("page");
      return prev;
    });
  }
  // "Preparing" was removed as a filterable status - a stale bookmark/saved
  // link still pointing at it should fall back to "الكل" instead of filtering
  // to a status the UI no longer exposes.
  useEffect(() => {
    if (status === "Preparing") set("status", "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);
  function applyDateRange(next: DateRangeValue) {
    setSearch((prev) => {
      prev.set("range", next.preset);
      if (next.preset === "custom" && next.start && next.end) {
        prev.set("start", next.start);
        prev.set("end", next.end);
      } else {
        prev.delete("start");
        prev.delete("end");
      }
      prev.delete("page");
      return prev;
    });
    if (user) writeStoredDateRange("orders", user._id, next);
  }
  function clearFilters() {
    setSearch((prev) => {
      for (const k of [
        "status",
        "governorate",
        "createdBy",
        "search",
        "sort",
        "page",
        "issueStatus",
        "issueType",
        "issuePriority",
        "issueSource",
        "awaitingStock",
      ]) {
        prev.delete(k);
      }
      return prev;
    });
    setSearchInput("");
  }
  const hasActiveFilters = !!(
    status ||
    governorate ||
    createdBy ||
    searchTerm ||
    awaitingStock ||
    sortParam !== "createdAt:desc" ||
    (issueStatus && issueStatus !== "all") ||
    issueType ||
    issuePriority ||
    (issueSource && issueSource !== "all")
  );
  // Full sales-team collaboration (section 5) - the "created by" filter is
  // now available to Sales Employees too, not just admins, so every saler
  // can pick "طلباتي" or any teammate. /users/team is a minimal, narrower
  // roster (name/role/avatar only) than the admin-only /users endpoint,
  // deliberately - a saler shouldn't see every other employee's email via
  // this filter.
  const canFilterByEmployee = admin(user?.role) || user?.role === "saler";
  const users = useQuery({
    queryKey: ["users", "team"],
    queryFn: () => api<User[]>("/users/team"),
    enabled: canFilterByEmployee,
  });
  const filterParams = {
    createdBy,
    search: searchTerm,
    governorate,
    dateFrom: apiRange.dateFrom,
    dateTo: apiRange.dateTo,
    awaitingStock: awaitingStock ? "1" : undefined,
  };
  const statsQuery = useQuery({
    queryKey: ["orders", "stats", filterParams],
    queryFn: () =>
      api<{ stats: OrderStats }>(`/orders/stats${query(filterParams)}`),
  });
  const ordersQuery = useQuery({
    queryKey: ["orders", { page, status, sortBy, sortOrder, ...filterParams }],
    queryFn: () =>
      api<{ orders: Order[] }>(
        `/orders${query({ page, status, sortBy, sortOrder, limit: 15, ...filterParams })}`,
      ),
    enabled: view === "orders",
  });
  // Always fetched (like statsQuery above) regardless of which view is
  // active, so the "الإشكالات" tab's unresolved-order count stays visible
  // even while browsing the normal Orders table - the Backend's own stats
  // there deliberately ignore issueStatus/issueType/issuePriority, so this
  // single query also doubles as the paginated table once `view` switches
  // to "issues".
  const syncStatusQuery = useQuery({
    queryKey: ["alwaseet", "sync-status"],
    queryFn: () => api<{ status: AlwaseetSyncStatus }>("/alwaseet/sync-status"),
    enabled: view === "issues",
    refetchInterval: view === "issues" ? 60_000 : false,
  });
  const issuesQuery = useQuery({
    queryKey: [
      "issues",
      {
        page,
        issueStatus,
        issueType,
        issuePriority,
        issueSource,
        createdBy,
        search: searchTerm,
        dateFrom: apiRange.dateFrom,
        dateTo: apiRange.dateTo,
      },
    ],
    queryFn: () =>
      api<{ rows: IssueOrderRow[]; stats: IssuesStats }>(
        `/orders/issues${query({
          page,
          limit: 15,
          status: issueStatus,
          type: issueType,
          priority: issuePriority,
          source: issueSource,
          createdBy,
          search: searchTerm,
          dateFrom: apiRange.dateFrom,
          dateTo: apiRange.dateTo,
        })}`,
      ),
  });
  function refresh() {
    void ordersQuery.refetch();
    void statsQuery.refetch();
    void issuesQuery.refetch();
    void syncStatusQuery.refetch();
  }
  const stats = statsQuery.data?.data.stats;
  const visibleTabs = STATUS_TABS.filter(
    (t) =>
      user?.role !== "follow-up" || !["New", "Scheduled"].includes(t.value),
  );
  const metricCards = [
    {
      label: "إجمالي القطع المطلوبة",
      value: stats?.totalOrderedUnits,
      icon: Boxes,
    },
    ...(stats?.deliveredRevenue !== undefined
      ? [
          {
            label: "المبيعات المحققة",
            value: money(stats.deliveredRevenue),
            icon: Wallet,
          },
        ]
      : []),
    ...(stats?.averageDeliveredOrderValue !== undefined
      ? [
          {
            label: "متوسط قيمة الطلب",
            value: money(stats.averageDeliveredOrderValue),
            icon: Wallet,
          },
        ]
      : []),
    {
      label: "نسبة الإلغاء",
      value: stats ? `${stats.cancellationRate}%` : undefined,
      icon: Percent,
    },
    {
      label: "نسبة المرتجعات",
      value: stats ? `${stats.returnRate}%` : undefined,
      icon: Percent,
    },
  ];
  return (
    <>
      <PageTitle
        title="إدارة الطلبات"
        description="تتبّع كل طلب من لحظة إنشائه حتى تسليمه، مع إحصاءات محدّثة لحظيًا."
        action={
          <div className={"flex items-center gap-[10px] flex-wrap justify-end"}>
            <DateRangePicker value={dateRangeValue} onApply={applyDateRange} />
            <Button
              variant="secondary"
              onClick={refresh}
              aria-label="تحديث البيانات"
            >
              <RefreshCw
                size={16}
                className={ordersQuery.isFetching ? "animate-spin" : ""}
              />
            </Button>
            {user?.role !== "follow-up" && (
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
      <div
        className={
          "stat-grid grid grid-cols-5 gap-[13px] mb-[22px] min-[768px]:max-[1200px]:grid-cols-3 max-[768px]:grid-cols-2"
        }
      >
        {metricCards.map((c) => (
          <StatCard
            key={c.label}
            label={c.label}
            value={c.value}
            icon={c.icon}
          />
        ))}
      </div>
      <section className={PANEL_CLASS}>
        <StatusTabBar
          tabs={visibleTabs}
          stats={stats}
          status={status}
          view={view}
          issuesCount={issuesQuery.data?.data.stats.unresolvedOrders}
          onSelectStatus={(v) => set("status", v)}
          onSelectIssues={() => setView("issues")}
        />
        <div
          className={
            "toolbar [padding:16px_21px] [border-bottom:1px_solid_var(--border)] flex items-center justify-between gap-[15px] flex-wrap [&>input]:max-w-[350px] [&_select]:text-[11px] max-[768px]:[padding:14px] max-[768px]:gap-[12px] max-[768px]:items-stretch"
          }
        >
          <div
            className={
              "filters flex gap-[6px] flex-wrap items-center w-full [&_select]:text-[11px] max-[768px]:flex-col max-[768px]:items-stretch max-[768px]:gap-[8px] max-[768px]:[&_select]:flex-1 max-[768px]:[&_select]:min-w-[130px]"
            }
          >
            <div
              className={
                "flex gap-[6px] flex-1 min-w-[160px] max-[768px]:items-center max-[768px]:w-full"
              }
            >
              <label
                className={
                  "search-field relative w-full [&_svg]:absolute [&_svg]:start-[11px] [&_svg]:top-[11px] [&_svg]:text-[#95aaa7] [&_input]:ps-[33px] [&_input]:text-[11px]"
                }
              >
                <Search size={15} />
                <input
                  aria-label="البحث في الطلبات"
                  placeholder="رقم الطلب، العميل، الهاتف، أو إنستغرام…"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                />
              </label>
              <button
                type="button"
                onClick={() => setFiltersOpen((v) => !v)}
                aria-expanded={filtersOpen}
                className={cn(
                  "hidden max-[768px]:inline-flex items-center gap-[6px] rounded-[8px] [border:1px_solid_var(--border)] [padding:0_14px] min-h-[43px] text-[11px] font-semibold whitespace-nowrap shrink-0",
                  hasActiveFilters ? "text-primary bg-[#edf6f4]" : "bg-white text-[#4c6264]",
                )}
              >
                <SlidersHorizontal size={14} />
                تصفية
                {hasActiveFilters && (
                  <span
                    className={"inline-block w-[6px] h-[6px] rounded-full bg-primary"}
                  />
                )}
              </button>
            </div>
            <div
              className={cn(
                "contents",
                "max-[768px]:flex max-[768px]:flex-col max-[768px]:gap-[8px] max-[768px]:w-full",
                !filtersOpen && "max-[768px]:hidden",
              )}
            >
            {view === "orders" && (
              <FilterSelect icon={MapPin}>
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
              </FilterSelect>
            )}
            {view === "orders" ? (
              <FilterSelect icon={ListFilter}>
                <select
                  aria-label="تصفية حسب الحالة"
                  value={status}
                  onChange={(e) => set("status", e.target.value)}
                >
                  <option value="">جميع الحالات</option>
                  {statuses
                    .filter((s) => s !== "Preparing")
                    .filter(
                      (s) =>
                        user?.role !== "follow-up" ||
                        !["New", "Scheduled", "Cancelled"].includes(s),
                    )
                    .map((s) => (
                      <option key={s} value={s}>
                        {enumLabel(s)}
                      </option>
                    ))}
                </select>
              </FilterSelect>
            ) : null}
            {view === "orders" && (
              <button
                type="button"
                aria-pressed={awaitingStock}
                onClick={() =>
                  set("awaitingStock", awaitingStock ? "" : "1")
                }
                className={cn(
                  "inline-flex items-center gap-[6px] rounded-[7px] [border:1px_solid_var(--border)] [padding:7px_10px] text-[11px] font-semibold whitespace-nowrap",
                  awaitingStock
                    ? "text-[#af8131] bg-[#fff6e3] border-[#f3dfca]"
                    : "text-[#637a7d] bg-white",
                )}
              >
                <Truck size={13} className={awaitingStock ? "" : "text-primary"} />{" "}
                بانتظار وصول البضاعة
              </button>
            )}
            {view === "issues" && (
              <>
                <select
                  aria-label="تصفية حسب حالة الإشكال"
                  value={issueStatus}
                  onChange={(e) => set("issueStatus", e.target.value)}
                >
                  <option value="all">جميع الإشكالات</option>
                  <option value="open">مفتوحة</option>
                  <option value="in_progress">قيد المتابعة</option>
                  <option value="resolved">تم الحل</option>
                </select>
                <select
                  aria-label="تصفية حسب مصدر الإشكال"
                  value={issueSource}
                  onChange={(e) => set("issueSource", e.target.value)}
                >
                  <option value="all">جميع الإشكالات</option>
                  <option value="alwaseet">إشكالات شركة الوسيط</option>
                  <option value="internal">الإشكالات الداخلية</option>
                </select>
                <select
                  aria-label="تصفية حسب نوع الإشكال"
                  value={issueType}
                  onChange={(e) => set("issueType", e.target.value)}
                >
                  <option value="">جميع الأنواع</option>
                  {issueTypes.map((t) => (
                    <option key={t} value={t}>
                      {ISSUE_TYPE_LABELS[t]}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="تصفية حسب الأولوية"
                  value={issuePriority}
                  onChange={(e) => set("issuePriority", e.target.value)}
                >
                  <option value="">جميع الأولويات</option>
                  {issuePriorities.map((p) => (
                    <option key={p} value={p}>
                      {ISSUE_PRIORITY_LABELS[p]}
                    </option>
                  ))}
                </select>
              </>
            )}
            {canFilterByEmployee && (
              <span>
                <FilterSelect icon={UsersRound}>
                  <select
                    aria-label="تصفية حسب عضو الفريق"
                    value={createdBy}
                    onChange={(e) => set("createdBy", e.target.value)}
                    disabled={users.isError}
                  >
                    <option value="">جميع الموظفين</option>
                    <option value={user!._id}>طلباتي</option>
                    {users.data?.data
                      .filter((u) => u._id !== user!._id)
                      .map((u) => (
                        <option key={u._id} value={u._id}>
                          {u.fullName}
                        </option>
                      ))}
                  </select>
                </FilterSelect>
                {users.isError && (
                  <small className={"block text-[#a24b43]"}>
                    تعذّر تحميل أعضاء الفريق.{" "}
                    <button
                      type="button"
                      className={"text-link text-primary font-semibold"}
                      onClick={() => void users.refetch()}
                    >
                      إعادة المحاولة
                    </button>
                  </small>
                )}
              </span>
            )}
            {view === "orders" && (
              <FilterSelect icon={ArrowDownWideNarrow}>
                <select
                  aria-label="ترتيب النتائج"
                  value={sortParam}
                  onChange={(e) => set("sort", e.target.value)}
                >
                  <option value="createdAt:desc">الأحدث أولاً</option>
                  <option value="createdAt:asc">الأقدم أولاً</option>
                  <option value="totalAmount:desc">الأعلى قيمة</option>
                  <option value="totalAmount:asc">الأدنى قيمة</option>
                </select>
              </FilterSelect>
            )}
            {hasActiveFilters && (
              <Button variant="ghost" onClick={clearFilters}>
                مسح الفلاتر
              </Button>
            )}
            </div>
          </div>
        </div>
        {view === "issues" ? (
          issuesQuery.isPending ? (
            <Loading />
          ) : issuesQuery.error ? (
            <ErrorBox
              error={issuesQuery.error}
              retry={() => void issuesQuery.refetch()}
            />
          ) : (
            <>
              {syncStatusQuery.data && (
                <SyncStatusPanel status={syncStatusQuery.data.data.status} />
              )}
              <IssuesTable rows={issuesQuery.data.data.rows} />
              <Pager
                page={page}
                pagination={issuesQuery.data.pagination}
                onChange={(p) => set("page", String(p))}
              />
            </>
          )
        ) : ordersQuery.isPending || statsQuery.isPending ? (
          <Loading />
        ) : ordersQuery.error ? (
          <ErrorBox
            error={ordersQuery.error}
            retry={() => void ordersQuery.refetch()}
          />
        ) : (
          <>
            <OrdersTable rows={ordersQuery.data.data.orders} />
            <Pager
              page={page}
              pagination={ordersQuery.data.pagination}
              onChange={(p) => set("page", String(p))}
            />
          </>
        )}
      </section>
    </>
  );
}
