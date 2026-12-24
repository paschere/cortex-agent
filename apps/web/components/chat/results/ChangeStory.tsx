'use client';

import { WaterfallChart, type WaterfallStepView } from '@/components/charts/WaterfallChart';
import { Minus, TrendingDown, TrendingUp } from 'lucide-react';
import type { ResultViewProps } from './registry';

/**
 * EL PORQUÉ DE UNA CIFRA, EN LA CONVERSACIÓN (`views.explain_change`).
 *
 * Las frases y las cifras llegan escritas del servidor (views/drivers.ts): esta
 * vista no suma, no compara y no formatea. Sólo pone juntas la historia y la
 * cascada, que es lo que hace que «subió porque Acme compró más» se crea: se ve
 * el camino de un total al otro, y suma.
 */

interface Story {
  metric: string;
  versus: string | null;
  headline: string;
  sentences: string[];
  direction: 'up' | 'down' | 'flat';
  tone: 'good' | 'bad' | 'neutral';
  goodWhen: 'up' | 'down';
  waterfall: WaterfallStepView[];
}

const KINDS = new Set(['start', 'delta', 'end']);

export function storyOf(result: unknown): Story | null {
  if (!result || typeof result !== 'object') return null;
  const r = result as Record<string, unknown>;
  if (typeof r.headline !== 'string' || !Array.isArray(r.waterfall)) return null;
  const waterfall = r.waterfall.flatMap((raw): WaterfallStepView[] => {
    if (!raw || typeof raw !== 'object') return [];
    const s = raw as Record<string, unknown>;
    if (
      typeof s.label !== 'string' ||
      typeof s.display !== 'string' ||
      !KINDS.has(s.kind as string) ||
      ![s.value, s.from, s.to].every((n) => typeof n === 'number' && Number.isFinite(n))
    )
      return [];
    return [
      {
        label: s.label,
        kind: s.kind as WaterfallStepView['kind'],
        value: s.value as number,
        from: s.from as number,
        to: s.to as number,
        display: s.display,
      },
    ];
  });
  const direction = r.direction === 'up' || r.direction === 'down' ? r.direction : 'flat';
  const tone = r.tone === 'good' || r.tone === 'bad' ? r.tone : 'neutral';
  return {
    metric: typeof r.metric === 'string' ? r.metric : 'La cifra',
    versus: typeof r.versus === 'string' ? r.versus : null,
    headline: r.headline,
    sentences: Array.isArray(r.sentences)
      ? r.sentences.filter((x): x is string => typeof x === 'string')
      : [r.headline],
    direction,
    tone,
    goodWhen: r.goodWhen === 'down' ? 'down' : 'up',
    waterfall,
  };
}

export function ChangeStory({ result }: ResultViewProps) {
  const story = storyOf(result);
  if (!story) return null;
  const Icon =
    story.direction === 'up' ? TrendingUp : story.direction === 'down' ? TrendingDown : Minus;
  const tint =
    story.tone === 'good' ? 'text-emerald' : story.tone === 'bad' ? 'text-rose' : 'text-ink-muted';
  const [, ...why] = story.sentences;
  return (
    <div className="space-y-3 rounded-card border border-border bg-surface px-4 py-4 shadow-card">
      <div className="field-label flex items-center gap-2 text-primary">
        <Icon className={`h-3.5 w-3.5 ${tint}`} />
        Qué cambió y por qué
      </div>
      <p className="text-sm font-semibold leading-relaxed text-ink">{story.headline}</p>
      {why.length ? (
        <ul className="space-y-1 text-sm leading-relaxed text-ink-muted">
          {why.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ul>
      ) : null}
      <WaterfallChart
        steps={story.waterfall}
        goodWhen={story.goodWhen}
        name={`${story.metric}${story.versus ? ` ${story.versus}` : ''}: de dónde a dónde`}
      />
    </div>
  );
}
