import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import {
  ArrowRight,
  ArrowUpRight,
  Clock,
  MapPin,
  Phone,
  Truck,
  Check,
  Copy,
  Inbox,
  PackageCheck,
  CheckCircle2,
  XCircle,
  Undo2,
  Printer,
  Receipt,
  Download,
  RotateCcw,
  RefreshCw,
  CalendarClock,
  AlertTriangle,
  Paperclip,
  Landmark,
  Smartphone,
  CalendarCheck,
  User as UserIcon,
  Instagram,
  Package,
  Wallet,
} from "lucide-react";
import { api, apiBase, query, requestKey } from "../lib/api";
import { useAuth } from "../lib/auth";
import { actionsFor, cn, date, dateTime, money, admin, isAwaitingStock, variantImage } from "../lib/utils";
import { canPrintSinuoraReceipt, printSinuoraReceipt } from "../lib/sinuoraReceipt";
import { deliveryTimeLabel } from "../lib/deliveryTimes";
import type {
  Order,
  History,
  User,
  Status,
  OrderIssue,
  IssuePriority,
  IssueStatus,
  IssueSource,
  AlwaseetRegion,
  AlwaseetSyncStatus,
  IntegrationStatus,
} from "../lib/types";
import { issueTypes, issuePriorities } from "../lib/types";
import {
  Button,
  Badge,
  Loading,
  ErrorBox,
  Modal,
  FieldsForm,
  PANEL_CLASS,
  PANEL_PADDED_CLASS,
  enumLabel,
} from "../components/ui";
import { OrderContactActions } from "../components/OrderContactActions";
import {
  CreatorBadge,
  SourceBadge,
  ISSUE_TYPE_LABELS,
  ISSUE_PRIORITY_LABELS,
  ISSUE_PRIORITY_CLASS,
} from "./Orders";

// ==================== Order Detail - Premium Redesign ====================
// A ground-up visual redesign of the order detail page (compact header,
// icon-led status timeline with a prominent primary CTA, larger item
// thumbnails, a standalone financial summary, dedicated customer/delivery
// cards, and a richer activity timeline) - every piece of business logic
// (status-transition rules, permissions, inventory/financial calculations,
// CRM linkage, Al-Waseet shipping, issues/returns) is reused unchanged
// from the previous implementation, only the markup/styling changed.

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

// Mirrors the Backend's own orderIssue.helper.js ISSUE_EVENT_LABELS - used
// as a fallback line when an automatic follow-up event has no driver note
// text of its own.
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

// ==================== Issue Status Badge ====================

