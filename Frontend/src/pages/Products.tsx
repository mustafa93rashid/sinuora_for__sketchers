import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams, useSearchParams } from "react-router-dom";
import {
  ArrowRight,
  ArrowUpRight,
  Plus,
  Package,
  Search,
  Trash2,
  X,
  Boxes,
  Wallet,
  Clock,
  Check,
  ImageOff,
  Truck,
  AlertTriangle,
  TrendingUp,
  Percent,
} from "lucide-react";
import { api, query } from "../lib/api";
import { useAuth } from "../lib/auth";
import {
  admin,
  available,
  cn,
  date,
  money,
  primaryImage,
  variantImage,
} from "../lib/utils";
import { buildSkuPreview, colorCodePreview } from "../lib/sku";
import {
  stockStatusLevel,
  STOCK_STATUS_COLORS,
  STOCK_STATUS_LABELS,
} from "../lib/stockStatus";
import type { Product, Role, Variant } from "../lib/types";
import {
  Button,
  PageTitle,
  Loading,
  ErrorBox,
  Pager,
  Badge,
  Modal,
  FieldsForm,
  Empty,
  type FieldSpec,
  PANEL_CLASS,
  PANEL_PADDED_CLASS,
  PANEL_HEADING_CLASS,
} from "../components/ui";
import { DataTable } from "../components/DataTable";
import { IncomingBatchesManager } from "../components/IncomingBatches";
const sizes = Array.from({ length: 13 }, (_, i) => 36 + i * 0.5);
type PrimarySelection =
  { kind: "existing"; id: string } | { kind: "new"; index: number };
function ProductEditor({
  product,
  done,
}: {
  product?: Product;
  done: () => void;
}) {
  const [files, setFiles] = useState<File[]>([]);
  const [removedImageIds, setRemovedImageIds] = useState<string[]>([]);
  const [selected, setSelected] = useState<PrimarySelection | null>(
    product?.images.length
      ? { kind: "existing", id: primaryImage(product)!._id! }
      : null,
  );
  const visibleImages = useMemo(
    () =>
      (product?.images ?? []).filter(
        (img) => img._id && !removedImageIds.includes(img._id),
      ),
    [product, removedImageIds],
  );
  const previews = useMemo(
    () => files.map((f) => URL.createObjectURL(f)),
    [files],
  );
  useEffect(
    () => () => previews.forEach((src) => URL.revokeObjectURL(src)),
    [previews],
  );
  function removeExistingImage(id: string) {
    const nextRemoved = [...removedImageIds, id];
    setRemovedImageIds(nextRemoved);
    setSelected((prev) => {
      if (prev?.kind !== "existing" || prev.id !== id) return prev;
      const nextPrimary = (product?.images ?? []).find(
        (img) => img._id && img._id !== id && !nextRemoved.includes(img._id),
      );
      if (nextPrimary) return { kind: "existing", id: nextPrimary._id! };
      if (files.length) return { kind: "new", index: 0 };
      return null;
    });
  }
  function removeNewFile(index: number) {
    setFiles((prev) => prev.filter((_, i) => i !== index));
    setSelected((prev) => {
      if (prev?.kind !== "new") return prev;
      if (prev.index === index) {
        if (files.length > 1) return { kind: "new", index: 0 };
        const nextPrimary = visibleImages[0];
        return nextPrimary ? { kind: "existing", id: nextPrimary._id! } : null;
      }
      if (prev.index > index) return { kind: "new", index: prev.index - 1 };
      return prev;
    });
  }
  const fields: FieldSpec[] = [
    {
      name: "name",
      label: "اسم المنتج",
      required: true,
      value: product?.name,
    },
    {
      name: "modelCode",
      label: "رمز الموديل",
      required: true,
      value: product?.modelCode,
    },
    {
      name: "brand",
      label: "العلامة التجارية",
      value: product?.brand || "Skechers",
    },
    {
      name: "category",
      label: "الفئة",
      value: product?.category || "أحذية",
    },
    {
      name: "defaultSalePrice",
      label: "سعر البيع",
      type: "number",
      min: 0,
      step: 1,
      required: true,
      value: product?.defaultSalePrice ?? 0,
    },
    {
      name: "costPrice",
      label: "سعر التكلفة",
      type: "number",
      min: 0,
      step: 1,
      required: true,
      value: product?.costPrice ?? 0,
    },
    {
      name: "description",
      label: "الوصف",
      type: "textarea",
      value: product?.description,
    },
  ];
  const thumbClass =
    "image-manager-thumb relative w-[90px] h-[90px] shrink-0 rounded-[8px] overflow-hidden [border:1px_solid_var(--border)] bg-[#f6f9f7] [&>img]:w-full [&>img]:h-full [&>img]:object-cover [&_.btn]:absolute [&_.btn]:bottom-[4px] [&_.btn]:start-[4px] [&_.btn]:end-[4px] [&_.btn]:text-[9px] [&_.btn]:min-h-[22px] [&_.btn]:[padding:2px_4px] [&_.badge]:absolute [&_.badge]:bottom-[4px] [&_.badge]:start-[4px] [&_.badge]:end-[4px] [&_.badge]:justify-center [&_.badge]:text-[9px]";
  const removeBtnClass =
    "image-remove-btn absolute top-[4px] end-[4px] flex items-center justify-center w-[20px] h-[20px] rounded-full bg-white/90 text-[#5c6b68] [border:1px_solid_var(--border)] [&:hover]:bg-[#fff0ef] [&:hover]:text-[#af433a] z-[1]";
  return (
    <FieldsForm
      fields={fields}
      submit={product ? "حفظ المنتج" : "إنشاء منتج"}
      onSubmit={async (data) => {
        data.delete("images");
        for (const file of files) data.append("images", file);
        await api(product ? `/products/${product._id}` : "/products", {
          method: product ? "PATCH" : "POST",
          body: data,
        });
        for (const id of removedImageIds)
          await api(`/products/${product!._id}/images/${id}`, {
            method: "DELETE",
          });
        done();
      }}
    >
      {selected?.kind === "existing" && (
        <input type="hidden" name="primaryImageId" value={selected.id} />
      )}
      {selected?.kind === "new" && (
        <input type="hidden" name="primaryImageIndex" value={selected.index} />
      )}
      <label
        className={
          "field flex flex-col gap-[7px] min-w-0 [&>span]:text-[11px] [&>span]:font-[550] [&>span]:text-[#607c7e]"
        }
      >
        <span>الصور</span>
        {visibleImages.length || previews.length ? (
          <div
            className={"image-manager-grid flex gap-[10px] flex-wrap mb-[4px]"}
          >
            {visibleImages.map((img) => (
              <div className={thumbClass} key={img._id}>
                <img src={img.url} alt="" />
                <button
                  type="button"
                  aria-label="إزالة الصورة"
                  className={removeBtnClass}
                  onClick={() => removeExistingImage(img._id!)}
                >
                  <X size={12} />
                </button>
                {selected?.kind === "existing" && selected.id === img._id ? (
                  <Badge>الصورة الرئيسية</Badge>
                ) : (
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() =>
                      setSelected({ kind: "existing", id: img._id! })
                    }
                  >
                    تعيين كرئيسية
                  </Button>
                )}
              </div>
            ))}
            {previews.map((src, i) => (
              <div className={thumbClass} key={src}>
                <img src={src} alt="" />
                <button
                  type="button"
                  aria-label="إزالة الصورة"
                  className={removeBtnClass}
                  onClick={() => removeNewFile(i)}
                >
                  <X size={12} />
                </button>
                {selected?.kind === "new" && selected.index === i ? (
                  <Badge>الصورة الرئيسية</Badge>
                ) : (
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => setSelected({ kind: "new", index: i })}
                  >
                    تعيين كرئيسية
                  </Button>
                )}
              </div>
            ))}
          </div>
        ) : null}
        <input
          dir="ltr"
          type="file"
          name="images"
          multiple
          accept="image/jpeg,image/png,image/webp"
          onChange={(e) => {
            const list = Array.from(e.target.files ?? []);
            if (!list.length) return;
            const startIndex = files.length;
            setFiles((prev) => [...prev, ...list]);
            setSelected((prev) => prev ?? { kind: "new", index: startIndex });
            e.target.value = "";
          }}
        />
        <small className={"muted text-muted-foreground font-normal"}>
          JPEG أو PNG أو WebP. تُحفظ الصور الحالية. اختر صورة واحدة لتكون الصورة
          الرئيسية المعروضة على بطاقة المنتج.
        </small>
      </label>
    </FieldsForm>
  );
}
const fieldClass =
  "field flex flex-col gap-[7px] min-w-0 [&>span]:text-[11px] [&>span]:font-[550] [&>span]:text-[#607c7e] [&_select]:w-full [&_small]:text-[10px]";
