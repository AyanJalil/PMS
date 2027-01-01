const mongoose = require("mongoose");
const { userRef, patientRef } = require("./refs");
const { PAYMENT_METHODS } = require("../constants");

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
    quantity: { type: Number, required: true, min: 1 }, // units, boxes included
    unitPrice: { type: Number, required: true }, // per loose unit
    // Whole boxes in quantity (boxes x packSize units), charged at boxPrice
    // each. Missing when the line was sold in units only.
    boxes: Number,
    packSize: Number,
    boxPrice: Number,
    // What the customer pays for the line. With a bill discount, grossTotal
    // is the full price and discount this line's share of it.
    lineTotal: { type: Number, required: true },
    grossTotal: Number,
    discount: Number,
    // What the pharmacy paid for these units (average over the batches used).
    unitCost: Number,
    costTotal: Number,
    // returned: units of this batch given back on returns so far.
    batches: [
      { _id: false, batchNo: String, expiryDate: String, quantity: Number, purchaseCost: Number, returned: Number },
    ],
    // Running totals of what customers returned from this line.
    returnedQty: { type: Number, default: 0 }, // units, boxes included
    returnedBoxes: { type: Number, default: 0 },
    returnedTotal: { type: Number, default: 0 },
    returnedCost: { type: Number, default: 0 },
  },
  { _id: false },
);

// A customer return against this invoice: stock goes back, money is refunded.
const SaleReturnSchema = new Schema(
  {
    returnNo: { type: String, required: true },
    at: { type: Date, default: Date.now },
    by: { type: userRef, required: true },
    reason: String,
    items: [
      {
        _id: false,
        medicineId: { type: Schema.Types.ObjectId, ref: "Medicine", required: true },
        medicineName: String,
        strength: String,
        quantity: { type: Number, required: true, min: 1 }, // units, boxes included
        boxes: Number, // whole boxes among them (refunded at the box price)
        unitPrice: Number,
        amount: Number, // refunded for this line
        cost: Number, // purchase cost of the units returned
        batches: [{ _id: false, batchNo: String, expiryDate: String, quantity: Number }],
      },
    ],
    refund: { type: Number, required: true },
    cost: Number,
  },
  { _id: false },
);

const SaleSchema = new Schema({
  invoiceNo: { type: String, required: true, unique: true },
  createdAt: { type: Date, default: Date.now, index: true },
  patient: { type: patientRef, default: null },
  items: { type: [SaleLineSchema], required: true },
  grandTotal: { type: Number, required: true },
  // Only on a discounted sale: the lines at full price, the discount in Rs and,
  // when it was given as a percentage, that percentage.
  subTotal: Number,
  discount: Number,
  discountPercent: Number,
  // Missing on sales made before costs were recorded; helpers/saleCost.js estimates those.
  costTotal: Number,
  soldBy: { type: userRef, required: true },
  // "doctor_order" only on sales made before doctor orders were removed.
  type: { type: String, enum: ["counter", "doctor_order"], default: "counter" },
  // The doctor whose prescription this was, when the pharmacist records one.
  // The sale then also appears in that doctor's record.
  doctor: { type: userRef, default: null },
  // When the sale was paid for a bill from the bill counter: the bill and who made it.
  bill: {
    type: new Schema({ _id: { type: Schema.Types.ObjectId, required: true }, billNo: String, by: userRef }, { _id: false }),
    default: undefined,
  },
  // Cash the customer handed over and the change given back, when typed in.
  // method: how it was paid (older sales have none: cash). cash and change only
  // for cash; reference: transaction id of a card / wallet / bank payment.
  payment: {
    _id: false,
    method: { type: String, enum: PAYMENT_METHODS },
    cash: Number,
    change: Number,
    reference: String,
  },
  // Returns against this invoice. Reports count a sale net of them.
  returns: { type: [SaleReturnSchema], default: [] },
  returnedTotal: { type: Number, default: 0 },
  returnedCost: { type: Number, default: 0 },
});

SaleSchema.index({ "patient._id": 1, createdAt: -1 });
SaleSchema.index({ "doctor._id": 1, createdAt: -1 });
SaleSchema.index({ "returns.at": 1 });
SaleSchema.index({ "bill.by._id": 1, createdAt: -1 });

module.exports = mongoose.model("Sale", SaleSchema);
