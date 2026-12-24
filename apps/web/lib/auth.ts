import { scim } from '@better-auth/scim';
import { sso } from '@better-auth/sso';
import { encryptToken } from '@cortex/core';
import { betterAuth } from 'better-auth';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import { admin, organization, twoFactor } from 'better-auth/plugins';
import { Pool } from 'pg';
import { signupMode } from './billing/config';
import { sendEmail } from './email';
import {
  SIGNUP_CODE_COOKIE,
  SIGNUP_CODE_ERROR,
  SIGNUP_CODE_REQUEST_ERROR,
  signupCodeMatches,
} from './signup-code';
import { currentInvitationMessage, markInvitationEmailed } from './team/invitation-context';
import { renderInvitationEmail } from './team/invitation-email';
import { INVITATION_TTL_SECONDS } from './team/invitation-roles';
import { isPhoneEmail } from './team/phone-identity';
import { WORKSPACE_LIMIT } from './workspace-limits';

/**
 * Server-side better-auth instance — Cortex SaaS edition.
 *
 * Auth surface:
 * - Email + password with verification and password reset (open signup —
 *   optionally restricted via ALLOWED_EMAIL_DOMAIN for private deployments).
 * - Google SSO (also provisions the Google toolbelt scopes in one shot).
 * - Organizations: multi-tenant workspaces with roles + email invitations.
 * - Admin: platform-level user management (ban, impersonate, list sessions).
 * - Two-factor: TOTP + backup codes.
 *
 * Notes on configuration (against better-auth v1.6.x):
 *
 * - `database` accepts a raw `pg.Pool` (or other PostgresPool); better-auth
 *   wraps it in a Kysely `PostgresDialect` internally. There is no top-level
 *   `tablePrefix` — tables are renamed individually via `<model>.modelName`
 *   (and per-plugin `schema` maps for plugin tables).
 *
 * - `databaseHooks` is at the top level. The user-create `after` hook syncs
 *   the better-auth user into `public.users` (linking by email). The `before`
 *   hook enforces ALLOWED_EMAIL_DOMAIN only when that env var is set.
 *
 * The Pool is constructed eagerly at module load, but `new Pool()` does NOT
 * open any connections — they're lazily established on first `.query()`.
 * The placeholder connection string is therefore safe at build time: imports
 * don't crash even when `SUPABASE_DB_URL` is unset. At runtime, env vars
 * must be set or any auth call will fail with a connection error.
 */

const connectionString =
  process.env.SUPABASE_DB_URL ?? 'postgresql://placeholder:placeholder@localhost:5432/placeholder';

// Serverless discipline: every lambda instance gets its own Pool, so the pool
// must stay tiny or Supabase's pooler client limit is exhausted as instances
// scale out (EMAXCONNSESSION). Pair with the TRANSACTION pooler (port 6543),
// which multiplexes many clients over few backend connections.
//
// ssl.rejectUnauthorized=false: Supabase's pooler presents a cert signed by
// Supabase's own CA, which Node doesn't trust out of the box ("self-signed
// certificate in certificate chain"). Disabling verification HERE is scoped
// to this one DB connection — never set NODE_TLS_REJECT_UNAUTHORIZED=0,
// which kills TLS verification for every outbound request in the process.
// pg-connection-string treats sslmode=require as verify-full and its parsed
// ssl config wins over the explicit `ssl` option — so strip sslmode from the
// URL and pass the ssl object ourselves. Deterministic, no precedence games.
const isRemoteDb = /sslmode=/.test(connectionString);
const cleanConnectionString = connectionString
  .replace(/[?&]sslmode=[^&]*/g, (m) => (m.startsWith('?') ? '?' : ''))
  .replace(/\?&/, '?')
  .replace(/\?$/, '');

// Exported so the workspace helpers in lib/organization.ts write through the
// same connection better-auth owns, rather than opening a second pool.
export const pool = new Pool({
  connectionString: cleanConnectionString,
  ...(isRemoteDb ? { ssl: { rejectUnauthorized: false } } : {}),
  max: 2,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
});

