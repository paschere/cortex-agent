import { describe, expect, it } from 'vitest';
import { type CatalogTracker, type ViewRow, type ViewSource, checkSpecAgainst, computeView, viewSpecSchema } from '../index';
import {
  type SheetUi,
  type UiRow,
  buildSheetUi,
  bulkActions,
  bulkSummary,
  bulkTitle,
  chipValue,
  formatFixed,
  mobileButtons,
  mobileCard,
  progressBy,
  progressPct,
  progressText,
  sumColumns,
  usesCuaderno,
} from './sheet-cuaderno';

const manifiestos: CatalogTracker = {
  slug: 'manifiestos',
  name: 'Manifiestos',
  fields: [
    { key: 'nombre', label: 'Manifiesto', type: 'text', required: true },
    { key: 'fva', label: 'FVA', type: 'text', required: false },
    { key: 'cobro', label: 'Cobro adicional', type: 'money', currency: 'USD', required: false },
  ],
};
const guias: CatalogTracker = {
  slug: 'guias',
  name: 'Guías',
  fields: [
    { key: 'guia', label: 'Guía', type: 'text', required: true },
    { key: 'cliente', label: 'Cliente', type: 'text', required: false },
    { key: 'fecha', label: 'Traslado', type: 'date', required: false },
    { key: 'kilos', label: 'Kilos', type: 'number', required: false },
    { key: 'tarifa', label: 'Tarifa', type: 'number', required: false },
    { key: 'trm', label: 'TRM', type: 'number', required: false },
    { key: 'total_usd', label: 'Total USD', type: 'money', currency: 'USD', required: false },
    { key: 'total_cop', label: 'Total COP', type: 'money', required: false },
    { key: 'parcial', label: 'Parcial', type: 'select', required: false, options: ['No', 'P.A', 'P.B'] },
    { key: 'estado', label: 'Estado', type: 'select', required: false, options: ['Pendiente', 'OK', 'Rechazado', 'Enviado a Siigo'] },
    { key: 'motivo', label: 'Motivo', type: 'text', required: false },
    { key: 'manifiesto', label: 'Manifiesto', type: 'relation', tracker: 'manifiestos', required: false },
  ],
};
const at = '2026-11-05T00:00:00.000Z';
const row = (id: string, values: ViewRow['values']): ViewRow => ({
  id,
  label: id,
  values,
  created_by: null,
  created_at: at,
  updated_at: at,
});
const M1 = '00000000-0000-4000-8000-000000000001';
const rel = JSON.stringify({ id: M1, label: 'FLEX 5 · 1165' });
const sources = new Map<string, ViewSource>([
  ['manifiestos', { tracker: manifiestos, truncated: false, rows: [row(M1, { nombre: 'FLEX 5 · 1165', fva: '4417', cobro: 35 })] }],
  [
    'guias',
    {
      tracker: guias,
      truncated: false,
      rows: [
        row('g1', { guia: '729-1', cliente: 'BBIC', fecha: '2026-11-03', kilos: 1250, tarifa: 0.08, trm: 4012.35, total_usd: 100, total_cop: 401235, parcial: 'No', estado: 'OK', manifiesto: rel }),
        row('g2', { guia: '729-2', cliente: 'BBIC', fecha: '2026-11-05', kilos: 842.5, tarifa: 0.08, trm: 4012.35, total_usd: 67.4, total_cop: 270432, parcial: 'P.A', estado: 'Pendiente', manifiesto: rel }),
        row('g3', { guia: '729-3', cliente: 'Andina', fecha: '2026-11-04', kilos: 3480, tarifa: 0.08, trm: 3990, total_usd: 278.4, total_cop: 1117038, parcial: 'No', estado: 'Rechazado', manifiesto: rel }),
      ],
    },
  ],
]);

