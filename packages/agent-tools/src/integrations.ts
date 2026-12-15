import {
  IntegrationError,
  type IntegrationProvider,
  type Logger,
  type UUID,
  decryptToken,
  encryptToken,
} from '@cortex/core';
import type { SupabaseClient } from '@supabase/supabase-js';
import { microsoftTokenUrl, normalizeGraphScopes } from './msgraph/client';
import { organizationIdOf } from './tenancy/scoped-client';
import type { IntegrationsClient, ToolContext } from './types';

type RefreshFn = (refreshToken: string) => Promise<{
  access_token: string;
  refresh_token?: string;
  expires_in: number;
  scope?: string;
}>;

// github/linear are absent: their tokens are long-lived (null expires_at), so the
// refresh path in getAccessToken is never reached for them.
const REFRESHERS: Partial<Record<IntegrationProvider, RefreshFn>> = {
  async google(rt) {
    const r = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: process.env.GOOGLE_CLIENT_ID ?? '',
        client_secret: process.env.GOOGLE_CLIENT_SECRET ?? '',
        refresh_token: rt,
        grant_type: 'refresh_token',
      }),
    });
    if (!r.ok) throw new IntegrationError(`Google refresh failed: ${r.status}`, 'google');
    return r.json() as Promise<{ access_token: string; expires_in: number; scope: string }>;
  },
  async hubspot(rt) {
    const r = await fetch('https://api.hubapi.com/oauth/v1/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        client_id: process.env.HUBSPOT_CLIENT_ID ?? '',
        client_secret: process.env.HUBSPOT_CLIENT_SECRET ?? '',
        refresh_token: rt,
      }),
    });
    if (!r.ok) throw new IntegrationError(`HubSpot refresh failed: ${r.status}`, 'hubspot');
    return r.json() as Promise<{
      access_token: string;
      refresh_token: string;
      expires_in: number;
    }>;
  },
  /**
   * Microsoft 365 (Graph), delegated. Two things differ from the two above.
   *
   * REFRESH TOKENS ROTATE. Entra ID returns a NEW refresh token on every
   * exchange and retires the one just used, so the response's `refresh_token`
   * must be persisted — which the caller below already does, because HubSpot
   * behaves the same way. A deployment that kept the original would work for
   * exactly one refresh and then look like a revocation.
   *
   * A FAILURE HERE IS USUALLY PERMANENT. Microsoft answers 400 with
   * `invalid_grant` for every end of the grant: the user changed their
   * password, an administrator revoked the app or the user's sessions, the
   * 90-day inactivity window lapsed, or a conditional-access policy now demands
   * a fresh sign-in. None of those get better by retrying, and "Microsoft
   * refresh failed: 400" would send a person to a log they cannot read. So the
   * message says the one thing that fixes it.
   */
  async microsoft(rt) {
    const r = await fetch(microsoftTokenUrl(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: process.env.MICROSOFT_CLIENT_ID ?? '',
        client_secret: process.env.MICROSOFT_CLIENT_SECRET ?? '',
        refresh_token: rt,
        grant_type: 'refresh_token',
      }),
    });
    if (!r.ok) {
      const body = await r.text().catch(() => '');
      // Never log or echo the body wholesale: the error payload from Entra ID
      // carries correlation ids and, on some flows, the request that was sent.
      const revoked = r.status === 400 || r.status === 401 || /invalid_grant/i.test(body);
      throw new IntegrationError(
        revoked
          ? 'Your Microsoft 365 connection is no longer valid — Microsoft rejected the stored refresh token. That happens when the password changed, an administrator revoked the app, or nobody used the connection for 90 days. Reconnect Microsoft 365 from the Integrations screen; retrying will not help.'
          : `Microsoft could not refresh the connection right now (${r.status}). Nothing is broken on our side — try again in a few minutes, and reconnect from the Integrations screen if it keeps failing.`,
        'microsoft',
      );
    }
    const tok = (await r.json()) as {
      access_token: string;
      refresh_token?: string;
      expires_in: number;
      scope?: string;
    };
    return {
      ...tok,
      // Entra ID hands scopes back resource-qualified
      // ("https://graph.microsoft.com/Mail.Read"). Normalising on the way in
      // keeps the column in one spelling, so `hasScopes` compares like with
      // like and a refresh never silently narrows what a tool is allowed to do.
      scope: tok.scope ? normalizeGraphScopes(tok.scope).join(' ') : undefined,
    };
  },
};

