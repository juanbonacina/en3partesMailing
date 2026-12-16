// Plantillas de mail escritas desde el panel.
//
// Formato soportado en el cuerpo (texto plano, todo lo demás se escapa):
//   {{usuario}} {{razon_social}} {{email}} {{telefono}}   variables del contacto
//   {{usuario|cliente}}                                    valor alternativo si está vacío
//   **texto**                                              negrita
//   [texto](https://...)                                   enlace
//   https://...                                            enlace automático
//   ![Descripción|300](/img/abc.png)                       imagen (300 = ancho en px, opcional)
//   [![Descripción|300](/img/abc.png)](https://...)        imagen que lleva a un enlace
//   - item                                                 lista (líneas seguidas que empiezan con "- ")
//   línea en blanco                                        nuevo párrafo

export const VARIABLES = {
  usuario: (c) => c.usuario,
  razon_social: (c) => c.razon_social,
  email: (c) => c.email,
  telefono: (c) => c.telefono,
};

const RE_VARIABLE = /\{\{\s*([a-zA-Z_]+)\s*(?:\|([^}]*))?\}\}/g;
const URL_IMAGEN = String.raw`(?:https?:\/\/[^\s)]+|\/img\/[a-f0-9]{24}\.(?:png|jpg|gif|webp))`;
const RE_IMAGEN_ENLAZADA = new RegExp(String.raw`\[!\[([^\]\n]*)\]\((${URL_IMAGEN})\)\]\((https?:\/\/[^\s)]+)\)`, 'g');
const RE_IMAGEN = new RegExp(String.raw`!\[([^\]\n]*)\]\((${URL_IMAGEN})\)`, 'g');
const RE_ENLACE_MD = /\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g;
const RE_URL = /\bhttps?:\/\/[^\s<]+[^\s<.,;:!?)\]'"]/g;