function VariantImagePicker({
  images,
  value,
  onChange,
}: {
  images: Product["images"];
  value: string | null;
  onChange: (imageId: string | null) => void;
}) {
  const [open, setOpen] = useState(!value);
  const selected = images.find((img) => img._id === value);
  if (!images.length) {
    return (
      <div className={fieldClass}>
        <span>صورة الصنف</span>
        <small
          className={
            "muted text-muted-foreground font-normal flex items-center gap-[6px]"
          }
        >
          <ImageOff size={14} />
          لا توجد صور مرفوعة لهذا المنتج بعد.
        </small>
      </div>
    );
  }
  return (
    <div className={fieldClass}>
      <span>صورة الصنف</span>
      {selected && !open && (
        <div
          className={
            "flex items-center gap-[10px] [border:1px_solid_var(--border)] rounded-[8px] [padding:8px]"
          }
        >
          <img
            src={selected.url}
            alt=""
            className={"w-[48px] h-[48px] rounded-[6px] object-cover shrink-0"}
          />
          <small className={"flex-1 min-w-0 text-[#8ca09a] text-[10px]"}>
            الصورة المختارة
          </small>
          <Button type="button" variant="ghost" onClick={() => setOpen(true)}>
            تغيير الصورة
          </Button>
          <Button type="button" variant="ghost" onClick={() => onChange(null)}>
            إزالة تحديد الصورة
          </Button>
        </div>
      )}
      {open && (
        <>
          <small className={"muted text-muted-foreground font-normal"}>
            اختر صورة من صور المنتج
          </small>
          <div className={"flex gap-[8px] flex-wrap"}>
            {images.map((img) => (
              <button
                type="button"
                key={img._id}
                onClick={() => {
                  onChange(img._id === value ? null : (img._id ?? null));
                  setOpen(false);
                }}
                aria-label="اختيار صورة الصنف"
                className={cn(
                  "relative w-[56px] h-[56px] shrink-0 rounded-[8px] overflow-hidden [border:2px_solid_var(--border)] [&>img]:w-full [&>img]:h-full [&>img]:object-cover",
                  img._id === value && "!border-primary",
                )}
              >
                <img src={img.url} alt="" />
                {img._id === value && (
                  <span
                    className={
                      "absolute top-[2px] end-[2px] flex items-center justify-center w-[16px] h-[16px] rounded-full bg-primary text-white"
                    }
                  >
                    <Check size={11} />
                  </span>
                )}
              </button>
            ))}
          </div>
          {selected && (
            <Button
              type="button"
              variant="ghost"
              onClick={() => setOpen(false)}
            >
              إلغاء
            </Button>
          )}
        </>
      )}
    </div>
  );
}
function BulkVariantForm({
  product,
  existingVariants,
  done,
}: {
  product: Product;
  existingVariants: Variant[];
  done: () => void;
}) {
  const [color, setColor] = useState("");
  const [imageId, setImageId] = useState<string | null>(null);
  const [rows, setRows] = useState<
    {
      id: string;
      size: number;
      quantity: number;
      incomingQuantity: number;
      estimatedArrivalDate: string;
      incomingNotes: string;
    }[]
  >([
    {
      id: crypto.randomUUID(),
      size: sizes[0],
      quantity: 0,
      incomingQuantity: 0,
      estimatedArrivalDate: "",
      incomingNotes: "",
    },
  ]);
  const registeredSizes = useMemo(
    () =>
      new Set(
        existingVariants
          .filter((v) => v.color.trim() === color.trim())
          .map((v) => v.size),
      ),
    [existingVariants, color],
  );
  const total = rows.reduce((sum, r) => sum + r.quantity, 0);
  const totalIncoming = rows.reduce((sum, r) => sum + r.incomingQuantity, 0);
  function addRow() {
    const used = new Set(rows.map((r) => r.size));
    const next =
      sizes.find((s) => !used.has(s) && !registeredSizes.has(s)) ??
      sizes.find((s) => !used.has(s));
    if (next === undefined) return;
    setRows((prev) => [
      ...prev,
      {
        id: crypto.randomUUID(),
        size: next,
        quantity: 0,
        incomingQuantity: 0,
        estimatedArrivalDate: "",
        incomingNotes: "",
      },
    ]);
  }
  function removeRow(id: string) {
    setRows((prev) => prev.filter((r) => r.id !== id));
  }
  function updateRow(
    id: string,
    patch: Partial<{
      size: number;
      quantity: number;
      incomingQuantity: number;
      estimatedArrivalDate: string;
      incomingNotes: string;
    }>,
  ) {
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  }
  return (
    <FieldsForm
      fields={[]}
      submit="حفظ الأصناف"
      onSubmit={async () => {
        const trimmedColor = color.trim();
        if (!trimmedColor) throw new Error("اللون مطلوب");
        if (!rows.length) throw new Error("يجب إضافة مقاس واحد على الأقل");
        const seen = new Set<number>();
        for (const row of rows) {
          if (seen.has(row.size))
            throw new Error("لا يمكن اختيار نفس المقاس أكثر من مرة في النموذج");
          seen.add(row.size);
          if (registeredSizes.has(row.size))
            throw new Error(`المقاس ${row.size} مسجَّل بالفعل لهذا اللون`);
          if (row.incomingQuantity > 0 && !row.estimatedArrivalDate)
            throw new Error(
              `تاريخ الوصول المتوقع مطلوب للمقاس ${row.size} لوجود كمية قادمة`,
            );
        }
        await api("/product-variants/bulk", {
          method: "POST",
          body: {
            product: product._id,
            color: trimmedColor,
            imageId,
            sizes: rows.map((r) => ({
              size: r.size,
              quantity: r.quantity,
              incomingQuantity: r.incomingQuantity,
              ...(r.incomingQuantity > 0 && {
                estimatedArrivalDate: r.estimatedArrivalDate,
              }),
              incomingNotes: r.incomingNotes,
            })),
          },
        });
        done();
      }}
    >
      <label className={fieldClass}>
        <span>اللون *</span>
        <input
          dir="auto"
          value={color}
          onChange={(e) => setColor(e.target.value)}
          required
        />
      </label>
      <VariantImagePicker
        images={product.images}
        value={imageId}
        onChange={setImageId}
      />
      <div className={"variant-rows flex flex-col gap-[14px]"}>
        {rows.map((row, i) => {
          const conflictsWithRow = rows.some(
            (r) => r.id !== row.id && r.size === row.size,
          );
          const alreadyRegistered = registeredSizes.has(row.size);
          return (
            <div key={row.id}>
              <div
                className={
                  "variant-row grid [grid-template-columns:110px_1fr_40px] items-end gap-[12px] [&_input]:w-full"
                }
              >
                <label className={fieldClass}>
                  <span>المقاس {i + 1}</span>
                  <select
                    dir="ltr"
                    aria-label={`المقاس ${i + 1}`}
                    value={row.size}
                    onChange={(e) =>
                      updateRow(row.id, { size: Number(e.target.value) })
                    }
                  >
                    {sizes.map((s) => {
                      const takenElsewhere = rows.some(
                        (r) => r.id !== row.id && r.size === s,
                      );
                      const registered = registeredSizes.has(s);
                      return (
                        <option
                          key={s}
                          value={s}
                          disabled={
                            (takenElsewhere || registered) && s !== row.size
                          }
                        >
                          {s}
                          {registered ? " (مسجَّل)" : ""}
                        </option>
                      );
                    })}
                  </select>
                </label>
                <label className={fieldClass}>
                  <span>الكمية</span>
                  <input
                    dir="ltr"
                    type="number"
                    min={0}
                    step={1}
                    aria-label={`الكمية ${i + 1}`}
                    value={row.quantity}
                    onChange={(e) =>
                      updateRow(row.id, {
                        quantity: Math.max(
                          0,
                          Math.trunc(Number(e.target.value) || 0),
                        ),
                      })
                    }
                  />
                </label>
                <Button
                  type="button"
                  variant="ghost"
                  aria-label={`إزالة المقاس ${row.size}`}
                  onClick={() => removeRow(row.id)}
                  disabled={rows.length === 1}
                >
                  <Trash2 size={17} />
                </Button>
              </div>
              {(conflictsWithRow || alreadyRegistered) && (
                <small className={"text-[#af433a] block mt-[4px]"}>
                  {alreadyRegistered
                    ? "هذا المقاس مسجَّل بالفعل لهذا اللون"
                    : "تم اختيار هذا المقاس بالفعل في صف آخر"}
                </small>
              )}
              <div
                className={
                  "incoming-row grid [grid-template-columns:1fr_1fr_1fr] items-end gap-[12px] mt-[9px] [&_input]:w-full max-[768px]:[grid-template-columns:1fr_1fr]"
                }
              >
                <label className={fieldClass}>
                  <span>
                    <Truck size={11} className={"inline-block me-[3px]"} />
                    كمية قادمة
                  </span>
                  <input
                    dir="ltr"
                    type="number"
                    min={0}
                    step={1}
                    aria-label={`كمية قادمة ${i + 1}`}
                    value={row.incomingQuantity}
                    onChange={(e) =>
                      updateRow(row.id, {
                        incomingQuantity: Math.max(
                          0,
                          Math.trunc(Number(e.target.value) || 0),
                        ),
                      })
                    }
                  />
                </label>
                <label className={fieldClass}>
                  <span>تاريخ الوصول المتوقع</span>
                  <input
                    dir="ltr"
                    type="date"
                    aria-label={`تاريخ الوصول المتوقع ${i + 1}`}
                    required={row.incomingQuantity > 0}
                    value={row.estimatedArrivalDate}
                    onChange={(e) =>
                      updateRow(row.id, { estimatedArrivalDate: e.target.value })
                    }
                  />
                </label>
                <label className={cn(fieldClass, "max-[768px]:col-span-2")}>
                  <span>ملاحظات الشحنة (اختياري)</span>
                  <input
                    dir="auto"
                    aria-label={`ملاحظات الشحنة ${i + 1}`}
                    value={row.incomingNotes}
                    onChange={(e) =>
                      updateRow(row.id, { incomingNotes: e.target.value })
                    }
                  />
                </label>
              </div>
            </div>
          );
        })}
      </div>
      <Button
        type="button"
        variant="secondary"
        onClick={addRow}
        disabled={rows.length >= sizes.length}
      >
        <Plus size={16} />
        إضافة قياس
      </Button>
      <div
        className={
          "total-row flex items-center justify-between gap-[15px] text-[12px] text-[#6f8586] [border-top:1px_solid_var(--border)] pt-[12px] [&>p]:flex [&>p]:items-center [&>p]:gap-[8px] [&_strong]:text-[16px] [&_strong]:text-[#234d4d]"
        }
      >
        <p>
          <span>الكمية الحالية الإجمالية</span>
          <strong>{total}</strong>
        </p>
        <p>
          <Truck size={14} className={"text-[#2f6fb0]"} />
          <span>الكمية القادمة الإجمالية</span>
          <strong>{totalIncoming}</strong>
        </p>
      </div>
    </FieldsForm>
  );
}
// Matches the low-stock threshold already hardcoded for the same meaning in
// Inventory.tsx, the variants table below and Overview.tsx's dashboard card -
// there is no shared config to import, so this stays in sync with "5" by
// convention rather than by reference.
const LOW_STOCK_THRESHOLD = 5;
// Decorative only: reuses the sku color-code mapping (same codes the Backend
// encodes into every SKU) so a swatch dot tends to match the real color
// without maintaining a second name->color table. Unmapped/custom color
// names safely fall back to a neutral dot.
const SWATCH_HEX: Record<string, string> = {
  BLK: "#1f2328",
  WHT: "#f2f4f3",
  BLU: "#2563eb",
  RED: "#dc2626",
  GRN: "#16a34a",
  YLW: "#eab308",
  ORG: "#ea580c",
  PPL: "#8062a7",
  PNK: "#ec4899",
  BRN: "#7c4a2d",
  GRY: "#6b7280",
  BEG: "#d8c3a5",
  NVY: "#1e3a5f",
  GLD: "#b8860b",
  SLV: "#9ca3af",
  MRN: "#7f1d1d",
  TAN: "#d2b48c",
  OLV: "#6b7a3a",
  CRM: "#f5ead6",
  TRQ: "#14b8a6",
  MLT: "#9aa5a3",
};
const swatchFor = (color: string) =>
  SWATCH_HEX[colorCodePreview(color)] || "#c7d2d1";
