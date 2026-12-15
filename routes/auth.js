import { Router } from 'express';
import crypto from 'crypto';
import { rateLimit } from 'express-rate-limit';
import { requireLoginApi } from '../src/auth.js';

const router = Router();

const LOGIN_USER = process.env.LOGIN_USER;
const LOGIN_PASS = process.env.LOGIN_PASS;

if (!LOGIN_USER || !LOGIN_PASS) {
  console.warn('⚠ LOGIN_USER / LOGIN_PASS no están configurados: nadie va a poder iniciar sesión.');
}

// Compara en tiempo constante para no filtrar información por el tiempo de respuesta.
function igualSeguro(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

// Máximo 10 intentos fallidos cada 15 minutos por IP.
const limiteLogin = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { message: 'Demasiados intentos. Probá de nuevo en unos minutos.' },
});

router.get('/login', (req, res) => {
  if (req.session?.usuario) return res.redirect('/');
  res.redirect('/login.html');
});

router.post('/api/login', limiteLogin, (req, res, next) => {
  const { email, password } = req.body ?? {};
  if (typeof email !== 'string' || typeof password !== 'string' || !email || !password) {
    return res.status(400).json({ message: 'Email y contraseña son obligatorios' });
  }
  if (!LOGIN_USER || !LOGIN_PASS) {
    return res.status(503).json({ message: 'El acceso no está configurado en el servidor' });
  }

  const usuarioOk = igualSeguro(email.trim().toLowerCase(), LOGIN_USER.trim().toLowerCase());
  const passOk = igualSeguro(password, LOGIN_PASS);
  if (!(usuarioOk && passOk)) {
    return res.status(401).json({ message: 'Credenciales incorrectas' });
  }

  // Nueva sesión al iniciar sesión (evita fijación de sesión).
  req.session.regenerate((err) => {
    if (err) return next(err);
    req.session.usuario = { email: email.trim() };
    req.session.save((err2) => {
      if (err2) return next(err2);
      res.json({ redirect: '/' });
    });
  });
});

router.post('/logout', (req, res) => {
  req.session.destroy(() => {
    res.clearCookie('en3p.sid');
    res.redirect('/login');
  });
});

router.get('/api/me', requireLoginApi, (req, res) => {
  res.json({ email: req.session.usuario.email });
});

export default router;
