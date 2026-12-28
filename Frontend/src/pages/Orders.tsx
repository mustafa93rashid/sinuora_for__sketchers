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
  Phone,
  Search,
  RefreshCw,
  Inbox,
  PackageCheck,
  Truck,
  CheckCircle2,
  XCircle,
  Undo2,
  Printer,
  Receipt,
  Download,
  RotateCcw,
  ShoppingBag,
  Boxes,
  Wallet,
  Percent,
  CalendarClock,
  Check,
  AlertTriangle,
  Paperclip,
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
import { canPrintSinuoraReceipt, printSinuoraReceipt } from "../lib/sinuoraReceipt";
import {
  statuses,
  type Order,
  type History,
  type User,
  type OrderStats,
  type Status,
  issueTypes,
  issuePriorities,
  type OrderIssue,
  type IssueOrderRow,
  type IssuesStats,
  type IssueType,
  type IssuePriority,
  type IssueStatus,
  type IssueSource,
  type AlwaseetRegion,
  type AlwaseetSyncStatus,
  type IntegrationStatus,
} from "../lib/types";
import { deliveryTimeLabel } from "../lib/deliveryTimes";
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
const RETURN_REASON_LABELS: Record<string, string> = {
  SIZE_ISSUE: "القياس غير مناسب",
  COLOR_ISSUE: "اللون غير مناسب",
  NOT_AS_DESCRIBED: "المنتج غير مطابق للطلب",
  DAMAGED: "وجود عيب في المنتج",
  PREPARATION_ERROR: "خطأ في تجهيز الطلب",
  REFUSED: "رفض الاستلام",
  CHANGED_MIND: "تغيير رأي الزبون",
  OTHER: "سبب آخر",
  // Legacy - no longer offered as a new choice below, still rendered for
  // returns recorded before this list was aligned to the suggested reasons.
  NO_ANSWER: "لا يوجد رد",
  WRONG_ADDRESS: "عنوان خاطئ",
};
// ==================== Order Issues ====================
const ISSUE_TYPE_LABELS: Record<IssueType, string> = {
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
const ISSUE_PRIORITY_LABELS: Record<IssuePriority, string> = {
  normal: "عادية",
  high: "عالية",
  urgent: "عاجلة",
};
const ISSUE_PRIORITY_CLASS: Record<IssuePriority, string> = {
  normal: "text-[#607c7e] bg-[#eef2f3]",
  high: "text-[#af8131] bg-[#fff6e3]",
  urgent: "text-[#af433a] bg-[#fff0ef]",
};
const ISSUE_STATUS_LABELS: Record<IssueStatus, string> = {
  open: "مفتوح",
  in_progress: "قيد المتابعة",
  resolved: "تم الحل",
};
// Mirrors the Backend's own orderIssue.helper.js ISSUE_EVENT_LABELS -
// used both for the Order Activity Timeline (via `history.label`, already
// computed server-side) and as a fallback line here when an automatic
// follow-up event has no driver note text of its own.
const ISSUE_EVENT_LABELS: Record<string, string> = {
  created: "تم تسجيل مشكلة",
  started_follow_up: "تم بدء متابعة المشكلة",
  note_added: "تمت إضافة ملاحظة",
  resolved: "تم حل المشكلة",
  reopened: "تمت إعادة فتح المشكلة",
  alwaseet_detected: "تم تسجيل إشكال تلقائياً من شركة الوسيط",
  alwaseet_notes_updated: "تم تحديث ملاحظات مندوب التوصيل",
  alwaseet_delivery_failed: "تعذر تسليم الطلب",
  alwaseet_customer_refused: "رفض الزبون استلام الطلب",
  alwaseet_return_status: "تم تحديث حالة المرتجع لدى شركة الوسيط",
};
const ISSUE_STATUS_CLASS: Record<IssueStatus, string> = {
  open: "text-[#af433a] bg-[#fff0ef]",
  in_progress: "text-[#af8131] bg-[#fff6e3]",
  resolved: "text-[#288475] bg-[#eaf6f0]",
};
function IssueBadge({
  kind,
  value,
}: {
  kind: "priority" | "status";
  value: string;
}) {
  const label =
    kind === "priority"
      ? ISSUE_PRIORITY_LABELS[value as IssuePriority]
      : ISSUE_STATUS_LABELS[value as IssueStatus];
  const className =
    kind === "priority"
      ? ISSUE_PRIORITY_CLASS[value as IssuePriority]
      : ISSUE_STATUS_CLASS[value as IssueStatus];
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-[5px] [padding:3px_7px] text-[10px] font-semibold whitespace-nowrap",
        className,
      )}
    >
      {label ?? value}
    </span>
  );
}
// "شركة الوسيط" / "تسجيل داخلي" (section 4/5).
const ISSUE_SOURCE_LABELS: Record<IssueSource, string> = {
  alwaseet: "شركة الوسيط",
  internal: "تسجيل داخلي",
};
const ISSUE_SOURCE_CLASS: Record<IssueSource, string> = {
  alwaseet: "text-[#467b79] bg-[#eaf3f2]",
  internal: "text-[#607c7e] bg-[#eef2f3]",
};
function SourceBadge({ value }: { value: IssueSource }) {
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
function CreatorBadge({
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
// A provider-driven event/issue is never attributed to a fictional
// employee (createdBy/performedBy/changedBy stay null server-side) -
// every attribution render site must check this instead of falling back
// to a generic "team member" label for a null value.
function attributedTo(
  entity: { fullName: string } | string | null | undefined,
  isAutomatic: boolean,
) {
  if (isAutomatic) return "شركة الوسيط";
  if (entity && typeof entity === "object") return entity.fullName;
  return "عضو الفريق";
}
const SCHEDULING_REASONS = [
  "بناءً على طلب الزبون",
  "الزبون غير متاح",
  "انتظار تأكيد الزبون",
  "تأجيل موعد الاستلام",
  "انتظار توفر قطعة",
  "سبب آخر",
];
const OTHER_REASON = "سبب آخر";
// Splits an ISO instant into the Baghdad-local "YYYY-MM-DD" / "HH:mm" pair
// a <input type="date"> / <input type="time"> defaultValue needs.
function baghdadDateTimeParts(iso: string) {
  const value = new Date(iso);
  return {
    date: new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Baghdad",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(value),
    time: new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Baghdad",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(value),
  };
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
// ==================== Primary Status Timeline ====================
// New -> Prepared -> Shipped -> Delivered is the only sequence shown here -
// the special statuses (Scheduled/Cancelled/Returned/Partially Returned)
// stay off the timeline entirely (surfaced instead via the page's own
// Badge + the scheduling/return banners above) per the "special order
// statuses" requirement.
const PRIMARY_STAGES: { value: Status; label: string; icon: typeof Inbox }[] =
  [
    { value: "New", label: "جديد", icon: Inbox },
    { value: "Prepared", label: "مجهز", icon: PackageCheck },
    { value: "Out For Delivery", label: "مشحون", icon: Truck },
    { value: "Delivered", label: "تم التسليم", icon: CheckCircle2 },
  ];
const PRIMARY_STAGE_INDEX: Partial<Record<Status, number>> = {
  New: 0,
  Preparing: 0,
  Prepared: 1,
  "Out For Delivery": 2,
  Delivered: 3,
};
// Returns which stages read as "completed" (every index up to and
// including `completedThrough`) and which single stage (if any) reads as
// "current" - a Returned/Partially Returned/Cancelled order deliberately
// resolves to no "current" stage, since its real state is communicated by
// the banners/badge instead, not by implying it's still progressing.
function timelineProgress(status: Status): {
  completedThrough: number;
  current: number | null;
} {
  if (status === "Cancelled") return { completedThrough: -1, current: null };
  if (status === "Returned" || status === "Partially Returned")
    return { completedThrough: 2, current: null };
  const index = status === "Scheduled" ? 0 : (PRIMARY_STAGE_INDEX[status] ?? 0);
  return { completedThrough: index - 1, current: index };
}
// Which (single) action, if any, clicking a given stage should offer -
// strictly the one adjacent step in either direction, gated by the exact
// same `allowed.*` flags the contextual action buttons use, so the
// Backend's authorization is never second-guessed here.
function stageAction(
  stage: Status,
  order: Order,
  allowed: ReturnType<typeof actionsFor>,
): string | null {
  if (stage === "Prepared") {
    if (order.status === "Out For Delivery" && allowed.revertToPrepared)
      return "revertToPrepared";
    if (
      ["New", "Scheduled", "Preparing"].includes(order.status) &&
      allowed.prepare
    )
      return "prepare";
    return null;
  }
  if (stage === "New") return allowed.revertToNew ? "revertToNew" : null;
  if (stage === "Out For Delivery") {
    if (order.status === "Delivered" && allowed.revertToShipped)
      return "revertToShipped";
    if (order.status === "Prepared" && allowed.ship) return "ship";
    return null;
  }
  if (stage === "Delivered") return allowed.deliver ? "deliver" : null;
  return null;
}
function StatusTimeline({
  order,
  allowed,
  onSelect,
}: {
  order: Order;
  allowed: ReturnType<typeof actionsFor>;
  onSelect: (action: string) => void;
}) {
  const { completedThrough, current } = timelineProgress(order.status);
  return (
    <ol
      aria-label="مراحل الطلب الأساسية"
      className={
        "status-timeline flex items-start [padding:22px_25px] max-[768px]:[padding:18px_16px] max-[768px]:gap-[2px]"
      }
    >
      {PRIMARY_STAGES.map((stage, i) => {
        const state =
          i <= completedThrough
            ? "completed"
            : i === current
              ? "current"
              : "upcoming";
        const action = stageAction(stage.value, order, allowed);
        const Icon = state === "completed" ? Check : stage.icon;
        return (
          <li
            key={stage.value}
            className={"flex-1 flex flex-col items-stretch min-w-0"}
          >
            <div className={"flex items-center"}>
              <span
                className={cn(
                  "connector h-[2px] flex-1 rounded-full",
                  i === 0
                    ? "opacity-0"
                    : i <= completedThrough
                      ? "bg-primary"
                      : "bg-[#e3e9e8]",
                )}
              />
              <button
                type="button"
                disabled={!action}
                onClick={() => action && onSelect(action)}
                title={
                  action
                    ? `${stage.label} — انقر للتغيير إلى هذه المرحلة`
                    : stage.label
                }
                aria-label={stage.label}
                aria-current={state === "current" ? "step" : undefined}
                className={cn(
                  "stage-dot shrink-0 flex items-center justify-center w-[38px] h-[38px] rounded-full [border-width:2px] [border-style:solid] [transition:background_.15s,border-color_.15s,box-shadow_.15s]",
                  state === "completed" &&
                    "bg-[#2f9e6e] border-[#2f9e6e] text-white",
                  state === "current" &&
                    "bg-white border-primary text-primary [box-shadow:0_0_0_4px_#e3f3f1]",
                  state === "upcoming" &&
                    "bg-[#f3f6f5] border-[#e3e9e8] text-[#9fb0ae]",
                  action &&
                    "cursor-pointer [&:hover]:[box-shadow:0_0_0_4px_#e3f3f1]",
                  !action && "cursor-default",
                )}
              >
                <Icon size={17} />
              </button>
              <span
                className={cn(
                  "connector h-[2px] flex-1 rounded-full",
                  i === PRIMARY_STAGES.length - 1
                    ? "opacity-0"
                    : i < completedThrough
                      ? "bg-primary"
                      : "bg-[#e3e9e8]",
                )}
              />
            </div>
            <span
              className={cn(
                "mt-[9px] text-center text-[11px] font-semibold",
                state === "upcoming"
                  ? "text-[#9fb0ae]"
                  : "text-[#355052]",
              )}
            >
              {stage.label}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
// ==================== Al-Waseet Shipping Panel ====================
// Stores the destination city/region mapping and, since Phase 4, can
// register the shipment with Al-Waseet itself - but ALWASEET_ENABLED stays
// false until explicitly authorized, so the Backend's own hard gate
// refuses the real external call regardless of what happens here. Never
// conflated with the order's own status timeline/badge above - this is a
// separate concern (`shipping.integrationStatus`) that happens to live in
// the same aside column.
const INTEGRATION_STATUS_LABELS: Record<IntegrationStatus, string> = {
  not_registered: "لم يُسجَّل بعد",
  registering: "قيد التسجيل…",
  registered: "مُسجَّلة",
  failed: "فشل التسجيل",
  pending_unconfirmed: "غير مؤكدة — تتطلب مراجعة",
};
const INTEGRATION_STATUS_CLASS: Record<IntegrationStatus, string> = {
  not_registered: "text-[#748789] bg-[#eef2f3]",
  registering: "text-[#af8131] bg-[#fff6e3]",
  registered: "text-[#288475] bg-[#eaf6f0]",
  failed: "text-[#af433a] bg-[#fff0ef]",
  pending_unconfirmed: "text-[#af433a] bg-[#fff0ef]",
};
function ShippingPanel({ order }: { order: Order }) {
  const { user } = useAuth();
  const cache = useQueryClient();
  const [locationOpen, setLocationOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [syncPending, setSyncPending] = useState(false);
  const mapping = order.shippingMapping;
  const eligibility = order.shippingEligibility;
  const shipping = order.shipping;
  const canManage = admin(user?.role);
  const integrationStatus = shipping?.integrationStatus || "not_registered";
  // Lets the panel honestly reflect whether live registration is actually
  // switched on server-side (ALWASEET_ENABLED), instead of only finding out
  // after a failed registration attempt.
  const statusQuery = useQuery({
    queryKey: ["alwaseet", "status"],
    queryFn: () => api<{ enabled: boolean; configured: boolean }>("/alwaseet/status"),
    staleTime: 5 * 60_000,
  });
  const liveRegistrationEnabled = statusQuery.data?.data.enabled !== false;
  const regionsQuery = useQuery({
    queryKey: ["alwaseet", "regions", mapping?.cityId],
    queryFn: () =>
      api<{ regions: AlwaseetRegion[] }>(
        `/alwaseet/regions${query({ cityId: mapping!.cityId! })}`,
      ),
    enabled: locationOpen && !!mapping?.cityId,
  });
  if (
    !["Prepared", "Out For Delivery", "Delivered", "Returned", "Partially Returned"].includes(
      order.status,
    ) ||
    !mapping
  )
    return null;
  const itemCount = order.items.reduce((s, i) => s + i.quantity, 0);
  const canRegister =
    canManage &&
    liveRegistrationEnabled &&
    eligibility?.eligible &&
    ["not_registered", "failed"].includes(integrationStatus);
  return (
    <section className={PANEL_PADDED_CLASS}>
      <h3>
        <Truck size={17} /> شحن شركة الوسيط
      </h3>
      <p>
        <span
          className={cn(
            "inline-flex items-center rounded-[5px] [padding:3px_8px] text-[10px] font-semibold",
            INTEGRATION_STATUS_CLASS[integrationStatus],
          )}
        >
          حالة التسجيل: {INTEGRATION_STATUS_LABELS[integrationStatus]}
        </span>
      </p>
      {!liveRegistrationEnabled && (
        <p
          className={
            "mt-[8px] text-[#af8131] bg-[#fff6e3] rounded-[8px] [padding:10px_12px] text-[11px]"
          }
        >
          التسجيل الفعلي للشحنات معطّل حاليًا من إعدادات الخادم
          (ALWASEET_ENABLED=false).
        </p>
      )}
      {!mapping.supported ? (
        <p
          className={
            "mt-[8px] text-[#af433a] bg-[#fff0ef] rounded-[8px] [padding:10px_12px] text-[11px]"
          }
          dir="auto"
        >
          لا تدعم شركة الوسيط محافظة «{mapping.governorate}» حاليًا. لا يمكن تحديد
          موقع شحن لهذا الطلب عبر شركة الوسيط.
        </p>
      ) : (
        <>
          <p dir="auto">المدينة: {mapping.cityName}</p>
          <p dir="auto">
            المنطقة: {shipping?.regionName || "لم تُحدد بعد"}
          </p>
          <p>
            حجم الطرد:{" "}
            {shipping?.packageSizeLabel || "سيُحدَّد تلقائيًا عند الحفظ"}
          </p>
          {shipping?.externalOrderId && (
            <p dir="ltr">رقم شحنة شركة الوسيط: {shipping.externalOrderId}</p>
          )}
          {integrationStatus === "registered" && (
            <p dir="auto">
              الحالة الخارجية:{" "}
              {shipping?.externalStatus ||
                "غير متاحة حاليًا - صلاحية الاستعلام عن الحالة مرفوضة من شركة الوسيط لهذا الحساب"}
            </p>
          )}
          {shipping?.registeredAt && (
            <p>تاريخ التسجيل: {dateTime(shipping.registeredAt)}</p>
          )}
          {shipping?.registeredBy && (
            <p dir="auto">
              الموظف المسؤول:{" "}
              {typeof shipping.registeredBy === "object"
                ? shipping.registeredBy.fullName
                : "عضو الفريق"}
            </p>
          )}
          {shipping?.lastError?.message && integrationStatus !== "registered" && (
            <p
              className={
                "mt-[6px] text-[#af433a] bg-[#fff0ef] rounded-[8px] [padding:8px_10px] text-[10.5px]"
              }
              dir="auto"
            >
              {shipping.lastError.message}
            </p>
          )}
          {mapping.normalizedMobile && (
            <p dir="ltr">الرقم المُرسل لشركة الوسيط: {mapping.normalizedMobile}</p>
          )}
          {!eligibility?.eligible &&
            integrationStatus !== "registered" &&
            eligibility!.reasons.length > 0 && (
              <ul
                className={
                  "mt-[8px] flex flex-col gap-[4px] text-[#af433a] bg-[#fff0ef] rounded-[8px] [padding:10px_12px] text-[10.5px] [list-style:disc] ps-[16px]"
                }
              >
                {eligibility!.reasons.map((reason) => (
                  <li key={reason} dir="auto">
                    {reason}
                  </li>
                ))}
              </ul>
            )}
          <div className={"flex gap-[8px] flex-wrap mt-[10px]"}>
            {/* Fallback only - shipping is normally resolved directly on
                the Create/Edit Order form now. This only appears for a
                legacy order that predates that (never required to re-pick
                a region that's already saved). */}
            {canManage && !shipping?.regionId && integrationStatus !== "registered" && (
              <Button variant="secondary" onClick={() => setLocationOpen(true)}>
                تحديد المنطقة (طلب قديم)
              </Button>
            )}
            {canRegister && (
              <Button onClick={() => setConfirmOpen(true)}>
                {integrationStatus === "failed" ? (
                  <>
                    <RotateCcw size={15} /> إعادة المحاولة
                  </>
                ) : (
                  "تسجيل الشحنة لدى شركة الوسيط"
                )}
              </Button>
            )}
            {shipping?.hasReceipt && (
              <>
                <Button variant="secondary" asChild>
                  <a
                    href={`${apiBase}/orders/${order._id}/shipping/receipt`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    <Printer size={15} /> طباعة وصل شركة الوسيط
                  </a>
                </Button>
                <Button variant="secondary" asChild>
                  <a
                    href={`${apiBase}/orders/${order._id}/shipping/receipt?download=1`}
                  >
                    <Download size={15} /> تحميل الإيصال
                  </a>
                </Button>
              </>
            )}
            {canPrintSinuoraReceipt(order) && (
              <Button
                variant="secondary"
                onClick={() => {
                  void printSinuoraReceipt(order).catch((error: Error) => {
                    alert(error.message);
                  });
                }}
              >
                <Receipt size={15} /> طباعة وصل سينيورا
              </Button>
            )}
            {integrationStatus === "registered" && (
              <Button
                variant="secondary"
                disabled={syncPending}
                onClick={async () => {
                  setSyncPending(true);
                  try {
                    await api(`/orders/${order._id}/issues/sync-alwaseet`, {
                      method: "POST",
                      body: {},
                    });
                    await cache.invalidateQueries({ queryKey: ["order", order._id] });
                  } catch (error) {
                    // A permission/API error (still the case for this
                    // account as of this writing) surfaces honestly rather
                    // than silently pretending the sync worked.
                    alert((error as Error).message);
                  } finally {
                    setSyncPending(false);
                  }
                }}
              >
                <RefreshCw size={15} /> مزامنة الإشكالات
              </Button>
            )}
          </div>
        </>
      )}
      <Modal
        title="تحديد منطقة شركة الوسيط"
        open={locationOpen}
        onOpenChange={setLocationOpen}
        description="اختر المنطقة المطابقة لعنوان العميل ضمن شركة الوسيط. القائمة مأخوذة مباشرة من شركة الوسيط."
      >
        {regionsQuery.isPending ? (
          <Loading />
        ) : regionsQuery.error ? (
          <ErrorBox
            error={regionsQuery.error}
            retry={() => void regionsQuery.refetch()}
          />
        ) : (
          <FieldsForm
            submit="حفظ المنطقة"
            fields={[
              {
                name: "regionId",
                label: "المنطقة",
                required: true,
                value: shipping?.regionId || "",
                options: regionsQuery.data.data.regions.map((r) => ({
                  value: r.id,
                  label: r.region_name,
                })),
              },
            ]}
            onSubmit={async (data) => {
              await api(`/orders/${order._id}/shipping/location`, {
                method: "PATCH",
                body: { regionId: String(data.get("regionId") || "") },
              });
              await cache.invalidateQueries({
                queryKey: ["order", order._id],
              });
              setLocationOpen(false);
            }}
          />
        )}
      </Modal>
      <Modal
        title="تأكيد تسجيل الشحنة"
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        description="راجع بيانات الشحنة قبل إرسالها إلى شركة الوسيط. لا يمكن التراجع عن التسجيل بعد تأكيده."
      >
        <div
          className={
            "preview bg-[#f8faf9] [border:1px_solid_#e9eeeb] rounded-[9px] [padding:14px_16px] [&_p]:flex [&_p]:justify-between [&_p]:gap-[12px] [&_p]:text-[11px] [&_p]:text-[#51706e] [&_p]:[margin:5px_0]"
          }
        >
          <p>
            <span>اسم العميل</span>
            <strong dir="auto">{order.customer.name || "—"}</strong>
          </p>
          <p>
            <span>رقم الهاتف</span>
            <strong dir="ltr">{mapping.normalizedMobile || "—"}</strong>
          </p>
          {mapping.normalizedMobile2 && (
            <p>
              <span>الهاتف الثاني</span>
              <strong dir="ltr">{mapping.normalizedMobile2}</strong>
            </p>
          )}
          <p>
            <span>المدينة والمنطقة</span>
            <strong dir="auto">
              {mapping.cityName} · {shipping?.regionName}
            </strong>
          </p>
          <p>
            <span>حجم الطرد</span>
            <strong>{shipping?.packageSizeLabel}</strong>
          </p>
          <p>
            <span>عدد القطع</span>
            <strong>{itemCount}</strong>
          </p>
          <p>
            <span>استبدال/راجع</span>
            <strong>لا</strong>
          </p>
          <p
            className={
              "pt-[10px] mt-[6px] [border-top:1px_solid_#dfe8e4] [&_strong]:text-[16px]"
            }
          >
            <span>المبلغ المطلوب تحصيله (COD)</span>
            <strong>{money(order.totalAmount)}</strong>
          </p>
        </div>
        <FieldsForm
          submit="تأكيد التسجيل"
          fields={[]}
          onCancel={() => setConfirmOpen(false)}
          onSubmit={async () => {
            await api(`/orders/${order._id}/shipping/register`, {
              method: "POST",
              body: {},
            });
            await cache.invalidateQueries({ queryKey: ["order", order._id] });
            setConfirmOpen(false);
          }}
        />
      </Modal>
    </section>
  );
}
export function OrderDetail() {
  const { id } = useParams(),
    { user } = useAuth(),
    cache = useQueryClient();
  const [action, setAction] = useState("");
  const [key] = useState(() => requestKey());
  const [issueKey] = useState(() => requestKey());
  const [issueAction, setIssueAction] = useState<{
    type: "create" | "note" | "followUp" | "resolve" | "reopen";
    issueId?: string;
  } | null>(null);
  const [returnReason, setReturnReason] = useState("SIZE_ISSUE");
  const [scheduleReason, setScheduleReason] = useState(SCHEDULING_REASONS[0]);
  function openAction(k: string) {
    setReturnReason("SIZE_ISSUE");
    setScheduleReason(SCHEDULING_REASONS[0]);
    setAction(k);
  }
  const result = useQuery({
    queryKey: ["order", id],
    queryFn: () =>
      api<{ order: Order; history: History[]; issues: OrderIssue[] }>(
        `/orders/${id}`,
      ),
  });
  if (result.isPending) return <Loading />;
  if (result.error) return <ErrorBox error={result.error} />;
  const { order, history, issues } = result.data.data,
    allowed = actionsFor(order, user!.role, user!._id);
  const unresolvedIssuesCount = issues.filter(
    (i) => i.status !== "resolved",
  ).length;
  async function refreshIssues() {
    await Promise.all([
      cache.invalidateQueries({ queryKey: ["order", id] }),
      cache.invalidateQueries({ queryKey: ["orders"] }),
      cache.invalidateQueries({ queryKey: ["issues"] }),
    ]);
  }
  const labels: Record<string, string> = {
    cancel: "إلغاء الطلب",
    prepare: "تجهيز الطلب",
    schedule: "جدولة الطلب",
    reschedule: "إعادة الجدولة",
    ship: "شحن الطلب",
    deliver: "تأكيد التسليم",
    returns: "إرجاع الطلب",
    revertToNew: "إعادة الطلب إلى جديد",
    revertToPrepared: "التراجع عن الشحن",
    revertToShipped: "التراجع عن التسليم",
  };
  // Every status transition the horizontal timeline can trigger - these
  // share one confirmation-dialog shape (section 3) distinct from the
  // other contextual actions (cancel/schedule/reschedule/returns) below.
  const STATUS_TRANSITION_ACTIONS = new Set([
    "prepare",
    "ship",
    "deliver",
    "revertToNew",
    "revertToPrepared",
    "revertToShipped",
  ]);
  const TIMELINE_TARGET: Partial<Record<string, Status>> = {
    prepare: "Prepared",
    ship: "Out For Delivery",
    deliver: "Delivered",
    revertToNew: "New",
    revertToPrepared: "Prepared",
    revertToShipped: "Out For Delivery",
  };
  const TIMELINE_BACKWARD = new Set([
    "revertToNew",
    "revertToPrepared",
    "revertToShipped",
  ]);
  const TIMELINE_IMPLICATION: Partial<Record<string, string>> = {
    prepare: "لن يتأثر المخزون المحجوز بهذا الإجراء.",
    ship: "سيتم خصم الكمية من المخزون المتاح فعليًا.",
    deliver: "سيتم تأكيد تسليم كل الكميات المشحونة المتبقية ماليًا.",
    revertToNew: "لن يتأثر المخزون المحجوز بهذا الإجراء.",
    revertToPrepared:
      "ستُعاد الكمية المشحونة إلى المخزون المتاح والمحجوز، دون اعتبارها إرجاعًا فعليًا.",
    revertToShipped:
      "سيُعاد ضبط القيمة المالية المُسلَّمة فقط، دون التأثير على المخزون الفعلي.",
  };
  const returnEvents = history.filter(
    (h) =>
      !!h.toStatus && ["Returned", "Partially Returned"].includes(h.toStatus),
  );
  return (
    <>
      <Link
        className={
          "back-link inline-flex items-center gap-[8px] text-[#78928f] text-[11px] mb-[22px]"
        }
        to="/orders"
      >
        <ArrowRight size={15} />
        العودة إلى الطلبات
      </Link>
      <PageTitle
        eyebrow="تفاصيل الطلب"
        title={order.orderNumber}
        description={`أُنشئ في ${date(order.createdAt)}`}
        action={
          <div className={"flex items-center gap-[8px]"}>
            <Badge>{order.status}</Badge>
            {unresolvedIssuesCount > 0 && (
              <span
                className={
                  "inline-flex items-center gap-[5px] rounded-[5px] [padding:5px_8px] text-[10px] font-semibold whitespace-nowrap text-[#af433a] bg-[#fff0ef]"
                }
              >
                <AlertTriangle size={12} /> {unresolvedIssuesCount} إشكال غير
                محلول
              </span>
            )}
            {isAwaitingStock(order) && (
              <span
                className={
                  "inline-flex items-center gap-[5px] rounded-[5px] [padding:5px_8px] text-[10px] font-semibold whitespace-nowrap text-[#af8131] bg-[#fff6e3]"
                }
              >
                <Truck size={12} /> بانتظار وصول البضاعة
              </span>
            )}
          </div>
        }
      />
      <div
        className={
          "flex items-center gap-[6px] text-[11px] text-[#78928f] mb-[18px]"
        }
      >
        <span>أُنشئ بواسطة</span>
        <CreatorBadge createdBy={order.createdBy} size={22} />
      </div>
      <section className={cn(PANEL_CLASS, "mb-[24px]")}>
        <StatusTimeline order={order} allowed={allowed} onSelect={openAction} />
      </section>
      <div
        className={
          "action-bar flex gap-[10px] flex-wrap mb-[24px] max-[768px]:gap-[8px] max-[768px]:[&>.btn]:flex-1 max-[768px]:[&>.btn]:min-h-[44px]"
        }
      >
        {allowed.edit && (
          <Button variant="secondary" asChild>
            <Link to={`/orders/${id}/edit`}>تعديل الطلب</Link>
          </Button>
        )}
        {["Out For Delivery", "Delivered"].includes(order.status) && (
          <Button
            variant="secondary"
            onClick={() => setIssueAction({ type: "create" })}
          >
            <AlertTriangle size={15} /> كتابة مشكلة
          </Button>
        )}
        {Object.entries(allowed)
          .filter(([k, v]) => k !== "edit" && !STATUS_TRANSITION_ACTIONS.has(k) && v)
          .map(([k]) => (
            <Button
              variant={
                k === "cancel"
                  ? "danger"
                  : ["returns", "schedule", "reschedule"].includes(k)
                    ? "secondary"
                    : "primary"
              }
              key={k}
              onClick={() => openAction(k)}
            >
              {labels[k]}
            </Button>
          ))}
      </div>
      <div
        className={
          "detail-grid grid [grid-template-columns:minmax(0,_1.8fr)_minmax(280px,_1fr)] gap-[24px] items-start [&>div]:min-w-0 [&>aside]:min-w-0 min-[768px]:max-[1200px]:grid-cols-[1fr] min-[768px]:max-[1200px]:[&>aside]:grid min-[768px]:max-[1200px]:[&>aside]:[grid-template-columns:1fr_1fr] min-[768px]:max-[1200px]:[&>aside]:gap-[20px] min-[768px]:max-[1200px]:[&>aside>.sticky-summary:only-child]:col-span-2 max-[768px]:grid-cols-[1fr] max-[768px]:gap-[0] max-[768px]:[&>aside]:min-w-0"
        }
      >
        <div>
          {isAwaitingStock(order) && (
            <div
              className={
                "awaiting-stock-banner flex items-start gap-[12px] [border:1px_solid_#f3dfca] bg-[#fff8ef] rounded-[11px] [padding:18px_20px] mb-[22px]"
              }
            >
              <Truck size={20} className={"text-[#af8131] shrink-0 mt-[2px]"} />
              <div className={"flex-1 min-w-0"}>
                <strong className={"text-[#af8131] text-[12px]"}>
                  {order.fulfillmentStatus!.label}
                </strong>
                {order.fulfillmentStatus!.nearestEstimatedArrivalDate && (
                  <p className={"text-[11px] text-[#8a6a45] mt-[5px]"}>
                    أقرب موعد وصول متوقع:{" "}
                    {date(order.fulfillmentStatus!.nearestEstimatedArrivalDate)}
                  </p>
                )}
                <p className={"text-[10.5px] text-[#9a7f55] mt-[6px]"}>
                  لا يمكن تجهيز الطلب أو شحنه أو تسجيله لدى شركة الوسيط حتى يصل كل
                  العناصر التالية فعليًا ويتم حجزها.
                </p>
                <div
                  className={
                    "flex flex-col gap-[6px] mt-[10px] [&>div]:bg-white [&>div]:[border:1px_solid_#f0e3cd] [&>div]:rounded-[7px] [&>div]:[padding:8px_10px] [&>div]:text-[10.5px] [&>div]:text-[#6b5a3f]"
                  }
                >
                  {order.fulfillmentStatus!.items.map((i) => {
                    const snapshot = order.items.find(
                      (oi) => oi._id === i.orderItem,
                    )?.productSnapshot;
                    return (
                      <div key={i.orderItem}>
                        <strong dir="auto">
                          {snapshot?.name || "عنصر"} {snapshot ? `· ${snapshot.color} · EU ${snapshot.size}` : ""}
                        </strong>
                        <div className={"flex flex-wrap gap-x-[10px] mt-[3px]"}>
                          <span>محجوز فعليًا: {i.physicalReservedQuantity}</span>
                          <span>بانتظار الوصول: {i.awaitingQuantity}</span>
                          {i.estimatedArrivalDate && (
                            <span>تاريخ الوصول المتوقع: {date(i.estimatedArrivalDate)}</span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
          {order.status === "Scheduled" && (
            <div
              className={
                "scheduling-banner flex items-start gap-[12px] [border:1px_solid_#e4d6f5] bg-[#faf6fe] rounded-[11px] [padding:18px_20px] mb-[22px]"
              }
            >
              <CalendarClock
                size={20}
                className={"text-[#8a5fc4] shrink-0 mt-[2px]"}
              />
              <div>
                <strong className={"text-[#6b4fa0] text-[12px]"} dir="auto">
                  مجدول: {order.schedulingReason}
                </strong>
                {order.scheduledFor && (
                  <p className={"text-[11px] text-[#6a5a85] mt-[5px]"}>
                    موعد الجدولة: {dateTime(order.scheduledFor)}
                  </p>
                )}
                {order.schedulingNote && (
                  <p
                    className={"text-[11px] text-[#6a5a85] mt-[4px]"}
                    dir="auto"
                  >
                    {order.schedulingNote}
                  </p>
                )}
                <p className={"text-[10px] text-[#9a8ab5] mt-[6px]"}>
                  بواسطة{" "}
                  {typeof order.scheduledBy === "object"
                    ? order.scheduledBy?.fullName
                    : "عضو الفريق"}
                </p>
              </div>
            </div>
          )}
          {["Returned", "Partially Returned"].includes(order.status) &&
            returnEvents.length > 0 && (
              <div
                className={
                  "return-banner [border:1px_solid_#f3dfca] bg-[#fff8ef] rounded-[11px] [padding:18px_20px] mb-[22px]"
                }
              >
                <strong
                  className={
                    "text-[#b7713c] text-[12px] flex items-center gap-[8px]"
                  }
                >
                  <Undo2 size={18} /> معلومات الإرجاع
                </strong>
                <div className={"mt-[10px] flex flex-col gap-[10px]"}>
                  {returnEvents.map((h) => (
                    <div key={h._id} className={"text-[11px] text-[#8a6a45]"}>
                      <strong dir="auto">
                        {h.reason
                          ? (RETURN_REASON_LABELS[h.reason] ?? h.reason)
                          : "—"}
                      </strong>
                      {h.note && <span dir="auto"> — {h.note}</span>}
                      <div className={"text-[10px] text-[#a98f6d] mt-[2px]"}>
                        {h.changedBy?.fullName || "عضو الفريق"} ·{" "}
                        {date(h.createdAt)}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          {issues.length > 0 && (
            <section className={PANEL_PADDED_CLASS}>
              <h2>
                <AlertTriangle size={19} /> إشكالات الطلب
                {unresolvedIssuesCount > 0 && (
                  <span
                    className={
                      "inline-flex items-center rounded-[5px] [padding:3px_7px] text-[10px] font-semibold text-[#af433a] bg-[#fff0ef]"
                    }
                  >
                    {unresolvedIssuesCount} غير محلولة
                  </span>
                )}
              </h2>
              <div
                className={
                  "flex flex-col gap-[14px] mt-[10px] [&>div]:[border:1px_solid_var(--border)] [&>div]:rounded-[10px] [&>div]:[padding:16px]"
                }
              >
                {issues.map((issue) => {
                  const isAutomatic = issue.source === "alwaseet";
                  // Every event but the first (the creation/detection one,
                  // already shown as `description` above) - section 5's
                  // "follow-up notes," covering both the manual
                  // note_added/reopened actions and every automatic
                  // follow-up (a driver notes update or a later status
                  // change) on an imported issue.
                  const unresolvedNotes = issue.events.filter(
                    (e, i) => i > 0 && e.action !== "started_follow_up" && e.action !== "resolved",
                  );
                  return (
                    <div key={issue._id}>
                      <div
                        className={
                          "flex items-center justify-between gap-[10px] flex-wrap"
                        }
                      >
                        <strong className={"text-[12px]"}>
                          {issue.issueNumber} ·{" "}
                          {ISSUE_TYPE_LABELS[issue.type] ?? issue.type}
                        </strong>
                        <div className={"flex gap-[6px]"}>
                          <SourceBadge value={issue.source} />
                          <IssueBadge kind="priority" value={issue.priority} />
                          <IssueBadge kind="status" value={issue.status} />
                        </div>
                      </div>
                      <p
                        dir="auto"
                        className={"text-[11px] text-[#5a7c78] mt-[8px]"}
                      >
                        {issue.description}
                      </p>
                      {isAutomatic && issue.externalStatus && (
                        <p
                          dir="auto"
                          className={"text-[10.5px] text-[#51706e] mt-[4px]"}
                        >
                          حالة الشحنة لدى شركة الوسيط: {issue.externalStatus}
                          {issue.syncedAt && (
                            <> · آخر مزامنة: {dateTime(issue.syncedAt)}</>
                          )}
                        </p>
                      )}
                      <small
                        className={
                          "block text-[10px] text-muted-foreground mt-[6px]"
                        }
                      >
                        بواسطة {attributedTo(issue.createdBy, isAutomatic)} ·{" "}
                        {dateTime(issue.createdAt)}
                      </small>
                      {issue.attachments.length > 0 && (
                        <div
                          className={
                            "flex gap-[8px] flex-wrap mt-[8px] [&_a]:inline-flex [&_a]:items-center [&_a]:gap-[4px] [&_a]:text-[10px] [&_a]:text-primary [&_a]:underline"
                          }
                        >
                          {issue.attachments.map((a, i) =>
                            // Defense in depth - the Backend already rejects
                            // any non-http(s) scheme at creation time
                            // (normalizeAttachmentUrl), but never render an
                            // unvalidated value as a clickable href.
                            /^https?:\/\//i.test(a.url) ? (
                              <a
                                key={i}
                                href={a.url}
                                target="_blank"
                                rel="noreferrer"
                              >
                                <Paperclip size={11} />{" "}
                                {a.name || `مرفق ${i + 1}`}
                              </a>
                            ) : (
                              <span
                                key={i}
                                className={
                                  "inline-flex items-center gap-[4px] text-[10px] text-muted-foreground"
                                }
                              >
                                <Paperclip size={11} />{" "}
                                {a.name || `مرفق ${i + 1}`}
                              </span>
                            ),
                          )}
                        </div>
                      )}
                      {unresolvedNotes.length > 0 && (
                        <div
                          className={
                            "flex flex-col gap-[6px] mt-[10px] [&>div]:bg-[#f3f8f7] [&>div]:rounded-[7px] [&>div]:[padding:8px_10px]"
                          }
                        >
                          {unresolvedNotes.map((e) => {
                            const isProviderEvent = e.action.startsWith("alwaseet_");
                            return (
                              <div key={e._id} className={"text-[10px]"}>
                                <span dir="auto">
                                  {e.note ||
                                    (isProviderEvent
                                      ? ISSUE_EVENT_LABELS[e.action]
                                      : undefined)}
                                </span>
                                <div
                                  className={
                                    "text-[9px] text-muted-foreground mt-[3px]"
                                  }
                                >
                                  {attributedTo(e.performedBy, isProviderEvent)} ·{" "}
                                  {dateTime(e.createdAt)}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                      {issue.status === "resolved" && (
                        <div
                          className={
                            "mt-[10px] bg-[#eaf6f0] rounded-[7px] [padding:8px_10px] text-[10px] text-[#288475]"
                          }
                        >
                          <strong>الحل:</strong>{" "}
                          <span dir="auto">{issue.resolution}</span>
                          <div
                            className={
                              "text-[9px] text-[#4f9686] mt-[3px]"
                            }
                          >
                            بواسطة{" "}
                            {typeof issue.resolvedBy === "object"
                              ? issue.resolvedBy?.fullName
                              : "عضو الفريق"}{" "}
                            ·{" "}
                            {issue.resolvedAt && dateTime(issue.resolvedAt)}
                          </div>
                        </div>
                      )}
                      <div
                        className={"flex gap-[8px] flex-wrap mt-[12px]"}
                      >
                        {issue.status === "open" && (
                          <Button
                            variant="secondary"
                            onClick={() =>
                              setIssueAction({
                                type: "followUp",
                                issueId: issue._id,
                              })
                            }
                          >
                            بدء المتابعة
                          </Button>
                        )}
                        {issue.status !== "resolved" && (
                          <Button
                            variant="secondary"
                            onClick={() =>
                              setIssueAction({
                                type: "note",
                                issueId: issue._id,
                              })
                            }
                          >
                            إضافة ملاحظة
                          </Button>
                        )}
                        {issue.status !== "resolved" && (
                          <Button
                            onClick={() =>
                              setIssueAction({
                                type: "resolve",
                                issueId: issue._id,
                              })
                            }
                          >
                            حل المشكلة
                          </Button>
                        )}
                        {issue.status === "resolved" && admin(user?.role) && (
                          <Button
                            variant="secondary"
                            onClick={() =>
                              setIssueAction({
                                type: "reopen",
                                issueId: issue._id,
                              })
                            }
                          >
                            إعادة فتح المشكلة
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}
          <section className={PANEL_PADDED_CLASS}>
            <h2>عناصر الطلب</h2>
            <div className={"item-list mt-[10px]"}>
              {order.items.map((i) => {
                const img = variantImage({
                  imageId:
                    typeof i.variant === "string" ? null : i.variant.imageId,
                  product: i.product,
                });
                return (
                  <div
                    key={i._id}
                    className={
                      "order-item flex items-center gap-[12px] [padding:20px_0] [border-bottom:1px_solid_var(--border)] [&>div]:flex-1 [&>div]:min-w-0 [&_strong]:text-[12px] [&_small]:block [&_small]:text-[10px] [&_small]:mt-[5px] [&_small]:text-muted-foreground max-[768px]:flex-wrap max-[768px]:gap-[11px] max-[768px]:[&>strong]:ms-auto max-[768px]:[&_small]:leading-[1.8]"
                    }
                  >
                    {img ? (
                      <img
                        className={
                          "w-[39px] h-[39px] shrink-0 rounded-[8px] object-cover [border:1px_solid_#e4ece7]"
                        }
                        src={img.url}
                        alt=""
                      />
                    ) : (
                      <span
                        className={
                          "product-monogram flex items-center justify-center w-[39px] h-[39px] shrink-0 [border:1px_solid_#e4ece7] rounded-[8px] bg-[#f1f5ef] text-[#9aaa98] [font-family:Georgia,_serif] text-[24px] italic"
                        }
                      >
                        {i.productSnapshot.name[0]}
                      </span>
                    )}
                    <div>
                      <div className={"flex items-center gap-[7px] flex-wrap"}>
                        <strong>{i.productSnapshot.name}</strong>
                        {i.reservationSource === "incoming" && (
                          <span
                            className={cn(
                              "inline-flex items-center gap-[4px] text-[9px] font-semibold [padding:3px_7px] rounded-[5px] whitespace-nowrap",
                              (i.physicalReservedQuantity ?? i.quantity) < i.quantity
                                ? "text-[#af8131] bg-[#fff6e3]"
                                : "text-[#2f6fb0] bg-[#eaf2fb]",
                            )}
                          >
                            <Truck size={9} />
                            {(i.physicalReservedQuantity ?? i.quantity) < i.quantity
                              ? "بانتظار الوصول"
                              : "تحوّل من قيد الوصول"}
                          </span>
                        )}
                      </div>
                      <small>
                        {i.productSnapshot.color} · EU {i.productSnapshot.size}{" "}
                        · {i.productSnapshot.modelCode}
                      </small>
                      <small>
                        الكمية المطلوبة {i.quantity} · المشحونة{" "}
                        {i.dispatchedQuantity} · المُسلَّمة{" "}
                        {i.deliveredQuantity} · المرتجعة {i.returnedQuantity}
                      </small>
                    </div>
                    <strong>{money(i.totalPrice)}</strong>
                  </div>
                );
              })}
            </div>
            <div
              className={
                "totals mt-[20px] [&_p]:flex [&_p]:items-center [&_p]:justify-between [&_p]:gap-[15px] [&_p]:text-[12px] [&_p]:text-[#6f8586] [&_.total-line]:pt-[17px] [&_.total-line]:mt-[18px] [&_.total-line]:[border-top:1px_solid_var(--border)] [&_.total-line]:text-[15px] [&_.total-line]:text-[#234d4d]"
              }
            >
              <p>
                <span>المجموع الفرعي للعناصر</span>
                <strong>
                  {money(order.items.reduce((s, i) => s + i.totalPrice, 0))}
                </strong>
              </p>
              <p>
                <span>رسوم التوصيل</span>
                <span>{money(order.deliveryFee)}</span>
              </p>
              <p>
                <span>الخصم</span>
                <span>−{money(order.discount)}</span>
              </p>
              <p
                className={
                  "total-line [&_strong]:text-[21px] [&_strong]:tracking-[-.7px]"
                }
              >
                <span>إجمالي الطلب</span>
                <strong>{money(order.totalAmount)}</strong>
              </p>
            </div>
            {order.notes && (
              <div
                className={
                  "note [padding:14px] bg-[#f3f8f7] rounded-[7px] text-[#5a7c78] text-[11px] leading-[1.7] [&_p]:[margin:4px_0]"
                }
              >
                <strong>ملاحظات الطلب</strong>
                <p dir="auto">{order.notes}</p>
              </div>
            )}
          </section>
          <section className={PANEL_PADDED_CLASS}>
            <h2>
              <Clock size={19} /> المسار الزمني للطلب
            </h2>
            <div
              className={
                "timeline ps-[12px] [&>div]:relative [&>div]:pb-[25px] [&>div]:ps-[25px] [&>div]:[border-inline-start:1px_solid_#dfeae6] [&>div:last-child]:border-0 [&>div:last-child]:pb-[0] [&_i]:absolute [&_i]:start-[-5px] [&_i]:top-[5px] [&_i]:w-[9px] [&_i]:h-[9px] [&_i]:rounded-full [&_i]:bg-[#88b5a8] [&_i]:[box-shadow:0_0_0_4px_white] [&_strong]:text-[12px] [&_p]:text-[10px] [&_p]:text-muted-foreground [&_p]:[margin:5px_0]"
              }
            >
              {history.map((h) =>
                h.kind === "issue" ? (
                  <div key={h._id}>
                    <i />
                    <strong className={"inline-flex items-center gap-[5px]"}>
                      <AlertTriangle size={12} className={"text-[#af8131]"} />
                      {h.label} ({h.issueNumber})
                    </strong>
                    <p>
                      {attributedTo(h.changedBy, h.source === "alwaseet")} ·{" "}
                      {date(h.createdAt)}
                    </p>
                    {(h.note || h.resolution) && (
                      <p dir="auto">{h.resolution || h.note}</p>
                    )}
                  </div>
                ) : (
                  <div key={h._id}>
                    <i />
                    <strong
                      className={cn(
                        h.direction === "backward" &&
                          "inline-flex items-center gap-[5px]",
                      )}
                    >
                      {h.direction === "backward" && <Undo2 size={12} />}
                      {h.fromStatus === h.toStatus
                        ? "تحديث الطلب"
                        : h.direction === "backward"
                          ? `تراجع: ${enumLabel(h.fromStatus!)} ← ${enumLabel(h.toStatus!)}`
                          : enumLabel(h.toStatus!)}
                    </strong>
                    <p>
                      {h.changedBy?.fullName || "عضو الفريق"} ·{" "}
                      {date(h.createdAt)}
                    </p>
                    {(h.reason || h.note) && (
                      <p dir="auto">
                        {h.reason
                          ? (RETURN_REASON_LABELS[h.reason] ?? h.reason)
                          : ""}{" "}
                        {h.note}
                      </p>
                    )}
                  </div>
                ),
              )}
            </div>
          </section>
        </div>
        <aside>
          <section className={PANEL_PADDED_CLASS}>
            <p
              className={
                "eyebrow text-[10px] tracking-[1.8px] font-bold text-primary mb-[12px] max-[768px]:text-[9px]"
              }
            >
              العميل
            </p>
            <h2 dir="auto">{order.customer.name}</h2>
            {order.customer.phone && (
              <p>
                <Phone size={15} />{" "}
                <a href={`tel:${order.customer.phone}`} dir="ltr">
                  {order.customer.phone}
                </a>
              </p>
            )}
            {order.customer.secondaryPhone && (
              <p>
                <Phone size={15} />{" "}
                <a href={`tel:${order.customer.secondaryPhone}`} dir="ltr">
                  {order.customer.secondaryPhone}
                </a>
              </p>
            )}
            {order.customer.instagramUsername && (
              <p>
                Instagram:{" "}
                <span dir="ltr">{order.customer.instagramUsername}</span>
              </p>
            )}
            <hr />
            <p>
              <MapPin size={16} /> معلومات التوصيل
            </p>
            <p dir="auto">
              {order.customer.governorate}
              {order.customer.city ? ` · ${order.customer.city}` : ""}
            </p>
            <p>
              <Clock size={15} /> وقت التوصيل المفضل:{" "}
              {deliveryTimeLabel(order.preferredDeliveryTime)}
            </p>
            {order.customer.nearestLandmark && (
              <p
                className={"muted text-muted-foreground font-normal"}
                dir="auto"
              >
                أقرب نقطة دالة: {order.customer.nearestLandmark}
              </p>
            )}
            {order.customer.address && (
              <p
                className={"muted text-muted-foreground font-normal"}
                dir="auto"
              >
                {order.customer.address}
              </p>
            )}
          </section>
          <section className={PANEL_PADDED_CLASS}>
            <h3>التسليم والمرتجعات</h3>
            <p>
              قيمة العناصر المُسلَّمة{" "}
              <strong>{money(order.deliveredAmount)}</strong>
            </p>
            <p>
              قيمة العناصر المرتجعة{" "}
              <strong>{money(order.returnedAmount)}</strong>
            </p>
            <small className={"muted text-muted-foreground font-normal"}>
              قيم العناصر فقط. لا تمثل هذه المبالغ تحصيل النقد أو المبالغ
              المستردة.
            </small>
          </section>
          <ShippingPanel order={order} />
        </aside>
      </div>
      <Modal
        title={labels[action] || "إجراء على الطلب"}
        open={!!action}
        onOpenChange={(v) => !v && setAction("")}
        description={
          TIMELINE_TARGET[action]
            ? `${
                TIMELINE_BACKWARD.has(action)
                  ? `هل أنت متأكد من إعادة الطلب من ${enumLabel(order.status)} إلى ${enumLabel(TIMELINE_TARGET[action]!)}؟`
                  : `هل أنت متأكد من تغيير حالة الطلب من ${enumLabel(order.status)} إلى ${enumLabel(TIMELINE_TARGET[action]!)}؟`
              } ${TIMELINE_IMPLICATION[action] ?? ""}`
            : action === "schedule" || action === "reschedule"
              ? "حدّد سبب الجدولة والتاريخ المناسب لمتابعة هذا الطلب لاحقًا."
              : "يتحقق الخادم من آخر حالة للطلب قبل الحفظ."
        }
      >
        <FieldsForm
          key={action}
          submit={
            STATUS_TRANSITION_ACTIONS.has(action)
              ? "تأكيد تغيير الحالة"
              : labels[action]
          }
          onCancel={
            STATUS_TRANSITION_ACTIONS.has(action)
              ? () => setAction("")
              : undefined
          }
          fields={
            action === "returns"
              ? [
                  {
                    name: "reason",
                    label: "سبب الإرجاع",
                    required: true,
                    value: returnReason,
                    onChange: setReturnReason,
                    options: Object.entries(RETURN_REASON_LABELS)
                      .filter(
                        ([code]) =>
                          !["NO_ANSWER", "WRONG_ADDRESS"].includes(code),
                      )
                      .map(([value, label]) => ({ value, label })),
                  },
                  returnReason === "OTHER"
                    ? {
                        name: "note",
                        label: "السبب المخصص",
                        type: "textarea",
                        required: true,
                      }
                    : { name: "note", label: "ملاحظة", type: "textarea" },
                ]
              : action === "schedule" || action === "reschedule"
                ? [
                    {
                      name: "reasonChoice",
                      label: "سبب الجدولة",
                      required: true,
                      value: scheduleReason,
                      onChange: setScheduleReason,
                      options: SCHEDULING_REASONS.map((r) => ({
                        value: r,
                        label: r,
                      })),
                    },
                    ...(scheduleReason === OTHER_REASON
                      ? [
                          {
                            name: "reasonCustom",
                            label: "السبب المخصص",
                            required: true,
                          },
                        ]
                      : []),
                    {
                      name: "scheduledDate",
                      label: "تاريخ الجدولة",
                      type: "date",
                      required: true,
                      value:
                        action === "reschedule" && order.scheduledFor
                          ? baghdadDateTimeParts(order.scheduledFor).date
                          : undefined,
                    },
                    {
                      name: "scheduledTime",
                      label: "وقت الجدولة (اختياري)",
                      type: "time",
                      value:
                        action === "reschedule" && order.scheduledFor
                          ? baghdadDateTimeParts(order.scheduledFor).time
                          : undefined,
                    },
                    {
                      name: "note",
                      label: "ملاحظات إضافية",
                      type: "textarea",
                      value:
                        action === "reschedule"
                          ? (order.schedulingNote ?? undefined)
                          : undefined,
                    },
                  ]
                : ["prepare", "revertToNew", "revertToPrepared", "revertToShipped"].includes(action)
                  ? []
                  : [
                      {
                        name: "reason",
                        label: "السبب",
                        required: action === "cancel",
                      },
                      { name: "note", label: "ملاحظة", type: "textarea" },
                    ]
          }
          onSubmit={async (data) => {
            let body: Record<string, unknown>;
            const pathSegment =
              action === "prepare"
                ? "prepared"
                : action === "ship"
                  ? "dispatch"
                  : action === "reschedule"
                    ? "schedule"
                    : action === "revertToNew"
                      ? "revert-to-new"
                      : action === "revertToPrepared"
                        ? "revert-to-prepared"
                        : action === "revertToShipped"
                          ? "revert-to-shipped"
                          : action;

            if (action === "schedule" || action === "reschedule") {
              const reasonChoice = String(data.get("reasonChoice") || "");
              const reason =
                reasonChoice === OTHER_REASON
                  ? String(data.get("reasonCustom") || "").trim()
                  : reasonChoice;
              if (!reason) throw new Error("سبب الجدولة مطلوب.");
              body = {
                reason,
                scheduledDate: String(data.get("scheduledDate") || ""),
                scheduledTime: String(data.get("scheduledTime") || ""),
                note: String(data.get("note") || ""),
              };
            } else if (
              ["prepare", "revertToNew", "revertToPrepared", "revertToShipped"].includes(action)
            ) {
              body = {};
            } else {
              body = {
                reason: String(data.get("reason") || ""),
                note: String(data.get("note") || ""),
              };
            }

            if (action === "returns") {
              body.items = order.items
                .map((i) => ({
                  orderItem: i._id,
                  quantity: Number(data.get(i._id) || 0),
                }))
                .filter((i) => i.quantity > 0);
              if (!(body.items as unknown[]).length)
                throw new Error("اختر عنصرًا واحدًا على الأقل للإرجاع.");
            }
            await api(`/orders/${id}/${pathSegment}`, {
              method: action === "returns" ? "POST" : "PATCH",
              body,
              key: action === "returns" ? key(body) : undefined,
            });
            await Promise.all([
              cache.invalidateQueries({ queryKey: ["orders"] }),
              cache.invalidateQueries({ queryKey: ["order", id] }),
              cache.invalidateQueries({ queryKey: ["inventory"] }),
              cache.invalidateQueries({ queryKey: ["overview"] }),
              cache.invalidateQueries({ queryKey: ["products"] }),
            ]);
            setAction("");
          }}
        >
          {action === "returns" && (
            <>
              <p
                className={
                  "note [padding:14px] bg-[#f3f8f7] rounded-[7px] text-[#5a7c78] text-[11px] leading-[1.7] [&_p]:[margin:4px_0]"
                }
              >
                تُحجر العناصر التالفة ولا يمكن بيعها.
              </p>
              {order.items
                .filter((i) => i.dispatchedQuantity > i.returnedQuantity)
                .map((i) => (
                  <label
                    className={
                      "field flex flex-col gap-[7px] min-w-0 [&>span]:text-[11px] [&>span]:font-[550] [&>span]:text-[#607c7e] [&_select]:w-full [&_small]:text-[10px]"
                    }
                    key={i._id}
                  >
                    <span>
                      {i.productSnapshot.name} · {i.productSnapshot.color} · EU{" "}
                      {i.productSnapshot.size}
                    </span>
                    <input
                      aria-label={`كمية الإرجاع لـ ${i.productSnapshot.name}`}
                      type="number"
                      name={i._id}
                      min={0}
                      max={i.dispatchedQuantity - i.returnedQuantity}
                      step={1}
                      defaultValue={0}
                    />
                    <small>
                      الحد الأقصى المتاح للإرجاع:{" "}
                      {i.dispatchedQuantity - i.returnedQuantity}
                    </small>
                  </label>
                ))}
            </>
          )}
        </FieldsForm>
      </Modal>
      <Modal
        title={
          {
            create: "كتابة مشكلة",
            note: "إضافة ملاحظة",
            followUp: "بدء متابعة المشكلة",
            resolve: "حل المشكلة",
            reopen: "إعادة فتح المشكلة",
          }[issueAction?.type ?? "create"]
        }
        open={!!issueAction}
        onOpenChange={(v) => !v && setIssueAction(null)}
        description={
          {
            create:
              "سجّل تفاصيل المشكلة المتعلقة بهذا الطلب. لن يتغيّر وضع الطلب أو المخزون أو الحسابات المالية نتيجة هذا الإجراء.",
            note: "ستُضاف هذه الملاحظة إلى المسار الزمني للمشكلة بشكل دائم.",
            followUp: "هل أنت متأكد من بدء متابعة هذه المشكلة؟",
            resolve:
              "هل أنت متأكد من حل هذه المشكلة؟ أدخل تفاصيل الحل أدناه.",
            reopen: "هل أنت متأكد من إعادة فتح هذه المشكلة؟",
          }[issueAction?.type ?? "create"]
        }
      >
        {issueAction && (
          <FieldsForm
            key={`${issueAction.type}-${issueAction.issueId ?? "new"}`}
            submit={
              {
                create: "تسجيل المشكلة",
                note: "إضافة الملاحظة",
                followUp: "تأكيد بدء المتابعة",
                resolve: "تأكيد الحل",
                reopen: "تأكيد إعادة الفتح",
              }[issueAction.type]
            }
            onCancel={() => setIssueAction(null)}
            fields={
              issueAction.type === "create"
                ? [
                    {
                      name: "type",
                      label: "نوع المشكلة",
                      required: true,
                      options: issueTypes.map((t) => ({
                        value: t,
                        label: ISSUE_TYPE_LABELS[t],
                      })),
                    },
                    {
                      name: "description",
                      label: "تفاصيل المشكلة",
                      type: "textarea",
                      required: true,
                    },
                    {
                      name: "priority",
                      label: "الأولوية",
                      value: "normal",
                      options: issuePriorities.map((p) => ({
                        value: p,
                        label: ISSUE_PRIORITY_LABELS[p],
                      })),
                    },
                  ]
                : issueAction.type === "note"
                  ? [
                      {
                        name: "note",
                        label: "الملاحظة",
                        type: "textarea",
                        required: true,
                      },
                    ]
                  : issueAction.type === "resolve"
                    ? [
                        {
                          name: "resolution",
                          label: "تفاصيل الحل",
                          type: "textarea",
                          required: true,
                        },
                      ]
                    : issueAction.type === "reopen"
                      ? [
                          {
                            name: "note",
                            label: "سبب إعادة الفتح (اختياري)",
                            type: "textarea",
                          },
                        ]
                      : []
            }
            onSubmit={async (data) => {
              if (issueAction.type === "create") {
                const body = {
                  type: String(data.get("type") || ""),
                  description: String(data.get("description") || ""),
                  priority: String(data.get("priority") || "normal"),
                };
                await api(`/orders/${id}/issues`, {
                  method: "POST",
                  body,
                  key: issueKey(body),
                });
              } else if (issueAction.type === "note") {
                await api(`/orders/${id}/issues/${issueAction.issueId}/note`, {
                  method: "PATCH",
                  body: { note: String(data.get("note") || "") },
                });
              } else if (issueAction.type === "followUp") {
                await api(
                  `/orders/${id}/issues/${issueAction.issueId}/follow-up`,
                  { method: "PATCH", body: {} },
                );
              } else if (issueAction.type === "resolve") {
                await api(
                  `/orders/${id}/issues/${issueAction.issueId}/resolve`,
                  {
                    method: "PATCH",
                    body: { resolution: String(data.get("resolution") || "") },
                  },
                );
              } else if (issueAction.type === "reopen") {
                await api(
                  `/orders/${id}/issues/${issueAction.issueId}/reopen`,
                  { method: "PATCH", body: { note: String(data.get("note") || "") } },
                );
              }
              await refreshIssues();
              setIssueAction(null);
            }}
          />
        )}
      </Modal>
    </>
  );
}
