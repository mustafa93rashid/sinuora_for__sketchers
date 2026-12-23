
const mongoose = require("mongoose");

// ==================== Return Reasons ====================

const RETURN_REASONS = [
  "SIZE_ISSUE",
  "COLOR_ISSUE",
  "NOT_AS_DESCRIBED",
  "DAMAGED",
  "PREPARATION_ERROR",
  "REFUSED",
  "CHANGED_MIND",
  "OTHER",
  // Kept for backward compatibility with historical returns recorded
  // before this list was aligned to the suggested reasons above - no
  // longer offered as a new choice, but still a valid stored value.
  "NO_ANSWER",
  "WRONG_ADDRESS",
];

// ==================== Return Types ====================

const RETURN_TYPES = ["FULL", "PARTIAL"];

// ==================== Common Validators ====================

const isNonNegativeInteger = (value) =>
  Number.isSafeInteger(value) && value >= 0;

const isPositiveInteger = (value) =>
  Number.isSafeInteger(value) && value > 0;

// ==================== Return Item Schema ====================

const returnItemSchema = new mongoose.Schema(
  {
    // ==================== Order Item Reference ====================

    orderItem: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
    },

    // ==================== Product Variant ====================

    variant: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ProductVariant",
      required: true,
    },

    // ==================== Return Quantity ====================

    quantity: {
      type: Number,
      required: true,
      min: 1,
      validate: {
        validator: isPositiveInteger,
        message: "يجب أن تكون كمية الإرجاع عددًا صحيحًا صالحًا وموجبًا",
      },
    },

    // ==================== Selling Price Snapshot ====================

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

    // ==================== Return Classification ====================

    restockedQuantity: { type: Number, default: null, min: 0, validate: value => value === null || Number.isSafeInteger(value) },
    quarantinedQuantity: { type: Number, default: null, min: 0, validate: value => value === null || Number.isSafeInteger(value) },

    preDeliveryQuantity: {
      type: Number,
      default: null,
      min: 0,
      validate: {
        validator: (value) =>
          value === null || isNonNegativeInteger(value),
        message: "كمية الإرجاع قبل التسليم غير صالحة",
      },
    },

    postDeliveryQuantity: {
      type: Number,
      default: null,
      min: 0,
      validate: {
        validator: (value) =>
          value === null || isNonNegativeInteger(value),
        message: "كمية الإرجاع بعد التسليم غير صالحة",
      },
    },
  },
  {
    _id: true,
  }
);

// ==================== Return Item Validation ====================

returnItemSchema.pre("validate", function () {
  if ((this.restockedQuantity !== null || this.quarantinedQuantity !== null) &&
      (!Number.isSafeInteger(this.restockedQuantity) || !Number.isSafeInteger(this.quarantinedQuantity) ||
       this.restockedQuantity + this.quarantinedQuantity !== this.quantity)) {
    this.invalidate("restockedQuantity", "يجب أن يساوي مجموع الكمية المعادة للمخزون والكمية المحجورة كمية الإرجاع");
  }
  // ==================== Validate Quantity ====================

  if (!isPositiveInteger(this.quantity)) {
    this.invalidate(
      "quantity",
      "يجب أن تكون كمية الإرجاع عددًا صحيحًا صالحًا وموجبًا"
    );
  }

  // ==================== Validate Selling Amount ====================

  const calculatedTotalPrice = this.quantity * this.unitPrice;

  if (
    !isNonNegativeInteger(this.unitPrice) ||
    !isNonNegativeInteger(this.totalPrice) ||
    !Number.isSafeInteger(calculatedTotalPrice) ||
    this.totalPrice !== calculatedTotalPrice
  ) {
    this.invalidate(
      "totalPrice",
      "يجب أن يساوي السعر الإجمالي للإرجاع حاصل ضرب الكمية في سعر الوحدة"
    );
  }

  // ==================== Validate Return Classification ====================

  const hasPreDelivery =
    this.preDeliveryQuantity !== null &&
    this.preDeliveryQuantity !== undefined;

  const hasPostDelivery =
    this.postDeliveryQuantity !== null &&
    this.postDeliveryQuantity !== undefined;

  // ==================== Historical Return Compatibility ====================

  if (!hasPreDelivery && !hasPostDelivery) {
    return;
  }

  // ==================== Require Complete Classification ====================

  if (hasPreDelivery !== hasPostDelivery) {
    this.invalidate(
      "preDeliveryQuantity",
      "يجب توفير كميتي تصنيف الإرجاع كلتيهما"
    );

    return;
  }

  // ==================== Validate Classification Quantities ====================

  if (
    !isNonNegativeInteger(this.preDeliveryQuantity) ||
    !isNonNegativeInteger(this.postDeliveryQuantity)
  ) {
    this.invalidate(
      "preDeliveryQuantity",
      "يجب أن تكون كميات تصنيف الإرجاع أعدادًا صحيحة غير سالبة"
    );

    return;
  }

  // ==================== Validate Classification Total ====================

  const classifiedQuantity =
    this.preDeliveryQuantity + this.postDeliveryQuantity;

  if (
    !Number.isSafeInteger(classifiedQuantity) ||
    classifiedQuantity !== this.quantity
  ) {
    this.invalidate(
      "postDeliveryQuantity",
      "يجب أن يساوي مجموع الكمية قبل التسليم والكمية بعد التسليم كمية الإرجاع"
    );
  }
});

