import { z } from 'zod';
import { registerTool } from '../index';
import { IMPORT_FIELDS, planImportFor, runImport } from './import';
import type { ImportMapping } from './import-plan';

/**
 * Importar varios clientes de una vez (de una hoja que la persona pegó o
 * adjuntó). Detecta duplicados por NIT y por nombre ANTES de crear: los que ya
 * existen se saltan salvo que se pida completarlos.
 */
const rowSchema = z.object({
  name: z.string().min(2).max(160),
  legalName: z.string().max(200).optional(),
  nit: z.string().max(40).optional(),
  email: z.string().max(200).optional(),
  phone: z.string().max(60).optional(),
  city: z.string().max(100).optional(),
  department: z.string().max(100).optional(),
  address: z.string().max(200).optional(),
  website: z.string().max(200).optional(),
  paymentTermsDays: z.coerce.number().int().min(0).max(365).optional(),
  notes: z.string().max(1000).optional(),
});

export const clientsImport = registerTool({
  id: 'clients.import',
  description:
    'Import many clients at once from a list the person gave (a pasted table or a spreadsheet read in chat): name, NIT, email, phone, city… Checks every row first — a NIT whose verification digit does not match is refused, and rows that match an existing client by NIT or name are detected as duplicates — and only creates the new ones (duplicates are skipped unless `onDuplicate` is "update", which fills the blanks of the existing client without renaming it). With `dryRun` true it only reports what it would do. Up to 200 rows per call. Requires confirmation.',
  inputSchema: z.object({
    rows: z.array(rowSchema).min(1).max(200),
    onDuplicate: z.enum(['skip', 'update']).default('skip'),
    dryRun: z.boolean().default(false).describe('Report only; create nothing'),
  }),
  outputSchema: z.object({
    created: z.number().int(),
    updated: z.number().int(),
    skipped: z.number().int(),
    invalid: z.number().int(),
    repeated: z.number().int(),
    problems: z.array(z.string()),
    guidance: z.string(),
  }),
  requiresConfirmation: true,
  rateLimit: { perMinute: 4 },
  handler: async (input, ctx) => {
    const keys = IMPORT_FIELDS.map((f) => f.key);
    const table: string[][] = [
      [...keys],
      ...input.rows.map((r) => keys.map((k) => (r[k] === undefined ? '' : String(r[k])))),
    ];
    const mapping: ImportMapping = Object.fromEntries(keys.map((k, i) => [k, i]));
    const plan = await planImportFor(ctx.db, table, mapping);
    const problems = plan.rows
      .filter((r) => r.state === 'invalid' || r.state === 'duplicate' || r.state === 'repeated')
      .slice(0, 25)
      .map((r) => `Fila ${r.line - 1} (${r.values.name || 'sin nombre'}): ${r.reason}`);

    if (input.dryRun) {
      return {
        created: 0,
        updated: 0,
        skipped: plan.counts.duplicate,
        invalid: plan.counts.invalid,
        repeated: plan.counts.repeated,
        problems,
        guidance: `Sin crear nada: ${plan.counts.new} nuevo(s), ${plan.counts.duplicate} ya existen, ${plan.counts.repeated} repetido(s) en la lista y ${plan.counts.invalid} con un dato que no cuadra.`,
      };
    }
    const result = await runImport(ctx.db, {
      table,
      mapping,
      userId: ctx.userId,
      onDuplicate: input.onDuplicate,
    });
    const failed = result.failed.map((f) => `Fila ${f.line - 1} (${f.name}): ${f.error}`);
    return {
      created: result.created,
      updated: result.updated,
      skipped: result.skipped,
      invalid: result.invalid,
      repeated: result.repeated,
      problems: [...problems, ...failed].slice(0, 30),
      guidance: `Listo: creé ${result.created} cliente(s)${result.updated ? `, completé ${result.updated}` : ''}; salté ${result.skipped} que ya existían${result.invalid ? `; ${result.invalid} traían un dato que no cuadra y no las toqué` : ''}${result.failed.length ? `; ${result.failed.length} fallaron al guardar` : ''}.`,
    };
  },
});
