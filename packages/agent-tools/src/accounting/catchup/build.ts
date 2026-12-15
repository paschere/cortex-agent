import { cop, dayWord, daysBetween, monthEnd, monthWord, plural } from './dates';
import type {
  CatchupDoneItem,
  CatchupInput,
  CatchupPlan,
  CatchupStep,
  CatchupStepKey,
} from './types';

/**
 * «PONER LA CONTABILIDAD AL DÍA» (puro).
 *
 * De lo que ya calculan el revisor, la cola de duplicados, el banco, el cierre,
 * el libro, por pagar y la sincronización, arma la lista ordenada de pasos para
 * dejar la contabilidad al día. El orden sigue lo que depende de qué:
 *
 *   1 traer lo último del programa  →  2 el banco (extractos, abonos sin factura)
 *   →  3 categorizar  →  4 duplicados  →  5 el revisor  →  6 soportes
 *   →  7 cuadrar contra el programa  →  8 cerrar cada mes.
 *
 * No decide nada ni escribe: cada paso dice qué hacer, dónde, y —si existe una
 * herramienta que lo haga— la acción directa.
 */

/** Pasados estos días sin sincronizar, el programa se considera atrasado. */
export const SYNC_STALE_DAYS = 2;
/** Un cuadre guardado de hace más de esto ya no cuenta como dato. */
export const CROSSCHECK_MAX_AGE_DAYS = 3;

const LABEL: Record<CatchupStepKey, string> = {
  sync: 'Programa contable sincronizado',
  bank_statements: 'Extractos del banco al día',
  bank_unmatched: 'Abonos del banco con su factura',
  uncategorized: 'Movimientos con categoría',
  duplicates: 'Sin posibles duplicados por resolver',
  review: 'Revisor contable sin hallazgos',
  unsupported: 'Facturas de proveedor con soporte',
  crosscheck: 'Totales cuadran con el programa',
  close: 'Meses cerrados',
};

export function previousMonth(today: string): string {
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7));
  return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
}

