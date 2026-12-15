import { enqueueJob } from '@/lib/jobs';
import { requireSession } from '@/lib/session';
import { getOrgScopedClient } from '@/lib/supabase/service';
import {
  BACKFILL_WINDOWS,
  type BackfillWindow,
  createIntegrationsClient,
  ensurePersonalSpace,
  fetchProfile,
  getSyncState,
  listSyncStates,
  resolveOwnGoogleAccount,
  setPaused,
  startTraining,
  withGoogleAccount,
} from '@cortex/agent-tools';
import { logger } from '@cortex/core';
import { NextResponse } from 'next/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * EL INTERRUPTOR DEL BUZÓN, desde la pantalla.
 *
 * No hay parámetro de persona y no puede haberlo: el buzón que se lee es el de
 * quien pide, sale de la sesión, y el sitio donde aterriza es su espacio
 * personal — el que sólo esa persona puede leer. Encender esto para otro no es
 * algo que esta ruta pueda expresar.
 *
 * La misma decisión que ya toma `inbox.priorities`: un correo es el objeto más
 * privado que toca este producto, y la manera de que nadie lea el de nadie no
 * es una comprobación de permisos, es que no haya dónde escribir el nombre.
 */

const WINDOWS = Object.keys(BACKFILL_WINDOWS) as BackfillWindow[];

export async function GET(): Promise<NextResponse> {
  const user = await requireSession();
  const db = getOrgScopedClient(user.organization.id);
  // `state` es el de la cuenta principal (lo de siempre); `states` trae una fila por cuenta.
  const [state, states] = await Promise.all([
    getSyncState(db, user.id),
    listSyncStates(db, user.id),
  ]);
  return NextResponse.json({ state, states });
}

export async function POST(request: Request): Promise<NextResponse> {
  const user = await requireSession();
  const db = getOrgScopedClient(user.organization.id);

  const body = (await request.json().catch(() => ({}))) as {
    action?: 'start' | 'stop';
    window?: string;
    /** Una cuenta de Google PROPIA (id o correo). Sin ella, la principal. */
    account?: string;
  };

  // Aprender de un buzón es consentimiento de su dueña: la cuenta tiene que ser
  // una que esta persona conectó. Una compartida por otra persona, o ajena, no
  // se resuelve aquí aunque se conozca su id (queda `null`).
  const integrations = createIntegrationsClient(db, user.id, logger);
  const account = await resolveOwnGoogleAccount({ integrations }, body.account);
  if (!account) {
    return NextResponse.json(
      {
        error: body.account
          ? 'Esa cuenta de Google no es una de las que conectaste tú.'
          : 'Primero conecta tu cuenta de Google.',
      },
      { status: body.account ? 403 : 400 },
    );
  }

  if (body.action === 'stop') {
    const existing = await getSyncState(db, user.id, account.id);
    if (existing) await setPaused(db, existing.id, true, 'Apagado desde Integraciones.');
    return NextResponse.json({ ok: true, paused: true });
  }

  if (body.action !== 'start')
    return NextResponse.json({ error: 'Acción inválida.' }, { status: 400 });
  const window = (body.window ?? '1m') as BackfillWindow;
  if (!WINDOWS.includes(window)) {
    return NextResponse.json(
      { error: `Ventana no válida. Las que hay: ${WINDOWS.join(', ')}.` },
      { status: 400 },
    );
  }

  // El espacio personal se crea en el primer uso, igual que en cualquier otra
  // cosa que Cortex guarda sin que le digan dónde. Que el destino por defecto
  // sea el privado no es una preferencia: lo que debía ser compartido se mueve
  // con un clic, lo que debía ser privado y no lo fue no se despublica.
  const space = await ensurePersonalSpace(db, user.id);

  let profile: { emailAddress: string; historyId: string | null };
  try {
    // Con la cuenta fijada: nunca se lee el perfil de la principal por descuido.
    profile = await fetchProfile({
      integrations: withGoogleAccount({ integrations }, account.id).integrations,
      signal: undefined,
    });
  } catch (err) {
    // El caso normal aquí es «la cuenta de Google no está conectada, o no dio
    // el permiso de lectura». Se dice con esas palabras y con el sitio donde se
    // arregla, en vez de con el código de estado de Google.
    return NextResponse.json(
      {
        error:
          'No pude entrar a tu Gmail. Conecta tu cuenta de Google (o vuelve a conectarla si le quitaste permisos) y lo intento otra vez.',
        detail: (err as Error).message,
      },
      { status: 400 },
    );
  }

  let state: Awaited<ReturnType<typeof startTraining>>;
  try {
    state = await startTraining(db, {
      userId: user.id,
      integrationId: account.id,
      emailAddress: profile.emailAddress,
      spaceId: space.id,
      window,
      historyId: profile.historyId,
    });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 409 });
  }

  const queued = await enqueueJob('gmail/backfill.user', {
    userId: user.id,
    organizationId: user.organization.id,
    integrationId: account.id,
  });

  return NextResponse.json({ ok: true, state, spaceName: space.name, queued });
}
