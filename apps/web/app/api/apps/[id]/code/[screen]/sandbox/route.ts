import { openScreenForApi, previewAttributesOf } from '@/lib/apps/access';
import { previewModeOf } from '@/lib/apps/preview-query';
import { buildSandbox } from '@cortex/agent-tools';
import { ForbiddenError, logger } from '@cortex/core';
import { type NextRequest, NextResponse } from 'next/server';

/**
 * LA COPIA DE PRUEBA DE UNA APP CON CÓDIGO (ver packages/agent-tools/src/apps/code/sandbox.ts).
 *
 * GET con la dirección de «Ver como…» en modo prueba (`?como=<rol>&modo=prueba`, y los
 * `atr=` que se hayan elegido). Sólo para quien administra la empresa mirando con otro rol
 * (`readOnly`): devuelve los datos inventados, quién es «yo» y los permisos del rol ya
 * resueltos. El navegador guarda la copia y contesta el SDK con ella; nada se escribe aquí.
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const fail = (error: string, status: number) =>
  NextResponse.json({ ok: false, error }, { status, headers: { 'cache-control': 'no-store' } });

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; screen: string }> },
) {
  const { id, screen: screenRef } = await params;
  const sp = req.nextUrl.searchParams;
  if (previewModeOf(sp.get('modo')) !== 'prueba')
    return fail('La copia de prueba se abre desde «Ver como…» con datos de prueba.', 400);
  const opened = await openScreenForApi(id, screenRef, {
    as: sp.get('como'),
    attributes: previewAttributesOf(sp.getAll('atr')),
  });
  if (opened instanceof NextResponse) return fail('Esa pantalla no existe.', 404);
  if (!opened.readOnly || opened.screen.kind !== 'code')
    return fail('La copia de prueba es sólo para «Ver como…» en una pantalla con código.', 403);
  try {
    const data = await buildSandbox(opened.db, opened.access);
    return NextResponse.json({ ok: true, data }, { headers: { 'cache-control': 'no-store' } });
  } catch (err) {
    if (err instanceof ForbiddenError) return fail(err.message, 403);
    logger.error({ err, app: opened.access.app.id }, 'sandbox: build failed');
    return fail('No se pudieron armar los datos de prueba. Intenta de nuevo.', 500);
  }
}
