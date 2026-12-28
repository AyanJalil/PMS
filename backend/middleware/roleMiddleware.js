// allowRoles('admin') / allowRoles('admin', 'pharmacist', 'doctor'): use after verifyToken.
// Keeps the pharmacy and doctor sides apart on the server (SRS 8, 10).
const allowRoles =
  (...roles) =>
  (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res
        .status(403)
        .json({ success: false, message: "You do not have access to this action", data: null });
    }
    next();
  };

module.exports = allowRoles;
