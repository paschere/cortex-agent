import type { JobEvent, JobStep } from '@/lib/jobs';

export interface GmailSweepMailbox {
  userId: string;
  organizationId: string;
  /**
   * La cuenta de Google que se barre (0257). Una persona puede tener varias
   * filas en `gmail_sync_state`, una por cuenta. Ausente = «la principal» (los
   * eventos de antes de la fase 2 y las personas que sólo piden tareas por correo).
   */
  integrationId?: string;
  /** Clave de la fila de estado: con varias filas por persona el cursor la necesita. */
  stateId?: string;
  /**
   * false = esta cuenta NO es la que atiende las tareas por correo de la
   * persona (eso pasa una vez por persona, con su principal). Ausente = sí.
   */
  intake?: boolean;
}

export interface GmailSweepPage {
  mailboxes: GmailSweepMailbox[];
  nextAfterUserId?: string;
  nextAfterStateId?: string;
}

/**
 * Construye una página durable del reparto. El cursor es (userId, stateId):
 * desde la fase 2 una persona tiene una fila por cuenta, así que paginar sólo
 * por `userId` partiría o se saltaría las filas de una misma persona. Una fila
 * pausada entre páginas deja de aparecer; una fila nueva anterior al cursor
 * espera al siguiente cron. Un cursor sin `afterStateId` (los eventos de antes)
 * se lee como «después de ese usuario».
 */
export async function buildGmailSweepPage(options: {
  afterUserId?: string;
  afterStateId?: string;
  pageSize: number;
  load: (
    afterUserId: string | undefined,
    limit: number,
    afterStateId?: string,
  ) => Promise<GmailSweepMailbox[]>;
}): Promise<GmailSweepPage> {
  const mailboxes = await options.load(options.afterUserId, options.pageSize, options.afterStateId);
  const last = mailboxes.at(-1);
  const more = mailboxes.length === options.pageSize && last;
  return {
    mailboxes,
    nextAfterUserId: more ? last.userId : undefined,
    nextAfterStateId: more ? last.stateId : undefined,
  };
}

/**
 * Quién atiende las tareas por correo de cada persona: su cuenta principal (o
 * una fila sin cuenta, de antes de la fase 2). Las demás cuentas de la misma
 * persona sólo barren su propio correo. Pura.
 */
export function intakeFlag(
  row: { userId: string; integrationId?: string | null },
  primaryByUser: Map<string, string>,
): boolean {
  if (!row.integrationId) return true;
  const primary = primaryByUser.get(row.userId);
  // Sin cuenta principal conocida no hay a quién culpar: se atiende desde aquí.
  return !primary || primary === row.integrationId;
}

export function gmailSweepEvents(page: GmailSweepPage): JobEvent[] {
  const events: JobEvent[] = page.mailboxes.map((mailbox) => ({
    name: 'gmail/sweep.user',
    data: {
      userId: mailbox.userId,
      organizationId: mailbox.organizationId,
      ...(mailbox.integrationId ? { integrationId: mailbox.integrationId } : {}),
      ...(mailbox.intake === false ? { intake: false } : {}),
    },
  }));
  if (page.nextAfterUserId) {
    events.push({
      name: 'gmail/sweep',
      data: {
        afterUserId: page.nextAfterUserId,
        ...(page.nextAfterStateId ? { afterStateId: page.nextAfterStateId } : {}),
      },
    });
  }
  return events;
}

export async function dispatchGmailSweepPage(step: JobStep, page: GmailSweepPage): Promise<void> {
  const events = gmailSweepEvents(page);
  if (events.length === 0) return;
  if (step.sendEventStrict) {
    await step.sendEventStrict('dispatch-mailbox-page', events);
    return;
  }
  await step.sendEvent('dispatch-mailbox-page', events);
}
