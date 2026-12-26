
const mongoose = require("mongoose");

// ==================== Order Statuses ====================

const ORDER_STATUSES = [
  "New",
  // "Preparing" is kept only for backward compatibility with orders that
  // already reached it before this status was retired from the active
  // workflow - new orders never enter it (see order.helper.js markPrepared).
  "Preparing",
  "Scheduled",
  "Prepared",
  "Out For Delivery",
  "Delivered",
  "Returned",
  "Partially Returned",
  "Cancelled",
];

// ==================== Common Validators ====================

const isNonNegativeInteger = (value) =>
  Number.isSafeInteger(value) && value >= 0;

const isPositiveInteger = (value) =>
  Number.isSafeInteger(value) && value > 0;

// ==================== Preferred Delivery Time ====================

const PREFERRED_DELIVERY_TIMES = [
  "unspecified",
  "morning",
  "noon",
  "afternoon",
  "evening",
];

// ==================== Customer Schema ====================

const customerSchema = new mongoose.Schema(
  {
    // Optional: a customer's full name is nice-to-have, not required to
    // create or keep an order - the primary mobile number is the
    // authoritative identifier instead.
    name: {
      type: String,
      trim: true,
      maxlength: 100,
    },

    // The customer's primary mobile number. Kept optional at the schema
    // level (document is fully re-validated on every save, no
    // validateModifiedOnly) so historical orders stay saveable; required
    // and format-checked for new/edited orders only, via
    // orderInput.helper.js's `order()` normalizer.
    phone: {
      type: String,
      trim: true,
      maxlength: 30,
    },

    // Optional secondary mobile number.
    secondaryPhone: {
      type: String,
      trim: true,
      maxlength: 30,
    },

    instagramUsername: {
      type: String,
      trim: true,
      maxlength: 100,
    },

    // Not schema-`required`/`enum`-restricted on purpose: this document is
    // fully re-validated on every save (no validateModifiedOnly), so a
    // historical order with an old free-text or missing governorate must
    // stay saveable (status changes, returns, etc.). Required-and-must-be-
    // one-of-IRAQI_GOVERNORATES is enforced only where new/edited values are
    // actually accepted - orderInput.helper.js's `order()` normalizer.
    governorate: {
      type: String,
      trim: true,
      maxlength: 100,
    },

    // Same reasoning as governorate above: optional at the schema level so
    // orders created before city was required keep saving fine; required
    // only through orderInput.helper.js for new/edited orders.
    city: {
      type: String,
      trim: true,
      maxlength: 100,
    },

    // Superseded by nearestLandmark for new orders, but kept required: false
    // (not removed) so existing orders' delivery address stays on the
    // document and keeps rendering wherever it's still read.
    address: {
      type: String,
      trim: true,
      maxlength: 500,
    },

    // Same reasoning as governorate above: optional at the schema level so
    // orders created before this field existed keep saving fine; required
    // only through orderInput.helper.js for new/edited orders.
    nearestLandmark: {
      type: String,
      trim: true,
      maxlength: 300,
    },
  },
  {
    _id: false,
  }
);

// ==================== Product Snapshot Schema ====================

const productSnapshotSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
    },

    modelCode: {
      type: String,
      trim: true,
    },

    color: {
      type: String,
      required: true,
      trim: true,
    },

    size: {
      type: Number,
      required: true,
    },

    sku: {
      type: String,
      trim: true,
    },
  },
  {
    _id: false,
  }
);

// ==================== Order Item Schema ====================

