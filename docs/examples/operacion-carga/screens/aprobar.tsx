import { useMemo, useState } from 'react';
import { cortex } from '@cortex/app-sdk';
import { Check, ChevronDown, MessageSquareWarning, RefreshCw, X } from 'lucide-react';
import { Filtros } from '../lib/Calma';
import { aAtencion, aEquipo, traerTodo, useAcciones, useCarga } from '../lib/datos';
import type { Atencion, Equipo } from '../lib/datos';
import { InformeVuelo } from '../lib/InformeVuelo';
import { cop, fechaCorta, num } from '../lib/formato';
import { Boton, Campo, Chip, ErrorCaja, Estado, Hoja, Pantalla, useOperacion } from '../lib/ui';

/**
 * CERRAR VUELOS — el supervisor ve en una hoja todo lo que pasó con cada vuelo que cerró el operario y
 * decide: cerrar, pedir corrección (con nota) o rechazar (con motivo). El informe se imprime desde aquí.
 */

interface Datos {
  atenciones: Atencion[];
  equipos: Equipo[];
}

async function cargar(): Promise<Datos> {
  const [as, es] = await Promise.all([
    cortex.tables.query('atenciones', { order: { field: 'created_at', dir: 'desc' }, limit: 200 }),
    traerTodo('equipos_usados', { order: { field: 'created_at', dir: 'desc' } }, 1000).catch(() => []),
  ]);
  return { atenciones: as.rows.map(aAtencion), equipos: es.map(aEquipo) };
}

type Decision = { a: Atencion; tipo: 'rechazar' | 'devolver' };

export default function Aprobar() {
  const { data, loading, error, refresh } = useCarga(cargar, [], 60_000, ['atenciones', 'equipos_usados']);
  const acc = useAcciones('atenciones');
  const op = useOperacion();
  const [vista, setVista] = useState<'pendientes' | 'resueltas'>('pendientes');
  const [decision, setDecision] = useState<Decision | null>(null);

  const pendientes = useMemo(() => (data?.atenciones ?? []).filter((a) => a.estado === 'Por aprobar').sort((x, y) => Number(y.fueraDeMargen || y.fueraDeZona) - Number(x.fueraDeMargen || x.fueraDeZona)), [data]);
  const resueltas = useMemo(() => (data?.atenciones ?? []).filter((a) => a.estado === 'Aprobada' || a.estado === 'Rechazada').slice(0, 25), [data]);
  const lista = vista === 'pendientes' ? pendientes : resueltas;
  const equiposDe = (id: string) => (data?.equipos ?? []).filter((e) => e.atencionId === id);
  const costoDe = (a: Atencion) => a.costoEquipos || equiposDe(a.id).reduce((t, e) => t + (e.costoCop || e.porPagar), 0);
  // El primero llega abierto: es el que toca revisar.
  const [abierta, setAbierta] = useState<string | null | undefined>(undefined);
  const abiertaId = abierta === undefined ? (vista === 'pendientes' ? pendientes[0]?.id : null) : abierta;

  const aprobar = async (a: Atencion) => {
    const ok = await op.correr(() => cortex.tables.action('atenciones', a.id, 'aprobar'), `${a.vuelo} cerrado.`);
    if (ok) {
      setAbierta(undefined);
      await refresh();
    }
  };

  return (
    <Pantalla
      activa="aprobar"
      titulo="Cerrar vuelos"
      sub={data ? (pendientes.length ? `${pendientes.length} ${pendientes.length === 1 ? 'vuelo espera' : 'vuelos esperan'} tu revisión` : 'Todo al día') : undefined}
      acciones={<Boton onClick={() => void refresh()} icono={<RefreshCw size={16} />}>Actualizar</Boton>}
    >
      <Filtros valor={vista} onChange={(x) => { setVista(x); setAbierta(undefined); }} opciones={[{ id: 'pendientes', texto: 'Por cerrar', n: pendientes.length }, { id: 'resueltas', texto: 'Ya cerrados' }]} />
      {op.error ? <ErrorCaja mensaje={op.error} /> : null}

      <Estado
        cargando={loading}
        error={error}
        vacio={!lista.length}
        tituloVacio={vista === 'pendientes' ? 'Todo al día' : 'Aún no hay vuelos cerrados'}
        textoVacio={<p>{vista === 'pendientes' ? 'Cuando un operario termine un vuelo, aparece aquí para revisarlo.' : 'Los que cierres o rechaces se ven aquí.'}</p>}
        reintentar={() => void refresh()}
      >
        <div className="if-lista">
          {lista.map((a) => {
            const eq = equiposDe(a.id);
            const pend = a.estado === 'Por aprobar';
            const abre = abiertaId === a.id;
            const difs = [a.difPallets ? `${num(Math.abs(a.difPallets))} pallets ${a.difPallets < 0 ? 'menos' : 'más'}` : '', a.difPiezas ? `${num(Math.abs(a.difPiezas))} piezas ${a.difPiezas < 0 ? 'menos' : 'más'}` : '', a.difKilos ? `${num(Math.abs(a.difKilos), 1)} kg ${a.difKilos < 0 ? 'menos' : 'más'}` : ''].filter(Boolean);
            return (
              <section key={a.id} className="cm-ficha if-ficha">
                <button type="button" className="if-cab" aria-expanded={abre} onClick={() => setAbierta(abre ? null : a.id)}>
                  <span className="cm-tx">
                    <b>{a.vuelo}</b>
                    <span>{[a.operario, fechaCorta(a.fecha), eq.length ? `equipos ${cop(costoDe(a))}` : 'sin equipos'].filter(Boolean).join(' · ')}</span>
                  </span>
                  <span className="if-chips">
                    {a.estado === 'Rechazada' ? <Chip tono="bad">Rechazado</Chip> : null}
                    {a.fueraDeMargen ? <Chip tono="bad">{difs.join(', ') || 'Fuera de margen'}</Chip> : <Chip tono={a.difPiezas || a.difPallets ? 'warn' : 'good'}>{a.difPiezas || a.difPallets ? difs.slice(0, 2).join(', ') : difs.length ? 'En el margen' : 'Completo'}</Chip>}
                    {a.fueraDeZona ? <Chip tono="warn">Fuera de zona</Chip> : null}
                  </span>
                  <ChevronDown size={20} aria-hidden="true" className={abre ? 'gira' : ''} />
                </button>
                {abre ? (
                  <>
                    {a.notaCorreccion ? <p className="oc-aviso">Corrección pedida: {a.notaCorreccion}</p> : null}
                    {a.motivoRechazo ? <p className="oc-error">Motivo del rechazo: {a.motivoRechazo}</p> : null}
                    <InformeVuelo a={a} equipos={eq} costo={costoDe(a)} />
                    {pend ? (
                      <div className="if-decidir">
                        {acc.tiene('rechazar') ? <Boton tono="suave" disabled={op.ocupado} onClick={() => setDecision({ a, tipo: 'rechazar' })} icono={<X size={18} />}>Rechazar</Boton> : null}
                        {acc.tiene('devolver') ? <Boton disabled={op.ocupado} onClick={() => setDecision({ a, tipo: 'devolver' })} icono={<MessageSquareWarning size={18} />}>Pedir corrección</Boton> : null}
                        {acc.tiene('aprobar') ? <Boton tono="primario" disabled={op.ocupado} onClick={() => void aprobar(a)} icono={<Check size={19} />}>{op.ocupado ? 'Cerrando…' : `Cerrar ${a.vuelo}`}</Boton> : null}
                      </div>
                    ) : null}
                  </>
                ) : null}
              </section>
            );
          })}
        </div>
      </Estado>

      {decision ? (
        <Motivo
          decision={decision}
          onCerrar={() => setDecision(null)}
          onListo={async () => {
            setDecision(null);
            await refresh();
          }}
        />
      ) : null}
    </Pantalla>
  );
}

