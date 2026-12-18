'use client';

import {
  type AutomationView,
  type RunView,
  createFromTemplateAction,
  deleteAutomationAction,
  loadAutomationsAction,
  loadRunsAction,
  rehearseAutomationAction,
  sampleRowsAction,
  saveAutomationAction,
  saveLimitsAction,
  testAutomationAction,
  toggleAutomationAction,
} from '@/lib/apps/automation-actions';
import { confirmDialog } from '@/lib/ui/dialog-queue';
import { clsx } from 'clsx';
import { BellOff, History, Pause, Play, Plus, Trash2, Zap } from 'lucide-react';
import { useCallback, useEffect, useState, useTransition } from 'react';
import { AskCortexEditor, type WritesMode } from './AskCortexEditor';
import {
  type AppEditorData,
  BTN_DANGER,
  BTN_PRIMARY,
  BTN_SECONDARY,
  CARD,
  ErrorLine,
  INPUT,
} from './shared';

/**
 * LA PESTAÑA «AUTOMATIZACIONES» DEL EDITOR (0210).
 *
 * Cada regla se lee como una frase: CUANDO pasa algo, SI se cumple esto,
 * ENTONCES haz aquello. Se crea desde una plantilla o en blanco, se prueba con
 * una fila de ejemplo (simulación: dice qué haría y no hace NADA), se pausa sin
 * perder el historial y su historial muestra cada corrida con sus errores.
 *
 * Los datos de las reglas se piden al servidor al abrir la pestaña (no viajan en
 * la página del editor) y todo cambio es una acción de servidor que valida la
 * regla contra la app y las tablas reales. Aquí sólo se dibuja el formulario.
 */

type Row = AppEditorData['trackers'][number];

interface Cond {
  kind: 'filter' | 'changed';
  field: string;
  op: string;
  value: string;
  from: string;
  to: string;
}

interface Act {
  type: string;
  field: string;
  value: string;
  tracker: string;
  pairs: Array<{ key: string; value: string }>;
  members: string[];
  roles: string[];
  admins: boolean;
  title: string;
  body: string;
  toKind: 'creator' | 'role' | 'field';
  /** Con «A las personas del campo…»: la clave del campo con los refs. */
  toField: string;
  role: string;
  screen: string;
  emails: string;
  subject: string;
  url: string;
  instruction: string;
  writesMode: WritesMode;
  writesFields: string[];
  allow: string[];
  // --- Ramas: «sólo si…» y «si no» ---
  ifOn: boolean;
  ifConds: Cond[];
  otherwise: boolean;
  // --- Filas relacionadas, por filtro y acumulados ---
  /** update_related: subir (la fila a la que apunta) o bajar (las filas que apuntan a esta). */
  dir: 'up' | 'down';
  /** update_related ↑ y rollup: campo de relación de ESTA tabla. update_related ↓: campo de la otra tabla que apunta aquí. */
  via: string;
  where: Cond[];
  max: string;
  /** rollup */
  target: string;
  op: string;
  rollField: string;
  /** ledger_payable (a.via no se usa): el campo del valor, la fecha, y los textos del proveedor y la glosa */
  lpAmount: string;
  lpDate: string;
  lpCurrency: string;
  lpCounterparty: string;
  lpDescription: string;
  lpDueDays: string;
  lpCategory: string;
  // --- Esperar ---
  waitAmount: string;
  waitUnit: 'm' | 'h' | 'd';
  stillMode: 'rule' | 'always' | 'custom';
  stillConds: Cond[];
  // --- Reporte por correo (a.title = título, a.subject, a.body = frase de contexto, a.emails, a.roles) ---
  rSource: 'query' | 'screen';
  rGroupBy: string;
  rMetrics: Array<{ op: string; field: string; label: string }>;
  rRangeOn: boolean;
  rRangeField: string;
  rRangePreset: string;
  rSort: 'desc' | 'asc' | 'label';
  rLimit: string;
  rDetail: boolean;
  rXlsx: boolean;
  rPdf: boolean;
  rMaxPerDay: string;
  rSkipEmpty: boolean;
  // --- Prefactura (a.body = observaciones, a.roles + a.admins = a quién se avisa) ---
  iTaxId: string;
  iName: string;
  iVia: string;
  iItems: Array<{
    description: string;
    productCode: string;
    quantity: string;
    unitPrice: string;
    taxRate: string;
  }>;
  iCurrency: string;
  iTrm: string;
  iPayForm: 'contado' | 'credito';
  iPayDays: string;
  iDocType: string;
  iSeller: string;
  iPayType: string;
  iWbNumber: string;
  iWbField: string;
  iWbPending: string;
  iWbCreated: string;
  // --- Cliente, recibo de caja y nota crédito para Siigo (0232) ---
  oName: string;
  oEmail: string;
  oPhone: string;
  oAddress: string;
  oCity: string;
  oRegime: string;
  oAmount: string;
  oDate: string;
  oInvoices: string;
  oReference: string;
  oBank: string;
  oReason: string;
  /** Lo que el formulario no edita (ítems de la nota, tipo de documento…): se conserva tal cual. */
  oExtra: Record<string, unknown>;
}

interface Draft {
  name: string;
  trigger: {
    type: string;
    tracker: string;
    field: string;
    to: string;
    screen: string;
    block: string;
    decision: string;
    cadence: string;
    hour: number;
    weekday: number;
    id: string;
    label: string;
    everyMinutes: number;
    perRowMinutes: string;
    maxRows: number;
    winField: string;
    winTimeField: string;
    winBefore: number;
    winAfter: number;
    /** Botón: pantalla que se abre después y valores fijos que lleva. */
    thenScreen: string;
    thenPairs: Array<{ key: string; value: string }>;
    /** Suceso contable (event) y programa (provider) cuando type = accounting_event. */
    acEvent: string;
    acProvider: string;
    /** Sólo para «bajo de existencias»: unidades; vacío = el mínimo de cada producto. */
    acThreshold: string;
  };
  conditions: Cond[];
  actions: Act[];
}

const TRIGGERS: Array<{ type: string; label: string }> = [
  { type: 'row_created', label: 'Se crea una fila' },
  { type: 'row_updated', label: 'Cambia una fila' },
  { type: 'row_deleted', label: 'Se borra una fila' },
  { type: 'row_flagged_duplicate', label: 'Una fila queda marcada como duplicada' },
  { type: 'form_submitted', label: 'Se envía un formulario' },
  { type: 'approval_decided', label: 'Se aprueba o se rechaza' },
  { type: 'schedule', label: 'A una hora (diaria o semanal)' },
  { type: 'button', label: 'Alguien toca un botón en una pantalla' },
  { type: 'rows_poll', label: 'Cada cierto tiempo, para cada fila que cumpla' },
  {
    type: 'accounting_event',
    label:
      'Pasa algo en el programa contable (Siigo): factura pagada, compra, pago a proveedor, poco inventario…',
  },
];

/** Sucesos contables y la tabla sincronizada de la que salen (mismo nombre que accounting/tables.ts). */
const ACCOUNTING_EVENTS: Array<{ id: string; label: string; table: string }> = [
  { id: 'invoice_created', label: 'Se crea una factura', table: 'facturas' },
  { id: 'invoice_paid', label: 'Una factura queda pagada', table: 'facturas' },
  { id: 'invoice_overdue', label: 'Una factura se vence', table: 'facturas' },
  { id: 'invoice_annulled', label: 'Se anula una factura', table: 'facturas' },
  { id: 'receipt_created', label: 'Entra un recibo de caja (pago de un cliente)', table: 'pagos' },
  { id: 'credit_note_created', label: 'Se crea una nota crédito', table: 'notas_credito' },
  { id: 'customer_created', label: 'Hay un cliente nuevo', table: 'clientes' },
  {
    id: 'purchase_created',
    label: 'Entra una compra (factura de proveedor o documento soporte)',
    table: 'compras',
  },
  {
    id: 'supplier_payment_created',
    label: 'Se registra un pago a un proveedor',
    table: 'pagos_proveedores',
  },
  { id: 'stock_low', label: 'Un producto queda bajo de existencias', table: 'existencias' },
  { id: 'quotation_created', label: 'Se crea una cotización', table: 'cotizaciones' },
  { id: 'invoice_rejected', label: 'La DIAN rechaza una factura electrónica', table: 'facturas' },
];
const ACCOUNTING_PROVIDERS = [
  { id: 'siigo', name: 'Siigo' },
  { id: 'alegra', name: 'Alegra' },
  { id: 'quickbooks', name: 'QuickBooks' },
];
const accountingSlug = (provider: string, event: string): string =>
  `${provider}_${ACCOUNTING_EVENTS.find((e) => e.id === event)?.table ?? 'facturas'}`;
const HOURS = [
  0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23,
];
const ROWLESS = new Set(['schedule', 'button']);

const ACTIONS: Array<{ type: string; label: string }> = [
  { type: 'notify_app_user', label: 'Avisar a usuarios de la app (push o correo)' },
  { type: 'notify_member', label: 'Avisar al equipo (campana y push)' },
  { type: 'email', label: 'Mandar un correo' },
  { type: 'set_field', label: 'Cambiar un campo de la fila' },
  { type: 'create_row', label: 'Crear una fila en otra tabla' },
  { type: 'webhook', label: 'Llamar a otro sistema (webhook firmado)' },
  { type: 'ask_cortex', label: 'Pedirle algo a Cortex' },
  { type: 'update_related', label: 'Cambiar filas relacionadas (subir o bajar por una relación)' },
  { type: 'update_rows', label: 'Cambiar filas de otra tabla que cumplan un filtro' },
  { type: 'rollup', label: 'Acumular en la fila padre (suma, conteo, promedio…)' },
  { type: 'ledger_payable', label: 'Anotar el costo como cuenta por pagar en el libro de plata' },
  { type: 'report', label: 'Mandar un reporte por correo (tabla + Excel / PDF)' },
  { type: 'accounting_draft_invoice', label: 'Preparar una prefactura para Siigo (por revisar)' },
  {
    type: 'accounting_upsert_customer',
    label: 'Crear el cliente en Siigo si no existe (por revisar)',
  },
  { type: 'accounting_draft_receipt', label: 'Preparar un recibo de caja en Siigo (por revisar)' },
  {
    type: 'accounting_draft_credit_note',
    label: 'Preparar una nota crédito en Siigo (por revisar)',
  },
  { type: 'wait', label: 'Esperar y volver a revisar la fila' },
];
/** Acciones que necesitan una fila de partida. */
const NEEDS_ROW = new Set([
  'set_field',
  'update_related',
  'rollup',
  'ledger_payable',
  'accounting_draft_invoice',
  'accounting_upsert_customer',
  'accounting_draft_receipt',
  'accounting_draft_credit_note',
]);
/** Las categorías del libro de plata (espejo de LEDGER_CATEGORIES; el cliente no importa el paquete). */
const LEDGER_PAYABLE_CATEGORIES: Array<{ id: string; label: string }> = [
  { id: 'proveedores', label: 'Proveedores' },
  { id: 'transporte', label: 'Transporte y fletes' },
  { id: 'mantenimiento', label: 'Mantenimiento' },
  { id: 'servicios_publicos', label: 'Servicios públicos' },
  { id: 'arriendo', label: 'Arriendo' },
  { id: 'honorarios', label: 'Honorarios' },
  { id: 'software', label: 'Software y suscripciones' },
  { id: 'mercadeo', label: 'Mercadeo y publicidad' },
  { id: 'impuestos', label: 'Impuestos' },
  { id: 'bancos_y_financieros', label: 'Bancos y financieros' },
  { id: 'nomina', label: 'Nómina y seguridad social' },
  { id: 'otros_gastos', label: 'Otros gastos' },
];
const REPORT_PRESETS: Array<{ id: string; label: string }> = [
  { id: 'last_week', label: 'La semana pasada' },
  { id: 'this_week', label: 'Esta semana' },
  { id: 'last_month', label: 'El mes pasado' },
  { id: 'this_month', label: 'El mes en curso' },
  { id: 'yesterday', label: 'Ayer' },
  { id: 'today', label: 'Hoy' },
  { id: 'last_7_days', label: 'Los últimos 7 días' },
  { id: 'last_30_days', label: 'Los últimos 30 días' },
  { id: 'this_year', label: 'El año en curso' },
];
const TAX_RATE_OPTIONS = [
  { id: 'iva_19', label: 'IVA 19 %' },
  { id: 'iva_5', label: 'IVA 5 %' },
  { id: 'iva_0', label: 'IVA 0 % (exento)' },
  { id: 'excluido', label: 'Excluido' },
];
const emptyInvoiceItem = () => ({
  description: '',
  productCode: '',
  quantity: '',
  unitPrice: '',
  taxRate: 'iva_19',
});
/** Un número, `{{campo}}` o fórmula: lo que sea número queda número. */
const amountInput = (raw: string): string | number => {
  const t = raw.trim();
  return t !== '' && /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : t;
};
const ROLLUP_OPS = [
  { op: 'sum', label: 'La suma de…' },
  { op: 'count', label: 'El conteo de filas' },
  { op: 'avg', label: 'El promedio de…' },
  { op: 'min', label: 'El mínimo de…' },
  { op: 'max', label: 'El máximo de…' },
];

const OPS: Array<{ op: string; label: string; needsValue: boolean }> = [
  { op: 'eq', label: 'es igual a', needsValue: true },
  { op: 'neq', label: 'es distinto de', needsValue: true },
  { op: 'contains', label: 'contiene', needsValue: true },
  { op: 'gt', label: 'es mayor que', needsValue: true },
  { op: 'gte', label: 'es mayor o igual que', needsValue: true },
  { op: 'lt', label: 'es menor que', needsValue: true },
  { op: 'lte', label: 'es menor o igual que', needsValue: true },
  { op: 'empty', label: 'está vacío', needsValue: false },
  { op: 'not_empty', label: 'tiene valor', needsValue: false },
];

const TEMPLATES = [
  {
    id: 'duplicate_to_supervisor',
    name: 'Avisar al supervisor cuando haya un duplicado',
    needs: ['tracker', 'role'],
  },
  { id: 'rejected_to_operator', name: 'Avisar al operario si le rechazan', needs: ['tracker'] },
  { id: 'daily_summary', name: 'Resumen diario a gerencia', needs: ['role'] },
  {
    id: 'approved_to_dispatched',
    name: 'Pasar a «Despachada» cuando se apruebe',
    needs: ['tracker', 'field', 'value'],
  },
] as const;

