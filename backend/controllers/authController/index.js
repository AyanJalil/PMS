const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");
const User = require("../../models/User");
const Session = require("../../models/Session");
const { appConfig } = require("../../configs/app.config");
const { ApiError, ok, wrapAll } = require("../../helpers/http");
const { str } = require("../../helpers/validate");

const publicUser = (u) => ({ id: u._id.toString(), name: u.name, email: u.email, role: u.role });

exports.login = async (req, res) => {
  const email = str(req.body.email).toLowerCase();
  const password = typeof req.body.password === "string" ? req.body.password : "";
  const user = email ? await User.findOne({ email }).lean() : null;
  // Same message for unknown email and wrong password.
  const match = user ? await bcrypt.compare(password, user.password) : false;
  if (!user || !match) throw new ApiError(401, "Invalid email or password");
  if (!user.isActive) throw new ApiError(403, "This account is disabled");

  const token = jwt.sign({ id: user._id.toString(), role: user.role }, appConfig.jwtSecret, {
    expiresIn: `${appConfig.sessionHours}h`,
  });
  await Session.create({
    userId: user._id,
    accessToken: token,
    userAgent: req.get("user-agent") ?? null,
    ipAddress: req.ip,
    expiresAt: new Date(Date.now() + appConfig.sessionHours * 3600_000),
  });
  await User.updateOne({ _id: user._id }, { lastLoginAt: new Date() });
  return ok(res, { token, user: publicUser(user) }, "Login successful");
};

exports.logout = async (req, res) => {
  await Session.updateOne({ _id: req.session._id }, { isActive: false });
  return ok(res, {}, "Logged out");
};

exports.me = async (req, res) => ok(res, { id: req.user.id, name: req.user.name, email: req.user.email, role: req.user.role });

module.exports = wrapAll(exports);
