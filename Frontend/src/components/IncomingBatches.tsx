import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  PackagePlus,
  Pencil,
  PackageCheck,
  Ban,
  History,
  ArrowRight,
  Clock,
  AlertTriangle,
} from "lucide-react";
import { api, requestKey } from "../lib/api";
import { useAuth } from "../lib/auth";
import { admin, cn, date, dateTime, variantImage } from "../lib/utils";
import type {
  IncomingBatch,
  IncomingBatchHistoryEntry,
  Product,
  Variant,
} from "../lib/types";
import {
  Button,
  Modal,
  FieldsForm,
  Loading,
  ErrorBox,
  Empty,
  Badge,
  type FieldSpec,
} from "./ui";

// ==================== Incoming Batch Status Badge ====================
// Section 3/11 colors: pending/partially_received = blue (incoming),
// received = green, cancelled = red-neutral, overdue = amber-red.

const STATUS_LABELS: Record<IncomingBatch["status"], string> = {
  pending: "قيد الوصول",
  partially_received: "مستلم جزئياً",
  received: "تم الاستلام",
  cancelled: "ملغى",
};
const STATUS_CLASS: Record<IncomingBatch["status"], string> = {
  pending: "text-[#2f6fb0] bg-[#eaf2fb]",
  partially_received: "text-[#af8131] bg-[#fff6e3]",
  received: "text-[#288475] bg-[#eaf6f0]",
  cancelled: "text-[#ac5a58] bg-[#fceeed]",
};
export function BatchStatusBadge({ batch }: { batch: IncomingBatch }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-[5px] rounded-[5px] [padding:4px_8px] text-[10px] font-semibold whitespace-nowrap",
        STATUS_CLASS[batch.status],
      )}
    >
      {batch.isOverdue && <AlertTriangle size={11} />}
      {batch.isOverdue ? "متأخر الوصول" : STATUS_LABELS[batch.status]}
    </span>
  );
}

const fieldClass =
  "field flex flex-col gap-[7px] min-w-0 [&>span]:text-[11px] [&>span]:font-[550] [&>span]:text-[#607c7e] [&_select]:w-full [&_small]:text-[10px]";
const rowClass =
  "batch-row [border:1px_solid_var(--border)] rounded-[10px] [padding:14px_16px] flex flex-col gap-[8px]";
const metricsGridClass =
  "grid grid-cols-3 gap-[8px] text-[10px] [&>div]:flex [&>div]:flex-col [&>div]:gap-[2px] [&_strong]:text-[13px] [&_strong]:text-[#234d4d] [&_span]:text-[#8ca09a]";

function toDateInputValue(value?: string) {
  if (!value) return "";
  return value.slice(0, 10);
}

// ==================== Add / Edit Batch Form ====================

function BatchForm({
  variantId,
  batch,
  onDone,
}: {
  variantId: string;
  batch?: IncomingBatch;
  onDone: () => void;
}) {
  const fields: FieldSpec[] = [
    {
      name: "expectedQuantity",
      label: "الكمية المتوقعة",
      type: "number",
      min: batch
        ? batch.receivedQuantity + batch.cancelledQuantity + batch.preReservedQuantity
        : 1,
      step: 1,
      required: true,
      value: batch?.expectedQuantity ?? 1,
      hint: batch
        ? `لا يمكن أن تقل عن المستلم + الملغى + المحجوز مسبقًا (${batch.receivedQuantity + batch.cancelledQuantity + batch.preReservedQuantity})`
        : undefined,
    },
    {
      name: "estimatedArrivalDate",
      label: "تاريخ الوصول المتوقع",
      type: "date",
      required: true,
      value: toDateInputValue(batch?.estimatedArrivalDate) || undefined,
    },
    {
      name: "notes",
      label: "ملاحظات (اختياري)",
      type: "textarea",
      value: batch?.notes,
    },
  ];
  return (
    <FieldsForm
      fields={fields}
      submit={batch ? "حفظ التعديلات" : "إضافة الدفعة"}
      onCancel={onDone}
      onSubmit={async (data) => {
        const body = {
          expectedQuantity: Number(data.get("expectedQuantity")),
          estimatedArrivalDate: String(data.get("estimatedArrivalDate")),
          notes: String(data.get("notes") || ""),
        };
        await api(
          batch
            ? `/inventory/incoming/${batch._id}`
            : `/inventory/variant/${variantId}/incoming`,
          { method: batch ? "PATCH" : "POST", body },
        );
        onDone();
      }}
    />
  );
}

