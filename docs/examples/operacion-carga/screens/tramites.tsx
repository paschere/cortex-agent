import { useMemo, useState } from 'react';
import { cortex } from '@cortex/app-sdk';
import { CalendarClock, ChevronRight, FileText, Pencil, Plus, Search } from 'lucide-react';
import { traerTodo, useCarga, useRol } from '../lib/datos';
import { N, fechaHora } from '../lib/formato';
import { normNombre } from '../lib/manifiesto';
import { DESDE, ESQUEMA_VACIO, REQUERIDO, aPlazo, aTramite, esActivo, faltantesDe, hayTabla, leerEsquema, puedeEditarDoc, semaforo, useAhora } from '../lib/documental';
import type { Plazo, Tramite } from '../lib/documental';
import { FaltaAplicar, porVencimiento } from '../lib/PiezasDoc';
import { Filtros, Pliegue } from '../lib/Calma';
import { Boton, Campo, Chip, ErrorCaja, Estado, Hoja, Numero, Pantalla, Segmentos, confirmar, useOperacion } from '../lib/ui';

/**
 * TRÁMITES — todos los trámites de la DIAN de todos los vuelos con semáforo y cuenta regresiva,
 * y el editor de los plazos (nada de plazos escritos en código: se cambian aquí).
 * Cortex no presenta nada ante la DIAN: aquí se ve qué toca presentar y cuándo vence.
 */

type Filtro = 'activos' | 'vencidos' | 'presentados' | 'todos';

const irA = (screen: string, prefill?: Record<string, string | number>) => void cortex.nav.go({ screen, prefill }).catch(() => undefined);

interface Datos {
  esq: Awaited<ReturnType<typeof leerEsquema>>;
  tramites: Tramite[];
  plazos: Plazo[];
}

async function cargar(): Promise<Datos> {
  const esq = await leerEsquema();
  const [ts, ps] = await Promise.all([
    hayTabla(esq, 'tramites_dian') ? traerTodo('tramites_dian', { order: { field: 'created_at', dir: 'desc' } }, 1000).catch(() => []) : Promise.resolve([]),
    hayTabla(esq, 'plazos_dian') ? traerTodo('plazos_dian', {}, 200).catch(() => []) : Promise.resolve([]),
  ]);
  return { esq, tramites: ts.map(aTramite), plazos: ps.map(aPlazo) };
}

