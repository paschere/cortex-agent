import { useCallback, useEffect, useId, useState } from 'react';
import type { ReactNode } from 'react';
import './vidrio.css';

/** Piezas de la Torre de vidrio sin dependencias internas (las usan también el portal de clientes y ui.tsx). */

/** Marca de la barra superior. */
export const MARCA = 'GROUNDFLEX';

/** Reloj en vivo «10:20:41 BOG · UTC-5» (hora de Bogotá). */
export function Reloj({ className = '' }: { className?: string }) {
  const fmt = useCallback(() => new Intl.DateTimeFormat('es-CO', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false, timeZone: 'America/Bogota' }).format(new Date()), []);
  const [t, setT] = useState(fmt);
  useEffect(() => {
    const id = setInterval(() => setT(fmt()), 1000);
    return () => clearInterval(id);
  }, [fmt]);
  return (
    <span className={`oc-reloj-v ${className}`} role="timer" aria-label={`Hora en Bogotá ${t}`}>
      {t}
      <small aria-hidden="true">BOG · UTC-5</small>
    </span>
  );
}

/** Superficie de vidrio esmerilado: la base de toda tarjeta. */
export function Vidrio({ como: Tag = 'div', className = '', children, ...rest }: { como?: 'div' | 'section' | 'article' | 'aside'; className?: string; children: ReactNode } & React.HTMLAttributes<HTMLElement>) {
  return (
    <Tag className={`oc-vidrio ${className}`} {...(rest as object)}>
      {children}
    </Tag>
  );
}

/** Anillo de avance (SVG) con degradado turquesa → azul; `tono` lo pinta de ok/aviso/crítico. */
export function Anillo({
  valor,
  tam = 96,
  grosor = 9,
  tono,
  unidad = '%',
  etiqueta,
  children,
}: {
  valor: number;
  tam?: number;
  grosor?: number;
  tono?: 'ok' | 'warn' | 'bad';
  unidad?: string;
  etiqueta?: string;
  children?: ReactNode;
}) {
  const id = useId().replace(/:/g, '');
  const v = Math.max(0, Math.min(100, Number.isFinite(valor) ? valor : 0));
  const r = (tam - grosor) / 2;
  const c = 2 * Math.PI * r;
  const color = tono === 'ok' ? ['#0b7f5c', '#4cc9a4'] : tono === 'warn' ? ['#E8A317', '#f5c557'] : tono === 'bad' ? ['#E5484D', '#f0787c'] : ['#0B7A8F', '#3B6CF0'];
  return (
    <span className={`oc-anillo ${tono ?? ''}`} style={{ width: tam, height: tam }} role="img" aria-label={etiqueta ?? `${Math.round(v)} ${unidad}`}>
      <svg width={tam} height={tam} viewBox={`0 0 ${tam} ${tam}`} aria-hidden="true">
        <defs>
          <linearGradient id={`g${id}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor={color[0]} />
            <stop offset="1" stopColor={color[1]} />
          </linearGradient>
        </defs>
        <circle className="fondo" cx={tam / 2} cy={tam / 2} r={r} strokeWidth={grosor} />
        <circle className="arco" cx={tam / 2} cy={tam / 2} r={r} strokeWidth={grosor} stroke={`url(#g${id})`} strokeDasharray={c} strokeDashoffset={c * (1 - v / 100)} />
      </svg>
      <span className="centro-a" style={{ fontSize: Math.round(tam * 0.25) }}>
        {children ?? (
          <>
            {Math.round(v)}
            <u>{unidad}</u>
          </>
        )}
      </span>
    </span>
  );
}

