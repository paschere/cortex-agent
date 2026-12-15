import { cop, dayWord, daysBetween, plural } from './dates';
import type { Recommendation, RecommendationInput } from './types';

/**
 * LAS RECOMENDACIONES (puro). Sólo reglas deterministas sobre datos que ya
 * existen; cada una dice de qué dato sale. Nada se inventa: sin el dato, la
 * regla no corre.
 */

/** La cartera vencida se considera concentrada si tres clientes suman al menos esta parte. */
export const CONCENTRATION = 0.5;
/** Mora grave. */
export const SEVERE_OVERDUE_DAYS = 90;
/** Cuántos días hacia adelante se avisan los impuestos. */
export const TAX_HORIZON_DAYS = 15;

const TONE_RANK = { bad: 0, warn: 1, info: 2 } as const;

export function buildRecommendations(input: RecommendationInput): Recommendation[] {
  const { today } = input;
  const out: Recommendation[] = [];

  // Cartera vencida concentrada ---------------------------------------------
  const overdue = (input.overdue ?? []).filter((i) => i.balance > 0 && i.daysOverdue > 0);
  if (overdue.length > 0) {
    const byClient = new Map<string, { balance: number; invoices: number }>();
    for (const i of overdue) {
      const cur = byClient.get(i.client) ?? { balance: 0, invoices: 0 };
      cur.balance += i.balance;
      cur.invoices += 1;
      byClient.set(i.client, cur);
    }
    const total = overdue.reduce((s, i) => s + i.balance, 0);
    const ranked = [...byClient.entries()].sort((a, b) => b[1].balance - a[1].balance);
    const top = ranked.slice(0, 3);
    const topSum = top.reduce((s, [, v]) => s + v.balance, 0);
    const source = `facturas por cobrar vencidas con saldo (${plural(overdue.length, 'factura')} de ${plural(ranked.length, 'cliente')})`;
    if (ranked.length >= 2 && topSum / total >= CONCENTRATION)
      out.push({
        key: 'cartera-concentrada',
        tone: 'warn',
        title:
          top.length === 1
            ? `La cartera vencida se concentra en ${top[0]![0]}`
            : `${Math.round((topSum / total) * 100)} % de la cartera vencida está en ${plural(top.length, 'cliente')}`,
        detail: `${top.map(([name, v]) => `${name} (${cop(v.balance)})`).join(', ')} de ${cop(total)} vencidos en total. Cobrar a ${top.length === 1 ? 'este cliente' : 'estos'} primero mueve casi toda la mora.`,
        source,
        href: '/payments',
      });
    const severe = overdue.filter((i) => i.daysOverdue >= SEVERE_OVERDUE_DAYS);
    if (severe.length > 0)
      out.push({
        key: 'cartera-mora-grave',
        tone: 'bad',
        title: `${cop(severe.reduce((s, i) => s + i.balance, 0))} llevan más de ${SEVERE_OVERDUE_DAYS} días de mora`,
        detail: `${plural(severe.length, 'factura')} de ${plural(new Set(severe.map((i) => i.client)).size, 'cliente')}. Pasados los 90 días conviene un cobro formal y decidir si se provisiona.`,
        source,
        href: '/payments',
      });
  }

  // Gastos sin soporte -------------------------------------------------------
  const u = input.unsupported;
  if (u && u.count > 0)
    out.push({
      key: 'gastos-sin-soporte',
      tone: 'warn',
      title: `${plural(u.count, 'factura de proveedor lleva', 'facturas de proveedor llevan')} sin soporte`,
      detail: `${cop(u.amount)} escritos a mano o por chat, sin documento que los respalde${u.oldestOn ? ` (el más viejo, del ${dayWord(u.oldestOn, today)})` : ''}. Un gasto sin soporte no se puede deducir.`,
      source: 'facturas de proveedor de origen manual o chat, sin documento leído ni adjunto',
      href: '/pagar',
    });

  // Impuestos próximos ------------------------------------------------------------
  const taxes = (input.taxes ?? [])
    .map((t) => ({ ...t, days: daysBetween(today, t.dueOn) }))
    .filter((t) => t.days <= TAX_HORIZON_DAYS)
    .sort((a, b) => a.dueOn.localeCompare(b.dueOn));
  for (const t of taxes.slice(0, 3))
    out.push({
      key: `impuesto:${t.title}:${t.dueOn}`,
      tone: t.days <= 3 ? 'bad' : 'warn',
      title:
        t.days < 0
          ? `${t.title} venció hace ${plural(-t.days, 'día')}`
          : t.days === 0
            ? `${t.title} vence hoy`
            : `${t.title} vence el ${dayWord(t.dueOn, today)} (en ${plural(t.days, 'día')})`,
      detail:
        'Tenerla lista antes de la fecha evita sanciones e intereses. Revisa que las ventas y compras del periodo estén completas y sin duplicados.',
      source: 'calendario tributario (obligaciones pendientes en Impuestos)',
      href: '/impuestos',
    });

  // Por pagar que vence esta semana ---------------------------------------------
  const due = (input.payables ?? []).filter((p) => p.dueOn && daysBetween(today, p.dueOn) <= 7);
  const late = due.filter((p) => daysBetween(today, p.dueOn as string) < 0);
  const soon = due.filter((p) => daysBetween(today, p.dueOn as string) >= 0);
  if (late.length > 0)
    out.push({
      key: 'por-pagar-vencido',
      tone: 'bad',
      title: `${plural(late.length, 'factura de proveedor ya venció', 'facturas de proveedor ya vencieron')}`,
      detail: `${cop(late.reduce((s, p) => s + p.amount, 0))} de ${plural(new Set(late.map((p) => p.supplier)).size, 'proveedor', 'proveedores')}. Pagar tarde suele traer intereses y deja mal parado al proveedor.`,
      source: 'facturas de proveedor sin pagar con fecha de vencimiento pasada',
      href: '/pagar',
    });
  if (soon.length > 0)
    out.push({
      key: 'por-pagar-semana',
      tone: 'warn',
      title: `Esta semana vencen ${plural(soon.length, 'factura de proveedor', 'facturas de proveedor')}`,
      detail: `${cop(soon.reduce((s, p) => s + p.amount, 0))} en total. Prográmalas para que la caja alcance.`,
      source: 'facturas de proveedor sin pagar que vencen en los próximos 7 días',
      href: '/pagar',
    });

  return out.sort((a, b) => TONE_RANK[a.tone] - TONE_RANK[b.tone] || a.key.localeCompare(b.key));
}
