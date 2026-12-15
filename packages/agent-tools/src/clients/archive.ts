import { NotFoundError, ValidationError } from '@cortex/core';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { ClientRow } from './shape';
import { getClient } from './store';

/**
 * ARCHIVAR UN CLIENTE, Y BORRARLO SÓLO SI NO TIENE NADA.
 *
 * Archivar es lo normal: el cliente sale de la lista y de las búsquedas pero
 * todo lo suyo (facturas, pagos, cotizaciones, oportunidades) sigue donde
 * estaba, y desarchivar lo devuelve tal cual. Borrar es la excepción: sólo un
 * cliente al que no cuelga ningún registro de negocio, porque borrarlo deja
 * esas filas sin cliente (`on delete set null`) y no hay vuelta atrás.
 */

/** Tablas cuyas filas cuentan como «algo colgado» y su nombre en español. */
export const CLIENT_DEPENDENT_TABLES: ReadonlyArray<readonly [string, string]> = [
  ['sales_documents', 'cotizaciones o facturas'],
  ['accounting_invoices', 'facturas del programa contable'],
  ['payments', 'pagos'],
  ['payment_reports', 'reportes de pago'],
  ['commitments', 'vencimientos'],
  ['ledger_movements', 'movimientos del libro'],
  ['document_extractions', 'documentos'],
  ['crm_opportunities', 'oportunidades'],
  ['crm_activities', 'actividades'],
  ['nps_surveys', 'encuestas'],
  ['actions', 'tareas'],
  ['reports', 'informes'],
];

export interface ClientDependents {
  /** Etiqueta → cantidad (tope 1: sólo importa si hay o no). */
  found: Array<{ table: string; label: string }>;
}

/** ¿Tiene algo colgado? Una tabla que no existe en esta base se salta. */
export async function clientDependents(db: SupabaseClient, id: string): Promise<ClientDependents> {
  const found: ClientDependents['found'] = [];
  for (const [table, label] of CLIENT_DEPENDENT_TABLES) {
    const { data, error } = await db.from(table).select('id').eq('client_id', id).limit(1);
    if (error) {
      if (/does not exist|schema cache/i.test(error.message ?? '')) continue;
      throw error;
    }
    if ((data ?? []).length > 0) found.push({ table, label });
  }
  return { found };
}

async function note(db: SupabaseClient, clientId: string, body: string, userId: string) {
  const ins = await db
    .from('client_notes')
    .insert({ client_id: clientId, body, created_by: userId });
  if (ins.error && !/does not exist|schema cache/i.test(ins.error.message ?? '')) throw ins.error;
}

export async function archiveClient(
  db: SupabaseClient,
  input: { clientId: string; userId: string },
): Promise<ClientRow> {
  const client = await getClient(db, input.clientId);
  if (!client) throw new NotFoundError('Ese cliente ya no existe.');
  if (client.archived_at) return client;
  const { error } = await db
    .from('clients')
    .update({ archived_at: new Date().toISOString() })
    .eq('id', client.id);
  if (error) throw error;
  await note(db, client.id, 'Se archivó este cliente.', input.userId);
  return (await getClient(db, client.id)) ?? client;
}

export async function unarchiveClient(
  db: SupabaseClient,
  input: { clientId: string; userId: string },
): Promise<ClientRow> {
  const client = await getClient(db, input.clientId);
  if (!client) throw new NotFoundError('Ese cliente ya no existe.');
  if (!client.archived_at) return client;
  const { error } = await db.from('clients').update({ archived_at: null }).eq('id', client.id);
  if (error) throw error;
  await note(db, client.id, 'Se desarchivó este cliente.', input.userId);
  return (await getClient(db, client.id)) ?? client;
}

/** Frase de por qué no se puede borrar. */
export function deleteRefusal(name: string, found: ClientDependents['found']): string | null {
  if (found.length === 0) return null;
  return `No borro a ${name}: tiene ${found.map((f) => f.label).join(', ')}. Bórralos o únelo a otro cliente primero; si sólo quieres sacarlo de la lista, archívalo.`;
}

export async function deleteClientIfEmpty(
  db: SupabaseClient,
  input: { clientId: string },
): Promise<{ deleted: true; name: string }> {
  const client = await getClient(db, input.clientId);
  if (!client) throw new NotFoundError('Ese cliente ya no existe.');
  const { found } = await clientDependents(db, client.id);
  const refusal = deleteRefusal(client.name, found);
  if (refusal) throw new ValidationError(refusal);
  const del = await db.from('clients').delete().eq('id', client.id);
  if (del.error) throw del.error;
  return { deleted: true, name: client.name };
}