const sheet = {
  id: 'hoja',
  type: 'sheet',
  tracker: 'guias',
  title: 'Guías',
  columns: ['guia', 'cliente', 'fecha', 'kilos', 'tarifa', 'trm', 'total_usd', 'total_cop', 'parcial', 'estado', 'motivo'],
  editable: ['kilos', 'estado', 'motivo'],
  group: {
    by: 'manifiesto',
    parentTracker: 'manifiestos',
    parentFields: ['fva', 'cobro'],
    subtotals: ['kilos', 'total_usd', 'total_cop'],
    progress: { field: 'estado', done: ['OK', 'Enviado a Siigo'], label: 'OK' },
  },
  actions: [
    { id: 'aprobar', label: 'Aprobar', kind: 'set_field', field: 'estado', value: 'OK', tone: 'emerald' },
    { id: 'rechazar', label: 'Rechazar', kind: 'set_field', field: 'estado', value: 'Rechazado', tone: 'rose', confirm: true },
    { id: 'siigo', label: 'Enviar a Siigo', kind: 'set_field', field: 'estado', value: 'Enviado a Siigo', confirm: true },
  ],
  look: 'cuaderno',
  addLabel: 'Nueva guía',
  decimals: { kilos: 1 },
  bulk: { noun: 'guías', sum: ['kilos', 'total_usd', 'total_cop'], actions: ['aprobar', 'rechazar', 'siigo'] },
  mobile: {
    title: 'guia',
    badge: 'parcial',
    subtitle: ['cliente'],
    detail: ['kilos', 'tarifa'],
    amount: 'total_cop',
    amountSub: 'total_usd',
    status: 'estado',
    approve: 'aprobar',
    reject: 'rechazar',
    rejectReason: 'motivo',
  },
  toolbar: { chip: { label: 'TRM', field: 'trm', by: 'fecha' }, filters: ['estado', 'cliente'] },
};
const mk = (over: Record<string, unknown> = {}) =>
  viewSpecSchema.parse({ version: 1, editing: 'team', blocks: [{ ...sheet, ...over }] });
const catalog = [manifiestos, guias] as never;
/** Intl separa el signo con un espacio duro: se compara con espacio normal. */
const sp = (t: string | undefined) => t?.replace(/\u00a0/g, ' ');

