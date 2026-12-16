import { cortex } from '@cortex/app-sdk';
import type { QueryOptions, SdkRow } from '@cortex/app-sdk';

/**
 * PREFACTURACIÓN — los datos.
 *
 * Las mismas cuatro tablas de siempre (guías, manifiestos, clientes, tarifas):
 * esta pantalla no cambia ni una regla, sólo deja de mostrarlas como hoja. Los
 * permisos, el flujo de estados (Pendiente → OK / Rechazado → Enviado a Siigo),
 * la TRM por fecha de traslado y el total (kilos × tarifa) los sigue decidiendo
 * el servidor; aquí se lee, se agrupa por manifiesto y se escribe por el SDK.
 */

export const T_GUIAS = 'prefacturacion';
export const T_MANIFIESTOS = 'manifiestos_prefactura';
export const T_CLIENTES = 'clientes_facturacion';
export const T_TARIFAS = 'tarifas_prefactura';
export const T_VUELOS = 'vuelos';

export const PARCIALES = ['No', 'P.A', 'P.B', 'P.FINAL'] as const;

// ---------------------------------------------------------------------------
// Valores
// ---------------------------------------------------------------------------

export interface Rel {
  id: string;
  label: string;
}

/** Una relación llega como {"id","label"}, como ese mismo JSON en texto, o como el id pelado. */
export function rel(v: unknown): Rel | null {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'object') {
    const o = v as { id?: unknown; label?: unknown };
    if (o.id !== undefined)
      return { id: String(o.id), label: typeof o.label === 'string' ? o.label : String(o.id) };
    return null;
  }
  const s = String(v);
  if (s.startsWith('{')) {
    try {
      const o = JSON.parse(s) as { id?: unknown; label?: unknown };
      if (o.id !== undefined)
        return { id: String(o.id), label: typeof o.label === 'string' ? o.label : String(o.id) };
    } catch {
      /* no era JSON: se toma como id */
    }
  }
  return { id: s, label: s };
}

export const txt = (v: unknown): string =>
  v === null || v === undefined ? '' : typeof v === 'object' ? (rel(v)?.label ?? '') : String(v);

