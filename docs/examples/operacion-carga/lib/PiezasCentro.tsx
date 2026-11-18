import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Radio, WifiOff } from 'lucide-react';
import { cortex } from '@cortex/app-sdk';
import type { Atencion, Evento, Vuelo } from './datos';
import type { EstadoVivo } from './enVivo';
import { Etapas, TarjetaEmbarque } from './Piezas';
import { LineaVuelo } from './LineaVuelo';
import { ETAPAS, reloj, tonoCrono } from './centro';
import type { Activa } from './centro';
import { Boton } from './ui';
import './centro.css';

/** Piezas visuales del centro de atención. */

const sinMovimiento = (): boolean => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** Número que sube o baja contando (700 ms) y da un saltito al cambiar. */
export function Cifra({ n }: { n: number }) {
  const [mostrado, setMostrado] = useState(n);
  const [salto, setSalto] = useState(0);
  const previo = useRef(n);
  useEffect(() => {
    const desde = previo.current;
    if (desde === n) return;
    previo.current = n;
    setSalto((x) => x + 1);
    if (sinMovimiento()) {
      setMostrado(n);
      return;
    }
    const t0 = performance.now();
    let raf = 0;
    const paso = (t: number) => {
      const k = Math.min(1, (t - t0) / 700);
      const e = 1 - (1 - k) ** 3;
      setMostrado(Math.round(desde + (n - desde) * e));
      if (k < 1) raf = requestAnimationFrame(paso);
    };
    raf = requestAnimationFrame(paso);
    return () => cancelAnimationFrame(raf);
  }, [n]);
  return (
    <span key={salto} className={`cn-cifra ${salto ? 'salto' : ''}`} aria-label={String(n)}>
      {mostrado}
    </span>
  );
}

/** «En vivo» con punto latiendo / «Reconectando…» / «Sin conexión en vivo». */
export function IndicadorConexion({ estado, hayVivo }: { estado: EstadoVivo; hayVivo: boolean }) {
  if (estado === 'live') {
    return (
      <span className="cn-conex en-vivo" role="status" title="Los cambios llegan en 1 o 2 segundos">
        <span className="oc-punto vivo" aria-hidden="true" /> En vivo
      </span>
    );
  }
  if (estado === 'reconnecting') {
    return (
      <span className="cn-conex reconectando" role="status">
        <Radio size={15} className="gira" aria-hidden="true" /> Reconectando…
      </span>
    );
  }
  return (
    <span className="cn-conex apagado" role="status" title={hayVivo ? 'Sin conexión en vivo' : 'Esta versión actualiza por sondeo'}>
      <WifiOff size={15} aria-hidden="true" /> {hayVivo ? 'Sin conexión en vivo' : 'Actualiza cada pocos minutos'}
    </span>
  );
}

/** Cronómetro vivo de la etapa actual, en verde / ámbar / rojo frente a su objetivo. */
export function Crono({ desde, objetivoMin, ahora }: { desde: number; objetivoMin: number; ahora: number }) {
  const seg = Math.max(0, (ahora - desde) / 1000);
  const t = tonoCrono(seg / 60, objetivoMin);
  return (
    <span className={`cn-crono ${t}`} title={`Objetivo: ${objetivoMin} min`}>
      {reloj(seg)}
    </span>
  );
}

/** Tarjeta de una atención activa: riel de etapas llegó → tomado → en proceso → cerrado con cronómetros. */
export function TarjetaActiva({ a, ahora, onAbrir }: { a: Activa; ahora: number; onAbrir?: () => void }) {
  const t = tonoCrono((ahora - a.desde) / 60_000, a.objetivoMin);
  const dur = (s: number | null) => (s === null ? '' : s < 90 ? `${s} s` : `${Math.round(s / 60)} min`);
  return (
    <li className={`cn-activa ${t}`}>
      <button type="button" className="cn-activa-top" onClick={onAbrir} disabled={!onAbrir}>
        <span className="tt">
          <small>{a.tipo === 'vuelo' ? 'Vuelo' : 'Tarea'}</small>
          <b>{a.titulo}</b>
          {a.sub ? <em>{a.sub}</em> : null}
        </span>
        <Crono desde={a.desde} objetivoMin={a.objetivoMin} ahora={ahora} />
      </button>
      <ol className="cn-riel" aria-label="Etapas">
        {a.tramos.map((tr, i) => (
          <li key={ETAPAS[i]} className={tr.estado === 'actual' ? `actual ${t}` : tr.estado}>
            <span className="pt" aria-hidden="true" />
            <b>{tr.etapa}</b>
            <small>{tr.estado === 'actual' ? <Crono desde={a.desde} objetivoMin={a.objetivoMin} ahora={ahora} /> : tr.estado === 'hecha' ? dur(tr.segundos) || 'listo' : ''}</small>
          </li>
        ))}
      </ol>
      <p className="cn-siguiente">
        <ArrowRight size={14} /> {a.siguiente}
        {a.quien ? ` · ${a.quien}` : ''}
        {t === 'bad' ? ` · pasó el objetivo de ${a.objetivoMin} min` : ''}
      </p>
    </li>
  );
}

