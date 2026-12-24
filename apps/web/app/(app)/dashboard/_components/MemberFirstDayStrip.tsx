import { buildMemberDay } from '@/lib/first-run/member-day';
import { SAW_MY_DAY_COOKIE, readMemberDay } from '@/lib/first-run/member-day-read';
import { getOrgScopedClient } from '@/lib/supabase/service';
import { workspaceHref } from '@/lib/workspace-context';
import { ArrowRight, Sparkles } from 'lucide-react';
import { cookies } from 'next/headers';
import Link from 'next/link';

/**
 * El aviso del primer día en Inicio, para quien entró invitado (no administra):
 * una línea con el avance y la puerta a /bienvenida. Se va solo cuando los pasos
 * están hechos. Si la lectura falla, no sale nada.
 */
export async function MemberFirstDayStrip({
  organizationId,
  userId,
}: {
  organizationId: string;
  userId: string;
}) {
  const read = await readMemberDay(getOrgScopedClient(organizationId), userId, {
    sawMyDay: (await cookies()).get(SAW_MY_DAY_COOKIE)?.value === '1',
  }).catch(() => null);
  if (!read) return null;
  const day = buildMemberDay(read.facts);
  if (day.complete) return null;
  const next =
    day.steps.find((s) => s.status === 'todo') ?? day.steps.find((s) => s.status !== 'done');
  return (
    <Link
      href={workspaceHref(organizationId, '/bienvenida')}
      className="mb-5 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-card border border-primary/30 bg-primary-soft/60 px-4 py-3 text-sm transition-colors hover:border-primary"
    >
      <Sparkles className="h-4 w-4 text-primary" aria-hidden />
      <span className="font-bold text-ink">Tu primer día con Cortex</span>
      <span className="tabular text-xs font-semibold text-ink-muted">
        {day.doneCount} de {day.total}
      </span>
      {next ? (
        <span className="text-xs text-ink-muted">Sigue: {next.title.toLowerCase()}</span>
      ) : null}
      <ArrowRight className="ml-auto h-4 w-4 text-primary" aria-hidden />
    </Link>
  );
}
