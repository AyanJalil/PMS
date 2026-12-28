const mongoose = require("mongoose");
const { userRef, patientRef } = require("./refs");

const { Schema } = mongoose;

// A sale line keeps the medicine details, the unit price charged and the cost
// of the batches it came from at the time, so later edits to the medicine never
// change an issued invoice or its profit.
const SaleLineSchema = new Schema(
  {
    medicineId: { type: Schema.Types.ObjectId, ref: "Medicine", required: true },
    medicineName: String,
    company: String,
    formula: String,
    strength: String,
    dosageForm: String,
    quantity: { type: Number, required: true, min: 1 },
    unitPrice: { type: Number, required: true },
    lineTotal: { type: Number, required: true },
    // What the pharmacy paid for these units (average over the batches used).
    unitCost: Number,
    costTotal: Number,
    batches: [{ _id: false, batchNo: String, expiryDate: String, quantity: Number, purchaseCost: Number }],
  },
  { _id: false },
);

const SaleSchema = new Schema({
  invoiceNo: { type: String, required: true, unique: true },
  createdAt: { type: Date, default: Date.now, index: true },
  patient: { type: patientRef, default: null },
  items: { type: [SaleLineSchema], required: true },
  grandTotal: { type: Number, required: true },
  // Missing on sales made before costs were recorded; helpers/saleCost.js estimates those.
  costTotal: Number,
  soldBy: { type: userRef, required: true },
  // "doctor_order" only on sales made before doctor orders were removed.
  type: { type: String, enum: ["counter", "doctor_order"], default: "counter" },
  // The doctor whose prescription this was, when the pharmacist records one.
  // The sale then also appears in that doctor's record.
  doctor: { type: userRef, default: null },
});

SaleSchema.index({ "patient._id": 1, createdAt: -1 });
SaleSchema.index({ "doctor._id": 1, createdAt: -1 });

module.exports = mongoose.model("Sale", SaleSchema);
