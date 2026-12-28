const Sale = require("../../models/Sale");
const { invalid, notFound, ok, wrapAll } = require("../../helpers/http");
const { dayRange } = require("../../helpers/dates");
const { findProcessed, markProcessed } = require("../../helpers/idempotency");
const { createSale } = require("../../helpers/stock");
const { byMedicine, totalsOf, withProfit } = require("../../helpers/saleCost");
const { today } = require("../../helpers/dates");
const { runTxn } = require("../../helpers/txn");
const { objectId, searchRegex, str } = require("../../helpers/validate");

const ymd = (v, label) => {
  const s = str(v);
  if (s && !/^\d{4}-\d{2}-\d{2}$/.test(s)) invalid(`${label} is not a valid date`);
  return s;
};

// GET /sales?date=&from=&to=&search=&doctorId=
exports.list = async (req, res) => {
  const date = ymd(req.query.date, "Date");
  const from = ymd(req.query.from, "From") || date;
  const to = ymd(req.query.to, "To") || date || from;
  const query = {};
  if (from || to) {
    const [start] = dayRange(from || to);
    const [, end] = dayRange(to || from);
    query.createdAt = { $gte: start, $lte: end };
  }
  const rx = searchRegex(req.query.search);
  if (rx) query.$or = [{ invoiceNo: rx }, { "patient.name": rx }, { "patient.phone": rx }, { "doctor.name": rx }];
  const doctorId = str(req.query.doctorId);
  if (doctorId) query["doctor._id"] = objectId(doctorId, "Doctor");
  return ok(res, await withProfit(await Sale.find(query).sort({ createdAt: -1 }).limit(1000).lean()));
};

// GET /sales/by-medicine?from=&to=&search=&company=   One row per medicine sold:
// company, quantity, cost, sale amount, profit and margin. Defaults to today.
exports.byMedicine = async (req, res) => {
  const from = ymd(req.query.from, "From") || today();
  const to = ymd(req.query.to, "To") || from;
  if (from > to) invalid("From date must be before To date");
  const [start] = dayRange(from);
  const [, end] = dayRange(to);
  const sales = await withProfit(await Sale.find({ createdAt: { $gte: start, $lte: end } }).lean());
  const { rows: all, costEstimated } = byMedicine(sales);
  const companies = [...new Set(all.map((r) => r.company).filter(Boolean))].sort();
  const rx = searchRegex(req.query.search);
  const company = str(req.query.company);
  const rows = all.filter(
    (r) =>
      (!company || r.company === company) &&
      (!rx || rx.test(r.medicineName) || rx.test(r.company ?? "") || rx.test(r.formula ?? "")),
  );
  return ok(res, { from, to, salesCount: sales.length, companies, rows, totals: totalsOf(rows), costEstimated });
};

exports.get = async (req, res) => {
  const sale = await Sale.findById(objectId(req.params.id, "Invoice")).lean();
  if (!sale) notFound("Invoice");
  return ok(res, await withProfit(sale));
};

// POST /sales  { patientId?, doctorId?, items[{ medicineId, quantity }], clientRequestId }
exports.create = async (req, res) => {
  const key = str(req.body.clientRequestId);
  const prev = await findProcessed(key, req.user._id);
  if (prev) return ok(res, await Sale.findById(prev).lean(), "Sale already recorded");

  const sale = await runTxn(async (session) => {
    const s = await createSale({
      patientId: req.body.patientId,
      doctorId: req.body.doctorId,
      items: req.body.items,
      by: req.user,
      session,
    });
    await markProcessed(key, req.user._id, "sale", s._id, session);
    return s;
  });
  return ok(res, sale, "Sale completed");
};

module.exports = wrapAll(exports);
