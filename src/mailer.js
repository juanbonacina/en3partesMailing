import nodemailer from 'nodemailer';

const GMAIL_USER = process.env.GMAIL_USER;
const GMAIL_PASS = process.env.GMAIL_PASS;
// Opcional: otro servidor SMTP en lugar de Gmail (usa GMAIL_USER / GMAIL_PASS como credenciales).
const SMTP_HOST = process.env.SMTP_HOST;
const SMTP_PORT = Number(process.env.SMTP_PORT) || 587;
// Nombre que ven los destinatarios en el remitente (opcional).
const MAIL_FROM_NAME = process.env.MAIL_FROM_NAME || 'EN3PARTES';

export const mailConfigurado = Boolean(GMAIL_USER && GMAIL_PASS);

let transporter = null;

function obtenerTransporter() {
  if (!mailConfigurado) {
    throw new Error('Faltan GMAIL_USER / GMAIL_PASS en las variables de entorno');
  }
  if (!transporter) {
    const servidor = SMTP_HOST
      ? { host: SMTP_HOST, port: SMTP_PORT, secure: SMTP_PORT === 465 }
      : { service: 'gmail' };
    transporter = nodemailer.createTransport({
      ...servidor,
      auth: { user: GMAIL_USER, pass: GMAIL_PASS },
      pool: true, // mantiene la conexión abierta entre tandas
      maxConnections: 3,
      connectionTimeout: 30000,
      greetingTimeout: 30000,
      socketTimeout: 30000,
      // Se verifica el certificado de Gmail (antes estaba desactivado).
    });
  }
  return transporter;
}

export function enviarMail({ para, asunto, html, texto }) {
  return obtenerTransporter().sendMail({
    from: { name: MAIL_FROM_NAME, address: GMAIL_USER },
    to: para,
    subject: asunto,
    html,
    text: texto,
  });
}