// ==================== Order Return Schema ====================

const orderReturnSchema = new mongoose.Schema(
  {
    // ==================== Order Reference ====================

    order: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Order",
      required: true,
      index: true,
    },

    // ==================== Returned Items ====================

    items: {
      type: [returnItemSchema],
      required: true,
      validate: {
        validator: (items) =>
          Array.isArray(items) &&
          items.length >= 1 &&
          items.length <= 100,
        message: "يجب أن يحتوي الإرجاع على ما بين 1 و100 عنصر",
      },
    },

    // ==================== Return Type ====================

    type: {
      type: String,
      enum: RETURN_TYPES,
      required: true,
    },

    // ==================== Return Reason ====================

    reason: {
      type: String,
      enum: RETURN_REASONS,
      required: true,
    },

    // ==================== Return Note ====================

    note: {
      type: String,
      trim: true,
      maxlength: 1000,
      default: "",
    },

    // ==================== Returned Amount ====================

    returnedAmount: {
      type: Number,
      required: true,
      min: 0,
      validate: {
        validator: isNonNegativeInteger,
        message: "يجب أن يكون مبلغ الإرجاع عددًا صحيحًا صالحًا غير سالب",
      },
    },

    // ==================== Return Processed By ====================

    processedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },

    // ==================== Idempotency ====================

    idempotencyKey: {
      type: String,
      trim: true,
    },

    idempotencyHash: {
      type: String,
    },
  },
  {
    timestamps: true,
  }
);

// ==================== Order Return Validation ====================

orderReturnSchema.pre("validate", function () {
  // ==================== Validate Return Items ====================

  if (
    !Array.isArray(this.items) ||
    this.items.length < 1 ||
    this.items.length > 100
  ) {
    this.invalidate(
      "items",
      "يجب أن يحتوي الإرجاع على ما بين 1 و100 عنصر"
    );

    return;
  }

  // ==================== Prevent Duplicate Order Items ====================

  const orderItems = new Set();
  const variants = new Set();

  for (const item of this.items) {
    const orderItemId = String(item.orderItem);
    const variantId = String(item.variant);

    if (orderItems.has(orderItemId)) {
      this.invalidate(
        "items",
        "عنصر طلب مكرر في الإرجاع"
      );
    }

    if (variants.has(variantId)) {
      this.invalidate(
        "items",
        "صنف منتج مكرر في الإرجاع"
      );
    }

    orderItems.add(orderItemId);
    variants.add(variantId);
  }

  // ==================== Calculate Returned Amount ====================

  const calculatedReturnedAmount = this.items.reduce(
    (sum, item) => sum + item.totalPrice,
    0
  );

  // ==================== Validate Returned Amount ====================

  if (
    !isNonNegativeInteger(calculatedReturnedAmount) ||
    !isNonNegativeInteger(this.returnedAmount) ||
    this.returnedAmount !== calculatedReturnedAmount
  ) {
    this.invalidate(
      "returnedAmount",
      "مبلغ الإرجاع لا يتطابق مع العناصر المُرجَعة"
    );
  }

  // ==================== Validate Idempotency ====================

  const hasKey =
    typeof this.idempotencyKey === "string" &&
    this.idempotencyKey.trim().length > 0;

  const hasHash =
    typeof this.idempotencyHash === "string" &&
    this.idempotencyHash.trim().length > 0;

  if (hasKey !== hasHash) {
    this.invalidate(
      "idempotencyKey",
      "يجب توفير مفتاح وتجزئة Idempotency-Key معًا"
    );
  }

  if (hasKey) {
    if (!/^[A-Za-z0-9_-]{8,128}$/.test(this.idempotencyKey)) {
      this.invalidate(
        "idempotencyKey",
        "مفتاح Idempotency-Key غير صالح"
      );
    }

    if (!/^[a-f0-9]{64}$/i.test(this.idempotencyHash)) {
      this.invalidate(
        "idempotencyHash",
        "تجزئة Idempotency-Key غير صالحة"
      );
    }
  }
});

// ==================== Order Return Indexes ====================

orderReturnSchema.index({
  order: 1,
  createdAt: -1,
});

orderReturnSchema.index({
  processedBy: 1,
  createdAt: -1,
});

orderReturnSchema.index({
  reason: 1,
  createdAt: -1,
});

// ==================== Return Idempotency Index ====================

orderReturnSchema.index(
  {
    order: 1,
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

module.exports = mongoose.model("OrderReturn", orderReturnSchema);
