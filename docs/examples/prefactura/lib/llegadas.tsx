import { cortex } from '@cortex/app-sdk';
import { ChevronDown, ChevronUp, PackageCheck, Plane } from 'lucide-react';
import { useState } from 'react';
import { type Guia, type Manifiesto, T_GUIAS, T_MANIFIESTOS, T_VUELOS, aGuia, txt, num } from './datos';
import { dia, entero, hoyIso, kg } from './formato';

/**
 * LO QUE VIENE DE OPERACIÓN — guías que Documental ya cargó en un vuelo y que todavía no
 * están en un manifiesto. Al recibirse el vuelo, Cortex crea su manifiesto y las mete solo;
 * aquí se ve lo que está por llegar y, si algo quedó por fuera, se pasa con un botón.
 */

export interface Vuelo {
  id: string;
  numero: string;
  fecha: string;
  hora: string;
  estado: string;
  manifiesto: string;
}

export interface Llegada {
  vuelo: Vuelo;
  guias: Guia[];
  piezas: number;
  kilos: number;
  /** El vuelo ya se recibió: estas guías deberían estar facturándose. */
  llego: boolean;
}

const LLEGO = ['Recibido', 'Cerrado'];

/** Guías de Operación sin manifiesto, por vuelo. Si el rol no ve los vuelos, no muestra nada. */
export async function cargarLlegadas(): Promise<Llegada[]> {
  const [esperadas, recibidas, vs] = await Promise.all([
    cortex.tables.query(T_GUIAS, { where: { etapa: 'Esperada' }, limit: 500 }),
    cortex.tables.query(T_GUIAS, { where: { etapa: 'Recibida' }, limit: 500 }),
    cortex.tables.query(T_VUELOS, { order: { field: 'fecha', dir: 'desc' }, limit: 300 }),
  ]);
  const vuelos = new Map<string, Vuelo>(
    vs.rows.map((r) => [
      r.id,
      {
        id: r.id,
        numero: txt(r.values.numero_vuelo) || r.label,
        fecha: txt(r.values.fecha).slice(0, 10),
        hora: (txt(r.values.hora_estimada_actual) || txt(r.values.hora_estimada)).slice(0, 5),
        estado: txt(r.values.estado),
        manifiesto: txt(r.values.manifiesto_numero),
      },
    ]),
  );
  const por = new Map<string, Llegada>();
  for (const r of [...esperadas.rows, ...recibidas.rows]) {
    const g = { ...aGuia(r) };
    const vuelo = vuelos.get(g.vueloId);
    if (!vuelo || g.manifiestoId || g.estado !== 'Pendiente' || vuelo.estado === 'Cancelado') continue;
    const l = por.get(vuelo.id) ?? { vuelo, guias: [], piezas: 0, kilos: 0, llego: LLEGO.includes(vuelo.estado) };
    l.guias.push(g);
    l.piezas += g.piezas ?? num(r.values.piezas_recibidas) ?? num(r.values.piezas_esperadas) ?? 0;
    l.kilos += g.kilos ?? num(r.values.kilos_recibidos) ?? num(r.values.kilos_esperados) ?? 0;
    por.set(vuelo.id, l);
  }
  return [...por.values()].sort((a, b) => `${a.vuelo.fecha}${a.vuelo.hora}`.localeCompare(`${b.vuelo.fecha}${b.vuelo.hora}`));
}

/** El manifiesto que le toca a un vuelo: el que ya tiene, o el que trae su mismo número. */
export const suManifiesto = (l: Llegada, ms: Manifiesto[]): Manifiesto | undefined =>
  ms.find((m) => m.vueloId === l.vuelo.id) ?? (l.vuelo.manifiesto ? ms.find((m) => m.numero === l.vuelo.manifiesto) : undefined);

