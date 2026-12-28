const mongoose = require("mongoose");

const PatientSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    phone: { type: String, required: true, trim: true },
    phoneDigits: { type: String, required: true, index: true }, // for duplicate checks
    identifier: { type: String, default: "", trim: true }, // optional MR / patient ID
  },
  { timestamps: true },
);

PatientSchema.index({ name: 1 });
PatientSchema.index(
  { identifier: 1 },
  { unique: true, partialFilterExpression: { identifier: { $type: "string", $gt: "" } } },
);

module.exports = mongoose.model("Patient", PatientSchema);