export default function Tramites() {
  const { rol } = useRol();
  const { data, loading, error, refresh } = useCarga(cargar, [], 30_000);
  const ahora = useAhora(15_000);
  const [filtro, setFiltro] = useState<Filtro>('activos');
  const [q, setQ] = useState('');
  const [plazo, setPlazo] = useState<Plazo | 'nuevo' | null>(null);
  const puede = puedeEditarDoc(rol);

  const esq = data?.esq ?? ESQUEMA_VACIO;
  const faltan = faltantesDe(esq, { tramites_dian: REQUERIDO.tramites_dian ?? [], plazos_dian: REQUERIDO.plazos_dian ?? [] });
  const avisar = useMemo(() => new Map((data?.plazos ?? []).map((p) => [normNombre(p.tramite), p.avisarHorasAntes])), [data]);
  const horasAviso = (t: Tramite) => avisar.get(normNombre(t.tramite)) ?? 3;

  const todos = data?.tramites ?? [];
  const estado = (t: Tramite) => semaforo(t, ahora, horasAviso(t));
  const vencidos = todos.filter((t) => esActivo(t) && estado(t).vencido);
  const activos = todos.filter(esActivo);
  const presentados = todos.filter((t) => t.estado === 'Presentado');

  const lista = useMemo(() => {
    const qn = normNombre(q);
    const base = qn ? todos : filtro === 'activos' ? activos : filtro === 'vencidos' ? vencidos : filtro === 'presentados' ? presentados : todos;
    return base.filter((t) => !qn || normNombre(`${t.vuelo} ${t.tramite} ${t.radicado}`).includes(qn)).sort(filtro === 'presentados' || filtro === 'todos' ? (a, b) => (b.venceMs ?? 0) - (a.venceMs ?? 0) : porVencimiento);
    // biome-ignore lint/correctness/useExhaustiveDependencies: depende de `ahora` a través de los filtros.
  }, [todos, filtro, q, ahora]);

  return (
    <Pantalla
      activa="tramites"
      titulo="DIAN"
      sub={data ? (activos.length ? `${activos.length} por presentar${vencidos.length ? `, ${vencidos.length} ${vencidos.length === 1 ? 'ya vencido' : 'ya vencidos'}` : ''}. Los presentas tú en MUISCA` : 'Nada por presentar ahora') : 'Lo que hay que presentar y cuánto falta'}
    >
      <FaltaAplicar faltan={faltan} />

      <div className="dc-buscar">
        <Search size={18} aria-hidden="true" />
        <input type="search" placeholder="Vuelo, trámite o radicado" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar un trámite" />
      </div>
      {q.trim() ? null : (
        <Filtros
          valor={filtro}
          onChange={setFiltro}
          opciones={[
            { id: 'activos', texto: 'Por presentar', n: activos.length },
            { id: 'vencidos', texto: 'Vencidos', n: vencidos.length },
            { id: 'presentados', texto: 'Presentados', n: presentados.length },
            { id: 'todos', texto: 'Todos', n: todos.length },
          ]}
        />
      )}

      <Estado
        cargando={loading}
        error={error}
        vacio={!lista.length}
        tituloVacio={q.trim() ? 'No encontré ese trámite' : filtro === 'vencidos' ? 'Nada vencido' : filtro === 'activos' ? 'Nada por presentar' : 'No hay trámites aquí'}
        textoVacio={<p>Aparecen solos, con su plazo, cuando un vuelo aterriza o termina el descargue.</p>}
        reintentar={() => void refresh()}
      >
        <ul className="cm-ficha cm-vuelos" style={{ marginTop: 14 }}>
          {lista.map((t) => {
            const s = estado(t);
            const act = esActivo(t);
            return (
              <li key={t.id}>
                <button type="button" className="cm-vuelo dc-tr" disabled={!t.vueloId} onClick={() => irA('vuelo', { vuelo: t.vueloId, tab: 'dian' })}>
                  <span className={`cm-ic ${act ? (s.vencido ? 'bad' : s.porVencer ? 'warn' : 'info') : 'good'}`}><FileText size={18} /></span>
                  <span className="cm-dos">
                    <b>{t.vuelo || 'Sin vuelo'}</b>
                    <span className="dc-largo">{t.tramite}</span>
                  </span>
                  <span className={`cm-va ${act ? (s.vencido ? 'bad' : s.porVencer ? 'warn' : '') : 'good'}`}>
                    <b>{s.texto}</b>
                    <span className="oc-sub">{act ? (t.vence ? `Vence ${fechaHora(t.vence)}` : '') : [t.radicado ? `Radicado ${t.radicado}` : '', t.presentadoPor].filter(Boolean).join(' · ')}</span>
                  </span>
                  <span className="cm-dos cm-quien"><b>{act && puede ? (t.borrador.trim() ? 'Presentar' : 'Preparar') : 'Ver'}</b></span>
                  <ChevronRight size={18} aria-hidden="true" color="var(--suave)" />
                </button>
              </li>
            );
          })}
        </ul>
      </Estado>

      {hayTabla(esq, 'plazos_dian') ? (
        <Pliegue titulo="Los plazos de cada trámite" icono={<CalendarClock size={18} />} nota={data ? (data.plazos.length ? String(data.plazos.length) : 'Sin plazos no se crean trámites') : undefined}>
          <ul className="cm-ficha dc-lista">
            {(data?.plazos ?? []).map((p) => (
              <li key={p.id}>
                <span className="cm-tx">
                  <b>{p.tramite}</b>
                  <span>{p.horas} horas desde: {(p.desde || '—').toLowerCase()}. Avisa {p.avisarHorasAntes} horas antes</span>
                  {p.descripcion ? <span>{p.descripcion}</span> : null}
                </span>
                {p.activo ? null : <Chip tono="quiet">Apagado</Chip>}
                {puede ? <Boton chico onClick={() => setPlazo(p)} icono={<Pencil size={14} />}>Cambiar</Boton> : null}
              </li>
            ))}
            {puede ? <li><Boton chico onClick={() => setPlazo('nuevo')} icono={<Plus size={15} />}>Agregar un plazo</Boton></li> : null}
          </ul>
        </Pliegue>
      ) : null}

      {plazo ? (
        <FormPlazo
          plazo={plazo === 'nuevo' ? null : plazo}
          onCerrar={() => setPlazo(null)}
          onGuardado={async () => {
            setPlazo(null);
            await refresh();
          }}
        />
      ) : null}
    </Pantalla>
  );
}