const emptyAct = (type: string): Act => ({
  type,
  field: '',
  value: '',
  tracker: '',
  pairs: [{ key: '', value: '' }],
  members: [],
  roles: [],
  admins: type.startsWith('accounting_'),
  title: '',
  body: '',
  toKind: 'role',
  toField: '',
  role: '',
  screen: '',
  emails: '',
  subject: '',
  url: '',
  instruction: '',
  writesMode: 'legacy',
  writesFields: [],
  allow: [],
  ifOn: false,
  ifConds: [],
  otherwise: false,
  dir: 'up',
  via: '',
  where: [],
  max: '',
  target: '',
  op: 'sum',
  rollField: '',
  lpAmount: '',
  lpDate: '',
  lpCurrency: 'COP',
  lpCounterparty: '',
  lpDescription: '',
  lpDueDays: '30',
  lpCategory: 'proveedores',
  waitAmount: '30',
  waitUnit: 'm',
  stillMode: 'rule',
  stillConds: [],
  rSource: 'query',
  rGroupBy: '',
  rMetrics: [{ op: 'sum', field: '', label: '' }],
  rRangeOn: true,
  rRangeField: 'created_at',
  rRangePreset: 'last_week',
  rSort: 'desc',
  rLimit: '',
  rDetail: false,
  rXlsx: true,
  rPdf: false,
  rMaxPerDay: '',
  rSkipEmpty: false,
  iTaxId: '',
  iName: '',
  iVia: '',
  iItems: [emptyInvoiceItem()],
  iCurrency: 'COP',
  iTrm: '',
  iPayForm: 'contado',
  iPayDays: '0',
  iDocType: '',
  iSeller: '',
  iPayType: '',
  iWbNumber: '',
  iWbField: '',
  iWbPending: '',
  iWbCreated: '',
  oName: '',
  oEmail: '',
  oPhone: '',
  oAddress: '',
  oCity: '',
  oRegime: 'no_responsable',
  oAmount: '',
  oDate: '',
  oInvoices: '',
  oReference: '',
  oBank: '',
  oReason: '2',
  oExtra: {},
});

const emptyCond = (): Cond => ({
  kind: 'filter',
  field: '',
  op: 'eq',
  value: '',
  from: '',
  to: '',
});

/** Una condición del formulario a lo que valida el servidor. */
function condInput(c: Cond): Record<string, unknown> {
  return c.kind === 'changed'
    ? {
        type: 'changed',
        field: c.field,
        ...(c.from ? { from: c.from } : {}),
        ...(c.to ? { to: c.to } : {}),
      }
    : {
        field: c.field,
        op: c.op,
        ...(OPS.find((o) => o.op === c.op)?.needsValue
          ? {
              value:
                Number.isFinite(Number(c.value)) &&
                c.value.trim() !== '' &&
                ['gt', 'gte', 'lt', 'lte'].includes(c.op)
                  ? Number(c.value)
                  : c.value,
            }
          : {}),
      };
}

/** Una condición guardada al formulario. */
function condDraft(c: Record<string, unknown>): Cond {
  return c.type === 'changed'
    ? {
        kind: 'changed',
        field: String(c.field),
        op: 'eq',
        value: '',
        from: String(c.from ?? ''),
        to: String(c.to ?? ''),
      }
    : {
        kind: 'filter',
        field: String(c.field),
        op: String(c.op),
        value: c.value === undefined ? '' : String(c.value),
        from: '',
        to: '',
      };
}

const pairsInput = (pairs: Array<{ key: string; value: string }>) =>
  Object.fromEntries(pairs.filter((p) => p.key).map((p) => [p.key, p.value]));
const pairsDraft = (v: unknown): Array<{ key: string; value: string }> =>
  v && typeof v === 'object'
    ? Object.entries(v as Record<string, unknown>).map(([key, value]) => ({
        key,
        value: String(value),
      }))
    : [{ key: '', value: '' }];

const WAIT_UNIT_MINUTES = { m: 1, h: 60, d: 1440 } as const;

const emptyDraft = (): Draft => ({
  name: '',
  trigger: {
    type: 'row_created',
    tracker: '',
    field: '',
    to: '',
    screen: '',
    block: '',
    decision: 'any',
    cadence: 'daily',
    hour: 7,
    weekday: 1,
    id: '',
    label: '',
    everyMinutes: 20,
    perRowMinutes: '',
    maxRows: 10,
    winField: '',
    winTimeField: '',
    winBefore: 6,
    winAfter: 24,
    thenScreen: '',
    thenPairs: [{ key: '', value: '' }],
    acEvent: 'invoice_paid',
    acProvider: 'siigo',
    acThreshold: '',
  },
  conditions: [],
  actions: [emptyAct('notify_app_user')],
});

function slugOf(label: string): string {
  const base = label
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 31);
  return /^[a-z]/.test(base) ? base : `b_${base}`.slice(0, 31);
}

/** Del formulario a lo que el servidor valida. */
function toInput(d: Draft): unknown {
  const t = d.trigger;
  const trigger =
    t.type === 'row_updated'
      ? {
          type: t.type,
          tracker: t.tracker,
          ...(t.field ? { field: t.field } : {}),
          ...(t.to ? { to: t.to } : {}),
        }
      : t.type === 'form_submitted'
        ? {
            type: t.type,
            tracker: t.tracker,
            ...(t.screen ? { screen: t.screen } : {}),
            ...(t.block ? { block: t.block } : {}),
          }
        : t.type === 'approval_decided'
          ? { type: t.type, tracker: t.tracker, decision: t.decision }
          : t.type === 'schedule'
            ? {
                type: t.type,
                cadence: t.cadence,
                hour: Number(t.hour),
                ...(t.cadence === 'weekly' ? { weekday: Number(t.weekday) } : {}),
              }
            : t.type === 'button'
              ? {
                  type: t.type,
                  screen: t.screen,
                  id: t.id || slugOf(t.label),
                  label: t.label,
                  ...(t.thenScreen
                    ? {
                        next: {
                          screen: t.thenScreen,
                          ...(t.thenPairs.some((p) => p.key)
                            ? { prefill: pairsInput(t.thenPairs) }
                            : {}),
                        },
                      }
                    : {}),
                }
              : t.type === 'accounting_event'
                ? {
                    type: t.type,
                    event: t.acEvent,
                    provider: t.acProvider,
                    ...(t.acEvent === 'stock_low' &&
                    t.acThreshold.trim() !== '' &&
                    Number(t.acThreshold) >= 0
                      ? { threshold: Number(t.acThreshold) }
                      : {}),
                  }
                : t.type === 'rows_poll'
                  ? {
                      type: t.type,
                      tracker: t.tracker,
                      everyMinutes: Number(t.everyMinutes),
                      ...(Number(t.perRowMinutes) > 0
                        ? { perRowMinutes: Number(t.perRowMinutes) }
                        : {}),
                      maxRows: Number(t.maxRows),
                      ...(t.winField
                        ? {
                            window: {
                              field: t.winField,
                              ...(t.winTimeField ? { timeField: t.winTimeField } : {}),
                              beforeHours: Number(t.winBefore),
                              afterHours: Number(t.winAfter),
                            },
                          }
                        : {}),
                    }
                  : { type: t.type, tracker: t.tracker };
  const conditions = d.conditions.map(condInput);
  const branchInput = (a: Act) => ({
    ...(a.ifOn && a.ifConds.length ? { if: a.ifConds.map(condInput) } : {}),
    ...(a.otherwise ? { otherwise: true } : {}),
  });
  const actionBody = (a: Act): Record<string, unknown> => {
    switch (a.type) {
      case 'set_field':
        return { type: a.type, field: a.field, value: a.value };
      case 'create_row':
        return {
          type: a.type,
          tracker: a.tracker,
          values: Object.fromEntries(a.pairs.filter((p) => p.key).map((p) => [p.key, p.value])),
        };
      case 'notify_member':
        return {
          type: a.type,
          members: a.members,
          roles: a.roles,
          admins: a.admins,
          title: a.title,
          ...(a.body ? { body: a.body } : {}),
        };
      case 'notify_app_user':
        return {
          type: a.type,
          to:
            a.toKind === 'creator'
              ? 'creator'
              : a.toKind === 'field'
                ? { field: a.toField }
                : { role: a.role },
          title: a.title,
          ...(a.body ? { body: a.body } : {}),
          ...(a.screen ? { screen: a.screen } : {}),
        };
      case 'email':
        return {
          type: a.type,
          to: a.emails.split(/[\s,;]+/).filter(Boolean),
          roles: a.roles,
          subject: a.subject,
          body: a.body,
        };
      case 'webhook':
        return { type: a.type, url: a.url };
      case 'update_related':
        return {
          type: a.type,
          ...(a.dir === 'up' ? { up: a.via } : { down: { tracker: a.tracker, via: a.via } }),
          ...(a.dir === 'down' && a.where.length ? { where: a.where.map(condInput) } : {}),
          set: pairsInput(a.pairs),
          ...(a.dir === 'down' && Number(a.max) > 0 ? { max: Number(a.max) } : {}),
        };
      case 'update_rows':
        return {
          type: a.type,
          tracker: a.tracker,
          where: a.where.map(condInput),
          set: pairsInput(a.pairs),
          ...(Number(a.max) > 0 ? { max: Number(a.max) } : {}),
        };
      case 'rollup':
        return {
          type: a.type,
          up: a.via,
          target: a.target,
          op: a.op,
          ...(a.op !== 'count' && a.rollField ? { field: a.rollField } : {}),
          ...(a.where.length ? { where: a.where.map(condInput) } : {}),
        };
      case 'ledger_payable':
        return {
          type: a.type,
          amount: a.lpAmount,
          currency: a.lpCurrency.trim().toUpperCase() || 'COP',
          counterparty: a.lpCounterparty,
          description: a.lpDescription,
          ...(a.lpDate ? { date: a.lpDate } : {}),
          dueDays: Number(a.lpDueDays) >= 0 && a.lpDueDays !== '' ? Number(a.lpDueDays) : 30,
          category: a.lpCategory,
        };
      case 'report':
        return {
          type: a.type,
          title: a.title,
          source:
            a.rSource === 'screen'
              ? { kind: 'screen', screen: a.screen }
              : {
                  kind: 'query',
                  tracker: a.tracker,
                  ...(a.rGroupBy ? { groupBy: a.rGroupBy } : {}),
                  metrics: a.rMetrics.map((m) => ({
                    op: m.op,
                    ...(m.op !== 'count' && m.field ? { field: m.field } : {}),
                    ...(m.label.trim() ? { label: m.label.trim() } : {}),
                  })),
                  where: a.where.map(condInput),
                  ...(a.rRangeOn && a.rRangeField
                    ? { range: { field: a.rRangeField, preset: a.rRangePreset } }
                    : {}),
                  sort: a.rSort,
                  ...(Number(a.rLimit) > 0 ? { limit: Number(a.rLimit) } : {}),
                  detail: a.rDetail,
                },
          to: a.emails.split(/[\s,;]+/).filter(Boolean),
          roles: a.roles,
          formats: [...(a.rXlsx ? ['xlsx'] : []), ...(a.rPdf ? ['pdf'] : [])],
          ...(a.subject.trim() ? { subject: a.subject.trim() } : {}),
          ...(a.body.trim() ? { intro: a.body.trim() } : {}),
          ...(Number(a.rMaxPerDay) > 0 ? { maxPerDay: Number(a.rMaxPerDay) } : {}),
          ...(a.rSkipEmpty ? { skipIfEmpty: true } : {}),
        };
      case 'accounting_draft_invoice': {
        const wbStatus =
          a.iWbField && (a.iWbPending.trim() || a.iWbCreated.trim())
            ? {
                status: {
                  field: a.iWbField,
                  ...(a.iWbPending.trim() ? { pending: a.iWbPending.trim() } : {}),
                  ...(a.iWbCreated.trim() ? { created: a.iWbCreated.trim() } : {}),
                },
              }
            : {};
        const writeBack = {
          ...(a.iWbNumber ? { invoiceNumber: a.iWbNumber } : {}),
          ...wbStatus,
        };
        return {
          type: a.type,
          customer: {
            taxId: a.iTaxId,
            ...(a.iName.trim() ? { name: a.iName.trim() } : {}),
            ...(a.iVia ? { via: a.iVia } : {}),
          },
          items: a.iItems.map((it) => ({
            description: it.description,
            ...(it.productCode.trim() ? { productCode: it.productCode.trim() } : {}),
            quantity: amountInput(it.quantity),
            unitPrice: amountInput(it.unitPrice),
            taxRate: it.taxRate,
          })),
          currency: (a.iCurrency || 'COP').toUpperCase(),
          ...(a.iCurrency.toUpperCase() !== 'COP' && a.iTrm.trim()
            ? { trm: amountInput(a.iTrm) }
            : {}),
          ...(a.body.trim() ? { observations: a.body.trim() } : {}),
          paymentForm: a.iPayForm,
          paymentDays:
            a.iPayForm === 'credito' ? Math.max(0, Math.round(Number(a.iPayDays) || 0)) : 0,
          ...(a.iDocType.trim() ? { documentTypeId: a.iDocType.trim() } : {}),
          ...(a.iSeller.trim() ? { sellerId: a.iSeller.trim() } : {}),
          ...(a.iPayType.trim() ? { paymentTypeId: a.iPayType.trim() } : {}),
          ...(Object.keys(writeBack).length ? { writeBack } : {}),
          notifyAdmins: a.admins,
          notifyRoles: a.roles,
        };
      }
      case 'accounting_upsert_customer':
      case 'accounting_draft_receipt':
      case 'accounting_draft_credit_note': {
        const wbStatus =
          a.iWbField && (a.iWbPending.trim() || a.iWbCreated.trim())
            ? {
                status: {
                  field: a.iWbField,
                  ...(a.iWbPending.trim() ? { pending: a.iWbPending.trim() } : {}),
                  ...(a.iWbCreated.trim() ? { created: a.iWbCreated.trim() } : {}),
                },
              }
            : {};
        const writeBack = { ...(a.iWbNumber ? { invoiceNumber: a.iWbNumber } : {}), ...wbStatus };
        const common = {
          ...a.oExtra,
          ...(Object.keys(writeBack).length ? { writeBack } : {}),
          notifyAdmins: a.admins,
          notifyRoles: a.roles,
        };
        const opt = (k: string, v: string) => (v.trim() ? { [k]: v.trim() } : {});
        if (a.type === 'accounting_upsert_customer')
          return {
            type: a.type,
            taxId: a.iTaxId,
            name: a.oName,
            ...opt('email', a.oEmail),
            ...opt('phone', a.oPhone),
            ...opt('address', a.oAddress),
            ...opt('city', a.oCity),
            regime: a.oRegime,
            ...(a.iVia ? { via: a.iVia } : {}),
            ...common,
          };
        if (a.type === 'accounting_draft_receipt')
          return {
            type: a.type,
            customer: {
              taxId: a.iTaxId,
              ...(a.iName.trim() ? { name: a.iName.trim() } : {}),
              ...(a.iVia ? { via: a.iVia } : {}),
            },
            amount: amountInput(a.oAmount),
            ...opt('date', a.oDate),
            ...opt('invoices', a.oInvoices),
            ...opt('reference', a.oReference),
            ...opt('bankAccount', a.oBank),
            ...(a.iPayType.trim() ? { paymentTypeId: a.iPayType.trim() } : {}),
            ...common,
          };
        return {
          type: a.type,
          invoice: a.oInvoices,
          reason: Number(a.oReason) || 2,
          ...opt('date', a.oDate),
          ...opt('observations', a.oReference),
          ...common,
        };
      }
      case 'wait':
        return {
          type: a.type,
          minutes:
            Math.max(1, Math.round(Number(a.waitAmount) || 1)) * WAIT_UNIT_MINUTES[a.waitUnit],
          ...(a.stillMode === 'always'
            ? { stillIf: [] }
            : a.stillMode === 'custom'
              ? { stillIf: a.stillConds.map(condInput) }
              : {}),
        };
      default:
        return {
          type: a.type,
          instruction: a.instruction,
          ...(a.writesMode === 'row'
            ? { writes: 'row' }
            : a.writesMode === 'fields' && a.writesFields.length
              ? { writes: a.writesFields }
              : {}),
          ...(a.allow.length ? { allow: a.allow } : {}),
        };
    }
  };
  const actions = d.actions.map((a) => ({ ...actionBody(a), ...branchInput(a) }));
  return { name: d.name, enabled: true, trigger, conditions, actions };
}

