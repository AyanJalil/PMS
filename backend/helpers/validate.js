const mongoose = require("mongoose");
const { parseISO, isValid } = require("date-fns");
const { invalid } = require("./http");

const str = (v) => (typeof v === "string" ? v.trim() : v == null ? "" : String(v).trim());

const required = (v, label) => {
  const s = str(v);
  if (!s) invalid(`${label} is required`);
  return s;
};

const positiveInt = (v, label) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) invalid(`${label} must be a whole number greater than 0`);
  return n;
};

const nonNegative = (v, label) => {
  const n = Number(v);
  if (v === "" || v == null || !Number.isFinite(n) || n < 0) invalid(`${label} must be 0 or more`);
  return Math.round(n * 100) / 100;
};

const validDate = (v, label) => {
  const s = required(v, label);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || !isValid(parseISO(s))) invalid(`${label} is not a valid date`);
  return s;
};

const objectId = (v, label) => {
  const s = str(v);
  if (!mongoose.isValidObjectId(s)) invalid(`${label} is not valid`);
  return s;
};

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Case-insensitive "contains" regex for search boxes, or null when empty. */
const searchRegex = (q) => {
  const s = str(q);
  return s ? new RegExp(escapeRegex(s), "i") : null;
};

module.exports = { str, required, positiveInt, nonNegative, validDate, objectId, searchRegex };
