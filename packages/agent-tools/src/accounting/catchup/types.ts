/**
 * «PONER LA CONTABILIDAD AL DÍA»: LAS FORMAS.
 *
 * Todo lo de aquí es una fotografía de lo que otras partes de Cortex ya
 * calculan (revisor, cola de duplicados, banco, cierre, libro, por pagar,
 * sincronización). Una fuente que no se pudo leer llega como `undefined`: el
 * plan lo dice («no pude leerlo») y no la cuenta como resuelta.
 */

export type CatchupStepKey =
  | 'sync'
  | 'bank_statements'
  | 'bank_unmatched'
  | 'uncategorized'
  | 'duplicates'
  | 'review'
  | 'unsupported'
  | 'crosscheck'
  | 'close';

export interface CatchupProgram {
  provider: string;
  name: string;
  lastRunAt: string | null;
  status: 'ok' | 'partial' | 'error' | null;
  error: string | null;
}

export interface CatchupBankAccount {
  name: string;
  /** Hasta qué día llegan sus movimientos importados (AAAA-MM-DD). */
  lastDate: string | null;
}

export interface CatchupClosePeriod {
  period: string;
  status: 'abierto' | 'en_cierre' | 'cerrado';
  /** Todas las tareas del mes están listas: sólo falta cerrarlo. */
  ready: boolean;
  pending: number;
  total: number;
  missing: string[];
}

export interface CatchupInput {
  /** AAAA-MM-DD, hoy en Bogotá. */
  today: string;
  /** Pasos que no aplican porque el módulo está apagado. */
  skip?: CatchupStepKey[];
  /** Programas contables conectados. Vacío: no hay con quién sincronizar. */
  programs?: CatchupProgram[];
  bank?: {
    accounts: CatchupBankAccount[];
    unmatched: { count: number; amount: number };
  };
  uncategorized?: { byMonth: Array<{ period: string; count: number; amount: number }> };
  duplicates?: { open: number; countingTwice: number };
  review?: { open: number; high: number; money: number; topTitle?: string };
  unsupported?: { count: number; amount: number; oldestOn: string | null };
  crosscheck?: {
    programName: string;
    runOn: string;
    over: number;
    compared: number;
    unavailable: number;
    /** Frases ya escritas de las diferencias, la mayor primero. */
    worst: string[];
  };
  /** Los últimos meses completos, del más viejo al más nuevo. */
  close?: {
    periods: CatchupClosePeriod[];
    /** El mes cerrado más reciente que existe (aunque sea más viejo que la ventana), AAAA-MM. */
    lastClosed: string | null;
  };
}

export interface CatchupAction {
  toolId: string;
  label: string;
  input: Record<string, unknown>;
}

export interface CatchupStep {
  key: CatchupStepKey;
  /** 1 es lo primero que conviene hacer. */
  order: number;
  /** Una orden concreta: «Categoriza 14 movimientos de noviembre». */
  title: string;
  /** Por qué importa. */
  why: string;
  count: number;
  /** Plata en juego, en pesos completos; null si no aplica. */
  amount: number | null;
  /** Qué hacer, en una frase. */
  recommendation: string;
  /** Dónde se resuelve. */
  href: string;
  /** Cuando existe una herramienta que lo hace, la acción directa. */
  action?: CatchupAction;
  /** Una frase lista para mandarle a Cortex en el chat. */
  prompt?: string;
  severity: 'alta' | 'media' | 'baja';
}

export interface CatchupDoneItem {
  key: CatchupStepKey;
  label: string;
}

export interface CatchupPlan {
  today: string;
  /** 0–100: de lo que se pudo revisar, cuánto ya está resuelto. */
  percent: number;
  /** El último día de la contabilidad cerrada (mes cerrado más reciente), o null si ninguno. */
  closedThrough: string | null;
  /** El día hasta el que llegan los extractos de TODAS las cuentas del banco, o null. */
  reconciledThrough: string | null;
  steps: CatchupStep[];
  done: CatchupDoneItem[];
  /** Lo que no se pudo leer: no se cuenta ni como hecho ni como pendiente. */
  unreadable: Array<{ key: CatchupStepKey; label: string }>;
  /** Plata sumada de los pasos que la tienen. */
  moneyAtStake: number;
}

export type RecommendationTone = 'bad' | 'warn' | 'info';

export interface Recommendation {
  key: string;
  tone: RecommendationTone;
  title: string;
  detail: string;
  /** De qué dato sale, para que se pueda comprobar. */
  source: string;
  href: string;
}

export interface RecommendationInput {
  today: string;
  /** Cartera vencida por cliente (con saldo y mora). */
  overdue?: Array<{ client: string; balance: number; daysOverdue: number }>;
  /** Facturas de proveedor que faltan por pagar, con vencimiento. */
  payables?: Array<{ supplier: string; amount: number; dueOn: string | null }>;
  unsupported?: { count: number; amount: number; oldestOn: string | null };
  /** Obligaciones tributarias pendientes. */
  taxes?: Array<{ title: string; dueOn: string }>;
  crosscheck?: { programName: string; over: number; worst: string[] };
  programs?: CatchupProgram[];
}
