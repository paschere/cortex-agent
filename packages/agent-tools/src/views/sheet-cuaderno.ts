import { formatNumber } from '../format/display';
import { type SheetFormat, type SheetOp, formatFixedDecimals, sheetTotalDisplay } from './sheet-math';

/**
 * LA HOJA «CUADERNO» (opciones opt-in del bloque `sheet`). Puro, sin servidor ni React: lo usan
 * `computeSheet` (arma `ui` con índices de columna), el navegador (agregados del grupo, avance,
 * barra masiva, tarjetas del móvil) y la validación del spec. Una hoja sin estas opciones no pasa
 * por aquí: `buildSheetUi` devuelve null y todo se ve y se comporta como antes.
 */

type Cell = string | number | null | undefined;

/** Lo mínimo que se necesita de una fila calculada. */
export interface UiRow {
  id: string;
  cells: string[];
  sort: Cell[];
}

// ---------------------------------------------------------------------------
// El spec, tal como llega (estructural: no importa spec.ts para no acoplar)
// ---------------------------------------------------------------------------

export interface SheetUiSpec {
  look?: 'classic' | 'cuaderno';
  addLabel?: string;
  group?: { progress?: { field: string; done: string[]; label?: string } };
  bulk?: { floating?: boolean; noun?: string; sum?: string[]; actions?: string[] };
  mobile?: {
    title: string;
    badge?: string;
    badgeHide?: string[];
    subtitle?: string[];
    detail?: string[];
    amount: string;
    amountSub?: string;
    status?: string;
    approve?: string;
    reject?: string;
    rejectReason?: string;
  };
  toolbar?: { chip?: { label: string; field: string; by?: string }; filters?: string[] };
  decimals?: Record<string, number>;
}

/** El resultado que viaja al navegador, con los campos ya convertidos a índices de columna. */
export interface SheetUi {
  look: 'classic' | 'cuaderno';
  addLabel: string | null;
  progress: { col: number; done: string[]; label: string } | null;
  bulk: { floating: boolean; noun: string; sum: number[]; actionIds: string[] | null } | null;
  mobile: {
    title: number;
    badge: number | null;
    badgeHide: string[];
    subtitle: number[];
    detail: number[];
    amount: number;
    amountSub: number | null;
    status: number | null;
    approve: string | null;
    reject: string | null;
    rejectReason: string | null;
  } | null;
  chip: { label: string; col: number; by: number | null } | null;
  filters: number[];
}

/** ¿Qué opciones nuevas trae el spec? Sin ninguna, la hoja no cambia. */
export function usesCuaderno(spec: SheetUiSpec): boolean {
  return Boolean(
    (spec.look && spec.look !== 'classic') ||
      spec.addLabel ||
      spec.group?.progress ||
      spec.bulk ||
      spec.mobile ||
      spec.toolbar?.chip ||
      spec.toolbar?.filters?.length,
  );
}

/** Convierte los campos del spec en índices de las columnas visibles; lo que no es columna se ignora. */
export function buildSheetUi(spec: SheetUiSpec, keys: string[]): SheetUi | null {
  if (!usesCuaderno(spec)) return null;
  const idx = (k: string | undefined): number | null => {
    if (!k) return null;
    const i = keys.indexOf(k);
    return i < 0 ? null : i;
  };
  const many = (ks: string[] | undefined): number[] =>
    (ks ?? []).flatMap((k) => {
      const i = idx(k);
      return i === null ? [] : [i];
    });
  const pg = spec.group?.progress;
  const pgCol = idx(pg?.field);
  const m = spec.mobile;
  const mTitle = idx(m?.title);
  const mAmount = idx(m?.amount);
  const chipCol = idx(spec.toolbar?.chip?.field);
  return {
    look: spec.look ?? 'classic',
    addLabel: spec.addLabel ?? null,
    progress:
      pg && pgCol !== null
        ? { col: pgCol, done: pg.done, label: pg.label ?? '' }
        : null,
    bulk: spec.bulk
      ? {
          floating: spec.bulk.floating !== false,
          noun: spec.bulk.noun ?? 'filas',
          sum: many(spec.bulk.sum),
          actionIds: spec.bulk.actions ?? null,
        }
      : null,
    mobile:
      m && mTitle !== null && mAmount !== null
        ? {
            title: mTitle,
            badge: idx(m.badge),
            badgeHide: m.badgeHide ?? ['No'],
            subtitle: many(m.subtitle),
            detail: many(m.detail),
            amount: mAmount,
            amountSub: idx(m.amountSub),
            status: idx(m.status),
            approve: m.approve ?? null,
            reject: m.reject ?? null,
            rejectReason: m.rejectReason ?? null,
          }
        : null,
    chip:
      spec.toolbar?.chip && chipCol !== null
        ? { label: spec.toolbar.chip.label, col: chipCol, by: idx(spec.toolbar.chip.by) }
        : null,
    filters: many(spec.toolbar?.filters),
  };
}

