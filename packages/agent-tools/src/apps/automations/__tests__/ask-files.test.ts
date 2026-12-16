import { describe, expect, it } from 'vitest';
import { describeRow } from '../ask';

describe('describeRow', () => {
  const archivo = JSON.stringify(
    [1, 2, 3].map((n) => ({ url: `/api/files/blob/${'x'.repeat(300)}${n}`, name: `${n}.pdf` })),
  );
  it('un archivo llega entero: cortado dejaría de ser JSON', () => {
    const t = describeRow({ doc: archivo }, [{ key: 'doc', label: 'Documento', type: 'file' }]);
    expect(JSON.parse(t.slice(t.indexOf('[')))).toHaveLength(3);
  });
  it('el texto largo se sigue cortando', () => {
    const t = describeRow({ nota: 'a'.repeat(900) }, [
      { key: 'nota', label: 'Nota', type: 'text' },
    ]);
    expect(t.length).toBeLessThan(450);
  });
});
