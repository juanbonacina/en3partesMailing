// ═════════════════════════════════════════════════════════════════════════════
// Panel de emailing — contactos guardados en la base, campañas y historial.
// Todo el contenido que viene de datos se inserta con textContent (nunca innerHTML).
// ═════════════════════════════════════════════════════════════════════════════

const $ = (id) => document.getElementById(id);

// ── Utilidades ───────────────────────────────────────────────────────────────
async function api(metodo, url, cuerpo) {
  const opciones = { method: metodo, headers: {} };
  if (cuerpo !== undefined) {
    opciones.headers['Content-Type'] = 'application/json';
    opciones.body = JSON.stringify(cuerpo);
  }
  const res = await fetch(url, opciones);
  if (res.status === 401) {
    window.location.href = '/login';
    throw new Error('Sesión vencida');
  }
  const datos = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(datos.message || `Error ${res.status}`);
  return datos;
}

let toastTimer;
function toast(mensaje, tipo = 'ok') {
  const t = $('toast');
  t.textContent = mensaje;
  t.className = `toast ${tipo}`;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 4500);
}

function el(tag, props = {}, hijos = []) {
  const nodo = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'className') nodo.className = v;
    else if (k === 'text') nodo.textContent = v;
    else if (k.startsWith('on')) nodo.addEventListener(k.slice(2), v);
    else nodo.setAttribute(k, v);
  }
  for (const h of [].concat(hijos)) if (h != null) nodo.append(h);
  return nodo;
}

const formatoFecha = (iso, conHora = false) =>
  iso
    ? new Date(iso).toLocaleString('es-AR', conHora
        ? { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }
        : { day: '2-digit', month: '2-digit', year: 'numeric' })
    : '—';

const debounce = (fn, ms) => {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
};

const separarEtiquetas = (txt) =>
  String(txt || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

// ── Usuario y pestañas ───────────────────────────────────────────────────────
api('GET', '/api/me')
  .then((me) => {
    $('user-email').textContent = me.email;
    if (!$('prueba-email').value) $('prueba-email').value = me.email;
  })
  .catch(() => {});

document.querySelectorAll('.tab').forEach((boton) =>
  boton.addEventListener('click', () => mostrarTab(boton.dataset.tab))
);

function mostrarTab(nombre) {
  document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === nombre));
  document.querySelectorAll('.tab-panel').forEach((p) => (p.hidden = p.id !== `tab-${nombre}`));
  if (nombre === 'historial') cargarCampanas();
  if (nombre === 'campana') {
    actualizarDestinatarios();
  }
}

// ═════════════════════════════ CONTACTOS ═════════════════════════════════════
const estado = { pagina: 1, porPagina: 50, total: 0, contactos: [], seleccion: new Set(), etiquetas: [] };

async function cargarResumen() {
  const r = await api('GET', '/api/contactos/resumen');
  $('stat-total').textContent = r.total;
  $('stat-nunca').textContent = r.nunca;
  $('stat-contactados').textContent = r.contactados;
  $('stat-baja').textContent = r.baja;
}

async function cargarEtiquetas() {
  estado.etiquetas = await api('GET', '/api/etiquetas');

  const select = $('filtro-etiqueta');
  const actual = select.value;
  select.replaceChildren(el('option', { value: '', text: 'Todas las etiquetas' }));
  estado.etiquetas.forEach(({ etiqueta, cantidad }) =>
    select.append(el('option', { value: etiqueta, text: `${etiqueta} (${cantidad})` }))
  );
  select.value = estado.etiquetas.some((e) => e.etiqueta === actual) ? actual : '';

  $('lista-etiquetas').replaceChildren(...estado.etiquetas.map(({ etiqueta }) => el('option', { value: etiqueta })));
  renderChipsCampana();
}

function filtrosActuales() {
  return {
    q: $('filtro-q').value.trim(),
    etiqueta: $('filtro-etiqueta').value,
    estado: $('filtro-estado').value,
  };
}