function FormPlazo({ plazo, onCerrar, onGuardado }: { plazo: Plazo | null; onCerrar: () => void; onGuardado: () => void | Promise<void> }) {
  const [f, setF] = useState({
    tramite: plazo?.tramite ?? '',
    desde: plazo?.desde || 'Llegada',
    horas: plazo ? String(plazo.horas) : '',
    aviso: plazo ? String(plazo.avisarHorasAntes) : '',
    activo: plazo ? plazo.activo : true,
    descripcion: plazo?.descripcion ?? '',
  });
  const op = useOperacion();
  const falta = !f.tramite.trim() ? 'Escribe el nombre del trámite.' : !f.horas || N(f.horas) <= 0 ? 'Escribe las horas del plazo.' : '';

  const guardar = async () => {
    const valores = {
      tramite: f.tramite.trim(),
      desde: f.desde,
      horas: N(f.horas),
      avisar_horas_antes: f.aviso ? N(f.aviso) : 0,
      activo: f.activo ? 'Sí' : 'No',
      descripcion: f.descripcion.trim(),
    };
    const ok = await op.correr(async () => {
      if (plazo) await cortex.tables.update('plazos_dian', plazo.id, valores);
      else await cortex.tables.insert('plazos_dian', valores);
    }, plazo ? 'Plazo actualizado.' : 'Plazo creado.');
    if (ok) await onGuardado();
  };

  return (
    <Hoja titulo={plazo ? `Plazo: ${plazo.tramite}` : 'Nuevo plazo'} onCerrar={onCerrar}>
      <div className="oc-form">
        <Campo etiqueta="Trámite">
          <input type="text" value={f.tramite} onChange={(e) => setF({ ...f, tramite: e.target.value })} />
        </Campo>
        <Campo etiqueta="El reloj arranca desde" ayuda="El evento del vuelo desde el que se cuentan las horas.">
          <select value={f.desde} onChange={(e) => setF({ ...f, desde: e.target.value })}>
            {DESDE.map((d) => (
              <option key={d}>{d}</option>
            ))}
          </select>
        </Campo>
        <div className="oc-fila2">
          <Campo etiqueta="Plazo (horas)">
            <Numero valor={f.horas} onChange={(v) => setF({ ...f, horas: v })} />
          </Campo>
          <Campo etiqueta="Avisar (horas antes)">
            <Numero valor={f.aviso} onChange={(v) => setF({ ...f, aviso: v })} />
          </Campo>
        </div>
        <Campo etiqueta="Estado">
          <Segmentos valor={f.activo ? 'si' : 'no'} onChange={(v) => setF({ ...f, activo: v === 'si' })} opciones={[{ id: 'si', texto: 'Activo' }, { id: 'no', texto: 'Apagado' }]} />
        </Campo>
        <Campo etiqueta="Qué es y dónde se hace">
          <textarea value={f.descripcion} onChange={(e) => setF({ ...f, descripcion: e.target.value })} />
        </Campo>
        {falta ? <p className="oc-sub">{falta}</p> : null}
        {op.error ? <ErrorCaja mensaje={op.error} /> : null}
        <Boton
          tono="primario"
          disabled={op.ocupado || !!falta}
          onClick={async () => {
            if (plazo && !plazo.activo !== !f.activo && !f.activo && !(await confirmar('Al apagar el plazo ya no se crearán trámites nuevos con él.', 'Apagar'))) return;
            await guardar();
          }}
        >
          {op.ocupado ? 'Guardando…' : 'Guardar'}
        </Boton>
      </div>
    </Hoja>
  );
}