// ==================== Receive Batch Dialog (Section 5) ====================

function ReceiveBatchForm({
  batch,
  product,
  variant,
  onDone,
}: {
  batch: IncomingBatch;
  product: Product;
  variant: Variant;
  onDone: () => void;
}) {
  const [key] = useState(() => requestKey());
  const img = variantImage(variant, product);
  return (
    <>
      <div
        className={
          "flex items-center gap-[10px] [border:1px_solid_var(--border)] rounded-[9px] [padding:10px_12px] mb-[16px]"
        }
      >
        {img ? (
          <img
            src={img.url}
            alt=""
            className={
              "w-[44px] h-[44px] rounded-[7px] object-cover shrink-0 [border:1px_solid_var(--border)]"
            }
          />
        ) : (
          <span
            className={
              "w-[44px] h-[44px] rounded-[7px] shrink-0 bg-[#f1f5ef] [border:1px_solid_var(--border)]"
            }
          />
        )}
        <div className={"min-w-0 flex-1"}>
          <strong className={"block text-[12px] truncate"}>
            {product.name}
          </strong>
          <small className={"text-[10px] text-[#8ca09a]"}>
            {variant.color} · EU {variant.size}
          </small>
        </div>
      </div>
      <div className={cn(metricsGridClass, "mb-[16px]")}>
        <div>
          <span>الكمية المتوقعة</span>
          <strong>{batch.expectedQuantity}</strong>
        </div>
        <div>
          <span>المستلمة سابقًا</span>
          <strong>{batch.receivedQuantity}</strong>
        </div>
        <div>
          <span>المتبقية قيد الوصول</span>
          <strong>{batch.remainingQuantity}</strong>
        </div>
        <div>
          <span>المحجوزة مسبقًا</span>
          <strong>{batch.preReservedQuantity}</strong>
        </div>
      </div>
      <FieldsForm
        fields={[
          {
            name: "receivedQuantity",
            label: "الكمية المستلمة الآن",
            type: "number",
            min: 1,
            max: batch.remainingQuantity,
            step: 1,
            required: true,
            value: batch.remainingQuantity,
            hint: `أدخل كمية جزئية أو الكمية الكاملة المتبقية (${batch.remainingQuantity}).`,
          },
          { name: "note", label: "ملاحظة (اختياري)", type: "textarea" },
        ]}
        submit="تأكيد الاستلام"
        onCancel={onDone}
        onSubmit={async (data) => {
          const body = {
            receivedQuantity: Number(data.get("receivedQuantity")),
            note: String(data.get("note") || ""),
          };
          await api(`/inventory/incoming/${batch._id}/receive`, {
            method: "POST",
            body,
            key: key({ batch: batch._id, ...body }),
          });
          onDone();
        }}
      />
    </>
  );
}

// ==================== Cancel Batch Form ====================

function CancelBatchForm({
  batch,
  onDone,
}: {
  batch: IncomingBatch;
  onDone: () => void;
}) {
  if (batch.preReservedQuantity > 0) {
    return (
      <>
        <ErrorBox
          error={
            new Error(
              "توجد حجوزات مسبقة مرتبطة بهذه الدفعة؛ يجب تحريرها (عبر إلغاء أو تعديل الطلبات المرتبطة) قبل إلغائها.",
            )
          }
        />
        <Button variant="secondary" onClick={onDone}>
          إغلاق
        </Button>
      </>
    );
  }
  return (
    <FieldsForm
      fields={[
        {
          name: "reason",
          label: "سبب الإلغاء",
          required: true,
          hint: `سيتم إلغاء الكمية المتبقية قيد الوصول (${batch.remainingQuantity}).`,
        },
      ]}
      submit="تأكيد الإلغاء"
      onCancel={onDone}
      onSubmit={async (data) => {
        await api(`/inventory/incoming/${batch._id}/cancel`, {
          method: "PATCH",
          body: { reason: String(data.get("reason")) },
        });
        onDone();
      }}
    />
  );
}

// ==================== Batch History ====================

