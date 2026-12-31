const mongoose = require("mongoose");
const { userRef } = require("./refs");
const { PURCHASE_REQUEST_SOURCES, PURCHASE_REQUEST_STATUS, VENDOR_PAYMENT_STATUS } = require("../constants");

const { Schema } = mongoose;

// What the pharmacy will buy again, made by staff from one doctor's sales in a
// period (one row per medicine, quantity = what was sold, editable). It changes
// no stock: deliveries are entered with "Receive stock" on the medicine.
const PurchaseRequestSchema = new Schema(
  {
    requestNo: { type: String, required: true, unique: true },
    // Both missing on an order the admin made by hand (picked medicines).
    doctor: { type: userRef },
    period: { type: new Schema({ from: String, to: String }, { _id: false }) },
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
        // Not in the inventory yet: medicineId is reserved for it, and the
        // medicine is added (with a sale price) when the order is received.
        newMedicine: { type: Boolean, default: false },
      },
    ],
    note: { type: String, default: "" },
    status: { type: String, enum: PURCHASE_REQUEST_STATUS, default: "pending", index: true },
    // staff = a vendor order made by the admin; doctor = a doctor's own request,
    // handled by the admin alone (no vendor, bill or payment). Older documents
    // have none: see sourceOf in the controller.
    source: { type: String, enum: PURCHASE_REQUEST_SOURCES },
    // The supplier it was ordered from (set when marked ordered).
    vendor: { type: userRef },
    // The vendor's bill, written when dispatching: their price for each line.
    bill: {
      type: new Schema(
        {
          items: [
            {
              _id: false,
              medicineId: { type: Schema.Types.ObjectId, ref: "Medicine" },
              medicineName: String,
              quantity: Number,
              unitPrice: Number,
              amount: Number,
            },
          ],
          total: Number,
          at: Date,
          by: { type: userRef },
        },
        { _id: false },
      ),
    },
    // Whether the admin has paid the vendor's bill (set when received).
    payment: {
      type: new Schema(
        { status: { type: String, enum: VENDOR_PAYMENT_STATUS }, paidAt: Date, paidBy: { type: userRef } },
        { _id: false },
      ),
    },
    // Prices changed in the inventory when it was received (old -> new).
    priceUpdates: [
      {
        _id: false,
        medicineId: { type: Schema.Types.ObjectId, ref: "Medicine" },
        medicineName: String,
        oldPurchaseCost: Number,
        purchaseCost: Number,
        oldSalePrice: Number,
        salePrice: Number,
        stockUpdated: Number, // units already in stock that took the new cost
        added: Boolean, // a new medicine, added to the inventory on receiving
      },
    ],
    // Stock put into the inventory from this order (one batch per line).
    // Empty on orders received before stock was added on receiving.
    stockReceived: [
      {
        _id: false,
        medicineId: { type: Schema.Types.ObjectId, ref: "Medicine" },
        medicineName: String,
        batchNo: String,
        expiryDate: String,
        quantity: Number,
        purchaseCost: Number,
      },
    ],
    stockReceivedAt: Date,
    createdBy: { type: userRef, required: true },
    history: [{ _id: false, status: String, at: Date, by: { type: userRef } }],
  },
  { timestamps: true },
);

PurchaseRequestSchema.index({ "doctor._id": 1, createdAt: -1 });
PurchaseRequestSchema.index({ "vendor._id": 1, createdAt: -1 });

const PurchaseRequest = mongoose.model("PurchaseRequest", PurchaseRequestSchema);

// Requests saved before the current design have no period or source: queries
// leave them out. Orders made by hand have a source but no period.
PurchaseRequest.CURRENT = { $or: [{ "period.from": { $exists: true } }, { source: { $exists: true } }] };

module.exports = PurchaseRequest;
