import assert from 'node:assert/strict';
// Migración 0250 (pagar una factura es UNA operación) contra PostgreSQL real (PGlite).
// PGLITE_MODULE=/ruta/a/@electric-sql/pglite/dist/index.js node packages/agent-tools/src/payables/mark-paid.sql-test.mjs
import { readFileSync } from 'node:fs';
const { PGlite } = await import(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const db = new PGlite();
const mig = (n) =>
  readFileSync(new URL(`../../../../infra/supabase/migrations/${n}`, import.meta.url), 'utf8');
await db.exec(`
  create role anon; create role authenticated; create role service_role;
  create table public.ba_organization (id text primary key);
  create table public.users (id uuid primary key);
  create table public.document_extractions (id uuid primary key);
  insert into public.ba_organization values ('a'), ('b');
  insert into public.users values ('00000000-0000-4000-8000-000000000001');
`);
await db.exec(mig('0172_money_ledger.sql'));
await db.exec(mig('0181_payables.sql'));
await db.exec(mig('0250_payable_mark_paid.sql'));
let n = 0;
const ok = (v, m) => {
  assert.ok(v, m);
  n++;
};
const U = '00000000-0000-4000-8000-000000000001';

const movement = async (org, ref) =>
  (
    await db.query(
      `insert into ledger_movements(organization_id,direction,kind,status,amount,currency,date,outstanding,description,source_kind,source_system,source_ref)
       values ($1,'out','payable','expected',2380000,'COP','2026-09-28',2330000,'Factura de compra','manual','cortex',$2) returning id`,
      [org, ref],
    )
  ).rows[0].id;
const invoice = async (org, number, status, source, ledgerId) =>
  (
    await db.query(
      `insert into payable_invoices(organization_id,source,source_ref,doc_number,dedupe_key,supplier_nit,supplier_name,currency,issue_date,due_date,total,status,ledger_movement_id,approved_at)
       values ($1,$2,$3,$4,$5,'900373115','Papelería El Cóndor','COP','2026-09-28','2026-10-28',2380000,$6,$7,
               case when $6 in ('aprobada','programada') then now() end) returning id`,
      [org, source, `ref:${number}`, number, `900373115:${number}`, status, ledgerId],
    )
  ).rows[0].id;
const pay = async (org, id, from) =>
  (
    await db.query(
      `select public.payable_mark_paid($1,$2,$3,'2026-10-20',$4,'{"kind":"manual","reference":"CE-88"}'::jsonb) r`,
      [org, id, from, U],
    )
  ).rows[0].r;
const one = async (sql, p) => (await db.query(sql, p)).rows[0];

// Lo normal: factura y libro cambian juntos.
const m1 = await movement('a', 'payable:1');
const i1 = await invoice('a', 'FE1', 'aprobada', 'manual', m1);
const r1 = await pay('a', i1, 'aprobada');
ok(r1.ok === true && r1.ledger === true, 'pagada y con el libro saldado en la misma llamada');
const inv1 = await one('select status, paid_at::text d, paid_by from payable_invoices where id=$1', [
  i1,
]);
ok(inv1.status === 'pagada' && inv1.d === '2026-10-20' && inv1.paid_by === U, 'la factura quedó pagada');
const mov1 = await one(
  'select status, settled_at::text d, outstanding::float o from ledger_movements where id=$1',
  [m1],
);
ok(mov1.status === 'settled' && mov1.d === '2026-10-20' && mov1.o === 0, 'el libro quedó saldado');

// Dos veces: la segunda no hace nada y lo dice.
const again = await pay('a', i1, 'aprobada');
ok(again.ok === false && again.status === 'pagada', 'pagarla otra vez no la vuelve a escribir');

// Alguien la movió en medio: quien paga la vio «aprobada», pero ya está «programada».
const m2 = await movement('a', 'payable:2');
const i2 = await invoice('a', 'FE2', 'aprobada', 'manual', m2);
await db.query(
  `update payable_invoices set status='programada', scheduled_pay_date='2026-10-25' where id=$1`,
  [i2],
);
const stale = await pay('a', i2, 'aprobada');
ok(stale.ok === false && stale.status === 'programada', 'un estado viejo no paga');
ok(
  (await one('select status from ledger_movements where id=$1', [m2])).status === 'expected',
  'y el libro no se toca',
);

// Una pagada sin aprobación previa queda con quién la aprobó al pagar.
const i3 = await invoice('a', 'FE3', 'por_aprobar', 'manual', null);
const r3 = await pay('a', i3, 'por_aprobar');
ok(r3.ok === true && r3.ledger === false, 'sin fila del libro enlazada se paga igual');
const inv3 = await one('select approved_by, approved_at from payable_invoices where id=$1', [i3]);
ok(inv3.approved_by === U && inv3.approved_at !== null, 'queda dicho quién la aprobó');

// Las que vienen de un documento confirmado no tocan su fila del libro.
const m4 = await movement('a', 'payable:4');
const i4 = await invoice('a', 'FE4', 'aprobada', 'documento', m4);
const r4 = await pay('a', i4, 'aprobada');
ok(r4.ok === true && r4.ledger === false, 'documento: se paga y el libro lo lleva su sincronización');
ok(
  (await one('select status from ledger_movements where id=$1', [m4])).status === 'expected',
  'la fila del documento queda como estaba',
);

// Otra empresa no puede pagar esta factura.
const m5 = await movement('a', 'payable:5');
const i5 = await invoice('a', 'FE5', 'aprobada', 'manual', m5);
const cross = await pay('b', i5, 'aprobada');
ok(cross.ok === false && cross.status === null, 'otra empresa no la ve ni la paga');
ok(
  (await one('select status from payable_invoices where id=$1', [i5])).status === 'aprobada',
  'y sigue como estaba',
);

// Una rechazada no se paga aunque el estado «coincida».
const i6 = await invoice('a', 'FE6', 'por_aprobar', 'manual', null);
await db.query(`update payable_invoices set status='rechazada', rejected_at=now() where id=$1`, [i6]);
ok((await pay('a', i6, 'rechazada')).ok === false, 'una rechazada no se paga');

console.log(`0250 payable_mark_paid: ${n} comprobaciones OK`);
