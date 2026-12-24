import { describe, expect, it } from 'vitest';
import { getTool } from '../registry';
import { checkTransition, flowProblems, flowSchema, normalizeFlow } from './flow';
import {
  WORKFLOW_TEMPLATES,
  workflowDefineInput,
  workflowFlow,
  workflowTemplateById,
  workflowTemplatesFor,
} from './flow-templates';
import { trackerFieldsPartialSchema } from './schema';

describe('plantillas de flujo', () => {
  it('ids y slugs únicos', () => {
    expect(new Set(WORKFLOW_TEMPLATES.map((t) => t.id)).size).toBe(WORKFLOW_TEMPLATES.length);
    expect(new Set(WORKFLOW_TEMPLATES.map((t) => t.slug)).size).toBe(WORKFLOW_TEMPLATES.length);
  });

  for (const t of WORKFLOW_TEMPLATES) {
    describe(t.name, () => {
      const input = workflowDefineInput(t, { approverRole: 'supervisor' });

      it('sus campos pasan el esquema de trackers.define', () => {
        const parsed = trackerFieldsPartialSchema.safeParse(input.fields);
        if (!parsed.success) throw new Error(JSON.stringify(parsed.error.issues));
      });

      it('su flujo pasa el esquema y no tiene problemas contra sus campos', () => {
        const state = input.fields.find((f) => f.key === t.stateField);
        expect(state?.flow).toBeDefined();
        const def = flowSchema.parse(state?.flow);
        const flow = normalizeFlow(def);
        expect(flowProblems(state as never, flow, input.fields as never)).toEqual([]);
      });

      it('todo estado se alcanza desde el primero', () => {
        const flow = normalizeFlow(workflowFlow(t));
        const seen = new Set([flow.states[0]]);
        let grew = true;
        while (grew) {
          grew = false;
          for (const tr of flow.transitions)
            if (seen.has(tr.from) && !seen.has(tr.to)) {
              seen.add(tr.to);
              grew = true;
            }
        }
        expect([...seen].sort()).toEqual([...flow.states].sort());
      });
    });
  }

  it('los pasos de aprobación quedan para quien aprueba', () => {
    const t = workflowTemplateById('reembolso_gastos');
    if (!t) throw new Error('falta la plantilla');
    const input = workflowDefineInput(t, { approverRole: 'supervisor' });
    const field = input.fields.find((f) => f.key === 'estado');
    const flow = normalizeFlow(flowSchema.parse(field?.flow));
    const base = {
      flow,
      field: field as never,
      fields: input.fields as never,
      from: 'Registrado',
      values: { soporte: 'foto.jpg', motivo: 'Sin soporte' },
    };
    expect(
      checkTransition({ ...base, to: 'Aprobado', actor: { roles: ['operario'], admin: false } }).ok,
    ).toBe(false);
    expect(
      checkTransition({ ...base, to: 'Aprobado', actor: { roles: ['supervisor'], admin: false } })
        .ok,
    ).toBe(true);
    // Sin rol pedido, el salto está abierto.
    const open = normalizeFlow(workflowFlow(t));
    expect(open.transitions.every((x) => x.roles.length === 0)).toBe(true);
  });

  it('la visita no se termina sin foto y firma', () => {
    const t = workflowTemplateById('visita_campo');
    if (!t) throw new Error('falta la plantilla');
    const input = workflowDefineInput(t);
    const field = input.fields.find((f) => f.key === 'estado');
    const flow = normalizeFlow(flowSchema.parse(field?.flow));
    const r = checkTransition({
      flow,
      field: field as never,
      fields: input.fields as never,
      from: 'En sitio',
      to: 'Terminada',
      values: { foto: 'a.jpg' },
      actor: { roles: [], admin: false },
    });
    expect(r.ok).toBe(false);
  });

  it('el soporte puede volver de «esperando cliente» a «en atención»', () => {
    const t = workflowTemplateById('caso_soporte');
    if (!t) throw new Error('falta la plantilla');
    const flow = normalizeFlow(workflowFlow(t));
    expect(flow.transitions).toContainEqual({
      from: 'Esperando cliente',
      to: 'En atención',
      roles: [],
    });
    expect(flow.states).toContain('En atención');
  });

  it('ordena según la función', () => {
    expect(workflowTemplatesFor('comercial')[0]?.forWhom).toContain('comercial');
    expect(workflowTemplatesFor('campo')[0]?.forWhom).toContain('campo');
    expect(workflowTemplatesFor(null)).toHaveLength(WORKFLOW_TEMPLATES.length);
  });

  it('la herramienta devuelve el input de define', async () => {
    const tool = getTool('trackers.workflow_templates');
    if (!tool) throw new Error('no está registrada');
    const out = (await tool.handler(
      tool.inputSchema.parse({ id: 'permiso_vacaciones' }),
      {} as never,
    )) as {
      templates: Array<{ define: { slug: string } }>;
    };
    expect(out.templates).toHaveLength(1);
    expect(out.templates[0]?.define.slug).toBe('permisos');
  });
});

describe('umbral en las plantillas', () => {
  it('la compra grande la aprueba el gerente', () => {
    const t = workflowTemplateById('solicitud_compra');
    if (!t) throw new Error('falta la plantilla');
    const input = workflowDefineInput(t, {
      approverRole: 'supervisor',
      seniorRole: 'gerente',
      aboveAmount: 5_000_000,
    });
    const field = input.fields.find((f) => f.key === 'estado');
    const flow = normalizeFlow(flowSchema.parse(field?.flow));
    expect(flowProblems(field as never, flow, input.fields as never)).toEqual([]);
    const base = {
      flow,
      field: field as never,
      fields: input.fields as never,
      from: 'Solicitada',
      to: 'Aprobada',
    };
    const sup = { roles: ['supervisor'], admin: false };
    expect(checkTransition({ ...base, values: { valor: 1_000_000 }, actor: sup }).ok).toBe(true);
    expect(checkTransition({ ...base, values: { valor: 9_000_000 }, actor: sup }).ok).toBe(false);
    expect(
      checkTransition({
        ...base,
        values: { valor: 9_000_000 },
        actor: { roles: ['gerente'], admin: false },
      }).ok,
    ).toBe(true);
  });
});
