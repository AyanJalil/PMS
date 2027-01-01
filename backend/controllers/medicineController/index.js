const Medicine = require("../../models/Medicine");
const StockMovement = require("../../models/StockMovement");
const { appConfig } = require("../../configs/app.config");
const { DOSAGE_FORMS } = require("../../constants");
const { conflict, invalid, notFound, ok, wrapAll } = require("../../helpers/http");
const { daysUntil, isExpired, today } = require("../../helpers/dates");
const { addToBatch, forRole, withStock } = require("../../helpers/stock");
const { runTxn } = require("../../helpers/txn");
const { readPack, round4, unitSize } = require("../../helpers/pack");
const { nonNegative, objectId, positiveInt, required, searchRegex, str, validDate } = require("../../helpers/validate");

const SEARCH_FIELDS = {
  any: ["name", "brandName", "company", "formula"],
  name: ["name", "brandName"],
  company: ["company"],
  formula: ["formula"],
};

const FILTERS = {
  all: () => true,
  available: (m) => m.availableQty > 0,
  low: (m) => m.isLowStock,
  out: (m) => m.availableQty === 0,
  expired: (m) => m.expiredQty > 0,
  near_expiry: (m) => {
    const t = today();
    return m.batches.some(
      (b) => b.quantity > 0 && !isExpired(b.expiryDate) && daysUntil(b.expiryDate, t) <= appConfig.nearExpiryDays,
    );
  },
};

const readBody = (body) => {
  const dosageForm = str(body.dosageForm);
  if (dosageForm && !DOSAGE_FORMS.includes(dosageForm)) invalid("Unknown dosage form");
  return {
    name: required(body.name, "Medicine name"),
    brandName: str(body.brandName),
    company: required(body.company, "Company"),
    formula: required(body.formula, "Formula"),
    strength: str(body.strength),
    dosageForm,
    purchaseCost: nonNegative(body.purchaseCost, "Purchase cost"),
    salePrice: nonNegative(body.salePrice, "Sale price"),
    minStock: Math.floor(nonNegative(body.minStock, "Minimum stock")),
    ...readPack(body),
  };
};

const ensureUnique = async (fields, exceptId) => {
  const key = Medicine.keyFor(fields.name, fields.company, fields.strength);
  const dup = await Medicine.findOne({ key, ...(exceptId ? { _id: { $ne: exceptId } } : {}) }).lean();
  if (dup) conflict(`${dup.name} ${dup.strength || ""} by ${dup.company} already exists`.replace(/\s+/g, " "));
  return key;
};

const findOr404 = async (id) => {
  const m = await Medicine.findById(objectId(id, "Medicine"));
  if (!m) notFound("Medicine");
  return m;
};

// GET /medicines?search=&field=&filter=
exports.list = async (req, res) => {
  const rx = searchRegex(req.query.search);
  const fields = SEARCH_FIELDS[req.query.field] ?? SEARCH_FIELDS.any;
  const filter = FILTERS[req.query.filter] ?? FILTERS.all;
  const query = rx ? { $or: fields.map((f) => ({ [f]: rx })) } : {};
  const meds = await Medicine.find(query).sort({ name: 1 }).lean();
  return ok(
    res,
    meds
      .map(withStock)
      .filter(filter)
      .map((m) => forRole(m, req.user.role)),
  );
};

exports.get = async (req, res) => {
  const m = await Medicine.findById(objectId(req.params.id, "Medicine")).lean();
  if (!m) notFound("Medicine");
  return ok(res, forRole(withStock(m), req.user.role));
};

exports.create = async (req, res) => {
  const fields = readBody(req.body);
  const key = await ensureUnique(fields);
  const ob = req.body.openingBatch;
  // unit "box": the quantity is in boxes (purchase cost stays per unit).
  const opening =
    ob && (ob.batchNo || ob.quantity)
      ? {
          batchNo: required(ob.batchNo, "Batch number"),
          expiryDate: validDate(ob.expiryDate, "Expiry date"),
          quantity: positiveInt(ob.quantity, "Opening quantity") * unitSize(ob.unit, fields, "Opening stock"),
          purchaseCost: fields.purchaseCost,
        }
      : null;
  if (opening && isExpired(opening.expiryDate)) invalid("The opening batch is already expired");

  const medicine = await runTxn(async (session) => {
    const m = new Medicine({
      ...fields,
      key,
      priceHistory: [
        { changedBy: req.user.name, purchaseCost: fields.purchaseCost, salePrice: fields.salePrice, packPrice: fields.packPrice ?? undefined },
      ],
    });
    const movement = opening ? addToBatch(m, opening, req.user, "opening") : null;
    await m.save({ session });
    if (movement) await movement.save({ session });
    return m;
  });
  return ok(res, withStock(medicine), "Medicine added");
};

exports.update = async (req, res) => {
  const m = await findOr404(req.params.id);
  const fields = readBody(req.body);
  const key = await ensureUnique(fields, m._id);
  const priceChanged =
    fields.purchaseCost !== m.purchaseCost || fields.salePrice !== m.salePrice || fields.packPrice !== (m.packPrice ?? null);
  m.set({ ...fields, key });
  // Sales store their own unit price, so this only affects new sales.
  if (priceChanged)
    m.priceHistory.push({
      changedBy: req.user.name,
      purchaseCost: fields.purchaseCost,
      salePrice: fields.salePrice,
      packPrice: fields.packPrice ?? undefined,
    });
  await m.save();
  return ok(res, withStock(m), "Medicine updated");
};

// POST /medicines/:id/receive  { batchNo, expiryDate, quantity, unit?, purchaseCost?, note? }
// unit "box": quantity is boxes and purchaseCost is the price of one box.
exports.receive = async (req, res) => {
  const expiryDate = validDate(req.body.expiryDate, "Expiry date");
  if (isExpired(expiryDate)) invalid("This batch is already expired and cannot be received");
  const input = {
    batchNo: required(req.body.batchNo, "Batch number"),
    expiryDate,
    quantity: positiveInt(req.body.quantity, "Quantity"),
    note: str(req.body.note),
  };
  const medicine = await runTxn(async (session) => {
    const m = await Medicine.findById(objectId(req.params.id, "Medicine")).session(session);
    if (!m) notFound("Medicine");
    const size = unitSize(req.body.unit, m, m.name);
    input.quantity *= size;
    input.purchaseCost =
      req.body.purchaseCost === undefined || req.body.purchaseCost === ""
        ? m.purchaseCost
        : round4(nonNegative(req.body.purchaseCost, "Purchase cost") / size);
    if (size > 1) input.note = [`${req.body.quantity} box of ${size}`, input.note].filter(Boolean).join(" · ");
    const movement = addToBatch(m, input, req.user, "receipt");
    await m.save({ session });
    await movement.save({ session });
    return m;
  });
  return ok(res, withStock(medicine), "Stock received");
};

exports.movements = async (req, res) => {
  const id = objectId(req.params.id, "Medicine");
  if (!(await Medicine.exists({ _id: id }))) notFound("Medicine");
  return ok(res, await StockMovement.find({ medicineId: id }).sort({ at: -1 }).limit(500).lean());
};

module.exports = wrapAll(exports);