async function cargarContactos() {
  const params = new URLSearchParams({ ...filtrosActuales(), pagina: estado.pagina, porPagina: estado.porPagina });
  const r = await api('GET', `/api/contactos?${params}`);
  estado.total = r.total;
  estado.contactos = r.contactos;
  renderContactos();
}

function renderContactos() {
  const tbody = $('tabla-contactos');
  tbody.replaceChildren(
    ...estado.contactos.map((c) => {
      const check = el('input', { type: 'checkbox', 'aria-label': `Seleccionar ${c.email}` });
      check.checked = estado.seleccion.has(c.id);
      check.addEventListener('change', () => {
        check.checked ? estado.seleccion.add(c.id) : estado.seleccion.delete(c.id);
        actualizarBulk();
      });

      const chips = el('div', { className: 'chips small' }, c.etiquetas.map((e) => el('span', { className: 'chip', text: e })));
      if (c.baja) chips.prepend(el('span', { className: 'chip danger', text: 'baja' }));

      return el('tr', { className: c.baja ? 'is-baja' : '' }, [
        el('td', { className: 'col-check' }, check),
        el('td', { text: c.razon_social || '—' }),
        el('td', { text: c.usuario || '—' }),
        el('td', { text: c.email }),
        el('td', { text: c.telefono || '—' }),
        el('td', {}, chips),
        el('td', { text: formatoFecha(c.ultimo_envio) }),
        el('td', {}, el('button', { className: 'link-btn', text: 'Editar', onclick: () => abrirModalContacto(c) })),
      ]);
    })
  );

  $('contactos-vacio').hidden = estado.contactos.length > 0;
  const desde = estado.total ? (estado.pagina - 1) * estado.porPagina + 1 : 0;
  const hasta = Math.min(estado.pagina * estado.porPagina, estado.total);
  $('pager-info').textContent = `${desde}–${hasta} de ${estado.total}`;
  $('pager-prev').disabled = estado.pagina <= 1;
  $('pager-next').disabled = hasta >= estado.total;
  $('check-todos').checked = estado.contactos.length > 0 && estado.contactos.every((c) => estado.seleccion.has(c.id));
  actualizarBulk();
}

function actualizarBulk() {
  const n = estado.seleccion.size;
  $('bulk-bar').hidden = n === 0;
  $('bulk-count').textContent = `${n} seleccionado${n === 1 ? '' : 's'}`;
}

async function refrescarContactos() {
  await Promise.all([cargarResumen(), cargarEtiquetas(), cargarContactos()]);
}

const recargarDesdePrimera = () => {
  estado.pagina = 1;
  estado.seleccion.clear();
  cargarContactos().catch((e) => toast(e.message, 'error'));
};
$('filtro-q').addEventListener('input', debounce(recargarDesdePrimera, 300));
$('filtro-etiqueta').addEventListener('change', recargarDesdePrimera);
$('filtro-estado').addEventListener('change', recargarDesdePrimera);
$('pager-prev').addEventListener('click', () => {
  estado.pagina--;
  cargarContactos();
});
$('pager-next').addEventListener('click', () => {
  estado.pagina++;
  cargarContactos();
});
$('check-todos').addEventListener('change', (e) => {
  estado.contactos.forEach((c) => (e.target.checked ? estado.seleccion.add(c.id) : estado.seleccion.delete(c.id)));
  renderContactos();
});

// ── Acciones masivas ─────────────────────────────────────────────────────────
document.querySelectorAll('#bulk-bar [data-accion]').forEach((boton) =>
  boton.addEventListener('click', async () => {
    const accion = boton.dataset.accion;
    const ids = [...estado.seleccion];
    const etiqueta = $('bulk-etiqueta').value.trim();
    if ((accion === 'agregar_etiqueta' || accion === 'quitar_etiqueta') && !etiqueta) {
      toast('Escribí la etiqueta', 'error');
      $('bulk-etiqueta').focus();
      return;
    }
    if (accion === 'eliminar' && !confirm(`¿Eliminar ${ids.length} contacto(s)? No se puede deshacer.`)) return;
    try {
      const r = await api('POST', '/api/contactos/acciones', { accion, ids, etiqueta });
      toast(`Listo: ${r.afectados} contacto(s) actualizados`);
      if (accion === 'eliminar') estado.seleccion.clear();
      await refrescarContactos();
    } catch (e) {
      toast(e.message, 'error');
    }
  })
);

