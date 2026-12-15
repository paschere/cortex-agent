import { z } from 'zod';
import { registerTool } from '../index';

/**
 * google.accounts — qué cuentas de Google puede usar quien pregunta: las que
 * conectó y las que la empresa compartió. Sólo correos y etiquetas; nunca tokens.
 */
export const googleAccounts = registerTool({
  id: 'google.accounts',
  description:
    "List the Google accounts available to the user: the ones they connected and the ones the company shared. Returns email, label, whether it is the main one, whether it is shared with the company and whether it is the user's own. Use it to learn which `account` values the Gmail, Drive, Calendar and Sheets read tools accept. Read-only.",
  inputSchema: z.object({}),
  outputSchema: z.object({
    accounts: z.array(
      z.object({
        email: z.string().nullable(),
        label: z.string().nullable(),
        isPrimary: z.boolean(),
        shared: z.boolean(),
        mine: z.boolean(),
      }),
    ),
  }),
  rateLimit: { perMinute: 20 },
  handler: async (_input, ctx) => {
    const list = (await ctx.integrations.listAccounts?.('google')) ?? [];
    return {
      accounts: list.map((a) => ({
        email: a.email,
        label: a.label,
        isPrimary: a.isPrimary,
        shared: a.shared,
        mine: a.mine,
      })),
    };
  },
});
