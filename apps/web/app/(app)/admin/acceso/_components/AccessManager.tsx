'use client';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Panel } from '@/components/ui/panel';
import { CheckCircle2, Copy, KeyRound, Loader2, ShieldCheck, Trash2, Users } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import {
  type AccessResult,
  deleteProviderAction,
  deleteScimAction,
  generateScimTokenAction,
  registerOidcAction,
  registerSamlAction,
  requestVerificationAction,
  setRequiredAction,
  verifyDomainAction,
} from '../actions';

interface Provider {
  providerId: string;
  kind: 'oidc' | 'saml';
  issuer: string;
  domain: string;
  domainVerified: boolean;
  requireSso: boolean;
  callbackUrl: string;
  people: number;
  usedByViewer: boolean;
  dnsName: string;
}

/** Presets: lo único que cambia es qué se pega en «emisor». */
const PRESETS = [
  {
    id: 'microsoft',
    label: 'Microsoft (Entra ID / Office 365)',
    issuer: 'https://login.microsoftonline.com/<id-del-inquilino>/v2.0',
    help: 'En Entra ID → Registros de aplicaciones → Nueva. Copia el «Id. de directorio (inquilino)» para el emisor, el «Id. de aplicación (cliente)» y crea un secreto.',
  },
  {
    id: 'okta',
    label: 'Okta',
    issuer: 'https://<tu-empresa>.okta.com',
    help: 'En Okta → Applications → Create App Integration → OIDC Web Application.',
  },
  {
    id: 'google',
    label: 'Google Workspace',
    issuer: 'https://accounts.google.com',
    help: 'En Google Cloud → Credenciales → ID de cliente de OAuth (aplicación web).',
  },
  {
    id: 'otro',
    label: 'Otro (OIDC)',
    issuer: 'https://',
    help: 'Cualquier proveedor OpenID Connect.',
  },
  {
    id: 'saml',
    label: 'SAML (ADFS, OneLogin, JumpCloud…)',
    issuer: '',
    help: 'Necesitas la dirección de inicio de sesión SAML y el certificado.',
  },
] as const;

