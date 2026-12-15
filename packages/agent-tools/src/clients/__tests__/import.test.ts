import { describe, expect, it } from 'vitest';
import { guessMapping, planImport } from '../import-plan';

const existing = [
  { id: 'c1', name: 'Coltrans', legal_name: 'Colombiana de Transportes S.A.S.', tax_id: '890903938' },
  { id: 'c2', name: 'Alpha Cargo', legal_name: null, tax_id: null },
];

describe('guessMapping', () => {
  it('maps Spanish headers without reusing a column', () => {
    const m = guessMapping(['Cliente', 'NIT', 'Correo electrónico', 'Teléfono', 'Ciudad', 'Razón social']);
    expect(m).toMatchObject({ name: 0, nit: 1, email: 2, phone: 3, city: 4, legalName: 5 });
  });
});

describe('planImport', () => {
  const header = ['Nombre', 'NIT', 'Correo'];
  const mapping = guessMapping(header);

  it('classifies new, duplicate by NIT, duplicate by name, repeated and invalid', () => {
    const plan = planImport(
      [
        header,
        ['Nexa Logística', '830025281-2', 'a@nexa.co'],
        ['COLTRANS S.A.S.', '890.903.938', ''],
        ['alpha cargo', '', ''],
        ['Nexa Logística', '830025281', ''],
        ['Mala', '830025281-3', ''],
        ['', '', ''],
        ['Otra', '', 'sin-arroba'],
      ],
      mapping,
      existing,
    );
    expect(plan.rows.map((r) => r.state)).toEqual([
      'new',
      'duplicate',
      'duplicate',
      'repeated',
      'invalid',
      'invalid',
      'invalid',
    ]);
    expect(plan.rows[1]?.duplicateOf).toMatchObject({ id: 'c1', by: 'nit' });
    expect(plan.rows[2]?.duplicateOf).toMatchObject({ id: 'c2', by: 'name' });
    expect(plan.counts).toEqual({ new: 1, duplicate: 2, repeated: 1, invalid: 3 });
  });

  it('does not treat a same-name company with a different NIT as a duplicate', () => {
    const plan = planImport([header, ['Coltrans', '830025281-2', '']], mapping, existing);
    expect(plan.rows[0]?.state).toBe('new');
  });
});
