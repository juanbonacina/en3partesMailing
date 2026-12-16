// Armado de condiciones SQL para filtrar contactos (listado y destinatarios de campañas).

export function normalizarEtiqueta(valor) {
  return String(valor ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .slice(0, 40);
}

export function normalizarEtiquetas(lista) {
  if (!Array.isArray(lista)) return [];
  return [...new Set(lista.map(normalizarEtiqueta).filter(Boolean))].slice(0, 50);
}

/**
 * @param {object} f
 * @param {string}   [f.q]            búsqueda libre (razón social, usuario, email, teléfono)
 * @param {string[]} [f.etiquetas]    contactos con alguna (o todas) de estas etiquetas
 * @param {'alguna'|'todas'} [f.modoEtiquetas]
 * @param {'todos'|'nunca'|'contactados'|'baja'} [f.estado]
 * @param {number|null} [f.excluirDias]  excluir contactados en los últimos N días (0 = alguna vez)
 * @param {boolean}  [f.soloActivos]  excluir dados de baja
 * @param {number[]} [f.ids]          solo estos contactos
 */
export function construirFiltro(f = {}) {
  const condiciones = [];
  const params = [];
  const p = (valor) => {
    params.push(valor);
    return `$${params.length}`;
  };

  if (f.q && String(f.q).trim()) {
    const patron = `%${String(f.q).trim().replace(/[\\%_]/g, (c) => '\\' + c)}%`;
    const ph = p(patron);
    condiciones.push(
      `(razon_social ILIKE ${ph} OR usuario ILIKE ${ph} OR email ILIKE ${ph} OR telefono ILIKE ${ph})`
    );
  }

  const etiquetas = normalizarEtiquetas(f.etiquetas);
  if (etiquetas.length) {
    const operador = f.modoEtiquetas === 'todas' ? '@>' : '&&';
    condiciones.push(`etiquetas ${operador} ${p(etiquetas)}::text[]`);
  }

  if (f.estado === 'nunca') condiciones.push('ultimo_envio IS NULL AND NOT baja');
  if (f.estado === 'contactados') condiciones.push('ultimo_envio IS NOT NULL AND NOT baja');
  if (f.estado === 'baja') condiciones.push('baja');

  if (f.soloActivos) condiciones.push('NOT baja');

  const dias = f.excluirDias === null || f.excluirDias === undefined || f.excluirDias === '' ? null : Number(f.excluirDias);
  if (dias !== null && Number.isFinite(dias) && dias >= 0) {
    if (dias === 0) {
      condiciones.push('ultimo_envio IS NULL');
    } else {
      condiciones.push(`(ultimo_envio IS NULL OR ultimo_envio < now() - make_interval(days => ${p(Math.floor(dias))}))`);
    }
  }

  if (Array.isArray(f.ids)) {
    const ids = f.ids.map(Number).filter(Number.isInteger);
    condiciones.push(`id = ANY(${p(ids)}::int[])`);
  }

  return {
    where: condiciones.length ? `WHERE ${condiciones.join(' AND ')}` : '',
    params,
  };
}
