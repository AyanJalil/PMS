// Shifts and their cash drawer: how much cash should be in it right now.
//   expected = opening cash + cash sales - refunds + cash in - cash out
// (card, Easypaisa, JazzCash and bank payments are counted but not in the drawer)
// Sales and refunds are those made while the drawer was open. Only the cash
// counter takes money; a bill counter shift counts the bills it sent.
const DrawerSession = require("../../models/DrawerSession");
const Sale = require("../../models/Sale");
const Bill = require("../../models/Bill");
const { conflict, invalid, notFound, ok, wrapAll } = require("../../helpers/http");
const { findProcessed, markProcessed } = require("../../helpers/idempotency");
const { nonNegative, objectId, str } = require("../../helpers/validate");
const {
  requireShift,
  requireCashShift,
  ownShift,
  cashShift,
  counterOf,
  describe,
  OPEN_CASH,
  SHIFT_LABEL,
  COUNTER_LABEL,
} = require("../../helpers/shift");
const { COUNTERS, SHIFTS, USER_ROLE } = require("../../constants");
const { dayRange } = require("../../helpers/dates");

const round2 = (n) => Math.round(n * 100) / 100;
const userRef = (u) => ({ _id: u._id, name: u.name });

const NO_CASH = {
  salesCount: 0,
  salesTotal: 0,
  cashSalesTotal: 0,
  byMethod: {},
  refundsCount: 0,
  refundsTotal: 0,
  cashIn: 0,
  cashOut: 0,
  expectedCash: 0,
};

/** A bill counter shift: the bills it sent and what became of them. */
async function billSummary(session) {
  const bills = await Bill.find({ shiftId: session._id }, { status: 1, total: 1 }).lean();
  const count = (st) => bills.filter((b) => b.status === st).length;
  return {
    ...NO_CASH,
    billsCount: bills.length,
    billsTotal: round2(bills.filter((b) => b.status !== "cancelled").reduce((s, b) => s + (b.total ?? 0), 0)),
    billsPaid: count("paid"),
    billsPending: count("pending"),
    billsCancelled: count("cancelled"),
  };
}

/** Sales, refunds and cash moves of a session, and the cash it should hold. */
async function summarize(session) {
  if (counterOf(session) === "bill") return billSummary(session);
  const from = session.openedAt;
  const to = session.closedAt ?? new Date();
  const [sales, returned] = await Promise.all([
    Sale.find({ createdAt: { $gte: from, $lte: to } }, { grandTotal: 1, "payment.method": 1 }).lean(),
    Sale.find({ "returns.at": { $gte: from, $lte: to } }, { returns: 1 }).lean(),
  ]);
  const refunds = returned.flatMap((s) => s.returns).filter((r) => r.at >= from && r.at <= to);
  const sum = (list, f) => round2(list.reduce((s, x) => s + f(x), 0));
  const salesTotal = sum(sales, (s) => s.grandTotal);
  // Card, wallet and bank payments do not go into the drawer.
  const byMethod = {};
  for (const s of sales) {
    const m = s.payment?.method || "cash";
    byMethod[m] = round2((byMethod[m] ?? 0) + s.grandTotal);
  }
  const cashSalesTotal = byMethod.cash ?? 0;
  const refundsTotal = sum(refunds, (r) => r.refund);
  const cashIn = sum(session.moves.filter((m) => m.type === "in"), (m) => m.amount);
  const cashOut = sum(session.moves.filter((m) => m.type === "out"), (m) => m.amount);
  return {
    salesCount: sales.length,
    salesTotal,
    cashSalesTotal,
    byMethod,
    refundsCount: refunds.length,
    refundsTotal,
    cashIn,
    cashOut,
    // Refunds are paid back in cash from the drawer.
    expectedCash: round2(session.openingCash + cashSalesTotal - refundsTotal + cashIn - cashOut),
  };
}

const withSummary = async (s) => ({
  ...s,
  counter: counterOf(s),
  summary: s.status === "closed" ? s.summary : await summarize(s),
});

const money = nonNegative;

// GET /drawer   The shift the user works under, with its live figures, or
// null: their own open shift; for an admin the open cash counter.
exports.current = async (req, res) => {
  const s =
    (await ownShift(req.user)) ?? (req.user.role === USER_ROLE.ADMIN ? await cashShift() : null);
  return ok(res, s ? await withSummary(s) : null);
};

// GET /drawer/open   Every open shift (the cash counter and bill counters).
exports.openList = async (req, res) => {
  const list = await DrawerSession.find({ status: "open" }).sort({ openedAt: 1 }).lean();
  return ok(res, await Promise.all(list.map(withSummary)));
};

// GET /drawer/history?from=&to=   Shift records, newest first (default: last 100).
exports.history = async (req, res) => {
  const query = {};
  const from = str(req.query.from);
  const to = str(req.query.to);
  if (from || to) {
    query.openedAt = {};
    if (from) query.openedAt.$gte = dayRange(from)[0];
    if (to) query.openedAt.$lte = dayRange(to)[1];
  }
  const list = await DrawerSession.find(query).sort({ openedAt: -1 }).limit(100).lean();
  return ok(res, await Promise.all(list.map(withSummary)));
};

