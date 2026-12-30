// The text on the printed sale bill: shop name, address, phone, licence line,
// the closing lines and whether batch numbers are shown.
const Setting = require("../../models/Setting");
const { invalid, ok, wrapAll } = require("../../helpers/http");
const { str } = require("../../helpers/validate");

const RECEIPT_DEFAULTS = {
  name: "Pharmacy",
  address: "",
  phone: "",
  licence: "",
  footer: "Thank you! Get well soon.",
  footerNote: "Please keep this receipt for returns.",
  showBatch: true,
};
// Longest text each line may hold, so it still fits an 80 mm roll.
const LIMITS = { name: 40, address: 150, phone: 60, licence: 80, footer: 80, footerNote: 120 };

const receiptView = (doc) => ({
  ...RECEIPT_DEFAULTS,
  ...(doc?.value ?? {}),
  updatedAt: doc?.updatedAt ?? null,
  updatedBy: doc?.updatedBy?.name ? doc.updatedBy : null,
});

// GET /settings/receipt
exports.getReceipt = async (req, res) => {
  const doc = await Setting.findById("receipt").lean();
  return ok(res, receiptView(doc));
};

// PUT /settings/receipt   { name, address, phone, licence, footer, footerNote, showBatch }
exports.updateReceipt = async (req, res) => {
  const body = req.body ?? {};
  const value = {};
  for (const [key, max] of Object.entries(LIMITS)) {
    const v = str(body[key]);
    if (v.length > max) invalid(`${LABELS[key]} can be at most ${max} characters`);
    value[key] = v;
  }
  if (!value.name) invalid("Shop name is required");
  value.showBatch = body.showBatch !== false;
  const doc = await Setting.findByIdAndUpdate(
    "receipt",
    { $set: { value, updatedBy: { _id: req.user._id, name: req.user.name } } },
    { new: true, upsert: true, setDefaultsOnInsert: true },
  ).lean();
  return ok(res, receiptView(doc), "Bill settings saved");
};

const LABELS = {
  name: "Shop name",
  address: "Address",
  phone: "Phone",
  licence: "Licence line",
  footer: "Thank-you line",
  footerNote: "Note line",
};

module.exports = wrapAll(exports);
