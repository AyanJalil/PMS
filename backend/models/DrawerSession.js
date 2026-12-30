const mongoose = require("mongoose");
const { userRef } = require("./refs");
const { SHIFTS } = require("../constants");

const { Schema } = mongoose;

// A shift at the counter, with its cash drawer. The pharmacist starts it by
// picking morning or evening and the cash already in the drawer, and closes it
// with the cash counted: that closing is the shift record. Only one shift is
// open at a time, so the next one can start only after this one is closed.
// Sales and refunds in between are read from the sales by time, so nothing on
// a sale has to point here. Cash put in or taken out for other reasons (change
// float, expenses) is recorded as moves.
const DrawerMoveSchema = new Schema(
  {
    at: { type: Date, default: Date.now },
    by: { type: userRef, required: true },
    type: { type: String, enum: ["in", "out"], required: true },
    amount: { type: Number, required: true, min: 0.01 },
    note: String,
  },
  { _id: false },
);

const DrawerSessionSchema = new Schema({
  status: { type: String, enum: ["open", "closed"], default: "open" },
  shift: { type: String, enum: SHIFTS, required: true },
  openedAt: { type: Date, default: Date.now, index: true },
  openedBy: { type: userRef, required: true },
  openingCash: { type: Number, required: true, min: 0 },
  moves: { type: [DrawerMoveSchema], default: [] },
  closedAt: Date,
  closedBy: userRef,
  // Figures fixed when the drawer is closed.
  summary: {
    salesCount: Number,
    salesTotal: Number,
    cashSalesTotal: Number, // the part of salesTotal paid in cash
    byMethod: { type: Object }, // sales total per payment method
    refundsCount: Number,
    refundsTotal: Number,
    cashIn: Number,
    cashOut: Number,
    expectedCash: Number,
  },
  countedCash: Number,
  difference: Number, // counted - expected: + over, - short
  note: String,
});

// Only one drawer can be open at a time.
DrawerSessionSchema.index({ status: 1 }, { unique: true, partialFilterExpression: { status: "open" } });

module.exports = mongoose.model("DrawerSession", DrawerSessionSchema);