// Why this shift cannot start: the user already has one, or (cash counter)
// someone else is on the cash counter.
const blockedBy = async (user, counter) => {
  const own = await ownShift(user);
  if (own) conflict(`Your ${SHIFT_LABEL[own.shift].toLowerCase()} shift (${COUNTER_LABEL[counterOf(own)]}) is still open. Close it first.`);
  if (counter === "cash") {
    const cash = await DrawerSession.findOne(OPEN_CASH).lean();
    if (cash) conflict(`${describe(cash)} is still open. Only one cash counter can be open: start a bill counter instead.`);
  }
};

// POST /drawer/open  { shift: morning | evening, counter: cash | bill, openingCash }
// Start a shift. The cash counter needs the cash already in the drawer.
exports.open = async (req, res) => {
  const shift = str(req.body.shift);
  if (!SHIFTS.includes(shift)) invalid("Choose the morning or the evening shift");
  const counter = str(req.body.counter) || "cash";
  if (!COUNTERS.includes(counter)) invalid("Choose the cash counter or the bill counter");
  const openingCash = counter === "cash" ? money(req.body.openingCash, "Opening cash") : 0;
  await blockedBy(req.user, counter);
  try {
    const s = await DrawerSession.create({ shift, counter, openingCash, openedBy: userRef(req.user) });
    return ok(
      res,
      await withSummary(s.toObject()),
      `${SHIFT_LABEL[shift]} shift started at the ${COUNTER_LABEL[counter]}`,
    );
  } catch (err) {
    if (err?.code === 11000) await blockedBy(req.user, counter);
    throw err;
  }
};

// POST /drawer/moves  { type: in | out, amount, note, clientRequestId }
// Cash put in or taken out for other reasons, e.g. change float or an expense.
exports.move = async (req, res) => {
  const key = str(req.body.clientRequestId);
  const prev = await findProcessed(key, req.user._id);
  if (prev) return ok(res, await withSummary(await DrawerSession.findById(prev).lean()), "Already recorded");

  const type = str(req.body.type);
  if (type !== "in" && type !== "out") invalid("Choose cash in or cash out");
  const amount = money(req.body.amount, "Amount");
  if (amount <= 0) invalid("Amount must be more than 0");
  const note = str(req.body.note);
  if (type === "out" && !note) invalid("Say what the cash was taken out for");

  // Only the pharmacist on the cash counter (or an admin) handles its cash.
  const s = await requireCashShift(req.user);
  if (type === "out") {
    const { expectedCash } = await summarize(s);
    if (amount > expectedCash) conflict(`Only Rs ${expectedCash.toFixed(2)} should be in the drawer`);
  }
  const updated = await DrawerSession.findOneAndUpdate(
    { _id: s._id, status: "open" },
    { $push: { moves: { type, amount, note: note || undefined, by: userRef(req.user), at: new Date() } } },
    { new: true },
  ).lean();
  if (!updated) conflict("The shift was closed meanwhile");
  await markProcessed(key, req.user._id, "drawerMove", updated._id);
  return ok(res, await withSummary(updated), type === "in" ? "Cash added" : "Cash taken out");
};

// POST /drawer/close  { countedCash, note, id? }   Close the shift: fixes the
// figures and, at the cash counter, the difference. The pharmacist's own
// shift; an admin closes the cash counter, or any open shift by id.
// A bill counter counts no cash; its pending bills stay for the cash counter.
exports.close = async (req, res) => {
  const id = str(req.body.id);
  let s;
  if (id && req.user.role === USER_ROLE.ADMIN) {
    s = await DrawerSession.findOne({ _id: objectId(id, "Shift"), status: "open" }).lean();
    if (!s) conflict("That shift is not open");
  } else {
    s = await requireShift(req.user);
  }
  const isCash = counterOf(s) === "cash";
  const countedCash = isCash ? money(req.body.countedCash, "Counted cash") : undefined;
  const closedAt = new Date();
  const summary = await summarize({ ...s, closedAt });
  const closed = await DrawerSession.findOneAndUpdate(
    { _id: s._id, status: "open" },
    {
      $set: {
        status: "closed",
        closedAt,
        closedBy: userRef(req.user),
        summary,
        ...(isCash ? { countedCash, difference: round2(countedCash - summary.expectedCash) } : {}),
        note: str(req.body.note) || undefined,
      },
    },
    { new: true },
  ).lean();
  if (!closed) conflict("The shift was closed meanwhile");
  return ok(res, { ...closed, counter: counterOf(closed) }, `${SHIFT_LABEL[closed.shift]} shift closed`);
};

// GET /drawer/:id   One session (for the history list).
exports.get = async (req, res) => {
  const s = await DrawerSession.findById(objectId(req.params.id, "Drawer session")).lean();
  if (!s) notFound("Drawer session");
  return ok(res, await withSummary(s));
};

module.exports = wrapAll(exports);