/**
 * HubSpot "service account": a Private App token (pat-...) shared by the whole
 * workspace. When HUBSPOT_PRIVATE_APP_TOKEN is set, every user transparently
 * uses it — no per-user OAuth connect flow, no refresh. Scope enforcement
 * happens in HubSpot (the private app's configured scopes); requiredScopes
 * checks pass because the token is portal-wide. Per-user attribution is
 * preserved in our own audit_events.
 */
function privateAppToken(provider: IntegrationProvider): string | null {
  if (provider === 'hubspot') return process.env.HUBSPOT_PRIVATE_APP_TOKEN ?? null;
  return null;
}

/**
 * El correo de la cuenta de Google de un token, con lo que ya se pidió al
 * conectar (no hace falta el permiso «email»): Drive `about`, y si no el id del
 * calendario principal, que es el correo.
 */
export async function fetchGoogleAccountEmail(token: string): Promise<string | null> {
  const headers = { Authorization: `Bearer ${token}` };
  try {
    const r = await fetch('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)', {
      headers,
    });
    if (r.ok) {
      const j = (await r.json()) as { user?: { emailAddress?: string } };
      if (j.user?.emailAddress) return j.user.emailAddress;
    }
  } catch {}
  try {
    const r = await fetch('https://www.googleapis.com/calendar/v3/calendars/primary?fields=id', {
      headers,
    });
    if (r.ok) {
      const j = (await r.json()) as { id?: string };
      if (j.id?.includes('@')) return j.id;
    }
  } catch {}
  return null;
}

/** Una fila de `integrations` tal como la leen la resolución y el listado (sin tokens). */
export interface IntegrationAccountRow {
  id: string;
  user_id: string;
  organization_id?: string | null;
  account_email: string | null;
  label: string | null;
  is_primary: boolean;
  shared: boolean;
  scopes: string[] | null;
  created_at: string;
}

/**
 * La cuenta que se usa cuando nadie pide una en concreto: la principal de la
 * persona; si ninguna está marcada, la más antigua. Nunca una ajena.
 */
export function pickDefaultAccount<T extends IntegrationAccountRow>(
  rows: T[],
  userId: string,
): T | null {
  const own = rows.filter((r) => r.user_id === userId);
  if (own.length === 0) return null;
  const primary = own.find((r) => r.is_primary);
  if (primary) return primary;
  return [...own].sort((a, b) => a.created_at.localeCompare(b.created_at))[0] ?? null;
}

/**
 * Una cuenta pedida por id o por correo (sin importar mayúsculas). Sirve una
 * fila PROPIA, o una de la misma empresa que esté compartida. Nunca la fila
 * privada de otra persona ni la de otra empresa, aunque se conozca su id.
 */
export function pickRequestedAccount<T extends IntegrationAccountRow>(
  rows: T[],
  userId: string,
  organizationId: string | null,
  account: string,
): T | null {
  const wanted = account.trim().toLowerCase();
  if (!wanted) return null;
  const visible = rows.filter((r) => {
    if (r.user_id === userId) return true;
    // Una ajena sólo sirve si está compartida Y es, con certeza, de la misma empresa.
    return r.shared && !!organizationId && r.organization_id === organizationId;
  });
  const matches = visible.filter(
    (r) => r.id.toLowerCase() === wanted || (r.account_email ?? '').toLowerCase() === wanted,
  );
  // Si el mismo correo está conectado por la persona y compartido por otra, gana la propia.
  return matches.find((r) => r.user_id === userId) ?? matches[0] ?? null;
}

export type AccountResolution<T> =
  | { row: T; reason: null }
  | { row: null; reason: 'not_found' | 'shared_read_only' };

