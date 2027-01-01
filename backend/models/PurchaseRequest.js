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
        quantity: { type: Number, required: true, min: 1 }, // to buy, in boxes when packSize is set
        // Units in each one ordered: the box size when ordered by the box.
        // Missing (or 1): ordered in units.
        packSize: Number,
        // A new medicine's own box size (0: sold in units only).
        newPackSize: Number,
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
    // A pending request made for one vendor (its medicines' default or
    // cheapest vendor): the vendor it is sent to unless the admin picks another.
    plannedVendor: { type: userRef },
    // The old bill: what the order costs at the inventory's purchase cost,
    // written when it is sent to the vendor. unitPrice is null on a new
    // medicine (no cost yet). The vendor starts from it; their bill is below.
    orderBill: {
      type: new Schema(
        {
          items: [
            {
              _id: false,
              medicineId: { type: Schema.Types.ObjectId, ref: "Medicine" },
              medicineName: String,
              quantity: Number, // as ordered: boxes when packSize is set
              packSize: Number,
              unitPrice: Number, // per box when packSize is set; null = no price yet
              amount: Number,
            },
          ],
          total: Number, // of the priced lines
          at: Date,
          by: { type: userRef },
        },
        { _id: false },
      ),
    },
    // The new bill: the vendor's, written when dispatching: their price for each line.
    bill: {
      type: new Schema(
        {
          items: [
            {
              _id: false,
              medicineId: { type: Schema.Types.ObjectId, ref: "Medicine" },
              medicineName: String,
              quantity: Number, // as ordered: boxes when packSize is set
              packSize: Number,
              unitPrice: Number, // per box when packSize is set
              amount: Number,
            },
          ],
          // Lines of the order the vendor cannot supply: not on the bill,
          // not received. reason: theirs, may be empty.
          rejected: [
            {
              _id: false,
              medicineId: { type: Schema.Types.ObjectId, ref: "Medicine" },
              medicineName: String,
              company: String,
              quantity: Number, // as ordered: boxes when packSize is set
              packSize: Number,
              reason: String,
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
        oldPackPrice: Number,
        packPrice: Number,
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
        quantity: Number, // units
        boxes: Number, // when received by the box: quantity = boxes x packSize
        packSize: Number,
        purchaseCost: Number, // per unit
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
