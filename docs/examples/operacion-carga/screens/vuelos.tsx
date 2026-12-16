import { useMemo, useState } from 'react';
import { cortex } from '@cortex/app-sdk';
import { Plus, Search } from 'lucide-react';
import { cargarVuelos, useCarga, useRol } from '../lib/datos';
import type { Vuelo } from '../lib/datos';
import { fechaLarga } from '../lib/formato';
import { hoyBogota, sumarDias } from '../lib/tiempo';
import { puedeEditarDoc, useAhora } from '../lib/documental';
import { Filtros, Titulo } from '../lib/Calma';
import { FilaVuelo } from '../lib/FilaVuelo';
import { NuevoVuelo } from '../lib/FormVuelo';
import { Boton, Estado, Pantalla } from '../lib/ui';
import { useGuardado } from '../lib/guardado';

/**
 * VUELOS — encontrar cualquier vuelo y crear uno nuevo. Tocar un vuelo abre su recorrido, y ahí
 * se edita, se marca en camino, demorado o llegó, y se trabajan sus papeles.
 */

type Filtro = 'hoy' | 'manana' | 'abiertos' | 'todos' | 'fecha';

const irA = (screen: string, prefill?: Record<string, string | number>) => void cortex.nav.go({ screen, prefill }).catch(() => undefined);
const TOPE = 80;

export default function Vuelos() {
  const hoy = hoyBogota();
  const manana = sumarDias(hoy, 1);
  const { data, loading, error, refresh } = useCarga(() => cargarVuelos(500), [], 30_000);
  const ahora = useAhora(30_000);
  const { rol } = useRol();
  const [filtro, setFiltro] = useGuardado<Filtro>('vuelos-filtro', 'hoy');
  const [fecha, setFecha] = useState(hoy);
  const [q, setQ] = useState('');
  const [nuevo, setNuevo] = useState(false);
  const todos = useMemo(() => data ?? [], [data]);
  const abierto = (v: Vuelo) => !['Cerrado', 'Cancelado'].includes(v.estado);

  const grupos = useMemo(() => {
    const qn = q.trim().toLowerCase().replace(/\s+/g, '');
    const xs = todos
      .filter((v) => {
        // Al buscar, se busca en todos: nadie recuerda qué filtro dejó puesto.
        if (qn) return `${v.numero}${v.aerolinea}${v.origen}${v.matricula}${v.manifiestoNumero}`.toLowerCase().replace(/\s+/g, '').includes(qn);
        if (filtro === 'hoy') return v.fecha === hoy;
        if (filtro === 'manana') return v.fecha === manana;
        if (filtro === 'fecha') return v.fecha === fecha;
        if (filtro === 'abiertos') return abierto(v);
        return true;
      })
      .sort((a, b) => b.fecha.localeCompare(a.fecha) || (a.horaActual || '99').localeCompare(b.horaActual || '99'));
    const m = new Map<string, Vuelo[]>();
    for (const v of xs.slice(0, TOPE)) m.set(v.fecha, [...(m.get(v.fecha) ?? []), v]);
    return { dias: [...m.entries()], total: xs.length };
  }, [todos, filtro, fecha, q, hoy, manana]);

  return (
    <Pantalla
      activa="vuelos"
      titulo="Vuelos"
      sub="Busca un vuelo o crea uno nuevo"
      acciones={
        puedeEditarDoc(rol) ? (
          <Boton tono="primario" onClick={() => setNuevo(true)} icono={<Plus size={18} />}>
            Nuevo vuelo
          </Boton>
        ) : undefined
      }
    >
      <div className="dc-buscar">
        <Search size={18} aria-hidden="true" />
        <input type="search" placeholder="Número de vuelo, aerolínea o manifiesto" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar un vuelo" />
      </div>
      {q.trim() ? null : (
        <Filtros
          valor={filtro}
          onChange={setFiltro}
          opciones={[
            { id: 'hoy', texto: 'Hoy', n: todos.filter((v) => v.fecha === hoy).length },
            { id: 'manana', texto: 'Mañana', n: todos.filter((v) => v.fecha === manana).length },
            { id: 'abiertos', texto: 'Sin terminar', n: todos.filter(abierto).length },
            { id: 'todos', texto: 'Todos' },
            { id: 'fecha', texto: 'Otra fecha' },
          ]}
        />
      )}
      {filtro === 'fecha' && !q.trim() ? (
        <div style={{ maxWidth: 200, marginTop: 12 }}>
          <input type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} aria-label="Fecha" />
        </div>
      ) : null}

      <Estado
        cargando={loading}
        error={error}
        vacio={!grupos.total}
        tituloVacio={data && !data.length ? 'Todavía no hay vuelos' : q.trim() ? 'No encontré ese vuelo' : 'No hay vuelos aquí'}
        textoVacio={<p>{q.trim() ? 'Revisa el número o créalo con «Nuevo vuelo».' : 'Crea uno con «Nuevo vuelo»: puedes empezar con la foto del manifiesto.'}</p>}
        reintentar={() => void refresh()}
      >
        {grupos.dias.map(([dia, vs]) => (
          <section key={dia}>
            <Titulo nota={vs.length}>{dia === hoy ? 'Hoy' : dia === manana ? 'Mañana' : fechaLarga(dia)}</Titulo>
            <ul className="cm-ficha cm-vuelos">
              {vs.map((v) => (
                <FilaVuelo key={v.id} v={v} ahora={ahora} />
              ))}
            </ul>
          </section>
        ))}
        {grupos.total > TOPE ? <p className="oc-sub" style={{ margin: '14px 4px' }}>Se ven los {TOPE} más recientes de {grupos.total}. Busca por número para encontrar otro.</p> : null}
      </Estado>

      {nuevo ? (
        <NuevoVuelo
          vuelos={todos}
          onCerrar={() => {
            setNuevo(false);
            void refresh();
          }}
          onCreado={(id, tab) => irA('vuelo', { vuelo: id, ...(tab ? { tab } : {}) })}
        />
      ) : null}
    </Pantalla>
  );
}