const orderItemSchema = new mongoose.Schema(
  {
    // ==================== Product References ====================

    product: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Product",
      required: true,
    },

    variant: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ProductVariant",
      required: true,
    },

    // ==================== Selling Information ====================

    quantity: {
      type: Number,
      required: true,
      min: 1,
      validate: {
        validator: isPositiveInteger,
        message: "يجب أن تكون الكمية عددًا صحيحًا صالحًا وموجبًا",
      },
    },

    unitPrice: {
      type: Number,
      required: true,
      min: 0,
      validate: {
        validator: isNonNegativeInteger,
        message: "يجب أن يكون سعر الوحدة عددًا صحيحًا صالحًا غير سالب",
      },
    },

    totalPrice: {
      type: Number,
      required: true,
      min: 0,
      validate: {
        validator: isNonNegativeInteger,
        message: "يجب أن يكون السعر الإجمالي عددًا صحيحًا صالحًا غير سالب",
      },
    },

    // ==================== Historical Cost Snapshot ====================

    unitCost: {
      type: Number,
      default: null,
      min: 0,
      validate: {
        validator: (value) =>
          value === null || isNonNegativeInteger(value),
        message: "يجب أن تكون تكلفة الوحدة عددًا صحيحًا صالحًا غير سالب",
      },
    },

    totalCost: {
      type: Number,
      default: null,
      min: 0,
      validate: {
        validator: (value) =>
          value === null || isNonNegativeInteger(value),
        message: "يجب أن تكون التكلفة الإجمالية عددًا صحيحًا صالحًا غير سالب",
      },
    },

    // ==================== Item Quantities ====================

    dispatchedQuantity: {
      type: Number,
      default: 0,
      min: 0,
      validate: {
        validator: isNonNegativeInteger,
        message: "كمية الشحن غير صالحة",
      },
    },

    deliveredQuantity: {
      type: Number,
      default: 0,
      min: 0,
      validate: {
        validator: isNonNegativeInteger,
        message: "كمية التسليم غير صالحة",
      },
    },

    returnedQuantity: {
      type: Number,
      default: 0,
      min: 0,
      validate: {
        validator: isNonNegativeInteger,
        message: "كمية الإرجاع غير صالحة",
      },
    },

    cancelledQuantity: {
      type: Number,
      default: 0,
      min: 0,
      validate: {
        validator: isNonNegativeInteger,
        message: "كمية الإلغاء غير صالحة",
      },
    },

    // ==================== Pricing Policy ====================

    priceException: {
      type: Boolean,
      default: false,
    },

    priceExceptionReasons: {
      type: [String],
      default: [],
    },

    // ==================== Reservation Source (Incoming Inventory) ====================
    // "physical" (default, and the only source that existed before this
    // feature) reserves against ProductVariant.stockQuantity directly via
    // inventoryHelper.reserveStock - physicalReservedQuantity always equals
    // quantity for these. "incoming" pre-reserves against a specific
    // IncomingBatch instead (incomingInventory.helper.preReserve) and starts
    // with physicalReservedQuantity at 0; receiving that batch converts all
    // or part of it into a real physical reservation via FIFO (section 6),
    // incrementing physicalReservedQuantity without ever changing `quantity`
    // or `reservationSource` themselves. The gap (quantity -
    // physicalReservedQuantity) is exactly what's still "بانتظار وصول
    // البضاعة" for this line (section 8).

    reservationSource: {
      type: String,
      enum: ["physical", "incoming"],
      default: "physical",
    },

    incomingBatch: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "IncomingBatch",
      default: null,
    },

    physicalReservedQuantity: {
      type: Number,
      // Every order item created before this feature existed was reserved
      // against physical stock in full, with no stored
      // physicalReservedQuantity field at all - hydrating one of those
      // documents must default this to the item's full quantity, never 0,
      // or hasAwaitingStock (order.helper.js) would misread every
      // pre-existing order as "awaiting stock" (section 9/13: preserve
      // backward compatibility). Never actually invoked for a document this
      // code constructs itself - prepareOrderItem always sets this field
      // explicitly.
      default: function () {
        return this.quantity ?? 0;
      },
      min: 0,
      validate: {
        validator: isNonNegativeInteger,
        message: "كمية الحجز الفعلي غير صالحة",
      },
    },

    // ==================== Product Snapshot ====================

    productSnapshot: {
      type: productSnapshotSchema,
      required: true,
    },
  },
  {
    _id: true,
  }
);

// ==================== Order Schema ====================

