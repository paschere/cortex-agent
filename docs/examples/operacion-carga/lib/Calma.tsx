import { useState } from 'react';
import type { ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { Boton } from './ui';

/** Piezas de las pantallas nuevas: pocas, grandes y en palabras de todos los días. */

export function Titulo({ children, nota }: { children: ReactNode; nota?: ReactNode }) {
  return (
    <h2 className="cm-titulo">
      {children}
      {nota ? <small>{nota}</small> : null}
    </h2>
  );
}

export function Filtros<T extends string>({ valor, opciones, onChange }: { valor: T; opciones: { id: T; texto: string; n?: number }[]; onChange: (v: T) => void }) {
  return (
    <div className="cm-filtros" role="group" aria-label="Filtrar">
      {opciones.map((o) => (
        <button key={o.id} type="button" aria-pressed={valor === o.id} onClick={() => onChange(o.id)}>
          {o.texto}
          {o.n === undefined ? null : <span>{o.n}</span>}
        </button>
      ))}
    </div>
  );
}

export interface Pide {
  id: string;
  tono: 'bad' | 'warn' | 'info' | 'good';
  icono: ReactNode;
  titulo: string;
  detalle?: string;
  boton?: string;
  ir?: () => void;
}

/** Lo que necesita a alguien ahora: lo urgente arriba, cada renglón con su botón. */
export function Piden({ lista, tope = 3 }: { lista: Pide[]; tope?: number }) {
  const [todas, setTodas] = useState(false);
  if (!lista.length) return null;
  const ver = todas ? lista : lista.slice(0, tope);
  return (
    <section className="cm-ficha cm-pide" aria-label="Necesita atención">
      <ul>
        {ver.map((p) => (
          <li key={p.id}>
            <span className={`cm-ic ${p.tono}`} aria-hidden="true">
              {p.icono}
            </span>
            <span className="cm-tx">
              <b>{p.titulo}</b>
              {p.detalle ? <span>{p.detalle}</span> : null}
            </span>
            {p.boton && p.ir ? <Boton onClick={p.ir}>{p.boton}</Boton> : null}
          </li>
        ))}
      </ul>
      {lista.length > tope ? (
        <button type="button" className="cm-mas" onClick={() => setTodas(!todas)}>
          {todas ? 'Ver menos' : `Ver ${lista.length - tope} más`}
        </button>
      ) : null}
    </section>
  );
}

export function Pliegue({ titulo, nota, icono, abierto, children }: { titulo: string; nota?: ReactNode; icono?: ReactNode; abierto?: boolean; children: ReactNode }) {
  return (
    <details className="cm-pliegue" open={abierto}>
      <summary className={icono ? undefined : 'solo'}>
        {icono}
        {titulo}
        {nota ? <small>{nota}</small> : null}
        <ChevronDown size={18} aria-hidden="true" />
      </summary>
      <div>{children}</div>
    </details>
  );
}