// Runtime guard: refuse to serve requests in production with the placeholder
// secret. Skipped during `next build` (phase-production-build) so that page
// data collection doesn't fail when secrets aren't injected into the build
// environment — they only need to be present at runtime.
const PLACEHOLDER_SECRET = 'build-time-placeholder-do-not-use-at-runtime';
const resolvedSecret = process.env.BETTER_AUTH_SECRET ?? PLACEHOLDER_SECRET;
if (
  process.env.NODE_ENV === 'production' &&
  process.env.NEXT_PHASE !== 'phase-production-build' &&
  resolvedSecret === PLACEHOLDER_SECRET
) {
  throw new Error('BETTER_AUTH_SECRET must be set in production');
}

export const baseURL =
  process.env.BETTER_AUTH_URL ?? process.env.APP_BASE_URL ?? 'http://localhost:3000';

/**
 * Every Google scope the agent tools use. Requested at SSO login so one
 * sign-in provisions the whole toolbelt — no separate "Connect Google" step.
 * Mirror of the requiredScopes declared across packages/agent-tools.
 */
const GOOGLE_TOOL_SCOPES = [
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.compose',
  'https://www.googleapis.com/auth/calendar.readonly',
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/spreadsheets.readonly',
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/contacts.readonly',
  'https://www.googleapis.com/auth/directory.readonly',
  // Google Meet REST API v2 — conference records, participants, transcripts and
  // transcript entries (meetings.*). Read-only covers all four; the narrower
  // meetings.space.created only reaches spaces our own app created, which would
  // exclude every meeting booked from Google Calendar, so it is not requested.
  'https://www.googleapis.com/auth/meetings.space.readonly',
];

/**
 * Copy the Google OAuth tokens better-auth just stored (ba_account) into
 * public.integrations (encrypted), which is where the agent tools read from.
 * Best-effort: a sync failure must never break login.
 */
async function syncGoogleIntegration(account: {
  providerId: string;
  userId: string;
  accessToken?: string | null;
  refreshToken?: string | null;
  accessTokenExpiresAt?: Date | null;
  scope?: string | null;
}): Promise<void> {
  if (account.providerId !== 'google' || !account.accessToken) return;
  try {
    // Account hooks run before the first authenticated page request. Provision
    // the personal tenant here as well, otherwise a first Google sign-in has no
    // directory row yet and silently loses this token sync until the next login.
    // The dynamic import avoids the auth <-> organization module cycle at load
    // time; the helper itself is deterministic and safe under concurrent hooks.
    const identity = await pool.query<{ email: string; name: string | null }>(
      'select email, name from public.ba_user where id = $1',
      [account.userId],
    );
    const baUser = identity.rows[0];
    if (!baUser) return;
    const { ensurePersonalWorkspace } = await import('./organization');
    const personal = await ensurePersonalWorkspace(account.userId, baUser.name, baUser.email);

    // `public.users` is the tenant-local identity used by integrations. It is
    // deliberately created only in the personal tenant: Google consent at
    // sign-in must never grant the same tokens to companies the person happens
    // to belong to.
    await pool.query(
      `insert into public.users (organization_id, email, name, role)
       values ($1, $2, $3, 'org_admin'::public.user_role)
       on conflict do nothing`,
      [personal.id, baUser.email, baUser.name],
    );

    const { rows } = await pool.query(
      `select u.id
         from public.ba_user b
         join public.ba_organization o
           on o.personal_owner_user_id = b.id and o.kind = 'personal'
         join public.users u
           on u.organization_id = o.id and lower(u.email) = lower(b.email)
        where b.id = $1`,
      [account.userId],
    );
    const userId = rows[0]?.id as string | undefined;
    if (!userId) return;

    const scopes = (account.scope ?? '').split(/[\s,]+/).filter(Boolean);
    const expiresAt = account.accessTokenExpiresAt
      ? new Date(account.accessTokenExpiresAt).toISOString()
      : null;

    // Google only re-issues the refresh token on full consent; keep the
    // stored one when the new login didn't include it.
    //
    // Desde la 0252 una persona puede tener varias cuentas de Google, así que ya
    // no hay un «on conflict (user_id, provider)»: se actualiza la fila de la
    // cuenta con la que se inició sesión (mismo correo), o la principal si esa
    // fila aún no guarda su correo; si no hay ninguna, se crea como principal.
    const existing = await pool.query<{
      id: string;
      account_email: string | null;
      is_primary: boolean;
    }>(
      `select id, account_email, is_primary
         from public.integrations
        where user_id = $1 and provider = 'google'
        order by created_at asc`,
      [userId],
    );
    const email = baUser.email.trim().toLowerCase();
    const target =
      existing.rows.find((r) => (r.account_email ?? '').toLowerCase() === email) ??
      (existing.rows.length === 0
        ? undefined
        : existing.rows.find((r) => r.is_primary && !r.account_email));
    const accessEnc = encryptToken(account.accessToken);
    const refreshEnc = account.refreshToken ? encryptToken(account.refreshToken) : null;
    if (target) {
      await pool.query(
        `update public.integrations set
           access_token_enc  = $2,
           refresh_token_enc = coalesce($3, refresh_token_enc),
           scopes            = $4,
           expires_at        = $5,
           account_email     = coalesce(account_email, $6),
           updated_at        = now()
         where id = $1`,
        [target.id, accessEnc, refreshEnc, scopes, expiresAt, baUser.email],
      );
    } else {
      await pool.query(
        `insert into public.integrations
           (user_id, provider, access_token_enc, refresh_token_enc, scopes, expires_at,
            account_email, is_primary, meet_import, updated_at)
         values ($1, 'google', $2, $3, $4, $5, $6, $7, $7, now())`,
        [
          userId,
          accessEnc,
          refreshEnc,
          scopes,
          expiresAt,
          baUser.email,
          !existing.rows.some((r) => r.is_primary),
        ],
      );
    }
  } catch (err) {
    console.error('[auth] google integration sync failed', err);
  }
}

