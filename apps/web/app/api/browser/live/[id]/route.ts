import { requireSession } from '@/lib/session';
import { browserActorKey } from '@cortex/agent-tools/src/browser/profiles';
import { logger } from '@cortex/core';
import { type NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';

export const runtime = 'nodejs';
export const maxDuration = 60;

/**
 * ═══════════════════════════════════════════════════════════════════════════
 *  LA VENTANA DEL CHAT SOBRE UNA PESTAÑA VIVA (browser v2)
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * La tarjeta `BrowserLive` del chat habla SOLO con esta ruta. Es el mismo
 * papel que `/api/browser/session/[id]` cumple para el captcha de un trámite
 * — un proxy que añade quién pregunta y qué se puede mandar — con dos
 * diferencias que son la razón de que sea otra ruta:
 *
 *   EL DUEÑO VIAJA. Las sesiones de navegación libre nacen con dueño (el id
 *   de la organización) y el servicio contesta 404 a quien no lo sea. La ruta
 *   vieja no puede mandarlo sin romper a sus llamadores de handoff, que
 *   miran sesiones sin dueño.
 *
 *   EL VOLANTE EXISTE. Tomar y devolver el control, y entregar un secreto,
 *   son gestos de esta superficie. La vieja no los conoce y no debe: su
 *   contrato dice «cuatro gestos y no crece» y crece aquí, no allá.
 *
 * EL SECRETO, DICHO UNA VEZ. `op: 'secret'` lleva el valor que la persona
 * tecleó en la caja enmascarada. Pasa por aquí porque el navegador jamás tiene
 * el token de servicio, y de aquí sale DIRECTO al servicio: no se loguea (ni
 * en error), no se guarda, no vuelve en la respuesta. Lo único que regresa es
 * cuántos caracteres eran, que es lo que la auditoría puede decir.
 */

const Op = z.discriminatedUnion('op', [
  z.object({ op: z.literal('take') }),
  z.object({ op: z.literal('release') }),
  // «Ya lo hice, sigue» / «No puedo» desde la tarjeta de una tarea en segundo plano.
  z.object({ op: z.literal('handback'), done: z.boolean() }),
  z.object({ op: z.literal('secret'), value: z.string().min(1).max(500) }),
  z.object({
    op: z.literal('input'),
    kind: z.enum(['click', 'type', 'key', 'scroll', 'back', 'refresh']),
    x: z.number().finite().optional(),
    y: z.number().finite().optional(),
    text: z.string().max(200).optional(),
  }),
]);

function service(): { base: string; token: string } | null {
  const base = process.env.BROWSER_SERVICE_URL?.replace(/\/+$/, '');
  const token = process.env.BROWSER_SERVICE_TOKEN;
  return base && token ? { base, token } : null;
}

async function forward(
  path: string,
  owner: string,
  init: { method: 'GET' | 'POST'; body?: unknown; timeoutMs: number },
): Promise<{ ok: true; data: unknown } | { ok: false; status: number; error: string }> {
  const cfg = service();
  if (!cfg) {
    return { ok: false, status: 503, error: 'El servicio de navegador no está configurado.' };
  }
  try {
    const response = await fetch(`${cfg.base}${path}`, {
      method: init.method,
      headers: {
        authorization: `Bearer ${cfg.token}`,
        accept: 'application/json',
        'x-cortex-owner': owner,
        ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      signal: AbortSignal.timeout(init.timeoutMs),
    });
    if (response.status === 404) {
      return {
        ok: false,
        status: 410,
        error: 'Esa pestaña ya se cerró. Pídele a Cortex que la abra de nuevo si hace falta.',
      };
    }
    if (!response.ok) {
      // La ruta y el estado. Nunca el body: por aquí pasa un secreto.
      logger.error({ path, status: response.status }, 'browser live request refused');
      return { ok: false, status: 502, error: 'El servicio de navegador rechazó la petición.' };
    }
    return { ok: true, data: await response.json() };
  } catch (err) {
    logger.warn({ err: (err as Error).message, path }, 'browser live request failed');
    return { ok: false, status: 502, error: 'No pude comunicarme con el servicio de navegador.' };
  }
}

/**
 * El estado que la tarjeta polea: quién conduce, qué pide el bot, dónde está
 * la página y — salvo que se pida `?state=1` — la foto de ahora mismo. La
 * foto es lo caro; el modo state existe para que el poleo de control durante
 * el streaming no pague un PNG por segundo que nadie mira.
 */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const session = await requireSession();
  const { id } = await ctx.params;
  const owner = browserActorKey(session.organization.id, session.id);
  const sid = encodeURIComponent(id);

  const control = await forward(`/session/${sid}/control`, owner, {
    method: 'GET',
    timeoutMs: 15_000,
  });
  if (!control.ok) return NextResponse.json({ error: control.error }, { status: control.status });

  if (req.nextUrl.searchParams.get('state') === '1') {
    return NextResponse.json({ control: control.data });
  }

  const view = await forward(`/session/${sid}/view`, owner, { method: 'GET', timeoutMs: 20_000 });
  if (!view.ok) return NextResponse.json({ error: view.error }, { status: view.status });
  return NextResponse.json({ control: control.data, view: view.data });
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const session = await requireSession();
  const { id } = await ctx.params;
  const owner = browserActorKey(session.organization.id, session.id);
  const sid = encodeURIComponent(id);

  const parsed = Op.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: 'No entendí lo que llegó.' }, { status: 400 });
  }
  const input = parsed.data;

  // Una tarea en segundo plano esperando esta pestaña (browser-hands.ts): al
  // devolver el volante o escribir la clave, sigue sola. La respuesta lo dice
  // para que la pantalla no mande además un «ya terminé» al chat.
  const resumeTask = async (decision: 'approved' | 'declined', note: string) => {
    const [{ recordApprovalDecision }, { browserHandId }] = await Promise.all([
      import('@/lib/background-tasks/resume'),
      import('@/lib/background-tasks/browser-hands'),
    ]);
    const r = await recordApprovalDecision({
      organizationId: session.organization.id,
      approvalId: browserHandId(id),
      decision,
      note,
    });
    return Boolean(r.taskId);
  };

  if (input.op === 'handback') {
    // La pestaña tiene que ser de quien responde: el servicio lo comprueba.
    const check = await forward(`/session/${sid}/control`, owner, {
      method: 'GET',
      timeoutMs: 15_000,
    });
    if (!check.ok && check.status !== 404) {
      return NextResponse.json({ error: check.error }, { status: check.status });
    }
    if (check.ok && input.done) {
      await forward(`/session/${sid}/control`, owner, {
        method: 'POST',
        body: { op: 'release' },
        timeoutMs: 15_000,
      });
    }
    // Pestaña ya cerrada: el servicio no puede decir de quién era, así que se
    // comprueba con la tarea — solo su dueño la despierta, y como no hecha.
    let mine = check.ok;
    if (!check.ok) {
      const [{ findTaskByApproval }, { browserHandId }, { getOrgScopedClient }] = await Promise.all(
        [
          import('@/lib/background-tasks/resume'),
          import('@/lib/background-tasks/browser-hands'),
          import('@/lib/supabase/service'),
        ],
      );
      const task = await findTaskByApproval(
        getOrgScopedClient(session.organization.id),
        browserHandId(id),
      );
      mine = task?.userId === session.id;
    }
    const done = input.done && check.ok;
    const taskResumed = mine
      ? await resumeTask(
          done ? 'approved' : 'declined',
          done
            ? 'la persona terminó en la pestaña'
            : check.ok
              ? 'la persona dijo que no puede hacerlo'
              : 'la pestaña ya se había cerrado',
        )
      : false;
    return NextResponse.json({ ok: mine, taskResumed });
  }

  if (input.op === 'take' || input.op === 'release') {
    const result = await forward(`/session/${sid}/control`, owner, {
      method: 'POST',
      body: { op: input.op },
      timeoutMs: 15_000,
    });
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    const taskResumed =
      input.op === 'release'
        ? await resumeTask('approved', 'la persona devolvió el control')
        : false;
    return NextResponse.json({ control: result.data, taskResumed });
  }

  if (input.op === 'secret') {
    const result = await forward(`/session/${sid}/secret`, owner, {
      method: 'POST',
      body: { value: input.value },
      timeoutMs: 30_000,
    });
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    // El servicio ya contesta solo {ok, length, error?}; se reenvía con el aviso de la tarea.
    const supplied = result.data as { ok?: boolean };
    const taskResumed = supplied?.ok
      ? await resumeTask('approved', 'la persona escribió la clave en la página')
      : false;
    return NextResponse.json({ ...(result.data as object), taskResumed });
  }

  const result = await forward(`/session/${sid}/input`, owner, {
    method: 'POST',
    body: { kind: input.kind, x: input.x, y: input.y, text: input.text },
    timeoutMs: 20_000,
  });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ ok: true });
}

export async function DELETE(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const session = await requireSession();
  const { id } = await ctx.params;
  try {
    const { browserService } = await import('@/lib/browser-service');
    const closed = (await browserService(
      session,
      `/session/${encodeURIComponent(id)}`,
      'DELETE',
    )) as { ok?: boolean; visit?: unknown };
    // «Detener» desde la pantalla también deja su línea en /actividad.
    const { parseVisit, recordVisit } = await import('@cortex/agent-tools');
    const visit = parseVisit(closed.visit);
    if (visit) {
      const { getOrgScopedClient } = await import('@/lib/supabase/service');
      await recordVisit({
        db: getOrgScopedClient(session.organization.id),
        userId: session.id,
        sessionId: id,
        closedBy: 'person',
        visit,
      });
    }
    return NextResponse.json({ ok: closed.ok ?? true });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 502 });
  }
}
