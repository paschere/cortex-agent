import { InvalidNitError, nameKey, normalizeEmail, parseNit, strictNameKey } from './shape';

/**
 * IMPORTAR CLIENTES DESDE UNA HOJA: la parte pura (sin base de datos, segura
 * para el navegador). Mapea columnas, limpia cada fila y decide, ANTES de crear
 * nada, cuáles son nuevas, cuáles ya existen (por NIT o por nombre) y cuáles
 * traen un dato que no cuadra (un NIT con el dígito de verificación mal).
 */

export const IMPORT_FIELDS = [
  { key: 'name', label: 'Nombre', required: true },
  { key: 'legalName', label: 'Razón social', required: false },
  { key: 'nit', label: 'NIT', required: false },
  { key: 'email', label: 'Correo', required: false },
  { key: 'phone', label: 'Teléfono', required: false },
  { key: 'city', label: 'Ciudad', required: false },
  { key: 'department', label: 'Departamento', required: false },
  { key: 'address', label: 'Dirección', required: false },
  { key: 'website', label: 'Sitio web', required: false },
  { key: 'paymentTermsDays', label: 'Plazo de pago (días)', required: false },
  { key: 'notes', label: 'Notas', required: false },
] as const;

export type ImportField = (typeof IMPORT_FIELDS)[number]['key'];

/** Campo → índice de columna de la hoja (null = no importar). */
export type ImportMapping = Partial<Record<ImportField, number | null>>;

export interface ImportValues {
  name: string;
  legalName?: string;
  nit?: string;
  email?: string;
  phone?: string;
  city?: string;
  department?: string;
  address?: string;
  website?: string;
  paymentTermsDays?: number;
  notes?: string;
}

export type ImportRowState = 'new' | 'duplicate' | 'repeated' | 'invalid';

export interface ImportPlanRow {
  /** Número de fila en la hoja (1 = encabezado, así que los datos empiezan en 2). */
  line: number;
  values: ImportValues;
  state: ImportRowState;
  /** Por qué es inválida, o con quién choca. */
  reason: string | null;
  duplicateOf: { id: string; name: string; by: 'nit' | 'name' } | null;
}

export interface ImportPlan {
  rows: ImportPlanRow[];
  counts: Record<ImportRowState, number>;
}

export interface ExistingClient {
  id: string;
  name: string;
  legal_name?: string | null;
  tax_id: string | null;
}

const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const SYNONYMS: Record<ImportField, string[]> = {
  name: ['nombre', 'cliente', 'empresa', 'nombre comercial', 'name', 'company', 'razon comercial'],
  legalName: ['razon social', 'nombre legal', 'legal name', 'nombre juridico'],
  nit: ['nit', 'identificacion', 'documento', 'cc nit', 'nit cc', 'tax id', 'rut', 'numero de identificacion'],
  email: ['correo', 'email', 'e mail', 'correo electronico', 'mail'],
  phone: ['telefono', 'celular', 'movil', 'phone', 'tel', 'whatsapp'],
  city: ['ciudad', 'municipio', 'city'],
  department: ['departamento', 'depto', 'estado', 'state'],
  address: ['direccion', 'address', 'domicilio'],
  website: ['sitio web', 'web', 'pagina web', 'website', 'url'],
  paymentTermsDays: ['plazo', 'plazo de pago', 'dias de pago', 'dias plazo', 'credito dias', 'payment terms'],
  notes: ['notas', 'observaciones', 'comentarios', 'nota', 'notes'],
};

/** Adivina el mapeo a partir de los encabezados. Cada columna se usa una sola vez. */
export function guessMapping(headers: readonly string[]): ImportMapping {
  const folded = headers.map(fold);
  const used = new Set<number>();
  const mapping: ImportMapping = {};
  // Primero lo exacto, después lo que contiene la palabra.
  for (const pass of ['exact', 'contains'] as const) {
    for (const field of IMPORT_FIELDS) {
      if (mapping[field.key] != null) continue;
      const idx = folded.findIndex((h, i) => {
        if (used.has(i) || !h) return false;
        return SYNONYMS[field.key].some((s) =>
          pass === 'exact' ? h === s : h.includes(s) && (field.key !== 'name' || !h.includes('razon')),
        );
      });
      if (idx >= 0) {
        mapping[field.key] = idx;
        used.add(idx);
      }
    }
  }
  return mapping;
}

