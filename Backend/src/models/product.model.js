const mongoose = require("mongoose");

const productSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, "اسم المنتج مطلوب"],
      trim: true,
      maxlength: 150,
    },

    modelCode: {
      type: String,
      required: [true, "رمز الموديل مطلوب"],
      unique: true,
      trim: true,
      uppercase: true,
      index: true,
    },

    description: {
      type: String,
      trim: true,
      default: "",
    },

    brand: {
      type: String,
      trim: true,
      default: "Skechers",
    },

    category: {
      type: String,
      trim: true,
      default: "Shoes",
    },

    images: [
      {
        url: {
          type: String,
          required: true,
        },

        publicId: {
          type: String,
          default: null,
        },
      },
    ],

    primaryImageId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
    },

    costPrice: {
      type: Number,
      min: 0,
      validate: { validator: Number.isSafeInteger, message: "يجب أن يكون السعر عددًا صحيحًا صالحًا غير سالب" },
      default: 0,
    },

    defaultSalePrice: {
      type: Number,
      min: 0,
      validate: { validator: Number.isSafeInteger, message: "يجب أن يكون السعر عددًا صحيحًا صالحًا غير سالب" },
      default: 0,
    },

    inventoryRevision: { type: Number, default: 0, select: false },

    isActive: {
      type: Boolean,
      default: true,
      index: true,
    },

    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },

    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
  },
  {
    timestamps: true,
    optimisticConcurrency: true,
  },
);

// ==================== Keep Primary Image Valid ====================
// Single point of truth for the "no orphaned/invalid reference" and
// "default to the first image" invariants, so every save path (create,
// update, image deletion, archive/restore) stays consistent automatically -
// controllers only ever need to set primaryImageId when the user explicitly
// picked one.

productSchema.pre("save", function () {
  if (this.primaryImageId && !this.images.id(this.primaryImageId)) {
    this.primaryImageId = this.images[0]?._id ?? null;
  } else if (!this.primaryImageId && this.images.length) {
    this.primaryImageId = this.images[0]._id;
  }
});

const Product = mongoose.model(
  "Product",
  productSchema,
);

module.exports = Product;
