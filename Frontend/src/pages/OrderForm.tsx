import { useEffect, useRef, useState } from "react";
import { useForm, useFieldArray } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import {
  ArrowLeft,
  ArrowRight,
  Plus,
  Trash2,
  ShoppingBag,
  ImageOff,
  Truck,
  PackageCheck,
  Clock,
} from "lucide-react";
import { api, query, requestKey } from "../lib/api";
import { useAuth } from "../lib/auth";
import {
  actionsFor,
  available,
  incomingAvailable,
  money,
  cn,
  date,
  variantImage,
} from "../lib/utils";
import { IRAQI_GOVERNORATES, sortedGovernorates } from "../lib/governorates";
import { PREFERRED_DELIVERY_TIMES } from "../lib/deliveryTimes";
import {
  applyCustomerPrefill,
  getDesiredRegionSelection,
  type PrefillableCustomer,
  type DesiredRegionSelection,
} from "../lib/customerPrefill";
import type {
  Order,
  Product,
  Variant,
  IncomingBatch,
  ReservationSource,
  ShippingMapping,
  AlwaseetRegion,
  AlwaseetPackageSize,
  CustomerProfile,
} from "../lib/types";
import {
  Button,
  PageTitle,
  ErrorBox,
  Loading,
  Badge,
  PANEL_PADDED_CLASS,
} from "../components/ui";
const integer = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
// Canonical stored/displayed form is always international +9647XXXXXXXXX
// (14 characters: "+964" plus the 10-digit subscriber number, which always
// starts with "7"). A bare prefix with nothing after it never matches -
// "a prefix without the remaining digits must not be treated as valid".
const MOBILE_PATTERN = /^\+9647[0-9]{9}$/;
const MOBILE_MESSAGE =
  "رقم الموبايل غير صالح، يجب أن يكون رقمًا عراقيًا صالحًا بصيغة +9647XXXXXXXXX";
// Strips everything but digits, recognizes and strips any of the 4
// accepted prefixes (local "0", "+964"/"964" international, "00964"
// dialing prefix - the "+" itself is stripped by the digit-only pass, so
// "+964" and "964" collapse to the same branch), converges on the bare
// 10-digit subscriber number, and reassembles the canonical "+964" form -
// so live typing, a local-format paste, or an already-international paste
// all end up identical.
const normalizeMobileInput = (raw: string) => {
  let digits = raw.replace(/\D/g, "");
  if (digits.startsWith("00964")) digits = digits.slice(5);
  else if (digits.startsWith("964")) digits = digits.slice(3);
  else if (digits.startsWith("0")) digits = digits.slice(1);
  if (!digits.startsWith("7")) digits = digits ? `7${digits}` : "7";
  digits = digits.slice(0, 10);
  return `+964${digits}`;
};
// Pasting a complete number over a field that already shows the "+9647"
// prefix would otherwise duplicate it. When the pasted text alone already
// looks like a full number (in any of the 4 accepted formats, or even a
// bare subscriber number), replace the field instead of inserting at the
// cursor.
const normalizeMobilePaste = (text: string) => {
  let digits = text.replace(/\D/g, "");
  if (digits.length < 10) return null;
  if (digits.startsWith("00964")) digits = digits.slice(5);
  else if (digits.startsWith("964")) digits = digits.slice(3);
  else if (digits.startsWith("0")) digits = digits.slice(1);
  if (!digits.startsWith("7") || digits.length < 10) return null;
  return `+964${digits.slice(0, 10)}`;
};
export const orderSchema = z
  .object({
    customer: z
      .object({
        name: z.string().trim().max(100),
        phone: z.string().refine((v) => MOBILE_PATTERN.test(v), MOBILE_MESSAGE),
        secondaryPhone: z
          .string()
          .max(30)
          .refine(
            // A bare leftover prefix means "not filled in" - "+9647" is
            // the current default; "07" is also tolerated in case an old
            // cached bundle is still in use right after this deploys.
            (v) => !v || v === "+9647" || v === "07" || MOBILE_PATTERN.test(v),
            MOBILE_MESSAGE,
          ),
        instagramUsername: z.string().max(100),
        governorate: z
          .string()
          .refine(
            (v) => (IRAQI_GOVERNORATES as readonly string[]).includes(v),
            "يجب اختيار محافظة صالحة من القائمة",
          ),
        city: z.string().trim().min(1, "المدينة مطلوبة").max(100),
        nearestLandmark: z
          .string()
          .trim()
          .min(1, "أقرب نقطة دالة مطلوبة")
          .max(300),
      })
      .refine(
        (c) =>
          c.secondaryPhone === "+9647" ||
          c.secondaryPhone === "07" ||
          c.secondaryPhone === "" ||
          c.secondaryPhone !== c.phone,
        {
          message: "رقم الموبايل الثاني يجب أن يختلف عن الأول",
          path: ["secondaryPhone"],
        },
      ),
    items: z
      .array(
        z.object({
          variant: z.string().min(1),
          quantity: integer.min(1),
          unitPrice: integer,
          // "physical" (default) reserves current stock in full;
          // "incoming" pre-reserves against a specific incomingBatch
          // instead (section 7) - fixed per cart line once added.
          reservationSource: z.enum(["physical", "incoming"]),
          incomingBatch: z.string().optional(),
        }),
      )
      .min(1, "أضف عنصرًا واحدًا على الأقل")
      .max(100),
    deliveryFee: integer,
    discount: integer,
    notes: z.string().max(1000),
    preferredDeliveryTime: z.enum([
      "unspecified",
      "morning",
      "noon",
      "afternoon",
      "evening",
    ]),
  })
  .refine(
    (v) =>
      v.discount <=
      v.items.reduce((s, i) => s + i.quantity * i.unitPrice, 0) + v.deliveryFee,
    { message: "الخصم يتجاوز إجمالي الطلب", path: ["discount"] },
  );
