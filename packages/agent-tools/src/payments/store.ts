import { NotFoundError, ValidationError } from '@cortex/core';
import type { SupabaseClient } from '@supabase/supabase-js';
import { nitDv, normalizeNit } from '../clients/shape';
import { findClientByNit } from '../clients/store';
import { bogotaToday } from '../commitments/shape';
import { isRepeat } from '../facts/candidates';
import { type Decisions, NO_DECISIONS } from '../facts/identity';
import { loadDecisions } from '../facts/reviews';
import {
  COUNTED_STATES,
  type ClientMatchState,
  MATCH_DAY_WINDOW,
  type Movement,
  type PaymentKind,
  type PaymentSourceInput,
  type PaymentState,
  currencyBucket,
  daysBetween,
  describeDisagreement,
  movementsAgree,
  paymentSourceColumns,
  requireCurrency,
  signedAmount,
  sourceIdentity,
  sourceLabel,
  weightedAgeDays,
} from './shape';
import { sheetReceivables } from './sheet-receivables';

/**
 * Toda lectura y toda escritura de pagos, en un módulo.
 *
 * DOS PUERTAS DE ESCRITURA, NOMBRADAS EN LA CABECERA DE LA 0098:
 *
 *   `writePayment`          es lo único que inserta o actualiza public.payments.
 *   `recordPaymentReport`   es lo único que inserta public.payment_reports, y
 *                           es además el emparejador entero.
 *
 * `writePayment` tiene exactamente tres llamantes: `recordPaymentReport`, que
 * crea o enlaza, `resolvePaymentDispute`, que exige una persona, y
 * `applyPaymentToInvoice`, que también la exige y sólo rellena la factura que
 * le faltaba a un pago (la conciliación del extracto). Eso es lo que
 * hace que las cinco reglas de la reconciliación no puedan tener cuatro
 * implementaciones distintas:
 *
 *   dos fuentes que coinciden enlazan y suben la confianza, nunca el importe,
 *   dos que discrepan dejan el pago en disputa y fuera de todas las cifras,
 *   la jerarquía ordena la cola pero no aparece en ninguna escritura,
 *   sólo una persona resuelve,
 *   y las monedas no se cruzan jamás.
 *
 * ESTE MÓDULO NO IMPORTA `../documents/store`, A PROPÓSITO. El puente en el otro
 * sentido sí existe — al confirmar un comprobante se registra su reporte, ver
 * `./receipt.ts` —, así que importarlo aquí cerraría un ciclo entre dos módulos
 * que se escriben el uno al otro. Lo único que se necesitaba de allí es
 * `resolveClientByNit`, y de él vive una copia corta y comentada más abajo.
 *
 * `db` es siempre un handle con alcance de espacio de trabajo (0064). Nada aquí
 * filtra por organization_id a mano y nada aquí debería recibir un cliente
 * crudo.
 */

// ---------------------------------------------------------------------------
// Filas
// ---------------------------------------------------------------------------

export const PAYMENT_COLUMNS =
  'id, kind, amount, currency, paid_on, client_id, client_nit, client_match_state, extraction_id, invoice_number, state, source_count, disputed_at, dispute_note, resolved_at, resolved_by, resolution_note, created_at, updated_at';

export const REPORT_COLUMNS =
  'id, payment_id, kind, amount, currency, paid_on, client_id, client_nit, client_match_state, extraction_id, invoice_number, reference, note, source_kind, source_system, source_read_at, source_user_id, source_document_id, source_chunk_id, source_quote, source_ref, created_by, created_at';

/** Lo poco que la cartera necesita de una factura ya confirmada (0076). */
const INVOICE_COLUMNS =
  'id, doc_type, review_state, doc_number, client_id, counterparty_name, counterparty_nit, total_amount, currency, issued_on, due_on';

export interface PaymentRow {
  id: string;
  kind: PaymentKind;
  amount: number | string;
  currency: string;
  paid_on: string;
  client_id: string | null;
  client_nit: string | null;
  client_match_state: ClientMatchState;
  extraction_id: string | null;
  invoice_number: string | null;
  state: PaymentState;
  source_count: number;
  disputed_at: string | null;
  dispute_note: string | null;
  resolved_at: string | null;
  resolved_by: string | null;
  resolution_note: string | null;
  created_at: string;
  updated_at: string;
  /** Puesto por `hydratePayments`. Nunca se guarda. */
  client_name?: string | null;
}

export interface PaymentReportRow {
  id: string;
  payment_id: string | null;
  kind: PaymentKind;
  amount: number | string;
  currency: string;
  paid_on: string;
  client_id: string | null;
  client_nit: string | null;
  client_match_state: ClientMatchState;
  extraction_id: string | null;
  invoice_number: string | null;
  reference: string | null;
  note: string | null;
  source_kind: 'manual' | 'system' | 'document';
  source_system: string | null;
  source_read_at: string | null;
  source_user_id: string | null;
  source_document_id: string | null;
  source_chunk_id: string | null;
  source_quote: string | null;
  source_ref: string | null;
  created_by: string | null;
  created_at: string;
}

