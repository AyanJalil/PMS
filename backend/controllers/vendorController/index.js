const Medicine = require("../../models/Medicine");
const User = require("../../models/User");
const VendorPrice = require("../../models/VendorPrice");
const { USER_ROLE } = require("../../constants");
const { invalid, notFound, ok, wrapAll } = require("../../helpers/http");
const { objectId, searchRegex, str } = require("../../helpers/validate");
const { activeVendors, vendorOptions } = require("../../helpers/vendorChoice");
const { round4 } = require("../../helpers/pack");
const { userRef } = require("../../helpers/stock");
const { readCompanies } = require("../../helpers/companies");

async function findVendor(id) {
  const v = await User.findById(objectId(id, "Vendor"));
  if (!v || v.role !== USER_ROLE.VENDOR) notFound("Vendor");
  return v;
}

const medView = (m) => ({
  id: m._id.toString(),
  name: m.name,
  strength: m.strength,
  company: m.company,
  formula: m.formula,
  dosageForm: m.dosageForm,
  packSize: m.packSize ?? 0,
  purchaseCost: m.purchaseCost,
});

// Lowest known price among a medicine's options (null: none known).
const lowestOf = (options) => {
  const priced = options.filter((o) => o.price != null).map((o) => o.price);
  return priced.length ? Math.min(...priced) : null;
};

// GET /vendors/medicines?vendorId=&company=&formula=&search=
// Medicines of the inventory with the vendors who can supply them, their
// prices (per unit), the default and the one a new request would pick.
// With vendorId: only the medicines that vendor supplies.
exports.medicines = async (req, res) => {
  const query = {};
  const company = str(req.query.company);
  const formula = str(req.query.formula);
  if (company) query.company = company;
  if (formula) query.formula = formula;
  const rx = searchRegex(req.query.search);
  if (rx) query.$or = [{ name: rx }, { brandName: rx }, { company: rx }, { formula: rx }];
  const meds = await Medicine.find(query, { name: 1, strength: 1, company: 1, formula: 1, dosageForm: 1, packSize: 1, purchaseCost: 1 })
    .sort({ company: 1, name: 1 })
    .lean();
  const vendors = await activeVendors();
  const choices = await vendorOptions(meds.map((m) => ({ id: m._id, company: m.company })), vendors);
  const vendorId = str(req.query.vendorId);
  if (vendorId) objectId(vendorId, "Vendor");
  const rows = meds
    .map((m, i) => ({ medicine: medView(m), ...choices[i], lowest: lowestOf(choices[i].options) }))
    .filter((r) => !vendorId || r.options.some((o) => o.vendorId === vendorId));
  return ok(res, rows);
};

// GET /vendors/options?medicineIds=a,b&companies=GSK,Abbott
// For a new purchase request: each medicine's vendors and the one picked,
// and for new medicines (not in the inventory) the vendors of their company.
exports.options = async (req, res) => {
  const ids = str(req.query.medicineIds).split(",").map((s) => s.trim()).filter(Boolean).slice(0, 500);
  const companies = str(req.query.companies).split(",").map((s) => s.trim()).filter(Boolean).slice(0, 200);
  ids.forEach((id) => objectId(id, "Medicine"));
  const meds = await Medicine.find({ _id: { $in: ids } }, { company: 1 }).lean();
  const vendors = await activeVendors();
  const [medChoices, companyChoices] = await Promise.all([
    vendorOptions(meds.map((m) => ({ id: m._id, company: m.company })), vendors),
    vendorOptions(companies.map((c) => ({ company: c })), vendors),
  ]);
  return ok(res, {
    vendors: vendors.map((v) => ({ id: v._id.toString(), name: v.name, companies: v.companies ?? [] })),
    medicines: Object.fromEntries(meds.map((m, i) => [m._id.toString(), medChoices[i]])),
    companies: Object.fromEntries(companies.map((c, i) => [c, companyChoices[i]])),
  });
};

// PUT /vendors/:id/companies  { companies: ["GSK", "Abbott"] }
exports.setCompanies = async (req, res) => {
  const v = await findVendor(req.params.id);
  v.companies = readCompanies(req.body.companies);
  await v.save();
  return ok(res, { id: v._id.toString(), companies: v.companies }, `${v.name}: ${v.companies.length} compan${v.companies.length === 1 ? "y" : "ies"}`);
};

// PUT /vendors/:id/prices  { prices: [{ medicineId, price }] }
// price per unit; null or "" clears it (a default vendor stays default).
exports.setPrices = async (req, res) => {
  const v = await findVendor(req.params.id);
  const input = req.body.prices;
  if (!Array.isArray(input) || input.length === 0) invalid("Enter at least one price");
  const ids = input.map((p) => objectId(p?.medicineId, "Medicine"));
  if (new Set(ids).size !== ids.length) invalid("The same medicine is listed twice");
  const meds = await Medicine.find({ _id: { $in: ids } }, { name: 1 }).lean();
  const names = new Map(meds.map((m) => [m._id.toString(), m.name]));
  const by = userRef(req.user);
  const ops = input.map((p, i) => {
    const name = names.get(ids[i]);
    if (!name) notFound("Medicine");
    let price = null;
    if (p.price !== null && p.price !== undefined && p.price !== "") {
      price = Number(p.price);
      if (!Number.isFinite(price) || price <= 0) invalid(`Price of ${name} must be more than 0`);
      price = round4(price);
    }
    return {
      updateOne: {
        filter: { vendorId: v._id, medicineId: ids[i] },
        update: { $set: { price, source: "admin", updatedBy: by } },
        upsert: true,
      },
    };
  });
  await VendorPrice.bulkWrite(ops);
  // A row with no price and no default says nothing: drop it.
  await VendorPrice.deleteMany({ vendorId: v._id, medicineId: { $in: ids }, price: null, isDefault: false });
  return ok(res, {}, `${input.length} price(s) saved for ${v.name}`);
};

// PUT /vendors/:id/default  { medicineId, isDefault }
// The default vendor is picked for the medicine on new requests, whatever
// the prices; one per medicine.
exports.setDefault = async (req, res) => {
  const v = await findVendor(req.params.id);
  if (!v.isActive) invalid(`${v.name}'s account is disabled`);
  const mid = objectId(req.body.medicineId, "Medicine");
  const m = await Medicine.findById(mid, { name: 1 }).lean();
  if (!m) notFound("Medicine");
  const on = req.body.isDefault === true;
  if (on) {
    await VendorPrice.updateMany({ medicineId: mid, vendorId: { $ne: v._id } }, { $set: { isDefault: false } });
    await VendorPrice.updateOne({ vendorId: v._id, medicineId: mid }, { $set: { isDefault: true, updatedBy: userRef(req.user) } }, { upsert: true });
  } else {
    await VendorPrice.updateOne({ vendorId: v._id, medicineId: mid }, { $set: { isDefault: false } });
    await VendorPrice.deleteMany({ vendorId: v._id, medicineId: mid, price: null, isDefault: false });
  }
  return ok(res, {}, on ? `${v.name} is now the default vendor for ${m.name}` : `${v.name} is no longer the default for ${m.name}`);
};

module.exports = wrapAll(exports);