export function buildCatchup(input: CatchupInput): CatchupPlan {
  const { today } = input;
  const skip = new Set(input.skip ?? []);
  const steps: Omit<CatchupStep, 'order'>[] = [];
  const done: CatchupDoneItem[] = [];
  const unreadable: Array<{ key: CatchupStepKey; label: string }> = [];
  // Cuánto pesa cada comprobación en el porcentaje: una por área, una por mes en el cierre.
  let doneWeight = 0;
  let pendingWeight = 0;
  const ok = (key: CatchupStepKey, weight = 1) => {
    done.push({ key, label: LABEL[key] });
    doneWeight += weight;
  };
  const bad = (step: Omit<CatchupStep, 'order'>, weight = 1) => {
    steps.push(step);
    pendingWeight += weight;
  };
  const unknown = (key: CatchupStepKey) => unreadable.push({ key, label: LABEL[key] });

  // 1 · sincronización ------------------------------------------------------
  if (input.programs === undefined) unknown('sync');
  else if (input.programs.length > 0) {
    const stale = input.programs.filter(
      (p) =>
        p.status === 'error' ||
        !p.lastRunAt ||
        daysBetween(p.lastRunAt, today) >= SYNC_STALE_DAYS,
    );
    if (stale.length === 0) ok('sync');
    else {
      const p = stale[0]!;
      const days = p.lastRunAt ? daysBetween(p.lastRunAt, today) : null;
      bad({
        key: 'sync',
        title: `Sincroniza ${stale.map((x) => x.name).join(' y ')}`,
        why:
          p.status === 'error'
            ? `La última lectura de ${p.name} falló${p.error ? `: ${p.error}` : ''}. Sin datos frescos, todo lo demás se revisa sobre cifras viejas.`
            : days === null
              ? `${p.name} todavía no ha traído datos. Sin ellos no hay nada que revisar.`
              : `${p.name} se leyó por última vez hace ${plural(days, 'día')}. Lo que se facturó, pagó o compró después no está en Cortex.`,
        count: stale.length,
        amount: null,
        recommendation: `Trae los datos de ${p.name} ahora.`,
        href: '/integrations#programas-contables',
        action: {
          toolId: 'accounting.sync_now',
          label: 'Sincronizar ahora',
          input: { provider: p.provider },
        },
        prompt: `Sincroniza ${p.name} ahora`,
        severity: p.status === 'error' || days === null || days >= 7 ? 'alta' : 'media',
      });
    }
  }

  // 2 · banco ---------------------------------------------------------------
  const prevEnd = monthEnd(previousMonth(today));
  let reconciledThrough: string | null = null;
  if (input.bank === undefined) {
    unknown('bank_statements');
    unknown('bank_unmatched');
  } else {
    const accounts = input.bank.accounts;
    if (accounts.length > 0) {
      const dates = accounts.map((a) => a.lastDate);
      reconciledThrough = dates.every((d): d is string => Boolean(d))
        ? (dates as string[]).slice().sort()[0]!
        : null;
      const behind = accounts.filter((a) => !a.lastDate || a.lastDate < prevEnd);
      if (behind.length === 0) ok('bank_statements');
      else {
        const names = behind.map((a) => a.name).join(', ');
        const worst = behind
          .map((a) => a.lastDate)
          .filter((d): d is string => Boolean(d))
          .sort()[0];
        bad({
          key: 'bank_statements',
          title: `Concilia ${names} hasta el ${dayWord(prevEnd, today)}`,
          why: worst
            ? `El último movimiento importado ${behind.length === 1 ? 'es' : 'más viejo es'} del ${dayWord(worst, today)}. Sin el extracto completo del mes, el cierre se revisa a ciegas.`
            : `${behind.length === 1 ? 'Esa cuenta no tiene' : 'Esas cuentas no tienen'} extractos importados.`,
          count: behind.length,
          amount: null,
          recommendation: `Importa el extracto de ${names} hasta el ${dayWord(prevEnd, today)}.`,
          href: '/payments',
          prompt: `Te paso el extracto de ${behind[0]!.name} para importarlo`,
          severity: 'alta',
        });
      }
    }
    const u = input.bank.unmatched;
    if (u.count === 0) {
      if (accounts.length > 0) ok('bank_unmatched');
    } else
      bad({
        key: 'bank_unmatched',
        title: `Asocia ${plural(u.count, 'abono del banco', 'abonos del banco')} a su factura`,
        why: `${plural(u.count, 'abono', 'abonos')} por ${cop(u.amount)} entraron al banco y no están atados a ninguna factura: la cartera sigue mostrando esas facturas como abiertas.`,
        count: u.count,
        amount: u.amount,
        recommendation: 'Revisa las sugerencias de Cortex y confirma cada una, o explica el abono (préstamo, aporte, devolución).',
        href: '/payments',
        prompt: '¿Qué abonos del banco no tienen factura?',
        severity: 'media',
      });
  }

  // 3 · categorías ----------------------------------------------------------
  if (skip.has('uncategorized')) {
    // Módulo apagado: no aplica.
  } else if (input.uncategorized === undefined) unknown('uncategorized');
  else {
    const months = input.uncategorized.byMonth
      .filter((m) => m.count > 0)
      .sort((a, b) => a.period.localeCompare(b.period));
    const total = months.reduce((s, m) => s + m.count, 0);
    if (total === 0) ok('uncategorized');
    else {
      const first = months[0]!;
      const amount = months.reduce((s, m) => s + m.amount, 0);
      const rest = months.slice(1);
      bad({
        key: 'uncategorized',
        title:
          rest.length === 0
            ? `Categoriza ${plural(total, 'movimiento')} de ${monthWord(first.period, today)}`
            : `Categoriza ${plural(total, 'movimiento')}, desde ${monthWord(first.period, today)}`,
        why: `Sin categoría no hay estado de resultados que valga${rest.length ? `: ${months.map((m) => `${m.count} de ${monthWord(m.period, today)}`).join(', ')}` : ''}. Cortex usa tus reglas y lo que ya decidiste con la misma contraparte; nunca cambia una categoría que ya tenga.`,
        count: total,
        amount,
        recommendation: `Deja que Cortex categorice los ${total.toLocaleString('es-CO')} y revisa los que quede en duda.`,
        href: '/finance',
        action: { toolId: 'ledger.categorize_pending', label: 'Categorizar ahora', input: {} },
        prompt: 'Categoriza los movimientos que no tienen categoría',
        severity: 'media',
      });
    }
  }

  // 4 · duplicados ----------------------------------------------------------
  if (input.duplicates === undefined) unknown('duplicates');
  else if (input.duplicates.open === 0) ok('duplicates');
  else {
    const d = input.duplicates;
    bad({
      key: 'duplicates',
      title: `Resuelve ${plural(d.open, 'posible duplicado', 'posibles duplicados')}`,
      why:
        d.countingTwice > 0
          ? `${plural(d.countingTwice, 'par está', 'pares están')} contando dos veces en las cifras hasta que alguien decida si son lo mismo.`
          : 'Llegaron por dos fuentes y Cortex los contó una vez, pero sin el dato para confirmarlo.',
      count: d.open,
      amount: null,
      recommendation: 'Para cada par, di si es la misma factura o son dos.',
      href: '/payments#duplicados',
      prompt: '¿Hay algo duplicado?',
      severity: d.countingTwice > 0 ? 'alta' : 'baja',
    });
  }

  // 5 · revisor -------------------------------------------------------------
  if (input.review === undefined) unknown('review');
  else if (input.review.open === 0) ok('review');
  else {
    const r = input.review;
    bad({
      key: 'review',
      title: `Revisa ${plural(r.open, 'hallazgo', 'hallazgos')} del revisor contable`,
      why: `${r.high > 0 ? `${plural(r.high, 'es grave', 'son graves')}. ` : ''}${r.money > 0 ? `Hay ${cop(r.money)} en juego. ` : ''}${r.topTitle ? `El primero: «${r.topTitle}».` : ''}`.trim(),
      count: r.open,
      amount: r.money > 0 ? r.money : null,
      recommendation: 'Arregla cada hallazgo o márcalo «no es problema» para que no vuelva.',
      href: '/payments#revision',
      action: { toolId: 'reviewer.run', label: 'Repasarlos con Cortex', input: {} },
      prompt: 'Revisa la contabilidad y dime qué está mal',
      severity: r.high > 0 ? 'alta' : 'media',
    });
  }

  // 6 · soportes ------------------------------------------------------------
  if (skip.has('unsupported')) {
    // Módulo apagado: no aplica.
  } else if (input.unsupported === undefined) unknown('unsupported');
  else if (input.unsupported.count === 0) ok('unsupported');
  else {
    const s = input.unsupported;
    bad({
      key: 'unsupported',
      title: `Adjunta el soporte de ${plural(s.count, 'factura de proveedor', 'facturas de proveedor')}`,
      why: `${cop(s.amount)} en facturas escritas a mano o por chat sin ningún documento que las respalde${s.oldestOn ? `; la más vieja es del ${dayWord(s.oldestOn, today)}` : ''}. Sin soporte no se pueden deducir.`,
      count: s.count,
      amount: s.amount,
      recommendation: 'Sube el PDF o el XML de cada una desde Cuentas por pagar.',
      href: '/pagar',
      prompt: '¿Qué facturas de proveedor no tienen soporte?',
      severity: 'media',
    });
  }

  // 7 · cuadre contra el programa -------------------------------------------
  const cc = input.crosscheck;
  if (cc === undefined) {
    // Sin programa conectado no hay contra qué cuadrar: no aplica.
  } else if (daysBetween(cc.runOn, today) > CROSSCHECK_MAX_AGE_DAYS) unknown('crosscheck');
  else if (cc.over === 0) ok('crosscheck');
  else
    bad({
      key: 'crosscheck',
      title: `Cuadra ${plural(cc.over, 'diferencia', 'diferencias')} entre Cortex y ${cc.programName}`,
      why: `${cc.worst[0] ?? 'Hay totales que no coinciden.'}${cc.worst.length > 1 ? ` Y ${cc.worst.length - 1} más.` : ''}`,
      count: cc.over,
      amount: null,
      recommendation: `Sincroniza ${cc.programName} y, si la diferencia sigue, busca la factura o el pago que falta.`,
      href: '/al-dia#cuadre',
      action: { toolId: 'accounting.sync_now', label: 'Sincronizar ahora', input: {} },
      prompt: `¿Por qué no cuadran las cifras de Cortex con ${cc.programName}?`,
      severity: 'alta',
    });

  // 8 · cierre ---------------------------------------------------------------
  if (skip.has('close')) {
    // Módulo apagado: no aplica.
  } else if (input.close === undefined) unknown('close');
  else
    for (const p of [...input.close.periods].sort((a, b) => a.period.localeCompare(b.period))) {
      if (p.status === 'cerrado') {
        ok('close');
        continue;
      }
      const month = monthWord(p.period, today).split(' de ')[0]!;
      if (p.ready)
        bad({
          key: 'close',
          title: `Cierra ${month}`,
          why: `Las ${p.total} tareas de ${month} están listas: sólo falta que un administrador lo cierre. Cerrarlo bloquea cambios con fecha de ese mes.`,
          count: 1,
          amount: null,
          recommendation: `Cierra ${month} en Cierre contable.`,
          href: `/cierre?mes=${p.period}`,
          action: {
            toolId: 'close.close_period',
            label: `Cerrar ${month}`,
            input: { period: p.period, action: 'cerrar' },
          },
          prompt: `Cierra ${month}`,
          severity: 'media',
        });
      else
        bad({
          key: 'close',
          title: `Faltan ${plural(p.pending, 'tarea', 'tareas')} para cerrar ${month}`,
          why: `Van ${p.total - p.pending} de ${p.total}. Falta: ${p.missing.slice(0, 3).join('; ')}${p.missing.length > 3 ? '…' : ''}.`,
          count: p.pending,
          amount: null,
          recommendation: `Termina las tareas de ${month} y ciérralo.`,
          href: `/cierre?mes=${p.period}`,
          prompt: `¿Qué falta para cerrar ${month}?`,
          severity: p.pending > 3 ? 'media' : 'baja',
        });
    }

  const total = doneWeight + pendingWeight;
  const closedThrough = input.close?.lastClosed ? monthEnd(input.close.lastClosed) : null;
  return {
    today,
    percent: total === 0 ? 100 : Math.round((doneWeight / total) * 100),
    closedThrough,
    reconciledThrough,
    steps: steps.map((s, i) => ({ ...s, order: i + 1 })),
    done,
    unreadable,
    moneyAtStake: steps.reduce((sum, s) => sum + (s.amount ?? 0), 0),
  };
}
