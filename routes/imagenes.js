import { Router } from 'express';
import crypto from 'crypto';
import express from 'express';
import { query } from '../src/db.js';
import { requireLoginApi } from '../src/auth.js';

const router = Router();

const TAMANO_MAXIMO = 2.5 * 1024 * 1024; // 2,5 MB por imagen

const TIPOS = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
};
const TIPO_POR_EXTENSION = Object.fromEntries(Object.entries(TIPOS).map(([t, e]) => [e, t]));

// Se valida el contenido real del archivo, no solo lo que dice el navegador.
function detectarTipo(buf) {
  if (buf.length < 12) return null;
  if (buf[0] === 0x89 && buf.toString('ascii', 1, 4) === 'PNG') return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.toString('ascii', 0, 4) === 'GIF8') return 'image/gif';
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

// ── Subir imagen (requiere sesión) ──────────────────────────────────────────
router.post(
  '/api/imagenes',
  requireLoginApi,
  express.raw({ type: Object.keys(TIPOS), limit: TAMANO_MAXIMO }),
  async (req, res) => {
    const datos = req.body;
    if (!Buffer.isBuffer(datos) || !datos.length) {
      return res.status(400).json({ message: 'Formato no soportado. Usá PNG, JPG, GIF o WEBP.' });
    }
    const tipo = detectarTipo(datos);
    if (!tipo) return res.status(400).json({ message: 'El archivo no es una imagen válida (PNG, JPG, GIF o WEBP)' });

    let nombre = '';
    try {
      nombre = decodeURIComponent(String(req.get('X-Nombre') || '')).slice(0, 200);
    } catch {}
    const ancho = parseInt(req.get('X-Ancho'), 10);

    const id = crypto.randomBytes(12).toString('hex');
    await query(
      `INSERT INTO imagenes (id, nombre, tipo, ancho, datos, tamano, creado_por) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [id, nombre, tipo, Number.isFinite(ancho) && ancho > 0 ? ancho : null, datos, datos.length, req.session.usuario.email]
    );
    res.status(201).json({ id, url: `/img/${id}.${TIPOS[tipo]}`, ancho: Number.isFinite(ancho) ? ancho : null });
  }
);

// ── Servir imagen (pública: la cargan los clientes de mail de los destinatarios) ──
router.get('/img/:archivo', async (req, res) => {
  const m = /^([a-f0-9]{24})\.(png|jpg|gif|webp)$/.exec(req.params.archivo);
  if (!m) return res.status(404).end();
  const { rows } = await query(`SELECT tipo, datos FROM imagenes WHERE id = $1`, [m[1]]);
  if (!rows[0] || TIPO_POR_EXTENSION[m[2]] !== rows[0].tipo) return res.status(404).end();

  res.set({
    'Content-Type': rows[0].tipo,
    'Cache-Control': 'public, max-age=31536000, immutable',
    // Los clientes de mail cargan la imagen desde otro dominio.
    'Cross-Origin-Resource-Policy': 'cross-origin',
    'Content-Security-Policy': "default-src 'none'",
  });
  res.send(rows[0].datos);
});

export default router;
