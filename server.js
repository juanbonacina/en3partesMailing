import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import session from 'express-session';
import connectPgSimple from 'connect-pg-simple';
import helmet from 'helmet';
import path from 'path';
import { fileURLToPath } from 'url';

import { pool, inicializarDB } from './src/db.js';
import { requireLogin, requireLoginApi } from './src/auth.js';
import { mailConfigurado } from './src/mailer.js';
import authRoutes from './routes/auth.js';
import contactosRoutes from './routes/contactos.js';
import campanasRoutes from './routes/campanas.js';
import imagenesRoutes from './routes/imagenes.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const enProduccion = process.env.NODE_ENV === 'production';

// ── Secreto de sesión ─────────────────────────────────────────────────────────
let sessionSecret = process.env.SESSION_SECRET;
if (!sessionSecret) {
  if (enProduccion) {
    console.error('Falta SESSION_SECRET. Generá uno largo y aleatorio y cargalo en las variables de entorno.');
    process.exit(1);
  }
  sessionSecret = crypto.randomBytes(32).toString('hex');
  console.warn('⚠ SESSION_SECRET no definido: se usa uno temporal (las sesiones se pierden al reiniciar).');
}

const app = express();

// Render (y la mayoría de los hostings) ponen un proxy adelante: necesario para cookies "secure" y rate limit por IP.
if (enProduccion) app.set('trust proxy', 1);
app.disable('x-powered-by');

// ── Cabeceras de seguridad ────────────────────────────────────────────────────
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", 'https://fonts.googleapis.com'],
        // Los mails usan estilos en línea; la vista previa los necesita.
        styleSrcAttr: ["'unsafe-inline'"],
        fontSrc: ["'self'", 'https://fonts.gstatic.com'],
        imgSrc: ["'self'", 'data:', 'https:'],
        connectSrc: ["'self'"],
        frameSrc: ["'self'"],
        frameAncestors: ["'none'"],
        formAction: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        upgradeInsecureRequests: enProduccion ? [] : null,
      },
    },
  })
);

app.use(express.json({ limit: '5mb' }));
app.use(express.urlencoded({ limit: '100kb', extended: false }));

// ── Sesiones guardadas en PostgreSQL ──────────────────────────────────────────
const PgStore = connectPgSimple(session);
app.use(
  session({
    name: 'en3p.sid',
    store: new PgStore({ pool, tableName: 'sesiones', createTableIfMissing: true }),
    secret: sessionSecret,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      secure: enProduccion,
      maxAge: 8 * 60 * 60 * 1000, // 8 horas
    },
  })
);

// ── Archivos públicos (login, CSS, JS) ────────────────────────────────────────
app.use(express.static(path.join(__dirname, 'public'), { index: false }));
// SheetJS se sirve desde node_modules en lugar de un CDN externo.
app.use('/vendor', express.static(path.join(__dirname, 'node_modules/xlsx/dist'), { index: false }));

// ── Rutas ─────────────────────────────────────────────────────────────────────
app.use(authRoutes);
// Imágenes: la subida exige sesión; /img/... es público para que se vean en los mails.
app.use(imagenesRoutes);

// El panel solo se sirve con sesión iniciada (ya no está dentro de /public).
const panel = path.join(__dirname, 'views/index.html');
app.get(['/', '/index.html'], requireLogin, (req, res) => res.sendFile(panel));

app.use('/api', requireLoginApi);
app.use(contactosRoutes);
app.use(campanasRoutes);

app.use('/api', (req, res) => res.status(404).json({ message: 'No encontrado' }));

// ── Errores ───────────────────────────────────────────────────────────────────
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error(err);
  const status = err.status || err.statusCode || 500;
  res.status(status).json({ message: status === 500 ? 'Error interno del servidor' : err.message });
});

// ── Arranque ──────────────────────────────────────────────────────────────────
const PORT = process.env.PORT || 3000;

try {
  await inicializarDB();
} catch (err) {
  console.error('No se pudo conectar / inicializar la base de datos:', err.message);
  process.exit(1);
}

if (!mailConfigurado) console.warn('⚠ GMAIL_USER / GMAIL_PASS no configurados: no se van a poder enviar mails.');

app.listen(PORT, () => {
  console.log('Servidor escuchando en puerto ' + PORT);
});
