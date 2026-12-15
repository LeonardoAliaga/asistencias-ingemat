const db = require("../database/db");
const { hasPermission } = require("../services/auth.service");

function authenticate(req, res, next, { allowPasswordChange = false } = {}) {
  if (req.session?.accountId) {
    const account = db
      .prepare(
        "SELECT role,token_version,active,must_change_password FROM accounts WHERE id=?",
      )
      .get(req.session.accountId);
    if (account?.active && account.token_version === req.session.tokenVersion) {
      if (account.must_change_password && !allowPasswordChange)
        return res.status(428).json({
          exito: false,
          code: "PASSWORD_CHANGE_REQUIRED",
          mensaje: "Debes cambiar tu contraseña temporal antes de continuar.",
        });
      req.session.role = account.role;
      req.session.admin = account.role === "admin";
      return next();
    }
  }
  return res
    .status(401)
    .json({ exito: false, mensaje: "Inicia sesión para continuar." });
}

function requireAuthenticated(req, res, next) {
  return authenticate(req, res, next);
}

function requireAuthenticatedAllowPasswordChange(req, res, next) {
  return authenticate(req, res, next, { allowPasswordChange: true });
}

function requirePermission(permission) {
  return (req, res, next) =>
    requireAuthenticated(req, res, () =>
      hasPermission(req.session.role, permission)
        ? next()
        : res.status(403).json({
            exito: false,
            mensaje: "Tu cuenta no tiene permiso para esta acción.",
          }),
    );
}
const requireAdmin = requirePermission("admin");
module.exports = {
  requireAdmin,
  requireAuthenticated,
  requireAuthenticatedAllowPasswordChange,
  requirePermission,
};