const mongoose = require("mongoose");
const { userRef, patientRef } = require("./refs");
const { BILL_STATUS } = require("../constants");

const { Schema } = mongoose;

// A bill made at the bill counter. It does not touch stock or money: it waits
// as a pending bill until the cash counter opens it and takes the payment,
// which makes the sale (and deducts the stock) and marks the bill paid. The
// lines keep the prices shown at the bill counter; the sale charges the prices
// of the moment it is paid, normally the same.
const BillLineSchema = new Schema(
  {
    _id: false,
    medicineId: { type: Schema.Types.ObjectId, ref: "Medicine", required: true },
    medicineName: String,
    company: String,
    formula: String,
    strength: String,
    dosageForm: String,
    quantity: { type: Number, default: 0 }, // loose units
    boxes: { type: Number, default: 0 }, // whole boxes
    packSize: Number,
    unitPrice: Number,
    boxPrice: Number,
    lineTotal: Number,
  },
);

const BillSchema = new Schema({
  billNo: { type: String, required: true, unique: true },
  status: { type: String, enum: BILL_STATUS, default: "pending", index: true },
  createdAt: { type: Date, default: Date.now, index: true },
  createdBy: { type: userRef, required: true },
  shiftId: { type: Schema.Types.ObjectId, ref: "DrawerSession" },
  patient: { type: patientRef, default: null },
  doctor: { type: userRef, default: null },
  items: { type: [BillLineSchema], required: true },
  subTotal: Number,
  discountPercent: Number,
  discount: Number,
  total: Number,
  // Paid: when, by whom (the cash counter) and the sale it became.
  paidAt: Date,
  paidBy: userRef,
  saleId: { type: Schema.Types.ObjectId, ref: "Sale" },
  invoiceNo: String,
  cancelledAt: Date,
  cancelledBy: userRef,
});

BillSchema.index({ "createdBy._id": 1, createdAt: -1 });

module.exports = mongoose.model("Bill", BillSchema);