describe('cuaderno: el spec', () => {
  it('una hoja sin las opciones nuevas no cambia (ui null)', () => {
    const plain = viewSpecSchema.parse({
      version: 1,
      blocks: [{ id: 'h', type: 'sheet', tracker: 'guias', title: 'G', columns: ['guia', 'kilos'] }],
    });
    const b = computeView(plain, sources, new Date(at), { writable: true }).blocks[0];
    if (b?.type !== 'sheet') throw new Error('no es hoja');
    expect(b.ui).toBeNull();
    const parsed = plain.blocks[0];
    if (parsed?.type !== 'sheet') throw new Error();
    expect(parsed.look).toBeUndefined();
    expect(parsed.bulk).toBeUndefined();
    expect(parsed.mobile).toBeUndefined();
  });

  it('un spec completo pasa la validación contra el catálogo', () => {
    expect(checkSpecAgainst(mk(), catalog)).toEqual([]);
  });

  it('acepta hasta 6 botones en la hoja y rechaza 7', () => {
    const many = Array.from({ length: 7 }, (_, i) => ({ id: `a${i}`, label: `A${i}`, kind: 'set_field', field: 'estado', value: 'OK' }));
    expect(() => mk({ actions: many.slice(0, 6), bulk: undefined, mobile: undefined })).not.toThrow();
    expect(() => mk({ actions: many })).toThrow();
  });

  it('rechaza un look desconocido y decimales fuera de rango', () => {
    expect(() => mk({ look: 'neon' })).toThrow();
    expect(() => mk({ decimals: { kilos: 9 } })).toThrow();
  });

  it('avisa de un botón masivo que no existe', () => {
    const p = checkSpecAgainst(mk({ bulk: { sum: ['kilos'], actions: ['aprobar', 'borrar'] } }), catalog).join(' ');
    expect(p).toContain('«borrar»');
  });

  it('avisa de una suma que no es numérica y de un campo fuera de columns', () => {
    const p = checkSpecAgainst(mk({ bulk: { sum: ['cliente'], actions: ['aprobar'] }, toolbar: { filters: ['fecha_x'] } }), catalog).join(' ');
    expect(p).toContain('«cliente» no es un campo de número o dinero');
    expect(p).toContain('fecha_x');
    const out = checkSpecAgainst(mk({ mobile: { ...sheet.mobile, subtitle: ['manifiesto'] } }), catalog).join(' ');
    expect(out).toContain('tiene que estar también entre `columns`');
  });

  it('el avance pide un campo de opciones y valores que existan', () => {
    const noSelect = checkSpecAgainst(mk({ group: { ...sheet.group, progress: { field: 'cliente', done: ['OK'] } } }), catalog).join(' ');
    expect(noSelect).toContain('no es un campo de opciones');
    const badValue = checkSpecAgainst(mk({ group: { ...sheet.group, progress: { field: 'estado', done: ['Listo!'] } } }), catalog).join(' ');
    expect(badValue).toContain('«Listo!» no es una opción');
  });

  it('el móvil: aprobar tiene que ser un botón que cambia un campo; el motivo, editable', () => {
    const p = checkSpecAgainst(mk({ mobile: { ...sheet.mobile, approve: 'nada', rejectReason: 'cliente' } }), catalog).join(' ');
    expect(p).toContain('«nada» no es un botón');
    expect(p).toContain('tiene que estar en `editable`');
  });

  it('la barra masiva sin ningún botón avisa', () => {
    const p = checkSpecAgainst(mk({ actions: [], mobile: undefined, bulk: { sum: ['kilos'] } }), catalog).join(' ');
    expect(p).toContain('`bulk` necesita al menos un botón');
  });
});

describe('cuaderno: lo que calcula el servidor', () => {
  const view = computeView(mk(), sources, new Date(at), { writable: true });
  const b = view.blocks[0];
  if (b?.type !== 'sheet') throw new Error('no es hoja');

  it('arma ui con índices de columna', () => {
    expect(b.ui?.look).toBe('cuaderno');
    expect(b.ui?.progress).toEqual({ col: 9, done: ['OK', 'Enviado a Siigo'], label: 'OK' });
    expect(b.ui?.mobile?.amount).toBe(7);
    expect(b.ui?.chip).toEqual({ label: 'TRM', col: 5, by: 2 });
    expect(b.ui?.filters).toEqual([9, 1]);
    expect(b.ui?.bulk?.actionIds).toEqual(['aprobar', 'rechazar', 'siigo']);
  });

  it('kilos con 1 decimal y coma decimal; USD con 2; COP completos', () => {
    const r = b.rows.find((x) => x.id === 'g2');
    expect(r?.cells[3]).toBe('842,5');
    expect(b.rows.find((x) => x.id === 'g1')?.cells[3]).toBe('1.250,0');
    expect(r?.cells[6]).toContain('67,40');
    expect(sp(b.rows.find((x) => x.id === 'g1')?.cells[7])).toBe('$ 401.235');
  });
});

