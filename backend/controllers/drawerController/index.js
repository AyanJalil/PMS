// Shifts and their cash drawer: how much cash should be in it right now.
//   expected = opening cash + cash sales - refunds + cash in - cash out
// (card, Easypaisa, JazzCash and bank payments are counted but not in the drawer)
// Sales and refunds are those made while the drawer was open.
const DrawerSession = require("../../models/DrawerSession");
const Sale = require("../../models/Sale");
const { conflict, invalid, notFound, ok, wrapAll } = require("../../helpers/http");
const { findProcessed, markProcessed } = require("../../helpers/idempotency");
const { nonNegative, objectId, str } = require("../../helpers/validate");
const { requireShift, SHIFT_LABEL } = require("../../helpers/shift");
const { SHIFTS } = require("../../constants");
const { dayRange } = require("../../helpers/dates");

const round2 = (n) => Math.round(n * 100) / 100;
const userRef = (u) => ({ _id: u._id, name: u.name });

/** Sales, refunds and cash moves of a session, and the cash it should hold. */
async function summarize(session) {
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

const withSummary = async (s) => ({ ...s, summary: s.status === "closed" ? s.summary : await summarize(s) });

const money = nonNegative;

// GET /drawer   The open drawer with its live balance, or null.
exports.current = async (req, res) => {
  const s = await DrawerSession.findOne({ status: "open" }).lean();
  return ok(res, s ? await withSummary(s) : null);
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

const alreadyOpen = async () => {
  const s = await DrawerSession.findOne({ status: "open" }).lean();
  conflict(
    s
      ? `${s.openedBy.name}'s ${SHIFT_LABEL[s.shift].toLowerCase()} shift is still open. It must be closed first.`
      : "A shift is already open",
  );
};

// POST /drawer/open  { shift: morning | evening, openingCash }   Start a shift.
exports.open = async (req, res) => {
  const shift = str(req.body.shift);
  if (!SHIFTS.includes(shift)) invalid("Choose the morning or the evening shift");
  const openingCash = money(req.body.openingCash, "Opening cash");
  if (await DrawerSession.exists({ status: "open" })) await alreadyOpen();
  try {
    const s = await DrawerSession.create({ shift, openingCash, openedBy: userRef(req.user) });
    return ok(res, await withSummary(s.toObject()), `${SHIFT_LABEL[shift]} shift started`);
  } catch (err) {
    if (err?.code === 11000) await alreadyOpen();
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

  // Only the pharmacist on the shift (or an admin) handles its cash.
  const s = await requireShift(req.user);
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

// POST /drawer/close  { countedCash, note }   Close the shift: fixes the
// figures and the difference. Only the pharmacist on it, or an admin.
exports.close = async (req, res) => {
  const countedCash = money(req.body.countedCash, "Counted cash");
  if (!(await DrawerSession.exists({ status: "open" }))) conflict("No shift is open");
  const s = await requireShift(req.user);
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
        countedCash,
        difference: round2(countedCash - summary.expectedCash),
        note: str(req.body.note) || undefined,
      },
    },
    { new: true },
  ).lean();
  if (!closed) conflict("The shift was closed meanwhile");
  return ok(res, closed, `${SHIFT_LABEL[closed.shift]} shift closed`);
};

// GET /drawer/:id   One session (for the history list).
exports.get = async (req, res) => {
  const s = await DrawerSession.findById(objectId(req.params.id, "Drawer session")).lean();
  if (!s) notFound("Drawer session");
  return ok(res, await withSummary(s));
};

module.exports = wrapAll(exports);