/** Vista rápida de un vuelo (la misma tarjeta de embarque, etapas y línea de tiempo del panel de Vuelos). */
export function VistaVuelo({ v, atenciones, eventos }: { v: Vuelo; atenciones: Atencion[]; eventos: Evento[] }) {
  return (
    <div className="oc-form">
      <TarjetaEmbarque v={v} />
      <Etapas estado={v.estado} />
      <div className="oc-btns">
        <Boton tono="primario" onClick={() => void cortex.nav.go({ screen: 'vuelo', prefill: { vuelo: v.id } }).catch(() => undefined)} icono={<ArrowRight size={16} />}>
          Abrir ficha completa
        </Boton>
      </div>
      <div>
        <h3 style={{ marginBottom: 6 }}>Qué ha pasado</h3>
        <LineaVuelo v={v} atenciones={atenciones} eventos={eventos} />
      </div>
    </div>
  );
}

/** Posición de plataforma en el radar. */
export interface PosicionRadar {
  pos: string;
  tono: 'ok' | 'warn' | 'crit' | 'info' | 'libre';
  linea1: string;
  linea2?: string;
}

/** Posiciones por defecto de la plataforma de carga (El Dorado), en orden de recorrido. */
const POSICIONES_BASE = ['P-09', 'P-10', 'P-11', 'P-12', 'P-14', 'P-16'];

/** Posición «P-14» dentro de un texto libre, o null. */
export const posicionDe = (texto: string): string | null => {
  const m = /\bP-?(\d{1,2})\b/i.exec(texto);
  return m ? `P-${String(m[1]).padStart(2, '0')}` : null;
};

/** Radar de plataforma: cada posición pulsa según su estado (rojo pasó el objetivo, ámbar por vencer, verde en tiempo). */
export function RadarPlataforma({ activas, ahora, extra = [] }: { activas: Activa[]; ahora: number; extra?: PosicionRadar[] }) {
  const mapa = new Map<string, PosicionRadar>();
  for (const a of activas) {
    const p = posicionDe(a.sub);
    if (!p) continue;
    const min = Math.max(0, (ahora - a.desde) / 60000);
    const t = tonoCrono(min, a.objetivoMin);
    const previo = mapa.get(p);
    const tono: PosicionRadar['tono'] = t === 'bad' ? 'crit' : t === 'warn' ? 'warn' : 'ok';
    const peso = { libre: 0, info: 1, ok: 2, warn: 3, crit: 4 } as const;
    if (!previo || peso[tono] > peso[previo.tono]) mapa.set(p, { pos: p, tono, linea1: a.titulo, linea2: a.quien });
  }
  for (const e of extra) if (!mapa.has(e.pos)) mapa.set(e.pos, e);
  const pos = [...new Set([...POSICIONES_BASE, ...mapa.keys()])].sort();
  const n = pos.length;
  const ancho = 480;
  const margen = 48;
  const paso = (ancho - margen * 2) / n;
  return (
    <div>
      <svg className="oc-radar" viewBox={`0 0 ${ancho} 178`} role="img" aria-label={`Plataforma: ${[...mapa.values()].map((x) => `${x.pos} ${x.linea1}`).join(', ') || 'sin posiciones ocupadas'}`}>
        <path className="rd-via" d={`M8 168 H${ancho - 10}`} />
        {pos.map((p, i) => {
          const d = mapa.get(p);
          const cx = margen + paso * i + paso / 2;
          const cy = i % 2 ? 56 : 92;
          return (
            <g key={p} className={`rd-pos ${d?.tono ?? 'libre'}`}>
              <circle className="rd-p" cx={cx} cy={cy} r="26" />
              <circle className="rd-o" cx={cx} cy={cy} r="26" />
              <text className="rd-t" x={cx} y={cy + 4} textAnchor="middle">
                {p}
              </text>
              <text className="rd-s" x={cx} y={cy + 44} textAnchor="middle">
                {d ? d.linea1.slice(0, 10) : 'libre'}
              </text>
            </g>
          );
        })}
      </svg>
      <div className="oc-radar-leyenda" aria-hidden="true">
        <span className="oc-chip bad">Pasó el objetivo</span>
        <span className="oc-chip warn">Por vencer</span>
        <span className="oc-chip good">En tiempo</span>
        <span className="oc-chip quiet">Libre</span>
      </div>
    </div>
  );
}
