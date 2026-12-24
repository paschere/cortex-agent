import 'server-only';
import { normalizePhone, readJobFunction } from '@cortex/agent-tools';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { MemberDayFacts, MemberWhatsapp } from './member-day';

/**
 * LO QUE EL PRIMER DÍA NECESITA SABER DE UNA PERSONA. Todo con el cliente del
 * espacio y todo aislado: una lectura que falla cuesta su paso, nunca la
 * pantalla.
 */

/** Ya abrió «Mi semana» (la tarjeta «Mi día» lo marca en este navegador). */
export const SAW_MY_DAY_COOKIE = 'cortex_saw_my_day';

const head = { count: 'exact' as const, head: true };

async function count(q: PromiseLike<{ count: number | null; error: unknown }>): Promise<number> {
  try {
    const r = await q;
    return r.error ? 0 : (r.count ?? 0);
  } catch {
    return 0;
  }
}

export interface MemberDayRead {
  facts: MemberDayFacts;
  /** El número de Cortex de la empresa (E.164 sin '+'), para el enlace de WhatsApp. */
  companyPhone: string | null;
  /** El número que la persona dejó pedido, si hay. */
  requestedPhone: string | null;
}

export async function readMemberDay(
  db: SupabaseClient,
  userId: string,
  opts: { sawMyDay: boolean },
): Promise<MemberDayRead> {
  const [jobFunction, linked, request, session, rows] = await Promise.all([
    readJobFunction(db, userId).catch(() => null),
    count(db.from('whatsapp_links').select('phone_e164', head).eq('user_id', userId)),
    db
      .from('whatsapp_link_requests')
      .select('phone_e164')
      .eq('user_id', userId)
      .maybeSingle()
      .then(
        (r) => (r.error ? null : ((r.data as { phone_e164: string } | null)?.phone_e164 ?? null)),
        () => null,
      ),
    db
      .from('whatsapp_sessions')
      .select('status, phone_number, dm_enabled')
      .maybeSingle()
      .then(
        (r) =>
          r.error
            ? null
            : (r.data as {
                status: string;
                phone_number: string | null;
                dm_enabled: boolean | null;
              } | null),
        () => null,
      ),
    count(db.from('tracker_rows').select('id', head).eq('created_by', userId)),
  ]);
  const companyWhatsapp = session?.status === 'connected' && session.dm_enabled !== false;
  const whatsapp: MemberWhatsapp = linked > 0 ? 'linked' : request ? 'requested' : 'none';
  return {
    facts: {
      jobFunction,
      whatsapp,
      companyWhatsapp,
      firstRecord: rows > 0,
      sawMyDay: opts.sawMyDay,
    },
    companyPhone: companyWhatsapp ? normalizePhone(session?.phone_number ?? null) : null,
    requestedPhone: request,
  };
}

export interface LinkRequestRow {
  userId: string;
  name: string;
  phone: string;
  requestedAt: string;
}

/** Para Personas: quién pidió vincular su número, sin los que ya quedaron vinculados. */
export async function listLinkRequests(db: SupabaseClient): Promise<LinkRequestRow[]> {
  const { data, error } = await db
    .from('whatsapp_link_requests')
    .select('user_id, phone_e164, requested_at')
    .order('requested_at', { ascending: false })
    .limit(50);
  if (error || !data?.length) return [];
  const rows = data as Array<{ user_id: string; phone_e164: string; requested_at: string }>;
  const ids = rows.map((r) => r.user_id);
  const [people, links] = await Promise.all([
    db.from('users').select('id, name, email').in('id', ids),
    db.from('whatsapp_links').select('user_id').in('user_id', ids),
  ]);
  const nameOf = new Map(
    ((people.data ?? []) as Array<{ id: string; name: string | null; email: string }>).map((p) => [
      p.id,
      p.name?.trim() || p.email,
    ]),
  );
  const linkedIds = new Set(
    ((links.data ?? []) as Array<{ user_id: string }>).map((l) => l.user_id),
  );
  return rows
    .filter((r) => nameOf.has(r.user_id) && !linkedIds.has(r.user_id))
    .map((r) => ({
      userId: r.user_id,
      name: nameOf.get(r.user_id) as string,
      phone: r.phone_e164,
      requestedAt: r.requested_at,
    }));
}