function Motivo({ decision, onCerrar, onListo }: { decision: Decision; onCerrar: () => void; onListo: () => void | Promise<void> }) {
  const rechazo = decision.tipo === 'rechazar';
  const [texto, setTexto] = useState('');
  const op = useOperacion();
  const { a } = decision;
  return (
    <Hoja titulo={rechazo ? `Rechazar ${a.vuelo}` : `Pedir corrección en ${a.vuelo}`} onCerrar={onCerrar}>
      <div className="oc-form">
        <Campo
          etiqueta={rechazo ? 'Motivo del rechazo' : 'Qué debe corregir el operario'}
          ayuda={rechazo ? 'Los equipos de este vuelo no se pagan.' : 'El vuelo vuelve al operario y le llega un aviso con tu nota.'}
        >
          <textarea value={texto} onChange={(e) => setTexto(e.target.value)} rows={4} autoFocus />
        </Campo>
        {op.error ? <ErrorCaja mensaje={op.error} /> : null}
        <Boton
          tono={rechazo ? 'malo' : 'aviso'}
          disabled={op.ocupado || !texto.trim()}
          onClick={async () => {
            const ok = await op.correr(async () => {
              await cortex.tables.update('atenciones', a.id, rechazo ? { motivo_rechazo: texto.trim() } : { nota_correccion: texto.trim() });
              await cortex.tables.action('atenciones', a.id, decision.tipo);
            }, rechazo ? 'Vuelo rechazado.' : 'Corrección pedida al operario.');
            if (ok) await onListo();
          }}
        >
          {op.ocupado ? 'Enviando…' : rechazo ? 'Rechazar vuelo' : 'Pedir corrección'}
        </Boton>
      </div>
    </Hoja>
  );
}