const HISTORY_ACTION_LABELS: Record<IncomingBatchHistoryEntry["action"], string> = {
  created: "إنشاء الدفعة",
  updated: "تعديل الدفعة",
  received: "استلام مخزون",
  cancelled: "إلغاء الدفعة",
  pre_reserved: "حجز مسبق",
  pre_reservation_released: "تحرير حجز مسبق",
};
function BatchHistory({ batch, onDone }: { batch: IncomingBatch; onDone: () => void }) {
  const history = useQuery({
    queryKey: ["incoming-batch-history", batch._id],
    queryFn: () =>
      api<{ history: IncomingBatchHistoryEntry[] }>(
        `/inventory/incoming/${batch._id}/history`,
      ),
  });
  return (
    <>
      {history.isPending ? (
        <Loading />
      ) : history.error ? (
        <ErrorBox error={history.error} retry={() => void history.refetch()} />
      ) : !history.data.data.history.length ? (
        <Empty title="لا يوجد سجل بعد" />
      ) : (
        <div
          className={
            "flex flex-col gap-[10px] max-h-[360px] overflow-auto [&>div]:[border:1px_solid_var(--border)] [&>div]:rounded-[8px] [&>div]:[padding:10px_12px]"
          }
        >
          {history.data.data.history.map((h) => (
            <div key={h._id}>
              <div
                className={"flex items-center justify-between gap-[8px]"}
              >
                <strong className={"text-[11px]"}>
                  {HISTORY_ACTION_LABELS[h.action] ?? h.action}
                </strong>
                <small className={"text-[9.5px] text-[#9aa8a8]"}>
                  {dateTime(h.createdAt)}
                </small>
              </div>
              {(h.reason || h.note) && (
                <p
                  dir="auto"
                  className={"text-[10.5px] text-[#6c7f80] mt-[4px]"}
                >
                  {h.reason} {h.note}
                </p>
              )}
              <small className={"block text-[9.5px] text-[#9aa8a8] mt-[4px]"}>
                بواسطة {h.changedBy?.fullName || "عضو الفريق"}
              </small>
            </div>
          ))}
        </div>
      )}
      <Button
        type="button"
        variant="secondary"
        className={"mt-[14px] w-full"}
        onClick={onDone}
      >
        <ArrowRight size={15} /> رجوع
      </Button>
    </>
  );
}

// ==================== Batch List ====================

