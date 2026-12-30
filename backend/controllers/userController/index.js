const bcrypt = require("bcrypt");
const User = require("../../models/User");
const Session = require("../../models/Session");
const { USER_ROLE } = require("../../constants");
const { conflict, invalid, notFound, ok, wrapAll } = require("../../helpers/http");
const { objectId, required, searchRegex, str } = require("../../helpers/validate");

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

exports.create = async (req, res) => {
  const fields = {
    name: required(req.body.name, "Name"),
    email: readEmail(req.body.email),
    role: readRole(req.body.role),
  };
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

  const fields = {
    name: required(req.body.name, "Name"),
    email: readEmail(req.body.email),
    role: req.body.role === undefined ? user.role : readRole(req.body.role),
    isActive: req.body.isActive === undefined ? user.isActive : req.body.isActive === true,
  };
  // An admin cannot lock themselves out, so there is always an active admin.
  if (isSelf && fields.role !== user.role) invalid("You cannot change your own role");
  if (isSelf && !fields.isActive) invalid("You cannot disable your own account");
  await ensureEmailFree(fields.email, user._id);

  const accessChanged = fields.role !== user.role || (user.isActive && !fields.isActive);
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
