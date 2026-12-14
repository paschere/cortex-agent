import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { bogotaToday } from '../../commitments/shape';
import { registerTool } from '../../index';
import { buildAccountingPackage } from './build';

/** El nombre de la empresa, de «Datos de la empresa» (sección identidad). */
async function companyName(db: SupabaseClient): Promise<string> {
  const { data, error } = await db
    .from('company_facts')
    .select('label, value')
    .eq('section', 'identidad')
    .limit(50);
  if (error) return 'la empresa';
  const facts = (data ?? []) as Array<{ label: string; value: string }>;
  const hit =
    facts.find((f) => /raz[oó]n social/i.test(f.label)) ??
    facts.find((f) => /\bnombre\b/i.test(f.label));
  return hit?.value?.trim().slice(0, 120) || 'la empresa';
}

/**
 * package.build — el paquete contable del mes en un solo documento. Sólo lee:
 * enviarlo es otro paso (correo, con confirmación) y programarlo es
 * schedule.create con esta herramienta.
 */
export const packageBuild = registerTool({
  id: 'package.build',
  description:
    'Build the ACCOUNTING PACKAGE: one document with what an accountant, a partner or a bank asks for every month — receivables (total, overdue, aging, top debtors), accounts payable (total, overdue, top suppliers), the income statement of the year month by month from the accounting program, contracted/quoted vs invoiced, and what needs review (reviewer findings and unresolved duplicates). Use it for «arma el paquete contable», «mándale al contador el cierre», «el informe mensual para el contador / los socios». It only builds the document and says which sections could not be read. To SEND it, use the mail tool with the markdown as the body after the person confirms the recipient — and if a section is missing, say so before sending. To send it every month, create a schedule (schedule.create, kind "tool", toolId "package.build", with the email) once the person names the recipient and the day. Read-only.',
  inputSchema: z.object({
    statements: z
      .boolean()
      .optional()
      .describe('false to skip the income statement (it queries the accounting program live).'),
  }),
  outputSchema: z.object({
    title: z.string(),
    markdown: z.string(),
    missing: z.array(z.string()),
  }),
  rateLimit: { perMinute: 4 },
  handler: async (input, ctx) =>
    buildAccountingPackage(ctx.db, {
      company: await companyName(ctx.db),
      today: bogotaToday(),
      viewerId: ctx.userId,
      statements: input.statements,
    }),
});
