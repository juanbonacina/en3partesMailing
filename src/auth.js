// Middlewares de autenticación.

export function requireLogin(req, res, next) {
  if (req.session?.usuario) return next();
  return res.redirect('/login');
}

export function requireLoginApi(req, res, next) {
  if (req.session?.usuario) return next();
  return res.status(401).json({ message: 'Sesión vencida, volvé a iniciar sesión' });
}
