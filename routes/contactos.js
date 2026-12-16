import { Router } from 'express';
import { pool, query } from '../src/db.js';
import { construirFiltro, normalizarEtiqueta, normalizarEtiquetas } from '../src/filtros.js';

const router = Router();

const RE_EMAIL = /^[^\s@<>()[\]",;:]+@[^\s@<>()[\]",;:]+\.[^\s@<>()[\]",;:]+$/;
const MAX_IMPORTACION = 5000; // filas por pedido (el panel parte el Excel en tandas)

const texto = (v, max = 200) => String(v ?? '').trim().slice(0, max);
const emailValido = (e) => e.length <= 254 && RE_EMAIL.test(e);

const COLUMNAS = `id, razon_social, usuario, email, telefono, etiquetas, notas, baja, ultimo_envio, creado_en`;

// ── Resumen y etiquetas ──────────────────────────────────────────────────────
router.get('/api/contactos/resumen', async (req, res) => {
  const { rows } = await query(`
    SELECT count(*)::int                                                AS total,
           count(*) FILTER (WHERE ultimo_envio IS NULL AND NOT baja)::int     AS nunca,
           count(*) FILTER (WHERE ultimo_envio IS NOT NULL AND NOT baja)::int AS contactados,
           count(*) FILTER (WHERE baja)::int                                  AS baja
    FROM contactos`);
  res.json(rows[0]);
});

router.get('/api/etiquetas', async (req, res) => {
  const { rows } = await query(`
    SELECT etiqueta, count(*)::int AS cantidad
    FROM contactos, unnest(etiquetas) AS etiqueta
    GROUP BY etiqueta
    ORDER BY etiqueta`);
  res.json(rows);
});

// ── Listado con filtros y paginación ────────────────────────────────────────
router.get('/api/contactos', async (req, res) => {
  const porPagina = Math.min(Math.max(parseInt(req.query.porPagina, 10) || 50, 1), 20000);
  const pagina = Math.max(parseInt(req.query.pagina, 10) || 1, 1);
  const etiquetas = req.query.etiqueta ? [req.query.etiqueta] : [];

  const { where, params } = construirFiltro({
    q: req.query.q,
    etiquetas,
    estado: req.query.estado,
  });

  const total = (await query(`SELECT count(*)::int AS n FROM contactos ${where}`, params)).rows[0].n;
  const { rows } = await query(
    `SELECT ${COLUMNAS} FROM contactos ${where}
     ORDER BY lower(razon_social), lower(email)
     LIMIT ${porPagina} OFFSET ${(pagina - 1) * porPagina}`,
    params
  );
  res.json({ total, pagina, porPagina, contactos: rows });
});

// ── Importar desde Excel (el archivo se lee en el navegador) ────────────────
router.post('/api/contactos/importar', async (req, res) => {
  const filas = Array.isArray(req.body?.contactos) ? req.body.contactos : null;
  if (!filas) return res.status(400).json({ message: 'Formato inválido' });
  if (filas.length > MAX_IMPORTACION) {
    return res.status(413).json({ message: `Máximo ${MAX_IMPORTACION} filas por pedido` });
  }
  const etiquetas = normalizarEtiquetas(req.body.etiquetas);

  const invalidos = [];
  const porEmail = new Map(); // deduplica dentro del mismo archivo
  filas.forEach((f, i) => {
    const email = texto(f?.email, 254).toLowerCase();
    if (!emailValido(email)) {
      if (email || texto(f?.razon_social) || texto(f?.usuario)) {
        invalidos.push({ fila: f?.fila ?? i + 2, email });
      }
      return;
    }
    const ultimoEnvio = f?.ultimo_envio ? new Date(f.ultimo_envio) : null;
    porEmail.set(email, {
      razon_social: texto(f.razon_social),
      usuario: texto(f.usuario),
      email,
      telefono: texto(f.telefono, 60),
      ultimo_envio: ultimoEnvio && !isNaN(ultimoEnvio) ? ultimoEnvio.toISOString() : null,
    });
  });

  const validos = [...porEmail.values()];
  let nuevos = 0;
  let actualizados = 0;

  if (validos.length) {
    const cliente = await pool.connect();
    try {
      await cliente.query('BEGIN');
      const { rows } = await cliente.query(
        `INSERT INTO contactos (razon_social, usuario, email, telefono, ultimo_envio, etiquetas)
         SELECT r, u, e, t, ue, $6::text[]
         FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::timestamptz[]) AS x(r, u, e, t, ue)
         ON CONFLICT (lower(email)) DO UPDATE SET
           razon_social   = COALESCE(NULLIF(EXCLUDED.razon_social, ''), contactos.razon_social),
           usuario        = COALESCE(NULLIF(EXCLUDED.usuario, ''), contactos.usuario),
           telefono       = COALESCE(NULLIF(EXCLUDED.telefono, ''), contactos.telefono),
           ultimo_envio   = GREATEST(contactos.ultimo_envio, EXCLUDED.ultimo_envio),
           etiquetas      = ARRAY(SELECT DISTINCT unnest(contactos.etiquetas || EXCLUDED.etiquetas) ORDER BY 1),
           actualizado_en = now()
         RETURNING (xmax = 0) AS insertado`,
        [
          validos.map((c) => c.razon_social),
          validos.map((c) => c.usuario),
          validos.map((c) => c.email),
          validos.map((c) => c.telefono),
          validos.map((c) => c.ultimo_envio),
          etiquetas,
        ]
      );
      await cliente.query('COMMIT');
      nuevos = rows.filter((r) => r.insertado).length;
      actualizados = rows.length - nuevos;
    } catch (err) {
      await cliente.query('ROLLBACK');
      throw err;
    } finally {
      cliente.release();
    }
  }

  res.json({ nuevos, actualizados, invalidos });
});

// ── Alta y edición individual ───────────────────────────────────────────────
function leerContacto(body) {
  return {
    razon_social: texto(body.razon_social),
    usuario: texto(body.usuario),
    email: texto(body.email, 254).toLowerCase(),
    telefono: texto(body.telefono, 60),
    notas: texto(body.notas, 2000),
    etiquetas: normalizarEtiquetas(body.etiquetas),
    baja: Boolean(body.baja),
  };
}

router.post('/api/contactos', async (req, res) => {
  const c = leerContacto(req.body ?? {});
  if (!emailValido(c.email)) return res.status(400).json({ message: 'Email inválido' });
  try {
    const { rows } = await query(
      `INSERT INTO contactos (razon_social, usuario, email, telefono, notas, etiquetas, baja)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING ${COLUMNAS}`,
      [c.razon_social, c.usuario, c.email, c.telefono, c.notas, c.etiquetas, c.baja]
    );
    res.status(201).json(rows[0]);
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ message: 'Ya existe un contacto con ese email' });
    throw err;
  }
});

