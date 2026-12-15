import type { IntegrationAccountInfo, ToolContext } from '../types';

/**
 * LA CUENTA PROPIA DE GOOGLE QUE UNA HERRAMIENTA NOMBRA.
 *
 * El aprendizaje de correo (y todo lo que escribe) sólo se hace con cuentas que
 * la persona conectó ella misma: conectar una cuenta no es consentir a leer su
 * correo, y una cuenta que otra persona compartió con la empresa se puede
 * consultar en vivo pero nunca aprender de ella ni escribir con ella.
 */

export interface OwnAccount {
  id: string;
  email: string | null;
  isPrimary: boolean;
}

/**
 * Sin `account`: la principal propia. Con `account` (id o correo, sin importar
 * mayúsculas): esa, sólo si es propia. Pura, para poder probar la decisión.
 */
export function pickOwnAccount(
  accounts: IntegrationAccountInfo[],
  account?: string | null,
): OwnAccount | null {
  const mine = accounts.filter((a) => a.mine);
  const wanted = account?.trim().toLowerCase();
  const found = wanted
    ? mine.find((a) => a.id.toLowerCase() === wanted || (a.email ?? '').toLowerCase() === wanted)
    : (mine.find((a) => a.isPrimary) ?? mine[0]);
  return found ? { id: found.id, email: found.email, isPrimary: found.isPrimary } : null;
}

export async function resolveOwnGoogleAccount(
  ctx: Pick<ToolContext, 'integrations'>,
  account?: string | null,
): Promise<OwnAccount | null> {
  const list = (await ctx.integrations.listAccounts?.('google')) ?? [];
  return pickOwnAccount(list, account);
}