/**
 * ¿Puede esta dirección crear una cuenta?
 *
 * ===========================================================================
 * LAS TRES PUERTAS, EN ESTE ORDEN
 * ===========================================================================
 *   1. SIN `SIGNUP_INVITE_CODE` NO HAY PUERTA. El registro sigue abierto, que es
 *      como se despliega hoy y como tiene que seguir funcionando en local y en
 *      los despliegues que no quieran esto. Una guarda nueva que rompe todas las
 *      instalaciones existentes no es una guarda, es una avería.
 *
 *   2. QUIEN YA FUE INVITADO NO NECESITA CÓDIGO, y esta excepción es la mitad de
 *      la funcionalidad. Una invitación de `ba_invitation` es estrictamente más
 *      fuerte que el código: nombra a la persona, nombra el espacio, la firmó
 *      alguien con permiso y caduca a los siete días. Exigirle además el código
 *      compartido rompería el flujo entero de «invita a tu equipo» — que es
 *      justo lo que se acaba de construir — y obligaría a quien invita a mandar
 *      dos cosas por dos canales para que entre una persona.
 *
 *      Se comprueba en minúsculas contra `lower(email)`, que es como está el
 *      índice de la 0052, y sólo cuentan las que siguen pendientes y sin vencer:
 *      una invitación rechazada o caducada no puede seguir abriendo la puerta.
 *
 *   3. EL CÓDIGO. Viaja en una cookie porque el registro con Google se va a otro
 *      dominio y vuelve; ver signup-code.ts.
 *
 * ===========================================================================
 * SI NO SE PUEDE LEER LA COOKIE, SE CIERRA
 * ===========================================================================
 * `cookies()` sólo funciona dentro del alcance de una petición. Si algún día
 * este gancho corriera fuera de él, la respuesta correcta es NEGAR: una puerta
 * que se abre sola cuando su mecanismo falla no es una puerta. El costo de
 * equivocarse en esta dirección es que alguien no se puede registrar y escribe;
 * en la otra, es que se registra cualquiera y nadie escribe.
 *
 * El código nunca se registra en el diario, ni siquiera truncado.
 */
