import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { WINDOW_DAYS, governanceSnapshot } from '@/lib/governance-console';
import { relativeTime } from '@/lib/relative-time';
import { requireSession } from '@/lib/session';
import { Landmark } from 'lucide-react';
import Link from 'next/link';
import { GovernanceConsole } from './_components/GovernanceConsole';

export const dynamic = 'force-dynamic';

const fmt = new Intl.NumberFormat('es-CO');

/**
 * GOBIERNO DE LA IA: en una pantalla, qué hizo Cortex en la empresa, el botón
 * para pausarlo y lo que puede hacer en cada área, con ensayo antes de cambiar.
 */
export default async function GovernancePage() {
  const user = await requireSession();
  const snap = await governanceSnapshot(user.organization.id);
  const t = snap.totals;
  const tiles = [
    {
      label: 'Cosas que hizo Cortex',
      value: t.calls,
      hint: `${fmt.format(t.people)} personas lo usaron`,
    },
    { label: 'Cambios en sistemas', value: t.changes, hint: 'Escribió, envió o actualizó algo' },
    {
      label: 'Preguntó y le aprobaron',
      value: t.askedAndApproved,
      hint: 'Una persona dijo que sí antes',
    },
    {
      label: 'Hizo sin preguntar',
      value: t.withoutAsking,
      hint: 'Con permiso de antemano (mandatos)',
    },
    { label: 'Bloqueadas', value: t.blocked, hint: 'Las reglas lo frenaron' },
  ];
  return (
    <>
      <PageHeader
        title="Gobierno de la IA"
        subtitle="Qué hace Cortex en tu empresa, qué puede hacer en cada área y el botón para pausarlo"
        icon={<Landmark className="h-5 w-5" />}
      />
      <div className="space-y-4">
        <Panel className="p-4">
          <div className="mb-3 flex items-baseline justify-between">
            <div className="field-label">Últimos {WINDOW_DAYS} días</div>
            <Link href="/admin/audit" className="text-xs text-ink-muted hover:text-ink">
              Ver cada acción en la auditoría →
            </Link>
          </div>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
            {tiles.map((x) => (
              <div key={x.label} className="rounded-card border border-border p-3">
                <div className="text-2xl font-semibold tabular-nums text-ink">
                  {fmt.format(x.value)}
                </div>
                <div className="text-xs font-medium text-ink">{x.label}</div>
                <div className="text-[11px] text-ink-faint">{x.hint}</div>
              </div>
            ))}
          </div>
        </Panel>

        <GovernanceConsole
          pause={snap.governance.pause}
          groups={snap.groups.map(({ id, name, blurb, rule, calls, changes }) => ({
            id,
            name,
            blurb,
            rule,
            calls,
            changes,
          }))}
          updated={snap.updatedAt ? relativeTime(snap.updatedAt) : null}
        />

        <Panel className="p-4">
          <div className="field-label mb-2">El resto del gobierno</div>
          <div className="grid gap-2 text-sm md:grid-cols-4">
            {[
              [
                '/admin/mandates',
                'Sin preguntar',
                'Lo que Cortex puede hacer sin pedir permiso, hasta cuándo.',
              ],
              ['/admin/security', 'Seguridad', 'Qué se frenó y por qué, y las señales de riesgo.'],
              [
                '/admin/acceso',
                'Acceso de la empresa',
                'Entrar con la cuenta corporativa y altas y bajas solas.',
              ],
              ['/admin/users', 'Personas', 'Quién está, con qué rol, y quitar el acceso.'],
            ].map(([href, title, text]) => (
              <Link
                key={href}
                href={href as string}
                className="rounded-card border border-border p-3 hover:bg-surface-2"
              >
                <div className="font-medium text-ink">{title}</div>
                <div className="text-xs text-ink-muted">{text}</div>
              </Link>
            ))}
          </div>
        </Panel>
      </div>
    </>
  );
}