/** De lo guardado al formulario. */
function toDraft(v: AutomationView): Draft {
  const d = emptyDraft();
  const inp = v.input as {
    name: string;
    trigger: Record<string, unknown>;
    conditions: Array<Record<string, unknown>>;
    actions: Array<Record<string, unknown>>;
  };
  d.name = inp.name;
  const t = inp.trigger;
  d.trigger = {
    ...d.trigger,
    type: String(t.type),
    tracker:
      t.type === 'accounting_event'
        ? accountingSlug(String(t.provider ?? 'siigo'), String(t.event ?? 'invoice_paid'))
        : String(t.tracker ?? ''),
    field: String(t.field ?? ''),
    to: t.to === undefined ? '' : String(t.to),
    screen: String(t.screen ?? ''),
    block: String(t.block ?? ''),
    decision: String(t.decision ?? 'any'),
    cadence: String(t.cadence ?? 'daily'),
    hour: Number(t.hour ?? 7),
    weekday: Number(t.weekday ?? 1),
    id: String(t.id ?? ''),
    label: String(t.label ?? ''),
    everyMinutes: Number(t.everyMinutes ?? 20),
    perRowMinutes: t.perRowMinutes === undefined ? '' : String(t.perRowMinutes),
    maxRows: Number(t.maxRows ?? 10),
    winField: String((t.window as { field?: string } | undefined)?.field ?? ''),
    winTimeField: String((t.window as { timeField?: string } | undefined)?.timeField ?? ''),
    winBefore: Number((t.window as { beforeHours?: number } | undefined)?.beforeHours ?? 6),
    winAfter: Number((t.window as { afterHours?: number } | undefined)?.afterHours ?? 24),
    acEvent: String(t.event ?? 'invoice_paid'),
    acProvider: String(t.provider ?? 'siigo'),
    acThreshold: t.threshold === undefined || t.threshold === null ? '' : String(t.threshold),
    thenScreen: String((t.next as { screen?: string } | undefined)?.screen ?? ''),
    thenPairs: pairsDraft((t.next as { prefill?: unknown } | undefined)?.prefill),
  };
  d.conditions = inp.conditions.map(condDraft);
  d.actions = inp.actions.map((a) => {
    const x = emptyAct(String(a.type));
    x.field = String(a.field ?? '');
    x.value = a.value === undefined ? '' : String(a.value);
    x.tracker = String(a.tracker ?? '');
    if (a.values && typeof a.values === 'object')
      x.pairs = Object.entries(a.values as Record<string, unknown>).map(([key, value]) => ({
        key,
        value: String(value),
      }));
    x.members = (a.members as string[] | undefined) ?? [];
    x.roles = (a.roles as string[] | undefined) ?? [];
    x.admins = a.admins === true;
    x.title = String(a.title ?? '');
    x.body = String(a.body ?? '');
    if (a.to === 'creator') x.toKind = 'creator';
    else if (a.to && typeof a.to === 'object' && !Array.isArray(a.to)) {
      if ('field' in a.to) {
        x.toKind = 'field';
        x.toField = String((a.to as { field: string }).field);
      } else x.role = String((a.to as { role: string }).role);
    }
    if (a.type === 'email') x.emails = ((a.to as string[] | undefined) ?? []).join(', ');
    x.screen = String(a.screen ?? '');
    x.subject = String(a.subject ?? '');
    x.url = String(a.url ?? '');
    x.instruction = String(a.instruction ?? '');
    if (a.writes === 'row') x.writesMode = 'row';
    else if (Array.isArray(a.writes)) {
      x.writesMode = 'fields';
      x.writesFields = a.writes as string[];
    }
    x.allow = Array.isArray(a.allow) ? (a.allow as string[]) : [];
    // Ramas
    if (Array.isArray(a.if) && a.if.length) {
      x.ifOn = true;
      x.ifConds = (a.if as Array<Record<string, unknown>>).map(condDraft);
    }
    x.otherwise = a.otherwise === true;
    // Filas relacionadas, por filtro y acumulados
    const where = Array.isArray(a.where) ? (a.where as Array<Record<string, unknown>>) : [];
    x.where = where.map(condDraft);
    x.max = a.max === undefined ? '' : String(a.max);
    if (a.type === 'update_related') {
      const down = a.down as { tracker?: string; via?: string } | undefined;
      x.dir = down ? 'down' : 'up';
      x.via = String(down ? (down.via ?? '') : (a.up ?? ''));
      x.tracker = String(down?.tracker ?? '');
      x.pairs = pairsDraft(a.set);
    }
    if (a.type === 'update_rows') x.pairs = pairsDraft(a.set);
    if (a.type === 'rollup') {
      x.via = String(a.up ?? '');
      x.target = String(a.target ?? '');
      x.op = String(a.op ?? 'sum');
      x.rollField = String(a.field ?? '');
    }
    if (a.type === 'ledger_payable') {
      x.lpAmount = String(a.amount ?? '');
      x.lpDate = String(a.date ?? '');
      x.lpCurrency = String(a.currency ?? 'COP');
      x.lpCounterparty = String(a.counterparty ?? '');
      x.lpDescription = String(a.description ?? '');
      x.lpDueDays = String(a.dueDays ?? 30);
      x.lpCategory = String(a.category ?? 'proveedores');
    }
    if (a.type === 'report') {
      const src = (a.source ?? {}) as Record<string, unknown>;
      x.rSource = src.kind === 'screen' ? 'screen' : 'query';
      x.screen = String(src.screen ?? '');
      x.tracker = String(src.tracker ?? '');
      x.rGroupBy = String(src.groupBy ?? '');
      const metrics = Array.isArray(src.metrics)
        ? (src.metrics as Array<Record<string, unknown>>)
        : [];
      if (metrics.length)
        x.rMetrics = metrics.map((m) => ({
          op: String(m.op ?? 'sum'),
          field: String(m.field ?? ''),
          label: String(m.label ?? ''),
        }));
      x.where = (Array.isArray(src.where) ? (src.where as Array<Record<string, unknown>>) : []).map(
        condDraft,
      );
      const range = src.range as { field?: string; preset?: string } | undefined;
      x.rRangeOn = Boolean(range);
      x.rRangeField = String(range?.field ?? 'created_at');
      x.rRangePreset = String(range?.preset ?? 'last_week');
      x.rSort = (src.sort as 'desc' | 'asc' | 'label' | undefined) ?? 'desc';
      x.rLimit = src.limit === undefined ? '' : String(src.limit);
      x.rDetail = src.detail === true;
      x.emails = ((a.to as string[] | undefined) ?? []).join(', ');
      const formats = (a.formats as string[] | undefined) ?? [];
      x.rXlsx = formats.includes('xlsx');
      x.rPdf = formats.includes('pdf');
      x.body = String(a.intro ?? '');
      x.rMaxPerDay = a.maxPerDay === undefined ? '' : String(a.maxPerDay);
      x.rSkipEmpty = a.skipIfEmpty === true;
    }
    if (a.type === 'accounting_draft_invoice') {
      const c = (a.customer ?? {}) as { taxId?: string; name?: string; via?: string };
      x.iTaxId = String(c.taxId ?? '');
      x.iName = String(c.name ?? '');
      x.iVia = String(c.via ?? '');
      const items = Array.isArray(a.items) ? (a.items as Array<Record<string, unknown>>) : [];
      x.iItems = items.length
        ? items.map((it) => ({
            description: String(it.description ?? ''),
            productCode: String(it.productCode ?? ''),
            quantity: String(it.quantity ?? ''),
            unitPrice: String(it.unitPrice ?? ''),
            taxRate: String(it.taxRate ?? 'iva_19'),
          }))
        : [emptyInvoiceItem()];
      x.iCurrency = String(a.currency ?? 'COP');
      x.iTrm = a.trm === undefined ? '' : String(a.trm);
      x.body = String(a.observations ?? '');
      x.iPayForm = a.paymentForm === 'credito' ? 'credito' : 'contado';
      x.iPayDays = String(a.paymentDays ?? 0);
      x.iDocType = String(a.documentTypeId ?? '');
      x.iSeller = String(a.sellerId ?? '');
      x.iPayType = String(a.paymentTypeId ?? '');
      const wb = (a.writeBack ?? {}) as {
        invoiceNumber?: string;
        status?: { field?: string; pending?: string; created?: string };
      };
      x.iWbNumber = String(wb.invoiceNumber ?? '');
      x.iWbField = String(wb.status?.field ?? '');
      x.iWbPending = String(wb.status?.pending ?? '');
      x.iWbCreated = String(wb.status?.created ?? '');
      x.roles = (a.notifyRoles as string[] | undefined) ?? [];
      x.admins = a.notifyAdmins !== false;
    }
    if (
      a.type === 'accounting_upsert_customer' ||
      a.type === 'accounting_draft_receipt' ||
      a.type === 'accounting_draft_credit_note'
    ) {
      const wb = (a.writeBack ?? {}) as {
        invoiceNumber?: string;
        status?: { field?: string; pending?: string; created?: string };
      };
      x.iWbNumber = String(wb.invoiceNumber ?? '');
      x.iWbField = String(wb.status?.field ?? '');
      x.iWbPending = String(wb.status?.pending ?? '');
      x.iWbCreated = String(wb.status?.created ?? '');
      x.roles = (a.notifyRoles as string[] | undefined) ?? [];
      x.admins = a.notifyAdmins !== false;
      x.oDate = String(a.date ?? '');
      if (a.type === 'accounting_upsert_customer') {
        x.iTaxId = String(a.taxId ?? '');
        x.iVia = String(a.via ?? '');
        x.oName = String(a.name ?? '');
        x.oEmail = String(a.email ?? '');
        x.oPhone = String(a.phone ?? '');
        x.oAddress = String(a.address ?? '');
        x.oCity = String(a.city ?? '');
        x.oRegime = String(a.regime ?? 'no_responsable');
        x.oExtra = a.personType ? { personType: a.personType } : {};
      } else if (a.type === 'accounting_draft_receipt') {
        const c = (a.customer ?? {}) as { taxId?: string; name?: string; via?: string };
        x.iTaxId = String(c.taxId ?? '');
        x.iName = String(c.name ?? '');
        x.iVia = String(c.via ?? '');
        x.oAmount = String(a.amount ?? '');
        x.oInvoices = String(a.invoices ?? '');
        x.oReference = String(a.reference ?? '');
        x.oBank = String(a.bankAccount ?? '');
        x.iPayType = String(a.paymentTypeId ?? '');
      } else {
        x.oInvoices = String(a.invoice ?? '');
        x.oReason = String(a.reason ?? 2);
        x.oReference = String(a.observations ?? '');
        x.oExtra = {
          ...(a.mode ? { mode: a.mode } : {}),
          ...(a.items ? { items: a.items } : {}),
          ...(a.documentTypeId ? { documentTypeId: a.documentTypeId } : {}),
          ...(a.paymentTypeId ? { paymentTypeId: a.paymentTypeId } : {}),
        };
      }
    }
    if (a.type === 'wait') {
      const m = Number(a.minutes ?? 30);
      x.waitUnit = m % 1440 === 0 ? 'd' : m % 60 === 0 ? 'h' : 'm';
      x.waitAmount = String(m / WAIT_UNIT_MINUTES[x.waitUnit]);
      if (Array.isArray(a.stillIf)) {
        if (a.stillIf.length) {
          x.stillMode = 'custom';
          x.stillConds = (a.stillIf as Array<Record<string, unknown>>).map(condDraft);
        } else x.stillMode = 'always';
      }
    }
    return x;
  });
  return d;
}

function ago(iso: string | null): string {
  if (!iso) return 'nunca';
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 90) return 'hace un momento';
  if (s < 5400) return `hace ${Math.round(s / 60)} min`;
  if (s < 129600) return `hace ${Math.round(s / 3600)} h`;
  return `hace ${Math.round(s / 86400)} días`;
}

const STATUS_LABEL: Record<string, { text: string; tone: string }> = {
  succeeded: { text: 'Salió bien', tone: 'bg-emerald-soft text-emerald' },
  failed: { text: 'Falló', tone: 'bg-rose-soft text-rose' },
  skipped: { text: 'No aplicó', tone: 'bg-surface-2 text-ink-muted' },
  queued: { text: 'En cola', tone: 'bg-amber-soft text-amber' },
  running: { text: 'Corriendo', tone: 'bg-amber-soft text-amber' },
  waiting_person: { text: 'Esperando a una persona', tone: 'bg-amber-soft text-amber' },
  unresolved: { text: 'Sin resolver', tone: 'bg-rose-soft text-rose' },
};

function Pill({ status }: { status: string | null }) {
  if (!status) return <span className="text-micro text-ink-faint">Sin corridas</span>;
  const s = STATUS_LABEL[status] ?? { text: status, tone: 'bg-surface-2 text-ink-muted' };
  return (
    <span className={clsx('rounded-pill px-2 py-0.5 text-micro font-semibold', s.tone)}>
      {s.text}
    </span>
  );
}