// ---------------------------------------------------------------------------
// Cifras: decimales fijos (kilos con 1 decimal y coma decimal, es-CO)
// ---------------------------------------------------------------------------

/** «1.250,0» con exactamente `decimals` decimales, formato es-CO. */
export function formatFixed(n: number, decimals: number): string {
  return Number.isFinite(n) ? formatFixedDecimals(n, decimals) : '—';
}

// ---------------------------------------------------------------------------
// Avance del grupo: «3 de 6 OK»
// ---------------------------------------------------------------------------

export interface Progress {
  done: number;
  total: number;
  rejected: number;
}

const fold = (t: string) =>
  t
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();

/** Cuenta los estados que están en `done` (sin importar mayúsculas ni tildes) y los rechazados. */
export function progressBy(statuses: string[], done: string[]): Progress {
  const set = new Set(done.map(fold));
  let d = 0;
  let rejected = 0;
  for (const s of statuses) {
    const f = fold(s);
    if (set.has(f)) d += 1;
    else if (/rechaz|anulad|cancelad|devuelt/.test(f)) rejected += 1;
  }
  return { done: d, total: statuses.length, rejected };
}

/** «3 de 6 OK»; sin etiqueta, «3 de 6». */
export function progressText(p: Progress, label?: string): string {
  const base = `${p.done} de ${p.total}`;
  return label ? `${base} ${label}` : base;
}

export function progressPct(p: Progress): number {
  return p.total ? Math.round((p.done / p.total) * 100) : 0;
}

// ---------------------------------------------------------------------------
// Agregados de grupo y de la selección
// ---------------------------------------------------------------------------

export interface ColInfo {
  label: string;
  fmt: SheetFormat;
}

export interface Sum {
  col: number;
  label: string;
  text: string;
}

/** La suma de las columnas `cols` sobre las filas dadas, con el formato de cada columna. */
export function sumColumns(rows: UiRow[], cols: number[], info: ColInfo[], op: SheetOp = 'sum'): Sum[] {
  return cols.flatMap((c) => {
    const i = info[c];
    if (!i) return [];
    return [{ col: c, label: i.label, text: sheetTotalDisplay(rows.map((r) => r.sort[c]), op, i.fmt) }];
  });
}

/** Las filas elegidas (por id), en el orden de la hoja. */
export function pickRows(rows: UiRow[], ids: ReadonlySet<string> | string[]): UiRow[] {
  const set = ids instanceof Set ? ids : new Set(ids);
  return rows.filter((r) => set.has(r.id));
}

export interface BulkSummary {
  count: number;
  noun: string;
  sums: Sum[];
}

const singular = (noun: string) => (noun.endsWith('ces') ? `${noun.slice(0, -3)}z` : noun.replace(/s$/, ''));

/** «2 guías seleccionadas» + las sumas. */
export function bulkSummary(
  rows: UiRow[],
  ids: ReadonlySet<string> | string[],
  cfg: { noun: string; sum: number[] },
  info: ColInfo[],
): BulkSummary {
  const picked = pickRows(rows, ids);
  return { count: picked.length, noun: cfg.noun, sums: sumColumns(picked, cfg.sum, info) };
}

export function bulkTitle(count: number, noun: string): string {
  const n = count === 1 ? singular(noun) : noun;
  return `${formatNumber(count)} ${n} ${count === 1 ? 'seleccionada' : 'seleccionadas'}`;
}