// ── Modal de contacto ────────────────────────────────────────────────────────
let contactoEditando = null;

function abrirModalContacto(c = null) {
  contactoEditando = c;
  $('modal-contacto-titulo').textContent = c ? 'Editar contacto' : 'Nuevo contacto';
  $('c-razon').value = c?.razon_social ?? '';
  $('c-usuario').value = c?.usuario ?? '';
  $('c-email').value = c?.email ?? '';
  $('c-telefono').value = c?.telefono ?? '';
  $('c-etiquetas').value = (c?.etiquetas ?? []).join(', ');
  $('c-notas').value = c?.notas ?? '';
  $('c-baja').checked = Boolean(c?.baja);
  $('c-error').hidden = true;
  $('modal-contacto').hidden = false;
  $('c-razon').focus();
}

$('btnNuevoContacto').addEventListener('click', () => abrirModalContacto());

$('form-contacto').addEventListener('submit', async (e) => {
  e.preventDefault();
  const datos = {
    razon_social: $('c-razon').value,
    usuario: $('c-usuario').value,
    email: $('c-email').value,
    telefono: $('c-telefono').value,
    etiquetas: separarEtiquetas($('c-etiquetas').value),
    notas: $('c-notas').value,
    baja: $('c-baja').checked,
  };
  try {
    if (contactoEditando) await api('PUT', `/api/contactos/${contactoEditando.id}`, datos);
    else await api('POST', '/api/contactos', datos);
    $('modal-contacto').hidden = true;
    toast('Contacto guardado');
    await refrescarContactos();
  } catch (err) {
    $('c-error').textContent = err.message;
    $('c-error').hidden = false;
  }
});

document.querySelectorAll('.modal').forEach((modal) => {
  modal.addEventListener('click', (e) => {
    if (e.target === modal || e.target.hasAttribute('data-cerrar')) modal.hidden = true;
  });
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') document.querySelectorAll('.modal').forEach((m) => (m.hidden = true));
});

// ── Importar Excel ───────────────────────────────────────────────────────────
const sinAcentos = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

const ENCABEZADOS = {
  razon_social: ['razon social', 'razon_social', 'empresa', 'razonsocial'],
  usuario: ['usuario', 'nombre', 'contacto'],
  email: ['mail', 'email', 'e-mail', 'correo', 'correo electronico'],
  telefono: ['telefono', 'tel', 'celular', 'whatsapp'],
  enviado: ['mail enviado', 'enviado'],
  fecha: ['fecha del envio', 'fecha de envio', 'fecha envio', 'fecha'],
};
const ORDEN_POR_DEFECTO = { razon_social: 0, usuario: 1, email: 2, telefono: 3, enviado: 4, fecha: 5 };

function detectarColumnas(primeraFila) {
  const normalizada = primeraFila.map(sinAcentos);
  const mapa = {};
  for (const [campo, nombres] of Object.entries(ENCABEZADOS)) {
    const i = normalizada.findIndex((h) => nombres.includes(h));
    if (i >= 0) mapa[campo] = i;
  }
  if (mapa.email !== undefined) return { mapa, tieneEncabezado: true };
  const pareceDato = primeraFila.some((v) => String(v).includes('@'));
  return { mapa: ORDEN_POR_DEFECTO, tieneEncabezado: !pareceDato };
}

