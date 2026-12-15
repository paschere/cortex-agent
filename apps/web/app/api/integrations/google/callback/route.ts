import {
  CONNECT_FROM_COOKIE,
  cameFromOnboarding,
  connectedPath,
  failedPath,
  googleKickoffJobs,
} from '@/lib/first-run/oauth-return';
import { type ExistingAccountRow, planGoogleAccountSave } from '@/lib/integrations/accounts';
import { enqueueJob } from '@/lib/jobs';
import { requireSession } from '@/lib/session';
import { getOrgScopedClient } from '@/lib/supabase/service';
import { createIntegrationsClient, getSyncState } from '@cortex/agent-tools';
import { fetchGoogleAccountEmail } from '@cortex/agent-tools/src/integrations';
import { IntegrationError, type UUID, encryptToken, getEnv } from '@cortex/core';
import { logger } from '@cortex/core';
import { cookies } from 'next/headers';
import { type NextRequest, NextResponse } from 'next/server';

export async function GET(req: NextRequest) {
  const user = await requireSession();
  const url = new URL(req.url);
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const cookieStore = await cookies();
  const expected = cookieStore.get('g_oauth_state')?.value;
  cookieStore.delete('g_oauth_state');
  // El recorrido de los primeros 15 minutos deja esta marca antes de mandar a Google.
  const fromOnboarding = cameFromOnboarding(cookieStore.get(CONNECT_FROM_COOKIE)?.value);
  cookieStore.delete(CONNECT_FROM_COOKIE);
  if (!code || !state || state !== expected) {
    return NextResponse.redirect(new URL(failedPath('google', 'state', fromOnboarding), req.url));
  }

  const env = getEnv();
  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      redirect_uri: env.GOOGLE_REDIRECT_URI,
      grant_type: 'authorization_code',
    }),
  });
  if (!tokenRes.ok) {
    throw new IntegrationError(`Google token exchange failed: ${tokenRes.status}`, 'google');
  }
  const tok = (await tokenRes.json()) as {
    access_token: string;
    refresh_token?: string;
    expires_in: number;
    scope: string;
  };

  const db = getOrgScopedClient(user.organization.id);
  // Primero SE SABE DE QUÉ CUENTA ES el token: con varias cuentas por persona
  // (0252) la fila se busca por correo, y una cuenta nueva no pisa a la otra.
  const accountEmail = await fetchGoogleAccountEmail(tok.access_token);

  const readRows = async () => {
    const { data } = await db
      .from('integrations')
      .select('id, account_email, scopes, refresh_token_enc, is_primary, created_at')
      .eq('user_id', user.id)
      .eq('provider', 'google')
      .order('created_at', { ascending: true });
    return (data ?? []) as ExistingAccountRow[];
  };
  let rows = await readRows();

  // Conexiones de antes de la 0240 pueden no tener correo guardado: se les
  // resuelve ahora (con su propio token) para no duplicar una cuenta ya conectada.
  if (accountEmail && rows.some((r) => !r.account_email)) {
    const integrations = createIntegrationsClient(db, user.id as UUID, logger);
    for (const r of rows.filter((x) => !x.account_email)) {
      await integrations.accountEmail?.('google', { account: r.id }).catch(() => null);
    }
    rows = await readRows();
  }

  // Google devuelve los permisos concedidos antes (include_granted_scopes=true):
  // se unen con los de ESA cuenta, nunca con los de otra.
  const plan = planGoogleAccountSave({
    rows,
    email: accountEmail,
    scopes: tok.scope.split(' '),
    refreshEnc: tok.refresh_token ? encryptToken(tok.refresh_token) : null,
  });
  const values = {
    access_token_enc: encryptToken(tok.access_token),
    refresh_token_enc: plan.refreshEnc,
    scopes: plan.scopes,
    expires_at: new Date(Date.now() + tok.expires_in * 1000).toISOString(),
    updated_at: new Date().toISOString(),
    ...(plan.accountEmail ? { account_email: plan.accountEmail } : {}),
  };
  const saved =
    plan.action === 'update'
      ? await db.from('integrations').update(values).eq('id', plan.id)
      : await db.from('integrations').insert({
          ...values,
          user_id: user.id,
          provider: 'google',
          is_primary: plan.isPrimary,
          // La PRIMERA cuenta de la persona importa sus reuniones de Meet (lo que
          // hacía siempre); las siguientes, no, hasta que ella lo pida (0257).
          meet_import: plan.isPrimary,
        });
  if (saved.error) {
    logger.error({ err: saved.error }, 'google callback: no se pudo guardar la cuenta');
    return NextResponse.redirect(new URL(failedPath('google', 'save', fromOnboarding), req.url));
  }

  // Arranque al conectar: conectar Google no es consentir a leer el correo ni
  // todo el Drive (eso lo pide el recorrido con su interruptor y su selector).
  // Sólo se retoma una carga de correo que la persona ya había encendido PARA ESA
  // CUENTA (cada cuenta aprende por separado, 0257): reconectar una cuenta nunca
  // enciende el aprendizaje de otra ni de ella misma.
  if (plan.action === 'update') {
    try {
      const mail = await getSyncState(db, user.id, plan.id);
      const jobs = googleKickoffJobs({
        userId: user.id,
        organizationId: user.organization.id,
        integrationId: plan.id,
        gmail: mail ? { paused: mail.paused, backfillDoneAt: mail.backfillDoneAt } : null,
      });
      for (const job of jobs) await enqueueJob(job.name, job.data);
    } catch (err) {
      logger.warn({ err }, 'google callback: no se pudo retomar la carga de correo');
    }
  }

  return NextResponse.redirect(new URL(connectedPath('google', fromOnboarding), req.url));
}