function cell(row: readonly string[], idx: number | null | undefined): string {
  if (idx == null || idx < 0) return '';
  return String(row[idx] ?? '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Una celda de plazo: «30», «30 días» → 30; fuera de 0–365 se ignora. */
function parseDays(raw: string): number | undefined {
  const m = raw.match(/\d{1,3}/);
  if (!m) return undefined;
  const n = Number(m[0]);
  return n >= 0 && n <= 365 ? n : undefined;
}

export function rowValues(row: readonly string[], mapping: ImportMapping): ImportValues {
  const get = (f: ImportField) => cell(row, mapping[f]);
  const values: ImportValues = { name: get('name') };
  const optional: Array<Exclude<ImportField, 'name' | 'paymentTermsDays'>> = [
    'legalName',
    'nit',
    'email',
    'phone',
    'city',
    'department',
    'address',
    'website',
    'notes',
  ];
  for (const f of optional) {
    const v = get(f);
    if (v) values[f] = v;
  }
  const days = parseDays(get('paymentTermsDays'));
  if (days !== undefined) values.paymentTermsDays = days;
  return values;
}

/**
 * Arma el plan. `table[0]` es el encabezado. NIT con dígito de verificación mal
 * = fila inválida (con la frase del porqué); sin NIT sólo se compara el nombre.
 */
export function planImport(
  table: readonly (readonly string[])[],
  mapping: ImportMapping,
  existing: readonly ExistingClient[],
): ImportPlan {
  const byNit = new Map<string, ExistingClient>();
  const byName = new Map<string, ExistingClient>();
  for (const c of existing) {
    if (c.tax_id) byNit.set(c.tax_id, c);
    for (const n of [c.name, c.legal_name]) {
      const k = nameKey(n);
      if (k.length >= 2 && !byName.has(k)) byName.set(k, c);
    }
  }
  const seenNit = new Set<string>();
  const seenName = new Set<string>();
  const rows: ImportPlanRow[] = [];
  const counts: Record<ImportRowState, number> = { new: 0, duplicate: 0, repeated: 0, invalid: 0 };

  table.slice(1).forEach((raw, i) => {
    const line = i + 2;
    const values = rowValues(raw, mapping);
    const push = (
      state: ImportRowState,
      reason: string | null,
      duplicateOf: ImportPlanRow['duplicateOf'] = null,
    ) => {
      counts[state] += 1;
      rows.push({ line, values, state, reason, duplicateOf });
    };

    if (values.name.length < 2) return push('invalid', 'Falta el nombre.');
    if (values.name.length > 160) return push('invalid', 'El nombre es demasiado largo (máximo 160).');
    if (values.email && !normalizeEmail(values.email))
      return push('invalid', `El correo «${values.email}» no parece válido.`);

    let nitDigits: string | null = null;
    if (values.nit) {
      try {
        nitDigits = parseNit(values.nit).digits;
      } catch (err) {
        return push(
          'invalid',
          err instanceof InvalidNitError ? err.message : `El NIT «${values.nit}» no es válido.`,
        );
      }
    }
    const nameK = nameKey(values.name);

    const nitHit = nitDigits ? byNit.get(nitDigits) : undefined;
    if (nitHit)
      return push('duplicate', `Ya existe ${nitHit.name} con ese NIT.`, {
        id: nitHit.id,
        name: nitHit.name,
        by: 'nit',
      });
    // Un NIT distinto al del cliente que se llama igual: son empresas distintas.
    const nameHit = byName.get(nameK);
    if (nameHit && !(nitDigits && nameHit.tax_id && nameHit.tax_id !== nitDigits))
      return push('duplicate', `Ya existe ${nameHit.name} con ese nombre.`, {
        id: nameHit.id,
        name: nameHit.name,
        by: 'name',
      });

    if ((nitDigits && seenNit.has(nitDigits)) || (!nitDigits && seenName.has(nameK)))
      return push('repeated', 'Está repetida en el archivo.');
    if (nitDigits) seenNit.add(nitDigits);
    seenName.add(nameK);
    push('new', null);
  });
  return { rows, counts };
}

/** Para pruebas y mensajes: dos nombres que se plegarían igual. */
export function sameName(a: string, b: string): boolean {
  return strictNameKey(a) === strictNameKey(b);
}