router.put('/api/contactos/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ message: 'Id inválido' });
  const c = leerContacto(req.body ?? {});
  if (!emailValido(c.email)) return res.status(400).json({ message: 'Email inválido' });
  try {
    const { rows } = await query(
      `UPDATE contactos SET razon_social = $1, usuario = $2, email = $3, telefono = $4,
              notas = $5, etiquetas = $6, baja = $7, actualizado_en = now()
       WHERE id = $8 RETURNING ${COLUMNAS}`,
      [c.razon_social, c.usuario, c.email, c.telefono, c.notas, c.etiquetas, c.baja, id]
    );
    if (!rows.length) return res.status(404).json({ message: 'Contacto no encontrado' });
    res.json(rows[0]);
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ message: 'Ya existe un contacto con ese email' });
    throw err;
  }
});

// ── Acciones masivas sobre contactos seleccionados ──────────────────────────
router.post('/api/contactos/acciones', async (req, res) => {
  const { accion } = req.body ?? {};
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(Number).filter(Number.isInteger) : [];
  if (!ids.length) return res.status(400).json({ message: 'No hay contactos seleccionados' });

  const etiqueta = normalizarEtiqueta(req.body.etiqueta);
  let sql;
  let params = [ids];

  switch (accion) {
    case 'agregar_etiqueta':
      if (!etiqueta) return res.status(400).json({ message: 'Falta la etiqueta' });
      sql = `UPDATE contactos SET etiquetas = ARRAY(SELECT DISTINCT unnest(etiquetas || ARRAY[$2]) ORDER BY 1),
                    actualizado_en = now() WHERE id = ANY($1::int[])`;
      params.push(etiqueta);
      break;
    case 'quitar_etiqueta':
      if (!etiqueta) return res.status(400).json({ message: 'Falta la etiqueta' });
      sql = `UPDATE contactos SET etiquetas = array_remove(etiquetas, $2), actualizado_en = now()
             WHERE id = ANY($1::int[])`;
      params.push(etiqueta);
      break;
    case 'baja':
      sql = `UPDATE contactos SET baja = true, actualizado_en = now() WHERE id = ANY($1::int[])`;
      break;
    case 'alta':
      sql = `UPDATE contactos SET baja = false, actualizado_en = now() WHERE id = ANY($1::int[])`;
      break;
    case 'eliminar':
      sql = `DELETE FROM contactos WHERE id = ANY($1::int[])`;
      break;
    default:
      return res.status(400).json({ message: 'Acción desconocida' });
  }

  const { rowCount } = await query(sql, params);
  res.json({ afectados: rowCount });
});

export default router;