type Values = z.infer<typeof orderSchema>;
type ItemDetail = {
  name: string;
  modelCode: string;
  color: string;
  size: number;
  sku?: string;
};
export default function OrderForm() {
  const { id } = useParams(),
    navigate = useNavigate(),
    location = useLocation(),
    cache = useQueryClient(),
    { user } = useAuth();
  const [search, setSearch] = useState(""),
    [productId, setProductId] = useState(""),
    [selected, setSelected] = useState(""),
    [error, setError] = useState<unknown>(null),
    [key] = useState(() => requestKey()),
    [details, setDetails] = useState<Record<string, ItemDetail>>({}),
    [images, setImages] = useState<Record<string, string | undefined>>({}),
    [brokenImages, setBrokenImages] = useState<Record<string, boolean>>({}),
    [availableStock, setAvailableStock] = useState<Record<string, number>>({}),
    // Section 7 - reservation source picker state. `pickerSource`/
    // `pickerBatchId` are the choices being made for the variant currently
    // selected in the product picker, before "إضافة عنصر" is clicked. Once
    // added, a cart line's source is fixed - `lineBatchInfo` then holds
    // each line's own chosen batch (arrival date, availability limit) for
    // display and quantity-capping, keyed by variant id.
    [pickerSource, setPickerSource] = useState<ReservationSource>("physical"),
    [pickerBatchId, setPickerBatchId] = useState(""),
    [lineBatchInfo, setLineBatchInfo] = useState<
      Record<string, { estimatedArrivalDate: string; availableForPreOrder: number }>
    >({}),
    [regionId, setRegionId] = useState(""),
    [packageSizeId, setPackageSizeId] = useState("1"),
    [shippingError, setShippingError] = useState<string | null>(null);
  const form = useForm<Values>({
    resolver: zodResolver(orderSchema),
    defaultValues: {
      customer: {
        name: "",
        phone: "+9647",
        secondaryPhone: "+9647",
        instagramUsername: "",
        governorate: "",
        city: "",
        nearestLandmark: "",
      },
      items: [],
      deliveryFee: 0,
      discount: 0,
      notes: "",
      preferredDeliveryTime: "unspecified",
    },
  });
  const { fields, append, remove, update } = useFieldArray({
    control: form.control,
    name: "items",
  });
  const values = form.watch();
  // ==================== Customer CRM: Al-Waseet Region Auto-Selection ====================
  // Holds a customer's desired {cityId, regionId} (from either prefill
  // trigger below) until the live region list for that city has loaded,
  // then applies it - but only if it's still actually present in that
  // live list (see the effect further below, after `regions` exists).
  // Never guessed: resolveShippingSelection independently re-validates
  // this server-side at submit time regardless.
  const desiredRegionRef = useRef<DesiredRegionSelection | null>(null);
  // ==================== Customer CRM: Profile Handoff Prefill ====================
  // Silent/immediate - navigating here from a customer's own profile page
  // ("طلب جديد") is already an explicit, unambiguous statement of intent,
  // unlike the phone-lookup "offer" below. Only ever runs once, and only
  // when creating a fresh order (never while editing an existing one).
  useEffect(() => {
    const prefill = (location.state as { prefillCustomer?: PrefillableCustomer } | null)
      ?.prefillCustomer;
    if (!id && prefill) {
      applyCustomerPrefill(form.setValue, prefill);
      desiredRegionRef.current = getDesiredRegionSelection(prefill);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // ==================== Customer CRM: Phone-Triggered Lookup ====================
  // Only offers - never auto-applies - matching the original request's own
  // wording ("offer to populate," not "populate"). Disabled while editing
  // an existing order (its customer is already fixed data, not a lookup
  // target) and until the phone is a complete, valid local number (never
  // fires mid-typing).
  const [debouncedPhone, setDebouncedPhone] = useState("");
  useEffect(() => {
    const handle = setTimeout(() => setDebouncedPhone(values.customer?.phone ?? ""), 400);
    return () => clearTimeout(handle);
  }, [values.customer?.phone]);
  const phoneLookupEnabled = !id && MOBILE_PATTERN.test(debouncedPhone);
  const customerLookup = useQuery({
    queryKey: ["customers", "search", debouncedPhone],
    queryFn: () =>
      api<{ customer: CustomerProfile | null }>(
        `/customers/search${query({ phone: debouncedPhone })}`,
      ),
    enabled: phoneLookupEnabled,
  });
  const foundCustomer = phoneLookupEnabled ? customerLookup.data?.data.customer : null;
  const existing = useQuery({
    queryKey: ["order", id],
    queryFn: () => api<{ order: Order }>(`/orders/${id}`),
    enabled: !!id,
  });
  const products = useQuery({
    queryKey: ["products", "picker", search],
    queryFn: () =>
      api<{ products: Product[] }>(
        `/products${query({ search, isActive: "true", limit: 30 })}`,
      ),
  });
  const variants = useQuery({
    queryKey: ["variants", productId],
    queryFn: () =>
      api<{ variants: Variant[] }>(`/product-variants/product/${productId}`),
    enabled: !!productId,
  });
  const selectedVariant = variants.data?.data.variants.find(
    (v) => v._id === selected,
  );
  // Section 7 - "when selecting incoming inventory, display the available
  // batches and their estimated arrival dates." Only the still-open
  // (pending/partially_received) batches that actually have anything left
  // to pre-reserve are offered.
  const batches = useQuery({
    queryKey: ["incoming-batches", "picker", selected],
    queryFn: () =>
      api<{ batches: IncomingBatch[] }>(`/inventory/variant/${selected}/incoming`),
    enabled: !!selected,
  });
  const pickableBatches = (batches.data?.data.batches ?? []).filter(
    (b) =>
      ["pending", "partially_received"].includes(b.status) &&
      b.availableForPreOrder > 0,
  );
  // Reset the source/batch picker whenever the selected variant changes -
  // a choice made for a previous variant must never silently carry over.
  // Defaults to whichever source is actually available: physical stock
  // first (never silently preferring incoming when physical exists -
  // section 7), falling back to incoming only when there's no physical
  // stock at all but there is something to pre-order.
  useEffect(() => {
    if (!selectedVariant) return;
    setPickerSource(
      available(selectedVariant) > 0
        ? "physical"
        : incomingAvailable(selectedVariant) > 0
          ? "incoming"
          : "physical",
    );
    setPickerBatchId("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected]);
  // Auto-pick the only candidate batch for convenience; otherwise leave it
  // to an explicit choice (never guess between several arrival dates).
  useEffect(() => {
    if (pickerSource === "incoming" && pickableBatches.length === 1) {
      setPickerBatchId(pickableBatches[0]._id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickerSource, selected, batches.data]);
  const governorate = values.customer?.governorate;
  // Reuses the exact same governorate -> city mapping the order detail
  // response already computes server-side (shippingMapping) - the form
  // never guesses or duplicates that table client-side.
  const shippingMapping = useQuery({
    queryKey: ["alwaseet", "shipping-mapping", governorate],
    queryFn: () =>
      api<{ mapping: ShippingMapping }>(
        `/alwaseet/shipping-mapping${query({ governorate: governorate! })}`,
      ),
    enabled: !!governorate,
  });
  const mapping = shippingMapping.data?.data.mapping;
  const supported = mapping?.supported ?? false;
  const mappingLoading = !!governorate && shippingMapping.isPending;
  const regions = useQuery({
    queryKey: ["alwaseet", "regions", mapping?.cityId],
    queryFn: () =>
      api<{ regions: AlwaseetRegion[] }>(
        `/alwaseet/regions${query({ cityId: mapping!.cityId! })}`,
      ),
    enabled: supported && !!mapping?.cityId,
  });
  // ==================== Customer CRM: Apply Desired Region ====================
  // Waits for the live region list for the matching city to actually load,
  // then applies the desired region ONLY if it's still present in that
  // list - exactly the same check the Backend's resolveShippingSelection
  // performs before ever saving a region id. Consumed (cleared) either way
  // once checked, so it's never retried against a later, unrelated list.
  useEffect(() => {
    const desired = desiredRegionRef.current;
    if (!desired || mapping?.cityId !== desired.cityId || !regions.data) return;
    const match = regions.data.data.regions.find((r) => r.id === desired.regionId);
    if (match) setRegionId(match.id);
    desiredRegionRef.current = null;
  }, [regions.data, mapping?.cityId]);
  const packageSizes = useQuery({
    queryKey: ["alwaseet", "package-sizes"],
    queryFn: () => api<{ packageSizes: AlwaseetPackageSize[] }>("/alwaseet/package-sizes"),
  });
  // Resetting whenever the governorate changes (section 1: "Reset the
  // selected region whenever the governorate changes") - a region id from
  // the previous city must never silently survive a governorate switch.
  const previousGovernorate = useRef(governorate);
  useEffect(() => {
    if (previousGovernorate.current !== governorate) {
      previousGovernorate.current = governorate;
      setRegionId("");
      setShippingError(null);
    }
  }, [governorate]);
  useEffect(() => {
    if (existing.data) {
      const o = existing.data.data.order;
      const variantId = (v: (typeof o.items)[number]["variant"]) =>
        typeof v === "string" ? v : v._id;
      form.reset({
        customer: {
          name: o.customer.name || "",
          phone: o.customer.phone || "+9647",
          secondaryPhone: o.customer.secondaryPhone || "+9647",
          instagramUsername: o.customer.instagramUsername || "",
          governorate: o.customer.governorate || "",
          city: o.customer.city || "",
          nearestLandmark: o.customer.nearestLandmark || "",
        },
        items: o.items.map((i) => ({
          variant: variantId(i.variant),
          quantity: i.quantity,
          unitPrice: i.unitPrice,
          reservationSource: i.reservationSource ?? "physical",
          incomingBatch:
            typeof i.incomingBatch === "object"
              ? (i.incomingBatch?._id ?? undefined)
              : (i.incomingBatch ?? undefined),
        })),
        deliveryFee: o.deliveryFee,
        discount: o.discount,
        notes: o.notes || "",
        preferredDeliveryTime: o.preferredDeliveryTime || "unspecified",
      });
      // Updated directly (not left to the governorate-watcher effect
      // below) so loading an existing order's governorate is never
      // mistaken for the user switching governorates and clearing the
      // region that came with it.
      previousGovernorate.current = o.customer.governorate || "";
      setRegionId(o.shipping?.regionId || "");
      setPackageSizeId(o.shipping?.packageSizeId || "1");
      setDetails(
        Object.fromEntries(
          o.items.map((i) => [
            variantId(i.variant),
            {
              name: i.productSnapshot.name,
              modelCode: i.productSnapshot.modelCode,
              color: i.productSnapshot.color,
              size: i.productSnapshot.size,
              sku: i.productSnapshot.sku,
            },
          ]),
        ),
      );
      setImages(
        Object.fromEntries(
          o.items.map((i) => [
            variantId(i.variant),
            variantImage({
              imageId: typeof i.variant === "string" ? null : i.variant.imageId,
              product: i.product,
            })?.url,
          ]),
        ),
      );
      // Arrival date for an already-incoming line - read straight off the
      // already-populated `incomingBatch` the order detail response
      // carries, never a second fetch. No stock-limit figure here (that
      // would need a fresh query against the live batch) - matches
      // `availableStock` above, which similarly stays unset for a
      // pre-existing, untouched line.
      setLineBatchInfo(
        Object.fromEntries(
          o.items
            .filter(
              (i) => i.reservationSource === "incoming" && typeof i.incomingBatch === "object",
            )
            .map((i) => [
              variantId(i.variant),
              {
                estimatedArrivalDate:
                  (i.incomingBatch as { estimatedArrivalDate: string }).estimatedArrivalDate,
                availableForPreOrder: Infinity,
              },
            ]),
        ),
      );
    }
  }, [existing.data]);
  if (id && existing.isPending) return <Loading />;
  if (existing.error) return <ErrorBox error={existing.error} />;
  if (
    user?.role === "follow-up" ||
    (existing.data &&
      !actionsFor(existing.data.data.order, user!.role, user!._id).edit)
  )
    return <ErrorBox error="لا يمكنك تعديل هذا الطلب في حالته الحالية." />;
  const subtotal = values.items.reduce(
    (s, i) => s + (i.quantity || 0) * (i.unitPrice || 0),
    0,
  );
  const errors = form.formState.errors;
  function add() {
    const v = variants.data?.data.variants.find((v) => v._id === selected),
      p = products.data?.data.products.find((p) => p._id === productId);
    if (!v || !p) return;
    const index = values.items.findIndex((i) => i.variant === v._id);
    if (index >= 0) {
      // A variant can only appear once per order (the Backend rejects a
      // duplicate line regardless of source) - re-selecting an
      // already-added variant just grows that line's existing quantity,
      // capped by whichever source it already committed to, never the
      // picker's current (possibly different) selection.
      const existingLine = values.items[index];
      const max =
        existingLine.reservationSource === "incoming"
          ? (lineBatchInfo[v._id]?.availableForPreOrder ?? Infinity)
          : available(v);
      update(index, {
        ...existingLine,
        quantity: Math.min(existingLine.quantity + 1, max),
      });
    } else if (pickerSource === "incoming") {
      const batch = pickableBatches.find((b) => b._id === pickerBatchId);
      if (!batch) return;
      append({
        variant: v._id,
        quantity: 1,
        unitPrice: p.defaultSalePrice,
        reservationSource: "incoming",
        incomingBatch: batch._id,
      });
      setLineBatchInfo((prev) => ({
        ...prev,
        [v._id]: {
          estimatedArrivalDate: batch.estimatedArrivalDate,
          availableForPreOrder: batch.availableForPreOrder,
        },
      }));
    } else {
      append({
        variant: v._id,
        quantity: 1,
        unitPrice: p.defaultSalePrice,
        reservationSource: "physical",
      });
    }
    setDetails((prev) => ({
      ...prev,
      [v._id]: {
        name: p.name,
        modelCode: p.modelCode,
        color: v.color,
        size: v.size,
        sku: v.sku,
      },
    }));
    setImages((prev) => ({ ...prev, [v._id]: variantImage(v, p)?.url }));
    setBrokenImages((prev) => ({ ...prev, [v._id]: false }));
    setAvailableStock((prev) => ({ ...prev, [v._id]: available(v) }));
  }
  const fieldClass =
    "field flex flex-col gap-[7px] min-w-0 [&>span]:text-[11px] [&>span]:font-[550] [&>span]:text-[#607c7e] [&_select]:w-full [&_small]:text-[10px]";
  const renderField = (
    name:
      "name" | "instagramUsername" | "governorate" | "city" | "nearestLandmark",
    label: string,
    required: boolean,
  ) => (
    <label
      className={`${fieldClass} ${name === "nearestLandmark" ? "span-two col-span-2 max-[768px]:col-auto" : ""}`}
      key={name}
    >
      <span>
        {label}
        {required ? " *" : " (اختياري)"}
      </span>
      {name === "governorate" ? (
        <select
          className="text-right"
          {...form.register("customer.governorate")}
        >
          <option value="" disabled>
            اختر المحافظة
          </option>
          {sortedGovernorates().map((g) => (
            <option key={g} value={g}>
              {g}
            </option>
          ))}
        </select>
      ) : name === "city" && governorate && mappingLoading ? (
        <Loading />
      ) : name === "city" && governorate && supported ? (
        regions.isPending ? (
          <Loading />
        ) : regions.error ? (
          <ErrorBox
            error={regions.error}
            retry={() => void regions.refetch()}
          />
        ) : (
          <select
            className="text-right"
            value={regionId}
            onChange={(e) => {
              const value = e.target.value;
              setRegionId(value);
              setShippingError(null);
              // A manual pick always wins - never let the desired-region
              // effect above silently overwrite it once its (possibly
              // still in-flight) region list resolves.
              desiredRegionRef.current = null;
              const label = regions.data?.data.regions.find(
                (r) => r.id === value,
              )?.region_name;
              form.setValue("customer.city", label || "", {
                shouldDirty: true,
              });
            }}
          >
            <option value="">اختر المنطقة</option>
            {regions.data?.data.regions.map((r) => (
              <option key={r.id} value={r.id}>
                {r.region_name}
              </option>
            ))}
          </select>
        )
      ) : (
        <input
          className="text-right"
          {...form.register(`customer.${name}`)}
          placeholder={
            name === "nearestLandmark"
              ? "مثال: بالقرب من جامع الرحمن"
              : name === "city" && governorate && !mappingLoading && !supported
                ? "لا تدعم شركة الوسيط هذه المحافظة - أدخل المدينة يدويًا"
                : label
          }
        />
      )}
      {name === "city" && governorate && !mappingLoading && !supported && (
        <small className={"text-[#af8131]"}>
          لا تدعم شركة الوسيط محافظة «{governorate}» حاليًا - أدخل المدينة يدويًا.
        </small>
      )}
      {name === "city" && shippingError && (
        <small className={"field-error text-[#b24a46] text-[11px]"}>
          {shippingError}
        </small>
      )}
      {errors.customer?.[name] && (
        <small className={"field-error text-[#b24a46] text-[11px]"}>
          {errors.customer[name]?.message}
        </small>
      )}
    </label>
  );
  const renderMobileField = (
    field: "phone" | "secondaryPhone",
    label: string,
    required: boolean,
  ) => (
    <label className={fieldClass} key={field}>
      <span>
        {label}
        {required ? " *" : " (اختياري)"}
      </span>
      <input
        type="tel"
        inputMode="numeric"
        dir="ltr"
        className="text-left"
        maxLength={14}
        value={values.customer[field]}
        onChange={(e) =>
          form.setValue(
            `customer.${field}`,
            normalizeMobileInput(e.target.value),
            { shouldValidate: true, shouldDirty: true },
          )
        }
        onPaste={(e) => {
          const normalized = normalizeMobilePaste(
            e.clipboardData.getData("text"),
          );
          if (normalized) {
            e.preventDefault();
            form.setValue(`customer.${field}`, normalized, {
              shouldValidate: true,
              shouldDirty: true,
            });
          }
        }}
        placeholder="+9647XXXXXXXXX"
      />
      {errors.customer?.[field] && (
        <small className={"field-error text-[#b24a46] text-[11px]"}>
          {errors.customer[field]?.message}
        </small>
      )}
    </label>
  );
  return (
    <>
      <Link
        className={
          "back-link inline-flex items-center gap-[8px] text-[#78928f] text-[11px] mb-[22px]"
        }
        to={id ? `/orders/${id}` : "/orders"}
      >
        <ArrowRight size={15} />
        العودة إلى {id ? "الطلب" : "الطلبات"}
      </Link>
      <PageTitle
        title={id ? "تعديل الطلب" : "إنشاء طلب"}
        description="بعض التفاصيل. تجربة رائعة للعميل."
      />
      <form
        onSubmit={form.handleSubmit(async (values) => {
          setError(null);
          // Required for a supported governorate (section 1: "Require
          // region selection for supported governorates") - checked here
          // rather than in the zod schema since it depends on the async
          // shipping-mapping lookup, not on the submitted values alone.
          if (supported && !regionId) {
            setShippingError("يجب اختيار المنطقة قبل حفظ الطلب");
            return;
          }
          try {
            const payload = {
              ...values,
              customer: {
                ...values.customer,
                secondaryPhone:
                  values.customer.secondaryPhone === "+9647" || values.customer.secondaryPhone === "07"
                    ? ""
                    : values.customer.secondaryPhone,
              },
              ...(supported ? { regionId } : {}),
              packageSizeId,
            };
            const r = await api<{ order: Order }>(
              id ? `/orders/${id}` : "/orders",
              {
                method: id ? "PATCH" : "POST",
                body: payload,
                key: id ? undefined : key(payload),
              },
            );
            await Promise.all([
              cache.invalidateQueries({ queryKey: ["orders"] }),
              cache.invalidateQueries({ queryKey: ["order", id] }),
              cache.invalidateQueries({ queryKey: ["inventory"] }),
              cache.invalidateQueries({ queryKey: ["overview"] }),
              cache.invalidateQueries({ queryKey: ["products"] }),
            ]);
            navigate(`/orders/${r.data.order._id}`);
          } catch (e) {
            setError(e);
          }
        })}
      >
        <div
          className={
            "detail-grid grid [grid-template-columns:minmax(0,_1.8fr)_minmax(280px,_1fr)] gap-[24px] items-start [&>div]:min-w-0 [&>aside]:min-w-0 min-[768px]:max-[1200px]:grid-cols-[1fr] min-[768px]:max-[1200px]:[&>aside]:grid min-[768px]:max-[1200px]:[&>aside]:[grid-template-columns:1fr_1fr] min-[768px]:max-[1200px]:[&>aside]:gap-[20px] min-[768px]:max-[1200px]:[&>aside>.sticky-summary:only-child]:col-span-2 max-[768px]:grid-cols-[1fr] max-[768px]:gap-[0] max-[768px]:[&>aside]:min-w-0"
          }
        >
          <div>
            <section className={PANEL_PADDED_CLASS}>
              <h2>
                <span
                  className={
                    "step w-[25px] h-[25px] inline-flex items-center justify-center rounded-[7px] bg-[#eef6f3] text-[#63998d] text-[10px] me-[5px]"
                  }
                >
                  01
                </span>{" "}
                بيانات العميل
              </h2>
              <div
                className={
                  "form-grid grid [grid-template-columns:1fr_1fr] gap-[20px] max-[768px]:grid-cols-[1fr] max-[768px]:gap-[17px]"
                }
              >
                {renderField("name", "الاسم الكامل", false)}
                {renderMobileField("phone", "رقم الموبايل الأول", true)}
                {renderMobileField(
                  "secondaryPhone",
                  "رقم الموبايل الثاني",
                  false,
                )}
                {renderField("instagramUsername", "اسم مستخدم إنستغرام", false)}
                {renderField("governorate", "المحافظة", true)}
                {renderField(
                  "city",
                  supported ? "المنطقة (شركة الوسيط)" : "المدينة",
                  true,
                )}
                {renderField("nearestLandmark", "أقرب نقطة دالة", true)}
                <label className={fieldClass} key="packageSizeId">
                  <span>حجم الطرد</span>
                  <select
                    className="text-right"
                    value={packageSizeId}
                    onChange={(e) => setPackageSizeId(e.target.value)}
                  >
                    {(packageSizes.data?.data.packageSizes ?? [
                      { id: "1", size: "عادي" },
                    ]).map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.size}
                      </option>
                    ))}
                  </select>
                </label>
                <label className={fieldClass} key="preferredDeliveryTime">
                  <span>وقت التوصيل (اختياري)</span>
                  <select
                    className="text-right"
                    {...form.register("preferredDeliveryTime")}
                  >
                    {PREFERRED_DELIVERY_TIMES.map((d) => (
                      <option key={d.value} value={d.value}>
                        {d.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              {/* ==================== Customer CRM: Found-Customer Summary ==================== */}
              {/* Purely additive - never disables, hides, or reorders any
                  existing field. Absent entirely when no customer matches,
                  so the form behaves exactly as it did before this feature
                  (section 9: "do not interrupt or complicate the existing
                  order workflow"). */}
              {foundCustomer && (
                <div
                  className={
                    "mt-[18px] flex items-center justify-between gap-[14px] flex-wrap bg-[#f3faf9] [border:1px_solid_#bcdbd6] rounded-[10px] [padding:14px_17px]"
                  }
                >
                  <div className={"flex items-center gap-[12px] flex-wrap min-w-0"}>
                    <div className={"min-w-0"}>
                      <strong className={"block text-[12px]"} dir="auto">
                        {foundCustomer.name || "عميل بلا اسم"}
                        {foundCustomer.username && ` · @${foundCustomer.username}`}
                      </strong>
                      <small className={"block text-[10px] text-[#637a7d] mt-[3px]"}>
                        {foundCustomer.netUnits} وحدة مشتراة · {foundCustomer.totalOrders} طلب
                        {foundCustomer.merchandiseAmount !== undefined &&
                          ` · ${money(foundCustomer.merchandiseAmount)}`}
                      </small>
                    </div>
                    <Badge>{foundCustomer.loyaltyTier}</Badge>
                  </div>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => {
                      applyCustomerPrefill(form.setValue, foundCustomer);
                      desiredRegionRef.current = getDesiredRegionSelection(foundCustomer);
                    }}
                  >
                    استخدام البيانات المحفوظة
                  </Button>
                </div>
              )}
            </section>
            <section className={PANEL_PADDED_CLASS}>
              <h2>
                <span
                  className={
                    "step w-[25px] h-[25px] inline-flex items-center justify-center rounded-[7px] bg-[#eef6f3] text-[#63998d] text-[10px] me-[5px]"
                  }
                >
                  02
                </span>{" "}
                عناصر الطلب
              </h2>
              <div
                className={
                  "product-picker grid [grid-template-columns:1fr_1fr] gap-[14px] bg-[#f8faf9] [border:1px_solid_#e9eeeb] rounded-[9px] [padding:17px] [&>.btn]:self-end max-[768px]:grid-cols-[1fr] max-[768px]:[padding:15px]"
                }
              >
                <label className={fieldClass}>
                  <span>البحث عن منتج</span>
                  <input
                    className="text-right"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="ابحث بالاسم أو رمز الموديل"
                  />
                </label>
                <label className={fieldClass}>
                  <span>المنتج</span>
                  <select
                    className="text-right"
                    value={productId}
                    onChange={(e) => {
                      setProductId(e.target.value);
                      setSelected("");
                    }}
                  >
                    <option value="">اختر منتجًا</option>
                    {products.data?.data.products.map((p) => (
                      <option key={p._id} value={p._id}>
                        {p.name} · {p.modelCode}
                      </option>
                    ))}
                  </select>
                </label>
                <label className={fieldClass}>
                  <span>اللون والمقاس</span>
                  <select
                    className="text-right"
                    value={selected}
                    onChange={(e) => setSelected(e.target.value)}
                    disabled={!productId || variants.isPending}
                  >
                    <option value="">اختر صنفًا</option>
                    {variants.data?.data.variants
                      .filter((v) => v.isActive)
                      .map((v) => (
                        <option
                          key={v._id}
                          value={v._id}
                          disabled={available(v) <= 0 && incomingAvailable(v) <= 0}
                        >
                          {v.color} · EU {v.size} · {available(v)} متوفر الآن
                          {v.incomingQuantity
                            ? ` · ${v.incomingQuantity} قيد الوصول`
                            : ""}
                        </option>
                      ))}
                  </select>
                </label>
                {selectedVariant &&
                  (available(selectedVariant) > 0 ||
                    incomingAvailable(selectedVariant) > 0) && (
                    <div
                      className={
                        "variant-availability col-span-2 flex flex-col gap-[12px] bg-white [border:1px_solid_var(--border)] rounded-[8px] [padding:13px]"
                      }
                    >
                      <div
                        className={
                          "flex flex-wrap gap-[8px] text-[10px] [&>span]:inline-flex [&>span]:items-center [&>span]:gap-[5px] [&>span]:rounded-[5px] [&>span]:[padding:4px_8px] [&>span]:font-semibold"
                        }
                      >
                        <span className={"text-[#288475] bg-[#eaf6f0]"}>
                          <PackageCheck size={11} /> متاح الآن:{" "}
                          {available(selectedVariant)}
                        </span>
                        <span className={"text-[#2f6fb0] bg-[#eaf2fb]"}>
                          <Truck size={11} /> قيد الوصول:{" "}
                          {selectedVariant.incomingQuantity ?? 0}
                        </span>
                        <span className={"text-[#2f6fb0] bg-[#eaf2fb]"}>
                          متاح للحجز المسبق: {incomingAvailable(selectedVariant)}
                        </span>
                        {selectedVariant.nearestEstimatedArrivalDate && (
                          <span className={"text-[#51706e] bg-[#f3f6f5]"}>
                            <Clock size={11} /> تاريخ الوصول المتوقع:{" "}
                            {date(selectedVariant.nearestEstimatedArrivalDate)}
                          </span>
                        )}
                      </div>
                      {available(selectedVariant) > 0 &&
                        incomingAvailable(selectedVariant) > 0 && (
                          <div
                            className={
                              "flex gap-[14px] text-[11px] [&_label]:flex [&_label]:items-center [&_label]:gap-[6px] [&_input]:m-0"
                            }
                          >
                            <label>
                              <input
                                type="radio"
                                name="pickerSource"
                                checked={pickerSource === "physical"}
                                onChange={() => setPickerSource("physical")}
                              />
                              الحجز من المخزون الحالي
                            </label>
                            <label>
                              <input
                                type="radio"
                                name="pickerSource"
                                checked={pickerSource === "incoming"}
                                onChange={() => setPickerSource("incoming")}
                              />
                              الحجز المسبق من البضاعة القادمة
                            </label>
                          </div>
                        )}
                      {pickerSource === "incoming" && (
                        <label className={fieldClass}>
                          <span>دفعة المخزون القادم</span>
                          <select
                            className="text-right"
                            value={pickerBatchId}
                            onChange={(e) => setPickerBatchId(e.target.value)}
                            disabled={batches.isPending}
                          >
                            <option value="">اختر دفعة</option>
                            {pickableBatches.map((b) => (
                              <option key={b._id} value={b._id}>
                                {date(b.estimatedArrivalDate)} ·{" "}
                                {b.availableForPreOrder} متاح للحجز المسبق
                              </option>
                            ))}
                          </select>
                          {!pickableBatches.length && !batches.isPending && (
                            <small className={"text-[#af433a]"}>
                              لا توجد دفعات متاحة للحجز المسبق حاليًا لهذا الصنف.
                            </small>
                          )}
                        </label>
                      )}
                    </div>
                  )}
                <Button
                  type="button"
                  variant="secondary"
                  onClick={add}
                  disabled={
                    !selected ||
                    fields.length >= 100 ||
                    (pickerSource === "incoming" && !pickerBatchId)
                  }
                >
                  <Plus size={16} />
                  إضافة عنصر
                </Button>
              </div>
              {(products.error || variants.error) && (
                <ErrorBox error={products.error || variants.error} />
              )}
              <div className={"cart-items mt-[20px]"}>
                {!fields.length && (
                  <p className={"muted text-muted-foreground font-normal"}>
                    اختر منتجًا وصنفًا لبدء طلبك.
                  </p>
                )}
                {fields.map((field, index) => {
                  const detail = details[field.variant];
                  const lineQuantity = values.items[index]?.quantity || 0;
                  const lineUnitPrice = values.items[index]?.unitPrice || 0;
                  const lineSource =
                    values.items[index]?.reservationSource ?? "physical";
                  const batchInfo = lineBatchInfo[field.variant];
                  // Section 7 - validate against the selected source's own
                  // limit, never the other source's (e.g. an incoming line
                  // is never capped by physical availability).
                  const lineMax =
                    lineSource === "incoming"
                      ? batchInfo?.availableForPreOrder
                      : availableStock[field.variant];
                  return (
                    <div
                      className={
                        "cart-item [padding:18px_0] [border-bottom:1px_solid_var(--border)] [&_strong]:text-[12px] max-[768px]:[&_strong]:text-[11px]"
                      }
                      key={field.id}
                    >
                      <div className={"flex items-center gap-[10px]"}>
                        {images[field.variant] &&
                        !brokenImages[field.variant] ? (
                          <img
                            src={images[field.variant]}
                            alt=""
                            onError={() =>
                              setBrokenImages((prev) => ({
                                ...prev,
                                [field.variant]: true,
                              }))
                            }
                            className={
                              "w-[44px] h-[44px] rounded-[8px] object-cover shrink-0 [border:1px_solid_var(--border)]"
                            }
                          />
                        ) : (
                          <div
                            aria-hidden="true"
                            className={
                              "w-[44px] h-[44px] rounded-[8px] shrink-0 [border:1px_solid_var(--border)] bg-[#f3f6f5] text-[#9fb0ae] flex items-center justify-center"
                            }
                          >
                            <ImageOff size={18} />
                          </div>
                        )}
                        <div className={"min-w-0 flex-1"}>
                          <div className={"flex items-center gap-[7px] flex-wrap"}>
                            <strong className={"block truncate"}>
                              {detail?.name || field.variant}
                            </strong>
                            {lineSource === "incoming" ? (
                              <span
                                className={
                                  "inline-flex items-center gap-[4px] text-[9px] font-semibold text-[#2f6fb0] bg-[#eaf2fb] [padding:3px_7px] rounded-[5px] whitespace-nowrap"
                                }
                              >
                                <Truck size={10} /> حجز مسبق - قيد الوصول
                              </span>
                            ) : (
                              <span
                                className={
                                  "inline-flex items-center gap-[4px] text-[9px] font-semibold text-[#288475] bg-[#eaf6f0] [padding:3px_7px] rounded-[5px] whitespace-nowrap"
                                }
                              >
                                <PackageCheck size={10} /> من المخزون الحالي
                              </span>
                            )}
                          </div>
                          <div
                            className={
                              "flex flex-wrap gap-x-[10px] text-[10.5px] text-[#6f8586] mt-[2px]"
                            }
                          >
                            {detail?.modelCode && (
                              <span>كود الموديل: {detail.modelCode}</span>
                            )}
                            {detail?.color && (
                              <span>اللون: {detail.color}</span>
                            )}
                            {detail?.size != null && (
                              <span>المقاس: EU {detail.size}</span>
                            )}
                            {detail?.sku && (
                              <span dir="ltr">SKU: {detail.sku}</span>
                            )}
                            {lineSource === "incoming" && batchInfo && (
                              <span className={"flex items-center gap-[3px]"}>
                                <Clock size={10} /> تاريخ الوصول المتوقع:{" "}
                                {date(batchInfo.estimatedArrivalDate)}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                      <div
                        className={
                          "cart-controls grid [grid-template-columns:100px_1fr_40px] items-end gap-[12px] mt-[12px] [&_input]:w-full max-[768px]:[grid-template-columns:85px_1fr_40px] max-[768px]:gap-[10px]"
                        }
                      >
                        <label className={fieldClass}>
                          <span>الكمية</span>
                          <input
                            type="number"
                            dir="ltr"
                            className="text-right"
                            min="1"
                            step="1"
                            max={Number.isFinite(lineMax) ? lineMax : undefined}
                            {...form.register(`items.${index}.quantity`, {
                              valueAsNumber: true,
                            })}
                          />
                          {lineMax !== undefined &&
                            Number.isFinite(lineMax) &&
                            values.items[index]?.quantity > lineMax && (
                              <small className="text-[#b45309]">
                                {lineSource === "incoming"
                                  ? `متاح للحجز المسبق ${lineMax} فقط`
                                  : `متوفر ${lineMax} فقط في المخزون`}
                              </small>
                            )}
                        </label>
                        <label className={fieldClass}>
                          <span>سعر الوحدة</span>
                          <input
                            type="number"
                            dir="ltr"
                            className="text-right"
                            min="0"
                            step="1"
                            {...form.register(`items.${index}.unitPrice`, {
                              valueAsNumber: true,
                            })}
                          />
                        </label>
                        <Button
                          type="button"
                          variant="ghost"
                          aria-label={`إزالة ${detail?.name || field.variant}`}
                          onClick={() => remove(index)}
                        >
                          <Trash2 size={17} />
                        </Button>
                      </div>
                      <p
                        className={
                          "flex items-center justify-between text-[11px] text-[#51706e] mt-[10px]"
                        }
                      >
                        <span>المجموع الفرعي</span>
                        <strong>{money(lineQuantity * lineUnitPrice)}</strong>
                      </p>
                      {errors.items?.[index] && (
                        <small
                          className={"field-error text-[#b24a46] text-[11px]"}
                        >
                          يجب أن تكون الكمية عددًا صحيحًا موجبًا؛ ويجب أن يكون
                          السعر عددًا صحيحًا غير سالب.
                        </small>
                      )}
                    </div>
                  );
                })}
              </div>
              {errors.items && (
                <p className={"field-error text-[#b24a46] text-[11px]"}>
                  {errors.items.message || errors.items.root?.message}
                </p>
              )}
            </section>
            <section className={PANEL_PADDED_CLASS}>
              <h2>
                <span
                  className={
                    "step w-[25px] h-[25px] inline-flex items-center justify-center rounded-[7px] bg-[#eef6f3] text-[#63998d] text-[10px] me-[5px]"
                  }
                >
                  03
                </span>{" "}
                تفاصيل إضافية
              </h2>
              <label className={fieldClass}>
                <span>ملاحظات الطلب</span>
                <textarea
                  className="text-right"
                  {...form.register("notes")}
                  maxLength={1000}
                  placeholder="أي شيء يجب أن يعرفه الفريق؟"
                />
              </label>
            </section>
          </div>
          <aside>
            <section
              className={cn(
                PANEL_PADDED_CLASS,
                "sticky-summary sticky top-[24px] [&_.totals_.field]:mb-[15px] min-[768px]:max-[1200px]:[position:static] max-[768px]:[position:static]",
              )}
            >
              <div
                className={
                  "summary-title flex gap-[12px] items-center text-primary [&_h2]:mb-0"
                }
              >
                <ShoppingBag size={21} />
                <h2>ملخص الطلب</h2>
              </div>
              {fields.length > 0 && (
                <div
                  className={
                    "summary-items mt-[16px] [&>div]:py-[10px] [&>div:not(:last-child)]:[border-bottom:1px_solid_var(--border)]"
                  }
                >
                  {fields.map((field, index) => {
                    const detail = details[field.variant];
                    const lineQuantity = values.items[index]?.quantity || 0;
                    const lineUnitPrice = values.items[index]?.unitPrice || 0;
                    const lineSource =
                      values.items[index]?.reservationSource ?? "physical";
                    return (
                      <div
                        className={"flex items-center gap-[10px]"}
                        key={field.id}
                      >
                        {images[field.variant] &&
                        !brokenImages[field.variant] ? (
                          <img
                            src={images[field.variant]}
                            alt=""
                            onError={() =>
                              setBrokenImages((prev) => ({
                                ...prev,
                                [field.variant]: true,
                              }))
                            }
                            className={
                              "w-[64px] h-[64px] rounded-[10px] object-contain shrink-0 bg-white [border:1px_solid_var(--border)]"
                            }
                          />
                        ) : (
                          <div
                            aria-hidden="true"
                            className={
                              "w-[64px] h-[64px] rounded-[10px] shrink-0 [border:1px_solid_var(--border)] bg-[#f3f6f5] text-[#9fb0ae] flex items-center justify-center"
                            }
                          >
                            <ImageOff size={20} />
                          </div>
                        )}
                        <div className={"min-w-0 flex-1"}>
                          <div className={"flex items-center gap-[6px] flex-wrap"}>
                            <strong className={"block truncate text-[12px]"}>
                              {detail?.name || field.variant}
                            </strong>
                            {lineSource === "incoming" && (
                              <Truck size={11} className={"text-[#2f6fb0] shrink-0"} />
                            )}
                          </div>
                          <div
                            className={
                              "flex flex-wrap gap-x-[8px] text-[10.5px] text-[#6f8586] mt-[2px]"
                            }
                          >
                            {detail?.color && (
                              <span>اللون: {detail.color}</span>
                            )}
                            {detail?.size != null && (
                              <span>المقاس: EU {detail.size}</span>
                            )}
                            {lineSource === "incoming" && (
                              <span className={"text-[#2f6fb0]"}>قيد الوصول</span>
                            )}
                          </div>
                          <div
                            className={
                              "flex items-center justify-between text-[11px] text-[#51706e] mt-[4px]"
                            }
                          >
                            <span>الكمية: {lineQuantity}</span>
                            <strong>
                              {money(lineQuantity * lineUnitPrice)}
                            </strong>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
              <div
                className={
                  "totals mt-[20px] [&_p]:flex [&_p]:items-center [&_p]:justify-between [&_p]:gap-[15px] [&_p]:text-[12px] [&_p]:text-[#6f8586] [&_.total-line]:pt-[17px] [&_.total-line]:mt-[18px] [&_.total-line]:[border-top:1px_solid_var(--border)] [&_.total-line]:text-[15px] [&_.total-line]:text-[#234d4d]"
                }
              >
                <p>
                  <span>
                    {values.items.reduce((s, i) => s + (i.quantity || 0), 0)}{" "}
                    عنصر
                  </span>
                  <strong>{money(subtotal)}</strong>
                </p>
                {(["deliveryFee", "discount"] as const).map((name) => (
                  <label className={fieldClass} key={name}>
                    <span>
                      {name === "deliveryFee" ? "رسوم التوصيل" : "الخصم"}
                    </span>
                    <input
                      type="number"
                      dir="ltr"
                      className="text-right"
                      min="0"
                      step="1"
                      {...form.register(name, { valueAsNumber: true })}
                    />
                    {errors[name] && (
                      <small
                        className={"field-error text-[#b24a46] text-[11px]"}
                      >
                        {errors[name]?.message}
                      </small>
                    )}
                  </label>
                ))}
                <p
                  className={
                    "total-line [&_strong]:text-[21px] [&_strong]:tracking-[-.7px]"
                  }
                >
                  <span>الإجمالي</span>
                  <strong>
                    {money(
                      subtotal +
                        (values.deliveryFee || 0) -
                        (values.discount || 0),
                    )}
                  </strong>
                </p>
              </div>
              <p className={"muted text-muted-foreground font-normal"}>
                يتم التحقق من توفر المخزون عند حفظ الطلب.
              </p>
              {error != null && <ErrorBox error={error} />}
              <Button
                className={"full-width w-full"}
                disabled={form.formState.isSubmitting}
              >
                {form.formState.isSubmitting
                  ? "جارٍ الحفظ…"
                  : id
                    ? "حفظ الطلب"
                    : "إنشاء طلب"}
                <ArrowLeft size={17} />
              </Button>
            </section>
          </aside>
        </div>
      </form>
    </>
  );
}
