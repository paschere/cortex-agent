import { describe, expect, it, vi } from 'vitest';
import {
  APPROVAL_CODE_ALPHABET,
  type CommandDeps,
  type PendingDecision,
  approvalCode,
  findByCode,
  needsConfirmation,
  parseWhatsappCommand,
  renderMenu,
  renderPendingList,
  runWhatsappCommand,
} from '../commands';

const DAY = '2026-12-24';
const items: PendingDecision[] = [
  { source: 'approval', id: 'a1', fingerprint: 'h1', title: 'Enviar cotización a Acme' },
  { source: 'autopilot', id: 'p1', fingerprint: 'h2', title: 'Pagar a Proveedor Beta $ 1.200.000' },
];

describe('parseWhatsappCommand', () => {
  it('reconoce los comandos sin importar tildes ni mayúsculas', () => {
    expect(parseWhatsappCommand('Menú')).toEqual({ kind: 'menu' });
    expect(parseWhatsappCommand('¿ayuda?')).toEqual({ kind: 'menu' });
    expect(parseWhatsappCommand('Mi día')).toEqual({ kind: 'my_day' });
    expect(parseWhatsappCommand('PENDIENTES')).toEqual({ kind: 'pending' });
    expect(parseWhatsappCommand('aprobar k7qx')).toEqual({
      kind: 'decide',
      decision: 'approve',
      code: 'K7QX',
    });
    expect(parseWhatsappCommand('Rechazo K7QX.')).toEqual({
      kind: 'decide',
      decision: 'decline',
      code: 'K7QX',
    });
    expect(parseWhatsappCommand('registrar gasto 45.000 almuerzo')).toEqual({
      kind: 'register',
      what: 'gasto 45.000 almuerzo',
    });
    expect(parseWhatsappCommand('Anota: entrega hecha en Calle 80')).toEqual({
      kind: 'register',
      what: 'entrega hecha en Calle 80',
    });
  });

  it('lo demás es conversación', () => {
    for (const t of [
      'hola',
      'cuánto debe Acme',
      'no está',
      'aprobar todo',
      'aprobar el pago',
      'registros de ayer?',
      'si',
    ])
      expect(parseWhatsappCommand(t)).toBeNull();
  });

  it('un código con letras confundibles no es código', () => {
    expect(parseWhatsappCommand('aprobar K0QX')).toBeNull();
    expect(parseWhatsappCommand('aprobar KIQX')).toBeNull();
  });
});

describe('approvalCode', () => {
  it('es estable, corto y sólo con letras claras', () => {
    const c = approvalCode('a1', 'h1', DAY);
    expect(c).toHaveLength(4);
    expect(approvalCode('a1', 'h1', DAY)).toBe(c);
    for (const ch of c) expect(APPROVAL_CODE_ALPHABET).toContain(ch);
  });
  it('cambia si cambia la cosa o el día', () => {
    const c = approvalCode('a1', 'h1', DAY);
    expect(approvalCode('a1', 'h1-cambiada', DAY)).not.toBe(c);
    expect(approvalCode('a1', 'h1', '2026-12-25')).not.toBe(c);
  });
  it('findByCode sólo encuentra la vigente', () => {
    const code = approvalCode('p1', 'h2', DAY);
    expect(findByCode(items, code, DAY)?.id).toBe('p1');
    expect(findByCode(items, code.toLowerCase(), DAY)?.id).toBe('p1');
    expect(findByCode(items, code, '2026-12-25')).toBeNull();
  });
});

describe('render', () => {
  it('lista con códigos e instrucción', () => {
    const text = renderPendingList(items, DAY);
    expect(text).toContain(`*${approvalCode('a1', 'h1', DAY)}* · Enviar cotización a Acme`);
    expect(text).toContain('Responde *aprobar');
    expect(text).toContain('valen sólo hoy');
  });
  it('lista vacía', () => {
    expect(renderPendingList([], DAY)).toContain('No tienes nada');
  });
  it('el menú cambia según la función', () => {
    expect(renderMenu('comercial', 'Ana')).toContain('*registrar visita a …*');
    expect(renderMenu('campo', null)).toContain('*registrar entrega …*');
    expect(renderMenu(null, null)).toContain('*registrar …*');
  });
});

function deps(over: Partial<CommandDeps> = {}): CommandDeps {
  return {
    listPending: vi.fn(async () => items),
    decide: vi.fn(async () => ({ ok: true, message: 'Listo, se envió.' })),
    myDay: vi.fn(async () => 'Tu día: nada pendiente'),
    ...over,
  };
}

