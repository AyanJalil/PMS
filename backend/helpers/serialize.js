const mongoose = require("mongoose");

// Internal fields that never leave the API.
const HIDDEN = new Set(["__v", "password", "key", "phoneDigits"]);

/**
 * Shape a document (or lean object) the way the frontend types expect it:
 * `_id` becomes `id`, ObjectIds become strings, internal fields are dropped.
 */
function serialize(value) {
  if (value == null) return value;
  if (Array.isArray(value)) return value.map(serialize);
  if (value instanceof mongoose.Types.ObjectId) return value.toString();
  if (value instanceof Date) return value.toISOString();
  if (typeof value.toObject === "function") return serialize(value.toObject());
  if (typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (HIDDEN.has(k)) continue;
      if (k === "_id") out.id = serialize(v);
      else out[k] = serialize(v);
    }
    return out;
  }
  return value;
}

module.exports = { serialize };
