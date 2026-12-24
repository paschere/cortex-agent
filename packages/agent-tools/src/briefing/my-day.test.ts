import { describe, expect, it } from 'vitest';
import {
  JOB_FUNCTIONS,
  JOB_FUNCTION_PROFILES,
  MY_DAY_MAX_LINES,
  type MyDayInput,
  buildMyDay,
  isJobFunction,
  jobFunctionProfile,
} from './my-day';

const base: MyDayInput = {
  today: '2026-12-24',
  firstName: 'Laura',
  jobFunction: null,
  work: [],
  commitments: [],
  approvals: [],
};

describe('perfiles', () => {
  it('cada función tiene perfil completo y en orden único', () => {
    for (const f of JOB_FUNCTIONS) {
      const p = JOB_FUNCTION_PROFILES[f];
      expect(p.id).toBe(f);
      expect(new Set(p.order).size).toBe(p.order.length);
      expect(p.quickCommands).toContain('pendientes');
    }
  });
  it('lo desconocido cae en general', () => {
    expect(isJobFunction('gerente')).toBe(false);
    expect(jobFunctionProfile('gerente' as never).id).toBe('general');
    expect(jobFunctionProfile(null).id).toBe('general');
  });
});

describe('buildMyDay', () => {
  it('sin nada no se manda, pero deja los atajos', () => {
    const d = buildMyDay(base);
    expect(d.send).toBe(false);
    expect(d.body).toContain('*pendientes*');
    expect(d.title).toBe('Tu día, Laura: nada pendiente');
  });

  it('comercial empieza por los seguimientos con clientes', () => {
    const d = buildMyDay({
      ...base,
      jobFunction: 'comercial',
      work: [{ title: 'Actualizar CRM', dueOn: '2026-12-20' }],
      commitments: [
        { title: 'Enviar cotización', dueOn: '2026-12-23', counterparty: 'Acme S.A.S.' },
        { title: 'Informe interno', dueOn: '2026-12-24', counterparty: null },
      ],
    });
    expect(d.lines[0]).toBe(
      'Tienes 1 seguimiento vencido con clientes o proveedores; empieza por «Enviar cotización» con Acme S.A.S.',
    );
    expect(d.lines[1]).toContain('tarea atrasada');
    expect(d.body).toContain('*registrar visita a …*');
  });

  it('soporte habla de casos, en masculino', () => {
    const d = buildMyDay({
      ...base,
      jobFunction: 'soporte',
      work: [
        { title: 'Cliente sin factura', dueOn: '2026-12-22' },
        { title: 'Garantía', dueOn: '2026-12-23' },
        { title: 'Llamar a Pedro', dueOn: '2026-12-24' },
      ],
    });
    expect(d.lines[0]).toBe(
      'Tienes 2 casos atrasados; el más viejo es «Cliente sin factura» (2 días).',
    );
    expect(d.lines[1]).toBe('Para hoy: «Llamar a Pedro».');
  });

  it('campo empieza por lo de hoy', () => {
    const d = buildMyDay({
      ...base,
      jobFunction: 'campo',
      work: [
        { title: 'Entrega Calle 80', dueOn: '2026-12-24' },
        { title: 'Revisión bomba', dueOn: '2026-12-21' },
      ],
    });
    expect(d.lines[0]).toBe('Para hoy: «Entrega Calle 80».');
    expect(d.lines[1]).toContain('visita o tarea atrasada');
  });

  it('la plata de la empresa sólo sale si su rol la deja ver', () => {
    const money = {
      receivables: {
        overdueAmount: 12_400_000,
        invoices: 3,
        top: { who: 'Beta', amount: 8_000_000, daysOverdue: 40 },
      },
      catchup: { steps: 2, first: 'Categoriza 14 movimientos de noviembre' },
    };
    const hidden = buildMyDay({ ...base, jobFunction: 'contable', ...money });
    expect(hidden.lines).toEqual([]);
    const shown = buildMyDay({
      ...base,
      jobFunction: 'contable',
      seesCompanyMoney: true,
      ...money,
    });
    expect(shown.lines[0]).toBe(
      'Para tener los libros al día faltan 2 pasos; el primero: Categoriza 14 movimientos de noviembre.',
    );
    // Pesos completos, sin abreviar por debajo de mil millones.
    expect(shown.lines[1]).toContain('12.400.000');
    expect(shown.lines[1]).not.toMatch(/millones|M\b/);
  });

  it('abrevia sólo desde mil millones', () => {
    const d = buildMyDay({
      ...base,
      jobFunction: 'contable',
      seesCompanyMoney: true,
      receivables: { overdueAmount: 1_600_000_000, invoices: 9, top: null },
    });
    expect(d.lines[0]).toContain('1,6 mil millones');
  });

  it('operaciones cuenta los pasos de flujo quietos', () => {
    const d = buildMyDay({
      ...base,
      jobFunction: 'operaciones',
      flowSteps: [
        { record: 'Pedido 1043', state: 'Por despachar', sinceDays: 3 },
        { record: 'Pedido 1050', state: 'Por despachar', sinceDays: 0 },
      ],
    });
    expect(d.lines[0]).toBe(
      'Hay 2 registros esperando que lo pases al siguiente paso; el más quieto, Pedido 1043, lleva 3 días en «Por despachar».',
    );
  });

  it('nunca pasa del tope de frases', () => {
    const d = buildMyDay({
      ...base,
      jobFunction: 'general',
      approvals: ['Pagar a Proveedor X', 'Enviar correo'],
      work: [
        { title: 'a', dueOn: '2026-12-01' },
        { title: 'b', dueOn: '2026-12-24' },
      ],
      commitments: [
        { title: 'c', dueOn: '2026-12-24', counterparty: 'Z' },
        { title: 'd', dueOn: '2026-12-25', counterparty: null },
      ],
      flowSteps: [{ record: 'R', state: 'S', sinceDays: 1 }],
    });
    expect(d.lines.length).toBe(MY_DAY_MAX_LINES);
    expect(d.topics).toBe(6);
    expect(d.lines[0]).toBe(
      'Te esperan 2 aprobaciones, entre ellas «Pagar a Proveedor X» y «Enviar correo».',
    );
  });

  it('un compromiso lejano no cuenta como de estos días', () => {
    const d = buildMyDay({
      ...base,
      commitments: [{ title: 'Renovar póliza', dueOn: '2027-01-30', counterparty: 'Seguros' }],
    });
    expect(d.send).toBe(false);
  });
});