/** PostgREST devuelve `numeric` como número o como cadena según el driver. */
export function num(value: number | string | null | undefined): number | null {
  if (value == null) return null;
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

function amountOf(row: { amount: number | string }): number {
  return num(row.amount) ?? 0;
}

function movementOf(row: {
  kind: PaymentKind;
  amount: number | string;
  currency: string;
  paid_on: string;
}): Movement {
  return {
    kind: row.kind,
    amount: amountOf(row),
    currency: row.currency,
    paidOn: row.paid_on,
  };
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

// ---------------------------------------------------------------------------
// La única puerta a public.payments
// ---------------------------------------------------------------------------

/**
 * Insertar o actualizar un pago. NADA MÁS ESCRIBE EN ESTA TABLA.
 *
 * No es una comodidad: es dónde vive la garantía. Mientras esta función sea el
 * único sitio con un `.from('payments').insert(` o `.update(`, la pregunta
 * "¿puede algo mover un importe sin dejar rastro de qué fuente lo dijo?" se
 * responde leyendo sus dos llamantes, y no auditando el paquete entero.
 */
async function writePayment(
  db: SupabaseClient,
  input: { id: string | null; values: Record<string, unknown> },
): Promise<PaymentRow> {
  const values = { ...input.values, updated_at: new Date().toISOString() };
  if (input.id) {
    const { data, error } = await db
      .from('payments')
      .update(values)
      .eq('id', input.id)
      .select(PAYMENT_COLUMNS)
      .single();
    if (error) throw error;
    return data as PaymentRow;
  }
  const { data, error } = await db.from('payments').insert(values).select(PAYMENT_COLUMNS).single();
  if (error) throw error;
  return data as PaymentRow;
}

// ---------------------------------------------------------------------------
// Qué cliente es, por NIT y por nada más
// ---------------------------------------------------------------------------

/**
 * Gemelo corto de `resolveClientByNit` en documents/store.ts.
 *
 * Existe aquí, y no importado de allí, porque documents/store importa este
 * módulo por el puente del comprobante y el ciclo sería real. La lógica es la
 * misma y la razón también: el NIT es el único identificador que una empresa
 * colombiana no comparte con otra, y un nombre no lo es. Emparejar "Coltrans
 * S.A.S." con "Coltrans Express Ltda." no produce un hueco visible, produce el
 * saldo de un cliente cargado a otro.
 *
 * `clients.tax_id` guarda los dígitos SIN el de verificación (0075) y un
 * documento suele imprimirlo CON él, así que se reintenta sin el último dígito
 * sólo cuando ese dígito es exactamente el que el resto del número implica. Eso
 * es un checksum que cuadra, no una suposición.
 */
async function resolveNitToClient(
  db: SupabaseClient,
  nit: string,
): Promise<{ clientId: string | null; state: ClientMatchState }> {
  const digits = normalizeNit(nit);
  if (digits.length < 5) return { clientId: null, state: 'no_nit' };

  const candidates = [digits];
  const body = digits.slice(0, -1);
  if (body.length >= 4 && nitDv(body) === Number(digits.slice(-1))) candidates.push(body);

  for (const candidate of candidates) {
    try {
      const hit = await findClientByNit(db, candidate);
      if (hit) return { clientId: hit.id, state: 'matched' };
    } catch {
      // Tabla ausente, o dos filas con el mismo NIT: ninguna de las dos se
      // resuelve eligiendo una.
      return { clientId: null, state: 'unmatched' };
    }
  }
  return { clientId: null, state: 'unmatched' };
}

// ---------------------------------------------------------------------------
// Registrar lo que dice una fuente
// ---------------------------------------------------------------------------

export interface RecordPaymentReportInput {
  source: PaymentSourceInput;
  kind?: PaymentKind;
  amount: number;
  /** Tres letras. Sin default y sin excepciones. */
  currency: string;
  /** El día del abono, YYYY-MM-DD. */
  paidOn: string;
  /** Sólo si ya viene resuelto (la pantalla eligió el cliente de la lista). */
  clientId?: string | null;
  /** En cualquier formato; se compara dígito a dígito. */
  clientNit?: string | null;
  /** La factura que paga, cuando se sabe cuál. */
  extractionId?: string | null;
  invoiceNumber?: string | null;
  reference?: string | null;
  note?: string | null;
  /** El identificador que la fuente le dio al movimiento. La clave de reimportación. */
  sourceRef?: string | null;
  createdBy?: string | null;
}

export type RecordOutcome = 'duplicate' | 'created' | 'agreed' | 'disputed';

export interface RecordPaymentReportResult {
  outcome: RecordOutcome;
  /** Nulo sólo cuando el reporte ya estaba: no se escribió nada. */
  report: PaymentReportRow | null;
  payment: PaymentRow | null;
  /** Qué pasó, en español, para decírselo a quien lo pidió. */
  note: string;
}

/**
 * Una fuente dice que entró dinero. LA ÚNICA PUERTA A public.payment_reports, y
 * el emparejador entero.
 *
 * El orden importa y es el de las cinco reglas:
 *
 *   0. Un reporte con el mismo `source_ref` de la misma fuente YA ESTÁ. No se
 *      escribe nada y no se cuenta nada: reimportar el mismo mes de Siigo es un
 *      no-op. Se comprueba antes y lo respalda el índice único de la 0098, que
 *      es quien gana cuando dos importaciones corren a la vez.
 *
 *   1. Si ya hay un pago del que este reporte está hablando, SE ENLAZA. Sube
 *      `source_count` y el importe no se toca. Sin esto, el día que se conecte
 *      el banco encima del contable la cartera se duplica en silencio.
 *
 *   2. Si lo que dice no coincide con lo que ya estaba, el pago pasa a
 *      `disputed` y sale de todas las cifras. No se promedia, no se elige por
 *      rango, no se corrige el importe: es un hecho pendiente, no un número
 *      aproximado.
 *
 *   3. `sourceRank` no aparece en ninguna línea de esta función, y es a
 *      propósito.
 *
 *   5. Nunca se cruza una moneda con otra: `currency` entra en la identidad del
 *      movimiento antes que cualquier otra cosa.
 */
export async function recordPaymentReport(
  db: SupabaseClient,
  input: RecordPaymentReportInput,
): Promise<RecordPaymentReportResult> {
  const kind: PaymentKind = input.kind ?? 'payment';
  const currency = requireCurrency(input.currency);
  const amount = input.amount;
  if (!Number.isFinite(amount) || amount < 0) {
    throw new ValidationError(
      'Un pago necesita un importe: un número mayor o igual que cero. Si lo que hubo fue una devolución, regístralo como anulación y el signo lo pone Cortex.',
    );
  }
  if (!ISO_DATE.test(input.paidOn ?? '')) {
    throw new ValidationError(
      'Un pago necesita el día en que se pagó, en formato AAAA-MM-DD. El día que se leyó del sistema no sirve: son dos fechas distintas y sólo una es la del dinero.',
    );
  }
  const source = paymentSourceColumns(input.source);
  const sourceRef = input.sourceRef?.trim().slice(0, 200) || null;

  // --- 0. ¿Ya lo sabíamos? -------------------------------------------------
  if (sourceRef) {
    const existing = await findReportBySourceRef(
      db,
      source.source_kind,
      source.source_system,
      sourceRef,
    );
    if (existing) {
      return {
        outcome: 'duplicate',
        report: null,
        payment: existing.payment_id ? await getPayment(db, existing.payment_id) : null,
        note: `Ese movimiento ya estaba registrado (${sourceRef}). No se duplicó nada.`,
      };
    }
  }

  // --- A quién ------------------------------------------------------------
  let clientId = input.clientId ?? null;
  let clientNit = input.clientNit ? normalizeNit(input.clientNit) : null;
  let clientMatch: ClientMatchState = clientId ? 'matched' : 'no_nit';
  if (!clientId && clientNit) {
    const resolved = await resolveNitToClient(db, clientNit);
    clientId = resolved.clientId;
    clientMatch = resolved.state;
  }
  if (clientId && !clientNit) clientNit = null;

  const movement: Movement = { kind, amount, currency, paidOn: input.paidOn };

  // --- 1 y 2. ¿De qué pago está hablando? ---------------------------------
  const candidate = await findCandidatePayment(db, {
    movement,
    clientId,
    extractionId: input.extractionId ?? null,
    invoiceNumber: input.invoiceNumber ?? null,
    sourceIdentityKey: sourceIdentity({
      source_kind: source.source_kind,
      source_system: source.source_system,
      source_user_id: source.source_user_id,
      source_document_id: source.source_document_id,
    }),
  });

  let payment: PaymentRow;
  let outcome: RecordOutcome;
  let note: string;

  if (!candidate) {
    payment = await writePayment(db, {
      id: null,
      values: {
        kind,
        amount,
        currency,
        paid_on: input.paidOn,
        client_id: clientId,
        client_nit: clientNit,
        client_match_state: clientMatch,
        extraction_id: input.extractionId ?? null,
        invoice_number: input.invoiceNumber?.slice(0, 120) ?? null,
        state: 'reported',
        source_count: 1,
      },
    });
    outcome = 'created';
    note = `Registrado como pago nuevo, dicho por ${sourceLabel(source.source_kind, source.source_system)}. Cuenta desde ya, y contará más el día que una segunda fuente lo confirme.`;
  } else if (movementsAgree(movementOf(candidate.payment), movement)) {
    // REGLA 1. Dos fuentes que coinciden suman confianza, NO importe. Se enlaza
    // y se sube el contador de fuentes; `amount` no aparece en este update.
    payment = await writePayment(db, {
      id: candidate.payment.id,
      values: {
        source_count: candidate.distinctSources + 1,
        state: candidate.payment.state === 'disputed' ? 'disputed' : 'confirmed',
        // Lo que la segunda fuente sí puede aportar es lo que faltaba: la
        // factura o el cliente que la primera no supo nombrar. Rellenar un
        // hueco no es sobreescribir un dato.
        ...(candidate.payment.extraction_id == null && input.extractionId
          ? { extraction_id: input.extractionId }
          : {}),
        ...(candidate.payment.client_id == null && clientId
          ? { client_id: clientId, client_nit: clientNit, client_match_state: clientMatch }
          : {}),
      },
    });
    outcome = 'agreed';
    note = `Coincide con un pago que ya estaba: ahora lo dicen ${candidate.distinctSources + 1} fuentes distintas. El importe no cambió — dos fuentes que coinciden suman confianza, no dinero.`;
  } else {
    // REGLA 2. Discrepan. Ni media, ni rango, ni "gana el banco": fuera de toda
    // cifra hasta que una persona mire las dos versiones.
    const disagreement = describeDisagreement(
      { ...movementOf(candidate.payment), sourceLabel: candidate.standingSourceLabel },
      { ...movement, sourceLabel: sourceLabel(source.source_kind, source.source_system) },
    );
    payment = await writePayment(db, {
      id: candidate.payment.id,
      values: {
        state: 'disputed',
        disputed_at: new Date().toISOString(),
        dispute_note: disagreement.slice(0, 1000),
        source_count: candidate.distinctSources + 1,
        // Ni el importe, ni la moneda, ni la fecha se tocan. Lo que estaba
        // escrito sigue escrito; lo que llegó está en su reporte.
      },
    });
    outcome = 'disputed';
    note = `Dos fuentes dicen cosas distintas, así que este pago queda EN DISPUTA y no entra en ninguna cifra hasta que alguien decida. ${disagreement}`;
  }

  // --- El reporte, siempre, diga lo que diga ------------------------------
  const { data, error } = await db
    .from('payment_reports')
    .insert({
      payment_id: payment.id,
      kind,
      amount,
      currency,
      paid_on: input.paidOn,
      client_id: clientId,
      client_nit: clientNit,
      client_match_state: clientMatch,
      extraction_id: input.extractionId ?? null,
      invoice_number: input.invoiceNumber?.slice(0, 120) ?? null,
      reference: input.reference?.slice(0, 200) ?? null,
      note: input.note?.slice(0, 1000) ?? null,
      source_ref: sourceRef,
      created_by: input.createdBy ?? null,
      ...source,
    })
    .select(REPORT_COLUMNS)
    .single();

  if (error) {
    // El índice único de la 0098 llegó primero: otra importación escribió este
    // mismo movimiento mientras esta corría. Es el resultado correcto, no un
    // fallo — pero el pago que acabamos de tocar ya no le pertenece a nadie
    // nuevo, así que se devuelve tal cual quedó.
    if ((error as { code?: string }).code === '23505') {
      return {
        outcome: 'duplicate',
        report: null,
        payment: await getPayment(db, payment.id),
        note: `Ese movimiento ya estaba registrado (${sourceRef ?? 'misma referencia'}). No se duplicó nada.`,
      };
    }
    throw error;
  }

  return { outcome, report: data as PaymentReportRow, payment, note };
}

async function findReportBySourceRef(
  db: SupabaseClient,
  sourceKind: string,
  sourceSystem: string | null,
  sourceRef: string,
): Promise<PaymentReportRow | null> {
  let q = db
    .from('payment_reports')
    .select(REPORT_COLUMNS)
    .eq('source_kind', sourceKind)
    .eq('source_ref', sourceRef);
  q = sourceSystem == null ? q.is('source_system', null) : q.eq('source_system', sourceSystem);
  const { data, error } = await q.limit(1);
  if (error) throw error;
  return ((data ?? []) as PaymentReportRow[])[0] ?? null;
}

export async function getPayment(db: SupabaseClient, id: string): Promise<PaymentRow | null> {
  const { data, error } = await db
    .from('payments')
    .select(PAYMENT_COLUMNS)
    .eq('id', id)
    .maybeSingle();
  if (error) throw error;
  return (data as PaymentRow | null) ?? null;
}

// ---------------------------------------------------------------------------
// ¿De qué pago está hablando esta fuente?
// ---------------------------------------------------------------------------

interface Candidate {
  payment: PaymentRow;
  /** Cuántas fuentes distintas hablan ya de él. */
  distinctSources: number;
  /** Cómo se llama la fuente que sostiene el importe actual, para la frase. */
  standingSourceLabel: string;
}

/**
 * El pago existente del que este reporte está hablando, o nada.
 *
 * LA IDENTIDAD DE UN MOVIMIENTO NO INCLUYE SU IMPORTE, y ese es el detalle del
 * que depende toda la regla 2. Si dos reportes sólo se consideraran "el mismo
 * pago" cuando sus importes coinciden, una discrepancia nunca produciría una
 * disputa: produciría dos pagos, y la cartera quedaría mal por la diferencia,
 * en silencio, que es exactamente el fallo que este esquema existe para evitar.
 *
 * Así que la identidad es: la misma moneda, la misma clase de movimiento, el
 * mismo cliente (o la misma factura, cuando no hay cliente), un día cercano, y
 * que NO SE CONTRADIGAN sobre qué factura pagan. Que una fuente nombre la
 * factura y la otra calle no es una contradicción — es lo normal: el extracto
 * del banco trae una referencia y el asiento del contable trae el número de
 * factura, y hablan del mismo abono.
 *
 * CUANDO LA DUDA ES REAL, SE ELIGE LA DISPUTA Y NO EL PAGO NUEVO. Dos abonos
 * distintos del mismo cliente, la misma semana, en la misma moneda, vistos por
 * dos fuentes distintas, se marcan como desacuerdo y una persona los separa.
 * La asimetría es deliberada: una disputa es un hueco VISIBLE que alguien mira
 * en un minuto, y un pago duplicado es una cartera equivocada que no mira
 * nadie, porque ya parece un número plausible.
 *
 * Y NUNCA SE EMPAREJA CON UN PAGO DEL QUE LA MISMA FUENTE YA HABLÓ. Siigo
 * diciendo dos cosas del mismo día son dos movimientos suyos, no una fuente
 * contradiciéndose; para eso está `source_ref`.
 */
async function findCandidatePayment(
  db: SupabaseClient,
  input: {
    movement: Movement;
    clientId: string | null;
    extractionId: string | null;
    invoiceNumber: string | null;
    sourceIdentityKey: string;
  },
): Promise<Candidate | null> {
  const { movement } = input;
  const from = shiftDays(movement.paidOn, -MATCH_DAY_WINDOW);
  const to = shiftDays(movement.paidOn, MATCH_DAY_WINDOW);
  if (!from || !to) return null;

  let q = db
    .from('payments')
    .select(PAYMENT_COLUMNS)
    .eq('currency', movement.currency)
    .eq('kind', movement.kind)
    .in('state', ['reported', 'confirmed', 'disputed'])
    .gte('paid_on', from)
    .lte('paid_on', to);

  // El cliente es la red más ancha de las dos y por eso va primero: una fuente
  // que nombra la factura y otra que sólo nombra al cliente tienen que poder
  // encontrarse. Sin cliente queda la factura; sin ninguno de los dos no hay
  // identidad que emparejar y el reporte crea su propio pago.
  if (input.clientId) q = q.eq('client_id', input.clientId);
  else if (input.extractionId) q = q.eq('extraction_id', input.extractionId);
  else return null;

  const { data, error } = await q.limit(50);
  if (error) throw error;
  const rows = (data ?? []) as PaymentRow[];
  if (rows.length === 0) return null;

  const reportsBy = await reportsFor(
    db,
    rows.map((r) => r.id),
  );

  const scored: Candidate[] = [];
  for (const payment of rows) {
    const reports = reportsBy.get(payment.id) ?? [];
    const identities = new Set(reports.map((r) => sourceIdentity(r)));
    if (identities.has(input.sourceIdentityKey)) continue;

    // La única forma de descartar un candidato por la factura es que las dos
    // partes nombren una Y NO SEA LA MISMA. El silencio de una de ellas no
    // contradice nada.
    const extractionConflict =
      input.extractionId != null &&
      payment.extraction_id != null &&
      payment.extraction_id !== input.extractionId;
    const invoiceConflict =
      input.invoiceNumber != null &&
      payment.invoice_number != null &&
      payment.invoice_number !== input.invoiceNumber;
    if (extractionConflict || invoiceConflict) continue;

    scored.push({
      payment,
      distinctSources: Math.max(identities.size, payment.source_count ?? 1),
      standingSourceLabel: standingLabel(reports),
    });
  }

  if (scored.length === 0) return null;
  // Uno que coincida exacto antes que uno que discrepe: enlazar es siempre
  // mejor noticia que abrir una disputa, y si hay dos candidatos y uno cuadra,
  // el que cuadra es del que está hablando.
  return scored.find((c) => movementsAgree(movementOf(c.payment), movement)) ?? scored[0] ?? null;
}

function standingLabel(reports: PaymentReportRow[]): string {
  const first = reports[0];
  if (!first) return 'lo ya registrado';
  return sourceLabel(first.source_kind, first.source_system);
}

function shiftDays(date: string, days: number): string | null {
  const t = Date.parse(`${date}T00:00:00Z`);
  if (Number.isNaN(t)) return null;
  return new Date(t + days * 86_400_000).toISOString().slice(0, 10);
}

export async function reportsFor(
  db: SupabaseClient,
  paymentIds: string[],
): Promise<Map<string, PaymentReportRow[]>> {
  const out = new Map<string, PaymentReportRow[]>();
  if (paymentIds.length === 0) return out;
  const { data, error } = await db
    .from('payment_reports')
    .select(REPORT_COLUMNS)
    .in('payment_id', paymentIds)
    .order('created_at', { ascending: true })
    .limit(1000);
  if (error) throw error;
  for (const row of (data ?? []) as PaymentReportRow[]) {
    if (!row.payment_id) continue;
    const list = out.get(row.payment_id) ?? [];
    list.push(row);
    out.set(row.payment_id, list);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Resolver, que sólo hace una persona
// ---------------------------------------------------------------------------

export interface ResolveDisputeInput {
  paymentId: string;
  /** Quién decide. Sin esto no hay fila posible: `payments_resolved_needs_human`. */
  userId: string;
  decision: 'settle' | 'discard';
  /** El importe que la persona da por bueno. Sólo para 'settle'. */
  amount?: number | null;
  currency?: string | null;
  paidOn?: string | null;
  note?: string | null;
}

/**
 * Una persona mira las dos versiones y dice cuál vale.
 *
 * ES EL ÚNICO CAMINO FUERA DE `disputed`. No hay trabajo nocturno que lo haga,
 * no hay regla que lo haga al llegar una tercera fuente, y no hay jerarquía que
 * lo haga: `sourceRank` sólo ordenó la lista que esta persona está mirando y
 * marcó una casilla por defecto. Todo lo demás sería un número que nadie
 * volvería a auditar porque ya parece plausible.
 */
export async function resolvePaymentDispute(
  db: SupabaseClient,
  input: ResolveDisputeInput,
): Promise<PaymentRow> {
  if (!input.userId) {
    throw new ValidationError(
      'Resolver una disputa tiene que llevar el nombre de quien la resolvió.',
    );
  }
  const payment = await getPayment(db, input.paymentId);
  if (!payment) throw new NotFoundError('Ese pago ya no existe.');

  const now = new Date().toISOString();
  if (input.decision === 'discard') {
    return writePayment(db, {
      id: payment.id,
      values: {
        state: 'discarded',
        resolved_at: now,
        resolved_by: input.userId,
        resolution_note: input.note?.slice(0, 1000) ?? null,
      },
    });
  }

  const values: Record<string, unknown> = {
    state: 'confirmed',
    resolved_at: now,
    resolved_by: input.userId,
    resolution_note: input.note?.slice(0, 1000) ?? null,
    disputed_at: null,
    dispute_note: null,
  };
  // Sólo lo que la persona escribió a mano cambia el dinero. Un campo omitido
  // deja lo que había: resolver no es reescribir el pago entero.
  if (input.amount != null) {
    if (!Number.isFinite(input.amount) || input.amount < 0) {
      throw new ValidationError(
        'El importe con el que se resuelve tiene que ser un número no negativo.',
      );
    }
    values.amount = input.amount;
  }
  if (input.currency != null) values.currency = requireCurrency(input.currency);
  if (input.paidOn != null) {
    if (!ISO_DATE.test(input.paidOn)) {
      throw new ValidationError('La fecha con la que se resuelve va en formato AAAA-MM-DD.');
    }
    values.paid_on = input.paidOn;
  }
  return writePayment(db, { id: payment.id, values });
}

// ---------------------------------------------------------------------------
// Leerlo
// ---------------------------------------------------------------------------

export interface PaymentFilters {
  state?: PaymentState | PaymentState[];
  clientId?: string;
  extractionId?: string;
  currency?: string;
  paidFrom?: string;
  paidTo?: string;
  limit?: number;
}

export async function listPayments(
  db: SupabaseClient,
  filters: PaymentFilters = {},
): Promise<PaymentRow[]> {
  let q = db.from('payments').select(PAYMENT_COLUMNS);
  if (Array.isArray(filters.state)) q = q.in('state', filters.state);
  else if (filters.state) q = q.eq('state', filters.state);
  if (filters.clientId) q = q.eq('client_id', filters.clientId);
  if (filters.extractionId) q = q.eq('extraction_id', filters.extractionId);
  if (filters.currency) q = q.eq('currency', filters.currency);
  if (filters.paidFrom) q = q.gte('paid_on', filters.paidFrom);
  if (filters.paidTo) q = q.lte('paid_on', filters.paidTo);
  const { data, error } = await q
    .order('paid_on', { ascending: false })
    .limit(Math.min(filters.limit ?? 100, 1000));
  if (error) throw error;
  return (data ?? []) as PaymentRow[];
}

/** Los reportes que llegaron y todavía no son de ningún pago. */
export async function listWaitingReports(
  db: SupabaseClient,
  limit = 50,
): Promise<PaymentReportRow[]> {
  const { data, error } = await db
    .from('payment_reports')
    .select(REPORT_COLUMNS)
    .is('payment_id', null)
    .order('created_at', { ascending: true })
    .limit(Math.min(limit, 500));
  if (error) throw error;
  return (data ?? []) as PaymentReportRow[];
}

/**
 * Ponerle el nombre al cliente. Mismo razonamiento que
 * `documents/store.ts#hydrate`: un saldo sólo es citable si se puede decir en
 * voz alta, y "el pago 8f3c-…-a1" no lo es. Un cliente que no sea visible aquí
 * deja un hueco en vez de filtrar un nombre.
 */
export async function hydratePayments(
  db: SupabaseClient,
  rows: PaymentRow[],
): Promise<PaymentRow[]> {
  const ids = [...new Set(rows.map((r) => r.client_id).filter(Boolean))] as string[];
  if (ids.length === 0) return rows.map((r) => ({ ...r, client_name: null }));
  let names = new Map<string, string>();
  try {
    const { data, error } = await db.from('clients').select('id, name').in('id', ids);
    if (!error) {
      names = new Map(
        ((data ?? []) as Array<{ id: string; name: string }>).map((c) => [c.id, c.name]),
      );
    }
  } catch {
    // Sin tabla de clientes, un pago sigue siendo un pago.
  }
  return rows.map((r) => ({
    ...r,
    client_name: r.client_id ? (names.get(r.client_id) ?? null) : null,
  }));
}

// ---------------------------------------------------------------------------
// La cartera
// ---------------------------------------------------------------------------

export interface ReceivablesCurrency {
  currency: string;
  /** Facturas confirmadas con saldo pendiente. */
  openInvoices: number;
  invoiced: number;
  paid: number;
  outstanding: number;
  /** Edad media ponderada por dinero, en días. Nula si nada tiene fecha. */
  ageDays: number | null;
  overdue: number;
  overdueInvoices: number;
  /** Facturas pagadas de más (o con nota crédito): el cliente tiene saldo a favor. NO restan de la cartera. */
  creditInvoices: number;
  creditBalance: number;
}

export interface ReceivablesResult {
  today: string;
  byCurrency: ReceivablesCurrency[];
  /** Sobre cuántas facturas confirmadas está hecha la cifra. */
  confirmedInvoices: number;
  /** Facturas abiertas traídas de un programa contable conectado (0165), con su saldo. */
  accountingInvoices: number;
  /** De qué programas ('siigo'). */
  accountingSystems: string[];
  /** Facturas abiertas de hojas o tablas declaradas como fuente contable (0239), sin repetir las que ya estaban. */
  sheetInvoices: number;
  /** Cuáles hojas («Hoja: Ventas Medellín»). */
  sheetOrigins: string[];
  /** Facturas que valen distinto en una hoja y en el programa/documento: se avisa, no se suma dos veces. */
  sheetDifferences: number;
  /** Facturas leídas que nadie ha revisado. NO están en la cifra. */
  pendingExcluded: number;
  /** Confirmadas pero sin moneda escrita: no se pueden restar contra nada. */
  withoutCurrency: number;
  /** Pagos en disputa, que no están en ninguna de estas cifras. */
  disputedPayments: number;
  disputedAmount: number;
  /** Pagos que no se pudieron atribuir a una factura, y por tanto no restan. */
  unappliedPayments: number;
  unappliedAmount: number;
  /** Anticipos de clientes (recibos que no pagan una factura concreta): no restan, no son «sin atribuir». */
  advancePayments: number;
  advanceAmount: number;
  truncated: boolean;
  /** La frase honesta, lista para decirse tal cual. */
  sentence: string;
}

const SCAN_LIMIT = 1000;

/**
 * Lo abonado contra cada factura, por factura y moneda. Compartido por la
 * cartera y por el vigilante de facturas vencidas, para que «cuánto se debe de
 * esta factura» tenga UNA respuesta.
 *
 * Un pago sin factura no se reparte entre las abiertas: adivinar a cuál iba es
 * exactamente el tipo de suposición que este módulo no hace. Y el id de la
 * factura solo no basta: un pago importado puede apuntar a una factura en otra
 * moneda, y esa fila tiene que seguir visible como no aplicada en vez de restar
 * en otra unidad.
 */
function applyPayments(payments: PaymentRow[]) {
  const appliedTo = new Map<string, number>();
  const linkedPayments: Array<{ key: string; amount: number }> = [];
  const unlinked: Array<{ invoiceNumber: string | null; amount: number }> = [];
  let unappliedPayments = 0;
  let unappliedAmount = 0;
  for (const p of payments) {
    const signed = signedAmount(p.kind, amountOf(p));
    if (p.extraction_id) {
      const key = `${p.extraction_id}\u0000${currencyBucket('pago', p.currency)}`;
      appliedTo.set(key, (appliedTo.get(key) ?? 0) + signed);
      linkedPayments.push({ key, amount: signed });
    } else {
      unappliedPayments += 1;
      unappliedAmount += signed;
      unlinked.push({ invoiceNumber: p.invoice_number ?? null, amount: signed });
    }
  }
  return { appliedTo, linkedPayments, unlinked, unappliedPayments, unappliedAmount };
}

// ---------------------------------------------------------------------------
// Facturas de un programa contable conectado (0165)
// ---------------------------------------------------------------------------

/**
 * Lo que la cartera lee de una factura traída de Siigo (u otro programa).
 *
 * LA REGLA: el saldo lo dice el programa contable, que ya descontó sus propios
 * recibos, así que a estas facturas NO se les resta nada de `payments` —sería
 * descontar dos veces el mismo abono—. Y una factura que también existe como
 * documento confirmado, con el mismo número, cuenta UNA vez: la del documento,
 * que una persona revisó.
 */
const ACCOUNTING_INVOICE_COLUMNS =
  'id, source_system, doc_number, client_id, client_nit, counterparty_name, currency, total, balance, issued_on, due_on';

interface AccountingInvoiceRow {
  id: string;
  source_system: string;
  doc_number: string;
  client_id: string | null;
  client_nit?: string | null;
  counterparty_name: string | null;
  currency: string;
  total: number | string;
  balance: number | string;
  issued_on: string | null;
  due_on: string | null;
}

/** «FV-2-22», «fv 2 22» y «FV2-22» son el mismo número. */
export function docNumberKey(raw: string | null | undefined): string {
  return (raw ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

async function openAccountingInvoices(
  db: SupabaseClient,
  opts: { clientId?: string; dueBefore?: string },
): Promise<AccountingInvoiceRow[]> {
  let q = db
    .from('accounting_invoices')
    .select(ACCOUNTING_INVOICE_COLUMNS)
    .gt('balance', 0)
    .eq('annulled', false);
  if (opts.clientId) q = q.eq('client_id', opts.clientId);
  if (opts.dueBefore) q = q.lt('due_on', opts.dueBefore);
  const { data, error } = await q.limit(SCAN_LIMIT);
  if (error) throw error;
  return (data ?? []) as AccountingInvoiceRow[];
}

/** Lo que identifica a una factura confirmada como documento, para no contarla dos veces. */
export interface ConfirmedRef {
  key: string;
  clientId: string | null;
  nit: string | null;
  /** Con el id, lo que una persona decidió en la cola de duplicados (0249) aplica a este documento. */
  id?: string | null;
  /** El número tal como viene: distingue «FV-1-68» de «FV-16-8», que `key` confunde. */
  docNumber?: string | null;
  total?: number | null;
  currency?: string | null;
}

/** Las facturas por cobrar confirmadas como documento (número, cliente y NIT). */
async function confirmedReceivableRefs(db: SupabaseClient): Promise<ConfirmedRef[]> {
  const { data, error } = await db
    .from('document_extractions')
    .select('id, doc_number, client_id, counterparty_nit, total_amount, currency')
    .eq('review_state', 'confirmed')
    .eq('doc_type', 'invoice')
    .eq('financial_role', 'receivable')
    .limit(SCAN_LIMIT);
  if (error) throw error;
  return (
    (data ?? []) as Array<{
      id: string;
      doc_number: string | null;
      client_id: string | null;
      counterparty_nit: string | null;
      total_amount: number | string | null;
      currency: string | null;
    }>
  )
    .map((r) => ({
      key: docNumberKey(r.doc_number),
      clientId: r.client_id,
      nit: r.counterparty_nit ? normalizeNit(r.counterparty_nit) : null,
      id: r.id,
      docNumber: r.doc_number,
      total: num(r.total_amount),
      currency: r.currency,
    }))
    .filter((r) => r.key);
}

/**
 * Las facturas de un programa contable que de verdad se suman: sin las que ya
 * existen como documento confirmado (cuenta la del documento) y sin repetidas
 * entre programas (Siigo + otro, o la misma traída dos veces).
 *
 * Quién repite a quién lo decide la regla única de identidad (facts/identity):
 * CUFE, número y tercero, con lo que una persona resolvió en la cola de
 * duplicados (`decisions`) por encima. Lo que la regla deja en duda NO se
 * descarta: cuenta, y el barrido lo pone en la cola.
 */
export function dedupeAccountingInvoices<
  T extends {
    id?: string | null;
    source_system: string;
    doc_number: string;
    client_id: string | null;
    client_nit?: string | null;
    currency: string;
    total?: number | string | null;
  },
>(accounting: T[], confirmed: ConfirmedRef[], decisions: Decisions = NO_DECISIONS): T[] {
  const kept: Array<{ row: T; fact: ReturnType<typeof accountingFact> }> = [];
  const documents = confirmed.map((c) => ({
    ref: c.id ? { table: 'document_extractions', id: c.id } : null,
    system: 'documento',
    docNumber: c.docNumber ?? c.key,
    party: { id: c.clientId, taxId: c.nit },
    // Sin moneda conocida en el documento no se puede decir que sea otra factura por la moneda.
    currency: c.currency ?? null,
    total: c.total ?? null,
  }));
  const ordered = [...accounting].sort(
    (a, b) =>
      a.source_system.localeCompare(b.source_system) || a.doc_number.localeCompare(b.doc_number),
  );
  for (const inv of ordered) {
    const fact = accountingFact(inv);
    if (!docNumberKey(inv.doc_number)) {
      kept.push({ row: inv, fact });
      continue;
    }
    if (documents.some((d) => isRepeat(d, fact, decisions))) continue;
    if (kept.some((k) => isRepeat(k.fact, fact, decisions))) continue;
    kept.push({ row: inv, fact });
  }
  return kept.map((k) => k.row);
}

function accountingFact(inv: {
  id?: string | null;
  source_system: string;
  doc_number: string;
  client_id: string | null;
  client_nit?: string | null;
  currency: string;
  total?: number | string | null;
}) {
  return {
    ref: inv.id ? { table: 'accounting_invoices', id: inv.id } : null,
    system: inv.source_system,
    docNumber: inv.doc_number,
    party: { id: inv.client_id, taxId: inv.client_nit ?? null },
    currency: inv.currency,
    total: num(inv.total ?? null),
  };
}

/**
 * De los pagos sin factura enlazada, los que nombran una factura de un programa
 * contable: ésos ya están descontados en el saldo que dice el programa, así
 * que no son «pagos que no se pudieron atribuir».
 */
async function paymentsSettledInAccounting(
  db: SupabaseClient,
  unlinked: Array<{ invoiceNumber: string | null; amount: number }>,
): Promise<{ count: number; amount: number; known: Set<string> }> {
  const numbers = [
    ...new Set(unlinked.map((u) => u.invoiceNumber).filter((n): n is string => Boolean(n))),
  ];
  if (!numbers.length) return { count: 0, amount: 0, known: new Set() };
  const known = new Set<string>();
  for (let i = 0; i < numbers.length; i += 200) {
    const { data, error } = await db
      .from('accounting_invoices')
      .select('doc_number')
      .in('doc_number', numbers.slice(i, i + 200))
      .limit(SCAN_LIMIT);
    if (error) throw error;
    for (const r of (data ?? []) as Array<{ doc_number: string }>) known.add(r.doc_number);
  }
  let count = 0;
  let amount = 0;
  for (const u of unlinked)
    if (u.invoiceNumber && known.has(u.invoiceNumber)) {
      count += 1;
      amount += u.amount;
    }
  return { count, amount, known };
}

/**
 * De los pagos sin factura enlazada, los que son un ANTICIPO de cliente: en
 * Siigo su línea `due` apunta al propio recibo («RC-1-4»), así que el «número de
 * factura» que traen es el de su propio reporte (`reference`). No pagan una
 * factura concreta —se cruzan después, cuenta 2805 contra 1305—, y llamarlos
 * «sin atribuir» mandaba a buscar una factura que no existe.
 */
async function advanceReceiptsAmong(
  db: SupabaseClient,
  unlinked: Array<{ invoiceNumber: string | null; amount: number }>,
  knownInvoices: Set<string>,
): Promise<{ count: number; amount: number }> {
  const numbers = [
    ...new Set(
      unlinked
        .map((u) => u.invoiceNumber)
        .filter((n): n is string => Boolean(n) && !knownInvoices.has(n as string)),
    ),
  ];
  if (!numbers.length) return { count: 0, amount: 0 };
  const own = new Set<string>();
  try {
    for (let i = 0; i < numbers.length; i += 200) {
      const { data, error } = await db
        .from('payment_reports')
        .select('reference, invoice_number')
        .in('reference', numbers.slice(i, i + 200))
        .limit(SCAN_LIMIT);
      if (error) throw error;
      for (const r of (data ?? []) as Array<{
        reference: string | null;
        invoice_number: string | null;
      }>)
        if (r.reference && r.reference === r.invoice_number) own.add(r.reference);
    }
  } catch {
    return { count: 0, amount: 0 };
  }
  let count = 0;
  let amount = 0;
  for (const u of unlinked)
    if (u.invoiceNumber && own.has(u.invoiceNumber)) {
      count += 1;
      amount += u.amount;
    }
  return { count, amount };
}

export interface OverdueInvoice {
  /** El id de la extracción (documento) o de `accounting_invoices` (programa contable). */
  id: string;
  /**
   * De dónde salió: un documento confirmado (lo de siempre; también cuando
   * falta) o un programa contable conectado (0165).
   */
  source?: 'document' | 'accounting';
  /** El programa contable ('siigo'), cuando `source` es 'accounting'. */
  system?: string | null;
  docNumber: string | null;
  clientId: string | null;
  counterparty: string | null;
  currency: string;
  balance: number;
  dueOn: string;
  daysOverdue: number;
}

/**
 * Cada factura confirmada por cobrar que ya venció y todavía tiene saldo, con
 * sus días de mora contados en Bogotá. Mismas reglas que `receivables`: sólo
 * confirmadas, nunca se mezclan monedas, y un pago sólo resta de la factura a
 * la que está atado.
 */
export async function overdueReceivableInvoices(
  db: SupabaseClient,
  opts: { today?: string } = {},
): Promise<OverdueInvoice[]> {
  const today = opts.today ?? bogotaToday();
  const read = await db
    .from('document_extractions')
    .select(INVOICE_COLUMNS)
    .eq('review_state', 'confirmed')
    .eq('doc_type', 'invoice')
    .eq('financial_role', 'receivable')
    .lt('due_on', today)
    .limit(SCAN_LIMIT);
  if (read.error) throw read.error;
  const invoices = (read.data ?? []) as Array<{
    id: string;
    doc_number: string | null;
    client_id: string | null;
    counterparty_name: string | null;
    total_amount: number | string | null;
    currency: string | null;
    due_on: string | null;
  }>;
  const out: OverdueInvoice[] = [];

  // Las de un programa contable: su saldo, tal cual, sin restar pagos.
  const accounting = await openAccountingInvoices(db, { dueBefore: today });
  if (accounting.length) {
    const confirmed = await confirmedReceivableRefs(db);
    const decisions = await loadDecisions(db, 'invoice');
    for (const inv of dedupeAccountingInvoices(accounting, confirmed, decisions)) {
      const balance = num(inv.balance);
      const days = inv.due_on ? daysBetween(inv.due_on, today) : null;
      if (balance == null || balance <= 0.005 || days == null || days <= 0 || !inv.due_on) continue;
      out.push({
        id: inv.id,
        source: 'accounting',
        system: inv.source_system,
        docNumber: inv.doc_number,
        clientId: inv.client_id,
        counterparty: inv.counterparty_name,
        currency: inv.currency,
        balance,
        dueOn: inv.due_on,
        daysOverdue: days,
      });
    }
  }

  if (!invoices.length) return out.sort((a, b) => b.balance - a.balance);
  const payments = await listPayments(db, { state: [...COUNTED_STATES], limit: SCAN_LIMIT });
  const { appliedTo } = applyPayments(payments);
  for (const invoice of invoices) {
    const total = num(invoice.total_amount);
    if (total == null || !invoice.currency || !invoice.due_on) continue;
    const paid =
      appliedTo.get(`${invoice.id}\u0000${currencyBucket('pago', invoice.currency)}`) ?? 0;
    const balance = total - paid;
    const days = daysBetween(invoice.due_on, today);
    if (balance <= 0.005 || days == null || days <= 0) continue;
    out.push({
      id: invoice.id,
      source: 'document',
      system: null,
      docNumber: invoice.doc_number,
      clientId: invoice.client_id,
      counterparty: invoice.counterparty_name,
      currency: invoice.currency,
      balance,
      dueOn: invoice.due_on,
      daysOverdue: days,
    });
  }
  return out.sort((a, b) => b.balance - a.balance);
}

/**
 * Cuánto se debe, sobre qué base, y qué se quedó fuera.
 *
 * SE CALCULA SOBRE FACTURAS CONFIRMADAS Y LO DICE EN LA CARA. Es la misma
 * disciplina que `aggregateRecords` y el mismo vocabulario, `pendingExcluded`:
 * «Cartera a 38 días sobre 62 facturas confirmadas; hay 41 sin revisar que no
 * entran en la cifra». Decir sólo la primera mitad enseñaría a leer un total
 * incompleto como si fuera completo — y decir las dos crea el incentivo
 * correcto, que es que alguien revise las 41.
 *
 * SE AGREGA EN JS SOBRE COMO MUCHO 1000 FILAS, y NUNCA se mezclan monedas: cada
 * moneda es su propia cifra, con su propia edad. Sumar 3.000 USD a 12.000.000
 * COP produce 12.003.000 de nada.
 *
 * Un pago en disputa no resta aquí. No es una cifra menor: no está en la cifra,
 * y el resultado dice cuántos son para que nadie confunda "no debe" con "no
 * sabemos".
 */
export async function receivables(
  db: SupabaseClient,
  opts: { clientId?: string; today?: string } = {},
): Promise<ReceivablesResult> {
  const today = opts.today ?? bogotaToday();

  let invoiceQuery = db
    .from('document_extractions')
    .select(INVOICE_COLUMNS)
    .eq('review_state', 'confirmed')
    .eq('doc_type', 'invoice')
    .eq('financial_role', 'receivable');
  if (opts.clientId) invoiceQuery = invoiceQuery.eq('client_id', opts.clientId);
  const invoicesRead = await invoiceQuery.limit(SCAN_LIMIT);
  if (invoicesRead.error) throw invoicesRead.error;
  const invoices = (invoicesRead.data ?? []) as Array<{
    id: string;
    doc_number: string | null;
    client_id: string | null;
    counterparty_nit?: string | null;
    total_amount: number | string | null;
    currency: string | null;
    issued_on: string | null;
    due_on: string | null;
  }>;

  const payments = await listPayments(db, {
    state: [...COUNTED_STATES],
    clientId: opts.clientId,
    limit: SCAN_LIMIT,
  });
  const disputed = await listPayments(db, {
    state: 'disputed',
    clientId: opts.clientId,
    limit: SCAN_LIMIT,
  });

  const {
    appliedTo,
    linkedPayments,
    unlinked,
    unappliedPayments: unlinkedCount,
    unappliedAmount: unlinkedAmount,
  } = applyPayments(payments);
  // Un pago traído de Siigo que nombra una factura de Siigo ya está descontado
  // en el saldo que dice Siigo: no es un pago «sin atribuir».
  const settled = await paymentsSettledInAccounting(db, unlinked);
  const advances = await advanceReceiptsAmong(db, unlinked, settled.known);
  let unappliedPayments = unlinkedCount - settled.count - advances.count;
  let unappliedAmount = unlinkedAmount - settled.amount - advances.amount;

  interface Bucket extends ReceivablesCurrency {
    ages: Array<{ balance: number; since: string | null }>;
  }
  const buckets = new Map<string, Bucket>();
  const appliedKeys = new Set<string>();
  let withoutCurrency = 0;

  // Las facturas de un programa contable conectado (0165), con SU saldo: el
  // programa ya descontó sus recibos, así que aquí no se les resta nada. Las
  // que también están como documento confirmado cuentan una vez, la del
  // documento. Sólo las abiertas: la cartera es lo que falta por cobrar.
  const accounting = await openAccountingInvoices(db, { clientId: opts.clientId });
  const confirmedRefs: ConfirmedRef[] = invoices
    .map((i) => ({
      key: docNumberKey(i.doc_number),
      clientId: i.client_id,
      nit: i.counterparty_nit ? normalizeNit(i.counterparty_nit) : null,
      id: i.id,
      docNumber: i.doc_number,
      total: num(i.total_amount),
      currency: i.currency,
    }))
    .filter((r) => r.key);
  const keptAccounting = dedupeAccountingInvoices(
    accounting,
    confirmedRefs,
    await loadDecisions(db, 'invoice'),
  );

  // Hojas o tablas declaradas como fuente de ventas (0239): lo que no está ya en
  // otro lado se suma; lo que está no se repite. Si una fuente manda sobre el
  // programa, la factura del programa/documento se salta aquí abajo.
  const sheets = await sheetReceivables(db, {
    today,
    clientId: opts.clientId,
    documents: invoices.map((i) => ({
      id: i.id,
      number: i.doc_number ?? '',
      nit: i.counterparty_nit ?? null,
      total: num(i.total_amount),
      paid: i.currency
        ? (appliedTo.get(`${i.id}\u0000${currencyBucket('pago', i.currency)}`) ?? 0)
        : 0,
      currency: i.currency,
      issuedOn: i.issued_on,
      dueOn: i.due_on,
    })),
    accounting: keptAccounting,
  });

  for (const invoice of invoices) {
    if (sheets.dropIds.has(invoice.id)) {
      // Una fuente manda sobre este documento: sus pagos enlazados ya están en el saldo de la fuente.
      if (invoice.currency)
        appliedKeys.add(`${invoice.id}\u0000${currencyBucket('pago', invoice.currency)}`);
      continue;
    }
    const total = num(invoice.total_amount);
    if (total == null) continue;
    if (!invoice.currency) {
      withoutCurrency += 1;
      continue;
    }
    const key = currencyBucket('cartera', invoice.currency);
    const bucket = buckets.get(key) ?? {
      currency: invoice.currency,
      openInvoices: 0,
      invoiced: 0,
      paid: 0,
      outstanding: 0,
      ageDays: null,
      overdue: 0,
      overdueInvoices: 0,
      creditInvoices: 0,
      creditBalance: 0,
      ages: [],
    };
    const paymentKey = `${invoice.id}\u0000${currencyBucket('pago', invoice.currency)}`;
    const paid = appliedTo.get(paymentKey) ?? 0;
    appliedKeys.add(paymentKey);
    const balance = total - paid;
    bucket.invoiced += total;
    bucket.paid += paid;
    if (balance < -0.005) {
      // Pagada de más o con nota crédito: se cuenta aparte, nunca como negativo
      // que esconda deuda de otras facturas.
      bucket.creditInvoices += 1;
      bucket.creditBalance += -balance;
    }
    if (balance > 0.005) {
      bucket.openInvoices += 1;
      bucket.outstanding += balance;
      bucket.ages.push({ balance, since: invoice.issued_on });
      const days = invoice.due_on ? daysBetween(invoice.due_on, today) : null;
      if (days != null && days > 0) {
        bucket.overdue += balance;
        bucket.overdueInvoices += 1;
      }
    }
    buckets.set(key, bucket);
  }

  let accountingInvoices = 0;
  const accountingSystems = new Set<string>();
  for (const inv of keptAccounting) {
    if (sheets.dropIds.has(inv.id)) continue;
    const total = num(inv.total);
    const balance = num(inv.balance);
    if (total == null || balance == null || balance <= 0.005) continue;
    const key = currencyBucket('cartera', inv.currency);
    const bucket = buckets.get(key) ?? {
      currency: inv.currency,
      openInvoices: 0,
      invoiced: 0,
      paid: 0,
      outstanding: 0,
      ageDays: null,
      overdue: 0,
      overdueInvoices: 0,
      creditInvoices: 0,
      creditBalance: 0,
      ages: [],
    };
    bucket.invoiced += total;
    bucket.paid += Math.max(total - balance, 0);
    bucket.openInvoices += 1;
    bucket.outstanding += balance;
    bucket.ages.push({ balance, since: inv.issued_on });
    const days = inv.due_on ? daysBetween(inv.due_on, today) : null;
    if (days != null && days > 0) {
      bucket.overdue += balance;
      bucket.overdueInvoices += 1;
    }
    buckets.set(key, bucket);
    accountingInvoices += 1;
    accountingSystems.add(inv.source_system);
  }

  for (const rec of sheets.invoices) {
    const key = currencyBucket('cartera', rec.currency);
    const bucket = buckets.get(key) ?? {
      currency: rec.currency,
      openInvoices: 0,
      invoiced: 0,
      paid: 0,
      outstanding: 0,
      ageDays: null,
      overdue: 0,
      overdueInvoices: 0,
      creditInvoices: 0,
      creditBalance: 0,
      ages: [],
    };
    const balance = rec.balance ?? rec.total;
    bucket.invoiced += rec.total;
    bucket.paid += Math.max(rec.total - balance, 0);
    bucket.openInvoices += 1;
    bucket.outstanding += balance;
    bucket.ages.push({ balance, since: rec.date });
    const days = rec.due ? daysBetween(rec.due, today) : null;
    if (days != null && days > 0) {
      bucket.overdue += balance;
      bucket.overdueInvoices += 1;
    }
    buckets.set(key, bucket);
  }

  // A link to a missing invoice, or to the right invoice in the wrong
  // currency, is evidence we cannot apply. Keep it in the explicit exclusion
  // count instead of silently losing it or crossing currencies.
  for (const linked of linkedPayments) {
    if (appliedKeys.has(linked.key)) continue;
    unappliedPayments += 1;
    unappliedAmount += linked.amount;
  }

  const byCurrency: ReceivablesCurrency[] = [...buckets.values()]
    .map(({ ages, ...rest }) => ({ ...rest, ageDays: weightedAgeDays(ages, today) }))
    .sort((a, b) => b.outstanding - a.outstanding);

  const pendingRead = await db
    .from('document_extractions')
    .select('id', { count: 'exact', head: true })
    .eq('review_state', 'pending')
    .eq('doc_type', 'invoice')
    .eq('financial_role', 'receivable');
  const pendingExcluded = pendingRead.error ? 0 : (pendingRead.count ?? 0);

  const disputedAmount = disputed.reduce((sum, p) => sum + signedAmount(p.kind, amountOf(p)), 0);

  return {
    today,
    byCurrency,
    confirmedInvoices: invoices.length,
    accountingInvoices,
    accountingSystems: [...accountingSystems].sort(),
    sheetInvoices: sheets.invoices.length,
    sheetOrigins: sheets.origins,
    sheetDifferences: sheets.differences,
    pendingExcluded,
    withoutCurrency,
    disputedPayments: disputed.length,
    disputedAmount,
    unappliedPayments,
    unappliedAmount,
    advancePayments: advances.count,
    advanceAmount: advances.amount,
    truncated:
      invoices.length >= SCAN_LIMIT ||
      payments.length >= SCAN_LIMIT ||
      accounting.length >= SCAN_LIMIT,
    sentence: describeReceivables({
      byCurrency,
      confirmedInvoices: invoices.length,
      accountingInvoices,
      accountingSystems: [...accountingSystems].sort(),
      sheetInvoices: sheets.invoices.length,
      sheetOrigins: sheets.origins,
      sheetDifferences: sheets.differences,
      pendingExcluded,
      withoutCurrency,
      disputedPayments: disputed.length,
      unappliedPayments,
      advancePayments: advances.count,
      advanceAmount: advances.amount,
    }),
  };
}

/**
 * La frase, y todo lo que la frase tiene que confesar.
 *
 * Cada advertencia de aquí es un hueco real en la cifra. Ninguna es una nota al
 * pie: la de "sin revisar" es lo que hace que el número sea honesto, y la de
 * "en disputa" es lo que impide que "no aparece" se lea como "no existe".
 */
export function describeReceivables(input: {
  byCurrency: ReceivablesCurrency[];
  confirmedInvoices: number;
  accountingInvoices?: number;
  accountingSystems?: string[];
  sheetInvoices?: number;
  sheetOrigins?: string[];
  sheetDifferences?: number;
  pendingExcluded: number;
  withoutCurrency: number;
  disputedPayments: number;
  unappliedPayments: number;
  advancePayments?: number;
  advanceAmount?: number;
}): string {
  if (input.byCurrency.length === 0) {
    return input.pendingExcluded > 0
      ? `No hay cartera que calcular todavía: ninguna factura confirmada tiene saldo. Hay ${input.pendingExcluded} factura(s) leída(s) sin revisar, y ésas no entran en ninguna cifra hasta que alguien las confirme.`
      : 'No hay cartera que calcular: no hay ninguna factura confirmada con saldo pendiente.';
  }

  const parts = input.byCurrency.map((c) => {
    const age = c.ageDays == null ? 'sin edad calculable' : `a ${c.ageDays} días`;
    return `${formatAmount(c.outstanding)} ${c.currency} ${age} en ${c.openInvoices} factura(s)`;
  });

  const fromSystems = input.accountingInvoices ?? 0;
  const systems =
    (input.accountingSystems ?? []).map(systemLabel).join(' y ') || 'el programa contable';
  const base =
    fromSystems > 0
      ? input.confirmedInvoices > 0
        ? `sobre ${input.confirmedInvoices} factura(s) confirmada(s) y ${fromSystems} abierta(s) traída(s) de ${systems} con el saldo que dice ${systems}`
        : `sobre ${fromSystems} factura(s) abierta(s) traída(s) de ${systems}, con el saldo que dice ${systems}`
      : `sobre ${input.confirmedInvoices} factura(s) confirmada(s)`;
  const sheetN = input.sheetInvoices ?? 0;
  const withSheets =
    sheetN > 0
      ? `${base} y ${sheetN} abierta(s) de ${(input.sheetOrigins ?? []).join(', ') || 'hojas declaradas como fuente'}`
      : base;
  const lines = [`Cartera ${parts.join('; ')}, ${withSheets}.`];
  const caveats: string[] = [];
  if ((input.sheetDifferences ?? 0) > 0)
    caveats.push(
      `${input.sheetDifferences} factura(s) valen distinto en una hoja y en el programa o documento: en la cifra entra el de la fuente que manda y no se suman dos veces (el detalle está en las fuentes contables)`,
    );
  if (input.pendingExcluded > 0) {
    caveats.push(`hay ${input.pendingExcluded} factura(s) sin revisar que no entran en la cifra`);
  }
  if (input.disputedPayments > 0) {
    caveats.push(
      `${input.disputedPayments} pago(s) están en disputa entre dos fuentes y no restan de nada hasta que alguien decida`,
    );
  }
  if (input.unappliedPayments > 0) {
    caveats.push(
      `${input.unappliedPayments} pago(s) no se pudieron atribuir a una factura concreta, así que tampoco restan`,
    );
  }
  if ((input.advancePayments ?? 0) > 0) {
    caveats.push(
      `${input.advancePayments} anticipo(s) de clientes por ${formatAmount(input.advanceAmount ?? 0)} no pagan una factura concreta (se cruzan después contra facturas): no restan aquí`,
    );
  }
  if (input.withoutCurrency > 0) {
    caveats.push(`${input.withoutCurrency} factura(s) confirmada(s) no dicen su moneda`);
  }
  for (const c of input.byCurrency) {
    if (c.creditInvoices > 0)
      caveats.push(
        `${c.creditInvoices} factura(s) en ${c.currency} tienen saldo a favor del cliente por ${formatAmount(c.creditBalance)} (pagadas de más o con nota crédito); no restan de la cartera`,
      );
  }
  if (caveats.length > 0) lines.push(`Ojo: ${caveats.join('; ')}.`);
  return lines.join(' ');
}

/** 'siigo' → 'Siigo', para la frase. */
function systemLabel(system: string): string {
  if (system === 'quickbooks') return 'QuickBooks';
  return system.charAt(0).toUpperCase() + system.slice(1);
}

function formatAmount(value: number): string {
  return `$${value.toLocaleString('es-CO', {
    minimumFractionDigits: Number.isInteger(value) ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

// ---------------------------------------------------------------------------
// Atar un pago a su factura, que sólo hace una persona
// ---------------------------------------------------------------------------

export interface ApplyPaymentToInvoiceInput {
  paymentId: string;
  /** Quién decide. Obligatorio: es la conciliación de un extracto hecha a mano. */
  userId: string;
  /** Una factura leída y confirmada (0076) o una traída del programa contable (0165). */
  invoice: { kind: 'document' | 'accounting'; id: string };
}

/**
 * «Este abono del banco paga la FV-1043.» El tercer llamante de `writePayment`.
 *
 * EXISTE PORQUE EL EMPAREJADOR DEL EXTRACTO (`bank/match.ts`) SÓLO CONFIRMA
 * SOLO LO INEQUÍVOCO, y todo lo demás queda como pago sin factura con
 * sugerencias. Cuando una persona escoge la sugerencia, esto la escribe.
 *
 * SÓLO RELLENA HUECOS, igual que la regla 1 de `recordPaymentReport`: un pago
 * que ya nombra una factura no se re-atribuye aquí (eso es corregir un dato, y
 * se hace descartando y registrando de nuevo), el importe, la moneda y la fecha
 * no aparecen en este update, y las monedas no se cruzan: una factura en USD no
 * se paga con un abono en COP.
 *
 * EL CLIENTE se toma de la factura sólo si el pago no tenía ninguno: el de la
 * factura ya es el resultado de un NIT que emparejó exacto (0076/0165), así que
 * `payments_client_needs_match` se sigue cumpliendo. Si el pago YA tenía otro
 * cliente, no se ata: o la factura es de otro, o el NIT del abono estaba mal, y
 * las dos cosas las resuelve alguien mirando, no esta función.
 *
 * Quién lo hizo queda en `audit_events`, que escribe quien llama (la acción de
 * la pantalla o el runtime de tools).
 */
export async function applyPaymentToInvoice(
  db: SupabaseClient,
  input: ApplyPaymentToInvoiceInput,
): Promise<PaymentRow> {
  if (!input.userId) {
    throw new ValidationError(
      'Atar un pago a una factura tiene que llevar el nombre de quien lo hizo.',
    );
  }
  const payment = await getPayment(db, input.paymentId);
  if (!payment) throw new NotFoundError('Ese pago ya no existe.');
  if (payment.state === 'disputed' || payment.state === 'discarded') {
    throw new ValidationError(
      payment.state === 'disputed'
        ? 'Ese pago está en disputa entre dos fuentes. Resuélvela primero; después se ata a su factura.'
        : 'Ese pago está descartado.',
    );
  }
  if (payment.extraction_id || payment.invoice_number) {
    throw new ValidationError(
      `Ese pago ya está atribuido a la factura ${payment.invoice_number ?? 'que se leyó'}. No se re-atribuye en silencio.`,
    );
  }

  let invoice: {
    extractionId: string | null;
    docNumber: string | null;
    clientId: string | null;
    clientNit: string | null;
    currency: string | null;
  };
  if (input.invoice.kind === 'document') {
    const { data, error } = await db
      .from('document_extractions')
      .select(`${INVOICE_COLUMNS}, financial_role`)
      .eq('id', input.invoice.id)
      .maybeSingle();
    if (error) throw error;
    const row = data as {
      id: string;
      doc_type: string | null;
      review_state: string;
      doc_number: string | null;
      client_id: string | null;
      counterparty_nit: string | null;
      currency: string | null;
      financial_role?: string | null;
    } | null;
    if (!row || row.doc_type !== 'invoice' || row.review_state !== 'confirmed') {
      throw new NotFoundError('Esa factura no existe o todavía no está confirmada.');
    }
    if (row.financial_role !== 'receivable') {
      throw new ValidationError('Esa factura es por pagar, no por cobrar: un abono no la paga.');
    }
    invoice = {
      extractionId: row.id,
      docNumber: row.doc_number,
      clientId: row.client_id,
      clientNit: row.counterparty_nit ? normalizeNit(row.counterparty_nit) : null,
      currency: row.currency,
    };
  } else {
    const { data, error } = await db
      .from('accounting_invoices')
      .select('id, doc_number, client_id, client_nit, currency, annulled')
      .eq('id', input.invoice.id)
      .maybeSingle();
    if (error) throw error;
    const row = data as {
      id: string;
      doc_number: string;
      client_id: string | null;
      client_nit: string | null;
      currency: string;
      annulled: boolean;
    } | null;
    if (!row || row.annulled) throw new NotFoundError('Esa factura no existe o está anulada.');
    invoice = {
      extractionId: null,
      docNumber: row.doc_number,
      clientId: row.client_id,
      clientNit: row.client_nit ? normalizeNit(row.client_nit) : null,
      currency: row.currency,
    };
  }

  if (!invoice.currency || invoice.currency !== payment.currency) {
    throw new ValidationError(
      `La factura está en ${invoice.currency ?? 'una moneda sin escribir'} y el pago en ${payment.currency}. Las monedas no se cruzan.`,
    );
  }
  if (payment.client_id && invoice.clientId && payment.client_id !== invoice.clientId) {
    throw new ValidationError(
      'Esa factura es de otro cliente distinto al que se identificó en el pago. Revísalo antes de atarlo.',
    );
  }

  const values: Record<string, unknown> = {
    invoice_number: invoice.docNumber?.slice(0, 120) ?? null,
  };
  if (invoice.extractionId) values.extraction_id = invoice.extractionId;
  if (!payment.client_id && invoice.clientId) {
    values.client_id = invoice.clientId;
    values.client_match_state = 'matched';
    if (invoice.clientNit) values.client_nit = invoice.clientNit;
  }
  return writePayment(db, { id: payment.id, values });
}
