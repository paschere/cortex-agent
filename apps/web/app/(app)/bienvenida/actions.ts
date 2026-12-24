'use server';

import { requireSession } from '@/lib/session';
import { getOrgScopedClient } from '@/lib/supabase/service';
import { normalizePhone } from '@cortex/agent-tools';
import { revalidatePath } from 'next/cache';

/**
 * «Este es mi número»: la persona deja SU número para que un administrador lo
 * vincule (0263). Sólo el suyo —el `user_id` sale de la sesión, nunca del
 * formulario— y pedir no da ningún acceso: vincular sigue siendo de un
 * administrador, en Personas.
 */
export async function requestWhatsappLinkAction(input: {
  phone: string;
}): Promise<{ ok: true; phone: string } | { ok: false; error: string }> {
  const user = await requireSession();
  const phone = normalizePhone(String(input?.phone ?? '').slice(0, 40));
  if (!phone)
    return {
      ok: false,
      error: 'Ese número no se entiende. Escríbelo con indicativo, por ejemplo +57 300 111 2233.',
    };
  const db = getOrgScopedClient(user.organization.id);
  const { error } = await db
    .from('whatsapp_link_requests')
    .upsert(
      { user_id: user.id, phone_e164: phone, requested_at: new Date().toISOString() },
      { onConflict: 'organization_id,user_id' },
    );
  if (error) return { ok: false, error: 'No se pudo guardar. Inténtalo otra vez.' };
  revalidatePath('/bienvenida');
  revalidatePath('/admin/users');
  return { ok: true, phone };
}

/** Quitar la solicitud (se equivocó de número). */
export async function cancelWhatsappLinkRequestAction(): Promise<{ ok: boolean }> {
  const user = await requireSession();
  const db = getOrgScopedClient(user.organization.id);
  const { error } = await db.from('whatsapp_link_requests').delete().eq('user_id', user.id);
  revalidatePath('/bienvenida');
  return { ok: !error };
}
