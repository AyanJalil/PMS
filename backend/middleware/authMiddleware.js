const jwt = require("jsonwebtoken");
const User = require("../models/User");
const Session = require("../models/Session");
const { appConfig } = require("../configs/app.config");

const unauthorized = (res, message = "Session expired. Please sign in again.") =>
  res.status(401).json({ success: false, message, data: null });

// Same scheme as the HVAC API: JWT in the x-auth-token header, and the token
// must belong to an active Session row.
async function verifyToken(req, res, next) {
  const token = req.header("x-auth-token");
  if (!token) return unauthorized(res, "No token, authorization denied");

  try {
    const decoded = jwt.verify(token, appConfig.jwtSecret);
    const [user, session] = await Promise.all([
      User.findById(decoded.id).lean(),
      Session.findOne({ accessToken: token, isActive: true }),
    ]);
    if (
      !user ||
      !user.isActive ||
      !session ||
      session.userId.toString() !== user._id.toString() ||
      session.expiresAt < new Date()
    ) {
      return unauthorized(res);
    }

    req.user = {
      id: user._id.toString(),
      _id: user._id,
      name: user.name,
      email: user.email,
      role: user.role,
    };
    req.session = session;

    // Touch at most once a minute.
    if (Date.now() - session.lastUsedAt.getTime() > 60_000) {
      Session.updateOne({ _id: session._id }, { lastUsedAt: new Date() }).catch(() => {});
    }
    next();
  } catch {
    return unauthorized(res);
  }
}

module.exports = verifyToken;