/** Pasa las guías de un vuelo a su manifiesto; si el vuelo no tiene, lo crea. */
export async function pasarAManifiesto(l: Llegada, ms: Manifiesto[]): Promise<void> {
  const hoy = hoyIso();
  let id = suManifiesto(l, ms)?.id;
  if (!id) {
    const m = await cortex.tables.insert(T_MANIFIESTOS, {
      nombre: l.vuelo.manifiesto || `${l.vuelo.numero} · ${l.vuelo.fecha}`,
      ...(l.vuelo.manifiesto ? { n_manifiesto: l.vuelo.manifiesto } : {}),
      vuelo: l.vuelo.id,
      fecha_traslado: hoy,
      estado: 'Pendiente',
    });
    id = m.id;
  }
  // La etapa va primero: con ella el servidor copia los kilos y piezas recibidos.
  for (const g of l.guias)
    await cortex.tables.update(T_GUIAS, g.id, { etapa: 'Recibida', fecha_traslado: g.fechaTraslado || hoy, manifiesto: id });
}

const cuando = (v: Vuelo): string => {
  const d = v.fecha === hoyIso() ? 'hoy' : dia(v.fecha);
  if (['Aterrizó', 'En atención'].includes(v.estado)) return `En tierra, ${d}`;
  return v.hora ? `Llega ${d} a las ${v.hora}` : `Llega ${d}`;
};
const nGuias = (n: number) => `${entero(n)} ${n === 1 ? 'guía' : 'guías'}`;

export function Llegadas({
  lista,
  puedePasar,
  ocupado,
  pasar,
}: {
  lista: Llegada[];
  puedePasar: boolean;
  ocupado: boolean;
  pasar: (l: Llegada) => void;
}) {
  const [abierto, setAbierto] = useState(false);
  const faltan = lista.filter((l) => l.llego);
  const vienen = lista.filter((l) => !l.llego);
  if (!lista.length) return null;
  const guias = vienen.reduce((t, l) => t + l.guias.length, 0);
  const kilos = vienen.reduce((t, l) => t + l.kilos, 0);
  return (
    <div className="llegadas entra">
      {faltan.map((l) => (
        <section key={l.vuelo.id} className="llegada falta">
          <span className="llegada-ic ambar">
            <PackageCheck size={18} aria-hidden />
          </span>
          <div className="llegada-tx">
            <b>
              {l.vuelo.numero} ya llegó y tiene {nGuias(l.guias.length)} sin facturar
            </b>
            <span className="tenue num">
              {dia(l.vuelo.fecha)} · {entero(l.piezas)} piezas · {kg(l.kilos)} kg
            </span>
          </div>
          {puedePasar && (
            <button type="button" className="btn tinta" disabled={ocupado} onClick={() => pasar(l)}>
              Pasar a su manifiesto
            </button>
          )}
        </section>
      ))}
      {vienen.length > 0 && (
        <section className="llegada-caja">
          <button type="button" className="llegada" aria-expanded={abierto} onClick={() => setAbierto(!abierto)}>
            <span className="llegada-ic">
              <Plane size={18} aria-hidden />
            </span>
            <span className="llegada-tx">
              <b>
                {vienen.length === 1 ? '1 vuelo viene en camino' : `${vienen.length} vuelos vienen en camino`}
              </b>
              <span className="tenue num">
                {nGuias(guias)} · {kg(kilos)} kg. Entran solas cuando Operación reciba el vuelo.
              </span>
            </span>
            {abierto ? <ChevronUp size={18} aria-hidden /> : <ChevronDown size={18} aria-hidden />}
          </button>
          {abierto && (
            <ul className="llegada-lista">
              {vienen.map((l) => (
                <li key={l.vuelo.id}>
                  <b>{l.vuelo.numero}</b>
                  <span className="tenue">{cuando(l.vuelo)}</span>
                  <span className="tenue clientes">
                    {[...new Set(l.guias.map((g) => g.cliente?.label ?? '').filter(Boolean))].join(', ')}
                  </span>
                  <span className="num der">
                    {nGuias(l.guias.length)} · {kg(l.kilos)} kg
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