describe('runWhatsappCommand', () => {
  const ctx = { day: DAY, jobFunction: 'comercial' as const, firstName: 'Ana' };

  it('aprueba la cosa del código, por el camino del botón', async () => {
    const d = deps();
    const code = approvalCode('a1', 'h1', DAY);
    const out = await runWhatsappCommand(d, `aprobar ${code}`, ctx);
    expect(out).toMatchObject({ handled: true, reason: 'decided approve' });
    expect(d.decide).toHaveBeenCalledWith(expect.objectContaining({ id: 'a1' }), 'approve');
    if (out.handled) expect(out.reply).toContain('Aprobado: Enviar cotización a Acme.');
  });

  it('un código viejo no aprueba nada', async () => {
    const d = deps();
    const stale = approvalCode('a1', 'h1', '2026-12-23');
    const out = await runWhatsappCommand(d, `aprobar ${stale}`, ctx);
    expect(out).toMatchObject({ handled: true, reason: 'unknown code' });
    expect(d.decide).not.toHaveBeenCalled();
  });

  it('cuenta cuando el camino de la web lo rechaza', async () => {
    const d = deps({
      decide: vi.fn(async () => ({ ok: false, message: 'Alguien ya la decidió.' })),
    });
    const out = await runWhatsappCommand(d, `rechazar ${approvalCode('p1', 'h2', DAY)}`, ctx);
    expect(out).toMatchObject({ handled: true, reason: 'decision refused' });
    if (out.handled) expect(out.reply).toBe('No se pudo: Alguien ya la decidió.');
  });

  it('registrar pasa al agente con instrucción fija', async () => {
    const out = await runWhatsappCommand(deps(), 'registrar visita a Ferretería Sol', ctx);
    expect(out.handled).toBe(false);
    if (!out.handled) {
      expect(out.userText).toContain('«visita a Ferretería Sol»');
      expect(out.userText).toContain('Comercial');
    }
  });

  it('registrar sin texto pide el dato', async () => {
    const out = await runWhatsappCommand(deps(), 'registrar', ctx);
    expect(out).toMatchObject({ handled: true, reason: 'register needs text' });
  });

  it('conversación normal sigue igual', async () => {
    const out = await runWhatsappCommand(deps(), 'cuánto vendimos ayer', ctx);
    expect(out).toEqual({ handled: false, userText: 'cuánto vendimos ayer' });
  });

  it('mi día y pendientes', async () => {
    const d = deps();
    expect(await runWhatsappCommand(d, 'mi día', ctx)).toMatchObject({
      reply: 'Tu día: nada pendiente',
    });
    const p = await runWhatsappCommand(d, 'pendientes', ctx);
    if (p.handled) expect(p.reply).toContain('(2)');
  });
});

describe('montos grandes piden un «sí»', () => {
  const ctx = { day: DAY, jobFunction: null, firstName: null };
  const big: PendingDecision = {
    source: 'approval',
    id: 'p9',
    fingerprint: 'pay',
    title: 'Pagar a Transportes del Norte',
    amount: { value: 4_500_000, currency: 'COP' },
  };
  const small: PendingDecision = { ...big, id: 'p8', amount: { value: 80_000, currency: 'COP' } };

  it('entiende «aprobar CÓDIGO sí»', () => {
    expect(parseWhatsappCommand('aprobar k7qx sí')).toEqual({
      kind: 'decide',
      decision: 'approve',
      code: 'K7QX',
      confirmed: true,
    });
    expect(parseWhatsappCommand('aprobar k7qx no')).toBeNull();
  });

  it('sin el sí no aprueba un pago grande, y dice cómo', async () => {
    const d = deps({ listPending: vi.fn(async () => [big]) });
    const code = approvalCode('p9', 'pay', DAY);
    const out = await runWhatsappCommand(d, `aprobar ${code}`, ctx);
    expect(out).toMatchObject({ handled: true, reason: 'needs confirmation' });
    expect(d.decide).not.toHaveBeenCalled();
    if (out.handled) {
      expect(out.reply.replace(/\u00a0/g, ' ')).toContain('$ 4.500.000');
      expect(out.reply).toContain(`aprobar ${code} sí`);
    }
    const ok = await runWhatsappCommand(d, `aprobar ${code} sí`, ctx);
    expect(ok).toMatchObject({ reason: 'decided approve' });
  });

  it('lo pequeño y los rechazos no piden nada', async () => {
    const d = deps({ listPending: vi.fn(async () => [small, big]) });
    expect(
      await runWhatsappCommand(d, `aprobar ${approvalCode('p8', 'pay', DAY)}`, ctx),
    ).toMatchObject({ reason: 'decided approve' });
    expect(
      await runWhatsappCommand(d, `rechazar ${approvalCode('p9', 'pay', DAY)}`, ctx),
    ).toMatchObject({ reason: 'decided decline' });
  });

  it('otra moneda siempre pide el sí; sin monto, nunca', () => {
    expect(needsConfirmation({ ...big, amount: { value: 50, currency: 'USD' } })).toBe(true);
    expect(needsConfirmation({ ...big, amount: null })).toBe(false);
  });

  it('la lista muestra el monto y avisa del sí', () => {
    const text = renderPendingList([big], DAY).replace(/\u00a0/g, ' ');
    expect(text).toContain('— *$ 4.500.000*');
    expect(text).toContain('aprobar CÓDIGO sí');
  });
});
