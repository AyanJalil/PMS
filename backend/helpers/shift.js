// Sales and returns happen inside an open shift. The pharmacist who started
// it works under it; an admin may also work under any open shift.
const DrawerSession = require("../models/DrawerSession");
const { conflict } = require("./http");
const { USER_ROLE } = require("../constants");

const SHIFT_LABEL = { morning: "Morning", evening: "Evening" };

const isOwner = (session, user) => session.openedBy._id.toString() === user._id.toString();

/** The open shift the user may work under; throws a readable 409 otherwise. */
async function requireShift(user, session) {
  const s = await DrawerSession.findOne({ status: "open" }).session(session ?? null).lean();
  if (!s) conflict("Start a shift first (POS → Start shift)");
  if (user.role !== USER_ROLE.ADMIN && !isOwner(s, user))
    conflict(
      `${s.openedBy.name}'s ${SHIFT_LABEL[s.shift].toLowerCase()} shift is still open. It must be closed before you can work.`,
    );
  return s;
}

module.exports = { requireShift, isOwner, SHIFT_LABEL };
