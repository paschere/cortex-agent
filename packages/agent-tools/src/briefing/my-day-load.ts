import type { SupabaseClient } from '@supabase/supabase-js';
import { readCatchup } from '../accounting/catchup/read';
import { describePendingCall } from '../approvals/summary';
import { listCommitments } from '../commitments/store';
import { addDays } from '../format/display';
import { moneyAtRisk } from '../payments/risk';
import { listWorkItems } from '../work/store';
import type { BriefingData } from './load';
import { type JobFunction, type MyDayInput, isJobFunction } from './my-day';

/**
 * LO QUE SE LEE PARA «MI DÍA» DE UNA PERSONA (0261).
 *
 * Cada lectura va aislada: una fuente que falla no tumba el resumen, sólo se
 * calla esa frase. La plata de la empresa (cartera y contabilidad al día) sólo
 * se lee si quien llama dice que esta persona la puede ver — eso lo decide su
 * rol (dueño o administrador), nunca su función.
 */

export const MEMBER_JOB_FUNCTIONS_TABLE = 'member_job_functions';

/** Cuántos días hacia adelante cuenta un compromiso como «de estos días». */
const COMMITMENT_HORIZON_DAYS = 2;

export async function readJobFunction(
  db: SupabaseClient,
  userId: string,
): Promise<JobFunction | null> {
  const { data, error } = await db
    .from(MEMBER_JOB_FUNCTIONS_TABLE)
    .select('job_function')
    .eq('user_id', userId)
    .maybeSingle();
  if (error || !data) return null;
  const f = (data as { job_function?: unknown }).job_function;
  return isJobFunction(f) ? f : null;
}

/** Todas las funciones de la empresa, para la lista del administrador. */
export async function listJobFunctions(db: SupabaseClient): Promise<Map<string, JobFunction>> {
  const { data, error } = await db.from(MEMBER_JOB_FUNCTIONS_TABLE).select('user_id, job_function');
  const out = new Map<string, JobFunction>();
  if (error) return out;
  for (const r of (data ?? []) as Array<{ user_id: string; job_function: unknown }>)
    if (isJobFunction(r.job_function)) out.set(r.user_id, r.job_function);
  return out;
}

/** Poner (o quitar, con null) la función de una persona. */
export async function setJobFunction(
  db: SupabaseClient,
  input: { userId: string; jobFunction: JobFunction | null; setBy: string },
): Promise<void> {
  if (input.jobFunction === null) {
    const { error } = await db
      .from(MEMBER_JOB_FUNCTIONS_TABLE)
      .delete()
      .eq('user_id', input.userId);
    if (error) throw error;
    return;
  }
  if (!isJobFunction(input.jobFunction)) throw new Error('Función desconocida.');
  const { error } = await db.from(MEMBER_JOB_FUNCTIONS_TABLE).upsert(
    {
      user_id: input.userId,
      job_function: input.jobFunction,
      set_by: input.setBy,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'organization_id,user_id' },
  );
  if (error) throw error;
}

async function quiet<T>(fn: () => Promise<T>): Promise<T | undefined> {
  try {
    return await fn();
  } catch {
    return undefined;
  }
}

export async function loadMyDayInput(
  db: SupabaseClient,
  opts: {
    userId: string;
    today: string;
    firstName: string | null;
    seesCompanyMoney: boolean;
    now?: Date;
  },
): Promise<MyDayInput> {
  const { userId, today } = opts;
  const nowIso = (opts.now ?? new Date()).toISOString();
  const [jobFunction, work, commitments, approvals] = await Promise.all([
    readJobFunction(db, userId).catch(() => null),
    quiet(() => listWorkItems(db, { assigneeIds: [userId], status: 'open', limit: 500 })),
    quiet(() =>
      listCommitments(db, {
        ownerUserId: userId,
        states: ['overdue', 'due_soon'],
        today,
        dueBefore: addDays(today, COMMITMENT_HORIZON_DAYS),
        limit: 100,
      }),
    ),
    quiet(async () => {
      const { data, error } = await db
        .from('mcp_pending_actions')
        .select('tool_id, input, staged_via')
        .eq('user_id', userId)
        .is('decision', null)
        .gt('expires_at', nowIso)
        .limit(25);
      if (error) throw error;
      return ((data ?? []) as Array<{ tool_id: string; input: unknown; staged_via: string | null }>)
        .filter((r) => r.staged_via !== 'activation')
        .map((r) => describePendingCall(r.tool_id, r.input));
    }),
  ]);

  const wantsMoney =
    opts.seesCompanyMoney && (jobFunction === 'contable' || jobFunction === 'comercial');
  const [risk, catchup] = await Promise.all([
    wantsMoney ? quiet(() => moneyAtRisk(db, { today })) : Promise.resolve(undefined),
    opts.seesCompanyMoney && jobFunction === 'contable'
      ? quiet(() => readCatchup(db, { today }))
      : Promise.resolve(undefined),
  ]);

  return {
    today,
    firstName: opts.firstName,
    jobFunction,
    work: (work?.items ?? []).map((w) => ({
      title: w.title,
      dueOn: w.dueAt ? w.dueAt.slice(0, 10) : null,
    })),
    commitments: (commitments ?? []).map((c) => ({
      title: c.title,
      dueOn: c.due_on,
      counterparty: c.counterparty,
    })),
    approvals: approvals ?? [],
    seesCompanyMoney: opts.seesCompanyMoney,
    ...(risk
      ? {
          receivables: {
            overdueAmount: risk.cop.receivablesOverdue,
            invoices: risk.cop.overdueInvoices,
            top: risk.topInvoices[0]
              ? {
                  who: risk.topInvoices[0].counterparty,
                  amount: risk.topInvoices[0].balance,
                  daysOverdue: risk.topInvoices[0].daysOverdue,
                }
              : null,
          },
        }
      : {}),
    ...(catchup
      ? {
          catchup: {
            steps: catchup.plan.steps.length,
            first: catchup.plan.steps[0]?.title ?? null,
          },
        }
      : {}),
  };
}

/**
 * «Mi día» de quien NO administra, armado con lo que el resumen de la mañana
 * ya leyó una vez para toda la empresa (load.ts): sin lecturas por persona.
 * Sólo lo suyo; la plata de la empresa nunca (no administra).
 */
export function myDayInputFromBriefing(
  data: BriefingData,
  person: { id: string; name: string },
  jobFunction: JobFunction | null,
): MyDayInput {
  return {
    today: data.today,
    firstName: person.name.trim().split(/\s+/)[0] || null,
    jobFunction,
    work: (data.workOverdue ?? [])
      .filter((w) => w.assigneeId === person.id)
      .map((w) => ({ title: w.title, dueOn: addDays(data.today, -Math.max(1, w.daysOverdue)) })),
    commitments: (data.commitments ?? [])
      .filter((c) => c.ownerUserId === person.id)
      .map((c) => ({ title: c.title, dueOn: c.dueOn, counterparty: c.counterparty })),
    approvals: [],
    seesCompanyMoney: false,
  };
}