/** Los botones de la barra, en el orden del spec (sin lista, todos). Los ids que no existen se ignoran. */
export function bulkActions<A extends { id: string }>(actions: A[], ids: string[] | null): A[] {
  if (!ids) return actions;
  return ids.flatMap((id) => {
    const a = actions.find((x) => x.id === id);
    return a ? [a] : [];
  });
}

// ---------------------------------------------------------------------------
// Chip informativo («TRM 05 nov · 4.012,35»)
// ---------------------------------------------------------------------------

export interface ChipValue {
  label: string;
  /** La fecha de la fila elegida, como la muestra la hoja; null si el chip no tiene `by`. */
  when: string | null;
  value: string;
}

/** El valor de la columna `chip.col` en la fila con la fecha `chip.by` más reciente (sin `by`, la primera con valor). */
export function chipValue(rows: UiRow[], chip: { label: string; col: number; by: number | null }): ChipValue | null {
  let best: UiRow | null = null;
  let bestDate = '';
  for (const r of rows) {
    const v = r.sort[chip.col];
    if (v === null || v === undefined || v === '') continue;
    if (chip.by === null) {
      best = r;
      break;
    }
    const d = String(r.sort[chip.by] ?? '');
    if (d && d >= bestDate) {
      best = r;
      bestDate = d;
    }
  }
  if (!best) return null;
  return {
    label: chip.label,
    when: chip.by === null ? null : (best.cells[chip.by] ?? null),
    value: best.cells[chip.col] ?? '',
  };
}

// ---------------------------------------------------------------------------
// Tarjeta del móvil
// ---------------------------------------------------------------------------

type MobileCfg = NonNullable<SheetUi['mobile']>;

export interface MobileCard {
  id: string;
  title: string;
  badge: string | null;
  subtitle: string;
  detail: string;
  amount: string;
  amountSub: string;
  status: string;
}

const dash = (v: string | undefined) => (v && v !== '—' ? v : '');

export function mobileCard(row: UiRow, cfg: MobileCfg, statusOverride?: string): MobileCard {
  const cell = (i: number | null) => (i === null ? '' : dash(row.cells[i]));
  const hide = new Set(cfg.badgeHide.map(fold));
  const badge = cell(cfg.badge);
  return {
    id: row.id,
    title: cell(cfg.title),
    badge: badge && !hide.has(fold(badge)) ? badge : null,
    subtitle: cfg.subtitle.map(cell).filter(Boolean).join(' · '),
    detail: cfg.detail.map(cell).filter(Boolean).join(' × '),
    amount: cell(cfg.amount),
    amountSub: cell(cfg.amountSub),
    status: statusOverride ?? cell(cfg.status),
  };
}

/** Tono de un estado para decidir qué botones mostrar: 'final' (OK/enviado), 'rejected' o 'open'. */
export function statusStage(status: string): 'final' | 'rejected' | 'open' {
  const f = fold(status);
  if (/rechaz|anulad|cancelad|devuelt/.test(f)) return 'rejected';
  if (/(^|[^a-z])ok($|[^a-z])|aprobad|enviad|siigo|facturad|pagad|listo|hecho|cerrad|complet/.test(f)) return 'final';
  return 'open';
}

/** ¿Se muestra el botón de aprobar / rechazar en una tarjeta con este estado? */
export function mobileButtons(status: string): { approve: boolean; reject: boolean } {
  const s = statusStage(status);
  return { approve: s !== 'final', reject: s === 'open' };
}

// ---------------------------------------------------------------------------
// Validación del spec (se suma a `checkSpecAgainst`)
// ---------------------------------------------------------------------------

interface CatalogField {
  key: string;
  label: string;
  type: string;
  options?: string[];
}

interface CuadernoBlock extends SheetUiSpec {
  columns: string[];
  editable: string[];
  actions: Array<{ id: string; kind: string }>;
  group?: { by?: string; progress?: { field: string; done: string[]; label?: string } };
}

const NUM = new Set(['number', 'money']);

/**
 * Los problemas de las opciones del cuaderno. `need` y `needType` son los de `checkSpecAgainst` (comprueban
 * que el campo existe y su tipo, y anotan el problema por su cuenta); aquí van las reglas propias.
 */
