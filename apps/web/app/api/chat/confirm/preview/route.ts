import { confirmationResults, pendingConfirmationIndex } from '@/lib/confirmation-claim';
import { requireSession } from '@/lib/session';
import { mustRead, mustReadList } from '@/lib/supabase/read';
import { getOrgScopedClient } from '@/lib/supabase/service';
import {
  countFieldValues,
  fieldUsesSentence,
  findFieldUses,
} from '@cortex/agent-tools/src/trackers/field-usage';
import { type NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';

/**
 * Los valores de ANTES de lo que una tarjeta propone cambiar, para dibujar
 * «campo: antes → después». SOLO LEE: ninguna rama de este archivo escribe.
 *
 * Sólo contesta por una propuesta que de verdad está pendiente en la
 * conversación de la persona (la misma comprobación de la ruta de confirmar):
 * el id de fila sale de lo que Cortex propuso, no de lo que el navegador quiera
 * preguntar.
 */
const Body = z.object({
  conversationId: z.string().uuid(),
  toolId: z.string(),
  input: z.unknown(),
  toolCallId: z.string().optional(),
});

export async function POST(req: NextRequest) {
  const user = await requireSession();
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Solicitud inválida.' }, { status: 400 });
  const { conversationId, toolId, input, toolCallId } = parsed.data;
  const empty = NextResponse.json({ before: null });
  const i = input as { tracker?: unknown; rowId?: unknown; slug?: unknown } | null;
  const isRow =
    toolId === 'trackers.upsert' &&
    Boolean(i) &&
    typeof i?.tracker === 'string' &&
    typeof i?.rowId === 'string';
  const isDefine = toolId === 'trackers.define' && typeof i?.slug === 'string';
  if (!isRow && !isDefine) return empty;

  const db = getOrgScopedClient(user.organization.id);
  // maybeSingle, no single: «no es tuya» sigue siendo null (404), y un fallo
  // real de la consulta ya no se confunde con eso.
  const conv = mustRead(
    await db
      .from('conversations')
      .select('id')
      .eq('id', conversationId)
      .eq('user_id', user.id)
      .maybeSingle(),
    'la conversación',
  );
  if (!conv) return NextResponse.json({ error: 'Conversación no disponible.' }, { status: 404 });
  const rows = mustReadList(
    await db
      .from('messages')
      .select('tool_results,parts')
      .eq('conversation_id', conversationId)
      .eq('role', 'assistant')
      .order('created_at', { ascending: false })
      .limit(20),
    'los mensajes de la conversación',
  );
  const pending = rows.some(
    (row) =>
      pendingConfirmationIndex(
        confirmationResults(row.tool_results, row.parts),
        toolId,
        input,
        toolCallId,
      ) >= 0,
  );
  if (!pending) return empty;

  if (isDefine) {
    // La definición actual de la tabla, para enseñar sólo lo que cambia.
    const current = mustRead<Record<string, unknown> | null>(
      await db
        .from('trackers')
        .select('name,description,fields')
        .eq('slug', String(i?.slug))
        .maybeSingle(),
      'la definición actual de la tabla',
    );
    if (!current) return NextResponse.json({ exists: false });
    // Lo que costaría quitar campos: valores guardados y pantallas que se rompen.
    const removeKeys = Array.isArray((input as { removeFields?: unknown })?.removeFields)
      ? (input as { removeFields: unknown[] }).removeFields.map(String).slice(0, 20)
      : [];
    let removalImpact: { counts: Record<string, number>; uses: string[] } | null = null;
    if (removeKeys.length) {
      const tid = mustRead<{ id: string } | null>(
        await db.from('trackers').select('id').eq('slug', String(i?.slug)).maybeSingle(),
        'la tabla',
      );
      const counts = tid ? await countFieldValues(db, String(tid.id), removeKeys) : {};
      const uses = (await findFieldUses(db, String(i?.slug), removeKeys)).map((u) =>
        fieldUsesSentence([u]),
      );
      removalImpact = { counts, uses };
    }
    return NextResponse.json({
      removalImpact,
      exists: true,
      current: {
        name: current.name,
        description: current.description ?? '',
        fields: Array.isArray(current.fields) ? current.fields : [],
      },
    });
  }

  const tracker = mustRead<Record<string, unknown> | null>(
    await db.from('trackers').select('id,name,fields').eq('slug', String(i?.tracker)).maybeSingle(),
    'la tabla',
  );
  if (!tracker) return empty;
  const row = mustRead<Record<string, unknown> | null>(
    await db
      .from('tracker_rows')
      .select('label,values')
      .eq('id', String(i?.rowId))
      .eq('tracker_id', tracker.id)
      .maybeSingle(),
    'la fila que se va a cambiar',
  );
  if (!row) return empty;
  const fieldLabels: Record<string, string> = {};
  for (const f of Array.isArray(tracker.fields) ? tracker.fields : []) {
    const field = f as { key?: unknown; label?: unknown };
    if (typeof field.key === 'string' && typeof field.label === 'string')
      fieldLabels[field.key] = field.label;
  }
  return NextResponse.json({
    before: (row.values ?? {}) as Record<string, unknown>,
    rowLabel: row.label,
    trackerName: tracker.name,
    fieldLabels,
  });
}
