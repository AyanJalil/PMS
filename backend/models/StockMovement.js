const mongoose = require("mongoose");
const { userRef } = require("./refs");

// Stock ledger: every change to a batch quantity has a row here. Sale rows
// point at the sale, so every deduction is traceable to its invoice.
const StockMovementSchema = new mongoose.Schema({
  at: { type: Date, default: Date.now },
  medicineId: { type: mongoose.Schema.Types.ObjectId, ref: "Medicine", required: true },
  batchNo: { type: String, required: true },
  change: { type: Number, required: true }, // + received or returned, - sold
  reason: { type: String, enum: ["opening", "receipt", "sale", "return"], required: true },
  refId: { type: mongoose.Schema.Types.ObjectId, ref: "Sale" },
  refNo: String, // invoice number, or return number for a return
  note: String,
  by: { type: userRef, required: true },
});

StockMovementSchema.index({ medicineId: 1, at: -1 });

module.exports = mongoose.model("StockMovement", StockMovementSchema);