const orderSchema = new mongoose.Schema(
  {
    // ==================== Order Information ====================

    orderNumber: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      uppercase: true,
    },

    customer: {
      type: customerSchema,
      required: true,
    },

    // Additive link to the resolved Customer document - never touches the
    // customer snapshot subdocument above, which stays exactly as it was
    // at order placement/edit time (Phase 1 spec section 3). null on every
    // historical order until migrate-customers.js runs, and on any order
    // whose customer has no normalizable phone (e.g. Instagram-only).
    customerRef: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Customer",
      default: null,
      index: true,
    },

    items: {
      type: [orderItemSchema],
      required: true,
      validate: {
        validator: (items) =>
          Array.isArray(items) &&
          items.length >= 1 &&
          items.length <= 100,
        message: "يجب أن يحتوي الطلب على ما بين 1 و100 عنصر",
      },
    },

    status: {
      type: String,
      enum: ORDER_STATUSES,
      default: "New",
      index: true,
    },

    // ==================== Order Amounts ====================

    subtotal: {
      type: Number,
      required: true,
      min: 0,
    },

    deliveryFee: {
      type: Number,
      default: 0,
      min: 0,
    },

    discount: {
      type: Number,
      default: 0,
      min: 0,
    },

    totalAmount: {
      type: Number,
      required: true,
      min: 0,
    },

    deliveredAmount: {
      type: Number,
      default: 0,
      min: 0,
    },

    returnedAmount: {
      type: Number,
      default: 0,
      min: 0,
    },

    // ==================== Pricing Policy ====================

    priceException: {
      type: Boolean,
      default: false,
      index: true,
    },

    priceExceptionReasons: {
      type: [String],
      default: [],
    },

    // ==================== Order Users ====================

    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },

    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    cancelledBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    preparedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    dispatchedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    completedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    // ==================== Order Dates ====================

    preparedAt: {
      type: Date,
      default: null,
    },

    dispatchedAt: {
      type: Date,
      default: null,
    },

    completedAt: {
      type: Date,
      default: null,
    },

    cancelledAt: {
      type: Date,
      default: null,
    },

    // ==================== Scheduling ====================
    // Always reflects the CURRENT (latest) schedule - a reschedule simply
    // overwrites these in place. Earlier schedule/reschedule events remain
    // recoverable from OrderStatusHistory (saveHistory records reason/note
    // on every schedule/reschedule call), satisfying the requirement to
    // keep historical scheduling reasons even though the banner only shows
    // the current one.

    scheduledFor: {
      type: Date,
      default: null,
    },

    schedulingReason: {
      type: String,
      trim: true,
      maxlength: 500,
      default: null,
    },

    schedulingNote: {
      type: String,
      trim: true,
      maxlength: 1000,
      default: null,
    },

    scheduledBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    scheduledAt: {
      type: Date,
      default: null,
    },

    // ==================== Follow-up Status ====================

    followUpCompleted: {
      type: Boolean,
      default: false,
      index: true,
    },

    // ==================== Order Notes ====================

    notes: {
      type: String,
      trim: true,
      maxlength: 1000,
    },

    // ==================== Delivery Preferences ====================

    preferredDeliveryTime: {
      type: String,
      enum: PREFERRED_DELIVERY_TIMES,
      default: "unspecified",
    },

    // ==================== Idempotency ====================

    idempotencyKey: {
      type: String,
      trim: true,
    },

    idempotencyHash: {
      type: String,
    },

    // ==================== Shipping Integration (Al-Waseet) ====================
    // Additive only - undefined on every order until a shipping location is
    // actually set (orderHelper.setShippingLocation). Never touches status,
    // totals, or inventory. `integrationStatus` stays "not_registered" until
    // a real order-registration flow exists (Phase 4+, gated behind
    // ALWASEET_ENABLED) - this phase only stores the destination mapping.

    shipping: {
      type: new mongoose.Schema(
        {
          provider: {
            type: String,
            enum: ["alwaseet"],
            default: undefined,
          },
          cityId: { type: String, default: null },
          cityName: { type: String, default: null },
          regionId: { type: String, default: null },
          regionName: { type: String, default: null },
          packageSizeId: { type: String, default: null },
          packageSizeLabel: { type: String, default: null },
          integrationStatus: {
            type: String,
            enum: [
              "not_registered",
              "registering",
              "registered",
              "failed",
              "pending_unconfirmed",
            ],
            default: "not_registered",
          },
          externalOrderId: { type: String, default: null },
          // Raw, token-bearing qr_link - never leaves the Backend. Stripped
          // out of every serialized response (orderHelper.serialize) in
          // favor of a boolean `hasReceipt` flag.
          receiptUrl: { type: String, default: null },
          // Al-Waseet's own financial breakdown from a successful
          // create-order response, stored verbatim for reconciliation only -
          // never fed back into order.totalAmount/subtotal/deliveryFee and
          // never treated as a confirmed final settlement on its own (see
          // alwaseetMapping.helper.js computeCodAmount). Al-Waseet returns
          // some of these as numbers and some as numeric strings - Number
          // fields below cast either automatically; pickupId/
          // merchantCreatedAt are kept as plain strings since Al-Waseet
          // never documents their exact format.
          providerFinancials: {
            type: new mongoose.Schema(
              {
                price: { type: Number, default: null },
                companyPrice: { type: Number, default: null },
                merchantPrice: { type: Number, default: null },
                cashFee: { type: Number, default: null },
                cityFees: { type: Number, default: null },
                pickupId: { type: String, default: null },
                merchantCreatedAt: { type: String, default: null },
              },
              { _id: false }
            ),
            default: null,
          },
          externalStatus: { type: String, default: null },
          externalStatusId: { type: Number, default: null },
          lastSyncedAt: { type: Date, default: null },
          // Transient claim lock set only while a registration attempt is
          // in flight (the atomic duplicate-prevention guard) - always
          // cleared back to null once that attempt resolves, success or
          // failure.
          registeringBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            default: null,
          },
          // Permanent - set once, on the successful registration, and
          // never cleared afterward (distinct from registeringBy above).
          registeredBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            default: null,
          },
          registeredAt: { type: Date, default: null },
          lastError: {
            message: { type: String, default: null },
            at: { type: Date, default: null },
          },
        },
        { _id: false }
      ),
      default: undefined,
    },
  },
  {
    timestamps: true,
    optimisticConcurrency: true,
  }
);

