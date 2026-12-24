import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import {
  Bell,
  X,
  AlertTriangle,
  Truck,
  CheckCircle2,
  Undo2,
  PackageCheck,
  PackagePlus,
  Clock,
} from "lucide-react";
import { getSocket } from "../lib/socket";
import { cn, date } from "../lib/utils";

// ==================== Real-Time Order Issue & Incoming-Inventory Notifications ====================
// Connects the Backend's existing order-issue Socket.IO events (both
// internal - order-issue:created/resolved/reopened - and Al-Waseet-
// imported - order-issue:alwaseet-*) AND incomingInventory.helper's
// incoming:*/order:ready-for-preparation events (section 12 - "arrival
// notifications") to a visible notification stack.
// Mounted once inside Layout, which only renders while authenticated -
// the socket connects on mount and disconnects on unmount (logout).
//
// Role-based permission is already enforced server-side: the Backend only
// emits to the `role:<role>` / `user:<id>` Socket.IO rooms it already uses
// for every other real-time feature (orderIssue.helper.js and
// incomingInventory.helper.js's own notify()), so a socket for a role that
// isn't superadmin/manager/follow-up (or the order's own creator) simply
// never receives these events - nothing to re-check here.

type IssuePayload = {
  orderId: string;
  orderNumber: string;
  issueId: string;
  issueNumber: string;
  priority?: "normal" | "high" | "urgent";
  action?: string;
  externalStatus?: string | null;
};

type IncomingBatchPayload = {
  batchId: string;
  variantId: string;
  estimatedArrivalDate?: string;
  receivedQuantity?: number;
  status?: "pending" | "partially_received" | "received" | "cancelled";
};

// Loose union of every event's payload shape - each render()/invalidate()/
// dedupeKey() below only reads the fields its own event actually sends, so
// every field here is optional rather than narrowing per-event.
type AnyPayload = Partial<IssuePayload> & Partial<IncomingBatchPayload>;

type Toast = {
  id: string;
  to?: string;
  title: string;
  body: string;
  tone: "alert" | "info" | "success";
  icon: typeof Bell;
};

const TOAST_LIFETIME_MS = 9000;
const MAX_TOASTS = 5;

// `order-issue:urgent` deliberately isn't subscribed to - it's emitted
// alongside `order-issue:created` for the exact same issue (same
// payload.priority already tells us it's urgent), so listening to both
// would show the same new issue as two separate toasts.
type EventConfig = {
  tone: Toast["tone"];
  icon: Toast["icon"];
  render: (p: AnyPayload) => { title: string; body: string; to?: string };
  // Default (issue events): scoped to the one order + the shared issues
  // list. Incoming-inventory events override this - they touch inventory
  // and catalog caches instead, never "issues".
  invalidate?: (p: AnyPayload, cache: QueryClient) => void;
  dedupeKey?: (p: AnyPayload) => string;
};