/**
 * La cuenta a usar para una llamada, con el modo de uso.
 *
 *  - Sin `account`: la principal PROPIA (nunca una compartida, ni para leer).
 *  - Con `account`, en lectura: una propia o una compartida de la misma empresa.
 *  - Con `account`, en escritura: sólo una propia. Si la cuenta pedida existe
 *    pero es una que otra persona compartió, se dice (`shared_read_only`) en
 *    vez de fingir que no existe, para que el mensaje al usuario sea claro.
 */
export function resolveAccountForUse<T extends IntegrationAccountRow>(
  rows: T[],
  userId: string,
  organizationId: string | null,
  account: string | undefined,
  mode: 'read' | 'write',
): AccountResolution<T> {
  const wanted = account?.trim();
  if (!wanted) {
    const row = pickDefaultAccount(rows, userId);
    return row ? { row, reason: null } : { row: null, reason: 'not_found' };
  }
  if (mode === 'write') {
    const own = pickRequestedAccount(
      rows.filter((r) => r.user_id === userId),
      userId,
      organizationId,
      wanted,
    );
    if (own) return { row: own, reason: null };
    const visible = pickRequestedAccount(rows, userId, organizationId, wanted);
    return visible ? { row: null, reason: 'shared_read_only' } : { row: null, reason: 'not_found' };
  }
  const row = pickRequestedAccount(rows, userId, organizationId, wanted);
  return row ? { row, reason: null } : { row: null, reason: 'not_found' };
}

const ACCOUNT_COLUMNS =
  'id, user_id, organization_id, account_email, label, is_primary, shared, scopes, created_at';

/**
 * Envuelve las integraciones de un contexto para que TODO lo que se llame
 * después (los clientes de Gmail, Calendar, Drive, Sheets, People) use la
 * cuenta de Google pedida en lugar de la principal. Sin `account` devuelve el
 * contexto tal cual.
 */
export function withGoogleAccount<C extends Pick<ToolContext, 'integrations'>>(
  ctx: C,
  account?: string | null,
  opts?: { write?: boolean },
): C {
  const wanted = account?.trim();
  if (!wanted) return ctx;
  const write = opts?.write === true;
  // Quien llama sin `write` no puede quitárselo a una herramienta de escritura:
  // el valor que pidió la herramienta gana sobre el de la llamada interna.
  const pin = (o?: { account?: string; write?: boolean }) => ({
    account: wanted,
    ...(write ? { write: true } : {}),
    ...o,
    ...(write ? { write: true } : {}),
  });
  const base = ctx.integrations;
  const integrations: IntegrationsClient = {
    ...base,
    getAccessToken: (provider, o) =>
      base.getAccessToken(provider, provider === 'google' ? pin(o) : o),
    hasScopes: (provider, scopes, o) =>
      base.hasScopes(provider, scopes, provider === 'google' ? pin(o) : o),
    accountEmail: base.accountEmail
      ? (provider, o) =>
          (base.accountEmail as NonNullable<typeof base.accountEmail>)(
            provider,
            provider === 'google' ? pin(o) : o,
          )
      : undefined,
  };
  return { ...ctx, integrations };
}

