import { pool } from '@/lib/auth';
import { MAX_INVITES_PER_REQUEST } from '@/lib/team/invitation-input';
import { inviteEmails, teamBelongsToOrganization } from '@/lib/team/invite-flow';
import { requireInviter } from '@/lib/team/invite-guard';
import { invitePhone, phoneEmail, phoneOfEmail } from '@/lib/team/phone-identity';
import { JOB_FUNCTIONS } from '@cortex/agent-tools/src/briefing/my-day';
import { headers } from 'next/headers';
import { type NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';

/**
 * INVITAR POR WHATSAPP (0265), PARA QUIEN NO USA CORREO.
 *
 *   POST { people: [{ name, phone }], role?, jobFunction?, position?, teamId? }
 *
 * Por persona: la invitación de siempre (mismos asientos, mismo
 * `inviteEmails`) a un correo SINTÉTICO hecho del celular, siempre con
 * contraseña temporal —sin correo no hay otro camino para entrar—, y el
 * celular guardado para vincularlo a Cortex al aceptar. No se manda nada desde
 * aquí: la respuesta trae lo necesario para que quien invita lo comparta desde
 * SU WhatsApp. Nunca cofundador: eso pide re-autenticación y una persona que
 * ya tiene cuenta propia.
 */

const Body = z.object({
  people: z
    .array(
      z.object({
        name: z.string().trim().min(2, 'Escribe el nombre de cada persona.').max(80),
        phone: z.string().max(40),
      }),
    )
    .min(1, 'Agrega al menos una persona.')
    .max(MAX_INVITES_PER_REQUEST),
  role: z.enum(['member', 'admin']).default('member'),
  jobFunction: z.enum(JOB_FUNCTIONS).nullish(),
  position: z.string().max(80).optional(),
  teamId: z.string().max(64).nullish(),
  message: z.string().max(600).optional(),
});

export interface PhoneInviteResult {
  name: string;
  phone: string | null;
  status: string;
  message: string;
  id?: string | null;
  tempPassword?: string | null;
}

async function linkedElsewhere(phone: string, organizationId: string): Promise<boolean> {
  const { rows } = await pool.query<{ organization_id: string }>(
    'select organization_id from public.whatsapp_links where phone_e164 = $1 limit 1',
    [phone],
  );
  return rows.length > 0 && rows[0]?.organization_id !== organizationId;
}

export async function POST(req: NextRequest) {
  const gate = await requireInviter();
  if (!gate.ok) return gate.response;
  const { user, accountId } = gate;

  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success)
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? 'Revisa los datos.' },
      { status: 400 },
    );
  const body = parsed.data;
  if (body.teamId && !(await teamBelongsToOrganization(user.organization.id, body.teamId)))
    return NextResponse.json({ error: 'Ese equipo no es de este espacio.' }, { status: 400 });

  const results: PhoneInviteResult[] = [];
  const emails: string[] = [];
  const names: Record<string, string> = {};
  const phones: Record<string, string> = {};
  const seen = new Set<string>();
  for (const person of body.people) {
    const phone = invitePhone(person.phone);
    if (!phone) {
      results.push({
        name: person.name,
        phone: null,
        status: 'invalid',
        message:
          'Ese celular no se entiende. Escríbelo con indicativo, por ejemplo +57 300 111 2233.',
      });
      continue;
    }
    if (seen.has(phone)) continue;
    seen.add(phone);
    if (await linkedElsewhere(phone, user.organization.id)) {
      results.push({
        name: person.name,
        phone,
        status: 'failed',
        message: 'Ese número ya usa Cortex en otra empresa. Un número sólo puede estar en una.',
      });
      continue;
    }
    const email = phoneEmail(phone);
    emails.push(email);
    names[email] = person.name;
    phones[email] = phone;
  }

  if (emails.length) {
    const sent = await inviteEmails({
      organizationId: user.organization.id,
      emails,
      role: body.role,
      details: {
        message: body.message,
        position: body.position,
        teamId: body.teamId,
        jobFunction: body.jobFunction ?? null,
      },
      requestHeaders: await headers(),
      inviterAccountId: accountId,
      withPassword: true,
      names,
      phones,
    });
    for (const r of sent) {
      const phone = phoneOfEmail(r.email);
      results.push({
        name: names[r.email] ?? phone ?? r.email,
        phone,
        status: r.status,
        // El texto de «el correo no salió» no aplica: aquí nunca hay correo.
        message: r.status === 'sent' ? 'Lista para mandar por WhatsApp.' : r.message,
        id: r.id ?? null,
        tempPassword: r.tempPassword ?? null,
      });
    }
  }
  return NextResponse.json({ ok: true, results });
}