const EVENT_CONFIG: Record<string, EventConfig> = {
  "order-issue:created": {
    tone: "alert",
    icon: AlertTriangle,
    render: (p) => ({
      title: p.priority === "urgent" ? `إشكال عاجل - ${p.orderNumber}` : `إشكال جديد - ${p.orderNumber}`,
      body: `رقم المشكلة ${p.issueNumber}`,
      to: `/orders/${p.orderId}`,
    }),
  },
  "order-issue:resolved": {
    tone: "success",
    icon: CheckCircle2,
    render: (p) => ({ title: `تم حل إشكال - ${p.orderNumber}`, body: `رقم المشكلة ${p.issueNumber}`, to: `/orders/${p.orderId}` }),
  },
  "order-issue:reopened": {
    tone: "alert",
    icon: Undo2,
    render: (p) => ({ title: `أُعيد فتح إشكال - ${p.orderNumber}`, body: `رقم المشكلة ${p.issueNumber}`, to: `/orders/${p.orderId}` }),
  },
  "order-issue:alwaseet-detected": {
    tone: "alert",
    icon: Truck,
    render: (p) => ({
      title: `إشكال جديد من شركة الوسيط - ${p.orderNumber}`,
      body: p.externalStatus || "تم رصد إشكال تلقائياً",
      to: `/orders/${p.orderId}`,
    }),
  },
  "order-issue:alwaseet-updated": {
    tone: "info",
    icon: Truck,
    render: (p) => ({
      title: `تحديث من مندوب التوصيل - ${p.orderNumber}`,
      body: p.externalStatus || "تم تحديث ملاحظات المندوب",
      to: `/orders/${p.orderId}`,
    }),
  },
  "order-issue:alwaseet-delivery-failed": {
    tone: "alert",
    icon: Truck,
    render: (p) => ({ title: `تعذر تسليم الطلب - ${p.orderNumber}`, body: p.externalStatus || "", to: `/orders/${p.orderId}` }),
  },
  "order-issue:alwaseet-customer-refused": {
    tone: "alert",
    icon: Truck,
    render: (p) => ({ title: `رفض الزبون استلام الطلب - ${p.orderNumber}`, body: p.externalStatus || "", to: `/orders/${p.orderId}` }),
  },
  "order-issue:alwaseet-return-status": {
    tone: "info",
    icon: Truck,
    render: (p) => ({ title: `تحديث حالة المرتجع - ${p.orderNumber}`, body: p.externalStatus || "", to: `/orders/${p.orderId}` }),
  },

  // ==================== Incoming Inventory (Section 12) ====================
  // Backend emits these from incomingInventory.helper.js's notify() -
  // overdue/received/arrival-date-changed go to superadmin+manager rooms,
  // preorder-available goes to the order's own creator (`toUser`), and
  // ready-for-preparation goes to superadmin+manager. None of these name a
  // single-variant or single-batch route, so they land on /inventory
  // rather than a deep link that doesn't exist.
  "incoming:overdue": {
    tone: "alert",
    icon: Clock,
    render: (p) => ({
      title: "دفعة قادمة متأخرة الوصول",
      body: p.estimatedArrivalDate ? `كان من المفترض وصولها في ${date(p.estimatedArrivalDate)}` : "",
      to: "/inventory",
    }),
    invalidate: (_p, cache) => {
      void cache.invalidateQueries({ queryKey: ["incoming-batches"] });
      void cache.invalidateQueries({ queryKey: ["inventory"] });
      void cache.invalidateQueries({ queryKey: ["inventory-summary"] });
      void cache.invalidateQueries({ queryKey: ["variants"] });
      void cache.invalidateQueries({ queryKey: ["products"] });
    },
    dedupeKey: (p) => `batch:${p.batchId}`,
  },
  "incoming:arrival-date-changed": {
    tone: "info",
    icon: Clock,
    render: (p) => ({
      title: "تحديث تاريخ وصول دفعة قادمة",
      body: p.estimatedArrivalDate ? `التاريخ الجديد: ${date(p.estimatedArrivalDate)}` : "",
      to: "/inventory",
    }),
    invalidate: (_p, cache) => {
      void cache.invalidateQueries({ queryKey: ["incoming-batches"] });
      void cache.invalidateQueries({ queryKey: ["inventory"] });
      void cache.invalidateQueries({ queryKey: ["inventory-summary"] });
    },
    dedupeKey: (p) => `batch:${p.batchId}:${p.estimatedArrivalDate ?? ""}`,
  },
  "incoming:received": {
    tone: "success",
    icon: PackageCheck,
    render: (p) => ({
      title: p.status === "partially_received" ? "تم استلام جزء من دفعة قادمة" : "تم استلام دفعة قادمة بالكامل",
      body: p.receivedQuantity ? `الكمية المستلمة الآن: ${p.receivedQuantity}` : "",
      to: "/inventory",
    }),
    invalidate: (_p, cache) => {
      void cache.invalidateQueries({ queryKey: ["incoming-batches"] });
      void cache.invalidateQueries({ queryKey: ["incoming-batch-history"] });
      void cache.invalidateQueries({ queryKey: ["inventory"] });
      void cache.invalidateQueries({ queryKey: ["inventory-summary"] });
      void cache.invalidateQueries({ queryKey: ["variants"] });
      void cache.invalidateQueries({ queryKey: ["products"] });
      void cache.invalidateQueries({ queryKey: ["movements"] });
    },
    dedupeKey: (p) => `batch:${p.batchId}:${p.receivedQuantity ?? ""}`,
  },
  "incoming:preorder-available": {
    tone: "info",
    icon: PackagePlus,
    render: (p) => ({
      title: `أصبح الحجز المسبق متاحًا - ${p.orderNumber}`,
      body: "المخزون الذي حجزه العميل مسبقًا وصل الآن.",
      to: `/orders/${p.orderId}`,
    }),
    invalidate: (p, cache) => {
      void cache.invalidateQueries({ queryKey: ["orders"] });
      void cache.invalidateQueries({ queryKey: ["order", p.orderId] });
    },
    dedupeKey: (p) => `preorder:${p.orderId}`,
  },
  "order:ready-for-preparation": {
    tone: "success",
    icon: PackageCheck,
    render: (p) => ({
      title: `الطلب جاهز للتجهيز الآن - ${p.orderNumber}`,
      body: "اكتمل وصول جميع الأصناف بانتظار المخزون.",
      to: `/orders/${p.orderId}`,
    }),
    invalidate: (p, cache) => {
      void cache.invalidateQueries({ queryKey: ["orders"] });
      void cache.invalidateQueries({ queryKey: ["order", p.orderId] });
    },
    dedupeKey: (p) => `ready:${p.orderId}`,
  },
};