export function createIntegrationsClient(
  db: SupabaseClient,
  userId: UUID,
  logger: Logger,
): IntegrationsClient {
  const orgId = organizationIdOf(db);

  /** La fila a usar: la pedida (propia o compartida de la empresa) o la principal. */
  async function resolveRow(
    provider: IntegrationProvider,
    account: string | undefined,
    columns: string,
    write = false,
  ): Promise<{
    row: Record<string, unknown> | null;
    reason: 'not_found' | 'shared_read_only' | null;
  }> {
    const wanted = account?.trim();
    // `db` ya está fijado a la empresa (tenancy/scoped-client); `orgId` se vuelve a
    // comprobar en la selección por si alguien pasa un cliente sin fijar.
    let q = db.from('integrations').select(columns).eq('provider', provider);
    // Las compartidas sólo se miran con la empresa fijada: sin ella, sólo las propias.
    q = wanted && orgId ? q.or(`user_id.eq.${userId},shared.eq.true`) : q.eq('user_id', userId);
    if (orgId) q = q.eq('organization_id', orgId);
    const { data, error } = await q.order('created_at', { ascending: true });
    if (error || !data) return { row: null, reason: 'not_found' };
    const rows = data as unknown as Array<IntegrationAccountRow & Record<string, unknown>>;
    return resolveAccountForUse(rows, userId, orgId, wanted, write ? 'write' : 'read');
  }

  const withCols = `${ACCOUNT_COLUMNS}, access_token_enc, refresh_token_enc, expires_at`;

  return {
    async getAccessToken(provider, opts) {
      const serviceToken = privateAppToken(provider);
      if (serviceToken) return { token: serviceToken, scopes: ['*'] };
      const { row: data, reason } = await resolveRow(
        provider,
        opts?.account,
        withCols,
        opts?.write === true,
      );
      if (!data) {
        if (reason === 'shared_read_only')
          throw new IntegrationError(
            `La cuenta "${opts?.account}" la compartió otra persona y Cortex sólo puede leer con ella, no escribir. Usa una cuenta tuya.`,
            provider,
          );
        throw new IntegrationError(
          opts?.account
            ? `No ${provider} account "${opts.account}" is available to this user`
            : `No ${provider} integration for user`,
          provider,
        );
      }

      const expired = data.expires_at
        ? new Date(data.expires_at as string).getTime() - 60_000 < Date.now()
        : false;
      if (!expired) {
        return {
          token: decryptToken(data.access_token_enc as string),
          scopes: data.scopes as string[],
        };
      }
      if (!data.refresh_token_enc)
        throw new IntegrationError(`No refresh token for ${provider}`, provider);
      const refresher = REFRESHERS[provider];
      if (!refresher) throw new IntegrationError(`No refresher for ${provider}`, provider);
      const refreshed = await refresher(decryptToken(data.refresh_token_enc as string));
      const newScopes = refreshed.scope ? refreshed.scope.split(' ') : (data.scopes as string[]);
      const newRefresh = refreshed.refresh_token ?? decryptToken(data.refresh_token_enc as string);
      await db
        .from('integrations')
        .update({
          access_token_enc: encryptToken(refreshed.access_token),
          refresh_token_enc: encryptToken(newRefresh),
          scopes: newScopes,
          expires_at: new Date(Date.now() + refreshed.expires_in * 1000).toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq('id', data.id as string);
      logger.info({ provider, userId }, 'refreshed integration token');
      return { token: refreshed.access_token, scopes: newScopes };
    },
    async accountEmail(provider, opts) {
      if (provider !== 'google') return null;
      const { row } = await resolveRow('google', opts?.account, ACCOUNT_COLUMNS);
      const saved = (row as { account_email?: string | null } | null)?.account_email;
      if (saved) return saved;
      if (!row) return null;
      try {
        const { token } = await this.getAccessToken('google', { account: row.id as string });
        const email = await fetchGoogleAccountEmail(token);
        if (email)
          await db
            .from('integrations')
            .update({ account_email: email })
            .eq('id', row.id as string);
        return email;
      } catch (err) {
        logger.warn({ err }, 'could not resolve the connected Google account email');
        return null;
      }
    },
    async hasScopes(provider, scopes, opts) {
      if (privateAppToken(provider)) return true;
      const { row: data } = await resolveRow(
        provider,
        opts?.account,
        ACCOUNT_COLUMNS,
        opts?.write === true,
      );
      if (!data) return false;
      const have = new Set((data.scopes as string[] | null) ?? []);
      return scopes.every((s) => have.has(s));
    },
    async listAccounts(provider) {
      let q = db.from('integrations').select(ACCOUNT_COLUMNS).eq('provider', provider);
      // Las compartidas sólo se listan con la empresa fijada: sin ella, sólo las propias.
      q = orgId
        ? q.or(`user_id.eq.${userId},shared.eq.true`).eq('organization_id', orgId)
        : q.eq('user_id', userId);
      const { data } = await q.order('created_at', { ascending: true });
      const rows = ((data ?? []) as unknown as IntegrationAccountRow[]).filter(
        (r) => !orgId || !r.organization_id || r.organization_id === orgId,
      );
      return rows.map((r) => ({
        id: r.id,
        email: r.account_email,
        label: r.label,
        isPrimary: r.is_primary && r.user_id === userId,
        shared: r.shared,
        scopes: r.scopes ?? [],
        mine: r.user_id === userId,
      }));
    },
  };
}
