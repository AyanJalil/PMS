// Shifts and counters. A pharmacist works under their own open shift, at the
// cash counter (the drawer: sales, payments of pending bills, returns) or at
// a bill counter (only makes bills for the cash counter). An admin works
// under the open cash counter.
const DrawerSession = require("../models/DrawerSession");
const { conflict } = require("./http");
const { USER_ROLE } = require("../constants");

const SHIFT_LABEL = { morning: "Morning", evening: "Evening" };
const COUNTER_LABEL = { cash: "cash counter", bill: "bill counter" };

// Shifts from before counters have none: they were cash counters.
const counterOf = (s) => s?.counter || "cash";
const OPEN_CASH = { status: "open", counter: { $ne: "bill" } };

const isOwner = (session, user) => session.openedBy._id.toString() === user._id.toString();

const describe = (s) => `${s.openedBy.name}'s ${SHIFT_LABEL[s.shift].toLowerCase()} shift (${COUNTER_LABEL[counterOf(s)]})`;

/** The user's own open shift, or null. */
const ownShift = (user, session) =>
  DrawerSession.findOne({ status: "open", "openedBy._id": user._id }).session(session ?? null).lean();

/** The open cash counter, or null. */
const cashShift = (session) => DrawerSession.findOne(OPEN_CASH).session(session ?? null).lean();

/**
 * The shift the user works under: their own, or for an admin the cash
 * counter. Throws a readable 409 when there is none.
 */
async function requireShift(user, session) {
  const own = await ownShift(user, session);
  if (own) return own;
  if (user.role === USER_ROLE.ADMIN) {
    const cash = await cashShift(session);
    if (cash) return cash;
  }
  conflict("Start a shift first (POS → Start shift)");
}

/**
 * The cash counter the user takes money under (sales, returns, cash in / out).
 * A pharmacist must be on it; an admin works under it.
 */
async function requireCashShift(user, session) {
  const own = await ownShift(user, session);
  if (own && counterOf(own) === "cash") return own;
  if (own) conflict("You are on the bill counter: send the bill to the cash counter, where it is paid");
  const cash = await cashShift(session);
  if (cash && user.role === USER_ROLE.ADMIN) return cash;
  if (cash) conflict(`${describe(cash)} is open. Start a bill counter shift, or wait until it is closed.`);
  conflict("Start a shift first (POS → Start shift)");
}

/** The bill counter shift the user makes bills under. */
async function requireBillShift(user, session) {
  const own = await ownShift(user, session);
  if (own && counterOf(own) === "bill") return own;
  if (own) conflict("You are on the cash counter: take the payment here instead of sending a bill");
  conflict("Start a bill counter shift first (POS → Start shift)");
}

module.exports = {
  requireShift,
  requireCashShift,
  requireBillShift,
  ownShift,
  cashShift,
  isOwner,
  counterOf,
  describe,
  OPEN_CASH,
  SHIFT_LABEL,
  COUNTER_LABEL,
};
