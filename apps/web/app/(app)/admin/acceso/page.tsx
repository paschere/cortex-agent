import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { authUrl, dnsRecordName, listCompanyAccess } from '@/lib/enterprise-access';
import { requireSession } from '@/lib/session';
import { Building2 } from 'lucide-react';
import { AccessManager } from './_components/AccessManager';

export const dynamic = 'force-dynamic';

/**
 * ACCESO DE LA EMPRESA: entrar con la cuenta corporativa (SSO) y que el directorio
 * de la empresa dé de alta y de baja a la gente sola (SCIM).
 */
export default async function AccessPage() {
  const user = await requireSession();
  const personal = user.organization.kind === 'personal';
  const data = personal
    ? { providers: [], directories: [] }
    : await listCompanyAccess(user.organization.id, user.email);
  return (
    <>
      <PageHeader
        title="Acceso de la empresa"
        subtitle="Entrar con la cuenta corporativa y que el directorio de la empresa dé de alta y de baja a la gente sola"
        icon={<Building2 className="h-5 w-5" />}
      />
      {personal ? (
        <Panel className="p-4 text-sm text-ink-muted">
          Esto se configura en el espacio de una empresa, no en tu espacio personal.
        </Panel>
      ) : (
        <AccessManager
          providers={data.providers.map((p) => ({
            ...p,
            dnsName: dnsRecordName(p.providerId, p.domain),
          }))}
          directories={data.directories}
          scimUrl={authUrl('/scim/v2')}
          callbackBase={authUrl('/sso/callback/')}
        />
      )}
    </>
  );
}