/** Número venga como venga («1.234,5», «1234.5», 1234.5). Vacío o basura = null. */
export function num(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  let s = String(v)
    .trim()
    .replace(/[^\d.,-]/g, '');
  if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

// ---------------------------------------------------------------------------
// Formas
// ---------------------------------------------------------------------------

export type EstadoGuia = 'Pendiente' | 'OK' | 'Rechazado' | 'Enviado a Siigo';

export interface Guia {
  id: string;
  guia: string;
  cliente: Rel | null;
  aliado: string;
  parcial: string;
  vuelo: string;
  fechaArribo: string;
  fechaTraslado: string;
  piezas: number | null;
  kilos: number | null;
  tarifa: Rel | null;
  tarifaUsd: number | null;
  totalUsd: number | null;
  trm: number | null;
  totalCop: number | null;
  manifiestoId: string;
  estado: EstadoGuia;
  motivo: string;
  alerta: string;
  etapa: string;
  /** El vuelo de Operación en el que viene (vacío = se registró a mano). */
  vueloId: string;
}

export interface Manifiesto {
  id: string;
  nombre: string;
  numero: string;
  fva: string;
  estado: string;
  cobroUsd: number | null;
  cobroDetalle: string;
  fechaTraslado: string;
  trm: number | null;
  factura: string;
  facturaEnlace: string;
  cruce: string;
  difCop: number | null;
  error: string;
  /** A quién sale la factura (lo suma la regla desde las guías). */
  facturarA: string;
  vueloId: string;
  /** «AV 245», si el manifiesto nació de un vuelo de Operación. */
  vuelo: string;
}

export interface Cliente {
  id: string;
  nombre: string;
}

export interface Tarifa {
  id: string;
  nombre: string;
  usd: number;
}

export function aGuia(r: SdkRow): Guia {
  const v = r.values;
  const kilos = num(v.kilos);
  const tarifaUsd = num(v.tarifa_usd);
  const totalUsd =
    num(v.total_usd) ??
    (kilos !== null && tarifaUsd !== null ? Math.round(kilos * tarifaUsd * 100) / 100 : null);
  const trm = num(v.trm);
  const estado = txt(v.estado) as EstadoGuia;
  return {
    id: r.id,
    guia: txt(v.guia) || r.label,
    cliente: rel(v.cliente),
    aliado: txt(v.aliado),
    parcial: txt(v.parciales) || 'No',
    vuelo: txt(v.vuelo_aerolinea),
    fechaArribo: txt(v.fecha_arribo).slice(0, 10),
    fechaTraslado: txt(v.fecha_traslado).slice(0, 10),
    piezas: num(v.piezas),
    kilos,
    tarifa: rel(v.tarifa),
    tarifaUsd,
    totalUsd,
    trm,
    totalCop:
      num(v.total_cop) ?? (totalUsd !== null && trm !== null ? Math.round(totalUsd * trm) : null),
    manifiestoId: rel(v.manifiesto)?.id ?? '',
    estado: estado || 'Pendiente',
    motivo: txt(v.motivo_rechazo),
    alerta: txt(v.alerta_duplicada),
    etapa: txt(v.etapa),
    vueloId: rel(v.vuelo)?.id ?? '',
  };
}

export function aManifiesto(r: SdkRow): Manifiesto {
  const v = r.values;
  return {
    id: r.id,
    nombre: txt(v.nombre) || r.label,
    numero: txt(v.n_manifiesto),
    fva: txt(v.fva),
    estado: txt(v.estado) || 'Pendiente',
    cobroUsd: num(v.cobro_adicional),
    cobroDetalle: txt(v.cobro_adicional_detalle),
    fechaTraslado: txt(v.fecha_traslado).slice(0, 10),
    trm: num(v.trm),
    factura: txt(v.factura_siigo) || txt(v.factura_numero),
    facturaEnlace: txt(v.factura_enlace),
    cruce: txt(v.estado_cruce),
    difCop: num(v.dif_cop),
    error: txt(v.fact_error),
    facturarA: txt(v.facturar_a),
    vueloId: rel(v.vuelo)?.id ?? '',
    vuelo: txt(rel(v.vuelo)?.label),
  };
}

// ---------------------------------------------------------------------------
// Lo que le falta a una guía y en qué etapa va un manifiesto
// ---------------------------------------------------------------------------

/** Lo mismo que el servidor exige para aprobar: kilos, tarifa, TRM y fecha de traslado. */
export function faltas(g: Guia): string[] {
  const f: string[] = [];
  if (!g.kilos) f.push('kilos');
  if (!g.tarifa && g.tarifaUsd === null) f.push('tarifa');
  if (!g.fechaTraslado) f.push('fecha de traslado');
  else if (!g.trm) f.push('TRM');
  return f;
}

export type Etapa = 'registro' | 'aprobar' | 'aprobado' | 'facturado';

export const ETAPAS: { id: Etapa; titulo: string; ayuda: string }[] = [
  { id: 'registro', titulo: 'En registro', ayuda: 'Falta algún dato o hay guías rechazadas' },
  { id: 'aprobar', titulo: 'Por aprobar', ayuda: 'Completas, esperan al aprobador' },
  { id: 'aprobado', titulo: 'Aprobado', ayuda: 'Listas para facturar en Siigo' },
  { id: 'facturado', titulo: 'Facturado', ayuda: 'Ya están en Siigo' },
];

export interface Grupo {
  m: Manifiesto;
  guias: Guia[];
  etapa: Etapa;
  piezas: number;
  kilos: number;
  usd: number;
  cop: number;
  pendientes: number;
  aprobadas: number;
  rechazadas: number;
  incompletas: number;
  clientes: string[];
  fecha: string;
}

export function etapaDe(m: Manifiesto, guias: Guia[]): Etapa {
  if (m.estado.startsWith('Enviado') || m.factura) return 'facturado';
  if (!guias.length) return 'registro';
  if (guias.every((g) => g.estado === 'Enviado a Siigo')) return 'facturado';
  if (guias.some((g) => g.estado === 'Rechazado' || (g.estado === 'Pendiente' && faltas(g).length)))
    return 'registro';
  if (guias.some((g) => g.estado === 'Pendiente')) return 'aprobar';
  return 'aprobado';
}

export function agrupar(manifiestos: Manifiesto[], guias: Guia[]): Grupo[] {
  const por = new Map<string, Guia[]>();
  for (const g of guias) {
    if (!g.manifiestoId || g.etapa === 'Esperada') continue;
    const l = por.get(g.manifiestoId);
    if (l) l.push(g);
    else por.set(g.manifiestoId, [g]);
  }
  return manifiestos.map((m) => {
    const gs = por.get(m.id) ?? [];
    const suma = (f: (g: Guia) => number | null) => gs.reduce((t, g) => t + (f(g) ?? 0), 0);
    return {
      m,
      guias: gs,
      etapa: etapaDe(m, gs),
      piezas: suma((g) => g.piezas),
      kilos: suma((g) => g.kilos),
      usd: Math.round((suma((g) => g.totalUsd) + (m.cobroUsd ?? 0)) * 100) / 100,
      cop: Math.round(
        suma((g) => g.totalCop) + (m.cobroUsd ?? 0) * (m.trm ?? gs.find((g) => g.trm)?.trm ?? 0),
      ),
      pendientes: gs.filter((g) => g.estado === 'Pendiente').length,
      aprobadas: gs.filter((g) => g.estado === 'OK' || g.estado === 'Enviado a Siigo').length,
      rechazadas: gs.filter((g) => g.estado === 'Rechazado').length,
      incompletas: gs.filter((g) => g.estado === 'Pendiente' && faltas(g).length).length,
      clientes: [...new Set(gs.map((g) => g.cliente?.label ?? '').filter(Boolean))],
      fecha:
        m.fechaTraslado ||
        gs
          .map((g) => g.fechaTraslado)
          .filter(Boolean)
          .sort()
          .pop() ||
        '',
    };
  });
}

// ---------------------------------------------------------------------------
// Lectura: lo reciente primero, y hacia atrás por páginas
// ---------------------------------------------------------------------------

export const PAGINA = 500;

export async function pagina(table: string, opts: QueryOptions, desde: number): Promise<SdkRow[]> {
  const res = await cortex.tables.query(table, { ...opts, limit: PAGINA, offset: desde });
  return res.rows;
}

export async function todo(table: string, opts: QueryOptions = {}, max = 2000): Promise<SdkRow[]> {
  const out: SdkRow[] = [];
  for (let off = 0; off < max; off += PAGINA) {
    const filas = await pagina(table, opts, off);
    out.push(...filas);
    if (filas.length < PAGINA) break;
  }
  return out;
}

export const ORDEN_GUIAS: QueryOptions = { order: { field: 'fecha_traslado', dir: 'desc' } };

export async function catalogos(): Promise<{ clientes: Cliente[]; tarifas: Tarifa[] }> {
  const [cs, ts] = await Promise.all([
    todo(T_CLIENTES, { order: { field: 'label', dir: 'asc' } }),
    todo(T_TARIFAS, {}, 500),
  ]);
  return {
    clientes: cs.map((r) => ({ id: r.id, nombre: txt(r.values.nombre) || r.label })),
    tarifas: ts
      .map((r) => ({
        id: r.id,
        nombre: txt(r.values.nombre) || r.label,
        usd: num(r.values.tarifa_usd_kg) ?? 0,
      }))
      .sort((a, b) => a.usd - b.usd),
  };
}

// ---------------------------------------------------------------------------
// Pegar desde Excel
// ---------------------------------------------------------------------------

export interface Pegada {
  cliente: string;
  clienteId: string;
  aliado: string;
  guia: string;
  piezas: number | null;
  kilos: number | null;
  tarifaId: string;
  tarifaUsd: number | null;
  problema: string;
}

const sinTildes = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();

/**
 * Filas copiadas de Excel (separadas por tabulador): Cliente, Guía, Piezas,
 * Kilos y Tarifa, en ese orden. Si la primera fila trae los títulos, se usa
 * para ubicar las columnas aunque vengan en otro orden.
 */
export function leerPegado(texto: string, clientes: Cliente[], tarifas: Tarifa[]): Pegada[] {
  const filas = texto
    .split(/\r?\n/)
    .map((l) => l.split('\t').map((c) => c.trim()))
    .filter((c) => c.some(Boolean));
  if (!filas.length) return [];
  let col = { cliente: 0, guia: 1, piezas: 2, kilos: 3, tarifa: 4 };
  const cab = filas[0].map(sinTildes);
  if (cab.some((c) => c.startsWith('guia'))) {
    const en = (...ns: string[]) => cab.findIndex((c) => ns.some((n) => c.startsWith(n)));
    col = {
      cliente: en('cliente'),
      guia: en('guia'),
      piezas: en('pieza', 'pzas'),
      kilos: en('kilo', 'kg', 'peso'),
      tarifa: en('tarifa', 'usd'),
    };
    filas.shift();
  }
  const vistas = new Set<string>();
  return filas.map((c) => {
    const crudo = col.cliente >= 0 ? (c[col.cliente] ?? '') : '';
    // «BBIC // TRANEXCO»: el cliente es BBIC y TRANEXCO va en aliado.
    const [base, aliado = ''] = crudo.split('//').map((s) => s.trim());
    const cli = clientes.find((x) => sinTildes(x.nombre) === sinTildes(base));
    const usd = col.tarifa >= 0 ? num(c[col.tarifa]) : null;
    const tar = usd === null ? undefined : tarifas.find((t) => Math.abs(t.usd - usd) < 0.0005);
    const guia = col.guia >= 0 ? (c[col.guia] ?? '') : '';
    let problema = '';
    if (!guia) problema = 'Sin número de guía';
    else if (vistas.has(guia)) problema = 'Guía repetida en lo pegado';
    else if (!cli) problema = crudo ? `No conozco el cliente «${base}»` : 'Sin cliente';
    else if (usd !== null && !tar) problema = `No hay una tarifa de ${usd} USD/kg`;
    vistas.add(guia);
    return {
      cliente: cli?.nombre ?? base,
      clienteId: cli?.id ?? '',
      aliado,
      guia,
      piezas: col.piezas >= 0 ? num(c[col.piezas]) : null,
      kilos: col.kilos >= 0 ? num(c[col.kilos]) : null,
      tarifaId: tar?.id ?? '',
      tarifaUsd: tar?.usd ?? null,
      problema,
    };
  });
}