// ==================== Order Item Validation ====================

orderItemSchema.pre("validate", function () {
  // ==================== Validate Quantities ====================

  const quantities = [
    this.quantity,
    this.dispatchedQuantity,
    this.deliveredQuantity,
    this.returnedQuantity,
    this.cancelledQuantity,
  ];

  if (
    !isPositiveInteger(this.quantity) ||
    !quantities.every(isNonNegativeInteger)
  ) {
    this.invalidate(
      "quantity",
      "يجب أن تكون كميات عنصر الطلب أعدادًا صحيحة صالحة"
    );

    return;
  }

  // ==================== Validate Dispatched Quantity ====================

  if (this.dispatchedQuantity > this.quantity) {
    this.invalidate(
      "dispatchedQuantity",
      "كمية الشحن تتجاوز الكمية المطلوبة"
    );
  }

  // ==================== Validate Delivered And Returned ====================

  if (
    this.deliveredQuantity + this.returnedQuantity >
    this.dispatchedQuantity
  ) {
    this.invalidate(
      "returnedQuantity",
      "كميتا التسليم والإرجاع تتجاوزان كمية الشحن"
    );
  }

  // ==================== Validate Cancelled Quantity ====================

  if (
    this.dispatchedQuantity + this.cancelledQuantity >
    this.quantity
  ) {
    this.invalidate(
      "cancelledQuantity",
      "كميتا الشحن والإلغاء تتجاوزان الكمية المطلوبة"
    );
  }

  // ==================== Validate Selling Amount ====================

  const calculatedTotalPrice =
    this.quantity * this.unitPrice;

  if (
    !isNonNegativeInteger(this.unitPrice) ||
    !isNonNegativeInteger(this.totalPrice) ||
    !Number.isSafeInteger(calculatedTotalPrice) ||
    this.totalPrice !== calculatedTotalPrice
  ) {
    this.invalidate(
      "totalPrice",
      "السعر الإجمالي للعنصر لا يتطابق مع الكمية وسعر الوحدة"
    );
  }

  // ==================== Validate Reservation Source ====================

  if (this.physicalReservedQuantity > this.quantity) {
    this.invalidate(
      "physicalReservedQuantity",
      "لا يمكن أن تتجاوز كمية الحجز الفعلي كمية العنصر"
    );
  }

  if (this.reservationSource === "incoming" && !this.incomingBatch) {
    this.invalidate(
      "incomingBatch",
      "دفعة المخزون القادم مطلوبة لمصدر حجز قيد الوصول"
    );
  }

  if (this.reservationSource === "physical" && this.incomingBatch) {
    this.invalidate(
      "incomingBatch",
      "لا يمكن ربط دفعة مخزون قادم بعنصر مصدره المخزون الفعلي"
    );
  }

  // A physical-source item is always reserved in full atomically at
  // creation - it can never sit partially reserved the way an
  // incoming-source item does while awaiting conversion.
  if (
    this.reservationSource === "physical" &&
    this.physicalReservedQuantity !== this.quantity
  ) {
    this.invalidate(
      "physicalReservedQuantity",
      "يجب أن تساوي كمية الحجز الفعلي الكمية الكاملة لعنصر مصدره المخزون الفعلي"
    );
  }

  // ==================== Validate Historical Cost ====================

  const hasUnitCost =
    this.unitCost !== undefined &&
    this.unitCost !== null;

  const hasTotalCost =
    this.totalCost !== undefined &&
    this.totalCost !== null;

  if (hasUnitCost !== hasTotalCost) {
    this.invalidate(
      "totalCost",
      "يجب توفير تكلفة الوحدة والتكلفة الإجمالية معًا"
    );

    return;
  }

  // ==================== Validate Known Cost ====================

  if (hasUnitCost && hasTotalCost) {
    const calculatedTotalCost =
      this.quantity * this.unitCost;

    if (
      !isNonNegativeInteger(this.unitCost) ||
      !isNonNegativeInteger(this.totalCost) ||
      !Number.isSafeInteger(calculatedTotalCost) ||
      this.totalCost !== calculatedTotalCost
    ) {
      this.invalidate(
        "totalCost",
        "التكلفة الإجمالية للعنصر لا تتطابق مع الكمية وتكلفة الوحدة"
      );
    }
  }
});