const TONE_CLASS: Record<Toast["tone"], string> = {
  alert: "border-s-[#af433a] [&_svg]:text-[#af433a]",
  info: "border-s-[#467b79] [&_svg]:text-[#467b79]",
  success: "border-s-[#288475] [&_svg]:text-[#288475]",
};

export function NotificationCenter() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const navigate = useNavigate();
  const cache = useQueryClient();
  // Guards against the exact same issue event firing twice in quick
  // succession (e.g. a React StrictMode double-mount in development) -
  // the real duplicate-prevention is server-side (Phase 8's
  // AlwaseetSyncEvent/idempotency guards), this is just a client-side
  // display safeguard.
  const recentlyShown = useRef<Set<string>>(new Set());

  useEffect(() => {
    const socket = getSocket();

    const dismiss = (id: string) =>
      setToasts((current) => current.filter((t) => t.id !== id));

    const show = (eventName: string) => (payload: AnyPayload) => {
      const config = EVENT_CONFIG[eventName];
      const dedupeKey = config.dedupeKey
        ? `${eventName}:${config.dedupeKey(payload)}`
        : `${eventName}:${payload.issueId}:${payload.action ?? ""}`;
      if (recentlyShown.current.has(dedupeKey)) return;
      recentlyShown.current.add(dedupeKey);
      setTimeout(() => recentlyShown.current.delete(dedupeKey), 4000);

      const { title, body, to } = config.render(payload);
      const id = `${dedupeKey}:${Date.now()}`;

      setToasts((current) => [
        { id, to, title, body, tone: config.tone, icon: config.icon },
        ...current,
      ].slice(0, MAX_TOASTS));

      setTimeout(() => dismiss(id), TOAST_LIFETIME_MS);

      if (config.invalidate) {
        config.invalidate(payload, cache);
      } else {
        // Section 1 - update unresolved issue counts automatically and
        // refresh the relevant caches rather than waiting for a manual
        // refresh. Broad, cheap prefix invalidations - exact scoping to one
        // order/page isn't worth the complexity here.
        void cache.invalidateQueries({ queryKey: ["issues"] });
        void cache.invalidateQueries({ queryKey: ["orders"] });
        void cache.invalidateQueries({ queryKey: ["order", payload.orderId] });
      }
    };

    const handlers = Object.keys(EVENT_CONFIG).map((eventName) => {
      const handler = show(eventName);
      socket.on(eventName, handler);
      return [eventName, handler] as const;
    });

    socket.connect();

    return () => {
      for (const [eventName, handler] of handlers) socket.off(eventName, handler);
      socket.disconnect();
    };
  }, [cache]);

  if (toasts.length === 0) return null;

  return (
    <div
      className={
        "notification-stack fixed top-[90px] start-[20px] z-[60] flex flex-col gap-[8px] w-[320px] max-w-[calc(100vw-40px)] max-[768px]:top-[75px]"
      }
    >
      {toasts.map((t) => {
        const Icon = t.icon;
        return (
          <div
            key={t.id}
            role={t.to ? "button" : undefined}
            tabIndex={t.to ? 0 : undefined}
            onClick={t.to ? () => navigate(t.to!) : undefined}
            onKeyDown={t.to ? (e) => e.key === "Enter" && navigate(t.to!) : undefined}
            className={cn(
              "flex items-start gap-[10px] bg-white [border:1px_solid_var(--border)] [border-inline-start-width:3px] rounded-[10px] [padding:12px_14px] shadow-[0_6px_18px_rgba(20,40,38,.1)]",
              t.to && "cursor-pointer",
              TONE_CLASS[t.tone],
            )}
          >
            <Icon size={16} className={"shrink-0 mt-[2px]"} />
            <div className={"flex-1 min-w-0"}>
              <strong className={"block text-[11.5px] text-[#2b3b3c]"}>{t.title}</strong>
              {t.body && (
                <p dir="auto" className={"text-[10.5px] text-[#6c7f80] mt-[3px] leading-[1.5]"}>
                  {t.body}
                </p>
              )}
            </div>
            <button
              type="button"
              aria-label="إغلاق الإشعار"
              onClick={(e) => {
                e.stopPropagation();
                setToasts((current) => current.filter((x) => x.id !== t.id));
              }}
              className={"shrink-0 text-[#9aaaab] [&:hover]:text-[#5a7072] [background:none] border-0 [padding:2px]"}
            >
              <X size={13} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