const ISSUE_STATUS_LABELS: Record<IssueStatus, string> = {
  open: "مفتوح",
  in_progress: "قيد المتابعة",
  resolved: "تم الحل",
};
const ISSUE_STATUS_CLASS: Record<IssueStatus, string> = {
  open: "text-[#af433a] bg-[#fff0ef]",
  in_progress: "text-[#af8131] bg-[#fff6e3]",
  resolved: "text-[#288475] bg-[#eaf6f0]",
};
function IssueBadge({ kind, value }: { kind: "priority" | "status"; value: string }) {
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

// Order.createdBy/changedBy/performedBy - a provider-driven event/issue is
// never attributed to a fictional employee, every attribution render site
// must check this instead of falling back to a generic "team member" label.
function attributedTo(
  entity: { fullName: string } | string | null | undefined,
  isAutomatic: boolean,
) {
  if (isAutomatic) return "شركة الوسيط";
  if (entity && typeof entity === "object") return entity.fullName;
  return "عضو الفريق";
}

// Small person/automation avatar for the Activity Timeline (section 8) -
// falls back to initials for a human with no photo, and to a distinct
// Al-Waseet icon badge for a provider-driven event (never a fictional
// employee avatar).
function ActivityAvatar({
  entity,
  automatic,
}: {
  entity?: Pick<User, "fullName" | "avatar"> | string | null;
  automatic: boolean;
}) {
  if (automatic) {
    return (
      <span
        className={
          "w-[26px] h-[26px] rounded-full shrink-0 flex items-center justify-center bg-[#eaf3f2] text-[#467b79] [border:1px_solid_white] [box-shadow:0_0_0_1px_#dfe7e5]"
        }
      >
        <Truck size={13} />
      </span>
    );
  }
  const person = entity && typeof entity === "object" ? entity : null;
  if (person?.avatar?.url) {
    return (
      <img
        src={person.avatar.url}
        alt=""
        className={
          "w-[26px] h-[26px] rounded-full object-cover shrink-0 [border:1px_solid_white] [box-shadow:0_0_0_1px_#dfe7e5]"
        }
      />
    );
  }
  return (
    <span
      className={
        "w-[26px] h-[26px] rounded-full shrink-0 flex items-center justify-center bg-[#e8f1ef] text-primary font-[650] text-[11px] [border:1px_solid_white] [box-shadow:0_0_0_1px_#dfe7e5]"
      }
    >
      {person?.fullName?.[0] ?? "؟"}
    </span>
  );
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

// ==================== Status Timeline (section 2) ====================

const PRIMARY_STAGES: { value: Status; label: string; icon: typeof Inbox }[] = [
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
    if (["New", "Scheduled", "Preparing"].includes(order.status) && allowed.prepare)
      return "prepare";
    return null;
  }
  if (stage === "New") return allowed.revertToNew ? "revertToNew" : null;
  if (stage === "Out For Delivery") {
    if (order.status === "Delivered" && allowed.revertToShipped) return "revertToShipped";
    if (order.status === "Prepared" && allowed.ship) return "ship";
    return null;
  }
  if (stage === "Delivered") return allowed.deliver ? "deliver" : null;
  return null;
}
// Single forward action the primary CTA button offers, if any - the one
// adjacent step along the primary timeline the current role is allowed to
// take right now. Backward reverts stay reachable only via a timeline-dot
// click (see `stageAction` above), never as the prominent CTA.
function primaryForwardAction(allowed: ReturnType<typeof actionsFor>): string | null {
  if (allowed.prepare) return "prepare";
  if (allowed.ship) return "ship";
  if (allowed.deliver) return "deliver";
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
      className={"status-timeline flex items-start [padding:20px_4px_6px] max-[768px]:gap-[2px]"}
    >
      {PRIMARY_STAGES.map((stage, i) => {
        const state = i <= completedThrough ? "completed" : i === current ? "current" : "upcoming";
        const action = stageAction(stage.value, order, allowed);
        const Icon = state === "completed" ? Check : stage.icon;
        return (
          <li key={stage.value} className={"flex-1 flex flex-col items-stretch min-w-0"}>
            <div className={"flex items-center"}>
              <span
                className={cn(
                  "connector h-[2px] flex-1 rounded-full",
                  i === 0 ? "opacity-0" : i <= completedThrough ? "bg-primary" : "bg-[#e3e9e8]",
                )}
              />
              <button
                type="button"
                disabled={!action}
                onClick={() => action && onSelect(action)}
                title={action ? `${stage.label} — انقر للتغيير إلى هذه المرحلة` : stage.label}
                aria-label={stage.label}
                aria-current={state === "current" ? "step" : undefined}
                className={cn(
                  "stage-dot shrink-0 flex items-center justify-center w-[40px] h-[40px] rounded-full [border-width:2px] [border-style:solid] [transition:background_.15s,border-color_.15s,box-shadow_.15s]",
                  state === "completed" && "bg-[#2f9e6e] border-[#2f9e6e] text-white",
                  state === "current" &&
                    "bg-white border-primary text-primary [box-shadow:0_0_0_4px_#e3f3f1]",
                  state === "upcoming" && "bg-[#f3f6f5] border-[#e3e9e8] text-[#9fb0ae]",
                  action && "cursor-pointer [&:hover]:[box-shadow:0_0_0_4px_#e3f3f1]",
                  !action && "cursor-default",
                )}
              >
                <Icon size={18} />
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
                state === "upcoming" ? "text-[#9fb0ae]" : "text-[#355052]",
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

// ==================== Al-Waseet Shipping Panel (section 7) ====================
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
      api<{ regions: AlwaseetRegion[] }>(`/alwaseet/regions${query({ cityId: mapping!.cityId! })}`),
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
      <h3 className={"flex items-center gap-[8px] mb-[16px]"}>
        <Truck size={17} /> شركة الوسيط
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
          التسجيل الفعلي للشحنات معطّل حاليًا من إعدادات الخادم (ALWASEET_ENABLED=false).
        </p>
      )}
      {!mapping.supported ? (
        <p
          className={"mt-[8px] text-[#af433a] bg-[#fff0ef] rounded-[8px] [padding:10px_12px] text-[11px]"}
          dir="auto"
        >
          لا تدعم شركة الوسيط محافظة «{mapping.governorate}» حاليًا. لا يمكن تحديد موقع شحن لهذا
          الطلب عبر شركة الوسيط.
        </p>
      ) : (
        <>
          <p dir="auto">المدينة: {mapping.cityName}</p>
          <p dir="auto">المنطقة: {shipping?.regionName || "لم تُحدد بعد"}</p>
          <p>حجم الطرد: {shipping?.packageSizeLabel || "سيُحدَّد تلقائيًا عند الحفظ"}</p>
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
          {shipping?.registeredAt && <p>تاريخ التسجيل: {dateTime(shipping.registeredAt)}</p>}
          {shipping?.registeredBy && (
            <p dir="auto">
              الموظف المسؤول:{" "}
              {typeof shipping.registeredBy === "object" ? shipping.registeredBy.fullName : "عضو الفريق"}
            </p>
          )}
          {shipping?.lastError?.message && integrationStatus !== "registered" && (
            <p
              className={"mt-[6px] text-[#af433a] bg-[#fff0ef] rounded-[8px] [padding:8px_10px] text-[10.5px]"}
              dir="auto"
            >
              {shipping.lastError.message}
            </p>
          )}
          {mapping.normalizedMobile && (
            <p dir="ltr">الرقم المُرسل لشركة الوسيط: {mapping.normalizedMobile}</p>
          )}
          {!eligibility?.eligible && integrationStatus !== "registered" && eligibility!.reasons.length > 0 && (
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
                  <a href={`${apiBase}/orders/${order._id}/shipping/receipt`} target="_blank" rel="noreferrer">
                    <Printer size={15} /> طباعة وصل شركة الوسيط
                  </a>
                </Button>
                <Button variant="secondary" asChild>
                  <a href={`${apiBase}/orders/${order._id}/shipping/receipt?download=1`}>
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
          <ErrorBox error={regionsQuery.error} retry={() => void regionsQuery.refetch()} />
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
              await cache.invalidateQueries({ queryKey: ["order", order._id] });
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
          <p className={"pt-[10px] mt-[6px] [border-top:1px_solid_#dfe8e4] [&_strong]:text-[16px]"}>
            <span>المبلغ المطلوب تحصيله (COD)</span>
            <strong>{money(order.totalAmount)}</strong>
          </p>
        </div>
        <FieldsForm
          submit="تأكيد التسجيل"
          fields={[]}
          onCancel={() => setConfirmOpen(false)}
          onSubmit={async () => {
            await api(`/orders/${order._id}/shipping/register`, { method: "POST", body: {} });
            await cache.invalidateQueries({ queryKey: ["order", order._id] });
            setConfirmOpen(false);
          }}
        />
      </Modal>
    </section>
  );
}

// ==================== Order Header (section 1) ====================

function CopyOrderNumberButton({ orderNumber }: { orderNumber: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      title="نسخ رقم الطلب"
      aria-label="نسخ رقم الطلب"
      onClick={() => {
        void navigator.clipboard?.writeText(orderNumber).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1400);
        });
      }}
      className={
        "inline-flex items-center justify-center w-[26px] h-[26px] rounded-[7px] text-[#78928f] [transition:background-color_.15s] [&:hover]:bg-[#eef4f3]"
      }
    >
      {copied ? <Check size={14} className={"text-[#2f9e6e]"} /> : <Copy size={14} />}
    </button>
  );
}

function OrderHeaderBar({
  order,
  unresolvedIssuesCount,
}: {
  order: Order;
  unresolvedIssuesCount: number;
}) {
  return (
    <div className={PANEL_CLASS}>
      <div
        className={
          "flex items-center justify-between gap-[16px] flex-wrap [padding:16px_20px] max-[768px]:[padding:14px_16px] max-[768px]:flex-col max-[768px]:items-start"
        }
      >
        <div className={"flex items-center gap-[14px] flex-wrap min-w-0"}>
          <div className={"flex items-center gap-[4px] min-w-0"}>
            <strong className={"text-[16px] text-[#1b3c3b] tracking-[-.3px] whitespace-nowrap"} dir="ltr">
              {order.orderNumber}
            </strong>
            <CopyOrderNumberButton orderNumber={order.orderNumber} />
          </div>
          <span className={"w-[1px] h-[20px] bg-[var(--border)] max-[768px]:hidden"} />
          <span className={"inline-flex items-center gap-[6px] text-[11px] text-[#78928f] whitespace-nowrap"}>
            <Clock size={13} /> {date(order.createdAt)}
          </span>
          <span className={"w-[1px] h-[20px] bg-[var(--border)] max-[768px]:hidden"} />
          <CreatorBadge createdBy={order.createdBy} size={22} />
        </div>
        <div className={"flex items-center gap-[8px] flex-wrap"}>
          {unresolvedIssuesCount > 0 && (
            <span
              className={
                "inline-flex items-center gap-[5px] rounded-[5px] [padding:5px_8px] text-[10px] font-semibold whitespace-nowrap text-[#af433a] bg-[#fff0ef]"
              }
            >
              <AlertTriangle size={12} /> {unresolvedIssuesCount} إشكال غير محلول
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
          <Badge>{order.status}</Badge>
        </div>
      </div>
    </div>
  );
}

// ==================== Order Items (section 3) ====================

function QtyChip({ label, value, tone }: { label: string; value: number; tone: string }) {
  if (value <= 0) return null;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-[4px] text-[9.5px] font-semibold rounded-[5px] [padding:3px_7px] whitespace-nowrap",
        tone,
      )}
    >
      {label} {value}
    </span>
  );
}

function OrderItemRow({ item }: { item: Order["items"][number] }) {
  const img = variantImage({
    imageId: typeof item.variant === "string" ? null : item.variant.imageId,
    product: item.product,
  });
  return (
    <div
      className={
        "order-item flex items-center gap-[14px] [padding:16px_0] [border-bottom:1px_solid_var(--border)] last:[border-bottom:0] max-[768px]:flex-wrap max-[768px]:gap-[11px]"
      }
    >
      {img ? (
        <img
          className={"w-[72px] h-[72px] shrink-0 rounded-[10px] object-cover [border:1px_solid_#e4ece7] max-[768px]:w-[60px] max-[768px]:h-[60px]"}
          src={img.url}
          alt=""
        />
      ) : (
        <span
          className={
            "product-monogram flex items-center justify-center w-[72px] h-[72px] shrink-0 [border:1px_solid_#e4ece7] rounded-[10px] bg-[#f1f5ef] text-[#9aaa98] [font-family:Georgia,_serif] text-[30px] italic max-[768px]:w-[60px] max-[768px]:h-[60px]"
          }
        >
          {item.productSnapshot.name[0]}
        </span>
      )}
      <div className={"flex-1 min-w-0"}>
        <div className={"flex items-center gap-[8px] flex-wrap"}>
          <strong className={"text-[13px]"} dir="auto">
            {item.productSnapshot.name}
          </strong>
          <span
            className={
              "inline-flex items-center justify-center text-[10.5px] font-bold text-primary bg-[#eaf6f0] rounded-[6px] [padding:2px_8px]"
            }
          >
            ×{item.quantity}
          </span>
          {item.reservationSource === "incoming" && (
            <span
              className={cn(
                "inline-flex items-center gap-[4px] text-[9px] font-semibold [padding:3px_7px] rounded-[5px] whitespace-nowrap",
                (item.physicalReservedQuantity ?? item.quantity) < item.quantity
                  ? "text-[#af8131] bg-[#fff6e3]"
                  : "text-[#2f6fb0] bg-[#eaf2fb]",
              )}
            >
              <Truck size={9} />
              {(item.physicalReservedQuantity ?? item.quantity) < item.quantity
                ? "بانتظار الوصول"
                : "تحوّل من قيد الوصول"}
            </span>
          )}
        </div>
        <small className={"block text-[10.5px] text-muted-foreground mt-[5px]"} dir="auto">
          {item.productSnapshot.modelCode}
          {item.productSnapshot.sku ? ` · ${item.productSnapshot.sku}` : ""} · {item.productSnapshot.color} · EU{" "}
          {item.productSnapshot.size}
        </small>
        <div className={"flex items-center gap-[6px] flex-wrap mt-[8px]"}>
          <QtyChip
            label="مشحون"
            value={item.dispatchedQuantity}
            tone="text-[#2f6fb0] bg-[#eaf2fb]"
          />
          <QtyChip
            label="مُسلَّم"
            value={item.deliveredQuantity}
            tone="text-[#288475] bg-[#eaf6f0]"
          />
          <QtyChip
            label="مرتجع"
            value={item.returnedQuantity}
            tone="text-[#af433a] bg-[#fff0ef]"
          />
        </div>
      </div>
      <div className={"text-end shrink-0 max-[768px]:ms-auto"}>
        <div className={"text-[10px] text-muted-foreground whitespace-nowrap"}>
          {money(item.unitPrice)} للقطعة
        </div>
        <strong className={"block text-[13.5px] mt-[3px] whitespace-nowrap"}>{money(item.totalPrice)}</strong>
      </div>
    </div>
  );
}

function OrderItemsSection({ order }: { order: Order }) {
  const totalPieces = order.items.reduce((s, i) => s + i.quantity, 0);
  return (
    <section className={PANEL_PADDED_CLASS}>
      <h2 className={"!mb-[6px] justify-between"}>
        <span className={"flex items-center gap-[8px]"}>
          <Package size={19} /> عناصر الطلب
        </span>
        <span className={"text-[11px] font-semibold text-[#78928f]"}>{totalPieces} قطعة</span>
      </h2>
      <div className={"item-list"}>
        {order.items.map((i) => (
          <OrderItemRow key={i._id} item={i} />
        ))}
      </div>
      {order.notes && (
        <div
          className={
            "note mt-[16px] [padding:14px] bg-[#f3f8f7] rounded-[7px] text-[#5a7c78] text-[11px] leading-[1.7] [&_p]:[margin:4px_0]"
          }
        >
          <strong>ملاحظات الطلب</strong>
          <p dir="auto">{order.notes}</p>
        </div>
      )}
    </section>
  );
}

// ==================== Financial Summary (section 4) ====================

function FinancialSummarySection({ order }: { order: Order }) {
  const subtotal = order.items.reduce((s, i) => s + i.totalPrice, 0);
  const showDeliveredReturned = !!(order.deliveredAmount || order.returnedAmount);
  return (
    <section className={PANEL_PADDED_CLASS}>
      <h3 className={"flex items-center gap-[8px] mb-[16px]"}>
        <Wallet size={17} /> الملخص المالي
      </h3>
      <div
        className={
          "totals [&_p]:flex [&_p]:items-center [&_p]:justify-between [&_p]:gap-[15px] [&_p]:text-[12px] [&_p]:text-[#6f8586] [&_.total-line]:pt-[16px] [&_.total-line]:mt-[14px] [&_.total-line]:[border-top:1px_solid_var(--border)]"
        }
      >
        <p>
          <span>المجموع الفرعي للعناصر</span>
          <strong>{money(subtotal)}</strong>
        </p>
        <p>
          <span>رسوم التوصيل</span>
          <span>{money(order.deliveryFee)}</span>
        </p>
        <p>
          <span>الخصم</span>
          <span>−{money(order.discount)}</span>
        </p>
        <p className={"total-line"}>
          <span className={"text-[12.5px] font-semibold text-[#1b3c3b]"}>إجمالي الطلب</span>
          <strong className={"text-[22px] tracking-[-.7px] text-primary"}>{money(order.totalAmount)}</strong>
        </p>
      </div>
      {showDeliveredReturned && (
        <div
          className={
            "mt-[16px] pt-[14px] [border-top:1px_dashed_var(--border)] flex flex-col gap-[8px] [&_p]:flex [&_p]:items-center [&_p]:justify-between [&_p]:text-[11px] [&_p]:text-[#6f8586]"
          }
        >
          {!!order.deliveredAmount && (
            <p>
              <span>قيمة العناصر المُسلَّمة</span>
              <strong className={"text-[#288475]"}>{money(order.deliveredAmount)}</strong>
            </p>
          )}
          {!!order.returnedAmount && (
            <p>
              <span>قيمة العناصر المرتجعة</span>
              <strong className={"text-[#af433a]"}>{money(order.returnedAmount)}</strong>
            </p>
          )}
          <small className={"muted text-muted-foreground font-normal"}>
            قيم العناصر فقط. لا تمثل هذه المبالغ تحصيل النقد أو المبالغ المستردة.
          </small>
        </div>
      )}
    </section>
  );
}

// ==================== Customer Info Card (section 5) ====================

function CustomerInfoCard({ order, allowEdit }: { order: Order; allowEdit: boolean }) {
  return (
    <section className={PANEL_PADDED_CLASS}>
      <h3 className={"flex items-center gap-[8px] mb-[14px]"}>
        <UserIcon size={17} /> العميل
      </h3>
      <strong className={"block text-[14px] text-[#1b3c3b]"} dir="auto">
        {order.customer.name}
      </strong>
      {order.customer.instagramUsername && (
        <span className={"inline-flex items-center gap-[5px] text-[10.5px] text-[#78928f] mt-[4px]"}>
          <Instagram size={12} /> <span dir="ltr">@{order.customer.instagramUsername}</span>
        </span>
      )}
      <div className={"mt-[12px]"}>
        <OrderContactActions
          orderId={order._id}
          phone={order.customer.phone}
          instagramUsername={order.customer.instagramUsername}
          allowEdit={allowEdit}
        />
      </div>
      {order.customer.secondaryPhone && (
        <p className={"flex items-center gap-[6px] text-[11px] text-[#51706e] mt-[12px]"}>
          <Phone size={13} />{" "}
          <a href={`tel:${order.customer.secondaryPhone}`} dir="ltr">
            {order.customer.secondaryPhone}
          </a>
          <span className={"text-[9.5px] text-muted-foreground"}>(هاتف ثانٍ)</span>
        </p>
      )}
      {order.customerRef && (
        <Link
          to={`/customers/${order.customerRef}`}
          className={
            "mt-[14px] pt-[12px] [border-top:1px_solid_var(--border)] flex items-center justify-between gap-[8px] text-[11px] font-semibold text-primary"
          }
        >
          عرض ملف العميل في CRM <ArrowUpRight size={14} />
        </Link>
      )}
    </section>
  );
}

// ==================== Delivery Info Card (section 6) ====================

function DeliveryInfoCard({ order }: { order: Order }) {
  return (
    <section className={PANEL_PADDED_CLASS}>
      <h3 className={"flex items-center gap-[8px] mb-[14px]"}>
        <Truck size={17} /> معلومات التوصيل
      </h3>
      <div className={"flex flex-col gap-[11px] [&_p]:flex [&_p]:items-start [&_p]:gap-[8px] [&_p]:text-[12px] [&_p]:text-[#3c5856] [&_svg]:mt-[2px] [&_svg]:shrink-0 [&_svg]:text-[#78928f]"}>
        <p dir="auto">
          <MapPin size={14} />
          <span>
            {order.customer.governorate}
            {order.customer.city ? ` · ${order.customer.city}` : ""}
          </span>
        </p>
        {order.customer.nearestLandmark && (
          <p dir="auto">
            <Landmark size={14} />
            <span>{order.customer.nearestLandmark}</span>
          </p>
        )}
        {order.customer.address && (
          <p dir="auto" className={"text-muted-foreground"}>
            <MapPin size={14} />
            <span>{order.customer.address}</span>
          </p>
        )}
        <p>
          <Smartphone size={14} />
          <span dir="ltr">
            {order.customer.phone}
            {order.customer.secondaryPhone ? ` / ${order.customer.secondaryPhone}` : ""}
          </span>
        </p>
        <p>
          <CalendarCheck size={14} />
          <span>وقت التوصيل المفضل: {deliveryTimeLabel(order.preferredDeliveryTime)}</span>
        </p>
      </div>
    </section>
  );
}

// ==================== Activity Timeline (section 8) ====================

function statusEntryIcon(h: History): typeof Clock {
  if (h.direction === "backward") return Undo2;
  if (h.fromStatus === h.toStatus) return Clock;
  switch (h.toStatus) {
    case "New":
      return Inbox;
    case "Prepared":
      return PackageCheck;
    case "Out For Delivery":
      return Truck;
    case "Delivered":
      return CheckCircle2;
    case "Cancelled":
      return XCircle;
    case "Scheduled":
      return CalendarClock;
    default:
      return Undo2;
  }
}
const ISSUE_ACTION_ICON: Record<string, typeof AlertTriangle> = {
  created: AlertTriangle,
  alwaseet_detected: AlertTriangle,
  started_follow_up: RefreshCw,
  note_added: Paperclip,
  alwaseet_notes_updated: Paperclip,
  resolved: CheckCircle2,
  reopened: RotateCcw,
  alwaseet_delivery_failed: AlertTriangle,
  alwaseet_customer_refused: AlertTriangle,
  alwaseet_return_status: Undo2,
};
function ActivityMarker({ Icon, tone }: { Icon: typeof Clock; tone: string }) {
  return (
    <span
      className={cn(
        "absolute start-[-13px] top-0 w-[22px] h-[22px] rounded-full flex items-center justify-center [box-shadow:0_0_0_4px_white]",
        tone,
      )}
    >
      <Icon size={11} />
    </span>
  );
}
function ActivityTimelineSection({ history }: { history: History[] }) {
  return (
    <section className={PANEL_PADDED_CLASS}>
      <h2 className={"!mb-[18px]"}>
        <Clock size={19} /> المسار الزمني للطلب
      </h2>
      <div
        className={
          "timeline ps-[14px] [&>div]:relative [&>div]:pb-[22px] [&>div]:ps-[28px] [&>div]:[border-inline-start:1px_solid_#dfeae6] [&>div:last-child]:border-0 [&>div:last-child]:pb-[0] [&_strong]:text-[12px] [&_p]:text-[10px] [&_p]:text-muted-foreground [&_p]:[margin:5px_0]"
        }
      >
        {history.map((h) => {
          if (h.kind === "issue") {
            const isAutomatic = h.source === "alwaseet";
            const Icon = ISSUE_ACTION_ICON[h.issueAction ?? "created"] ?? AlertTriangle;
            return (
              <div key={h._id}>
                <ActivityMarker Icon={Icon} tone={"bg-[#fff6e3] text-[#af8131]"} />
                <div className={"flex items-center gap-[8px]"}>
                  <ActivityAvatar entity={h.changedBy} automatic={isAutomatic} />
                  <strong>
                    {h.label} ({h.issueNumber})
                  </strong>
                </div>
                <p>
                  {attributedTo(h.changedBy, isAutomatic)} · {dateTime(h.createdAt)}
                </p>
                {(h.note || h.resolution) && <p dir="auto">{h.resolution || h.note}</p>}
              </div>
            );
          }
          const Icon = statusEntryIcon(h);
          const tone =
            h.direction === "backward"
              ? "bg-[#fff6e3] text-[#af8131]"
              : h.fromStatus === h.toStatus
                ? "bg-[#eef2f3] text-[#607c7e]"
                : "bg-[#eaf6f0] text-[#2f9e6e]";
          return (
            <div key={h._id}>
              <ActivityMarker Icon={Icon} tone={tone} />
              <div className={"flex items-center gap-[8px]"}>
                <ActivityAvatar entity={h.changedBy} automatic={false} />
                <strong>
                  {h.fromStatus === h.toStatus
                    ? "تحديث الطلب"
                    : h.direction === "backward"
                      ? `تراجع: ${enumLabel(h.fromStatus!)} ← ${enumLabel(h.toStatus!)}`
                      : enumLabel(h.toStatus!)}
                </strong>
              </div>
              <p>
                {h.changedBy?.fullName || "عضو الفريق"} · {dateTime(h.createdAt)}
              </p>
              {(h.reason || h.note) && (
                <p dir="auto">
                  {h.reason ? (RETURN_REASON_LABELS[h.reason] ?? h.reason) : ""} {h.note}
                </p>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

// ==================== Order Detail (main) ====================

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
    queryFn: () => api<{ order: Order; history: History[]; issues: OrderIssue[] }>(`/orders/${id}`),
  });
  if (result.isPending) return <Loading />;
  if (result.error) return <ErrorBox error={result.error} />;
  const { order, history, issues } = result.data.data,
    allowed = actionsFor(order, user!.role, user!._id);
  const unresolvedIssuesCount = issues.filter((i) => i.status !== "resolved").length;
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
  const TIMELINE_BACKWARD = new Set(["revertToNew", "revertToPrepared", "revertToShipped"]);
  const TIMELINE_IMPLICATION: Partial<Record<string, string>> = {
    prepare: "لن يتأثر المخزون المحجوز بهذا الإجراء.",
    ship: "سيتم خصم الكمية من المخزون المتاح فعليًا.",
    deliver: "سيتم تأكيد تسليم كل الكميات المشحونة المتبقية ماليًا.",
    revertToNew: "لن يتأثر المخزون المحجوز بهذا الإجراء.",
    revertToPrepared: "ستُعاد الكمية المشحونة إلى المخزون المتاح والمحجوز، دون اعتبارها إرجاعًا فعليًا.",
    revertToShipped: "سيُعاد ضبط القيمة المالية المُسلَّمة فقط، دون التأثير على المخزون الفعلي.",
  };
  const returnEvents = history.filter(
    (h) => !!h.toStatus && ["Returned", "Partially Returned"].includes(h.toStatus),
  );
  const primaryAction = primaryForwardAction(allowed);
  return (
    <>
      <Link
        className={"back-link inline-flex items-center gap-[8px] text-[#78928f] text-[11px] mb-[16px]"}
        to="/orders"
      >
        <ArrowRight size={15} />
        العودة إلى الطلبات
      </Link>
      <OrderHeaderBar order={order} unresolvedIssuesCount={unresolvedIssuesCount} />
      <section className={PANEL_PADDED_CLASS}>
        <StatusTimeline order={order} allowed={allowed} onSelect={openAction} />
        <div
          className={
            "action-bar flex items-center gap-[10px] flex-wrap mt-[18px] pt-[18px] [border-top:1px_solid_var(--border)] max-[768px]:gap-[8px] max-[768px]:[&>.btn]:flex-1 max-[768px]:[&>.btn]:min-h-[44px]"
          }
        >
          {primaryAction && (
            <Button className={"min-w-[160px]"} onClick={() => openAction(primaryAction)}>
              {labels[primaryAction]}
            </Button>
          )}
          {allowed.edit && (
            <Button variant="secondary" asChild>
              <Link to={`/orders/${id}/edit`}>تعديل الطلب</Link>
            </Button>
          )}
          {["Out For Delivery", "Delivered"].includes(order.status) && (
            <Button variant="secondary" onClick={() => setIssueAction({ type: "create" })}>
              <AlertTriangle size={15} /> كتابة مشكلة
            </Button>
          )}
          {Object.entries(allowed)
            .filter(([k, v]) => k !== "edit" && !STATUS_TRANSITION_ACTIONS.has(k) && v)
            .map(([k]) => (
              <Button
                variant={
                  k === "cancel" ? "danger" : ["returns", "schedule", "reschedule"].includes(k) ? "secondary" : "primary"
                }
                key={k}
                onClick={() => openAction(k)}
              >
                {labels[k]}
              </Button>
            ))}
        </div>
      </section>
      <div
        className={
          "detail-grid grid [grid-template-columns:minmax(0,_13fr)_minmax(300px,_7fr)] gap-[20px] items-start [&>div]:min-w-0 [&>aside]:min-w-0 min-[768px]:max-[1200px]:grid-cols-[1fr] min-[768px]:max-[1200px]:[&>aside]:grid min-[768px]:max-[1200px]:[&>aside]:[grid-template-columns:1fr_1fr] min-[768px]:max-[1200px]:[&>aside]:gap-[20px] max-[768px]:grid-cols-[1fr] max-[768px]:gap-[0] max-[768px]:[&>aside]:min-w-0 mb-[80px] max-[768px]:mb-[90px]"
        }
      >
        <div>
          {isAwaitingStock(order) && (
            <div
              className={
                "awaiting-stock-banner flex items-start gap-[12px] [border:1px_solid_#f3dfca] bg-[#fff8ef] rounded-[11px] [padding:18px_20px] mb-[18px]"
              }
            >
              <Truck size={20} className={"text-[#af8131] shrink-0 mt-[2px]"} />
              <div className={"flex-1 min-w-0"}>
                <strong className={"text-[#af8131] text-[12px]"}>{order.fulfillmentStatus!.label}</strong>
                {order.fulfillmentStatus!.nearestEstimatedArrivalDate && (
                  <p className={"text-[11px] text-[#8a6a45] mt-[5px]"}>
                    أقرب موعد وصول متوقع: {date(order.fulfillmentStatus!.nearestEstimatedArrivalDate)}
                  </p>
                )}
                <p className={"text-[10.5px] text-[#9a7f55] mt-[6px]"}>
                  لا يمكن تجهيز الطلب أو شحنه أو تسجيله لدى شركة الوسيط حتى يصل كل العناصر التالية فعليًا
                  ويتم حجزها.
                </p>
                <div
                  className={
                    "flex flex-col gap-[6px] mt-[10px] [&>div]:bg-white [&>div]:[border:1px_solid_#f0e3cd] [&>div]:rounded-[7px] [&>div]:[padding:8px_10px] [&>div]:text-[10.5px] [&>div]:text-[#6b5a3f]"
                  }
                >
                  {order.fulfillmentStatus!.items.map((i) => {
                    const snapshot = order.items.find((oi) => oi._id === i.orderItem)?.productSnapshot;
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
                "scheduling-banner flex items-start gap-[12px] [border:1px_solid_#e4d6f5] bg-[#faf6fe] rounded-[11px] [padding:18px_20px] mb-[18px]"
              }
            >
              <CalendarClock size={20} className={"text-[#8a5fc4] shrink-0 mt-[2px]"} />
              <div>
                <strong className={"text-[#6b4fa0] text-[12px]"} dir="auto">
                  مجدول: {order.schedulingReason}
                </strong>
                {order.scheduledFor && (
                  <p className={"text-[11px] text-[#6a5a85] mt-[5px]"}>موعد الجدولة: {dateTime(order.scheduledFor)}</p>
                )}
                {order.schedulingNote && (
                  <p className={"text-[11px] text-[#6a5a85] mt-[4px]"} dir="auto">
                    {order.schedulingNote}
                  </p>
                )}
                <p className={"text-[10px] text-[#9a8ab5] mt-[6px]"}>
                  بواسطة {typeof order.scheduledBy === "object" ? order.scheduledBy?.fullName : "عضو الفريق"}
                </p>
              </div>
            </div>
          )}
          {["Returned", "Partially Returned"].includes(order.status) && returnEvents.length > 0 && (
            <div
              className={
                "return-banner [border:1px_solid_#f3dfca] bg-[#fff8ef] rounded-[11px] [padding:18px_20px] mb-[18px]"
              }
            >
              <strong className={"text-[#b7713c] text-[12px] flex items-center gap-[8px]"}>
                <Undo2 size={18} /> معلومات الإرجاع
              </strong>
              <div className={"mt-[10px] flex flex-col gap-[10px]"}>
                {returnEvents.map((h) => (
                  <div key={h._id} className={"text-[11px] text-[#8a6a45]"}>
                    <strong dir="auto">{h.reason ? (RETURN_REASON_LABELS[h.reason] ?? h.reason) : "—"}</strong>
                    {h.note && <span dir="auto"> — {h.note}</span>}
                    <div className={"text-[10px] text-[#a98f6d] mt-[2px]"}>
                      {h.changedBy?.fullName || "عضو الفريق"} · {date(h.createdAt)}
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
                      <div className={"flex items-center justify-between gap-[10px] flex-wrap"}>
                        <strong className={"text-[12px]"}>
                          {issue.issueNumber} · {ISSUE_TYPE_LABELS[issue.type] ?? issue.type}
                        </strong>
                        <div className={"flex gap-[6px]"}>
                          <SourceBadge value={issue.source} />
                          <IssueBadge kind="priority" value={issue.priority} />
                          <IssueBadge kind="status" value={issue.status} />
                        </div>
                      </div>
                      <p dir="auto" className={"text-[11px] text-[#5a7c78] mt-[8px]"}>
                        {issue.description}
                      </p>
                      {isAutomatic && issue.externalStatus && (
                        <p dir="auto" className={"text-[10.5px] text-[#51706e] mt-[4px]"}>
                          حالة الشحنة لدى شركة الوسيط: {issue.externalStatus}
                          {issue.syncedAt && <> · آخر مزامنة: {dateTime(issue.syncedAt)}</>}
                        </p>
                      )}
                      <small className={"block text-[10px] text-muted-foreground mt-[6px]"}>
                        بواسطة {attributedTo(issue.createdBy, isAutomatic)} · {dateTime(issue.createdAt)}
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
                              <a key={i} href={a.url} target="_blank" rel="noreferrer">
                                <Paperclip size={11} /> {a.name || `مرفق ${i + 1}`}
                              </a>
                            ) : (
                              <span key={i} className={"inline-flex items-center gap-[4px] text-[10px] text-muted-foreground"}>
                                <Paperclip size={11} /> {a.name || `مرفق ${i + 1}`}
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
                                  {e.note || (isProviderEvent ? ISSUE_EVENT_LABELS[e.action] : undefined)}
                                </span>
                                <div className={"text-[9px] text-muted-foreground mt-[3px]"}>
                                  {attributedTo(e.performedBy, isProviderEvent)} · {dateTime(e.createdAt)}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                      {issue.status === "resolved" && (
                        <div className={"mt-[10px] bg-[#eaf6f0] rounded-[7px] [padding:8px_10px] text-[10px] text-[#288475]"}>
                          <strong>الحل:</strong> <span dir="auto">{issue.resolution}</span>
                          <div className={"text-[9px] text-[#4f9686] mt-[3px]"}>
                            بواسطة {typeof issue.resolvedBy === "object" ? issue.resolvedBy?.fullName : "عضو الفريق"} ·{" "}
                            {issue.resolvedAt && dateTime(issue.resolvedAt)}
                          </div>
                        </div>
                      )}
                      <div className={"flex gap-[8px] flex-wrap mt-[12px]"}>
                        {issue.status === "open" && (
                          <Button
                            variant="secondary"
                            onClick={() => setIssueAction({ type: "followUp", issueId: issue._id })}
                          >
                            بدء المتابعة
                          </Button>
                        )}
                        {issue.status !== "resolved" && (
                          <Button
                            variant="secondary"
                            onClick={() => setIssueAction({ type: "note", issueId: issue._id })}
                          >
                            إضافة ملاحظة
                          </Button>
                        )}
                        {issue.status !== "resolved" && (
                          <Button onClick={() => setIssueAction({ type: "resolve", issueId: issue._id })}>
                            حل المشكلة
                          </Button>
                        )}
                        {issue.status === "resolved" && admin(user?.role) && (
                          <Button
                            variant="secondary"
                            onClick={() => setIssueAction({ type: "reopen", issueId: issue._id })}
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
          <OrderItemsSection order={order} />
          <ActivityTimelineSection history={history} />
        </div>
        <aside>
          <FinancialSummarySection order={order} />
          <CustomerInfoCard order={order} allowEdit={false} />
          <DeliveryInfoCard order={order} />
          <ShippingPanel order={order} />
        </aside>
      </div>
      {primaryAction && (
        <div
          className={
            "hidden max-[768px]:flex fixed bottom-0 inset-x-0 z-[20] bg-white [border-top:1px_solid_var(--border)] [box-shadow:0_-4px_14px_#12353014] [padding:12px_16px] [padding-bottom:calc(12px_+_env(safe-area-inset-bottom))]"
          }
        >
          <Button className={"w-full"} onClick={() => openAction(primaryAction)}>
            {labels[primaryAction]}
          </Button>
        </div>
      )}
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
          submit={STATUS_TRANSITION_ACTIONS.has(action) ? "تأكيد تغيير الحالة" : labels[action]}
          onCancel={STATUS_TRANSITION_ACTIONS.has(action) ? () => setAction("") : undefined}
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
                      .filter(([code]) => !["NO_ANSWER", "WRONG_ADDRESS"].includes(code))
                      .map(([value, label]) => ({ value, label })),
                  },
                  returnReason === "OTHER"
                    ? { name: "note", label: "السبب المخصص", type: "textarea", required: true }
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
                      options: SCHEDULING_REASONS.map((r) => ({ value: r, label: r })),
                    },
                    ...(scheduleReason === OTHER_REASON
                      ? [{ name: "reasonCustom", label: "السبب المخصص", required: true }]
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
                      value: action === "reschedule" ? (order.schedulingNote ?? undefined) : undefined,
                    },
                  ]
                : ["prepare", "revertToNew", "revertToPrepared", "revertToShipped"].includes(action)
                  ? []
                  : [
                      { name: "reason", label: "السبب", required: action === "cancel" },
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
                reasonChoice === OTHER_REASON ? String(data.get("reasonCustom") || "").trim() : reasonChoice;
              if (!reason) throw new Error("سبب الجدولة مطلوب.");
              body = {
                reason,
                scheduledDate: String(data.get("scheduledDate") || ""),
                scheduledTime: String(data.get("scheduledTime") || ""),
                note: String(data.get("note") || ""),
              };
            } else if (["prepare", "revertToNew", "revertToPrepared", "revertToShipped"].includes(action)) {
              body = {};
            } else {
              body = {
                reason: String(data.get("reason") || ""),
                note: String(data.get("note") || ""),
              };
            }

            if (action === "returns") {
              body.items = order.items
                .map((i) => ({ orderItem: i._id, quantity: Number(data.get(i._id) || 0) }))
                .filter((i) => i.quantity > 0);
              if (!(body.items as unknown[]).length) throw new Error("اختر عنصرًا واحدًا على الأقل للإرجاع.");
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
                      {i.productSnapshot.name} · {i.productSnapshot.color} · EU {i.productSnapshot.size}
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
                    <small>الحد الأقصى المتاح للإرجاع: {i.dispatchedQuantity - i.returnedQuantity}</small>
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
            create: "سجّل تفاصيل المشكلة المتعلقة بهذا الطلب. لن يتغيّر وضع الطلب أو المخزون أو الحسابات المالية نتيجة هذا الإجراء.",
            note: "ستُضاف هذه الملاحظة إلى المسار الزمني للمشكلة بشكل دائم.",
            followUp: "هل أنت متأكد من بدء متابعة هذه المشكلة؟",
            resolve: "هل أنت متأكد من حل هذه المشكلة؟ أدخل تفاصيل الحل أدناه.",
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
                      options: issueTypes.map((t) => ({ value: t, label: ISSUE_TYPE_LABELS[t] })),
                    },
                    { name: "description", label: "تفاصيل المشكلة", type: "textarea", required: true },
                    {
                      name: "priority",
                      label: "الأولوية",
                      value: "normal",
                      options: issuePriorities.map((p) => ({ value: p, label: ISSUE_PRIORITY_LABELS[p] })),
                    },
                  ]
                : issueAction.type === "note"
                  ? [{ name: "note", label: "الملاحظة", type: "textarea", required: true }]
                  : issueAction.type === "resolve"
                    ? [{ name: "resolution", label: "تفاصيل الحل", type: "textarea", required: true }]
                    : issueAction.type === "reopen"
                      ? [{ name: "note", label: "سبب إعادة الفتح (اختياري)", type: "textarea" }]
                      : []
            }
            onSubmit={async (data) => {
              if (issueAction.type === "create") {
                const body = {
                  type: String(data.get("type") || ""),
                  description: String(data.get("description") || ""),
                  priority: String(data.get("priority") || "normal"),
                };
                await api(`/orders/${id}/issues`, { method: "POST", body, key: issueKey(body) });
              } else if (issueAction.type === "note") {
                await api(`/orders/${id}/issues/${issueAction.issueId}/note`, {
                  method: "PATCH",
                  body: { note: String(data.get("note") || "") },
                });
              } else if (issueAction.type === "followUp") {
                await api(`/orders/${id}/issues/${issueAction.issueId}/follow-up`, { method: "PATCH", body: {} });
              } else if (issueAction.type === "resolve") {
                await api(`/orders/${id}/issues/${issueAction.issueId}/resolve`, {
                  method: "PATCH",
                  body: { resolution: String(data.get("resolution") || "") },
                });
              } else if (issueAction.type === "reopen") {
                await api(`/orders/${id}/issues/${issueAction.issueId}/reopen`, {
                  method: "PATCH",
                  body: { note: String(data.get("note") || "") },
                });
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
