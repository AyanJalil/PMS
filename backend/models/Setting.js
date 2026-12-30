const mongoose = require("mongoose");

// Shop-wide settings, one document per kind (for now only "receipt": the text
// printed on the sale bill). Admins edit them; staff read them to print.
const SettingSchema = new mongoose.Schema(
  {
    _id: { type: String, required: true },
    value: { type: mongoose.Schema.Types.Mixed, default: {} },
    updatedBy: { _id: mongoose.Schema.Types.ObjectId, name: String },
  },
  { timestamps: true, minimize: false },
);

module.exports = mongoose.model("Setting", SettingSchema);