export function sheetCuadernoProblems(
  block: CuadernoBlock,
  tracker: { opaque?: boolean; fields: CatalogField[] },
  need: (key: string, what: string) => boolean,
  needType: (key: string, what: string, ok: (t: string) => boolean, wanted: string) => void,
): string[] {
  const out: string[] = [];
  const cols = new Set(block.columns);
  const inColumns = (key: string, what: string) => {
    if (block.columns.length && !cols.has(key))
      out.push(`«${key}» (${what}) tiene que estar también entre \`columns\`.`);
  };
  const actionIds = new Set(block.actions.map((a) => a.id));

  const pg = block.group?.progress;
  if (pg) {
    if (!block.group?.by) out.push('`group.progress` necesita `group`.');
    needType(pg.field, 'avance del grupo', (t) => t === 'select', 'un campo de opciones');
    inColumns(pg.field, 'avance del grupo');
    const f = tracker.fields.find((x) => x.key === pg.field);
    if (f?.options?.length)
      for (const v of pg.done)
        if (!f.options.some((o) => fold(o) === fold(v)))
          out.push(`«${v}» no es una opción de ${f.label} (${f.options.join(', ')}) en \`group.progress.done\`.`);
  }

  if (block.bulk) {
    for (const k of block.bulk.sum ?? []) {
      needType(k, 'suma de la barra masiva', (t) => NUM.has(t), 'un campo de número o dinero');
      inColumns(k, 'suma de la barra masiva');
    }
    for (const id of block.bulk.actions ?? [])
      if (!actionIds.has(id)) out.push(`«${id}» de \`bulk.actions\` no es un botón de \`actions\` de esta hoja.`);
    if (!block.actions.some((a) => a.kind === 'set_field') && !(block.bulk.actions ?? []).length)
      out.push('`bulk` necesita al menos un botón en `actions` (p. ej. Estado → OK) para que la barra haga algo.');
  }

  const m = block.mobile;
  if (m) {
    for (const [what, k] of [
      ['título de la tarjeta', m.title],
      ['monto de la tarjeta', m.amount],
      ...(m.badge ? [['etiqueta de la tarjeta', m.badge] as const] : []),
      ...(m.amountSub ? [['monto menor de la tarjeta', m.amountSub] as const] : []),
      ...(m.status ? [['estado de la tarjeta', m.status] as const] : []),
      ...(m.subtitle ?? []).map((x) => ['subtítulo de la tarjeta', x] as const),
      ...(m.detail ?? []).map((x) => ['detalle de la tarjeta', x] as const),
    ] as Array<readonly [string, string]>) {
      if (need(k, what)) inColumns(k, what);
    }
    for (const [what, id] of [
      ['aprobar', m.approve],
      ['rechazar', m.reject],
    ] as const) {
      if (!id) continue;
      const a = block.actions.find((x) => x.id === id);
      if (!a) out.push(`\`mobile.${what === 'aprobar' ? 'approve' : 'reject'}\`: «${id}» no es un botón de \`actions\`.`);
      else if (a.kind !== 'set_field') out.push(`\`mobile.${what === 'aprobar' ? 'approve' : 'reject'}\`: «${id}» tiene que cambiar un campo.`);
    }
    if (m.rejectReason) {
      need(m.rejectReason, 'motivo del rechazo');
      if (!block.editable.includes(m.rejectReason))
        out.push(`\`mobile.rejectReason\`: «${m.rejectReason}» tiene que estar en \`editable\`.`);
    }
    if (!block.group?.by) out.push('`mobile` agrupa las tarjetas por `group`; define `group`.');
  }

  const t = block.toolbar;
  if (t?.chip) {
    need(t.chip.field, 'dato del día');
    inColumns(t.chip.field, 'dato del día');
    if (t.chip.by) {
      needType(t.chip.by, 'fecha del dato del día', (x) => x === 'date' || x === 'builtin_date', 'un campo de fecha');
      inColumns(t.chip.by, 'fecha del dato del día');
    }
  }
  for (const k of t?.filters ?? []) {
    need(k, 'chip de filtro');
    inColumns(k, 'chip de filtro');
  }

  for (const [k, d] of Object.entries(block.decimals ?? {})) {
    needType(k, 'decimales', (x) => NUM.has(x), 'un campo de número o dinero');
    if (!Number.isInteger(d) || d < 0 || d > 4) out.push(`«${k}»: los decimales van de 0 a 4.`);
  }
  return out;
}