function CopyLine({ label, value }: { label: string; value: string }) {
  const [done, setDone] = useState(false);
  return (
    <div className="flex items-center gap-2 text-xs">
      <span className="shrink-0 text-ink-faint">{label}</span>
      <code className="min-w-0 flex-1 truncate rounded bg-surface-2 px-2 py-1 font-mono text-ink">
        {value}
      </code>
      <button
        type="button"
        className="inline-flex items-center gap-1 text-ink-muted hover:text-ink"
        onClick={() => {
          void navigator.clipboard.writeText(value);
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        }}
      >
        {done ? <CheckCircle2 className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
        {done ? 'Copiado' : 'Copiar'}
      </button>
    </div>
  );
}

export function AccessManager({
  providers,
  directories,
  scimUrl,
  callbackBase,
}: {
  providers: Provider[];
  directories: Array<{ providerId: string }>;
  scimUrl: string;
  callbackBase: string;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [preset, setPreset] = useState<(typeof PRESETS)[number]['id']>('microsoft');
  const [form, setForm] = useState({
    providerId: '',
    issuer: '',
    clientId: '',
    clientSecret: '',
    domain: '',
    entryPoint: '',
    cert: '',
  });
  const [tokens, setTokens] = useState<Record<string, string>>({});
  const [scimToken, setScimToken] = useState<{ providerId: string; token: string } | null>(null);
  const [scimId, setScimId] = useState('directorio');
  const current = PRESETS.find((p) => p.id === preset) ?? PRESETS[0];

  const run = <T,>(fn: () => Promise<AccessResult<T>>, then?: (r: { ok: true } & T) => void) =>
    start(async () => {
      setError(null);
      setNotice(null);
      const r = await fn();
      if (!r.ok) {
        setError(r.error);
        return;
      }
      then?.(r);
      router.refresh();
    });

  const set =
    (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      setForm({ ...form, [k]: e.target.value });

  return (
    <div className="space-y-4">
      {error && <Panel className="border-rose/40 p-3 text-sm text-rose">{error}</Panel>}
      {notice && <Panel className="p-3 text-sm text-ink">{notice}</Panel>}

      <Panel className="p-4">
        <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-ink">
          <ShieldCheck className="h-4 w-4" /> Entrar con la cuenta de la empresa
        </div>
        <p className="mb-3 text-xs leading-relaxed text-ink-muted">
          Tu gente entra a Cortex con la misma cuenta del trabajo (Microsoft, Okta, Google…).
          Funciona en tres pasos: conectar el proveedor, probar con un registro DNS que el dominio
          es de la empresa, y —si quieres— exigir que ese dominio entre solo así. Quien entra por
          primera vez queda como miembro de la empresa.
        </p>

        {providers.length > 0 && (
          <div className="mb-4 space-y-3">
            {providers.map((p) => (
              <div key={p.providerId} className="rounded-card border border-border p-3">
                <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
                  <span className="font-semibold text-ink">{p.providerId}</span>
                  <span className="text-ink-faint">
                    {p.kind === 'saml' ? 'SAML' : 'OIDC'} · {p.domain}
                  </span>
                  <span className={p.domainVerified ? 'text-emerald-600' : 'text-amber-600'}>
                    {p.domainVerified ? 'Dominio verificado' : 'Falta verificar el dominio'}
                  </span>
                  <span className="text-ink-faint">
                    · {p.people === 1 ? '1 persona ha entrado' : `${p.people} personas han entrado`}
                  </span>
                </div>
                <div className="space-y-1.5">
                  <CopyLine
                    label="Dirección de regreso (pégala en tu proveedor)"
                    value={p.callbackUrl}
                  />
                  {!p.domainVerified && tokens[p.providerId] && (
                    <>
                      <p className="pt-1 text-xs text-ink-muted">
                        Crea este registro TXT en el DNS del dominio y luego toca «Verificar»:
                      </p>
                      <CopyLine label="Nombre" value={p.dnsName} />
                      <CopyLine label="Valor" value={tokens[p.providerId] ?? ''} />
                    </>
                  )}
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  {!p.domainVerified && !tokens[p.providerId] && (
                    <Button
                      variant="outline"
                      disabled={pending}
                      onClick={() =>
                        run(
                          () => requestVerificationAction(p.providerId),
                          (r) => setTokens({ ...tokens, [p.providerId]: r.token }),
                        )
                      }
                    >
                      Ver el registro DNS
                    </Button>
                  )}
                  {!p.domainVerified && (
                    <Button
                      disabled={pending}
                      onClick={() =>
                        run(
                          () => verifyDomainAction(p.providerId),
                          () =>
                            setNotice(
                              'Dominio verificado. Ya se puede entrar con la cuenta de la empresa.',
                            ),
                        )
                      }
                    >
                      Verificar
                    </Button>
                  )}
                  {p.domainVerified && (
                    <label className="flex items-center gap-2 text-xs text-ink">
                      <input
                        type="checkbox"
                        checked={p.requireSso}
                        disabled={pending}
                        onChange={(e) =>
                          run(() => setRequiredAction(p.providerId, e.target.checked))
                        }
                      />
                      Exigir la cuenta de la empresa para {p.domain} (nada de contraseña ni Google)
                    </label>
                  )}
                  <Button
                    variant="ghost"
                    disabled={pending}
                    onClick={() => {
                      if (
                        window.confirm(
                          `¿Quitar ${p.providerId}? Quien entra por ahí tendrá que usar contraseña o Google.`,
                        )
                      )
                        run(() => deleteProviderAction(p.providerId));
                    }}
                  >
                    <Trash2 className="h-4 w-4" /> Quitar
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="space-y-3 rounded-card bg-surface-2 p-3">
          <div className="flex flex-wrap gap-2">
            {PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  setPreset(p.id);
                  setForm({ ...form, issuer: p.issuer });
                }}
                className={`rounded-pill border px-3 py-1 text-xs ${preset === p.id ? 'border-primary bg-surface text-ink' : 'border-border text-ink-muted'}`}
              >
                {p.label}
              </button>
            ))}
          </div>
          <p className="text-xs text-ink-muted">{current.help}</p>
          <CopyLine
            label="Dirección de regreso"
            value={`${callbackBase}${form.providerId || '<nombre-corto>'}`.replace(
              '/sso/callback/',
              preset === 'saml' ? '/sso/saml2/sp/acs/' : '/sso/callback/',
            )}
          />
          <div className="grid gap-2 md:grid-cols-2">
            <Input
              placeholder="Nombre corto (p. ej. microsoft)"
              value={form.providerId}
              onChange={set('providerId')}
            />
            <Input
              placeholder="Dominio del correo (p. ej. empresa.com)"
              value={form.domain}
              onChange={set('domain')}
            />
            {preset === 'saml' ? (
              <>
                <Input
                  placeholder="Dirección de inicio de sesión SAML (https://…)"
                  value={form.entryPoint}
                  onChange={set('entryPoint')}
                />
                <Input
                  placeholder="Identificador del proveedor (entity ID), opcional"
                  value={form.issuer}
                  onChange={set('issuer')}
                />
                <textarea
                  placeholder="Certificado del proveedor (-----BEGIN CERTIFICATE-----…)"
                  value={form.cert}
                  onChange={set('cert')}
                  rows={4}
                  className="w-full rounded-card border border-border bg-surface px-3 py-2 font-mono text-xs md:col-span-2"
                />
              </>
            ) : (
              <>
                <Input
                  className="md:col-span-2"
                  placeholder="Emisor (issuer)"
                  value={form.issuer}
                  onChange={set('issuer')}
                />
                <Input
                  placeholder="Id. de la aplicación (client ID)"
                  value={form.clientId}
                  onChange={set('clientId')}
                />
                <Input
                  type="password"
                  placeholder="Secreto de la aplicación"
                  value={form.clientSecret}
                  onChange={set('clientSecret')}
                />
              </>
            )}
          </div>
          <Button
            disabled={pending}
            onClick={() =>
              run(
                () => (preset === 'saml' ? registerSamlAction(form) : registerOidcAction(form)),
                () => {
                  setForm({
                    providerId: '',
                    issuer: '',
                    clientId: '',
                    clientSecret: '',
                    domain: '',
                    entryPoint: '',
                    cert: '',
                  });
                  setNotice('Proveedor conectado. Ahora verifica el dominio con el registro DNS.');
                },
              )
            }
          >
            {pending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <KeyRound className="h-4 w-4" />
            )}{' '}
            Conectar proveedor
          </Button>
        </div>
      </Panel>

      <Panel className="p-4">
        <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-ink">
          <Users className="h-4 w-4" /> Altas y bajas automáticas (SCIM)
        </div>
        <p className="mb-3 text-xs leading-relaxed text-ink-muted">
          Conecta el directorio de la empresa (Entra ID, Okta, JumpCloud…) y Cortex sigue solo a la
          gente: quien entra a la empresa queda creado, y quien sale pierde el acceso al instante
          —sus sesiones, sus credenciales y sus tareas automáticas—, sin que nadie tenga que
          acordarse.
        </p>
        {directories.map((d) => (
          <div
            key={d.providerId}
            className="mb-2 flex items-center justify-between rounded-card border border-border p-2 text-sm"
          >
            <span className="text-ink">{d.providerId}</span>
            <Button
              variant="ghost"
              disabled={pending}
              onClick={() => run(() => deleteScimAction(d.providerId))}
            >
              <Trash2 className="h-4 w-4" /> Quitar
            </Button>
          </div>
        ))}
        {scimToken && (
          <div className="mb-3 space-y-1.5 rounded-card border border-amber-500/40 p-3">
            <p className="text-xs font-semibold text-ink">
              Cópialo ahora: el token no se vuelve a mostrar.
            </p>
            <CopyLine label="Dirección (tenant URL)" value={scimUrl} />
            <CopyLine label="Token secreto" value={scimToken.token} />
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Input
            className="max-w-[220px]"
            placeholder="Nombre corto"
            value={scimId}
            onChange={(e) => setScimId(e.target.value)}
          />
          <Button
            disabled={pending}
            onClick={() =>
              run(
                () => generateScimTokenAction(scimId),
                (r) => setScimToken({ providerId: scimId, token: r.token }),
              )
            }
          >
            Crear conexión
          </Button>
        </div>
      </Panel>
    </div>
  );
}
