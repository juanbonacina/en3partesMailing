import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { query } from '../src/db.js';
import { construirFiltro, normalizarEtiquetas } from '../src/filtros.js';
import { renderMail, PLANTILLA_INICIAL } from '../src/plantilla.js';
import { enviarMail, mailConfigurado } from '../src/mailer.js';

const router = Router();

const TAMANO_TANDA = 10; // mails en paralelo por tanda
const PAUSA_MS = 1000; // pausa entre tandas
const LIMITE_MAXIMO = 500; // tope por campaña (Gmail permite ~500/día en cuentas comunes)
const LIMITE_POR_DEFECTO = 50;

const CONTACTO_EJEMPLO = {
  razon_social: 'Empresa Ejemplo S.A.',
  usuario: 'María',
  email: 'maria@ejemplo.com',
  telefono: '11 1234-5678',
};

let campanaEnCurso = null;

// ── Helpers ──────────────────────────────────────────────────────────────────
function leerPlantilla(body) {
  const asunto = String(body?.asunto ?? '').trim();
  const cuerpo = String(body?.cuerpo ?? '');
  if (!asunto) return { error: 'El asunto es obligatorio' };
  if (asunto.length > 200) return { error: 'El asunto es demasiado largo (máx. 200 caracteres)' };
  if (!cuerpo.trim()) return { error: 'El cuerpo del mail es obligatorio' };
  if (cuerpo.length > 20000) return { error: 'El cuerpo es demasiado largo' };
  return { asunto, cuerpo };
}

function leerFiltro(body) {
  const f = body?.filtro ?? {};
  const excluirDias =
    f.excluirDias === null || f.excluirDias === undefined || f.excluirDias === '' ? null : Number(f.excluirDias);
  return {
    etiquetas: normalizarEtiquetas(f.etiquetas),
    modoEtiquetas: f.modoEtiquetas === 'todas' ? 'todas' : 'alguna',
    excluirDias: Number.isFinite(excluirDias) && excluirDias >= 0 ? Math.floor(excluirDias) : null,
  };
}

function leerLimite(body) {
  const n = parseInt(body?.limite, 10);
  if (!Number.isFinite(n) || n < 1) return LIMITE_POR_DEFECTO;
  return Math.min(n, LIMITE_MAXIMO);
}

// Dirección pública del sitio (para las imágenes subidas). PUBLIC_URL tiene prioridad.
function urlPublica(req) {
  const configurada = (process.env.PUBLIC_URL || '').trim().replace(/\/+$/, '');
  return configurada || `${req.protocol}://${req.get('host')}`;
}

async function buscarDestinatarios(filtro, limite) {
  const { where, params } = construirFiltro({ ...filtro, soloActivos: true });
  const total = (await query(`SELECT count(*)::int AS n FROM contactos ${where}`, params)).rows[0].n;
  // Primero los que nunca recibieron nada, después los contactados hace más tiempo.
  const { rows } = await query(
    `SELECT id, razon_social, usuario, email, telefono FROM contactos ${where}
     ORDER BY ultimo_envio ASC NULLS FIRST, id ASC
     LIMIT ${limite}`,
    params
  );
  return { total, contactos: rows };
}

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

async function procesarCampana(campana, contactos, baseUrl) {
  campanaEnCurso = campana.id;
  try {
    for (let i = 0; i < contactos.length; i += TAMANO_TANDA) {
      const tanda = contactos.slice(i, i + TAMANO_TANDA);

      await Promise.all(
        tanda.map(async (contacto) => {
          const mail = renderMail(campana, contacto, { baseUrl });
          try {
            await enviarMail({ para: contacto.email, ...mail });
            await query(
              `INSERT INTO envios (campana_id, contacto_id, email, estado) VALUES ($1, $2, $3, 'ok')`,
              [campana.id, contacto.id, contacto.email]
            );
            await query(`UPDATE contactos SET ultimo_envio = now() WHERE id = $1`, [contacto.id]);
            await query(`UPDATE campanas SET ok = ok + 1 WHERE id = $1`, [campana.id]);
          } catch (err) {
            console.error(`❌ Error enviando a ${contacto.email}:`, err.message);
            await query(
              `INSERT INTO envios (campana_id, contacto_id, email, estado, error) VALUES ($1, $2, $3, 'error', $4)`,
              [campana.id, contacto.id, contacto.email, String(err.message).slice(0, 500)]
            );
            await query(`UPDATE campanas SET errores = errores + 1 WHERE id = $1`, [campana.id]);
          }
        })
      );

      if (i + TAMANO_TANDA < contactos.length) await esperar(PAUSA_MS);
    }
    await query(`UPDATE campanas SET estado = 'finalizada', finalizado_en = now() WHERE id = $1`, [campana.id]);
  } catch (err) {
    console.error('Error procesando la campaña', campana.id, err);
    await query(`UPDATE campanas SET estado = 'interrumpida', finalizado_en = now() WHERE id = $1`, [
      campana.id,
    ]).catch(() => {});
  } finally {
    campanaEnCurso = null;
  }
}

