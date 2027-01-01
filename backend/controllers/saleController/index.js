const Sale = require("../../models/Sale");
const Bill = require("../../models/Bill");
const { conflict, invalid, notFound, ok, wrapAll } = require("../../helpers/http");
const { dayRange } = require("../../helpers/dates");
const { findProcessed, markProcessed } = require("../../helpers/idempotency");
const { createSale } = require("../../helpers/stock");
const { createReturn } = require("../../helpers/saleReturn");
const { invoiceNoOf, peekSeq } = require("../../helpers/counters");
const { requireCashShift } = require("../../helpers/shift");
const { byMedicine, forCashier, totalsOf, withProfit } = require("../../helpers/saleCost");
const { USER_ROLE } = require("../../constants");
const { today } = require("../../helpers/dates");
const { runTxn } = require("../../helpers/txn");
const { objectId, searchRegex, str } = require("../../helpers/validate");
const { PAYMENT_METHODS } = require("../../constants");

// Pharmacists get sales without costs and profit (see forCashier).
const shown = (req, data) => (req.user.role === USER_ROLE.ADMIN ? data : forCashier(data));

const ymd = (v, label) => {
  const s = str(v);
  if (s && !/^\d{4}-\d{2}-\d{2}$/.test(s)) invalid(`${label} is not a valid date`);
  return s;
};

// GET /sales?date=&from=&to=&search=&doctorId=&paymentMethod=&soldBy=
// soldBy: "me" (the signed-in user's own sales, a pharmacist's My Sales: those
// they took payment for and those paid for their bills) or a user id.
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
  const method = str(req.query.paymentMethod);
  if (method) {
    if (!PAYMENT_METHODS.includes(method)) invalid("Unknown payment method");
    // Sales from before payment methods were recorded were cash.
    query["payment.method"] = method === "cash" ? { $in: ["cash", null] } : method;
  }
  const soldBy = str(req.query.soldBy);
  if (soldBy) {
    const who = soldBy === "me" ? req.user._id : objectId(soldBy, "User");
    const or = [{ "soldBy._id": who }, { "bill.by._id": who }];
    query.$and = [...(query.$and ?? []), { $or: or }];
  }
  return ok(res, shown(req, await withProfit(await Sale.find(query).sort({ createdAt: -1 }).limit(1000).lean())));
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

// GET /sales/next-number   The invoice number the next sale should get, shown
// on the sale screen. A preview: another counter saving first takes it.
exports.nextNumber = async (req, res) => ok(res, { invoiceNo: invoiceNoOf(await peekSeq("invoice")) });

exports.get = async (req, res) => {
  const sale = await Sale.findById(objectId(req.params.id, "Invoice")).lean();
  if (!sale) notFound("Invoice");
  return ok(res, shown(req, await withProfit(sale)));
};

// Take a pending bill for this sale: only one sale can pay it.
async function claimBill(billId, user, session) {
  const id = objectId(billId, "Bill");
  const claimed = await Bill.findOneAndUpdate(
    { _id: id, status: "pending" },
    { $set: { status: "paid", paidAt: new Date(), paidBy: { _id: user._id, name: user.name } } },
    { new: true, session },
  ).lean();
  if (claimed) return claimed;
  const bill = await Bill.findById(id).session(session ?? null).lean();
  if (!bill) notFound("Bill");
  if (bill.status === "paid") conflict(`${bill.billNo} is already paid${bill.invoiceNo ? ` (${bill.invoiceNo})` : ""}`);
  conflict(`${bill.billNo} was cancelled`);
}

// POST /sales  { patientId?, doctorId?, items[{ medicineId, quantity }], billId?, clientRequestId }
// billId: the pending bill from the bill counter this sale pays.
exports.create = async (req, res) => {
  const key = str(req.body.clientRequestId);
  const prev = await findProcessed(key, req.user._id);
  if (prev) return ok(res, shown(req, await Sale.findById(prev).lean()), "Sale already recorded");
  await requireCashShift(req.user);
  const billId = str(req.body.billId);

  const sale = await runTxn(async (session) => {
    const bill = billId ? await claimBill(billId, req.user, session) : null;
    // Without a transaction, a failed sale gives the bill back to the queue.
    const undo = async (err) => {
      if (bill && !session)
        await Bill.updateOne({ _id: bill._id, status: "paid", saleId: null }, { $set: { status: "pending" }, $unset: { paidAt: 1, paidBy: 1 } });
      throw err;
    };
    const s = await createSale({
      bill: bill ? { _id: bill._id, billNo: bill.billNo, by: bill.createdBy } : undefined,
      patientId: req.body.patientId,
      doctorId: req.body.doctorId,
      items: req.body.items,
      cashReceived: req.body.cashReceived,
      paymentMethod: req.body.paymentMethod,
      paymentRef: req.body.paymentRef,
      discount: req.body.discount,
      discountPercent: req.body.discountPercent,
      by: req.user,
      session,
    }).catch(undo);
    if (bill) await Bill.updateOne({ _id: bill._id }, { $set: { saleId: s._id, invoiceNo: s.invoiceNo } }, { session });
    await markProcessed(key, req.user._id, "sale", s._id, session);
    return s;
  });
  return ok(res, shown(req, sale), sale.bill ? `${sale.bill.billNo} paid: ${sale.invoiceNo}` : "Sale completed");
};

// POST /sales/:id/returns  { items[{ medicineId, quantity }], reason?, clientRequestId }
// A customer brings medicines back: stock is put back and the refund recorded.
exports.createReturn = async (req, res) => {
  const key = str(req.body.clientRequestId);
  const prev = await findProcessed(key, req.user._id);
  if (prev) return ok(res, shown(req, await withProfit(await Sale.findById(prev).lean())), "Return already recorded");
  await requireCashShift(req.user);

  const sale = await runTxn(async (session) => {
    const s = await createReturn({
      saleId: req.params.id,
      items: req.body.items,
      reason: req.body.reason,
      by: req.user,
      session,
    });
    await markProcessed(key, req.user._id, "return", s._id, session);
    return s;
  });
  const last = sale.returns[sale.returns.length - 1];
  return ok(res, shown(req, await withProfit(sale)), `Return ${last.returnNo} saved`);
};

module.exports = wrapAll(exports);
