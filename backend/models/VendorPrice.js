const mongoose = require("mongoose");
const { userRef } = require("./refs");

const { Schema } = mongoose;

// What one vendor charges for one medicine, per unit (like the medicine's
// purchase cost). Entered by the admin, and updated from the vendor's bill
// each time one of their orders is received. isDefault: this vendor is the
// one picked for the medicine on a new purchase request (one per medicine);
// without a default the lowest price wins.
const VendorPriceSchema = new Schema(
  {
    vendorId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    medicineId: { type: Schema.Types.ObjectId, ref: "Medicine", required: true },
    price: { type: Number, min: 0, default: null }, // per unit; null = not known yet
    isDefault: { type: Boolean, default: false },
    source: { type: String, enum: ["admin", "bill"], default: "admin" }, // who set the price last
    updatedBy: { type: userRef },
  },
  { timestamps: true },
);

VendorPriceSchema.index({ vendorId: 1, medicineId: 1 }, { unique: true });
VendorPriceSchema.index({ medicineId: 1 });

module.exports = mongoose.model("VendorPrice", VendorPriceSchema);
