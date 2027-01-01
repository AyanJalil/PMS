const mongoose = require("mongoose");
const { DOSAGE_FORMS } = require("../constants");

const { Schema } = mongoose;

const BatchSchema = new Schema({
  batchNo: { type: String, required: true, trim: true },
  expiryDate: { type: String, required: true }, // yyyy-MM-dd, pharmacy local date
  quantity: { type: Number, required: true, min: 0 }, // units left in this batch
  purchaseCost: { type: Number, required: true, min: 0 },
  receivedAt: { type: Date, default: Date.now },
});

const PriceChangeSchema = new Schema(
  {
    changedAt: { type: Date, default: Date.now },
    changedBy: String,
    purchaseCost: Number,
    salePrice: Number,
    packPrice: Number,
  },
  { _id: false },
);

const MedicineSchema = new Schema(
  {
    name: { type: String, required: true, trim: true },
    brandName: { type: String, default: "", trim: true },
    company: { type: String, required: true, trim: true },
    formula: { type: String, required: true, trim: true },
    strength: { type: String, default: "", trim: true },
    dosageForm: { type: String, enum: [...DOSAGE_FORMS, ""], default: "" },
    purchaseCost: { type: Number, required: true, min: 0 },
    salePrice: { type: Number, required: true, min: 0 }, // per unit
    // Units in one box (pack). 0: sold in units only. Stock is always counted
    // in units; a box sold takes packSize units.
    packSize: { type: Number, default: 0, min: 0 },
    // Sale price of a whole box. null: packSize x salePrice.
    packPrice: { type: Number, default: null, min: 0 },
    minStock: { type: Number, required: true, min: 0, default: 0 },
    batches: { type: [BatchSchema], default: [] },
    priceHistory: { type: [PriceChangeSchema], default: [] },
    // name|company|strength in lower case: the same medicine cannot be added twice.
    key: { type: String, required: true, unique: true },
  },
  { timestamps: true },
);

MedicineSchema.index({ name: 1 });
MedicineSchema.index({ company: 1 });
MedicineSchema.index({ formula: 1 });

MedicineSchema.statics.keyFor = (name, company, strength) =>
  [name, company, strength].map((s) => (s || "").trim().toLowerCase()).join("|");

module.exports = mongoose.model("Medicine", MedicineSchema);
