const mongoose = require("mongoose");
const { USER_ROLE } = require("../constants");

const UserSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    password: { type: String, required: true }, // bcrypt hash
    role: { type: String, enum: Object.values(USER_ROLE), required: true },
    isActive: { type: Boolean, default: true },
    lastLoginAt: { type: Date, default: null },
    createdBy: { type: String, default: null }, // name of the admin who added the account
    // Vendors only: the companies (GSK, Abbott…) whose medicines they supply.
    companies: { type: [String], default: undefined },
  },
  { timestamps: true },
);

module.exports = mongoose.model("User", UserSchema);
