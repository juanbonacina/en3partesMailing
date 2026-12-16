import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderAsunto, renderCuerpoHtml, renderCuerpoTexto, PLANTILLA_INICIAL, renderMail } from '../src/plantilla.js';
import { construirFiltro, normalizarEtiquetas } from '../src/filtros.js';

const contacto = { usuario: 'Ana', razon_social: 'ACME', email: 'ana@acme.com', telefono: '' };

test('reemplaza variables en el asunto', () => {
  assert.equal(renderAsunto('Hola {{usuario}} de {{ razon_social }}', contacto), 'Hola Ana de ACME');
});

test('usa el valor alternativo si el campo está vacío', () => {
  assert.equal(renderAsunto('Tel: {{telefono|sin dato}}', contacto), 'Tel: sin dato');
  assert.equal(renderAsunto('Hola {{usuario|cliente}}', contacto), 'Hola Ana');
});

test('deja tal cual las variables desconocidas', () => {
  assert.equal(renderAsunto('{{otra}}', contacto), '{{otra}}');
});

test('escapa HTML del cuerpo y de los valores de los contactos', () => {
  const malo = { ...contacto, usuario: '<img src=x onerror=alert(1)>' };
  const html = renderCuerpoHtml('<script>alert(1)</script>\nHola {{usuario}}', malo);
  assert.ok(!html.includes('<script>'));
  assert.ok(!html.includes('<img'));
  assert.ok(html.includes('&lt;script&gt;'));
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
});

test('los valores de contactos no se interpretan como formato', () => {
  const raro = { ...contacto, usuario: '**[x](https://malo.com)**' };
  const html = renderCuerpoHtml('Hola {{usuario}}', raro);
  assert.ok(!html.includes('<a '));
  assert.ok(!html.includes('<strong>'));
});

test('negrita, enlaces, listas y párrafos', () => {
  const html = renderCuerpoHtml('**Hola**\nlinea 2\n\n[Ver](https://a.com/?x=1&y=2)\n\n- uno\n- dos', contacto);
  assert.ok(html.includes('<p><strong>Hola</strong><br>linea 2</p>'));
  assert.ok(html.includes('<a href="https://a.com/?x=1&amp;y=2" target="_blank" rel="noopener">Ver</a>'));
  assert.ok(html.includes('<ul><li>uno</li><li>dos</li></ul>'));
});

test('no acepta enlaces javascript:', () => {
  const html = renderCuerpoHtml('[x](javascript:alert(1))', contacto);
  assert.ok(!html.includes('<a '));
});

test('autoenlaza URLs sueltas', () => {
  const html = renderCuerpoHtml('Visitá https://en3partes.com/.', contacto);
  assert.ok(html.includes('<a href="https://en3partes.com/" target="_blank" rel="noopener">https://en3partes.com/</a>.'));
});

test('versión en texto plano', () => {
  assert.equal(renderCuerpoTexto('**Hola** {{usuario}}\n[Web](https://a.com)', contacto), 'Hola Ana\nWeb: https://a.com');
});

test('la plantilla inicial se renderiza completa', () => {
  const mail = renderMail(PLANTILLA_INICIAL, contacto);
  assert.equal(mail.asunto, 'Asegurá tus regalos de fin de año');
  assert.ok(mail.html.includes('Hola Ana,'));
  assert.ok(mail.html.includes('<li>Cantidad estimada:</li>'));
  assert.ok(mail.html.includes('>Visitá nuestra web</a>'));
});

test('normaliza etiquetas', () => {
  assert.deepEqual(normalizarEtiquetas([' Clientes ', 'clientes', '', 'Rubro  Textil']), ['clientes', 'rubro textil']);
});

test('construye filtros parametrizados', () => {
  const { where, params } = construirFiltro({ q: "50%_o'", etiquetas: ['a'], excluirDias: 30, soloActivos: true });
  assert.match(where, /ILIKE \$1/);
  assert.match(where, /etiquetas && \$2::text\[\]/);
  assert.match(where, /NOT baja/);
  assert.match(where, /make_interval\(days => \$3\)/);
  assert.deepEqual(params, ["%50\\%\\_o'%", ['a'], 30]);
  assert.match(construirFiltro({ excluirDias: 0 }).where, /ultimo_envio IS NULL/);
  assert.equal(construirFiltro({ excluirDias: null }).where, '');
});

test('imágenes subidas: usan la dirección pública y el ancho', () => {
  const html = renderCuerpoHtml('![Mochila|280](/img/0123456789abcdef01234567.png)', contacto, { baseUrl: 'https://app.com' });
  assert.ok(html.includes('<img src="https://app.com/img/0123456789abcdef01234567.png" alt="Mochila" width="280"'));
});

test('imagen con enlace y dos imágenes en la misma línea', () => {
  const html = renderCuerpoHtml(
    '[![A|290](/img/0123456789abcdef01234567.jpg)](https://en3partes.com/a) [![B|290](https://cdn.com/b.png)](https://en3partes.com/b)',
    contacto
  );
  assert.ok(html.includes('<a href="https://en3partes.com/a" target="_blank" rel="noopener"><img src="/img/0123456789abcdef01234567.jpg" alt="A" width="290"'));
  assert.ok(html.includes('<a href="https://en3partes.com/b" target="_blank" rel="noopener"><img src="https://cdn.com/b.png" alt="B" width="290"'));
  assert.equal((html.match(/<p>/g) || []).length, 1);
});

test('imágenes: no se aceptan rutas ni esquemas raros y el texto alternativo se escapa', () => {
  assert.ok(!renderCuerpoHtml('![x](javascript:alert(1))', contacto).includes('<img'));
  assert.ok(!renderCuerpoHtml('![x](/etc/passwd)', contacto).includes('<img'));
  const html = renderCuerpoHtml('![" onerror="alert(1)](https://a.com/i.png)', contacto);
  assert.ok(html.includes('alt="&quot; onerror=&quot;alert(1)"'));
});

test('imágenes en la versión de texto', () => {
  assert.equal(
    renderCuerpoTexto('[![Mochila|280](/img/0123456789abcdef01234567.png)](https://a.com/m)\n\n![Logo](https://a.com/l.png)', contacto),
    'Mochila: https://a.com/m\n\n[Logo]'
  );
});