async function assertMaySignUp(email: string): Promise<void> {
  // SIGNUP_MODE (0187, lib/billing/config.ts). 'open' no tiene puerta: la
  // empresa nace en prueba. 'invite' es exactamente lo de siempre: sin código
  // compartido configurado, tampoco hay puerta. 'request' SIEMPRE tiene puerta,
  // aunque no haya código compartido: el código es el personal que salió en el
  // correo de aprobación.
  const mode = signupMode();
  if (mode === 'open') return;
  const expected = (process.env.SIGNUP_INVITE_CODE ?? '').trim();
  if (mode === 'invite' && !expected) return;
  const refusal = mode === 'request' ? SIGNUP_CODE_REQUEST_ERROR : SIGNUP_CODE_ERROR;

  const address = email.trim().toLowerCase();
  try {
    const { rows } = await pool.query<{ one: number }>(
      `select 1 as one
         from public.ba_invitation
        where lower(email) = $1
          and status = 'pending'
          and "expiresAt" > now()
        limit 1`,
      [address],
    );
    if (rows.length > 0) return;
  } catch (err) {
    // Una invitación que no se pudo comprobar no abre la puerta, pero tampoco
    // debe ocultar el motivo real: se anota y se sigue al código.
    console.error('[auth] no se pudo comprobar la invitación pendiente', err);
  }

  const { cookies } = await import('next/headers');
  let given: string | null = null;
  try {
    given = (await cookies()).get(SIGNUP_CODE_COOKIE)?.value ?? null;
  } catch {
    throw new Error(refusal);
  }

  if (expected && signupCodeMatches(given, expected)) return;

  // 4. EL CÓDIGO PERSONAL de una solicitud aprobada en /overview/access. Un
  //    solo uso: el gancho `after` lo marca usado. Import dinámico por el mismo
  //    ciclo auth <-> pool que evita `ensurePersonalWorkspace`.
  try {
    const { accessCodeIsValid } = await import('./billing/access-requests');
    if (await accessCodeIsValid(given)) return;
  } catch (err) {
    console.error('[auth] no se pudo comprobar el código de acceso', err);
  }
  throw new Error(refusal);
}

/** Marca usado el código personal con el que se creó la cuenta. Nunca lanza. */
async function consumeAccessCode(userId: string): Promise<void> {
  try {
    const { cookies } = await import('next/headers');
    const given = (await cookies()).get(SIGNUP_CODE_COOKIE)?.value ?? null;
    if (!given) return;
    const { markAccessCodeUsed } = await import('./billing/access-requests');
    await markAccessCodeUsed(given, userId);
  } catch (err) {
    console.error('[auth] no se pudo marcar el código de acceso como usado', err);
  }
}

const COMPANY_SSO_MESSAGE =
  'Tu empresa pide entrar con su cuenta corporativa. Usa «Entrar con la cuenta de mi empresa».';

/** ¿El dominio de este correo exige entrar por el proveedor de su empresa? */
export async function companySsoRequired(email: string): Promise<boolean> {
  const domain = email.trim().toLowerCase().split('@')[1];
  if (!domain) return false;
  try {
    const { rows } = await pool.query(
      `select 1 from public.ba_sso_provider
        where require_sso and "domainVerified"
          and $1 = any(string_to_array(lower(replace(domain, ' ', '')), ','))
        limit 1`,
      [domain],
    );
    return rows.length > 0;
  } catch (err) {
    // Sin la tabla (migración pendiente) no se bloquea a nadie.
    console.error('[auth] no se pudo revisar el inicio de sesión de la empresa', err);
    return false;
  }
}

/** ¿Hay un proveedor de empresa con este dominio ya verificado por DNS? */
async function companyDomainVerified(email: string): Promise<boolean> {
  const domain = email.trim().toLowerCase().split('@')[1];
  if (!domain) return false;
  const { rows } = await pool.query(
    `select 1 from public.ba_sso_provider
      where "domainVerified" and "organizationId" is not null
        and $1 = any(string_to_array(lower(replace(domain, ' ', '')), ','))
      limit 1`,
    [domain],
  );
  return rows.length > 0;
}

/** SCIM con la tabla ba_scim_provider (el plugin no deja nombrarla) y sólo para empresas. */
function scimPlugin() {
  const plugin = scim({
    storeSCIMToken: 'hashed',
    // Si la persona ya es miembro de la empresa, el directorio la toma; nunca enlaza a un extraño.
    linkExistingUsers: { requireExistingOrgMembership: true },
    canGenerateToken: ({ organizationId }) => Boolean(organizationId),
  });
  (plugin.schema as { scimProvider: { modelName?: string } }).scimProvider.modelName =
    'ba_scim_provider';
  return plugin;
}