describe('myDayInputFromBriefing', () => {
  it('sólo lo suyo, sin plata de la empresa', async () => {
    const { myDayInputFromBriefing } = await import('./my-day-load');
    const input = myDayInputFromBriefing(
      {
        today: '2026-12-24',
        people: [],
        commitments: [
          {
            title: 'Mío',
            dueOn: '2026-12-23',
            counterparty: 'Acme',
            ownerName: null,
            ownerUserId: 'u1',
          },
          {
            title: 'Ajeno',
            dueOn: '2026-12-23',
            counterparty: null,
            ownerName: null,
            ownerUserId: 'u2',
          },
        ],
        workOverdue: [
          { title: 'Tarea mía', assigneeId: 'u1', daysOverdue: 3 },
          { title: 'Tarea ajena', assigneeId: 'u2', daysOverdue: 1 },
        ],
        receivables: { overdueAmount: 5, invoices: 1, top: null },
        asks: [],
        anomalies: [],
        errors: [],
      },
      { id: 'u1', name: 'Laura Gómez' },
      'comercial',
    );
    expect(input.commitments.map((c) => c.title)).toEqual(['Mío']);
    expect(input.work).toEqual([{ title: 'Tarea mía', dueOn: '2026-12-21' }]);
    expect(input.seesCompanyMoney).toBe(false);
    expect(input.receivables).toBeUndefined();
    const day = buildMyDay(input);
    expect(day.lines[0]).toContain('«Mío» con Acme');
    expect(day.lines[1]).toContain('(3 días)');
  });
});
