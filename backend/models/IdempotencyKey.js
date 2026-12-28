const mongoose = require("mongoose");

const IdempotencyKeySchema = new mongoose.Schema({
  key: { type: String, required: true },
  userId: { type: mongoose.Schema.Types.ObjectId, required: true },
  kind: { type: String, required: true }, // sale | purchaseRequest
  refId: { type: mongoose.Schema.Types.ObjectId, required: true },
  createdAt: { type: Date, default: Date.now, expires: 60 * 60 * 24 * 7 },
});

IdempotencyKeySchema.index({ key: 1, userId: 1 }, { unique: true });

module.exports = mongoose.model("IdempotencyKey", IdempotencyKeySchema);
