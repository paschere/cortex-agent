import { z } from 'zod';
import { googleAccountParam } from '../google/account-param';
import { registerTool } from '../index';
import { withGoogleAccount } from '../integrations';
import { sheetsFetch } from './client';

export const sheetsAppendRow = registerTool({
  id: 'gsheets.append_row',
  description: 'Append a row to a Google Sheet range. Requires user confirmation.',
  inputSchema: z.object({
    spreadsheetId: z.string(),
    range: z.string(),
    values: z.array(z.string()),
    account: googleAccountParam,
  }),
  outputSchema: z.object({
    updatedRange: z.string(),
  }),
  requiresConfirmation: true,
  requiredScopes: [
    { provider: 'google', scopes: ['https://www.googleapis.com/auth/spreadsheets'], write: true },
  ],
  rateLimit: { perMinute: 30 },
  handler: async (input, baseCtx) => {
    const ctx = withGoogleAccount(baseCtx, input.account, { write: true });
    type R = { updates: { updatedRange: string; updatedRows: number } };
    const r = await sheetsFetch<R>(
      ctx,
      `/${input.spreadsheetId}/values/${encodeURIComponent(input.range)}:append?valueInputOption=USER_ENTERED`,
      {
        method: 'POST',
        body: JSON.stringify({ values: [input.values] }),
      },
    );
    return { updatedRange: r.updates.updatedRange };
  },
});