// ==================== Order Validation ====================

orderSchema.pre("validate", function () {
  // ==================== Customer Validation ====================

  const phone =
    typeof this.customer?.phone === "string"
      ? this.customer.phone.trim()
      : "";

  const instagram =
    typeof this.customer?.instagramUsername === "string"
      ? this.customer.instagramUsername.trim()
      : "";

  if (!phone && !instagram) {
    this.invalidate(
      "customer",
      "رقم هاتف العميل أو اسم مستخدم إنستغرام مطلوب"
    );
  }

  // ==================== Validate Duplicate Variants ====================

  const variants = new Set();

  for (const item of this.items || []) {
    const variantId = String(item.variant);

    if (variants.has(variantId)) {
      this.invalidate(
        "items",
        "صنف منتج مكرر في الطلب"
      );
    }

    variants.add(variantId);
  }

  // ==================== Validate Order Amounts ====================

  const amountFields = [
    "subtotal",
    "deliveryFee",
    "discount",
    "totalAmount",
    "deliveredAmount",
    "returnedAmount",
  ];

  for (const field of amountFields) {
    if (!isNonNegativeInteger(this[field])) {
      this.invalidate(
        field,
        "يجب أن يكون المبلغ عددًا صحيحًا صالحًا غير سالب"
      );
    }
  }

  // ==================== Validate Subtotal ====================

  const calculatedSubtotal = (this.items || []).reduce(
    (sum, item) => sum + item.totalPrice,
    0
  );

  if (
    !isNonNegativeInteger(calculatedSubtotal) ||
    this.subtotal !== calculatedSubtotal
  ) {
    this.invalidate(
      "subtotal",
      "المجموع الفرعي لا يتطابق مع عناصر الطلب"
    );
  }

  // ==================== Validate Total Amount ====================

  const beforeDiscount =
    this.subtotal + this.deliveryFee;

  const calculatedTotal =
    beforeDiscount - this.discount;

  if (
    !isNonNegativeInteger(beforeDiscount) ||
    this.discount > beforeDiscount ||
    !isNonNegativeInteger(calculatedTotal) ||
    this.totalAmount !== calculatedTotal
  ) {
    this.invalidate(
      "totalAmount",
      "المبلغ الإجمالي للطلب غير صالح"
    );
  }

  // ==================== Validate Delivered Amount ====================

  const calculatedDeliveredAmount = (this.items || []).reduce(
    (sum, item) =>
      sum + item.deliveredQuantity * item.unitPrice,
    0
  );

  if (
    !isNonNegativeInteger(calculatedDeliveredAmount) ||
    this.deliveredAmount !== calculatedDeliveredAmount
  ) {
    this.invalidate(
      "deliveredAmount",
      "المبلغ المُسلَّم لا يتطابق مع العناصر المُسلَّمة"
    );
  }

  // ==================== Validate Returned Amount ====================

  const calculatedReturnedAmount = (this.items || []).reduce(
    (sum, item) =>
      sum + item.returnedQuantity * item.unitPrice,
    0
  );

  if (
    !isNonNegativeInteger(calculatedReturnedAmount) ||
    this.returnedAmount !== calculatedReturnedAmount
  ) {
    this.invalidate(
      "returnedAmount",
      "مبلغ الإرجاع لا يتطابق مع العناصر المُرجَعة"
    );
  }

  // ==================== Calculate Pending Quantity ====================

  const remainingQuantity = (this.items || []).reduce(
    (sum, item) =>
      sum +
      item.dispatchedQuantity -
      item.deliveredQuantity -
      item.returnedQuantity,
    0
  );

  // ==================== Validate Follow-up Completion ====================

  const followUpStatuses = [
    "Out For Delivery",
    "Delivered",
    "Returned",
    "Partially Returned",
  ];

  if (
    followUpStatuses.includes(this.status) &&
    this.followUpCompleted &&
    remainingQuantity !== 0
  ) {
    this.invalidate(
      "followUpCompleted",
      "لا يمكن إنهاء المتابعة أثناء وجود عناصر غير مكتملة"
    );
  }

  // ==================== Validate Final Status ====================

  if (
    ["Delivered", "Returned"].includes(this.status) &&
    !this.followUpCompleted
  ) {
    this.invalidate(
      "followUpCompleted",
      "تتطلب حالة الطلب النهائية اكتمال المتابعة"
    );
  }

  // ==================== Validate Delivered Status ====================

  if (
    this.status === "Delivered" &&
    (this.items || []).some(
      (item) =>
        item.deliveredQuantity !== item.dispatchedQuantity ||
        item.returnedQuantity !== 0
    )
  ) {
    this.invalidate(
      "status",
      "يجب أن تكون جميع العناصر المشحونة مُسلَّمة في الطلب المُسلَّم"
    );
  }

  // ==================== Validate Returned Status ====================

  if (
    this.status === "Returned" &&
    (this.items || []).some(
      (item) =>
        item.returnedQuantity !== item.dispatchedQuantity ||
        item.deliveredQuantity !== 0
    )
  ) {
    this.invalidate(
      "status",
      "يجب أن تكون جميع العناصر المشحونة مُرجَعة في الطلب المُرجَع"
    );
  }

  // ==================== Validate Cancelled Status ====================

  if (
    this.status === "Cancelled" &&
    (this.items || []).some(
      (item) =>
        item.cancelledQuantity !== item.quantity ||
        item.dispatchedQuantity !== 0
    )
  ) {
    this.invalidate(
      "status",
      "يجب أن تكون جميع عناصر الطلب الملغى ملغاة"
    );
  }
});

// ==================== Order Indexes ====================

orderSchema.index({
  status: 1,
  createdAt: -1,
});

orderSchema.index({
  createdBy: 1,
  createdAt: -1,
});

orderSchema.index({
  createdAt: -1,
});

orderSchema.index({
  followUpCompleted: 1,
  status: 1,
  createdAt: -1,
});

// Supports the Orders page's governorate filter combined with the date
// range and newest/oldest sort.
orderSchema.index({
  "customer.governorate": 1,
  createdAt: -1,
});

// Supports the FIFO pre-order conversion scan (incomingInventory.helper's
// receiveBatch) - finds every order with a line still pre-reserved against
// a given batch, oldest first.
orderSchema.index({
  "items.incomingBatch": 1,
  createdAt: 1,
});

// ==================== Order Idempotency Index ====================

orderSchema.index(
  {
    createdBy: 1,
    idempotencyKey: 1,
  },
  {
    unique: true,
    partialFilterExpression: {
      idempotencyKey: {
        $type: "string",
      },
    },
  }
);

// ==================== Export Model ====================

module.exports = mongoose.model("Order", orderSchema);