// ── Plantilla para arrancar: la última campaña o la plantilla inicial ──────
router.get('/api/campanas/ultima-plantilla', async (req, res) => {
  const { rows } = await query(`SELECT asunto, cuerpo FROM campanas ORDER BY creado_en DESC LIMIT 1`);
  res.json(rows[0] ?? PLANTILLA_INICIAL);
});

// ── Vista previa ─────────────────────────────────────────────────────────────
router.post('/api/campanas/preview', async (req, res) => {
  const asunto = String(req.body?.asunto ?? '');
  const cuerpo = String(req.body?.cuerpo ?? '').slice(0, 20000);

  let contacto = CONTACTO_EJEMPLO;
  let deEjemplo = true;
  const contactoId = Number(req.body?.contactoId);
  if (Number.isInteger(contactoId)) {
    const { rows } = await query(
      `SELECT razon_social, usuario, email, telefono FROM contactos WHERE id = $1`,
      [contactoId]
    );
    if (rows[0]) {
      contacto = rows[0];
      deEjemplo = false;
    }
  }

  const mail = renderMail({ asunto, cuerpo }, contacto);
  res.json({ asunto: mail.asunto, html: mail.html, contacto, deEjemplo });
});

// ── Cuántos y quiénes recibirían la campaña ─────────────────────────────────
router.post('/api/campanas/destinatarios', async (req, res) => {
  const filtro = leerFiltro(req.body);
  const limite = leerLimite(req.body);
  const { total, contactos } = await buscarDestinatarios(filtro, limite);
  res.json({ total, seEnviarian: contactos.length, limite, muestra: contactos.slice(0, 5) });
});

// ── Mail de prueba ──────────────────────────────────────────────────────────
const limitePruebas = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { message: 'Demasiados mails de prueba. Esperá unos minutos.' },
});

router.post('/api/campanas/prueba', limitePruebas, async (req, res) => {
  const plantilla = leerPlantilla(req.body);
  if (plantilla.error) return res.status(400).json({ message: plantilla.error });
  const para = String(req.body?.email ?? '').trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(para)) return res.status(400).json({ message: 'Email de prueba inválido' });
  if (!mailConfigurado) return res.status(503).json({ message: 'El envío de mails no está configurado en el servidor' });

  const mail = renderMail(plantilla, CONTACTO_EJEMPLO, { baseUrl: urlPublica(req) });
  await enviarMail({ para, ...mail, asunto: `[PRUEBA] ${mail.asunto}` });
  res.json({ ok: true });
});

// ── Enviar campaña ──────────────────────────────────────────────────────────
router.post('/api/campanas', async (req, res) => {
  const plantilla = leerPlantilla(req.body);
  if (plantilla.error) return res.status(400).json({ message: plantilla.error });
  if (!mailConfigurado) return res.status(503).json({ message: 'El envío de mails no está configurado en el servidor' });
  if (campanaEnCurso) {
    return res.status(409).json({ message: 'Ya hay una campaña enviándose. Esperá a que termine.' });
  }

  // Reserva el lugar antes de cualquier await para que dos pedidos simultáneos no arranquen dos envíos.
  campanaEnCurso = 'preparando';
  let campana;
  let contactos;
  try {
    const filtro = leerFiltro(req.body);
    const limite = leerLimite(req.body);
    ({ contactos } = await buscarDestinatarios(filtro, limite));
    if (!contactos.length) {
      campanaEnCurso = null;
      return res.status(400).json({ message: 'No hay destinatarios con ese filtro' });
    }
    const { rows } = await query(
      `INSERT INTO campanas (asunto, cuerpo, filtro, total, creado_por)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [plantilla.asunto, plantilla.cuerpo, { ...filtro, limite }, contactos.length, req.session.usuario.email]
    );
    campana = rows[0];
  } catch (err) {
    campanaEnCurso = null;
    throw err;
  }

  // Se procesa en segundo plano; el panel consulta el progreso.
  procesarCampana(campana, contactos, urlPublica(req));
  res.status(202).json({ id: campana.id, total: campana.total });
});

// ── Historial ───────────────────────────────────────────────────────────────
router.get('/api/campanas', async (req, res) => {
  const { rows } = await query(
    `SELECT id, asunto, estado, total, ok, errores, filtro, creado_por, creado_en, finalizado_en
     FROM campanas ORDER BY creado_en DESC LIMIT 200`
  );
  res.json(rows);
});

router.get('/api/campanas/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ message: 'Id inválido' });
  const { rows } = await query(`SELECT * FROM campanas WHERE id = $1`, [id]);
  if (!rows[0]) return res.status(404).json({ message: 'Campaña no encontrada' });
  const envios = (
    await query(
      `SELECT email, estado, error, enviado_en FROM envios WHERE campana_id = $1 ORDER BY enviado_en`,
      [id]
    )
  ).rows;
  res.json({ ...rows[0], envios });
});

export default router;
