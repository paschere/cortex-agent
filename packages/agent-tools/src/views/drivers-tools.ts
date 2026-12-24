import { z } from 'zod';
import { registerTool } from '../index';
import { explainChange } from './drivers';

/**
 * `views.explain_change`: el porqué de un cambio, escrito por reglas.
 *
 * El modelo ya trae, de una herramienta anterior de este turno, la misma cifra
 * partida por algo (cliente, producto, sede) en dos periodos. Esta herramienta
 * no lee nada: suma, compara y escribe las frases. Así «subió porque Acme
 * compró más» deja de ser una impresión del modelo y pasa a ser una cuenta que
 * cuadra — la cascada suma exactamente el total nuevo.
 */
const valueSchema = z.object({
  key: z.string().min(1).max(120),
  value: z.number().finite(),
});

export const viewsExplainChange = registerTool({
  id: 'views.explain_change',
  description:
    'Explain WHY a number changed between two periods, in plain Spanish, from the same figure broken down by one dimension (customer, product, branch, seller…). Pass the rows you ALREADY got from another tool in this turn — this tool reads nothing and invents nothing: it sums each period, ranks what moved the total most (new, lost, up, down), and writes the sentences plus a waterfall (start → each driver → end) that adds up exactly. Use it whenever someone asks "¿por qué subieron/bajaron…?", "¿qué cambió?", or when you report a change and can break it down. Quote its `text` as is; do not restate the figures differently. Money is in full pesos (only ≥ mil millones is abbreviated).',
  inputSchema: z.object({
    metric: z.string().min(1).max(60).describe('Nombre de la cifra: «Ventas», «Gastos».'),
    dimension: z.string().min(1).max(30).optional().describe('Qué es cada fila: «cliente».'),
    dimensionPlural: z.string().min(1).max(30).optional(),
    versus: z.string().max(60).optional().describe('«frente a noviembre».'),
    current: z.array(valueSchema).max(1_000),
    previous: z.array(valueSchema).max(1_000),
    format: z.enum(['money', 'number', 'percent']).default('money'),
    currency: z
      .string()
      .regex(/^[A-Z]{3}$/)
      .default('COP'),
    goodWhen: z.enum(['up', 'down']).default('up'),
    maxDrivers: z.number().int().min(1).max(6).default(3),
  }),
  outputSchema: z.object({
    text: z.string(),
    headline: z.string(),
    sentences: z.array(z.string()),
    direction: z.enum(['up', 'down', 'flat']),
    tone: z.enum(['good', 'bad', 'neutral']),
    previousTotal: z.number(),
    currentTotal: z.number(),
    delta: z.number(),
    pct: z.number().nullable(),
    drivers: z.array(
      z.object({
        key: z.string(),
        previous: z.number(),
        current: z.number(),
        delta: z.number(),
        share: z.number().nullable(),
        kind: z.enum(['nuevo', 'perdido', 'subio', 'bajo']),
      }),
    ),
    waterfall: z.array(
      z.object({
        label: z.string(),
        kind: z.enum(['start', 'delta', 'end']),
        value: z.number(),
        from: z.number(),
        to: z.number(),
        display: z.string(),
      }),
    ),
    metric: z.string(),
    versus: z.string().nullable(),
    goodWhen: z.enum(['up', 'down']),
  }),
  handler: async (input) => {
    const story = explainChange(input);
    return {
      text: story.text,
      headline: story.headline,
      sentences: story.sentences,
      direction: story.direction,
      tone: story.tone,
      previousTotal: story.previousTotal,
      currentTotal: story.currentTotal,
      delta: story.delta,
      pct: story.pct,
      drivers: [...story.pushing, ...story.against].map((d) => ({
        key: d.key,
        previous: d.previous,
        current: d.current,
        delta: d.delta,
        share: d.share,
        kind: d.kind,
      })),
      waterfall: story.waterfall,
      metric: story.metric,
      versus: input.versus?.trim() || null,
      goodWhen: input.goodWhen,
    };
  },
});