const tileClass =
  "[border:1px_solid_var(--border)] bg-[#f9fbfb] rounded-[8px] [padding:11px_12px] flex flex-col gap-[4px] [&>span]:text-[10px] [&>span]:text-[#748789] [&>strong]:text-[18px] [&>strong]:font-semibold [&>strong]:tracking-[-.4px] [&>strong]:text-[#234d4d]";
const tileGridClass = "grid grid-cols-2 gap-[9px] mt-[14px]";
function Chip({
  label,
  value,
  fg,
  bg,
}: {
  label: string;
  value: number;
  fg: string;
  bg: string;
}) {
  return (
    <span
      className={
        "inline-flex items-center gap-[6px] rounded-[6px] [padding:5px_9px] text-[10px] font-semibold whitespace-nowrap"
      }
      style={{ color: fg, background: bg }}
    >
      {label} · {value}
    </span>
  );
}
function ProductSummaryPanel({
  product,
  variants,
  role,
}: {
  product: Product;
  variants: Variant[];
  role?: Role;
}) {
  const canViewFinancials = admin(role);
  const activeVariants = useMemo(
    () => variants.filter((v) => v.isActive),
    [variants],
  );
  const archivedVariants = useMemo(
    () => variants.filter((v) => !v.isActive),
    [variants],
  );
  const productMetrics = useMemo(
    () => ({
      totalColors: new Set(variants.map((v) => v.color.trim())).size,
      totalSizes: new Set(variants.map((v) => v.size)).size,
      totalVariants: variants.length,
      active: activeVariants.length,
      archived: archivedVariants.length,
    }),
    [variants, activeVariants, archivedVariants],
  );
  const inventoryMetrics = useMemo(() => {
    let stock = 0,
      reserved = 0,
      inStock = 0,
      lowStock = 0,
      outOfStock = 0,
      fullyReserved = 0;
    for (const v of activeVariants) {
      stock += v.stockQuantity;
      reserved += v.reservedQuantity;
      const avail = v.stockQuantity - v.reservedQuantity;
      if (v.stockQuantity === 0) outOfStock++;
      else if (avail === 0) fullyReserved++;
      else if (avail <= LOW_STOCK_THRESHOLD) lowStock++;
      else inStock++;
    }
    const archivedStock = archivedVariants.reduce(
      (sum, v) => sum + v.stockQuantity,
      0,
    );
    return {
      totalStock: stock,
      totalReserved: reserved,
      totalAvailable: stock - reserved,
      inStock,
      lowStock,
      outOfStock,
      fullyReserved,
      archivedStock,
    };
  }, [activeVariants, archivedVariants]);
  // Section 8/10 - sums figures the Backend already computed per variant
  // (never a second, independent calculation of incoming/pre-reserved
  // quantities themselves) - same pattern as inventoryMetrics above, which
  // has always summed stockQuantity/reservedQuantity this way.
  const incomingMetrics = useMemo(() => {
    let incoming = 0,
      preReserved = 0,
      availableForPreOrder = 0,
      overdueBatches = 0,
      batchCount = 0;
    let nearestArrival: string | null = null;
    for (const v of activeVariants) {
      incoming += v.incomingQuantity ?? 0;
      preReserved += v.preReservedQuantity ?? 0;
      availableForPreOrder += v.availableForPreOrder ?? 0;
      overdueBatches += v.overdueIncomingBatches ?? 0;
      batchCount += v.incomingBatchCount ?? 0;
      if (
        v.nearestEstimatedArrivalDate &&
        (!nearestArrival || v.nearestEstimatedArrivalDate < nearestArrival)
      )
        nearestArrival = v.nearestEstimatedArrivalDate;
    }
    const costPrice = product.costPrice ?? 0;
    const salePrice = product.defaultSalePrice ?? 0;
    return {
      totalIncoming: incoming,
      totalPreReserved: preReserved,
      totalAvailableForPreOrder: availableForPreOrder,
      overdueBatches,
      batchCount,
      nearestArrival,
      expectedCostValue: incoming * costPrice,
      expectedRetailValue: incoming * salePrice,
      expectedGrossProfit: incoming * (salePrice - costPrice),
    };
  }, [activeVariants, product.costPrice, product.defaultSalePrice]);
  const financials = useMemo(() => {
    const costPrice = product.costPrice ?? 0;
    const salePrice = product.defaultSalePrice ?? 0;
    let totalCostValue = 0,
      totalRetailValue = 0,
      availableCostValue = 0,
      availableRetailValue = 0,
      reservedRetailValue = 0;
    for (const v of activeVariants) {
      const avail = v.stockQuantity - v.reservedQuantity;
      totalCostValue += v.stockQuantity * costPrice;
      totalRetailValue += v.stockQuantity * salePrice;
      availableCostValue += avail * costPrice;
      availableRetailValue += avail * salePrice;
      reservedRetailValue += v.reservedQuantity * salePrice;
    }
    const expectedGrossProfit = totalRetailValue - totalCostValue;
    const grossProfitMargin =
      totalRetailValue > 0 ? (expectedGrossProfit / totalRetailValue) * 100 : 0;
    const expectedAvailableProfit = availableRetailValue - availableCostValue;
    return {
      totalCostValue,
      totalRetailValue,
      expectedGrossProfit,
      grossProfitMargin,
      availableCostValue,
      availableRetailValue,
      reservedRetailValue,
      expectedAvailableProfit,
    };
  }, [activeVariants, product.costPrice, product.defaultSalePrice]);
  const colorDistribution = useMemo(() => {
    const map = new Map<
      string,
      { color: string; variants: number; stock: number; reserved: number }
    >();
    for (const v of activeVariants) {
      const key = v.color.trim();
      const entry = map.get(key) ?? {
        color: key,
        variants: 0,
        stock: 0,
        reserved: 0,
      };
      entry.variants += 1;
      entry.stock += v.stockQuantity;
      entry.reserved += v.reservedQuantity;
      map.set(key, entry);
    }
    const totalStock = inventoryMetrics.totalStock;
    return [...map.values()]
      .map((e) => ({
        ...e,
        available: e.stock - e.reserved,
        percent: totalStock > 0 ? (e.stock / totalStock) * 100 : 0,
      }))
      .sort((a, b) => b.stock - a.stock);
  }, [activeVariants, inventoryMetrics.totalStock]);
  const sizeDistribution = useMemo(() => {
    const map = new Map<
      number,
      { size: number; stock: number; reserved: number }
    >();
    for (const v of activeVariants) {
      const entry = map.get(v.size) ?? { size: v.size, stock: 0, reserved: 0 };
      entry.stock += v.stockQuantity;
      entry.reserved += v.reservedQuantity;
      map.set(v.size, entry);
    }
    return [...map.values()]
      .map((e) => ({ ...e, available: e.stock - e.reserved }))
      .sort((a, b) => a.size - b.size);
  }, [activeVariants]);
  const activeVariantIds = useMemo(
    () => activeVariants.map((v) => v._id).sort(),
    [activeVariants],
  );
  const lastMovement = useQuery({
    queryKey: ["movements", "latest", product._id, activeVariantIds],
    queryFn: () =>
      api<{ transactions: { createdAt: string }[] }>(
        `/inventory/transactions?limit=1${activeVariantIds.map((vid) => `&variant=${vid}`).join("")}`,
      ),
    enabled: activeVariantIds.length > 0,
  });
  if (!variants.length) {
    return (
      <section className={PANEL_PADDED_CLASS}>
        <h2>ملخص المنتج</h2>
        <Empty
          title="لا توجد أصناف بعد"
          description="أضف صنفًا لعرض ملخص المخزون والملخص المالي."
        />
      </section>
    );
  }
  return (
    <>
      <section className={PANEL_PADDED_CLASS}>
        <h2>ملخص المنتج</h2>
        <div className={tileGridClass}>
          <div className={tileClass}>
            <span>عدد الألوان</span>
            <strong>{productMetrics.totalColors}</strong>
          </div>
          <div className={tileClass}>
            <span>عدد القياسات</span>
            <strong>{productMetrics.totalSizes}</strong>
          </div>
          <div className={tileClass}>
            <span>عدد الأصناف</span>
            <strong>{productMetrics.totalVariants}</strong>
          </div>
          <div className={tileClass}>
            <span>أصناف نشطة</span>
            <strong>{productMetrics.active}</strong>
          </div>
          <div className={tileClass}>
            <span>أصناف مؤرشفة</span>
            <strong>{productMetrics.archived}</strong>
          </div>
        </div>
      </section>
      <section className={PANEL_PADDED_CLASS}>
        <h2>
          <Boxes size={17} />
          ملخص المخزون
        </h2>
        <div className={tileGridClass}>
          <div className={tileClass}>
            <span>إجمالي الكمية</span>
            <strong>{inventoryMetrics.totalStock}</strong>
          </div>
          <div className={tileClass}>
            <span>الكمية المحجوزة</span>
            <strong>{inventoryMetrics.totalReserved}</strong>
          </div>
          <div className={cn(tileClass, "col-span-2")}>
            <span>الكمية المتاحة</span>
            <strong>{inventoryMetrics.totalAvailable}</strong>
          </div>
        </div>
        <div className={"flex flex-wrap gap-[7px] mt-[13px]"}>
          <Chip
            label="متوفر"
            value={inventoryMetrics.inStock}
            fg="#288475"
            bg="#eaf6f0"
          />
          <Chip
            label="منخفض"
            value={inventoryMetrics.lowStock}
            fg="#af8131"
            bg="#fff6e3"
          />
          <Chip
            label="نافد"
            value={inventoryMetrics.outOfStock}
            fg="#ac5a58"
            bg="#fceeed"
          />
          <Chip
            label="محجوز بالكامل"
            value={inventoryMetrics.fullyReserved}
            fg="#8062a7"
            bg="#f3effb"
          />
        </div>
        {inventoryMetrics.archivedStock > 0 && (
          <p
            className={
              "muted text-muted-foreground font-normal text-[10px] mt-[10px]"
            }
          >
            + {inventoryMetrics.archivedStock} وحدة ضمن أصناف مؤرشفة (لأغراض
            التسوية فقط، غير مُدرجة أعلاه).
          </p>
        )}
        <p
          className={
            "flex items-center gap-[6px] text-[10px] text-[#8ca09a] mt-[11px]"
          }
        >
          <Clock size={13} />
          آخر حركة مخزنية:{" "}
          {lastMovement.isPending
            ? "…"
            : lastMovement.error
              ? "تعذّر الجلب"
              : lastMovement.data?.data.transactions[0]
                ? date(lastMovement.data.data.transactions[0].createdAt)
                : "لا توجد حركات بعد"}
        </p>
      </section>
      <section className={PANEL_PADDED_CLASS}>
        <h2>
          <Truck size={17} />
          المخزون القادم
        </h2>
        <div className={tileGridClass}>
          <div className={tileClass}>
            <span>قيد الوصول</span>
            <strong>{incomingMetrics.totalIncoming}</strong>
          </div>
          <div className={tileClass}>
            <span>محجوز مسبقًا</span>
            <strong>{incomingMetrics.totalPreReserved}</strong>
          </div>
          <div className={cn(tileClass, "col-span-2")}>
            <span>متاح للحجز المسبق</span>
            <strong>{incomingMetrics.totalAvailableForPreOrder}</strong>
          </div>
        </div>
        <div className={"flex flex-wrap gap-[7px] mt-[13px]"}>
          <Chip
            label="عدد الدفعات"
            value={incomingMetrics.batchCount}
            fg="#2f6fb0"
            bg="#eaf2fb"
          />
          {incomingMetrics.overdueBatches > 0 && (
            <Chip
              label="دفعات متأخرة"
              value={incomingMetrics.overdueBatches}
              fg="#af433a"
              bg="#fff0ef"
            />
          )}
        </div>
        <p
          className={
            "flex items-center gap-[6px] text-[10px] text-[#8ca09a] mt-[11px]"
          }
        >
          <Clock size={13} />
          أقرب موعد وصول:{" "}
          {incomingMetrics.nearestArrival
            ? date(incomingMetrics.nearestArrival)
            : "لا توجد دفعات نشطة"}
        </p>
        {canViewFinancials && incomingMetrics.totalIncoming > 0 && (
          <div
            className={cn(tileGridClass, "mt-[14px] [border-top:1px_solid_#eff3f1] pt-[14px]")}
          >
            <div className={tileClass}>
              <span>تكلفة البضاعة القادمة</span>
              <strong>{money(incomingMetrics.expectedCostValue)}</strong>
            </div>
            <div className={tileClass}>
              <span>قيمة بيع البضاعة القادمة</span>
              <strong>{money(incomingMetrics.expectedRetailValue)}</strong>
            </div>
            <div className={cn(tileClass, "col-span-2")}>
              <span>الربح المتوقع من البضاعة القادمة</span>
              <strong>{money(incomingMetrics.expectedGrossProfit)}</strong>
            </div>
          </div>
        )}
      </section>
      {canViewFinancials && (
        <section className={PANEL_PADDED_CLASS}>
          <h2>
            <Wallet size={17} />
            الملخص المالي
          </h2>
          <small
            className={"muted text-muted-foreground font-normal block mb-[4px]"}
          >
            تقديرات مبنية على سعري التكلفة والبيع الحاليين، وليست إيرادات أو
            أرباحًا فعلية محققة.
          </small>
          <div className={tileGridClass}>
            <div className={tileClass}>
              <span>إجمالي قيمة التكلفة</span>
              <strong>{money(financials.totalCostValue)}</strong>
            </div>
            <div className={tileClass}>
              <span>إجمالي قيمة البيع</span>
              <strong>{money(financials.totalRetailValue)}</strong>
            </div>
            <div className={tileClass}>
              <span>الربح الإجمالي المتوقع</span>
              <strong>{money(financials.expectedGrossProfit)}</strong>
            </div>
            <div className={tileClass}>
              <span>هامش الربح المتوقع</span>
              <strong>{financials.grossProfitMargin.toFixed(1)}%</strong>
            </div>
            <div className={tileClass}>
              <span>قيمة المخزون المتاح</span>
              <strong>{money(financials.availableRetailValue)}</strong>
            </div>
            <div className={tileClass}>
              <span>قيمة المخزون المحجوز</span>
              <strong>{money(financials.reservedRetailValue)}</strong>
            </div>
            <div className={cn(tileClass, "col-span-2")}>
              <span>الربح المتوقع من المتاح</span>
              <strong>{money(financials.expectedAvailableProfit)}</strong>
            </div>
          </div>
        </section>
      )}
      <details
        className={
          "panel bg-white [border:1px_solid_var(--border)] rounded-[11px] overflow-hidden min-w-0 mb-[22px] [&[open]_summary]:[border-bottom:1px_solid_var(--border)] max-[768px]:mb-[18px]"
        }
      >
        <summary
          className={
            "[padding:18px_21px] cursor-pointer text-[14px] font-[600] text-[#234d4d] [list-style:none] [&::-webkit-details-marker]:hidden"
          }
        >
          توزيع المخزون حسب اللون
        </summary>
        <div className={"flex flex-col gap-[14px] [padding:18px_21px]"}>
          {colorDistribution.map((c) => (
            <div key={c.color}>
              <div
                className={
                  "flex items-center justify-between gap-[8px] text-[11px] text-[#44605e] mb-[6px]"
                }
              >
                <span className={"flex items-center gap-[7px]"}>
                  <span
                    aria-hidden="true"
                    className={
                      "inline-block w-[10px] h-[10px] rounded-full shrink-0 [border:1px_solid_#00000014]"
                    }
                    style={{ background: swatchFor(c.color) }}
                  />
                  {c.color}
                </span>
                <span className={"text-[#8ca09a]"}>{c.variants} صنف</span>
              </div>
              <div
                className={"h-[6px] rounded-full bg-[#eef2f1] overflow-hidden"}
              >
                <div
                  className={"h-full bg-primary rounded-full"}
                  style={{ width: `${Math.min(c.percent, 100)}%` }}
                />
              </div>
              <div
                className={
                  "flex justify-between gap-[8px] text-[10px] text-[#96a2a2] mt-[5px]"
                }
              >
                <span>كمية {c.stock}</span>
                <span>محجوز {c.reserved}</span>
                <span>متاح {c.available}</span>
              </div>
            </div>
          ))}
        </div>
      </details>
      <details
        className={
          "panel bg-white [border:1px_solid_var(--border)] rounded-[11px] overflow-hidden min-w-0 mb-[22px] [&[open]_summary]:[border-bottom:1px_solid_var(--border)] max-[768px]:mb-[18px]"
        }
      >
        <summary
          className={
            "[padding:18px_21px] cursor-pointer text-[14px] font-[600] text-[#234d4d] [list-style:none] [&::-webkit-details-marker]:hidden"
          }
        >
          توزيع المخزون حسب القياس
        </summary>
        <div className={"flex flex-col gap-[9px] [padding:18px_21px]"}>
          {sizeDistribution.map((s) => {
            const status =
              s.stock === 0
                ? { label: "نافد", fg: "#ac5a58", bg: "#fceeed" }
                : s.available === 0
                  ? { label: "محجوز", fg: "#8062a7", bg: "#f3effb" }
                  : s.available <= LOW_STOCK_THRESHOLD
                    ? { label: "منخفض", fg: "#af8131", bg: "#fff6e3" }
                    : { label: "متوفر", fg: "#288475", bg: "#eaf6f0" };
            return (
              <div
                key={s.size}
                className={
                  "flex items-center justify-between gap-[10px] text-[11px] [border-bottom:1px_solid_#f0f3f3] pb-[9px] [&:last-child]:border-b-0 [&:last-child]:pb-0"
                }
              >
                <strong className={"text-[#234d4d] font-semibold"}>
                  EU {s.size}
                </strong>
                <span className={"text-[#8ca09a] text-[10px]"}>
                  كمية {s.stock} · محجوز {s.reserved} · متاح {s.available}
                </span>
                <Chip
                  label={status.label}
                  value={s.available}
                  fg={status.fg}
                  bg={status.bg}
                />
              </div>
            );
          })}
        </div>
      </details>
    </>
  );
}
// ==================== Stock Status Badge (Product Cards) ====================
// The border color alone never communicates status on its own - this badge
// always renders alongside it, spelling the same status out in Arabic.
function StockStatusBadge({
  availableQuantity,
  incomingQuantity,
}: {
  availableQuantity: number;
  incomingQuantity: number;
}) {
  const level = stockStatusLevel(availableQuantity, incomingQuantity);
  const colors = STOCK_STATUS_COLORS[level];
  return (
    <span
      className={
        "stock-status-badge inline-flex items-center gap-[4px] rounded-[5px] [padding:3px_8px] text-[9.5px] font-semibold whitespace-nowrap"
      }
      style={{ color: colors.badgeFg, background: colors.badgeBg }}
    >
      {STOCK_STATUS_LABELS[level]}
    </span>
  );
}
const cardMetricClass =
  "flex flex-col gap-[2px] [&>span]:text-[9px] [&>span]:text-[#8ca09a] [&>strong]:text-[13px] [&>strong]:font-semibold [&>strong]:text-[#234d4d]";