describe('cuaderno: cuentas puras', () => {
  const view = computeView(mk(), sources, new Date(at), { writable: true });
  const b = view.blocks[0];
  if (b?.type !== 'sheet') throw new Error('no es hoja');
  const rows = b.rows as UiRow[];
  const info = b.columns.map((c) => ({ label: c.label, fmt: c.fmt }));

  it('formatFixed es es-CO', () => {
    expect(formatFixed(1250, 1)).toBe('1.250,0');
    expect(formatFixed(0.5, 2)).toBe('0,50');
    expect(formatFixed(Number.NaN, 1)).toBe('—');
  });

  it('el avance cuenta por valor, sin tildes ni mayúsculas, y los rechazados aparte', () => {
    const p = progressBy(['OK', 'ok', 'Pendiente', 'Rechazado', 'Enviado a Siigo', 'Pendiente'], ['OK', 'Enviado a Siigo']);
    expect(p).toEqual({ done: 3, total: 6, rejected: 1 });
    expect(progressText(p, 'OK')).toBe('3 de 6 OK');
    expect(progressText(p)).toBe('3 de 6');
    expect(progressPct(p)).toBe(50);
    expect(progressPct({ done: 0, total: 0, rejected: 0 })).toBe(0);
  });

  it('la suma de la selección usa el formato de cada columna', () => {
    const s = bulkSummary(rows, ['g1', 'g2'], { noun: 'guías', sum: [3, 6, 7] }, info);
    expect(s.count).toBe(2);
    expect(s.sums.map((x) => sp(x.text))).toEqual(['2.092,5', expect.stringContaining('167,40'), '$ 671.667']);
    expect(bulkTitle(2, 'guías')).toBe('2 guías seleccionadas');
    expect(bulkTitle(1, 'guías')).toBe('1 guía seleccionada');
    expect(sumColumns([], [7], info)[0]?.text).toBe('—');
  });

  it('los botones masivos salen en el orden del spec y se ignoran los que no existen', () => {
    const acts = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    expect(bulkActions(acts, ['c', 'zzz', 'a']).map((x) => x.id)).toEqual(['c', 'a']);
    expect(bulkActions(acts, null)).toBe(acts);
  });

  it('el chip toma el valor de la fila con la fecha más reciente', () => {
    const chip = chipValue(rows, b.ui?.chip as NonNullable<SheetUi['chip']>);
    expect(chip?.value).toBe('4.012,35');
    expect(chip?.label).toBe('TRM');
    expect(chipValue([], b.ui?.chip as NonNullable<SheetUi['chip']>)).toBeNull();
    expect(chipValue(rows, { label: 'TRM', col: 5, by: null })?.value).toBe('4.012,35');
  });

  it('la tarjeta del móvil junta cliente, kilos × tarifa y oculta el parcial «No»', () => {
    const cfg = b.ui?.mobile as NonNullable<SheetUi['mobile']>;
    const g1 = mobileCard(rows.find((r) => r.id === 'g1') as UiRow, cfg);
    expect(g1.title).toBe('729-1');
    expect(g1.badge).toBeNull();
    expect(g1.subtitle).toBe('BBIC');
    expect(g1.detail).toBe('1.250,0 × 0,08');
    expect(sp(g1.amount)).toBe('$ 401.235');
    const g2 = mobileCard(rows.find((r) => r.id === 'g2') as UiRow, cfg, 'Pendiente');
    expect(g2.badge).toBe('P.A');
    expect(g2.status).toBe('Pendiente');
  });

  it('qué botones ve cada tarjeta según su estado', () => {
    expect(mobileButtons('Pendiente')).toEqual({ approve: true, reject: true });
    expect(mobileButtons('OK')).toEqual({ approve: false, reject: false });
    expect(mobileButtons('Enviado a Siigo')).toEqual({ approve: false, reject: false });
    expect(mobileButtons('Rechazado')).toEqual({ approve: true, reject: false });
  });

  it('buildSheetUi ignora lo que no es columna y usesCuaderno detecta cada opción', () => {
    expect(usesCuaderno({})).toBe(false);
    expect(usesCuaderno({ look: 'classic' })).toBe(false);
    expect(usesCuaderno({ look: 'cuaderno' })).toBe(true);
    expect(usesCuaderno({ toolbar: { filters: ['a'] } })).toBe(true);
    const ui = buildSheetUi({ look: 'cuaderno', bulk: { sum: ['a', 'zzz'] }, toolbar: { filters: ['b', 'nope'] } }, ['a', 'b']);
    expect(ui?.bulk?.sum).toEqual([0]);
    expect(ui?.filters).toEqual([1]);
    expect(ui?.mobile).toBeNull();
  });
});
