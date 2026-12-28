const mongoose = require("mongoose");
const { userRef } = require("./refs");
const { PURCHASE_REQUEST_STATUS } = require("../constants");

const { Schema } = mongoose;

// What the pharmacy will buy again, made by staff from one doctor's sales in a
// period (one row per medicine, quantity = what was sold, editable). It changes
// no stock: deliveries are entered with "Receive stock" on the medicine.
const PurchaseRequestSchema = new Schema(
  {
    requestNo: { type: String, required: true, unique: true },
    doctor: { type: userRef, required: true },
    period: {
      type: new Schema({ from: String, to: String }, { _id: false }),
      required: true,
    },
    items: [
      {
        _id: false,
        medicineId: { type: Schema.Types.ObjectId, ref: "Medicine", required: true },
        medicineName: String,
        company: String,
        formula: String,
        strength: String,
        dosageForm: String,
        soldQty: { type: Number, default: 0 }, // sold on the doctor's prescriptions in the period
        quantity: { type: Number, required: true, min: 1 }, // to buy
      },
    ],
    note: { type: String, default: "" },
    status: { type: String, enum: PURCHASE_REQUEST_STATUS, default: "pending", index: true },
    createdBy: { type: userRef, required: true },
    history: [{ _id: false, status: String, at: Date, by: { type: userRef } }],
  },
  { timestamps: true },
);

PurchaseRequestSchema.index({ "doctor._id": 1, createdAt: -1 });

const PurchaseRequest = mongoose.model("PurchaseRequest", PurchaseRequestSchema);

// Requests saved before the current design have no period or items: queries leave them out.
PurchaseRequest.CURRENT = { "period.from": { $exists: true } };

module.exports = PurchaseRequest;