function BatchList({
  variant,
  canManage,
  onAdd,
  onPick,
}: {
  variant: Variant;
  canManage: boolean;
  onAdd: () => void;
  onPick: (type: "edit" | "receive" | "cancel" | "history", batch: IncomingBatch) => void;
}) {
  const batches = useQuery({
    queryKey: ["incoming-batches", variant._id],
    queryFn: () =>
      api<{ batches: IncomingBatch[] }>(
        `/inventory/variant/${variant._id}/incoming`,
      ),
  });
  return (
    <>
      {canManage && (
        <Button className={"mb-[16px]"} onClick={onAdd}>
          <PackagePlus size={16} /> إضافة دفعة قادمة
        </Button>
      )}
      {batches.isPending ? (
        <Loading />
      ) : batches.error ? (
        <ErrorBox
          error={batches.error}
          retry={() => void batches.refetch()}
        />
      ) : !batches.data.data.batches.length ? (
        <Empty
          title="لا توجد دفعات قادمة بعد"
          description="أضف دفعة لتتبع مخزون قادم لهذا الصنف."
        />
      ) : (
        <div className={"flex flex-col gap-[12px]"}>
          {batches.data.data.batches.map((b) => (
            <div key={b._id} className={rowClass}>
              <div className={"flex items-center justify-between gap-[8px]"}>
                <span className={"text-[11px] text-[#51706e] flex items-center gap-[6px]"}>
                  <Clock size={13} /> {date(b.estimatedArrivalDate)}
                </span>
                <BatchStatusBadge batch={b} />
              </div>
              <div className={metricsGridClass}>
                <div>
                  <span>المتوقعة</span>
                  <strong>{b.expectedQuantity}</strong>
                </div>
                <div>
                  <span>المستلمة</span>
                  <strong>{b.receivedQuantity}</strong>
                </div>
                <div>
                  <span>المتبقية</span>
                  <strong>{b.remainingQuantity}</strong>
                </div>
                <div>
                  <span>المحجوزة مسبقًا</span>
                  <strong>{b.preReservedQuantity}</strong>
                </div>
                <div>
                  <span>المتاح للحجز المسبق</span>
                  <strong>{b.availableForPreOrder}</strong>
                </div>
                <div>
                  <span>الملغاة</span>
                  <strong>{b.cancelledQuantity}</strong>
                </div>
              </div>
              {b.notes && (
                <p dir="auto" className={"text-[10.5px] text-[#8ca09a]"}>
                  {b.notes}
                </p>
              )}
              <div className={"flex gap-[6px] flex-wrap [&_.btn]:text-[10px] [&_.btn]:min-h-[32px]"}>
                {canManage && ["pending", "partially_received"].includes(b.status) && (
                  <>
                    <Button variant="ghost" onClick={() => onPick("edit", b)}>
                      <Pencil size={13} /> تعديل الدفعة
                    </Button>
                    <Button variant="ghost" onClick={() => onPick("receive", b)}>
                      <PackageCheck size={13} /> استلام المخزون
                    </Button>
                    <Button variant="ghost" onClick={() => onPick("cancel", b)}>
                      <Ban size={13} /> إلغاء الدفعة
                    </Button>
                  </>
                )}
                <Button variant="ghost" onClick={() => onPick("history", b)}>
                  <History size={13} /> سجل الدفعة
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

// ==================== Incoming Batches Manager (Section 4) ====================

type View =
  | { type: "list" }
  | { type: "add" }
  | { type: "edit" | "receive" | "cancel" | "history"; batch: IncomingBatch };

export function IncomingBatchesManager({
  variant,
  product,
}: {
  variant: Variant;
  product: Product;
}) {
  const { user } = useAuth();
  const cache = useQueryClient();
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<View>({ type: "list" });
  const canManage = admin(user?.role);

  async function refresh() {
    await Promise.all([
      cache.invalidateQueries({ queryKey: ["incoming-batches", variant._id] }),
      cache.invalidateQueries({ queryKey: ["incoming-batch-history"] }),
      cache.invalidateQueries({ queryKey: ["product"] }),
      cache.invalidateQueries({ queryKey: ["products"] }),
      cache.invalidateQueries({ queryKey: ["variants"] }),
      cache.invalidateQueries({ queryKey: ["inventory"] }),
      cache.invalidateQueries({ queryKey: ["movements"] }),
      cache.invalidateQueries({ queryKey: ["overview"] }),
      cache.invalidateQueries({ queryKey: ["inventory-summary"] }),
      cache.invalidateQueries({ queryKey: ["orders"] }),
      cache.invalidateQueries({ queryKey: ["order"] }),
    ]);
  }

  const title =
    view.type === "list"
      ? "دفعات المخزون القادم"
      : view.type === "add"
        ? "إضافة دفعة قادمة"
        : view.type === "edit"
          ? "تعديل الدفعة"
          : view.type === "receive"
            ? "استلام المخزون"
            : view.type === "cancel"
              ? "إلغاء الدفعة"
              : "سجل الدفعة";

  return (
    <>
      <Button
        variant="secondary"
        onClick={() => {
          setView({ type: "list" });
          setOpen(true);
        }}
      >
        <PackagePlus size={14} /> الدفعات القادمة
        {!!variant.incomingBatchCount && (
          <Badge>{String(variant.incomingBatchCount)}</Badge>
        )}
      </Button>
      <Modal
        title={title}
        description={`${product.name} · ${variant.color} · EU ${variant.size}`}
        open={open}
        onOpenChange={(v) => {
          setOpen(v);
          if (!v) setView({ type: "list" });
        }}
      >
        {view.type === "list" && (
          <BatchList
            variant={variant}
            canManage={canManage}
            onAdd={() => setView({ type: "add" })}
            onPick={(type, batch) => setView({ type, batch })}
          />
        )}
        {view.type === "add" && (
          <BatchForm
            variantId={variant._id}
            onDone={() => {
              void refresh();
              setView({ type: "list" });
            }}
          />
        )}
        {view.type === "edit" && (
          <BatchForm
            variantId={variant._id}
            batch={view.batch}
            onDone={() => {
              void refresh();
              setView({ type: "list" });
            }}
          />
        )}
        {view.type === "receive" && (
          <ReceiveBatchForm
            batch={view.batch}
            product={product}
            variant={variant}
            onDone={() => {
              void refresh();
              setView({ type: "list" });
            }}
          />
        )}
        {view.type === "cancel" && (
          <CancelBatchForm
            batch={view.batch}
            onDone={() => {
              void refresh();
              setView({ type: "list" });
            }}
          />
        )}
        {view.type === "history" && (
          <BatchHistory
            batch={view.batch}
            onDone={() => setView({ type: "list" })}
          />
        )}
      </Modal>
    </>
  );
}
