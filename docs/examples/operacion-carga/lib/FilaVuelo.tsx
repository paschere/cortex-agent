import { cortex } from '@cortex/app-sdk';
import { ChevronRight } from 'lucide-react';
import type { Vuelo } from './datos';
import { semaforo } from './documental';
import type { Plazo, Tramite } from './documental';
import { fechaCorta, hhmm, kg } from './formato';
import { PASOS, SIN_LLEGAR, marchaDe } from './marcha';
import { normNombre } from './manifiesto';
import type { PasoId, Recorrido } from './recorrido';

/** UN VUELO POR RENGLÓN — cómo va en plataforma (FilaVuelo) o cómo van sus papeles (FilaDoc). */

const irA = (screen: string, prefill?: Record<string, string | number>) => void cortex.nav.go({ screen, prefill }).catch(() => undefined);

export function FilaVuelo({ v, ahora, anterior, tramite, equipos = 0, onAbrir }: { v: Vuelo; ahora: number; anterior?: boolean; tramite?: Tramite; equipos?: number; onAbrir?: () => void }) {
  const m = marchaDe(v, ahora);
  const x = tramite ? semaforo(tramite, ahora) : null;
  const quien = v.atendidoPor || v.asignados;
  const llego = v.llegadaHora && !SIN_LLEGAR.includes(v.estado);
  const cambio = !llego && v.hora && v.horaActual && hhmm(v.hora) !== hhmm(v.horaActual);
  return (
    <li>
      <button type="button" className="cm-vuelo" onClick={onAbrir ?? (() => irA('vuelo', { vuelo: v.id }))}>
        <span className="cm-hora">
          {hhmm(llego ? v.llegadaHora : v.horaActual) || '—'}
          <small>{anterior ? fechaCorta(v.fecha).replace(' de ', ' ') : llego ? 'llegó' : cambio ? <s>{hhmm(v.hora)}</s> : 'estimada'}</small>
        </span>
        <span className="cm-dos">
          <b>{v.numero}</b>
          <span>{[v.aerolinea, v.origen].filter(Boolean).join(' · ')}</span>
        </span>
        <span className={`cm-va ${m.tono}`}>
          <b>{m.frase}</b>
          {m.pasos[0] ? (
          <span className="cm-pasos" role="img" aria-label={PASOS.map((p, i) => `${p}: ${m.pasos[i] === 1 ? 'sí' : m.pasos[i] ? 'en eso' : 'no'}`).join(', ')}>
            {m.pasos.map((p, i) => (
              <i key={PASOS[i]} className={p === 1 ? 'si' : p ? 'va' : ''} style={p && p < 1 ? { ['--p' as string]: `${Math.round(p * 100)}%` } : undefined} />
            ))}
          </span>
          ) : null}
        </span>
        <span className="cm-dos cm-quien">
          <b>{quien || (SIN_LLEGAR.includes(v.estado) ? 'Sin asignar' : '')}</b>
          <span>{[v.palletsEsp ? `${v.palletsEsp} pallets` : kg(v.kilosEsp), equipos ? `${equipos} ${equipos === 1 ? 'equipo' : 'equipos'}` : ''].filter(Boolean).join(' · ')}</span>
          {x && (x.vencido || x.porVencer) ? <span className={`cm-dian ${x.vencido ? 'bad' : ''}`}>DIAN: {x.texto.toLowerCase()}</span> : null}
        </span>
        <ChevronRight size={18} aria-hidden="true" color="var(--suave)" />
      </button>
    </li>
  );
}

const COMO = { hecho: 'listo', toca: 'te toca', espera: 'todavía no' } as const;

export function FilaDoc({ v, r, ahora, hoy, plazos, paso }: { v: Vuelo; r: Recorrido; ahora: number; hoy: string; plazos?: Plazo[]; paso?: PasoId }) {
  const t = r.tramite;
  const x = t ? semaforo(t, ahora, plazos?.find((p) => normNombre(p.tramite) === normNombre(t.tramite))?.avisarHorasAntes) : null;
  const llego = v.llegadaHora && !SIN_LLEGAR.includes(v.estado);
  const ir = paso ?? r.toca;
  return (
    <li>
      <button type="button" className="cm-vuelo" onClick={() => irA('vuelo', { vuelo: v.id, ...(ir ? { tab: ir } : {}) })}>
        <span className="cm-hora">
          {hhmm(llego ? v.llegadaHora : v.horaActual) || '—'}
          <small>{v.fecha !== hoy ? fechaCorta(v.fecha).replace(' de ', ' ') : llego ? 'llegó' : 'estimada'}</small>
        </span>
        <span className="cm-dos">
          <b>{v.numero}</b>
          <span>{[v.aerolinea, v.origen].filter(Boolean).join(' · ')}</span>
        </span>
        <span className={`cm-va ${r.tono}`}>
          <b>{r.frase}</b>
          <span className="cm-pasos" role="img" aria-label={r.pasos.map((p) => `${p.titulo}: ${COMO[p.estado]}`).join(', ')}>
            {r.pasos.map((p) => (
              <i key={p.id} className={p.estado === 'hecho' ? 'si' : p.id === r.toca ? 'toca' : ''} />
            ))}
          </span>
        </span>
        <span className="cm-dos cm-quien">
          <b>{r.accion}</b>
          {x && (x.vencido || x.porVencer || r.toca === 'dian') ? <span className={`cm-dian ${x.vencido ? 'bad' : ''}`}>DIAN: {x.texto.toLowerCase()}</span> : null}
        </span>
        <ChevronRight size={18} aria-hidden="true" color="var(--suave)" />
      </button>
    </li>
  );
}
