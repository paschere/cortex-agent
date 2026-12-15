import type { IntegrationsClient, ToolContext } from '../types';

/** El `account` que pide una llamada, si lo trae (Gmail, Drive, Calendar, Sheets). */
export function requestedAccount(input: unknown): string | undefined {
  const a = (input as { account?: unknown } | null)?.account;
  return typeof a === 'string' && a.trim() ? a.trim() : undefined;
}

/**
 * Un permiso que falta con varias cuentas de Google en juego casi nunca quiere
 * decir «reconecta»: o la cuenta pedida la compartió otra persona y no se puede
 * escribir con ella, o la persona no tiene cuenta propia y sólo ve compartidas.
 * Se dice con esas palabras en vez de un genérico «Missing google scopes».
 */
export async function missingAccountHint(
  ctx: Pick<ToolContext, 'integrations'>,
  provider: string,
  account: string | undefined,
  write: boolean,
): Promise<{ reason: string; message: string } | null> {
  if (provider !== 'google' || !ctx.integrations.listAccounts) return null;
  let accounts: Awaited<ReturnType<NonNullable<IntegrationsClient['listAccounts']>>>;
  try {
    accounts = await ctx.integrations.listAccounts('google');
  } catch {
    return null;
  }
  if (account) {
    const wanted = account.toLowerCase();
    const found = accounts.find(
      (a) => a.id.toLowerCase() === wanted || (a.email ?? '').toLowerCase() === wanted,
    );
    if (write && found && !found.mine) {
      return {
        reason: 'shared_account_read_only',
        message: `La cuenta ${found.email ?? account} la compartió otra persona: con ella Cortex sólo puede leer, no enviar ni crear nada. Usa una cuenta tuya.`,
      };
    }
    return null;
  }
  const mine = accounts.filter((a) => a.mine);
  const shared = accounts.filter((a) => !a.mine);
  if (mine.length === 0 && shared.length > 0) {
    const list = shared.map((a) => a.email ?? a.id).join(', ');
    return {
      reason: 'no_own_google_account',
      message: write
        ? 'No tienes una cuenta de Google propia conectada, y con las que la empresa compartió sólo se puede leer. Conecta la tuya desde Integraciones.'
        : `No tienes una cuenta de Google propia conectada. Para leer con una de las que la empresa compartió pasa «account» con una de estas: ${list}.`,
    };
  }
  return null;
}