export const auth = betterAuth({
  appName: 'Cortex',
  database: pool,
  baseURL,
  // Fallback only used at build/import time when env is unset; real signing
  // requires BETTER_AUTH_SECRET to be set at runtime (enforced above).
  secret: resolvedSecret,
  socialProviders: {
    google: {
      clientId: process.env.GOOGLE_CLIENT_ID ?? '',
      clientSecret: process.env.GOOGLE_CLIENT_SECRET ?? '',
      accessType: 'offline',
      prompt: 'select_account consent',
      scope: GOOGLE_TOOL_SCOPES,
    },
  },
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 10,
    // Reset links land in the inbox (Resend) or in the server log when no
    // email provider is configured (local dev) — see lib/email.ts.
    sendResetPassword: async ({ user, url }) => {
      const result = await sendEmail({
        to: user.email,
        subject: 'Reset your Cortex password',
        text: `Hi ${user.name || 'there'},\n\nReset your Cortex password using this link (valid for 1 hour):\n\n${url}\n\nIf you didn't request this, you can safely ignore this email.`,
      });
      if (!result.sent) console.info(`[auth:dev] password reset link for ${user.email}: ${url}`);
    },
  },
  emailVerification: {
    // Only ask people to verify when a verification email can actually reach
    // them. Without RESEND_API_KEY the link is written to the server log, which
    // nobody signing up can read — so demanding verification locks every new
    // account out of the product it just created. Configure Resend and this
    // turns itself back on.
    sendOnSignUp: Boolean(process.env.RESEND_API_KEY),
    autoSignInAfterVerification: true,
    sendVerificationEmail: async ({ user, url }) => {
      const result = await sendEmail({
        to: user.email,
        subject: 'Verify your Cortex account',
        text: `Hi ${user.name || 'there'},\n\nConfirm your email address to activate your Cortex account:\n\n${url}\n\nIf you didn't sign up, you can safely ignore this email.`,
      });
      if (!result.sent) console.info(`[auth:dev] verification link for ${user.email}: ${url}`);
    },
  },
  session: {
    modelName: 'ba_session',
    expiresIn: 60 * 60 * 24 * 30, // 30 days
    updateAge: 60 * 60 * 24, // roll the expiry at most once a day
    // Short-lived signed cookie cache: cuts a DB round-trip from every
    // authenticated request without meaningfully extending revocation lag.
    cookieCache: { enabled: true, maxAge: 5 * 60 },
  },
  rateLimit: {
    // On by default in production; explicit so the limits are documented.
    window: 60,
    max: 100,
  },
  // Map default model names onto our prefixed tables.
  user: { modelName: 'ba_user' },
  account: { modelName: 'ba_account' },
  verification: { modelName: 'ba_verification' },
  plugins: [
    // Multi-tenant workspaces: each customer gets an organization; members
    // carry owner/admin/member roles; invitations go out by email.
    organization({
      schema: {
        organization: { modelName: 'ba_organization' },
        member: { modelName: 'ba_member' },
        invitation: { modelName: 'ba_invitation' },
      },
      // Count only companies this identity owns. Its mandatory personal tenant
      // and companies where it is an employee must never consume founder slots.
      organizationLimit: async (user) => {
        const { rows } = await pool.query<{ count: string }>(
          `select count(*)::text as count
             from public.ba_member m
             join public.ba_organization o on o.id = m."organizationId"
            where m."userId" = $1 and m.role = 'owner' and o.kind = 'company'`,
          [user.id],
        );
        return Number(rows[0]?.count ?? 0) >= WORKSPACE_LIMIT;
      },
      membershipLimit: 100,
      // Siete días (antes 48 h): una invitación casi siempre cae en un buzón que
      // se abre el lunes. Cada reenvío renueva el plazo completo.
      invitationExpiresIn: INVITATION_TTL_SECONDS,
      sendInvitationEmail: async (data) => {
        const inviteUrl = `${baseURL}/accept-invitation/${data.id}`;
        // Invitado por WhatsApp (0265): su «correo» es sintético y no existe.
        // No se manda nada; el enlace lo comparte quien invita desde su WhatsApp.
        if (isPhoneEmail(data.email)) {
          markInvitationEmailed(false);
          return;
        }
        // En español y con marca (lib/team/invitation-email.ts). El mensaje
        // personal llega por el contexto asíncrono porque este gancho corre
        // antes de que exista el id al que se guardaría; ver invitation-context.
        const mail = renderInvitationEmail({
          inviterName: data.inviter.user.name || data.inviter.user.email,
          organizationName: data.organization.name,
          role: data.role,
          url: inviteUrl,
          expiresAt: data.invitation?.expiresAt,
          message: currentInvitationMessage(),
        });
        const result = await sendEmail({
          to: data.email,
          subject: mail.subject,
          text: mail.text,
          html: mail.html,
        });
        markInvitationEmailed(result.sent);
        if (!result.sent)
          console.info(`[auth:dev] invitation link for ${data.email}: ${inviteUrl}`);
      },
    }),
    // Platform-level administration: list/ban users, revoke sessions,
    // impersonate for support. The first user to sign up is promoted to
    // platform admin by the user-create hook below.
    admin({ defaultRole: 'user' }),
    // TOTP two-factor with backup codes. Enrollment and challenge flows are
    // driven from the client via authClient.twoFactor.*.
    twoFactor({
      issuer: 'Cortex',
      schema: { twoFactor: { modelName: 'ba_two_factor' } },
    }),
    // Inicio de sesión de la empresa (OIDC o SAML: Microsoft Entra, Okta, Google
    // Workspace…). Siempre de una empresa (el gancho `before` exige organizationId)
    // y sólo entra quien tenga un correo de un dominio que la empresa probó con DNS.
    sso({
      modelName: 'ba_sso_provider',
      domainVerification: { enabled: true, tokenPrefix: 'cortex-verificacion' },
      organizationProvisioning: { defaultRole: 'member' },
      providersLimit: 5,
    }),
    // Altas y bajas automáticas desde el directorio de la empresa. El token se
    // guarda con hash; una baja borra el ba_member y 0138 le quita los accesos.
    scimPlugin(),
  ],
  hooks: {
    // Cambió la contraseña temporal por una suya: deja de estar pendiente.
    after: createAuthMiddleware(async (ctx) => {
      if (ctx.path !== '/change-password') return;
      const returned = ctx.context.returned as { user?: { id?: string } } | Error | undefined;
      const userId =
        returned && !(returned instanceof Error) ? returned.user?.id : ctx.context.session?.user.id;
      if (!userId || returned instanceof Error) return;
      const { clearTempPassword } = await import('./team/temp-password');
      await clearTempPassword(userId).catch((err) =>
        console.error('[auth] no se pudo cerrar la contraseña temporal', err),
      );
    }),
    before: createAuthMiddleware(async (ctx) => {
      // Un proveedor de identidad siempre pertenece a una empresa: nunca uno personal.
      if (ctx.path === '/sso/register') {
        const body = (ctx.body ?? {}) as { organizationId?: unknown };
        if (typeof body.organizationId !== 'string' || !body.organizationId)
          throw new APIError('FORBIDDEN', {
            message: 'El inicio de sesión de la empresa se configura desde la empresa.',
          });
      }
      // «Sólo con la cuenta de la empresa»: ni contraseña ni código para ese dominio.
      if (ctx.path === '/sign-in/email' || ctx.path === '/sign-up/email') {
        const email = String((ctx.body as { email?: unknown } | undefined)?.email ?? '');
        if (await companySsoRequired(email))
          throw new APIError('FORBIDDEN', { message: COMPANY_SSO_MESSAGE });
        if (ctx.path === '/sign-in/email') {
          const { tempPasswordExpired } = await import('./team/temp-password');
          if (await tempPasswordExpired(email))
            throw new APIError('FORBIDDEN', {
              message:
                'Tu contraseña temporal venció. Pídele a quien te invitó una nueva, o usa «¿Olvidaste tu contraseña?».',
            });
        }
      }
    }),
  },
  databaseHooks: {
    session: {
      create: {
        // Lo mismo para Google y cualquier otra entrada: si el dominio exige la
        // cuenta de la empresa, sólo el proveedor de la empresa abre sesión.
        before: async (session, ctx) => {
          const path = ctx?.path ?? '';
          if (path.startsWith('/sso/') || path.startsWith('/admin/')) return { data: session };
          const { rows } = await pool.query<{ email: string }>(
            'select email from public.ba_user where id = $1',
            [session.userId],
          );
          if (await companySsoRequired(rows[0]?.email ?? ''))
            throw new APIError('FORBIDDEN', { message: COMPANY_SSO_MESSAGE });
          return { data: session };
        },
      },
    },
    user: {
      create: {
        before: async (user, ctx) => {
          // SaaS default: open signup. Setting ALLOWED_EMAIL_DOMAIN turns a
          // deployment back into a single-company instance.
          const allowed = (process.env.ALLOWED_EMAIL_DOMAIN ?? '').trim().toLowerCase();
          if (allowed) {
            const domain = user.email.split('@')[1]?.toLowerCase();
            if (!domain || domain !== allowed) {
              throw new Error(`Only @${allowed} accounts are allowed`);
            }
          }
          // Quien llega por la cuenta de su empresa (SSO con dominio verificado) o lo
          // crea el directorio de la empresa (SCIM, con su token) ya viene avalado
          // por esa empresa: no necesita código de invitación.
          const path = ctx?.path ?? '';
          const companyVouched =
            path.startsWith('/scim/') ||
            (path.startsWith('/sso/') && (await companyDomainVerified(user.email)));
          if (!companyVouched) await assertMaySignUp(user.email);
          return { data: user };
        },
        after: async (user) => {
          /**
           * AQUÍ HABÍA UN INSERT EN `public.users` QUE SÓLO PODÍA FALLAR, Y SE
           * LLEVABA POR DELANTE EL REGISTRO ENTERO.
           *
           * =====================================================================
           * LO QUE PASABA, MEDIDO
           * =====================================================================
           * Decía `on conflict (email)`, y ese único global lo BORRÓ la migración
           * 0064 para que dos empresas puedan tener cada una su ana@acme.com; lo
           * reemplazó por `(organization_id, lower(email))`. Contra la base real:
           *
           *     ERROR: there is no unique or exclusion constraint matching
           *            the ON CONFLICT specification
           *
           * Y aunque ese `on conflict` se arreglara, la sentencia tampoco pasaba
           * `organization_id`, que la misma 0064 dejó `not null`. Dos fallos en
           * una consulta, los dos desde 2024.
           *
           * El efecto era el peor posible de leer: la cuenta SÍ se crea —el
           * gancho revienta después—, así que quien se registraba veía un 500,
           * creía que no había funcionado, y en realidad ya podía entrar por
           * /login. Nadie descubre eso solo.
           *
           * =====================================================================
           * POR QUÉ SE BORRA EN VEZ DE ARREGLARSE
           * =====================================================================
           * Porque el trabajo ya está hecho, y mejor, en otro sitio:
           * `lib/session.ts` crea la fila en la primera petición autenticada, con
           * la organización YA RESUELTA —que aquí todavía no existe— y con el rol
           * derivado de la membresía del espacio en vez de «¿es el primero de la
           * tabla?». Su propio comentario explica por qué aquella regla estaba
           * mal: con registro abierto convertía al primero en administrador y a
           * todos los demás en miembros permanentes de espacios que son suyos.
           *
           * Y aguanta la carrera: una cuenta recién creada dispara varias
           * peticiones a la vez, el índice único deja pasar un solo INSERT y las
           * demás leen lo que escribió la ganadora.
           */
          await consumeAccessCode(user.id);
          // First account on a fresh deployment becomes the platform admin
          // (better-auth admin plugin role, distinct from public.users.role).
          await pool.query(
            `update public.ba_user set role = 'admin'
             where id = $1
               and not exists (
                 select 1 from public.ba_user where role = 'admin' and id <> $1
               )`,
            [user.id],
          );
        },
      },
    },
    // Token sync: fires on first Google login (create) and every re-login
    // (update), keeping public.integrations fresh for the agent tools.
    account: {
      create: {
        after: async (account) => {
          await syncGoogleIntegration(account as Parameters<typeof syncGoogleIntegration>[0]);
        },
      },
      update: {
        after: async (account) => {
          await syncGoogleIntegration(account as Parameters<typeof syncGoogleIntegration>[0]);
        },
      },
    },
  },
});