function CardMetric({
  label,
  value,
  accent,
}: {
  label: string;
  value: string | number;
  accent?: string;
}) {
  return (
    <div className={cardMetricClass}>
      <span>{label}</span>
      <strong style={accent ? { color: accent } : undefined}>{value}</strong>
    </div>
  );
}
export function Products() {
  const { user } = useAuth(),
    cache = useQueryClient();
  const [params, setParams] = useSearchParams(),
    [open, setOpen] = useState(false);
  const page = Number(params.get("page")) || 1,
    search = params.get("search") || "",
    active = params.get("isActive") || "true";
  const result = useQuery({
    queryKey: ["products", page, search, active],
    queryFn: () =>
      api<{ products: Product[] }>(
        `/products${query({ page, search, isActive: active, limit: 12 })}`,
      ),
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
        title="المجموعة"
        description="منتجاتك، بأدق التفاصيل."
        action={
          admin(user?.role) && (
            <Button onClick={() => setOpen(true)}>
              <Plus size={17} />
              إضافة منتج
            </Button>
          )
        }
      />
      <div
        className={
          "catalog-toolbar flex justify-between gap-[20px] mb-[25px] max-[768px]:flex-col max-[768px]:gap-[12px] max-[768px]:mb-[20px]"
        }
      >
        <label
          className={
            "search-field relative max-w-[400px] w-full [&_svg]:absolute [&_svg]:start-[13px] [&_svg]:top-[13px] [&_svg]:text-[#95aaa7] [&_input]:ps-[41px] [&_input]:text-[12px] max-[768px]:max-w-none"
          }
        >
          <Search size={18} />
          <input
            aria-label="البحث في المنتجات"
            placeholder="ابحث عن منتج أو رمز موديل…"
            value={search}
            onChange={(e) => set("search", e.target.value)}
          />
        </label>
        <select
          aria-label="حالة المنتج"
          value={active}
          onChange={(e) => set("isActive", e.target.value)}
        >
          <option value="true">المجموعة النشطة</option>
          <option value="false">المنتجات المؤرشفة</option>
        </select>
      </div>
      {result.isPending ? (
        <Loading />
      ) : result.error ? (
        <ErrorBox error={result.error} retry={() => void result.refetch()} />
      ) : (
        <>
          {!result.data.data.products.length ? (
            <Empty title="لم يتم العثور على منتجات" />
          ) : (
            <div
              className={
                "product-grid grid grid-cols-[repeat(3,_minmax(0,_1fr))] gap-[24px] mb-[22px] min-[768px]:max-[1200px]:[grid-template-columns:1fr_1fr] min-[768px]:max-[1200px]:gap-[18px] max-[768px]:[grid-template-columns:1fr_1fr] max-[768px]:gap-[12px]"
              }
            >
              {result.data.data.products.map((p, i) => {
                const inv = p.inventorySummary;
                const totalStockQuantity = inv?.totalStockQuantity ?? 0;
                const totalReservedQuantity = inv?.totalReservedQuantity ?? 0;
                const totalAvailableQuantity = inv?.totalAvailableQuantity ?? 0;
                const totalIncomingQuantity = inv?.totalIncomingQuantity ?? 0;
                const stockColors =
                  STOCK_STATUS_COLORS[
                    stockStatusLevel(totalAvailableQuantity, totalIncomingQuantity)
                  ];
                // The aggregate purchase/retail/profit/margin block is a
                // unit - the Backend only ever sends all four together
                // (superadmin/manager) or none of them (every other role,
                // Sales Employees included). The per-unit defaultSalePrice
                // shown next to the product name is separate and always
                // present.
                const canViewFinancialSummary = inv?.totalRetailValue !== undefined;
                return (
                <Link
                  className={
                    "product-card bg-white rounded-[11px] overflow-hidden [border:1.5px_solid_var(--border)] [transition:box-shadow_.2s,_transform_.2s,_border-color_.2s] [&:hover]:[box-shadow:0_12px_28px_#345a4c0d] [&:hover]:[transform:translateY(-3px)]"
                  }
                  style={{ borderColor: stockColors.border }}
                  to={`/products/${p._id}`}
                  key={p._id}
                >
                  <div
                    className={
                      i % 3 === 1
                        ? "product-art bg-[#eff3ee] min-h-[210px] relative flex items-center justify-center text-[#99afa2] flex-col [&>img]:w-full [&>img]:h-[230px] [&>img]:object-cover [&>img]:object-center [&>img]:rounded-t-[11px] max-[768px]:min-h-[160px] max-[768px]:[&>img]:h-[160px] product-art-1 bg-[#edf1f3] text-[#9dadb7]"
                        : i % 3 === 2
                          ? "product-art bg-[#eff3ee] min-h-[210px] relative flex items-center justify-center text-[#99afa2] flex-col [&>img]:w-full [&>img]:h-[230px] [&>img]:object-cover [&>img]:object-center [&>img]:rounded-t-[11px] max-[768px]:min-h-[160px] max-[768px]:[&>img]:h-[160px] product-art-2 bg-[#f3f1e9] text-[#b1ad95]"
                          : "product-art bg-[#eff3ee] min-h-[210px] relative flex items-center justify-center text-[#99afa2] flex-col [&>img]:w-full [&>img]:h-[230px] [&>img]:object-cover [&>img]:object-center [&>img]:rounded-t-[11px] max-[768px]:min-h-[160px] max-[768px]:[&>img]:h-[160px]"
                    }
                  >
                    {primaryImage(p) ? (
                      <img src={primaryImage(p)!.url} alt={p.name} />
                    ) : (
                      <div
                        className={
                          "product-placeholder flex items-center justify-center flex-col gap-[16px] [&>span]:text-[12px] [&>span]:tracking-[4px] [&>span]:font-[300] max-[768px]:[&_svg]:h-[40px] max-[768px]:gap-[8px] max-[768px]:[&>span]:text-[9px] max-[768px]:[&>span]:tracking-[2px]"
                        }
                      >
                        <Package size={55} strokeWidth={1} />
                        <span>{p.modelCode}</span>
                      </div>
                    )}
                    <span
                      className={
                        "category-chip absolute start-[17px] top-[17px] bg-[#ffffffbb] [border:1px_solid_#ffffffee] [padding:5px_9px] rounded-[4px] text-[#6d8178] text-[9px] max-[768px]:start-[9px] max-[768px]:top-[9px] max-[768px]:[padding:4px_6px] max-[768px]:text-[8px]"
                      }
                    >
                      {p.category}
                    </span>
                    <span
                      className={
                        "product-arrow absolute end-[14px] bottom-[14px] flex items-center justify-center w-[30px] h-[30px] rounded-full bg-white text-[#698b7e] max-[768px]:w-[25px] max-[768px]:h-[25px] max-[768px]:end-[9px] max-[768px]:bottom-[9px] max-[768px]:[&_svg]:w-[16px]"
                      }
                    >
                      <ArrowUpRight size={20} />
                    </span>
                  </div>
                  <div
                    className={
                      "product-card-body [padding:18px] max-[768px]:[padding:13px]"
                    }
                  >
                    <div
                      className={
                        "flex items-center justify-between gap-[7px] mb-[4px]"
                      }
                    >
                      <small
                        className={
                          "text-[9px] text-[#8ca09a] tracking-[.5px] max-[768px]:text-[8px]"
                        }
                      >
                        {p.brand} / {p.modelCode}
                      </small>
                      <StockStatusBadge
                        availableQuantity={totalAvailableQuantity}
                        incomingQuantity={totalIncomingQuantity}
                      />
                    </div>
                    <div
                      className={
                        "flex items-center justify-between gap-[10px] [margin:7px_0_14px] max-[768px]:mb-[11px]"
                      }
                    >
                      <h3
                        className={
                          "text-[17px] tracking-[-.4px] truncate max-[768px]:text-[14px] max-[768px]:leading-[1.4]"
                        }
                      >
                        {p.name}
                      </h3>
                      <strong
                        className={
                          "text-[15px] font-semibold text-primary whitespace-nowrap shrink-0 max-[768px]:text-[13px]"
                        }
                      >
                        {money(p.defaultSalePrice)}
                      </strong>
                    </div>
                    <div
                      className={
                        "inventory-grid grid grid-cols-4 gap-[8px] [border-top:1px_solid_#eff3f1] pt-[13px] max-[768px]:grid-cols-2 max-[768px]:gap-y-[10px]"
                      }
                    >
                      <CardMetric
                        label="إجمالي الكمية"
                        value={totalStockQuantity}
                        accent="#234d4d"
                      />
                      <CardMetric label="المحجوز" value={totalReservedQuantity} />
                      <CardMetric
                        label="المتاح"
                        value={totalAvailableQuantity}
                        accent="#007478"
                      />
                      <CardMetric
                        label="قيد الوصول"
                        value={totalIncomingQuantity}
                        accent={totalIncomingQuantity > 0 ? "#8062a7" : undefined}
                      />
                    </div>
                    {canViewFinancialSummary && inv && (
                      <div
                        className={
                          "financial-section [border-top:1px_solid_#eff3f1] mt-[13px] pt-[13px] flex flex-col gap-[10px]"
                        }
                      >
                        <div className={"grid grid-cols-2 gap-[8px]"}>
                          <CardMetric
                            label="إجمالي قيمة الشراء"
                            value={money(inv.totalPurchaseValue!)}
                          />
                          <CardMetric
                            label="إجمالي قيمة البيع"
                            value={money(inv.totalRetailValue!)}
                          />
                        </div>
                        <div
                          className={
                            "profit-highlight flex items-center justify-between gap-[10px] bg-[#edf6f4] rounded-[8px] [padding:9px_11px]"
                          }
                        >
                          <span
                            className={
                              "flex items-center gap-[5px] text-[10px] font-semibold text-[#1d4a48]"
                            }
                          >
                            <TrendingUp size={13} /> الربح المتوقع
                          </span>
                          <strong
                            className={cn(
                              "text-[13px] font-semibold",
                              inv.expectedGrossProfit! < 0
                                ? "text-[#af433a]"
                                : "text-[#1f9d6c]",
                            )}
                          >
                            {money(inv.expectedGrossProfit!)}
                          </strong>
                        </div>
                        <div
                          className={
                            "flex items-center justify-between gap-[7px] text-[10px] text-[#8ca09a]"
                          }
                        >
                          <span className={"flex items-center gap-[4px]"}>
                            <Percent size={11} /> هامش الربح
                          </span>
                          <strong className={"text-[11px] text-[#51706e]"}>
                            {inv.grossProfitMargin}%
                          </strong>
                        </div>
                        <small className={"text-[8.5px] text-[#aab8b2] leading-[1.5]"}>
                          تقدير قبل تحقّق البيع الفعلي، وليس ربحًا محققًا.
                        </small>
                      </div>
                    )}
                  </div>
                </Link>
                );
              })}
            </div>
          )}
          <Pager
            pagination={result.data.pagination}
            page={page}
            onChange={(p) => set("page", String(p))}
          />
        </>
      )}
      <Modal title="إضافة منتج" open={open} onOpenChange={setOpen}>
        <ProductEditor
          done={() => {
            void cache.invalidateQueries({ queryKey: ["products"] });
            setOpen(false);
          }}
        />
      </Modal>
    </>
  );
}
export function ProductDetail() {
  const { id } = useParams(),
    { user } = useAuth(),
    cache = useQueryClient();
  const [modal, setModal] = useState(""),
    [variant, setVariant] = useState<Variant | null>(null),
    [imageId, setImageId] = useState(""),
    [colorValue, setColorValue] = useState(""),
    [sizeValue, setSizeValue] = useState("39"),
    [variantImageId, setVariantImageId] = useState<string | null>(null);
  const result = useQuery({
    queryKey: ["product", id],
    queryFn: () =>
      api<{ product: Product; variants: Variant[] }>(`/products/${id}`),
  });
  if (result.isPending) return <Loading />;
  if (result.error) return <ErrorBox error={result.error} />;
  const { product: p, variants } = result.data.data;
  const done = () => {
    void cache.invalidateQueries({ queryKey: ["product", id] });
    void cache.invalidateQueries({ queryKey: ["products"] });
    void cache.invalidateQueries({ queryKey: ["variants", id] });
    void cache.invalidateQueries({ queryKey: ["inventory"] });
    void cache.invalidateQueries({ queryKey: ["movements"] });
    void cache.invalidateQueries({ queryKey: ["overview"] });
    void cache.invalidateQueries({ queryKey: ["orders"] });
    void cache.invalidateQueries({ queryKey: ["order"] });
    setModal("");
    setVariant(null);
  };
  return (
    <>
      <Link
        className={
          "back-link inline-flex items-center gap-[8px] text-[#78928f] text-[11px] mb-[22px]"
        }
        to="/products"
      >
        <ArrowRight size={15} />
        العودة إلى المجموعة
      </Link>
      <PageTitle
        title={p.name}
        eyebrow={`${p.brand} / ${p.modelCode}`}
        description={p.category}
        action={
          admin(user?.role) && (
            <div
              className={
                "inline-actions flex gap-[5px] items-center flex-wrap [&_.btn]:text-[10px] [&_.btn]:min-h-[35px] max-[768px]:gap-[8px] max-[768px]:[&_.btn]:min-h-[42px]"
              }
            >
              <Button variant="secondary" onClick={() => setModal("archive")}>
                {p.isActive ? "أرشفة" : "استعادة"}
              </Button>
              <Button onClick={() => setModal("edit")}>تعديل المنتج</Button>
            </div>
          )
        }
      />
      <div
        className={
          "detail-grid grid [grid-template-columns:minmax(0,_1.8fr)_minmax(280px,_1fr)] gap-[24px] items-start [&>div]:min-w-0 [&>aside]:min-w-0 min-[768px]:max-[1200px]:grid-cols-[1fr] min-[768px]:max-[1200px]:[&>aside]:grid min-[768px]:max-[1200px]:[&>aside]:[grid-template-columns:1fr_1fr] min-[768px]:max-[1200px]:[&>aside]:gap-[20px] min-[768px]:max-[1200px]:[&>aside>.sticky-summary:only-child]:col-span-2 max-[768px]:grid-cols-[1fr] max-[768px]:gap-[0] max-[768px]:[&>aside]:min-w-0"
        }
      >
        <div>
          <section className={PANEL_PADDED_CLASS}>
            <div
              className={
                "product-gallery flex gap-[12px] overflow-auto mb-[25px] [&>div]:relative [&>div]:flex-1 [&>div]:min-w-[180px] [&_img]:w-full [&_img]:h-[230px] [&_img]:object-contain [&_img]:bg-[#f6f9f7] [&_img]:rounded-[8px] [&_.btn]:absolute [&_.btn]:top-[5px] [&_.btn]:end-[5px] [&_.btn]:bg-white [&_.badge]:absolute [&_.badge]:top-[5px] [&_.badge]:start-[5px] [&_.product-art]:min-h-[240px] [&_.product-art]:rounded-[8px] [&_.product-art]:gap-[20px] [&_span]:text-[11px] max-[768px]:[&_img]:h-[180px] max-[768px]:[&>div]:min-w-[150px]"
              }
            >
              {p.images.length ? (
                p.images.map((img, i) => (
                  <div key={img._id || img.url}>
                    <img src={img.url} alt={`${p.name} view ${i + 1}`} />
                    {img._id === primaryImage(p)?._id && (
                      <Badge>الصورة الرئيسية</Badge>
                    )}
                    {admin(user?.role) && img._id && (
                      <Button
                        variant="ghost"
                        aria-label={`حذف الصورة ${i + 1}`}
                        onClick={() => {
                          setImageId(img._id!);
                          setModal("image");
                        }}
                      >
                        <Trash2 size={16} />
                      </Button>
                    )}
                  </div>
                ))
              ) : (
                <div
                  className={
                    "product-art bg-[#eff3ee] min-h-[210px] relative flex items-center justify-center text-[#99afa2] flex-col [&>img]:w-full [&>img]:h-[230px] [&>img]:object-contain [&>img]:[padding:15px] max-[768px]:min-h-[160px] max-[768px]:[&>img]:h-[160px] max-[768px]:[&>img]:[padding:5px]"
                  }
                >
                  <Package size={80} strokeWidth={1} />
                  <span>لا توجد صور للمنتج بعد</span>
                </div>
              )}
            </div>
            <h2>تفاصيل المنتج</h2>
            <p className={"muted text-muted-foreground font-normal"} dir="auto">
              {p.description || "لم تتم إضافة وصف."}
            </p>
            <hr />
            <p
              className={
                "eyebrow text-[10px] tracking-[1.8px] font-bold text-primary mb-[12px] max-[768px]:text-[9px]"
              }
            >
              التسعير
            </p>
            <h2>{money(p.defaultSalePrice)}</h2>
            <p className={"muted text-muted-foreground font-normal"}>
              سعر البيع الافتراضي
            </p>
            {admin(user?.role) && (
              <p>
                سعر التكلفة <strong>{money(p.costPrice)}</strong>
              </p>
            )}
            <hr />
            <Badge>{p.isActive ? "Active" : "Archived"}</Badge>
            <p className={"muted text-muted-foreground font-normal"}>
              تحتفظ الأصناف المستخدمة بلونها ومقاسها ورمز SKU الأصلي للحفاظ على
              سجل الطلبات.
            </p>
            <Button asChild variant="secondary">
              <Link to={`/inventory?product=${p._id}`}>
                عرض المخزون <ArrowUpRight size={16} />
              </Link>
            </Button>
          </section>
          <section className={PANEL_CLASS}>
            <div className={PANEL_HEADING_CLASS}>
              <div>
                <h2>الألوان والمقاسات</h2>
                <p className={"muted text-muted-foreground font-normal"}>
                  المخزون على مستوى الصنف.
                </p>
              </div>
              {admin(user?.role) && (
                <Button
                  variant="secondary"
                  onClick={() => {
                    setVariant(null);
                    setModal("variant");
                  }}
                >
                  <Plus size={16} />
                  إضافة صنف
                </Button>
              )}
            </div>
            <DataTable
              rows={variants}
              columns={[
                {
                  header: "الصنف",
                  cell: ({ row }) => {
                    const img = variantImage(row.original, p);
                    return (
                      <div className={"flex items-center gap-[10px] min-w-0"}>
                        {img ? (
                          <img
                            src={img.url}
                            alt=""
                            className={
                              "w-[50px] h-[50px] rounded-[8px] object-cover shrink-0 [border:1px_solid_var(--border)]"
                            }
                          />
                        ) : (
                          <span
                            className={
                              "w-[50px] h-[50px] rounded-[8px] shrink-0 bg-[#f1f5ef] [border:1px_solid_var(--border)] flex items-center justify-center text-[#b7c4c2]"
                            }
                          >
                            <ImageOff size={18} />
                          </span>
                        )}
                        <div className={"min-w-0"}>
                          <div className={"flex items-center gap-[7px] [&_.badge]:text-[9px]"}>
                            <strong className={"block text-[12px] font-semibold text-primary truncate"}>
                              {p.name}
                            </strong>
                            {!row.original.isActive && <Badge>Archived</Badge>}
                          </div>
                          <small
                            dir="auto"
                            className={"block text-[10.5px] text-muted-foreground truncate"}
                          >
                            {row.original.color} · {row.original.sku || "بدون SKU"} · EU {row.original.size}
                          </small>
                        </div>
                      </div>
                    );
                  },
                },
                { header: "المخزون", accessorKey: "stockQuantity" },
                { header: "المحجوز", accessorKey: "reservedQuantity" },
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
                {
                  header: "الإجراءات",
                  cell: ({ row }) => (
                    <div
                      className={
                        "inline-actions flex gap-[5px] items-center flex-wrap [&_.btn]:text-[10px] [&_.btn]:min-h-[35px] max-[768px]:gap-[8px] max-[768px]:[&_.btn]:min-h-[42px]"
                      }
                    >
                      <IncomingBatchesManager variant={row.original} product={p} />
                      {admin(user?.role) && (
                        <>
                          <Button
                            variant="ghost"
                            onClick={() => {
                              setVariant(row.original);
                              setColorValue(row.original.color);
                              setSizeValue(String(row.original.size));
                              setVariantImageId(row.original.imageId ?? null);
                              setModal("variant");
                            }}
                          >
                            تعديل
                          </Button>
                          <Button
                            variant="ghost"
                            onClick={() => {
                              setVariant(row.original);
                              setModal("variant-archive");
                            }}
                          >
                            {row.original.isActive ? "أرشفة" : "استعادة"}
                          </Button>
                          <Button
                            variant="danger"
                            aria-label={`حذف الصنف ${row.original.color} ${row.original.size}`}
                            onClick={() => {
                              setVariant(row.original);
                              setModal("variant-delete");
                            }}
                          >
                            <Trash2 size={14} />
                          </Button>
                        </>
                      )}
                    </div>
                  ),
                },
              ]}
            />
          </section>
        </div>
        <aside>
          <ProductSummaryPanel
            product={p}
            variants={variants}
            role={user?.role}
          />
        </aside>
      </div>
      <Modal
        title={
          modal === "edit"
            ? "تعديل المنتج"
            : modal === "variant"
              ? variant
                ? "تعديل الصنف"
                : "إضافة صنف"
              : modal === "variant-delete"
                ? "حذف الصنف"
                : "تأكيد التغيير"
        }
        open={!!modal}
        onOpenChange={(v) => !v && setModal("")}
      >
        {modal === "edit" ? (
          <ProductEditor product={p} done={done} />
        ) : modal === "variant" && !variant ? (
          <BulkVariantForm
            product={p}
            existingVariants={variants}
            done={done}
          />
        ) : modal === "variant" ? (
          <FieldsForm
            key={variant?._id || "new"}
            fields={[
              {
                name: "color",
                label: "اللون",
                required: true,
                value: variant?.color,
                disabled: variant?.identityLocked,
                onChange: setColorValue,
              },
              {
                name: "size",
                label: "المقاس (EU)",
                required: true,
                value: variant?.size || 39,
                options: sizes.map((s) => ({
                  value: String(s),
                  label: String(s),
                })),
                disabled: variant?.identityLocked,
                onChange: setSizeValue,
              },
              {
                name: "skuPreview",
                label: "رمز الصنف",
                value: buildSkuPreview(p.modelCode, colorValue, sizeValue),
                disabled: true,
                hint: "يُنشأ رمز الصنف تلقائيًا من رمز الموديل واللون والمقاس، ولا يمكن تعديله يدويًا.",
              },
              {
                name: "quantity",
                label: "كمية المخزون",
                type: "number",
                required: true,
                min: variant?.reservedQuantity ?? 0,
                step: 1,
                value: variant?.stockQuantity ?? 0,
                hint: `محجوز: ${variant?.reservedQuantity ?? 0} · متاح: ${variant ? available(variant) : 0}`,
              },
            ]}
            onSubmit={async (data) => {
              const locked = variant?.identityLocked;
              const newQuantity = Number(data.get("quantity"));
              const quantityChanged = newQuantity !== variant?.stockQuantity;
              const body = {
                ...(!locked && {
                  color: String(data.get("color")),
                  size: Number(data.get("size")),
                }),
                ...(quantityChanged
                  ? {
                      quantity: newQuantity,
                      expectedStockQuantity: variant?.stockQuantity,
                    }
                  : {}),
                imageId: variantImageId,
              };
              try {
                await api(`/product-variants/${variant!._id}`, {
                  method: "PATCH",
                  body,
                });
              } catch (e) {
                void cache.invalidateQueries({ queryKey: ["product", id] });
                throw e;
              }
              done();
            }}
          >
            <VariantImagePicker
              images={p.images}
              value={variantImageId}
              onChange={setVariantImageId}
            />
          </FieldsForm>
        ) : modal === "variant-delete" ? (
          <FieldsForm
            fields={[]}
            submit="تأكيد الحذف"
            onSubmit={async () => {
              await api(`/product-variants/${variant!._id}`, {
                method: "DELETE",
              });
              done();
            }}
          >
            <div
              className={
                "flex flex-col gap-[8px] text-[12px] [&>div]:flex [&>div]:justify-between [&>div]:gap-[10px] [&>div]:[border-bottom:1px_solid_#f0f3f3] [&>div]:pb-[7px] [&_strong]:text-[#234d4d]"
              }
            >
              <div>
                <span>المنتج</span>
                <strong>{p.name}</strong>
              </div>
              <div>
                <span>رمز الموديل</span>
                <strong>{p.modelCode}</strong>
              </div>
              <div>
                <span>اللون</span>
                <strong>{variant?.color}</strong>
              </div>
              <div>
                <span>المقاس</span>
                <strong>EU {variant?.size}</strong>
              </div>
              <div>
                <span>SKU</span>
                <strong>{variant?.sku || "بدون SKU"}</strong>
              </div>
              <div>
                <span>الكمية الحالية</span>
                <strong>{variant?.stockQuantity ?? 0}</strong>
              </div>
              <div>
                <span>الكمية المحجوزة</span>
                <strong>{variant?.reservedQuantity ?? 0}</strong>
              </div>
              <div>
                <span>الكمية المتاحة</span>
                <strong>{variant ? available(variant) : 0}</strong>
              </div>
              <div>
                <span>قيمة المخزون (التكلفة)</span>
                <strong>
                  {money((variant?.stockQuantity ?? 0) * (p.costPrice ?? 0))}
                </strong>
              </div>
            </div>
            <p>هل أنت متأكد من حذف هذا الصنف؟</p>
            {(() => {
              const blockReason = !variant
                ? ""
                : variant.reservedQuantity > 0
                  ? "لا يمكن حذف هذا الصنف لأن لديه مخزونًا محجوزًا؛ يجب إلغاء الحجز أولاً."
                  : variant.stockQuantity > 0
                    ? "يحتوي هذا الصنف على مخزون فعلي؛ يجب تصفير المخزون عبر تسوية المخزون أولاً قبل الحذف النهائي."
                    : variant.identityLocked
                      ? "لهذا الصنف سجل مخزون أو طلبات سابقة؛ لا يمكن حذفه نهائيًا. استخدم خيار الأرشفة بدلاً من ذلك."
                      : "";
              return blockReason ? (
                <ErrorBox error={new Error(blockReason)} />
              ) : (
                <p className={"text-[#af433a] text-[11px] font-semibold"}>
                  سيتم حذف هذا الصنف نهائيًا ولا يمكن التراجع عن هذا الإجراء.
                </p>
              );
            })()}
            <Button
              type="button"
              variant="secondary"
              onClick={() => setModal("")}
            >
              إلغاء
            </Button>
          </FieldsForm>
        ) : (
          <FieldsForm
            fields={[]}
            submit="تأكيد"
            onSubmit={async () => {
              const path =
                modal === "image"
                  ? `/products/${id}/images/${imageId}`
                  : modal === "variant-archive"
                    ? `/product-variants/${variant!._id}/${variant!.isActive ? "archive" : "restore"}`
                    : `/products/${id}/${p.isActive ? "archive" : "restore"}`;
              await api(path, {
                method: modal === "image" ? "DELETE" : "PATCH",
              });
              done();
            }}
          >
            <p>
              {modal === "image"
                ? "هل تريد حذف صورة المنتج هذه؟"
                : modal === "variant-archive"
                  ? `هل تريد ${variant?.isActive ? "أرشفة" : "استعادة"} هذا الصنف؟`
                  : `هل تريد ${p.isActive ? "أرشفة" : "استعادة"} هذا المنتج؟`}
            </p>
          </FieldsForm>
        )}
      </Modal>
    </>
  );
}
