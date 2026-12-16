import pg from 'pg';

const { Pool } = pg;

if (!process.env.DATABASE_URL) {
  console.error('Falta la variable DATABASE_URL (cadena de conexión a PostgreSQL).');
  process.exit(1);
}

// La mayoría de los Postgres administrados (Render, Neon, Supabase) exigen SSL.
// Para una base local sin SSL, poné DATABASE_SSL=false.
const usarSSL = process.env.DATABASE_SSL !== 'false';

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: usarSSL ? { rejectUnauthorized: process.env.DATABASE_SSL_REJECT_UNAUTHORIZED !== 'false' } : false,
  max: 10,
});

export const query = (text, params) => pool.query(text, params);

// Esquema: se crea al arrancar si no existe (idempotente).
const ESQUEMA = `
CREATE TABLE IF NOT EXISTS contactos (
  id              SERIAL PRIMARY KEY,
  razon_social    TEXT NOT NULL DEFAULT '',
  usuario         TEXT NOT NULL DEFAULT '',
  email           TEXT NOT NULL,
  telefono        TEXT NOT NULL DEFAULT '',
  etiquetas       TEXT[] NOT NULL DEFAULT '{}',
  notas           TEXT NOT NULL DEFAULT '',
  baja            BOOLEAN NOT NULL DEFAULT false,
  ultimo_envio    TIMESTAMPTZ,
  creado_en       TIMESTAMPTZ NOT NULL DEFAULT now(),
  actualizado_en  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS contactos_email_unico ON contactos (lower(email));
CREATE INDEX IF NOT EXISTS contactos_etiquetas_idx ON contactos USING GIN (etiquetas);

CREATE TABLE IF NOT EXISTS campanas (
  id          SERIAL PRIMARY KEY,
  asunto      TEXT NOT NULL,
  cuerpo      TEXT NOT NULL,
  filtro      JSONB NOT NULL DEFAULT '{}',
  estado      TEXT NOT NULL DEFAULT 'enviando'
              CHECK (estado IN ('enviando', 'finalizada', 'interrumpida')),
  total       INTEGER NOT NULL DEFAULT 0,
  ok          INTEGER NOT NULL DEFAULT 0,
  errores     INTEGER NOT NULL DEFAULT 0,
  creado_por  TEXT NOT NULL DEFAULT '',
  creado_en   TIMESTAMPTZ NOT NULL DEFAULT now(),
  finalizado_en TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS envios (
  id           SERIAL PRIMARY KEY,
  campana_id   INTEGER NOT NULL REFERENCES campanas(id) ON DELETE CASCADE,
  contacto_id  INTEGER REFERENCES contactos(id) ON DELETE SET NULL,
  email        TEXT NOT NULL,
  estado       TEXT NOT NULL CHECK (estado IN ('ok', 'error')),
  error        TEXT,
  enviado_en   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS envios_campana_idx ON envios (campana_id);

CREATE TABLE IF NOT EXISTS imagenes (
  id         TEXT PRIMARY KEY,
  nombre     TEXT NOT NULL DEFAULT '',
  tipo       TEXT NOT NULL,
  ancho      INTEGER,
  datos      BYTEA NOT NULL,
  tamano     INTEGER NOT NULL,
  creado_por TEXT NOT NULL DEFAULT '',
  creado_en  TIMESTAMPTZ NOT NULL DEFAULT now()
);
`;

export async function inicializarDB() {
  await pool.query(ESQUEMA);
  // Si el servidor se reinició en medio de un envío, esa campaña quedó a medias.
  await pool.query(
    `UPDATE campanas SET estado = 'interrumpida', finalizado_en = now() WHERE estado = 'enviando'`
  );
}