export function escaparHtml(texto) {
  return String(texto)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function valorVariable(contacto, nombre, alternativo) {
  const obtener = VARIABLES[nombre.toLowerCase()];
  if (!obtener) return null; // variable desconocida: se deja el texto tal cual
  const valor = String(obtener(contacto) ?? '').trim();
  return valor || String(alternativo ?? '').trim();
}

function reemplazarVariables(texto, contacto, transformar = (v) => v) {
  return texto.replace(RE_VARIABLE, (original, nombre, alternativo) => {
    const valor = valorVariable(contacto, nombre, alternativo);
    return valor === null ? original : transformar(valor);
  });
}

export function renderAsunto(asunto, contacto) {
  return reemplazarVariables(String(asunto ?? ''), contacto).replace(/\s+/g, ' ').trim();
}

// Marcadores con caracteres de control para que nada de lo que se inserte
// (valores de contactos, enlaces ya armados) vuelva a ser interpretado.
function crearReservas() {
  const items = [];
  return {
    guardar(html) {
      items.push(html);
      return `\u0001${items.length - 1}\u0002`;
    },
    restaurar(texto) {
      // Se repite por si una reserva contiene otra (p. ej. variable dentro de un enlace).
      let anterior;
      do {
        anterior = texto;
        texto = texto.replace(/\u0001(\d+)\u0002/g, (_, i) => items[Number(i)]);
      } while (texto !== anterior);
      return texto;
    },
  };
}

// "Descripción|300" → { alt: 'Descripción', ancho: 300 }
function leerAlt(alt) {
  const m = /^(.*?)\s*\|\s*(\d{1,4})\s*$/.exec(alt);
  if (!m) return { alt: alt.trim(), ancho: null };
  const ancho = Math.min(Number(m[2]), 1200);
  return { alt: m[1].trim(), ancho: ancho > 0 ? ancho : null };
}

function htmlImagen(altCrudo, src, baseUrl) {
  const { alt, ancho } = leerAlt(altCrudo);
  const url = src.startsWith('/') && baseUrl ? baseUrl + src : src;
  const atributoAncho = ancho ? ` width="${ancho}"` : '';
  return `<img src="${url}" alt="${alt}"${atributoAncho} style="max-width:100%;height:auto;border:0;vertical-align:top;">`;
}

function formatoEnLinea(texto, reservas, opciones) {
  let html = texto;
  html = html.replace(RE_IMAGEN_ENLAZADA, (_, alt, src, enlace) =>
    reservas.guardar(`<a href="${enlace}" target="_blank" rel="noopener">${htmlImagen(alt, src, opciones.baseUrl)}</a>`)
  );
  html = html.replace(RE_IMAGEN, (_, alt, src) => reservas.guardar(htmlImagen(alt, src, opciones.baseUrl)));
  html = html.replace(RE_ENLACE_MD, (_, etiqueta, url) =>
    reservas.guardar(`<a href="${url}" target="_blank" rel="noopener">${etiqueta}</a>`)
  );
  html = html.replace(RE_URL, (url) =>
    reservas.guardar(`<a href="${url}" target="_blank" rel="noopener">${url}</a>`)
  );
  html = html.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  return html;
}

export function renderCuerpoHtml(cuerpo, contacto, opciones = {}) {
  const reservas = crearReservas();
  const conVariables = reemplazarVariables(String(cuerpo ?? '').replace(/\r\n?/g, '\n'), contacto, (v) =>
    reservas.guardar(escaparHtml(v))
  );
  const escapado = escaparHtml(conVariables);

  const bloques = escapado
    .split(/\n\s*\n/)
    .map((b) => b.replace(/^\n+|\n+$/g, ''))
    .filter((b) => b.trim() !== '');

  const html = bloques
    .map((bloque) => {
      const lineas = bloque.split('\n');
      const esLista = lineas.every((l) => /^\s*[-•]\s+/.test(l));
      if (esLista) {
        const items = lineas.map((l) => `<li>${formatoEnLinea(l.replace(/^\s*[-•]\s+/, ''), reservas, opciones)}</li>`);
        return `<ul>${items.join('')}</ul>`;
      }
      return `<p>${lineas.map((l) => formatoEnLinea(l, reservas, opciones)).join('<br>')}</p>`;
    })
    .join('\n');

  return reservas.restaurar(html);
}

export function renderCuerpoTexto(cuerpo, contacto) {
  return reemplazarVariables(String(cuerpo ?? '').replace(/\r\n?/g, '\n'), contacto)
    .replace(RE_IMAGEN_ENLAZADA, (_, alt, src, enlace) => `${leerAlt(alt).alt || 'Ver'}: ${enlace}`)
    .replace(RE_IMAGEN, (_, alt) => (leerAlt(alt).alt ? `[${leerAlt(alt).alt}]` : ''))
    .replace(RE_ENLACE_MD, '$1: $2')
    .replace(/\*\*([^*\n]+)\*\*/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function envolverHtml(contenido) {
  return `<!DOCTYPE html>
<html lang="es">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#ffffff;">
<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.55;color:#1a2540;max-width:600px;padding:16px;">
${contenido}
</div>
</body>
</html>`;
}

// opciones.baseUrl: dirección pública del sitio, para que las imágenes subidas
// (/img/...) se vean desde el cliente de mail del destinatario.
export function renderMail({ asunto, cuerpo }, contacto, opciones = {}) {
  return {
    asunto: renderAsunto(asunto, contacto),
    html: envolverHtml(renderCuerpoHtml(cuerpo, contacto, opciones)),
    texto: renderCuerpoTexto(cuerpo, contacto),
  };
}

// Plantilla inicial: el último mail que estaba fijo en el código.
export const PLANTILLA_INICIAL = {
  asunto: 'Asegurá tus regalos de fin de año',
  cuerpo: `Hola {{usuario}},

Se acerca el fin de año y estamos tomando los últimos pedidos para la agenda de producción de diciembre.

Creamos propuestas únicas y 100% personalizadas con tu marca, adaptando nuestro catálogo o materializando la idea que tengas en mente.

[Ver catálogo](https://drive.google.com/file/d/19LUfRA_SoGRSywe2_hEq1GS4cYqwiYjM/view?usp=sharing)

**No te quedes afuera.** Respondé este correo con estos datos y un asesor te contacta hoy mismo para enviarte una propuesta:

- Cantidad estimada:
- Presupuesto por persona:
- Fecha del evento / entrega:

Saludos.

Equipo de ventas
**EN3PARTES**

[Visitá nuestra web](https://en3partes.com/)`,
};
