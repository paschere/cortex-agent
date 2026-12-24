import { describe, expect, it } from 'vitest';
import { type MemberDayFacts, buildMemberDay, registerExample } from './member-day';

const none: MemberDayFacts = {
  jobFunction: null,
  whatsapp: 'none',
  companyWhatsapp: true,
  firstRecord: false,
  sawMyDay: false,
};

describe('buildMemberDay', () => {
  it('quien llega: tres pasos, nada hecho', () => {
    const d = buildMemberDay(none);
    expect(d.steps.map((s) => s.id)).toEqual(['whatsapp', 'registro', 'dia']);
    expect(d.doneCount).toBe(0);
    expect(d.headline).toContain('3 pasos');
  });

  it('pedir el vínculo deja el paso esperando, no hecho', () => {
    const d = buildMemberDay({ ...none, whatsapp: 'requested' });
    expect(d.steps[0]?.status).toBe('waiting');
    expect(d.doneCount).toBe(0);
    expect(buildMemberDay({ ...none, whatsapp: 'linked' }).steps[0]?.status).toBe('done');
  });

  it('sin Cortex en WhatsApp en la empresa, ese paso no aparece', () => {
    const d = buildMemberDay({ ...none, companyWhatsapp: false });
    expect(d.steps.map((s) => s.id)).toEqual(['registro', 'dia']);
  });

  it('el ejemplo de registro habla de su trabajo', () => {
    expect(registerExample('comercial')).toContain('visita');
    expect(registerExample('campo')).toContain('entrega');
    expect(registerExample(null)).toMatch(/^registrar /);
    const d = buildMemberDay({ ...none, jobFunction: 'soporte' });
    expect(d.steps[1]?.text).toContain('soporte');
  });

  it('todo hecho', () => {
    const d = buildMemberDay({ ...none, whatsapp: 'linked', firstRecord: true, sawMyDay: true });
    expect(d.complete).toBe(true);
    expect(d.headline).toContain('Listo');
  });
});