export function AutomationsTab({ data }: { data: AppEditorData }) {
  const appId = data.app.id;
  const [items, setItems] = useState<AutomationView[] | null>(null);
  const [pushOn, setPushOn] = useState(true);
  const [caps, setCaps] = useState({ runsPerDay: 1000, askCortexPerDay: 100 });
  const [capsMax, setCapsMax] = useState({ runsPerDay: 5000, askCortexPerDay: 1000 });
  const [capsDraft, setCapsDraft] = useState({ runsPerDay: 1000, askCortexPerDay: 100 });
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [editing, setEditing] = useState<{ id: string | null; draft: Draft } | null>(null);
  const [templating, setTemplating] = useState(false);
  const [history, setHistory] = useState<{ id: string; runs: RunView[] } | null>(null);

  const load = useCallback(async () => {
    const res = await loadAutomationsAction(appId);
    if (!res.ok) return setError(res.error);
    setItems(res.automations);
    setPushOn(res.pushOn);
    setCaps(res.caps);
    setCapsDraft(res.caps);
    setCapsMax(res.capsMax);
  }, [appId]);
  useEffect(() => {
    void load();
  }, [load]);

  function run(task: () => Promise<{ ok: boolean; error?: string }>, after?: () => void) {
    setError(null);
    start(async () => {
      const res = await task();
      if (!res.ok) return setError(res.error ?? 'No se pudo.');
      after?.();
      await load();
    });
  }

  return (
    <div className="space-y-4">
      <section className={clsx(CARD, 'space-y-2')}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-ink">Automatizaciones</h2>
            <p className="text-xs text-ink-muted">
              Cuando pase algo en la app, que avise o mueva cosas solo. Los avisos van por
              notificación push y correo.
            </p>
          </div>
          <div className="flex gap-2">
            <button type="button" className={BTN_SECONDARY} onClick={() => setTemplating(true)}>
              <Zap className="h-3.5 w-3.5" aria-hidden /> Desde una plantilla
            </button>
            <button
              type="button"
              className={BTN_PRIMARY}
              onClick={() => setEditing({ id: null, draft: emptyDraft() })}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden /> Nueva
            </button>
          </div>
        </div>
        <div className="flex flex-wrap items-end gap-3 rounded-card bg-surface-2 p-2.5 text-xs text-ink">
          <label className="block">
            <span className="block text-micro font-semibold text-ink-muted">
              Corridas por día (máx. {capsMax.runsPerDay})
            </span>
            <input
              type="number"
              min={1}
              max={capsMax.runsPerDay}
              value={capsDraft.runsPerDay}
              onChange={(e) => setCapsDraft({ ...capsDraft, runsPerDay: Number(e.target.value) })}
              className={clsx(INPUT, 'w-28')}
            />
          </label>
          <label className="block">
            <span className="block text-micro font-semibold text-ink-muted">
              Pedidos a Cortex por día (máx. {capsMax.askCortexPerDay})
            </span>
            <input
              type="number"
              min={1}
              max={capsMax.askCortexPerDay}
              value={capsDraft.askCortexPerDay}
              onChange={(e) =>
                setCapsDraft({ ...capsDraft, askCortexPerDay: Number(e.target.value) })
              }
              className={clsx(INPUT, 'w-28')}
            />
          </label>
          <button
            type="button"
            className={BTN_SECONDARY}
            disabled={
              pending ||
              (capsDraft.runsPerDay === caps.runsPerDay &&
                capsDraft.askCortexPerDay === caps.askCortexPerDay)
            }
            onClick={() => run(() => saveLimitsAction(appId, capsDraft))}
          >
            Guardar topes
          </button>
          <p className="basis-full text-micro text-ink-muted">
            Tope diario de esta app (hora de Bogotá). Cada corrida cuenta una unidad del plan y cada
            pedido a Cortex gasta además de su propio tope. Al llegar al tope la regla se salta y
            queda anotado en el historial.
          </p>
        </div>
        {!pushOn && (
          <p className="flex items-start gap-2 rounded-card bg-amber-soft px-3 py-2 text-xs text-ink">
            <BellOff className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
            Las notificaciones push están apagadas en este servidor (faltan las llaves
            VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY y VAPID_SUBJECT). Mientras tanto, los avisos a
            usuarios de la app salen por correo.
          </p>
        )}
        <ErrorLine error={error} />
      </section>

      {templating && (
        <TemplatePicker
          data={data}
          busy={pending}
          onCancel={() => setTemplating(false)}
          onCreate={(id, params) =>
            run(
              () => createFromTemplateAction(appId, id, params),
              () => setTemplating(false),
            )
          }
        />
      )}

      {editing && (
        <RuleEditor
          data={data}
          initial={editing.draft}
          editingId={editing.id}
          onCancel={() => setEditing(null)}
          onSave={(draft) =>
            run(
              () => saveAutomationAction(appId, editing.id, toInput(draft)),
              () => setEditing(null),
            )
          }
          busy={pending}
          appId={appId}
        />
      )}

      {items === null && <p className="text-xs text-ink-muted">Cargando…</p>}
      {items && items.length === 0 && !editing && !templating && (
        <p className={clsx(CARD, 'text-sm text-ink-muted')}>
          Esta app todavía no tiene automatizaciones. Empieza por una plantilla: «Avisar al
          supervisor cuando haya un duplicado» o «Avisar al operario si le rechazan».
        </p>
      )}
      {items?.map((a) => (
        <section key={a.id} className={clsx(CARD, 'space-y-2', !a.enabled && 'opacity-70')}>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-ink">
                {a.name}{' '}
                {!a.enabled && (
                  <span className="ml-1 rounded-pill bg-surface-2 px-2 py-0.5 text-micro text-ink-muted">
                    En pausa
                  </span>
                )}
              </p>
              <p className="text-xs text-ink-muted">{a.description}</p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                className={BTN_SECONDARY}
                onClick={() => setEditing({ id: a.id, draft: toDraft(a) })}
              >
                Editar
              </button>
              <button
                type="button"
                className={BTN_SECONDARY}
                disabled={pending}
                onClick={() => run(() => toggleAutomationAction(appId, a.id, !a.enabled))}
              >
                {a.enabled ? (
                  <>
                    <Pause className="h-3.5 w-3.5" aria-hidden /> Pausar
                  </>
                ) : (
                  <>
                    <Play className="h-3.5 w-3.5" aria-hidden /> Reanudar
                  </>
                )}
              </button>
              <button
                type="button"
                className={BTN_SECONDARY}
                onClick={async () => {
                  if (history?.id === a.id) return setHistory(null);
                  const res = await loadRunsAction(appId, a.id);
                  if (!res.ok) return setError(res.error);
                  setHistory({ id: a.id, runs: res.runs });
                }}
              >
                <History className="h-3.5 w-3.5" aria-hidden /> Historial
              </button>
              <button
                type="button"
                className={BTN_DANGER}
                disabled={pending}
                aria-label={`Borrar ${a.name}`}
                onClick={async () => {
                  if (await confirmDialog(`¿Borrar «${a.name}»? Su historial también se borra.`))
                    run(() => deleteAutomationAction(appId, a.id));
                }}
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden />
              </button>
            </div>
          </div>
          <p className="flex flex-wrap items-center gap-2 text-xs text-ink-muted">
            Última corrida: <Pill status={a.lastStatus} /> {a.lastRunAt ? ago(a.lastRunAt) : ''}
            {a.lastError && <span className="text-rose">· {a.lastError}</span>}
          </p>
          {a.webhookKey && (
            <p className="text-micro text-ink-muted">
              Firma del webhook: cabecera <code>x-cortex-signature</code> = <code>v1=</code>
              HMAC-SHA256 de «<code>x-cortex-timestamp</code>.cuerpo» con la llave{' '}
              <code>{a.webhookKey}</code>.
            </p>
          )}
          {history?.id === a.id && (
            <div className="space-y-1.5 rounded-card bg-surface-2 p-3">
              {history.runs.length === 0 && (
                <p className="text-xs text-ink-muted">Todavía no ha corrido.</p>
              )}
              {history.runs.map((r) => (
                <div key={r.id} className="space-y-0.5 border-b border-border pb-1.5 last:border-0">
                  <p className="flex flex-wrap items-center gap-2 text-xs text-ink">
                    <Pill status={r.status} /> {ago(r.createdAt)} · {r.triggerRef}
                    {r.attempts > 1 && ` · ${r.attempts} intentos`}
                  </p>
                  {r.error && <p className="text-xs text-rose">{r.error}</p>}
                  {r.results.map((x) => (
                    <p key={`${r.id}-${x.index}`} className="text-micro text-ink-muted">
                      {x.ok ? '✓' : '✗'} {x.type}: {x.detail}
                    </p>
                  ))}
                </div>
              ))}
            </div>
          )}
        </section>
      ))}
    </div>
  );
}

function Label({ children }: { children: React.ReactNode }) {
  return <span className="mb-1 block text-micro font-semibold text-ink-muted">{children}</span>;
}

