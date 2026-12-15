import type { SupabaseClient } from '@supabase/supabase-js';
import {
  type ImportPlan,
  type ImportPlanRow,
  type ImportValues,
  planImport,
  type ImportMapping,
} from './import-plan';
import { listClients, registerClient, upsertContact } from './store';

export {
  IMPORT_FIELDS,
  guessMapping,
  planImport,
  rowValues,
} from './import-plan';
export type {
  ExistingClient,
  ImportField,
  ImportMapping,
  ImportPlan,
  ImportPlanRow,
  ImportRowState,
  ImportValues,
} from './import-plan';

export interface ClientImportResult {
  created: number;
  updated: number;
  skipped: number;
  /** Filas que fallaron al guardar, con la frase. */
  failed: Array<{ line: number; name: string; error: string }>;
  invalid: number;
  repeated: number;
}

/** El plan contra los clientes de ESTA empresa (incluye archivados: no se duplican). */
export async function planImportFor(
  db: SupabaseClient,
  table: readonly (readonly string[])[],
  mapping: ImportMapping,
): Promise<ImportPlan> {
  const existing = await listClients(db, { limit: 5000, archived: 'include' });
  return planImport(table, mapping, existing);
}

const MAX_ROWS = 2000;

async function save(
  db: SupabaseClient,
  row: ImportPlanRow,
  userId: string,
): Promise<'created' | 'updated'> {
  const v: ImportValues = row.values;
  const { client, created } = await registerClient(db, {
    // Un duplicado conserva el nombre que ya tenía: importar no renombra.
    name: row.duplicateOf?.name ?? v.name,
    legalName: v.legalName ?? undefined,
    nit: v.nit ?? undefined,
    city: v.city,
    department: v.department,
    address: v.address,
    phone: v.phone,
    website: v.website,
    paymentTermsDays: v.paymentTermsDays,
    notes: v.notes,
    ...(row.state === 'new' ? { status: 'active' as const, source: 'import' as const } : {}),
    sourceDetail: row.state === 'new' ? 'Importado desde una hoja' : undefined,
    createdBy: userId,
  });
  if (v.email) {
    // Un correo mal puesto no tumba el cliente: queda creado sin contacto.
    await upsertContact(db, {
      clientId: client.id,
      fullName: v.name,
      email: v.email,
      phone: v.phone,
      isPrimary: created,
      source: 'manual',
      sourceDetail: 'Importado desde una hoja',
      createdBy: userId,
    }).catch(() => undefined);
  }
  return created ? 'created' : 'updated';
}

/**
 * Crea lo nuevo; con `onDuplicate: 'update'` completa también los que ya
 * existían (sin borrar nada: sólo escribe los campos que la hoja trae).
 * Las inválidas y las repetidas dentro del archivo nunca se escriben.
 */
export async function runImport(
  db: SupabaseClient,
  input: {
    table: readonly (readonly string[])[];
    mapping: ImportMapping;
    userId: string;
    onDuplicate?: 'skip' | 'update';
  },
): Promise<ClientImportResult> {
  const plan = await planImportFor(db, input.table, input.mapping);
  const result: ClientImportResult = {
    created: 0,
    updated: 0,
    skipped: 0,
    failed: [],
    invalid: plan.counts.invalid,
    repeated: plan.counts.repeated,
  };
  const todo = plan.rows.filter(
    (r) => r.state === 'new' || (r.state === 'duplicate' && input.onDuplicate === 'update'),
  );
  if (todo.length > MAX_ROWS) {
    throw new Error(`Son demasiadas filas de una vez (máximo ${MAX_ROWS}). Divide el archivo.`);
  }
  result.skipped = plan.rows.filter(
    (r) => r.state === 'duplicate' && input.onDuplicate !== 'update',
  ).length;
  for (const row of todo) {
    try {
      const out = await save(db, row, input.userId);
      result[out] += 1;
    } catch (err) {
      result.failed.push({
        line: row.line,
        name: row.values.name,
        error: err instanceof Error ? err.message.slice(0, 200) : 'No se pudo guardar.',
      });
    }
  }
  return result;
}
