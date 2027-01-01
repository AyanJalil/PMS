const bcrypt = require("bcrypt");
const User = require("../../models/User");
const Session = require("../../models/Session");
const PurchaseRequest = require("../../models/PurchaseRequest");
const { USER_ROLE } = require("../../constants");
const { conflict, invalid, notFound, ok, wrapAll } = require("../../helpers/http");
const { objectId, required, searchRegex, str } = require("../../helpers/validate");
const { readCompanies } = require("../../helpers/companies");

const ROLES = Object.values(USER_ROLE);
const MIN_PASSWORD = 6;

// Never send the password hash.
const view = (u) => ({
  id: u._id.toString(),
  name: u.name,
  email: u.email,
  role: u.role,
  isActive: u.isActive,
  lastLoginAt: u.lastLoginAt ?? null,
  createdBy: u.createdBy ?? null,
  ...(u.role === USER_ROLE.VENDOR ? { companies: u.companies ?? [] } : {}),
  createdAt: u.createdAt,
  updatedAt: u.updatedAt,
});

const readEmail = (v) => {
  const email = required(v, "Email").toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) invalid("Email is not valid");
  return email;
};

const readRole = (v) => {
  const role = required(v, "Role");
  if (!ROLES.includes(role)) invalid("Role must be admin, pharmacist, doctor or vendor");
  return role;
};

const readPassword = (v) => {
  const password = typeof v === "string" ? v : "";
  if (password.length < MIN_PASSWORD) invalid(`Password must be at least ${MIN_PASSWORD} characters`);
  return password;
};

const ensureEmailFree = async (email, exceptId) => {
  const dup = await User.findOne({ email, ...(exceptId ? { _id: { $ne: exceptId } } : {}) }).lean();
  if (dup) conflict(`An account with ${email} already exists`);
};

// Signs the user out everywhere, e.g. after their access or password changed.
const endSessions = (userId) => Session.updateMany({ userId, isActive: true }, { isActive: false });

exports.list = async (req, res) => {
  const rx = searchRegex(req.query.search);
  const query = {};
  if (rx) query.$or = [{ name: rx }, { email: rx }];
  const role = str(req.query.role);
  if (role && role !== "all") query.role = readRole(role);
  const users = await User.find(query).sort({ role: 1, name: 1 }).lean();
  return ok(res, users.map(view));
};

// For pharmacy staff: just enough to choose a doctor.
exports.doctors = async (req, res) => {
  const docs = await User.find({ role: USER_ROLE.DOCTOR, isActive: true }).sort({ name: 1 }).lean();
  return ok(res, docs.map((u) => ({ id: u._id.toString(), name: u.name, email: u.email, role: u.role })));
};

// The admin's vendor list: every vendor account with what has been ordered
// from them. Cancelled orders are left out of the counts.
const OPEN = ["ordered", "accepted", "dispatched"];
exports.vendors = async (req, res) => {
  const rx = searchRegex(req.query.search);
  const query = { role: USER_ROLE.VENDOR };
  if (rx) query.$or = [{ name: rx }, { email: rx }];
  const vendors = await User.find(query).sort({ name: 1 }).lean();
  const stats = await PurchaseRequest.aggregate([
    { $match: { "vendor._id": { $in: vendors.map((v) => v._id) }, status: { $ne: "cancelled" } } },
    {
      $group: {
        _id: "$vendor._id",
        orders: { $sum: 1 },
        open: { $sum: { $cond: [{ $in: ["$status", OPEN] }, 1, 0] } },
        received: { $sum: { $cond: [{ $eq: ["$status", "received"] }, 1, 0] } },
        billed: { $sum: { $cond: [{ $eq: ["$status", "received"] }, { $ifNull: ["$bill.total", 0] }, 0] } },
        unpaid: {
          $sum: {
            $cond: [
              { $and: [{ $eq: ["$status", "received"] }, { $ne: ["$payment.status", "paid"] }] },
              { $ifNull: ["$bill.total", 0] },
              0,
            ],
          },
        },
        lastOrderAt: { $max: "$createdAt" },
      },
    },
  ]);
  const byId = new Map(stats.map((s) => [s._id.toString(), s]));
  const round2 = (n) => Math.round(n * 100) / 100;
  return ok(
    res,
    vendors.map((v) => {
      const s = byId.get(v._id.toString());
      return {
        ...view(v),
        orders: s?.orders ?? 0,
        open: s?.open ?? 0,
        received: s?.received ?? 0,
        billed: round2(s?.billed ?? 0),
        unpaid: round2(s?.unpaid ?? 0),
        lastOrderAt: s?.lastOrderAt ?? null,
      };
    }),
  );
};

exports.create = async (req, res) => {
  const fields = {
    name: required(req.body.name, "Name"),
    email: readEmail(req.body.email),
    role: readRole(req.body.role),
  };
  // A vendor can be given its companies right away (POST /users { companies: [...] }).
  if (fields.role === USER_ROLE.VENDOR && req.body.companies !== undefined) fields.companies = readCompanies(req.body.companies);
  const password = readPassword(req.body.password);
  await ensureEmailFree(fields.email);
  try {
    const user = await User.create({
      ...fields,
      password: await bcrypt.hash(password, 10),
      isActive: true,
      createdBy: req.user.name,
    });
    return ok(res, view(user), "User added");
  } catch (err) {
    if (err?.code === 11000) conflict(`An account with ${fields.email} already exists`);
    throw err;
  }
};

exports.update = async (req, res) => {
  const user = await User.findById(objectId(req.params.id, "User"));
  if (!user) notFound("User");
  const isSelf = user._id.toString() === req.user.id;

  // The email (the sign-in) and the role are set when the account is added:
  // they cannot be changed. Sending the same values back is fine.
  if (req.body.email !== undefined && readEmail(req.body.email) !== user.email) invalid("The email cannot be changed");
  if (req.body.role !== undefined && readRole(req.body.role) !== user.role) invalid("The role cannot be changed");
  const fields = {
    name: required(req.body.name, "Name"),
    email: user.email,
    role: user.role,
    isActive: req.body.isActive === undefined ? user.isActive : req.body.isActive === true,
  };
  // An admin cannot lock themselves out, so there is always an active admin.
  if (isSelf && !fields.isActive) invalid("You cannot disable your own account");

  const accessChanged = user.isActive && !fields.isActive;
  user.set(fields);
  await user.save();
  if (accessChanged) await endSessions(user._id);
  return ok(res, view(user), "User updated");
};

exports.resetPassword = async (req, res) => {
  const user = await User.findById(objectId(req.params.id, "User"));
  if (!user) notFound("User");
  user.password = await bcrypt.hash(readPassword(req.body.password), 10);
  await user.save();
  // Other devices must sign in with the new password. An admin resetting
  // their own password keeps the session they are using.
  await Session.updateMany(
    { userId: user._id, isActive: true, ...(user._id.toString() === req.user.id ? { _id: { $ne: req.session._id } } : {}) },
    { isActive: false },
  );
  return ok(res, {}, "Password changed");
};

module.exports = wrapAll(exports);