function TemplatePicker({
  data,
  busy,
  onCancel,
  onCreate,
}: {
  data: AppEditorData;
  busy: boolean;
  onCancel: () => void;
  onCreate: (id: string, params: Record<string, string>) => void;
}) {
  const [id, setId] = useState<string>(TEMPLATES[0].id);
  const [p, setP] = useState<Record<string, string>>({});
  const t = TEMPLATES.find((x) => x.id === id) ?? TEMPLATES[0];
  const needs: readonly string[] = t.needs;
  const tracker = data.trackers.find((x) => x.slug === p.tracker);
  return (
    <section className={clsx(CARD, 'space-y-3')}>
      <h3 className="text-sm font-semibold text-ink">Plantilla</h3>
      <select
        value={id}
        onChange={(e) => {
          setId(e.target.value);
          setP({});
        }}
        className={clsx(INPUT, 'w-full')}
      >
        {TEMPLATES.map((x) => (
          <option key={x.id} value={x.id}>
            {x.name}
          </option>
        ))}
      </select>
      <div className="grid gap-3 sm:grid-cols-2">
        {needs.includes('tracker') && (
          <label>
            <Label>¿De qué tabla?</Label>
            <select
              value={p.tracker ?? ''}
              onChange={(e) => setP({ ...p, tracker: e.target.value, field: '' })}
              className={clsx(INPUT, 'w-full')}
            >
              <option value="">Elige…</option>
              {data.trackers.map((x) => (
                <option key={x.slug} value={x.slug}>
                  {x.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {needs.includes('role') && (
          <label>
            <Label>¿A qué rol?</Label>
            <select
              value={p.role ?? ''}
              onChange={(e) => setP({ ...p, role: e.target.value })}
              className={clsx(INPUT, 'w-full')}
            >
              <option value="">Elige…</option>
              {data.roles.map((r) => (
                <option key={r.key} value={r.key}>
                  {r.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {needs.includes('field') && (
          <label>
            <Label>Campo de estado</Label>
            <select
              value={p.field ?? ''}
              onChange={(e) => setP({ ...p, field: e.target.value })}
              className={clsx(INPUT, 'w-full')}
            >
              <option value="">Elige…</option>
              {(tracker?.fields ?? []).map((f) => (
                <option key={f.key} value={f.key}>
                  {f.label}
                </option>
              ))}
            </select>
          </label>
        )}
        {needs.includes('value') && (
          <label>
            <Label>Pasa a…</Label>
            <input
              value={p.value ?? 'Despachada'}
              onChange={(e) => setP({ ...p, value: e.target.value })}
              className={clsx(INPUT, 'w-full')}
            />
          </label>
        )}
      </div>
      <div className="flex gap-2">
        <button
          type="button"
          className={BTN_PRIMARY}
          disabled={busy}
          onClick={() => onCreate(id, { value: 'Despachada', ...p })}
        >
          Crear
        </button>
        <button type="button" className={BTN_SECONDARY} onClick={onCancel}>
          Cancelar
        </button>
      </div>
    </section>
  );
}

type FieldLite = Row['fields'][number];

/** Condiciones editables (las del «Si» de la regla, las de una acción y las de «seguir si…»). */
function CondEditor({
  conds,
  onChange,
  fields,
  allowChanged = false,
  addLabel = '+ Condición',
}: {
  conds: Cond[];
  onChange: (next: Cond[]) => void;
  fields: ReadonlyArray<FieldLite>;
  allowChanged?: boolean;
  addLabel?: string;
}) {
  const set = (i: number, patch: Partial<Cond>) =>
    onChange(conds.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  const fieldSelect = (value: string, on: (v: string) => void) =>
    fields.length ? (
      <select value={value} onChange={(e) => on(e.target.value)} className={INPUT}>
        <option value="">Campo…</option>
        {fields.map((f) => (
          <option key={f.key} value={f.key}>
            {f.label}
          </option>
        ))}
      </select>
    ) : (
      <input
        value={value}
        onChange={(e) => on(e.target.value)}
        placeholder="llave del campo"
        className={INPUT}
      />
    );
  return (
    <div className="space-y-2">
      {conds.map((c, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: filas de formulario sin id propio
        <div key={i} className="flex flex-wrap items-center gap-2">
          {fieldSelect(c.field, (v) => set(i, { field: v }))}
          {c.kind === 'filter' ? (
            <>
              <select
                value={c.op}
                onChange={(e) => set(i, { op: e.target.value })}
                className={INPUT}
              >
                {OPS.map((o) => (
                  <option key={o.op} value={o.op}>
                    {o.label}
                  </option>
                ))}
              </select>
              {OPS.find((o) => o.op === c.op)?.needsValue && (
                <input
                  value={c.value}
                  onChange={(e) => set(i, { value: e.target.value })}
                  placeholder="valor o {{campo}}"
                  className={INPUT}
                />
              )}
            </>
          ) : (
            <>
              <span className="text-xs text-ink-muted">cambió de</span>
              <input
                value={c.from}
                onChange={(e) => set(i, { from: e.target.value })}
                placeholder="(cualquiera)"
                className={INPUT}
              />
              <span className="text-xs text-ink-muted">a</span>
              <input
                value={c.to}
                onChange={(e) => set(i, { to: e.target.value })}
                placeholder="(cualquiera)"
                className={INPUT}
              />
            </>
          )}
          <button
            type="button"
            className={BTN_DANGER}
            aria-label="Quitar condición"
            onClick={() => onChange(conds.filter((_, j) => j !== i))}
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden />
          </button>
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={BTN_SECONDARY}
          onClick={() => onChange([...conds, emptyCond()])}
        >
          {addLabel}
        </button>
        {allowChanged && (
          <button
            type="button"
            className={BTN_SECONDARY}
            onClick={() => onChange([...conds, { ...emptyCond(), kind: 'changed' }])}
          >
            + «Cambió de X a Y»
          </button>
        )}
      </div>
    </div>
  );
}

/** Pares «campo = valor» (con {{campo}} de la fila que disparó la regla). */
function PairsEditor({
  pairs,
  onChange,
  fields,
  valuePlaceholder = 'valor o {{campo}}',
}: {
  pairs: Array<{ key: string; value: string }>;
  onChange: (next: Array<{ key: string; value: string }>) => void;
  fields: ReadonlyArray<FieldLite>;
  valuePlaceholder?: string;
}) {
  const set = (i: number, patch: Partial<{ key: string; value: string }>) =>
    onChange(pairs.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  return (
    <div className="space-y-2">
      {pairs.map((p, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: pares de formulario
        <div key={i} className="flex flex-wrap items-center gap-2">
          {fields.length ? (
            <select
              value={p.key}
              onChange={(e) => set(i, { key: e.target.value })}
              className={INPUT}
            >
              <option value="">Campo…</option>
              {fields.map((f) => (
                <option key={f.key} value={f.key}>
                  {f.label}
                </option>
              ))}
            </select>
          ) : (
            <input
              value={p.key}
              onChange={(e) => set(i, { key: e.target.value })}
              placeholder="llave del campo"
              className={INPUT}
            />
          )}
          <span className="text-xs text-ink-muted">queda en</span>
          <input
            value={p.value}
            onChange={(e) => set(i, { value: e.target.value })}
            placeholder={valuePlaceholder}
            className={INPUT}
          />
          {pairs.length > 1 && (
            <button
              type="button"
              className={BTN_DANGER}
              aria-label="Quitar campo"
              onClick={() => onChange(pairs.filter((_, j) => j !== i))}
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden />
            </button>
          )}
        </div>
      ))}
      <button
        type="button"
        className={BTN_SECONDARY}
        onClick={() => onChange([...pairs, { key: '', value: '' }])}
      >
        + Campo
      </button>
    </div>
  );
}

function RuleEditor({
  data,
  initial,
  onCancel,
  onSave,
  busy,
  appId,
  editingId,
}: {
  data: AppEditorData;
  initial: Draft;
  onCancel: () => void;
  onSave: (d: Draft) => void;
  busy: boolean;
  appId: string;
  /** La regla que se edita (para comparar el ensayo con la versión de hoy). */
  editingId?: string | null;
}) {
  const [d, setD] = useState<Draft>(initial);
  const [rehearsal, setRehearsal] = useState<Awaited<
    ReturnType<typeof rehearseAutomationAction>
  > | null>(null);
  const [rehearsing, startRehearse] = useTransition();
  const [sim, setSim] = useState<Awaited<ReturnType<typeof testAutomationAction>> | null>(null);
  const [testing, startTest] = useTransition();
  const [sampleRows, setSampleRows] = useState<Array<{ id: string; label: string }>>([]);
  const [sampleId, setSampleId] = useState('');
  const t = d.trigger;
  const tracker: Row | undefined = data.trackers.find((x) => x.slug === t.tracker);
  const fields = tracker?.fields ?? [];
  const rowless = ROWLESS.has(t.type);
  const setT = (patch: Partial<Draft['trigger']>) => setD({ ...d, trigger: { ...t, ...patch } });
  const setA = (i: number, patch: Partial<Act>) =>
    setD({ ...d, actions: d.actions.map((a, j) => (j === i ? { ...a, ...patch } : a)) });
  const FieldSelect = ({ value, onChange }: { value: string; onChange: (v: string) => void }) => (
    <select value={value} onChange={(e) => onChange(e.target.value)} className={INPUT}>
      <option value="">Campo…</option>
      {fields.map((f) => (
        <option key={f.key} value={f.key}>
          {f.label}
        </option>
      ))}
    </select>
  );

  return (
    <section className={clsx(CARD, 'space-y-5')}>
      <label className="block">
        <Label>Nombre</Label>
        <input
          value={d.name}
          onChange={(e) => setD({ ...d, name: e.target.value })}
          maxLength={120}
          placeholder="Avisar al supervisor cuando haya un duplicado"
          className={clsx(INPUT, 'w-full')}
        />
      </label>

      <div className="space-y-2">
        <h3 className="text-xs font-bold uppercase tracking-wide text-primary">Cuando</h3>
        <select
          value={t.type}
          onChange={(e) =>
            setD({
              ...d,
              trigger: {
                ...t,
                type: e.target.value,
                ...(e.target.value === 'accounting_event'
                  ? { tracker: accountingSlug(t.acProvider, t.acEvent) }
                  : {}),
              },
              conditions: ROWLESS.has(e.target.value) ? [] : d.conditions,
            })
          }
          className={clsx(INPUT, 'w-full')}
        >
          {TRIGGERS.map((x) => (
            <option key={x.type} value={x.type}>
              {x.label}
            </option>
          ))}
        </select>
        {!rowless && t.type !== 'accounting_event' && (
          <select
            value={t.tracker}
            onChange={(e) => {
              setT({ tracker: e.target.value, field: '', winField: '', winTimeField: '' });
              setSampleRows([]);
              setSampleId('');
            }}
            className={clsx(INPUT, 'w-full')}
          >
            <option value="">¿En qué tabla?</option>
            {data.trackers.map((x) => (
              <option key={x.slug} value={x.slug}>
                {x.name}
              </option>
            ))}
          </select>
        )}
        {t.type === 'accounting_event' && (
          <div className="space-y-2 text-xs text-ink">
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={t.acEvent}
                onChange={(e) =>
                  setT({
                    acEvent: e.target.value,
                    tracker: accountingSlug(t.acProvider, e.target.value),
                  })
                }
                className={INPUT}
              >
                {ACCOUNTING_EVENTS.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.label}
                  </option>
                ))}
              </select>
              en
              <select
                value={t.acProvider}
                onChange={(e) =>
                  setT({
                    acProvider: e.target.value,
                    tracker: accountingSlug(e.target.value, t.acEvent),
                  })
                }
                className={INPUT}
              >
                {ACCOUNTING_PROVIDERS.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </select>
            </div>
            {t.acEvent === 'stock_low' && (
              <label className="flex flex-wrap items-center gap-2">
                Avisar cuando queden
                <input
                  type="number"
                  min={0}
                  value={t.acThreshold}
                  onChange={(e) => setT({ acThreshold: e.target.value })}
                  placeholder="mínimo del producto"
                  className={INPUT}
                />
                unidades o menos (vacío = el mínimo de cada producto)
              </label>
            )}
            <p className="text-micro text-ink-muted">
              Cortex se entera cuando sincroniza con el programa (cada 15 minutos), así que sale a
              los pocos minutos. «Se vence» y los pagos que Siigo no registra como recibo salen en
              el repaso diario. La primera carga no dispara nada. La fila de partida es la factura
              (o el recibo, la nota o el cliente): usa {'{{numero}}'}, {'{{cliente}}'},{' '}
              {'{{saldo}}'}, {'{{total}}'}, {'{{estado}}'} y {'{{hoy}}'}.
              {!tracker && ' Todavía no existe esa tabla: conecta el programa en Integraciones.'}
            </p>
          </div>
        )}
        {t.type === 'row_updated' && (
          <div className="flex flex-wrap gap-2">
            <FieldSelect value={t.field} onChange={(v) => setT({ field: v })} />
            <input
              value={t.to}
              onChange={(e) => setT({ to: e.target.value })}
              placeholder="y pasó a… (opcional)"
              className={INPUT}
            />
          </div>
        )}
        {t.type === 'form_submitted' && (
          <select
            value={t.screen}
            onChange={(e) => setT({ screen: e.target.value })}
            className={INPUT}
          >
            <option value="">En cualquier pantalla</option>
            {data.screens.map((s) => (
              <option key={s.slug} value={s.slug}>
                Sólo en «{s.title}»
              </option>
            ))}
          </select>
        )}
        {t.type === 'approval_decided' && (
          <select
            value={t.decision}
            onChange={(e) => setT({ decision: e.target.value })}
            className={INPUT}
          >
            <option value="any">Aprobada o rechazada</option>
            <option value="approved">Sólo si se aprueba</option>
            <option value="rejected">Sólo si se rechaza</option>
          </select>
        )}
        {t.type === 'schedule' && (
          <div className="flex flex-wrap items-center gap-2 text-xs text-ink">
            <select
              value={t.cadence}
              onChange={(e) => setT({ cadence: e.target.value })}
              className={INPUT}
            >
              <option value="daily">Todos los días</option>
              <option value="weekly">Cada semana</option>
            </select>
            {t.cadence === 'weekly' && (
              <select
                value={t.weekday}
                onChange={(e) => setT({ weekday: Number(e.target.value) })}
                className={INPUT}
              >
                {['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'].map(
                  (n, i) => (
                    <option key={n} value={i + 1}>
                      {n}
                    </option>
                  ),
                )}
              </select>
            )}
            a las
            <select
              value={t.hour}
              onChange={(e) => setT({ hour: Number(e.target.value) })}
              className={INPUT}
            >
              {HOURS.map((h) => (
                <option key={h} value={h}>
                  {String(h).padStart(2, '0')}:00
                </option>
              ))}
            </select>
            (hora de Bogotá)
          </div>
        )}
        {t.type === 'rows_poll' && (
          <div className="space-y-2 text-xs text-ink">
            <div className="flex flex-wrap items-center gap-2">
              Cada
              <input
                type="number"
                min={10}
                max={1440}
                value={t.everyMinutes}
                onChange={(e) => setT({ everyMinutes: Number(e.target.value) })}
                className={clsx(INPUT, 'w-20')}
              />
              minutos, hasta
              <input
                type="number"
                min={1}
                max={25}
                value={t.maxRows}
                onChange={(e) => setT({ maxRows: Number(e.target.value) })}
                className={clsx(INPUT, 'w-16')}
              />
              filas por vuelta, y cada fila como mucho cada
              <input
                type="number"
                min={10}
                value={t.perRowMinutes}
                placeholder={String(t.everyMinutes)}
                onChange={(e) => setT({ perRowMinutes: e.target.value })}
                className={clsx(INPUT, 'w-20')}
              />
              minutos.
            </div>
            <div className="flex flex-wrap items-center gap-2">
              Sólo filas cuya fecha
              <FieldSelect value={t.winField} onChange={(v) => setT({ winField: v })} />
              {t.winField && (
                <>
                  (y hora
                  <FieldSelect value={t.winTimeField} onChange={(v) => setT({ winTimeField: v })} />
                  ) esté entre
                  <input
                    type="number"
                    min={0}
                    value={t.winBefore}
                    onChange={(e) => setT({ winBefore: Number(e.target.value) })}
                    className={clsx(INPUT, 'w-16')}
                  />
                  h antes y
                  <input
                    type="number"
                    min={0}
                    value={t.winAfter}
                    onChange={(e) => setT({ winAfter: Number(e.target.value) })}
                    className={clsx(INPUT, 'w-16')}
                  />
                  h después de ahora.
                </>
              )}
            </div>
            <p className="text-micro text-ink-muted">
              Las condiciones de abajo (p. ej. «vuelo tiene valor» y «estado distinto de Aterrizó»)
              deciden qué filas se atienden. Cada fila atendida es una corrida y cuenta en el tope
              diario.
            </p>
          </div>
        )}
        {t.type === 'button' && (
          <div className="flex flex-wrap gap-2">
            <select
              value={t.screen}
              onChange={(e) => setT({ screen: e.target.value })}
              className={INPUT}
            >
              <option value="">¿En qué pantalla?</option>
              {data.screens.map((s) => (
                <option key={s.slug} value={s.slug}>
                  {s.title}
                </option>
              ))}
            </select>
            <input
              value={t.label}
              onChange={(e) => setT({ label: e.target.value })}
              placeholder="Texto del botón"
              maxLength={40}
              className={INPUT}
            />
            <select
              value={t.thenScreen}
              onChange={(e) => setT({ thenScreen: e.target.value })}
              className={INPUT}
              aria-label="Pantalla que se abre después"
            >
              <option value="">Después no abre otra pantalla</option>
              {data.screens.map((s) => (
                <option key={s.slug} value={s.slug}>
                  Después abre «{s.title}»
                </option>
              ))}
            </select>
          </div>
        )}
        {t.type === 'button' && t.thenScreen && (
          <div className="space-y-1.5 rounded-card border border-dashed border-border p-2">
            <p className="text-micro text-ink-muted">
              Valores que ya lleva escritos el formulario de esa pantalla (opcional):
            </p>
            <PairsEditor
              pairs={t.thenPairs}
              onChange={(next) => setT({ thenPairs: next })}
              fields={[]}
              valuePlaceholder="valor fijo"
            />
          </div>
        )}
      </div>

      {!rowless && (
        <div className="space-y-2">
          <h3 className="text-xs font-bold uppercase tracking-wide text-primary">Si</h3>
          {d.conditions.length === 0 && (
            <p className="text-xs text-ink-muted">Sin condiciones: corre siempre.</p>
          )}
          <CondEditor
            conds={d.conditions}
            onChange={(next) => setD({ ...d, conditions: next })}
            fields={fields}
            allowChanged={t.type === 'row_updated' || t.type === 'approval_decided'}
          />
        </div>
      )}

      <div className="space-y-3">
        <h3 className="text-xs font-bold uppercase tracking-wide text-primary">Entonces</h3>
        <p className="text-micro text-ink-muted">
          Puedes usar datos de la fila con llaves: {'{{nombre}}'}, {'{{campo}}'},{' '}
          {'{{antes.campo}}'}, {'{{app}}'}, {'{{enlace}}'}, {'{{motivo}}'}.
        </p>
        {d.actions.map((a, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: acciones de formulario sin id propio
          <div key={i} className="space-y-2 rounded-card border border-border p-3">
            <div className="flex items-center gap-2">
              <select
                value={a.type}
                onChange={(e) =>
                  setD({
                    ...d,
                    actions: d.actions.map((x, j) =>
                      j === i ? { ...emptyAct(e.target.value) } : x,
                    ),
                  })
                }
                className={clsx(INPUT, 'flex-1')}
              >
                {ACTIONS.filter(
                  (x) =>
                    !(rowless && NEEDS_ROW.has(x.type)) &&
                    !(t.type === 'row_deleted' && x.type === 'set_field'),
                ).map((x) => (
                  <option key={x.type} value={x.type}>
                    {x.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className={BTN_DANGER}
                aria-label="Quitar acción"
                disabled={d.actions.length === 1}
                onClick={() => setD({ ...d, actions: d.actions.filter((_, j) => j !== i) })}
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden />
              </button>
            </div>
            <ActionFields
              a={a}
              set={(p) => setA(i, p)}
              data={data}
              fields={fields}
              rowless={rowless}
              triggerSlug={t.tracker}
            />
            {a.type !== 'wait' && (
              <div className="space-y-2 border-t border-border/60 pt-2">
                {i > 0 && !a.ifOn && (
                  <label className="flex items-center gap-2 text-xs text-ink">
                    <input
                      type="checkbox"
                      checked={a.otherwise}
                      onChange={(e) => setA(i, { otherwise: e.target.checked })}
                    />
                    Hacerla sólo si NO se cumplió la condición de la acción anterior («si no»)
                  </label>
                )}
                {!a.otherwise && !rowless && (
                  <label className="flex items-center gap-2 text-xs text-ink">
                    <input
                      type="checkbox"
                      checked={a.ifOn}
                      onChange={(e) =>
                        setA(i, {
                          ifOn: e.target.checked,
                          ifConds:
                            e.target.checked && !a.ifConds.length ? [emptyCond()] : a.ifConds,
                        })
                      }
                    />
                    Hacerla sólo si la fila cumple…
                  </label>
                )}
                {a.ifOn && !a.otherwise && (
                  <CondEditor
                    conds={a.ifConds}
                    onChange={(next) => setA(i, { ifConds: next, ifOn: next.length > 0 })}
                    fields={fields}
                    allowChanged={t.type === 'row_updated' || t.type === 'approval_decided'}
                  />
                )}
              </div>
            )}
          </div>
        ))}
        <button
          type="button"
          className={BTN_SECONDARY}
          disabled={d.actions.length >= 8}
          onClick={() => setD({ ...d, actions: [...d.actions, emptyAct('notify_app_user')] })}
        >
          + Acción
        </button>
      </div>

      {sim && (
        <div className="space-y-1.5 rounded-card bg-surface-2 p-3 text-xs text-ink">
          {sim.ok ? (
            <>
              <p className="font-semibold">
                Simulación{sim.sample ? ` con «${sim.sample}»` : ''} — no se hizo nada.
              </p>
              <p>
                {sim.triggers
                  ? '✓ El disparador aplica.'
                  : '✗ El disparador no aplicaría a esta fila.'}{' '}
                {sim.conditionsOk
                  ? '✓ Se cumplen las condiciones.'
                  : `✗ No se cumple: ${sim.conditionsFailed}`}
              </p>
              {sim.actions.map((x, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: resultado de simulación
                <div key={i} className={x.skipped ? 'text-ink-faint' : 'text-ink-muted'}>
                  <p>
                    {x.skipped ? '○' : '→'} {x.summary}
                  </p>
                  {x.details?.map((line, j) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: líneas de simulación
                    <p key={j} className="pl-4">
                      · {line}
                    </p>
                  ))}
                </div>
              ))}
            </>
          ) : (
            <p className="text-rose">{sim.error}</p>
          )}
        </div>
      )}

      {rehearsal && (
        <div className="space-y-1 rounded-card bg-surface-2 p-3 text-xs text-ink">
          {rehearsal.ok ? (
            rehearsal.text.split('\n').map((line, i) => (
              <p
                key={`${i}:${line}`}
                className={
                  i === 0
                    ? 'font-semibold'
                    : line.startsWith('    ')
                      ? 'pl-4 text-ink-muted'
                      : 'text-ink-muted'
                }
              >
                {line.trim().replace(/^- /, '')}
              </p>
            ))
          ) : (
            <p className="text-rose">{rehearsal.error}</p>
          )}
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={BTN_PRIMARY}
          disabled={busy || !d.name.trim()}
          onClick={() => onSave(d)}
        >
          Guardar
        </button>
        {!rowless && t.tracker && (
          <button
            type="button"
            className={BTN_SECONDARY}
            disabled={rehearsing}
            title="Pasa por la regla todo lo que de verdad ocurrió en la tabla estos días, sin hacer nada"
            onClick={() =>
              startRehearse(async () =>
                setRehearsal(
                  await rehearseAutomationAction(appId, toInput(d), editingId ?? null, 7),
                ),
              )
            }
          >
            {rehearsing ? 'Ensayando…' : 'Ensayar con los últimos 7 días'}
          </button>
        )}
        <button
          type="button"
          className={BTN_SECONDARY}
          disabled={testing}
          onClick={() =>
            startTest(async () =>
              setSim(await testAutomationAction(appId, toInput(d), sampleId || undefined)),
            )
          }
        >
          {sampleId ? 'Probar con esta fila' : 'Probar con una fila de ejemplo'}
        </button>
        {!rowless && t.tracker && (
          <select
            value={sampleId}
            onFocus={() => {
              if (!sampleRows.length)
                void sampleRowsAction(appId, t.tracker).then((r) => r.ok && setSampleRows(r.rows));
            }}
            onChange={(e) => setSampleId(e.target.value)}
            className={INPUT}
            aria-label="Fila para probar"
          >
            <option value="">La fila más reciente</option>
            {sampleRows.map((r) => (
              <option key={r.id} value={r.id}>
                {r.label}
              </option>
            ))}
          </select>
        )}
        <button type="button" className={BTN_SECONDARY} onClick={onCancel}>
          Cancelar
        </button>
      </div>
    </section>
  );
}

function ActionFields({
  a,
  set,
  data,
  fields,
  rowless,
  triggerSlug,
}: {
  a: Act;
  set: (p: Partial<Act>) => void;
  data: AppEditorData;
  fields: Row['fields'];
  rowless: boolean;
  /** La tabla de la regla (de donde se sube o se baja). */
  triggerSlug: string;
}) {
  // Todas las tablas del espacio (no sólo las que usa una pantalla): una relación puede apuntar a cualquiera.
  const everyTracker = data.homeTrackers.length ? data.homeTrackers : data.trackers;
  const fieldsOf = (slug: string): ReadonlyArray<FieldLite> =>
    everyTracker.find((x) => x.slug === slug)?.fields ??
    data.trackers.find((x) => x.slug === slug)?.fields ??
    [];
  const relationFields = fields.filter((f) => f.type === 'relation');
  const numericOf = (list: ReadonlyArray<FieldLite>) =>
    list.filter((f) => f.type === 'number' || f.type === 'money');
  const text = (v: string, on: (s: string) => void, placeholder: string, rows = 0) =>
    rows ? (
      <textarea
        value={v}
        onChange={(e) => on(e.target.value)}
        rows={rows}
        placeholder={placeholder}
        className="w-full resize-y rounded-card border border-border bg-surface px-3 py-2 text-xs text-ink outline-none placeholder:text-ink-faint focus:border-primary"
      />
    ) : (
      <input
        value={v}
        onChange={(e) => on(e.target.value)}
        placeholder={placeholder}
        className={clsx(INPUT, 'w-full')}
      />
    );
  const rolePick = (value: string, on: (s: string) => void) => (
    <select value={value} onChange={(e) => on(e.target.value)} className={INPUT}>
      <option value="">Elige un rol…</option>
      {data.roles.map((r) => (
        <option key={r.key} value={r.key}>
          {r.name}
        </option>
      ))}
    </select>
  );
  const toggle = (list: string[], key: string) =>
    list.includes(key) ? list.filter((x) => x !== key) : [...list, key];
  switch (a.type) {
    case 'set_field':
      return (
        <div className="flex flex-wrap gap-2">
          <select
            value={a.field}
            onChange={(e) => set({ field: e.target.value })}
            className={INPUT}
          >
            <option value="">Campo…</option>
            {fields.map((f) => (
              <option key={f.key} value={f.key}>
                {f.label}
              </option>
            ))}
          </select>
          <input
            value={a.value}
            onChange={(e) => set({ value: e.target.value })}
            placeholder="queda en…"
            className={INPUT}
          />
        </div>
      );
    case 'create_row': {
      const target = data.trackers.find((x) => x.slug === a.tracker);
      return (
        <div className="space-y-2">
          <select
            value={a.tracker}
            onChange={(e) => set({ tracker: e.target.value, pairs: [{ key: '', value: '' }] })}
            className={clsx(INPUT, 'w-full')}
          >
            <option value="">¿En qué tabla?</option>
            {data.trackers.map((x) => (
              <option key={x.slug} value={x.slug}>
                {x.name}
              </option>
            ))}
          </select>
          {a.pairs.map((p, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: pares de formulario
            <div key={i} className="flex flex-wrap gap-2">
              <select
                value={p.key}
                onChange={(e) =>
                  set({
                    pairs: a.pairs.map((x, j) => (j === i ? { ...x, key: e.target.value } : x)),
                  })
                }
                className={INPUT}
              >
                <option value="">Campo…</option>
                {(target?.fields ?? []).map((f) => (
                  <option key={f.key} value={f.key}>
                    {f.label}
                  </option>
                ))}
              </select>
              <input
                value={p.value}
                onChange={(e) =>
                  set({
                    pairs: a.pairs.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)),
                  })
                }
                placeholder="valor o {{campo}}"
                className={INPUT}
              />
            </div>
          ))}
          <button
            type="button"
            className={BTN_SECONDARY}
            onClick={() => set({ pairs: [...a.pairs, { key: '', value: '' }] })}
          >
            + Campo
          </button>
        </div>
      );
    }
    case 'notify_member':
      return (
        <div className="space-y-2">
          {text(a.title, (v) => set({ title: v }), 'Título del aviso')}
          {text(a.body, (v) => set({ body: v }), 'Detalle (opcional)', 2)}
          <label className="flex items-center gap-2 text-xs text-ink">
            <input
              type="checkbox"
              checked={a.admins}
              onChange={(e) => set({ admins: e.target.checked })}
            />{' '}
            A quienes administran la empresa
          </label>
          <div className="flex flex-wrap gap-1.5">
            {data.roles.map((r) => (
              <button
                key={r.key}
                type="button"
                onClick={() => set({ roles: toggle(a.roles, r.key) })}
                className={clsx(
                  'rounded-pill border px-2.5 py-1 text-micro font-semibold',
                  a.roles.includes(r.key)
                    ? 'border-primary bg-primary-soft text-primary-ink'
                    : 'border-border text-ink-muted',
                )}
              >
                Rol {r.name}
              </button>
            ))}
          </div>
          <select
            value=""
            onChange={(e) => e.target.value && set({ members: toggle(a.members, e.target.value) })}
            className={INPUT}
          >
            <option value="">Agregar una persona…</option>
            {data.directory.map((p) => (
              <option key={p.id} value={p.id}>
                {a.members.includes(p.id) ? '✓ ' : ''}
                {p.name}
              </option>
            ))}
          </select>
        </div>
      );
    case 'notify_app_user':
      return (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-2">
            <select
              value={a.toKind}
              onChange={(e) => set({ toKind: e.target.value as 'creator' | 'role' | 'field' })}
              className={INPUT}
            >
              {!rowless && <option value="creator">A quien creó la fila</option>}
              <option value="role">A los de un rol</option>
              {!rowless && <option value="field">A las personas del campo…</option>}
            </select>
            {a.toKind === 'role' && rolePick(a.role, (v) => set({ role: v }))}
            {a.toKind === 'field' && (
              <select
                value={a.toField}
                onChange={(e) => set({ toField: e.target.value })}
                className={INPUT}
              >
                <option value="">Elige el campo con las personas…</option>
                {fields.map((f) => (
                  <option key={f.key} value={f.key}>
                    {f.label}
                  </option>
                ))}
              </select>
            )}
            <select
              value={a.screen}
              onChange={(e) => set({ screen: e.target.value })}
              className={INPUT}
            >
              <option value="">Abre la app</option>
              {data.screens.map((s) => (
                <option key={s.slug} value={s.slug}>
                  Abre «{s.title}»
                </option>
              ))}
            </select>
          </div>
          {text(a.title, (v) => set({ title: v }), 'Título (p. ej. Te rechazaron «{{nombre}}»)')}
          {text(a.body, (v) => set({ body: v }), 'Detalle (opcional)', 2)}
          <p className="text-micro text-ink-muted">
            Llega por push; si la persona no lo tiene activo, le llega por correo.
            {a.toKind === 'field' &&
              ' El campo guarda las personas como referencias separadas por coma (hasta 50); las que no se reconocen se ignoran.'}
          </p>
        </div>
      );
    case 'email':
      return (
        <div className="space-y-2">
          {text(a.emails, (v) => set({ emails: v }), 'Direcciones (separadas por coma)')}
          <div className="flex flex-wrap gap-1.5">
            {data.roles.map((r) => (
              <button
                key={r.key}
                type="button"
                onClick={() => set({ roles: toggle(a.roles, r.key) })}
                className={clsx(
                  'rounded-pill border px-2.5 py-1 text-micro font-semibold',
                  a.roles.includes(r.key)
                    ? 'border-primary bg-primary-soft text-primary-ink'
                    : 'border-border text-ink-muted',
                )}
              >
                Usuarios del rol {r.name}
              </button>
            ))}
          </div>
          {text(a.subject, (v) => set({ subject: v }), 'Asunto')}
          {text(a.body, (v) => set({ body: v }), 'Mensaje', 4)}
        </div>
      );
    case 'webhook':
      return (
        <div className="space-y-1">
          {text(
            a.url,
            (v) => set({ url: v }),
            'https://… (sólo https; nada de direcciones internas)',
          )}
          <p className="text-micro text-ink-muted">
            Se envía un POST con la fila en JSON, firmado con HMAC. Se reintenta si el otro sistema
            cae.
          </p>
        </div>
      );
    case 'update_related': {
      // Subir: el campo de relación de esta tabla → la tabla a la que apunta.
      // Bajar: otra tabla que tiene un campo de relación que apunta a ESTA tabla.
      const upField = relationFields.find((f) => f.key === a.via);
      const downTracker = everyTracker.find((x) => x.slug === a.tracker);
      const downVia = (downTracker?.fields ?? []).filter(
        (f) => f.type === 'relation' && f.tracker === triggerSlug,
      );
      const targetSlug = a.dir === 'up' ? (upField?.tracker ?? '') : a.tracker;
      return (
        <div className="space-y-2">
          <select
            value={a.dir}
            onChange={(e) =>
              set({
                dir: e.target.value as 'up' | 'down',
                via: '',
                tracker: '',
                pairs: [{ key: '', value: '' }],
                where: [],
              })
            }
            className={clsx(INPUT, 'w-full')}
          >
            <option value="up">
              Subir: la fila a la que apunta esta fila (la atención → su vuelo)
            </option>
            <option value="down">
              Bajar: todas las filas que apuntan a esta fila (el vuelo → sus atenciones)
            </option>
          </select>
          {a.dir === 'up' ? (
            <select
              value={a.via}
              onChange={(e) => set({ via: e.target.value, pairs: [{ key: '', value: '' }] })}
              className={clsx(INPUT, 'w-full')}
            >
              <option value="">¿Por cuál relación se sube?</option>
              {relationFields.map((f) => (
                <option key={f.key} value={f.key}>
                  {f.label}
                  {f.tracker
                    ? ` → ${everyTracker.find((x) => x.slug === f.tracker)?.name ?? f.tracker}`
                    : ''}
                </option>
              ))}
            </select>
          ) : (
            <div className="flex flex-wrap gap-2">
              <select
                value={a.tracker}
                onChange={(e) =>
                  set({
                    tracker: e.target.value,
                    via: '',
                    pairs: [{ key: '', value: '' }],
                    where: [],
                  })
                }
                className={INPUT}
              >
                <option value="">¿Qué tabla baja?</option>
                {everyTracker
                  .filter((x) =>
                    x.fields.some((f) => f.type === 'relation' && f.tracker === triggerSlug),
                  )
                  .map((x) => (
                    <option key={x.slug} value={x.slug}>
                      {x.name}
                    </option>
                  ))}
              </select>
              {a.tracker && (
                <select
                  value={a.via}
                  onChange={(e) => set({ via: e.target.value })}
                  className={INPUT}
                >
                  <option value="">¿Qué campo apunta aquí?</option>
                  {downVia.map((f) => (
                    <option key={f.key} value={f.key}>
                      {f.label}
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}
          {a.dir === 'down' && a.tracker && (
            <div className="space-y-1.5">
              <p className="text-micro text-ink-muted">
                Sólo las que cumplan (opcional; vacío = todas las que apuntan a esta fila):
              </p>
              <CondEditor
                conds={a.where}
                onChange={(next) => set({ where: next })}
                fields={fieldsOf(a.tracker)}
              />
            </div>
          )}
          {targetSlug && (
            <>
              <p className="text-micro text-ink-muted">En esas filas, cambiar:</p>
              <PairsEditor
                pairs={a.pairs}
                onChange={(next) => set({ pairs: next })}
                fields={fieldsOf(targetSlug)}
              />
            </>
          )}
          {a.dir === 'down' && (
            <label className="flex items-center gap-2 text-xs text-ink">
              Tope de filas
              <input
                type="number"
                min={1}
                max={200}
                value={a.max}
                placeholder="50"
                onChange={(e) => set({ max: e.target.value })}
                className={clsx(INPUT, 'w-20')}
              />
              (si hay más, se cambian las primeras y el historial avisa)
            </label>
          )}
          <p className="text-micro text-ink-muted">
            Lo que ya está como pides no se toca. Valores fijos o {'{{campo}}'} de la fila que
            disparó la regla.
          </p>
        </div>
      );
    }
    case 'update_rows': {
      const target = fieldsOf(a.tracker);
      return (
        <div className="space-y-2">
          <select
            value={a.tracker}
            onChange={(e) =>
              set({
                tracker: e.target.value,
                pairs: [{ key: '', value: '' }],
                where: [emptyCond()],
              })
            }
            className={clsx(INPUT, 'w-full')}
          >
            <option value="">¿En qué tabla?</option>
            {everyTracker.map((x) => (
              <option key={x.slug} value={x.slug}>
                {x.name}
              </option>
            ))}
          </select>
          {a.tracker && (
            <>
              <p className="text-micro text-ink-muted">
                Las filas que cumplan (puedes comparar con {'{{campo}}'} de la fila que disparó):
              </p>
              <CondEditor
                conds={a.where}
                onChange={(next) => set({ where: next })}
                fields={target}
              />
              <p className="text-micro text-ink-muted">En esas filas, cambiar:</p>
              <PairsEditor
                pairs={a.pairs}
                onChange={(next) => set({ pairs: next })}
                fields={target}
              />
              <label className="flex items-center gap-2 text-xs text-ink">
                Tope de filas
                <input
                  type="number"
                  min={1}
                  max={200}
                  value={a.max}
                  placeholder="50"
                  onChange={(e) => set({ max: e.target.value })}
                  className={clsx(INPUT, 'w-20')}
                />
                (si hay más, se cambian las primeras y el historial avisa)
              </label>
            </>
          )}
        </div>
      );
    }
    case 'rollup': {
      const rel = relationFields.find((f) => f.key === a.via);
      const parent = rel?.tracker ? fieldsOf(rel.tracker) : [];
      const parentName = rel?.tracker
        ? (everyTracker.find((x) => x.slug === rel.tracker)?.name ?? rel.tracker)
        : 'la fila padre';
      const parentNumeric = numericOf(parent);
      return (
        <div className="space-y-2">
          <select
            value={a.via}
            onChange={(e) => set({ via: e.target.value, target: '' })}
            className={clsx(INPUT, 'w-full')}
          >
            <option value="">¿A qué fila padre se acumula? (relación de esta fila)</option>
            {relationFields.map((f) => (
              <option key={f.key} value={f.key}>
                {f.label}
                {f.tracker
                  ? ` → ${everyTracker.find((x) => x.slug === f.tracker)?.name ?? f.tracker}`
                  : ''}
              </option>
            ))}
          </select>
          <div className="flex flex-wrap items-center gap-2">
            <select value={a.op} onChange={(e) => set({ op: e.target.value })} className={INPUT}>
              {ROLLUP_OPS.map((o) => (
                <option key={o.op} value={o.op}>
                  {o.label}
                </option>
              ))}
            </select>
            {a.op !== 'count' && (
              <select
                value={a.rollField}
                onChange={(e) => set({ rollField: e.target.value })}
                className={INPUT}
              >
                <option value="">Campo de número o dinero de esta tabla…</option>
                {numericOf(fields).map((f) => (
                  <option key={f.key} value={f.key}>
                    {f.label}
                  </option>
                ))}
              </select>
            )}
            <span className="text-xs text-ink-muted">de todas sus filas hijas, y guardarlo en</span>
            {parentNumeric.length || !rel ? (
              <select
                value={a.target}
                onChange={(e) => set({ target: e.target.value })}
                className={INPUT}
              >
                <option value="">Campo de {parentName}…</option>
                {parentNumeric.map((f) => (
                  <option key={f.key} value={f.key}>
                    {f.label}
                  </option>
                ))}
              </select>
            ) : (
              <input
                value={a.target}
                onChange={(e) => set({ target: e.target.value })}
                placeholder="llave del campo (número o dinero)"
                className={INPUT}
              />
            )}
          </div>
          <p className="text-micro text-ink-muted">
            Sólo cuentan las hijas que cumplan (opcional):
          </p>
          <CondEditor conds={a.where} onChange={(next) => set({ where: next })} fields={fields} />
          <p className="text-micro text-ink-muted">
            Se recalcula siempre desde todas las hijas, así que correrla dos veces da lo mismo. Para
            que el total siga todos los cambios, crea la misma regla para «Se crea», «Cambia» y «Se
            borra» una fila.
          </p>
        </div>
      );
    }
    case 'ledger_payable': {
      return (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2 text-xs text-ink">
            Valor a pagar
            <select
              value={a.lpAmount}
              onChange={(e) => set({ lpAmount: e.target.value })}
              className={INPUT}
            >
              <option value="">Campo de número o dinero…</option>
              {numericOf(fields).map((f) => (
                <option key={f.key} value={f.key}>
                  {f.label}
                </option>
              ))}
            </select>
            en
            <input
              value={a.lpCurrency}
              maxLength={3}
              onChange={(e) => set({ lpCurrency: e.target.value.toUpperCase() })}
              className={clsx(INPUT, 'w-16')}
            />
          </div>
          {text(
            a.lpCounterparty,
            (v) => set({ lpCounterparty: v }),
            'A quién se le debe (p. ej. {{proveedor}})',
          )}
          {text(
            a.lpDescription,
            (v) => set({ lpDescription: v }),
            'Concepto (p. ej. Equipo {{equipo}} · vuelo {{vuelo}})',
          )}
          <div className="flex flex-wrap items-center gap-2 text-xs text-ink">
            Fecha del costo
            <select
              value={a.lpDate}
              onChange={(e) => set({ lpDate: e.target.value })}
              className={INPUT}
            >
              <option value="">Hoy (al correr la regla)</option>
              {fields
                .filter((f) => f.type === 'date')
                .map((f) => (
                  <option key={f.key} value={f.key}>
                    {f.label}
                  </option>
                ))}
            </select>
            vence a los
            <input
              type="number"
              min={0}
              max={180}
              value={a.lpDueDays}
              onChange={(e) => set({ lpDueDays: e.target.value })}
              className={clsx(INPUT, 'w-16')}
            />
            días
            <select
              value={a.lpCategory}
              onChange={(e) => set({ lpCategory: e.target.value })}
              className={INPUT}
            >
              {LEDGER_PAYABLE_CATEGORIES.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>
          <p className="text-micro text-ink-muted">
            Queda en el libro de plata como cuenta por pagar probable (la proyección de caja la ve).
            Si la fila cambia, se actualiza la misma; si el valor queda en cero, se anula; una ya
            pagada no se toca. Úsala con «Se crea» y «Cambia» una fila.
          </p>
        </div>
      );
    }
    case 'report': {
      const tFields = a.tracker ? fieldsOf(a.tracker) : [];
      const dateFields = tFields.filter((f) => f.type === 'date');
      const metricFields = numericOf(tFields);
      const setMetric = (i: number, p: Partial<Act['rMetrics'][number]>) =>
        set({ rMetrics: a.rMetrics.map((m, j) => (j === i ? { ...m, ...p } : m)) });
      return (
        <div className="space-y-3">
          {text(
            a.title,
            (v) => set({ title: v }),
            'Título del reporte (p. ej. Costo de equipos por proveedor)',
          )}
          <div className="flex flex-wrap items-center gap-2 text-xs text-ink">
            El reporte sale de
            <select
              value={a.rSource}
              onChange={(e) => set({ rSource: e.target.value as 'query' | 'screen' })}
              className={INPUT}
            >
              <option value="query">una consulta sobre una tabla (suma, conteo…)</option>
              <option value="screen">una pantalla de la app, tal cual</option>
            </select>
          </div>
          {a.rSource === 'screen' ? (
            <select
              value={a.screen}
              onChange={(e) => set({ screen: e.target.value })}
              className={clsx(INPUT, 'w-full')}
            >
              <option value="">Elige la pantalla…</option>
              {data.screens.map((sc) => (
                <option key={sc.slug} value={sc.slug}>
                  {sc.title}
                </option>
              ))}
            </select>
          ) : (
            <div className="space-y-2">
              <select
                value={a.tracker}
                onChange={(e) =>
                  set({
                    tracker: e.target.value,
                    rGroupBy: '',
                    where: [],
                    rMetrics: [{ op: 'sum', field: '', label: '' }],
                  })
                }
                className={clsx(INPUT, 'w-full')}
              >
                <option value="">¿De qué tabla?</option>
                {everyTracker.map((x) => (
                  <option key={x.slug} value={x.slug}>
                    {x.name}
                  </option>
                ))}
              </select>
              {a.tracker && (
                <>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-ink">
                    Agrupar por
                    <select
                      value={a.rGroupBy}
                      onChange={(e) => set({ rGroupBy: e.target.value })}
                      className={INPUT}
                    >
                      <option value="">(sin agrupar: un solo total)</option>
                      {tFields.map((f) => (
                        <option key={f.key} value={f.key}>
                          {f.label}
                        </option>
                      ))}
                    </select>
                    ordenado por
                    <select
                      value={a.rSort}
                      onChange={(e) => set({ rSort: e.target.value as 'desc' | 'asc' | 'label' })}
                      className={INPUT}
                    >
                      <option value="desc">la primera cifra, de mayor a menor</option>
                      <option value="asc">la primera cifra, de menor a mayor</option>
                      <option value="label">orden alfabético</option>
                    </select>
                  </div>
                  <p className="text-micro text-ink-muted">Cifras (hasta 4):</p>
                  {a.rMetrics.map((m, i) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: filas de formulario sin id propio
                    <div key={i} className="flex flex-wrap items-center gap-2">
                      <select
                        value={m.op}
                        onChange={(e) => setMetric(i, { op: e.target.value })}
                        className={INPUT}
                      >
                        {ROLLUP_OPS.map((o) => (
                          <option key={o.op} value={o.op}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                      {m.op !== 'count' && (
                        <select
                          value={m.field}
                          onChange={(e) => setMetric(i, { field: e.target.value })}
                          className={INPUT}
                        >
                          <option value="">Campo de número o dinero…</option>
                          {metricFields.map((f) => (
                            <option key={f.key} value={f.key}>
                              {f.label}
                            </option>
                          ))}
                        </select>
                      )}
                      <input
                        value={m.label}
                        onChange={(e) => setMetric(i, { label: e.target.value })}
                        placeholder="Título de la columna (opcional)"
                        className={clsx(INPUT, 'w-56')}
                      />
                      <button
                        type="button"
                        className={BTN_DANGER}
                        aria-label="Quitar cifra"
                        disabled={a.rMetrics.length === 1}
                        onClick={() => set({ rMetrics: a.rMetrics.filter((_, j) => j !== i) })}
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden />
                      </button>
                    </div>
                  ))}
                  {a.rMetrics.length < 4 && (
                    <button
                      type="button"
                      className={BTN_SECONDARY}
                      onClick={() =>
                        set({ rMetrics: [...a.rMetrics, { op: 'count', field: '', label: '' }] })
                      }
                    >
                      + Otra cifra
                    </button>
                  )}
                  <label className="flex flex-wrap items-center gap-2 text-xs text-ink">
                    <input
                      type="checkbox"
                      checked={a.rRangeOn}
                      onChange={(e) => set({ rRangeOn: e.target.checked })}
                    />
                    Sólo filas cuya fecha cae en
                    <select
                      value={a.rRangePreset}
                      onChange={(e) => set({ rRangePreset: e.target.value })}
                      className={INPUT}
                      disabled={!a.rRangeOn}
                    >
                      {REPORT_PRESETS.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.label}
                        </option>
                      ))}
                    </select>
                    según
                    <select
                      value={a.rRangeField}
                      onChange={(e) => set({ rRangeField: e.target.value })}
                      className={INPUT}
                      disabled={!a.rRangeOn}
                    >
                      <option value="created_at">la fecha en que se creó la fila</option>
                      <option value="updated_at">la fecha en que se cambió por última vez</option>
                      {dateFields.map((f) => (
                        <option key={f.key} value={f.key}>
                          {f.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <p className="text-micro text-ink-muted">Sólo filas que cumplan (opcional):</p>
                  <CondEditor
                    conds={a.where}
                    onChange={(next) => set({ where: next })}
                    fields={tFields}
                  />
                  <label className="flex items-center gap-2 text-xs text-ink">
                    <input
                      type="checkbox"
                      checked={a.rDetail}
                      onChange={(e) => set({ rDetail: e.target.checked })}
                    />
                    Agregar una hoja de detalle con las filas que lo componen (en los adjuntos)
                  </label>
                </>
              )}
            </div>
          )}
          <div className="space-y-2 border-t border-border/60 pt-2">
            <p className="text-micro font-semibold text-ink">¿A quién se le manda?</p>
            {text(a.emails, (v) => set({ emails: v }), 'Correos, separados por coma (opcional)')}
            <div className="flex flex-wrap gap-3">
              {data.roles.map((r) => (
                <label key={r.key} className="flex items-center gap-1.5 text-xs text-ink">
                  <input
                    type="checkbox"
                    checked={a.roles.includes(r.key)}
                    onChange={() => set({ roles: toggle(a.roles, r.key) })}
                  />
                  Rol {r.name}
                </label>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-4 text-xs text-ink">
              <span>Adjuntar:</span>
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={a.rXlsx}
                  onChange={(e) => set({ rXlsx: e.target.checked })}
                />
                Excel
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={a.rPdf}
                  onChange={(e) => set({ rPdf: e.target.checked })}
                />
                PDF
              </label>
              <span className="text-ink-muted">(la tabla siempre va en el cuerpo del correo)</span>
            </div>
            {text(
              a.subject,
              (v) => set({ subject: v }),
              'Asunto (opcional; por defecto el título y el período)',
            )}
            {text(
              a.body,
              (v) => set({ body: v }),
              'Una frase de contexto sobre la tabla (opcional)',
              2,
            )}
            <div className="flex flex-wrap items-center gap-3 text-xs text-ink">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={a.rSkipEmpty}
                  onChange={(e) => set({ rSkipEmpty: e.target.checked })}
                />
                No mandar si no hubo movimiento
              </label>
              <label className="flex items-center gap-2">
                Tope por día si no es un horario
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={a.rMaxPerDay}
                  placeholder="3"
                  onChange={(e) => set({ rMaxPerDay: e.target.value })}
                  className={clsx(INPUT, 'w-16')}
                />
              </label>
            </div>
            <p className="text-micro text-ink-muted">
              Ej.: «cada lunes a las 7, a Gerencia, el costo de equipos por proveedor de la semana
              pasada» = disparador «A una hora» semanal + esta acción con la tabla de equipos,
              agrupada por proveedor, suma del costo, rango «La semana pasada». Cada envío queda en
              el historial de la regla con su rango, sus filas y sus destinatarios.
            </p>
          </div>
        </div>
      );
    }
    case 'accounting_draft_invoice': {
      const setItem = (i: number, p: Partial<Act['iItems'][number]>) =>
        set({ iItems: a.iItems.map((x, j) => (j === i ? { ...x, ...p } : x)) });
      const rel = relationFields.find((f) => f.key === a.iVia);
      const customerFields = rel?.tracker ? fieldsOf(rel.tracker) : fields;
      return (
        <div className="space-y-3">
          <div className="rounded-card bg-amber-soft px-3 py-2 text-micro text-amber">
            Esto NO emite nada: arma la prefactura y la deja en «Por enviar a Siigo». Sólo cuando
            una persona la aprueba se crea en Siigo.
          </div>
          <p className="text-micro font-semibold text-ink">Cliente</p>
          <div className="flex flex-wrap items-center gap-2 text-xs text-ink">
            El cliente está en
            <select
              value={a.iVia}
              onChange={(e) => set({ iVia: e.target.value })}
              className={INPUT}
            >
              <option value="">esta misma fila</option>
              {relationFields.map((f) => (
                <option key={f.key} value={f.key}>
                  la fila a la que apunta «{f.label}»
                </option>
              ))}
            </select>
          </div>
          {text(
            a.iTaxId,
            (v) => set({ iTaxId: v }),
            'NIT del cliente: {{nit}} (un campo) o un valor fijo',
          )}
          {text(a.iName, (v) => set({ iName: v }), 'Nombre del cliente (opcional): {{cliente}}')}
          <p className="text-micro text-ink-muted">
            Campos disponibles:{' '}
            {customerFields
              .slice(0, 12)
              .map((f) => `{{${f.key}}}`)
              .join(' ')}
          </p>
          <p className="text-micro font-semibold text-ink">Ítems (hasta 10)</p>
          {a.iItems.map((it, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: filas de formulario sin id propio
            <div key={i} className="space-y-2 rounded-card border border-border/70 p-2">
              <div className="flex items-center gap-2">
                <input
                  value={it.description}
                  onChange={(e) => setItem(i, { description: e.target.value })}
                  placeholder="Descripción: Atención a {{aerolinea}} · {{vuelo}}"
                  className={clsx(INPUT, 'flex-1')}
                />
                <button
                  type="button"
                  className={BTN_DANGER}
                  aria-label="Quitar ítem"
                  disabled={a.iItems.length === 1}
                  onClick={() => set({ iItems: a.iItems.filter((_, j) => j !== i) })}
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden />
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                <input
                  value={it.productCode}
                  onChange={(e) => setItem(i, { productCode: e.target.value })}
                  placeholder="Código en Siigo (p. ej. SERV-001)"
                  className={clsx(INPUT, 'w-48')}
                />
                <input
                  value={it.quantity}
                  onChange={(e) => setItem(i, { quantity: e.target.value })}
                  placeholder="Cantidad: {{kilos}} o =..."
                  className={clsx(INPUT, 'w-44')}
                />
                <input
                  value={it.unitPrice}
                  onChange={(e) => setItem(i, { unitPrice: e.target.value })}
                  placeholder="Precio unitario: 0,80"
                  className={clsx(INPUT, 'w-44')}
                />
                <select
                  value={it.taxRate}
                  onChange={(e) => setItem(i, { taxRate: e.target.value })}
                  className={INPUT}
                >
                  {TAX_RATE_OPTIONS.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          ))}
          {a.iItems.length < 10 && (
            <button
              type="button"
              className={BTN_SECONDARY}
              onClick={() => set({ iItems: [...a.iItems, emptyInvoiceItem()] })}
            >
              + Otro ítem
            </button>
          )}
          <p className="text-micro text-ink-muted">
            Cantidad y precio aceptan un número, un campo ({'{{kilos}}'}) o una fórmula que empieza
            por = (por ejemplo {'={{kilos}} * 0,80'}; sólo + − × ÷ y paréntesis). Un ítem con
            cantidad cero se deja fuera.
          </p>
          <div className="flex flex-wrap items-center gap-2 text-xs text-ink">
            Los precios están en
            <input
              value={a.iCurrency}
              onChange={(e) => set({ iCurrency: e.target.value.toUpperCase().slice(0, 3) })}
              className={clsx(INPUT, 'w-20')}
              placeholder="COP"
            />
            {a.iCurrency.toUpperCase() !== 'COP' && (
              <>
                con TRM
                <input
                  value={a.iTrm}
                  onChange={(e) => set({ iTrm: e.target.value })}
                  placeholder="4100 o {{trm}}"
                  className={clsx(INPUT, 'w-36')}
                />
                (pesos por cada {a.iCurrency || 'unidad'}; la prefactura queda en pesos)
              </>
            )}
          </div>
          {text(
            a.body,
            (v) => set({ body: v }),
            'Observaciones de la factura (opcional): Vuelo {{vuelo}} del {{fecha}}',
            2,
          )}
          <div className="flex flex-wrap items-center gap-2 text-xs text-ink">
            Pago
            <select
              value={a.iPayForm}
              onChange={(e) => set({ iPayForm: e.target.value as 'contado' | 'credito' })}
              className={INPUT}
            >
              <option value="contado">de contado</option>
              <option value="credito">a crédito</option>
            </select>
            {a.iPayForm === 'credito' && (
              <>
                a
                <input
                  type="number"
                  min={0}
                  max={365}
                  value={a.iPayDays}
                  onChange={(e) => set({ iPayDays: e.target.value })}
                  className={clsx(INPUT, 'w-20')}
                />
                días
              </>
            )}
          </div>
          <details className="text-xs text-ink">
            <summary className="cursor-pointer text-ink-muted">
              Opciones de Siigo y de la fila (opcional)
            </summary>
            <div className="mt-2 space-y-2">
              <div className="flex flex-wrap gap-2">
                <input
                  value={a.iDocType}
                  onChange={(e) => set({ iDocType: e.target.value })}
                  placeholder="Id del tipo de documento (FV)"
                  className={clsx(INPUT, 'w-56')}
                />
                <input
                  value={a.iSeller}
                  onChange={(e) => set({ iSeller: e.target.value })}
                  placeholder="Id del vendedor"
                  className={clsx(INPUT, 'w-40')}
                />
                <input
                  value={a.iPayType}
                  onChange={(e) => set({ iPayType: e.target.value })}
                  placeholder="Id de la forma de pago"
                  className={clsx(INPUT, 'w-48')}
                />
              </div>
              <p className="text-micro text-ink-muted">
                Vacíos = se usan los que Siigo tenga activos. Al aprobar, la persona elige si la
                factura además se envía a la DIAN o queda creada en Siigo sin enviar.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                Al crearla en Siigo, escribir el número de factura en
                <select
                  value={a.iWbNumber}
                  onChange={(e) => set({ iWbNumber: e.target.value })}
                  className={INPUT}
                >
                  <option value="">(no escribirlo)</option>
                  {fields
                    .filter((f) => f.type === 'text' || f.type === 'long_text')
                    .map((f) => (
                      <option key={f.key} value={f.key}>
                        {f.label}
                      </option>
                    ))}
                </select>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                Y marcar el estado en
                <select
                  value={a.iWbField}
                  onChange={(e) => set({ iWbField: e.target.value })}
                  className={INPUT}
                >
                  <option value="">(no marcarlo)</option>
                  {fields.map((f) => (
                    <option key={f.key} value={f.key}>
                      {f.label}
                    </option>
                  ))}
                </select>
                <input
                  value={a.iWbPending}
                  onChange={(e) => set({ iWbPending: e.target.value })}
                  placeholder="al armar: Por facturar"
                  className={clsx(INPUT, 'w-48')}
                />
                <input
                  value={a.iWbCreated}
                  onChange={(e) => set({ iWbCreated: e.target.value })}
                  placeholder="al crear: Facturada"
                  className={clsx(INPUT, 'w-44')}
                />
              </div>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={a.admins}
                  onChange={(e) => set({ admins: e.target.checked })}
                />
                Avisar a los administradores de la empresa
              </label>
              <div className="flex flex-wrap gap-3">
                {data.roles.map((r) => (
                  <label key={r.key} className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={a.roles.includes(r.key)}
                      onChange={() => set({ roles: toggle(a.roles, r.key) })}
                    />
                    Avisar al rol {r.name}
                  </label>
                ))}
              </div>
            </div>
          </details>
          <p className="text-micro text-ink-muted">
            Una fila genera UNA sola prefactura por esta regla, aunque la regla corra de nuevo. Se
            revisan en «Por enviar a Siigo» (menú Comercial).
          </p>
        </div>
      );
    }
    case 'accounting_upsert_customer':
    case 'accounting_draft_receipt':
    case 'accounting_draft_credit_note': {
      const rel = relationFields.find((f) => f.key === a.iVia);
      const customerFields = rel?.tracker ? fieldsOf(rel.tracker) : fields;
      const kindText =
        a.type === 'accounting_upsert_customer'
          ? 'un cliente (tercero)'
          : a.type === 'accounting_draft_receipt'
            ? 'un recibo de caja'
            : 'una nota crédito';
      const viaPick = (
        <div className="flex flex-wrap items-center gap-2 text-xs text-ink">
          Los datos del cliente están en
          <select value={a.iVia} onChange={(e) => set({ iVia: e.target.value })} className={INPUT}>
            <option value="">esta misma fila</option>
            {relationFields.map((f) => (
              <option key={f.key} value={f.key}>
                la fila a la que apunta «{f.label}»
              </option>
            ))}
          </select>
        </div>
      );
      return (
        <div className="space-y-3">
          <div className="rounded-card bg-amber-soft px-3 py-2 text-micro text-amber">
            Esto NO envía nada a Siigo: arma {kindText} y lo deja en «Por enviar a Siigo». Sólo
            cuando una persona lo aprueba llega a Siigo.
          </div>
          <p className="text-micro text-ink-muted">
            Campos disponibles:{' '}
            {(a.type === 'accounting_draft_credit_note' ? fields : customerFields)
              .slice(0, 12)
              .map((f) => `{{${f.key}}}`)
              .join(' ')}
          </p>
          {a.type === 'accounting_upsert_customer' && (
            <>
              {viaPick}
              {text(
                a.iTaxId,
                (v) => set({ iTaxId: v }),
                'NIT o cédula: {{nit}} (el dígito de verificación se calcula solo)',
              )}
              {text(a.oName, (v) => set({ oName: v }), 'Nombre o razón social: {{cliente}}')}
              {text(a.oEmail, (v) => set({ oEmail: v }), 'Correo (Siigo lo exige): {{correo}}')}
              {text(a.oPhone, (v) => set({ oPhone: v }), 'Teléfono (Siigo lo exige): {{telefono}}')}
              {text(
                a.oAddress,
                (v) => set({ oAddress: v }),
                'Dirección (Siigo la exige): {{direccion}}',
              )}
              {text(
                a.oCity,
                (v) => set({ oCity: v }),
                'Ciudad: Bogotá, Medellín… o código DANE de 5 dígitos',
              )}
              <select
                value={a.oRegime}
                onChange={(e) => set({ oRegime: e.target.value })}
                className={INPUT}
              >
                <option value="no_responsable">No responsable de IVA</option>
                <option value="responsable_iva">Responsable de IVA</option>
              </select>
              <p className="text-micro text-ink-muted">
                Si el NIT ya está en Siigo no se crea nada ni se pisa nada. Lo que falte (ciudad,
                teléfono…) lo completa quien revisa en la bandeja.
              </p>
            </>
          )}
          {a.type === 'accounting_draft_receipt' && (
            <>
              {viaPick}
              {text(a.iTaxId, (v) => set({ iTaxId: v }), 'NIT del cliente que pagó: {{nit}}')}
              {text(
                a.oAmount,
                (v) => set({ oAmount: v }),
                'Valor del pago: {{valor}} (un campo) o una fórmula =…',
              )}
              {text(a.oDate, (v) => set({ oDate: v }), 'Fecha del pago: {{fecha}} (vacío = hoy)')}
              {text(
                a.oInvoices,
                (v) => set({ oInvoices: v }),
                'Facturas a cruzar: FV-1-68, FV-1-70 (vacío = todas las facturas con saldo del cliente, la que vence primero)',
              )}
              {text(
                a.oReference,
                (v) => set({ oReference: v }),
                'Referencia (opcional): {{referencia}}',
              )}
              {text(
                a.oBank,
                (v) => set({ oBank: v }),
                'Cuenta o banco (opcional, para elegir la forma de pago en Siigo)',
              )}
              <p className="text-micro text-ink-muted">
                El pago se aplica a las facturas con saldo sin pasarse de lo que cada una debe; si
                sobra, queda marcado para que quien revisa decida (anticipo).
              </p>
            </>
          )}
          {a.type === 'accounting_draft_credit_note' && (
            <>
              {text(
                a.oInvoices,
                (v) => set({ oInvoices: v }),
                'Factura que se afecta: {{factura}} (por ejemplo FV-1-68)',
              )}
              <select
                value={a.oReason}
                onChange={(e) => set({ oReason: e.target.value })}
                className={INPUT}
              >
                <option value="2">Anulación de la factura electrónica</option>
                <option value="1">Devolución parcial de bienes o servicio</option>
                <option value="3">Rebaja o descuento</option>
                <option value="4">Ajuste de precio</option>
                <option value="6">Descuento por pronto pago</option>
                <option value="7">Descuento por volumen</option>
              </select>
              {text(a.oDate, (v) => set({ oDate: v }), 'Fecha de la nota (vacío = hoy)')}
              {text(
                a.oReference,
                (v) => set({ oReference: v }),
                'Observaciones: Anulada por {{motivo}}',
              )}
              <p className="text-micro text-ink-muted">
                Copia todas las líneas de la factura (anular o devolver todo). Al aprobar, la
                persona elige si la nota además se envía a la DIAN.
              </p>
            </>
          )}
          <details className="rounded-card border border-border px-3 py-2">
            <summary className="cursor-pointer text-xs font-semibold text-ink">
              Al aprobarse en Siigo, avisar y marcar la fila
            </summary>
            <div className="mt-2 space-y-2 text-xs text-ink">
              <div className="flex flex-wrap items-center gap-2">
                Escribir el número del documento de Siigo en
                <select
                  value={a.iWbNumber}
                  onChange={(e) => set({ iWbNumber: e.target.value })}
                  className={INPUT}
                >
                  <option value="">(no escribirlo)</option>
                  {fields
                    .filter((f) => f.type === 'text' || f.type === 'long_text')
                    .map((f) => (
                      <option key={f.key} value={f.key}>
                        {f.label}
                      </option>
                    ))}
                </select>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                Y marcar el estado en
                <select
                  value={a.iWbField}
                  onChange={(e) => set({ iWbField: e.target.value })}
                  className={INPUT}
                >
                  <option value="">(no marcarlo)</option>
                  {fields.map((f) => (
                    <option key={f.key} value={f.key}>
                      {f.label}
                    </option>
                  ))}
                </select>
                <input
                  value={a.iWbPending}
                  onChange={(e) => set({ iWbPending: e.target.value })}
                  placeholder="al armar: Recibo por registrar"
                  className={clsx(INPUT, 'w-52')}
                />
                <input
                  value={a.iWbCreated}
                  onChange={(e) => set({ iWbCreated: e.target.value })}
                  placeholder="al aprobar: Registrado"
                  className={clsx(INPUT, 'w-44')}
                />
              </div>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={a.admins}
                  onChange={(e) => set({ admins: e.target.checked })}
                />
                Avisar a los administradores de la empresa que hay algo por revisar
              </label>
              <div className="flex flex-wrap gap-3">
                {data.roles.map((r) => (
                  <label key={r.key} className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={a.roles.includes(r.key)}
                      onChange={() => set({ roles: toggle(a.roles, r.key) })}
                    />
                    Avisar al rol {r.name}
                  </label>
                ))}
              </div>
            </div>
          </details>
          <p className="text-micro text-ink-muted">
            Una fila genera UN solo borrador de este tipo por esta regla. Se revisan en «Por enviar
            a Siigo» (menú Comercial).
          </p>
        </div>
      );
    }
    case 'wait':
      return (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2 text-xs text-ink">
            Esperar
            <input
              type="number"
              min={1}
              value={a.waitAmount}
              onChange={(e) => set({ waitAmount: e.target.value })}
              className={clsx(INPUT, 'w-20')}
            />
            <select
              value={a.waitUnit}
              onChange={(e) => set({ waitUnit: e.target.value as 'm' | 'h' | 'd' })}
              className={INPUT}
            >
              <option value="m">minutos</option>
              <option value="h">horas</option>
              <option value="d">días</option>
            </select>
            y volver a leer la fila.
          </div>
          {!rowless && (
            <>
              <select
                value={a.stillMode}
                onChange={(e) =>
                  set({
                    stillMode: e.target.value as 'rule' | 'always' | 'custom',
                    stillConds:
                      e.target.value === 'custom' && !a.stillConds.length
                        ? [emptyCond()]
                        : a.stillConds,
                  })
                }
                className={clsx(INPUT, 'w-full')}
              >
                <option value="rule">
                  Seguir sólo si todavía cumple las condiciones de la regla
                </option>
                <option value="custom">Seguir sólo si cumple estas otras condiciones</option>
                <option value="always">Seguir siempre</option>
              </select>
              {a.stillMode === 'custom' && (
                <CondEditor
                  conds={a.stillConds}
                  onChange={(next) => set({ stillConds: next })}
                  fields={fields}
                />
              )}
            </>
          )}
          <p className="text-micro text-ink-muted">
            Lo que pongas DESPUÉS de esta espera corre cuando pase el tiempo, con la fila como esté
            entonces. Si ya no cumple, la regla termina ahí y el historial lo dice.
          </p>
        </div>
      );
    default:
      return (
        <AskCortexEditor
          instruction={a.instruction}
          writesMode={a.writesMode}
          writesFields={a.writesFields}
          allow={a.allow}
          fields={fields.map((f) => ({ key: f.key, label: f.label }))}
          hasRow={!rowless}
          onChange={(p) => set(p)}
        />
      );
  }
}