// Fechas del Excel: número de serie, objeto Date o texto "d/m/aaaa[, hh:mm:ss]".
function leerFecha(valor) {
  if (valor instanceof Date && !isNaN(valor)) return valor;
  if (typeof valor === 'number' && valor > 0) return new Date(Math.round((valor - 25569) * 86400000));
  const m = String(valor ?? '').match(/(\d{1,2})\/(\d{1,2})\/(\d{2,4})(?:[ ,]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (m) {
    const anio = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    const d = new Date(anio, Number(m[2]) - 1, Number(m[1]), Number(m[4] || 0), Number(m[5] || 0), Number(m[6] || 0));
    if (!isNaN(d)) return d;
  }
  return null;
}

function leerExcel(archivo) {
  return new Promise((resolve, reject) => {
    const lector = new FileReader();
    lector.onerror = () => reject(new Error('No se pudo leer el archivo'));
    lector.onload = (e) => {
      try {
        const libro = XLSX.read(new Uint8Array(e.target.result), { type: 'array' });
        const hoja = libro.Sheets[libro.SheetNames[0]];
        const filas = XLSX.utils.sheet_to_json(hoja, { header: 1, raw: true, defval: '' });
        if (!filas.length) return resolve([]);

        const { mapa, tieneEncabezado } = detectarColumnas(filas[0]);
        const inicio = tieneEncabezado ? 1 : 0;
        const val = (fila, campo) => (mapa[campo] === undefined ? '' : fila[mapa[campo]]);

        const contactos = [];
        filas.slice(inicio).forEach((fila, i) => {
          if (fila.every((v) => String(v).trim() === '')) return;
          const enviado = sinAcentos(val(fila, 'enviado')) === 'si';
          const fecha = enviado ? leerFecha(val(fila, 'fecha')) || new Date() : null;
          contactos.push({
            fila: i + inicio + 1,
            razon_social: String(val(fila, 'razon_social')).trim(),
            usuario: String(val(fila, 'usuario')).trim(),
            email: String(val(fila, 'email')).trim(),
            telefono: String(val(fila, 'telefono')).trim(),
            ultimo_envio: fecha ? fecha.toISOString() : null,
          });
        });
        resolve(contactos);
      } catch (err) {
        reject(new Error('El archivo no parece un Excel válido'));
      }
    };
    lector.readAsArrayBuffer(archivo);
  });
}

$('excelInput').addEventListener('change', (e) => {
  const archivo = e.target.files[0];
  $('file-name-label').textContent = archivo ? archivo.name : 'Ningún archivo seleccionado';
  $('btnImportar').disabled = !archivo;
  $('import-result').hidden = true;
});

$('btnImportar').addEventListener('click', async () => {
  const archivo = $('excelInput').files[0];
  if (!archivo) return;
  const boton = $('btnImportar');
  boton.disabled = true;
  boton.textContent = 'Importando…';
  try {
    const contactos = await leerExcel(archivo);
    if (!contactos.length) throw new Error('El Excel no tiene filas');
    const etiquetas = separarEtiquetas($('import-etiquetas').value);

    const total = { nuevos: 0, actualizados: 0, invalidos: [] };
    const TANDA = 1000;
    for (let i = 0; i < contactos.length; i += TANDA) {
      boton.textContent = `Importando… ${Math.min(i + TANDA, contactos.length)}/${contactos.length}`;
      const r = await api('POST', '/api/contactos/importar', { contactos: contactos.slice(i, i + TANDA), etiquetas });
      total.nuevos += r.nuevos;
      total.actualizados += r.actualizados;
      total.invalidos.push(...r.invalidos);
    }

    const caja = $('import-result');
    caja.replaceChildren(
      el('p', { text: `✓ ${total.nuevos} contactos nuevos · ${total.actualizados} ya existían y se actualizaron` })
    );
    if (total.invalidos.length) {
      const filas = total.invalidos.slice(0, 15).map((x) => `fila ${x.fila}${x.email ? ` (${x.email})` : ''}`);
      caja.append(
        el('p', {
          className: 'warn',
          text: `⚠ ${total.invalidos.length} filas sin mail válido se omitieron: ${filas.join(', ')}${total.invalidos.length > 15 ? '…' : ''}`,
        })
      );
    }
    caja.hidden = false;
    $('excelInput').value = '';
    $('file-name-label').textContent = 'Ningún archivo seleccionado';
    estado.pagina = 1;
    await refrescarContactos();
  } catch (err) {
    toast(err.message, 'error');
    boton.disabled = false;
  } finally {
    boton.textContent = 'Importar';
  }
});

// ── Exportar Excel ───────────────────────────────────────────────────────────
$('btnExportar').addEventListener('click', async () => {
  try {
    const params = new URLSearchParams({ ...filtrosActuales(), pagina: 1, porPagina: 20000 });
    const { contactos } = await api('GET', `/api/contactos?${params}`);
    if (!contactos.length) return toast('No hay contactos para exportar', 'error');
    const filas = contactos.map((c) => ({
      'Razon Social': c.razon_social,
      Usuario: c.usuario,
      Mail: c.email,
      'Teléfono': c.telefono,
      Etiquetas: c.etiquetas.join(', '),
      'Mail enviado': c.ultimo_envio ? 'SI' : '',
      'Fecha del envio': c.ultimo_envio ? new Date(c.ultimo_envio).toLocaleString('es-AR') : '',
      Baja: c.baja ? 'SI' : '',
      Notas: c.notas,
    }));
    const libro = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(libro, XLSX.utils.json_to_sheet(filas), 'Contactos');
    XLSX.writeFile(libro, `contactos_${new Date().toISOString().slice(0, 10)}.xlsx`);
  } catch (err) {
    toast(err.message, 'error');
  }
});

// ═════════════════════════════ NUEVA CAMPAÑA ═════════════════════════════════
const BORRADOR = 'en3p.borrador';
const etiquetasElegidas = new Set();
let contactoParaPreview = null;

function renderChipsCampana() {
  const caja = $('campana-etiquetas');
  // Descartar etiquetas que ya no existen
  for (const e of [...etiquetasElegidas]) if (!estado.etiquetas.some((x) => x.etiqueta === e)) etiquetasElegidas.delete(e);

  if (!estado.etiquetas.length) {
    caja.replaceChildren(el('span', { className: 'hint-inline', text: 'Todavía no hay etiquetas. Podés asignarlas al importar o desde la lista de contactos.' }));
    return;
  }
  caja.replaceChildren(
    ...estado.etiquetas.map(({ etiqueta, cantidad }) => {
      const chip = el('button', {
        type: 'button',
        className: `chip toggle${etiquetasElegidas.has(etiqueta) ? ' on' : ''}`,
        text: `${etiqueta} · ${cantidad}`,
      });
      chip.addEventListener('click', () => {
        etiquetasElegidas.has(etiqueta) ? etiquetasElegidas.delete(etiqueta) : etiquetasElegidas.add(etiqueta);
        chip.classList.toggle('on');
        actualizarDestinatarios();
      });
      return chip;
    })
  );
}

function datosCampana() {
  return {
    asunto: $('campana-asunto').value,
    cuerpo: $('campana-cuerpo').value,
    filtro: {
      etiquetas: [...etiquetasElegidas],
      modoEtiquetas: $('campana-modo').value,
      excluirDias: $('campana-excluir').value === '' ? null : Number($('campana-excluir').value),
    },
    limite: Number($('campana-limite').value) || 50,
  };
}

let ultimoResumen = null;
const actualizarDestinatarios = debounce(async () => {
  try {
    const { filtro, limite } = datosCampana();
    const r = await api('POST', '/api/campanas/destinatarios', { filtro, limite });
    ultimoResumen = r;
    $('destinatarios-resumen').textContent =
      r.total === 0
        ? 'Ningún contacto cumple este filtro.'
        : `Se enviará a ${r.seEnviarian} contacto${r.seEnviarian === 1 ? '' : 's'}` +
          (r.total > r.seEnviarian ? ` (de ${r.total} que cumplen el filtro; el resto queda para el próximo envío)` : '');
    $('destinatarios-resumen').classList.toggle('vacio', r.total === 0);
    const nuevo = r.muestra[0]?.id ?? null;
    if (nuevo !== contactoParaPreview) {
      contactoParaPreview = nuevo;
      actualizarPreview();
    }
  } catch (err) {
    $('destinatarios-resumen').textContent = err.message;
  }
}, 250);

const actualizarPreview = debounce(async () => {
  const { asunto, cuerpo } = datosCampana();
  try {
    const r = await api('POST', '/api/campanas/preview', { asunto, cuerpo, contactoId: contactoParaPreview });
    $('preview-asunto').textContent = r.asunto || '(sin asunto)';
    const nombre = r.contacto.usuario || r.contacto.razon_social || r.contacto.email;
    $('preview-para').textContent = r.deEjemplo
      ? `Para: ${r.contacto.email} (contacto de ejemplo)`
      : `Para: ${nombre} <${r.contacto.email}> (primer destinatario)`;
    $('preview-frame').srcdoc = r.html;
  } catch (err) {
    $('preview-asunto').textContent = err.message;
  }
}, 350);

// Escala la vista previa para que el mail (632 px) entre en la columna sin cambiar su diseño.
const ANCHO_MAIL = 632;
function ajustarEscalaPreview() {
  const wrap = $('preview-wrap');
  const escala = Math.min(1, wrap.clientWidth / ANCHO_MAIL) || 1;
  const frame = $('preview-frame');
  frame.style.transform = `scale(${escala})`;
  frame.style.height = `${wrap.clientHeight / escala}px`;
}
new ResizeObserver(ajustarEscalaPreview).observe($('preview-wrap'));

function guardarBorrador() {
  const { asunto, cuerpo } = datosCampana();
  localStorage.setItem(BORRADOR, JSON.stringify({ asunto, cuerpo }));
}

function cargarEnEditor({ asunto, cuerpo }) {
  $('campana-asunto').value = asunto;
  $('campana-cuerpo').value = cuerpo;
  guardarBorrador();
  actualizarPreview();
}

async function iniciarEditor() {
  let borrador = null;
  try {
    borrador = JSON.parse(localStorage.getItem(BORRADOR));
  } catch {}
  if (borrador?.asunto || borrador?.cuerpo) {
    cargarEnEditor(borrador);
  } else {
    cargarEnEditor(await api('GET', '/api/campanas/ultima-plantilla'));
  }
}

['campana-asunto', 'campana-cuerpo'].forEach((id) =>
  $(id).addEventListener('input', () => {
    guardarBorrador();
    actualizarPreview();
  })
);
['campana-modo', 'campana-excluir', 'campana-limite'].forEach((id) =>
  $(id).addEventListener('change', actualizarDestinatarios)
);

document.querySelectorAll('[data-var]').forEach((boton) =>
  boton.addEventListener('click', () => {
    const area = $('campana-cuerpo');
    const { selectionStart: ini, selectionEnd: fin, value } = area;
    let insertar = boton.dataset.var;
    // Si hay texto seleccionado, se usa para negrita / enlace
    const seleccionado = value.slice(ini, fin);
    if (seleccionado && insertar.includes('texto')) insertar = insertar.replace('texto', seleccionado);
    else if (seleccionado && insertar.startsWith('[')) insertar = insertar.replace('Texto del enlace', seleccionado);
    area.setRangeText(insertar, ini, fin, 'end');
    area.focus();
    guardarBorrador();
    actualizarPreview();
  })
);

// ── Imágenes ─────────────────────────────────────────────────────────────────
const ANCHO_MAXIMO_IMAGEN = 1200; // se achica antes de subir (el mail mide 600, x2 para pantallas retina)
let imagenSubida = null;
let cursorCuerpo = 0;

// Achica fotos grandes en el navegador para que los mails pesen poco. Los GIF se suben tal cual (pueden ser animados).
async function prepararImagen(archivo) {
  const bitmap = await createImageBitmap(archivo);
  const { width, height } = bitmap;
  if (archivo.type === 'image/gif') {
    bitmap.close?.();
    return { blob: archivo, ancho: width };
  }
  const escala = Math.min(1, ANCHO_MAXIMO_IMAGEN / width);
  if (escala === 1 && archivo.size <= 400 * 1024) {
    bitmap.close?.();
    return { blob: archivo, ancho: width };
  }

  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * escala);
  canvas.height = Math.round(height * escala);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();

  // Si tiene partes transparentes se mantiene PNG; si no, JPG pesa mucho menos.
  const pixeles = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  let transparente = false;
  for (let i = 3; i < pixeles.length; i += 16) {
    if (pixeles[i] < 250) {
      transparente = true;
      break;
    }
  }
  let tipo = 'image/png';
  if (!transparente) {
    tipo = 'image/jpeg';
    ctx.globalCompositeOperation = 'destination-over';
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  const blob = await new Promise((r) => canvas.toBlob(r, tipo, 0.85));
  // Si no se achicó y el original pesa menos, se usa el original.
  if (escala === 1 && archivo.size <= blob.size) return { blob: archivo, ancho: width };
  return { blob, ancho: canvas.width };
}

$('btnImagen').addEventListener('click', () => {
  cursorCuerpo = $('campana-cuerpo').selectionStart;
  $('imagenInput').click();
});

$('imagenInput').addEventListener('change', async (e) => {
  const archivo = e.target.files[0];
  e.target.value = '';
  if (!archivo) return;
  const boton = $('btnImagen');
  boton.disabled = true;
  boton.textContent = 'subiendo…';
  try {
    const { blob, ancho } = await prepararImagen(archivo);
    const res = await fetch('/api/imagenes', {
      method: 'POST',
      headers: { 'Content-Type': blob.type, 'X-Nombre': encodeURIComponent(archivo.name), 'X-Ancho': String(ancho) },
      body: blob,
    });
    if (res.status === 401) return (window.location.href = '/login');
    const datos = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(res.status === 413 ? 'La imagen pesa demasiado (máximo 2,5 MB)' : datos.message || 'No se pudo subir la imagen');
    }

    imagenSubida = datos;
    $('img-vista').src = datos.url;
    $('img-alt').value = archivo.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').slice(0, 120);
    $('img-enlace').value = '';
    $('img-ancho').value = Math.min(ancho, 600);
    $('img-error').hidden = true;
    $('modal-imagen').hidden = false;
    $('img-alt').focus();
  } catch (err) {
    toast(err.message, 'error');
  } finally {
    boton.disabled = false;
    boton.textContent = 'imagen';
  }
});

$('form-imagen').addEventListener('submit', (e) => {
  e.preventDefault();
  const alt = $('img-alt').value.replace(/[\[\]|\n]/g, ' ').trim();
  const enlace = $('img-enlace').value.trim();
  const ancho = parseInt($('img-ancho').value, 10);
  if (enlace && !/^https?:\/\/\S+$/.test(enlace)) {
    $('img-error').textContent = 'El enlace tiene que empezar con https://';
    $('img-error').hidden = false;
    return;
  }
  const descripcion = ancho > 0 ? `${alt}|${Math.min(ancho, 1200)}` : alt;
  const imagen = `![${descripcion}](${imagenSubida.url})`;
  // Los paréntesis cortarían el enlace dentro de la sintaxis: se codifican.
  const enlaceSeguro = enlace.replace(/\(/g, '%28').replace(/\)/g, '%29');
  const insertar = enlace ? `[${imagen}](${enlaceSeguro})` : imagen;

  const area = $('campana-cuerpo');
  const antes = area.value.slice(0, cursorCuerpo);
  // Detrás de un espacio no se agrega salto: así dos imágenes pueden quedar en la misma línea.
  const separador = antes === '' || /\s$/.test(antes) ? '' : '\n';
  area.setRangeText(`${separador}${insertar}\n`, cursorCuerpo, cursorCuerpo, 'end');
  $('modal-imagen').hidden = true;
  area.focus();
  guardarBorrador();
  actualizarPreview();
});

$('btnPrueba').addEventListener('click', async () => {
  const { asunto, cuerpo } = datosCampana();
  const email = $('prueba-email').value.trim();
  const boton = $('btnPrueba');
  boton.disabled = true;
  try {
    await api('POST', '/api/campanas/prueba', { asunto, cuerpo, email });
    toast(`Prueba enviada a ${email}`);
  } catch (err) {
    toast(err.message, 'error');
  } finally {
    boton.disabled = false;
  }
});

$('btnEnviarCampana').addEventListener('click', async () => {
  const datos = datosCampana();
  if (!datos.asunto.trim()) return toast('Falta el asunto', 'error');
  if (!datos.cuerpo.trim()) return toast('Falta el cuerpo del mail', 'error');

  try {
    const resumen = await api('POST', '/api/campanas/destinatarios', { filtro: datos.filtro, limite: datos.limite });
    if (!resumen.seEnviarian) return toast('No hay destinatarios con ese filtro', 'error');
    if (!confirm(`Vas a enviar "${datos.asunto}" a ${resumen.seEnviarian} contacto(s). ¿Confirmás?`)) return;

    const { id, total } = await api('POST', '/api/campanas', datos);
    await seguirProgreso(id, total);
  } catch (err) {
    toast(err.message, 'error');
  }
});

async function seguirProgreso(id, total) {
  $('overlay').classList.add('active');
  $('overlay-bar').style.width = '0%';
  try {
    let campana;
    do {
      await new Promise((r) => setTimeout(r, 1500));
      campana = await api('GET', `/api/campanas/${id}`);
      const hechos = campana.ok + campana.errores;
      $('overlay-bar').style.width = `${Math.round((hechos / total) * 100)}%`;
      $('overlay-sub').textContent = `${hechos} de ${total} procesados · no cerrés la ventana`;
    } while (campana.estado === 'enviando');

    toast(
      `Campaña ${campana.estado}: ${campana.ok} enviados, ${campana.errores} con error`,
      campana.errores || campana.estado !== 'finalizada' ? 'error' : 'ok'
    );
    mostrarDetalle(campana);
  } finally {
    $('overlay').classList.remove('active');
    $('overlay-sub').textContent = 'Esto puede tardar unos minutos, no cerrés la ventana';
    refrescarContactos().catch(() => {});
    actualizarDestinatarios();
  }
}

// ═════════════════════════════ HISTORIAL ═════════════════════════════════════
const ESTADOS = { enviando: 'Enviando…', finalizada: 'Finalizada', interrumpida: 'Interrumpida' };

async function cargarCampanas() {
  const campanas = await api('GET', '/api/campanas');
  $('tabla-campanas').replaceChildren(
    ...campanas.map((c) =>
      el('tr', {}, [
        el('td', { text: formatoFecha(c.creado_en, true) }),
        el('td', { text: c.asunto }),
        el('td', { text: `${c.ok} / ${c.total}` }),
        el('td', { className: c.errores ? 'txt-danger' : '', text: String(c.errores) }),
        el('td', {}, el('span', { className: `badge ${c.estado}`, text: ESTADOS[c.estado] || c.estado })),
        el('td', { className: 'acciones' }, [
          el('button', { className: 'link-btn', text: 'Ver', onclick: async () => mostrarDetalle(await api('GET', `/api/campanas/${c.id}`)) }),
          el('button', {
            className: 'link-btn',
            text: 'Reutilizar',
            onclick: async () => {
              const detalle = await api('GET', `/api/campanas/${c.id}`);
              cargarEnEditor(detalle);
              mostrarTab('campana');
              toast('Mensaje cargado en "Nueva campaña"');
            },
          }),
        ]),
      ])
    )
  );
  $('campanas-vacio').hidden = campanas.length > 0;
}

function mostrarDetalle(c) {
  $('detalle-titulo').textContent = c.asunto;
  $('detalle-sub').textContent = `${formatoFecha(c.creado_en, true)} · ${ESTADOS[c.estado] || c.estado} · ${c.ok} enviados, ${c.errores} con error, ${c.total} destinatarios`;
  $('detalle-envios').replaceChildren(
    ...c.envios.map((e) =>
      el('div', { className: `result-item ${e.estado === 'ok' ? 'ok' : 'error'}` }, [
        el('span', { className: 'result-mail', text: e.email }),
        el('span', { className: 'result-status', text: e.estado === 'ok' ? '✓ Enviado' : `✗ ${e.error || 'Error'}` }),
      ])
    )
  );
  $('modal-campana').hidden = false;
}

// ── Arranque ─────────────────────────────────────────────────────────────────
refrescarContactos().catch((e) => toast(e.message, 'error'));
iniciarEditor().catch((e) => toast(e.message, 'error'));
