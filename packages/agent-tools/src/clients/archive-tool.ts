import { z } from 'zod';
import { registerTool } from '../index';
import { archiveClient, clientDependents, deleteClientIfEmpty, deleteRefusal, unarchiveClient } from './archive';
import { resolveClientRef } from './overview';
import { getClient } from './store';

/**
 * Archivar un cliente (reversible) o borrarlo sólo si no tiene nada colgado.
 * Con confirmación siempre; por defecto archiva.
 */
export const clientsArchive = registerTool({
  id: 'clients.archive',
  description:
    'Archive a client record so it disappears from the client list and searches without losing anything attached to it (invoices, payments, quotes, notes) — reversible with action "restore". Use it for a company that is no longer a customer or was registered by mistake. Action "delete" really removes it, but ONLY when nothing hangs from it (no invoices, payments, quotes, opportunities, deadlines); otherwise it refuses and says what is attached. Prefer archive. Requires confirmation.',
  inputSchema: z.object({
    client: z.string().min(2).describe('The client: id, name or NIT'),
    action: z
      .enum(['archive', 'restore', 'delete'])
      .default('archive')
      .describe('archive (default), restore a previously archived client, or delete if empty'),
  }),
  outputSchema: z.object({
    action: z.string(),
    clientId: z.string(),
    name: z.string(),
    done: z.boolean(),
    guidance: z.string(),
  }),
  requiresConfirmation: true,
  rateLimit: { perMinute: 10 },
  handler: async (input, ctx) => {
    const id = await resolveClientRef(ctx.db, input.client);
    const client = await getClient(ctx.db, id);
    const name = client?.name ?? input.client;
    if (input.action === 'restore') {
      await unarchiveClient(ctx.db, { clientId: id, userId: ctx.userId });
      return {
        action: 'restore',
        clientId: id,
        name,
        done: true,
        guidance: `Listo: ${name} volvió a la lista de clientes.`,
      };
    }
    if (input.action === 'delete') {
      const { found } = await clientDependents(ctx.db, id);
      const refusal = deleteRefusal(name, found);
      if (refusal) return { action: 'delete', clientId: id, name, done: false, guidance: refusal };
      await deleteClientIfEmpty(ctx.db, { clientId: id });
      return {
        action: 'delete',
        clientId: id,
        name,
        done: true,
        guidance: `Listo: borré a ${name}, que no tenía nada colgado.`,
      };
    }
    await archiveClient(ctx.db, { clientId: id, userId: ctx.userId });
    return {
      action: 'archive',
      clientId: id,
      name,
      done: true,
      guidance: `Listo: archivé a ${name}. Sigue ahí todo lo suyo; se recupera con «restaurar».`,
    };
  },
});
