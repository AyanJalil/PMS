// The printed sale bill: the shop logo, shop name, address, phone, licence
// line, the closing lines and whether batch numbers are shown.
const Setting = require("../../models/Setting");
const { invalid, ok, wrapAll } = require("../../helpers/http");
const { str } = require("../../helpers/validate");
const { DEFAULT_MAX_DISCOUNT } = require("../../helpers/discount");
const { DEFAULT_BILL_LAYOUT, normalizeLayout } = require("../../helpers/billLayout");

const RECEIPT_DEFAULTS = {
  name: "Pharmacy",
  address: "",
  phone: "",
  licence: "",
  footer: "Thank you! Get well soon.",
  footerNote: "Please keep this receipt for returns.",
  showBatch: true,
  // A small picture above the shop name, as a data URL ("" = none). Kept in
  // the database: the server has no file storage.
  logo: "",
  // Where each part of the bill goes: rows of fields and the table's columns.
  layout: DEFAULT_BILL_LAYOUT,
  // The highest discount the POS may give, as a percentage of the bill.
  maxDiscountPercent: DEFAULT_MAX_DISCOUNT,
};
// Longest text each line may hold, so it still fits an 80 mm roll.
// The logo is shrunk in the browser before upload; this is a hard stop.
const LOGO_MAX = 300 * 1024;
const LOGO_TYPE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;

const LIMITS = { name: 40, address: 150, phone: 60, licence: 80, footer: 80, footerNote: 120 };

const receiptView = (doc) => ({
  ...RECEIPT_DEFAULTS,
  ...(doc?.value ?? {}),
  layout: normalizeLayout(doc?.value?.layout) ?? DEFAULT_BILL_LAYOUT,
  updatedAt: doc?.updatedAt ?? null,
  updatedBy: doc?.updatedBy?.name ? doc.updatedBy : null,
});

// GET /settings/receipt
exports.getReceipt = async (req, res) => {
  const doc = await Setting.findById("receipt").lean();
  return ok(res, receiptView(doc));
};

// PUT /settings/receipt   { name, address, phone, licence, footer, footerNote, showBatch, logo, layout, maxDiscountPercent }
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
  const prev = await Setting.findById("receipt").lean();
  // logo: a PNG / JPEG / WebP data URL, "" to remove it, left out to keep it.
  if (body.logo === undefined || body.logo === null) value.logo = prev?.value?.logo ?? "";
  else {
    const logo = typeof body.logo === "string" ? body.logo.trim() : "";
    if (logo && !LOGO_TYPE.test(logo)) invalid("The logo must be a PNG, JPEG or WebP picture");
    if (logo.length > LOGO_MAX) invalid("The logo picture is too large (at most 300 KB)");
    value.logo = logo;
  }
  // layout: { rows: [[field, field?], ...], columns: [...] }; left out = kept.
  if (body.layout === undefined || body.layout === null) value.layout = normalizeLayout(prev?.value?.layout) ?? DEFAULT_BILL_LAYOUT;
  else {
    value.layout = normalizeLayout(body.layout);
    if (!value.layout) invalid("The bill layout is not valid");
  }
  if (body.maxDiscountPercent === undefined || body.maxDiscountPercent === null || body.maxDiscountPercent === "") {
    value.maxDiscountPercent = prev?.value?.maxDiscountPercent ?? DEFAULT_MAX_DISCOUNT;
  } else {
    const max = Number(body.maxDiscountPercent);
    if (!Number.isFinite(max) || max < 0 || max > 100) invalid("Highest discount must be between 0 and 100%");
    value.maxDiscountPercent = Math.round(max * 100) / 100;
  }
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
