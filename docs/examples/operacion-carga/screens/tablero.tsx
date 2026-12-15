import { useEffect, useMemo, useRef, useState } from 'react';
import { cortex } from '@cortex/app-sdk';
import { AlertTriangle, ArrowRight, ChevronRight, ClipboardCheck, Clock3, FileCheck2, Gauge, Inbox, Plane, PlaneLanding, RefreshCw, ShieldAlert } from 'lucide-react';
import { RESPALDO_VIVO_MS, aAtencion, aEquipo, aEvento, aVuelo, traerTodo, useCarga, useRol } from '../lib/datos';
import type { Atencion, Evento, Vuelo } from '../lib/datos';
import { fechaCorta, fechaLarga, hhmm, kg } from '../lib/formato';
import { hoyBogota, sumarDias } from '../lib/tiempo';
import { PASOS, SIN_LLEGAR, marchaDe } from '../lib/marcha';
import { Filtros, Piden, Pliegue, Titulo } from '../lib/Calma';
import type { Pide } from '../lib/Calma';
import { Pista } from '../lib/Piezas';
import { aPlazo, aTramite, asegurarTramites, esActivo, esDocumental, leerEsquema, semaforo, useAhora } from '../lib/documental';
import type { Tramite } from '../lib/documental';
import { CuentaRegresiva, porVencimiento } from '../lib/PiezasDoc';
import { Boton, Chip, ErrorCaja, Estado, Metrica, Pantalla, Tarjeta } from '../lib/ui';

/**
 * VUELOS DE HOY — inicio de supervisor, documental y gerencia. Arriba, lo que necesita a alguien ahora;
 * debajo, cada vuelo en un renglón con una frase que dice cómo va. Lo demás (cifras, línea de tiempo,
 * documentos, eventos) está a un toque. Se actualiza solo.
 */

const CADA = RESPALDO_VIVO_MS;

interface Datos {
  vuelos: Vuelo[];
  enAtencion: Atencion[];
  porAprobar: Atencion[];
  fueraMargen: Atencion[];
  eventos: Evento[];
  /** null = la tabla de trámites todavía no existe (datos sin aplicar). */
  tramites: Tramite[] | null;
  /** Equipos en uso por atención, para decir qué tiene cada vuelo. */
  equipos: Map<string, number>;
}

async function cargar(): Promise<Datos> {
  const [vs, ea, pa, rec, ev, trs, eq] = await Promise.all([
    traerTodo('vuelos', { order: { field: 'fecha', dir: 'desc' } }, 500),
    cortex.tables.query('atenciones', { where: { estado: 'En atención' }, limit: 100 }),
    cortex.tables.query('atenciones', { where: { estado: 'Por aprobar' }, limit: 100 }),
    cortex.tables.query('atenciones', { order: { field: 'created_at', dir: 'desc' }, limit: 150 }),
    cortex.tables.query('eventos_operacion', { where: { estado: 'Abierto' }, limit: 100 }),
    traerTodo('tramites_dian', { order: { field: 'created_at', dir: 'desc' } }, 400).then((r) => r.map(aTramite)).catch((): Tramite[] | null => null),
    cortex.tables.query('equipos_usados', { order: { field: 'created_at', dir: 'desc' }, limit: 200 }).then((r) => r.rows.map(aEquipo)).catch(() => []),
  ]);
  const equipos = new Map<string, number>();
  for (const e of eq) equipos.set(e.atencionId, (equipos.get(e.atencionId) ?? 0) + (e.cantidad || 1));
  return {
    vuelos: vs.map(aVuelo),
    enAtencion: ea.rows.map(aAtencion),
    porAprobar: pa.rows.map(aAtencion),
    fueraMargen: rec.rows.map(aAtencion).filter((a) => (a.fueraDeMargen || a.fueraDeZona) && a.estado !== 'Aprobada'),
    eventos: ev.rows.map(aEvento),
    tramites: trs,
    equipos,
  };
}

const irA = (screen: string, prefill?: Record<string, string | number>) => void cortex.nav.go({ screen, prefill }).catch(() => undefined);

export default function Tablero() {
  const hoy = hoyBogota();
  const { data, loading, error, refresh } = useCarga(cargar, [], CADA, ['vuelos', 'atenciones', 'eventos_operacion', 'tramites_dian']);
  const { rol } = useRol();
  const ahora = useAhora(15_000);

  const vuelosHoy = useMemo(
    () => (data?.vuelos ?? []).filter((v) => v.fecha === hoy).sort((a, b) => (a.horaActual || '99').localeCompare(b.horaActual || '99')),
    [data, hoy],
  );
  const abiertosAntes = useMemo(
    () => (data?.vuelos ?? []).filter((v) => v.fecha < hoy && !['Cerrado', 'Cancelado'].includes(v.estado)),
    [data, hoy],
  );
  const todos = useMemo(() => [...abiertosAntes, ...vuelosHoy], [abiertosAntes, vuelosHoy]);
  const retrasados = useMemo(() => todos.filter((v) => marchaDe(v, ahora).tarde), [todos, ahora]);

  const ultimosDias = useMemo(() => {
    const dias = Array.from({ length: 7 }, (_, i) => sumarDias(hoy, i - 6));
    const cuenta = (f: (v: Vuelo) => boolean) => dias.map((d) => (data?.vuelos ?? []).filter((v) => v.fecha === d && f(v)).length);
    return { vuelos: cuenta(() => true), kilos: dias.map((d) => (data?.vuelos ?? []).filter((v) => v.fecha === d).reduce((a, v) => a + (v.kilosRec ?? 0), 0)) };
  }, [data, hoy]);
  const sinTomar = todos.filter((v) => v.estado === 'Aterrizó');
  const criticos = (data?.eventos ?? []).filter((e) => e.critico);
  const vacio = !data;
  const activos = (data?.tramites ?? []).filter(esActivo).sort(porVencimiento);
  const urgentes = activos.filter((t) => {
    const x = semaforo(t, ahora);
    return x.vencido || x.porVencer;
  });
  const conInconsistencias = (data?.vuelos ?? []).filter((v) => v.inconsistencias > 0 && v.estado !== 'Cancelado');

  // Los plazos de la DIAN arrancan solos apenas el vuelo aterriza o termina de descargar.
  const revisados = useRef(new Set<string>());
  useEffect(() => {
    if (!data?.tramites || (rol !== 'documental' && rol !== 'supervisor')) return;
    const faltan = todos.filter((v) => {
      const clave = `${v.id}:${v.estado}:${v.finDescargueHora}`;
      if (SIN_LLEGAR.includes(v.estado) || ['Cerrado', 'Cancelado'].includes(v.estado) || revisados.current.has(clave)) return false;
      revisados.current.add(clave);
      return true;
    });
    if (!faltan.length) return;
    void (async () => {
      const [plazos, esq] = await Promise.all([cortex.tables.query('plazos_dian', { limit: 50 }).then((r) => r.rows.map(aPlazo)), leerEsquema()]);
      let creados = 0;
      for (const v of faltan) creados += await asegurarTramites(v, plazos, esq);
      if (creados) await refresh();
    })().catch(() => undefined);
  }, [data, rol, todos, refresh]);

  const [filtro, setFiltro] = useState<Filtro>('todos');
  const grupos = useMemo(() => {
    const en = todos.filter((v) => ['Aterrizó', 'En atención', 'Recibido'].includes(v.estado));
    const vienen = todos.filter((v) => SIN_LLEGAR.includes(v.estado));
    return { en, vienen, listos: todos.filter((v) => !en.includes(v) && !vienen.includes(v)) };
  }, [todos]);
  const tramiteDe = (v: Vuelo) => activos.find((t) => t.vueloId === v.id);
  const atencionDe = (v: Vuelo) => data?.enAtencion.find((a) => a.vueloId === v.id) ?? data?.porAprobar.find((a) => a.vueloId === v.id);
  const lista = (vs: Vuelo[]) => (
    <ul className="cm-ficha cm-vuelos">
      {vs.map((v) => (
        <FilaVuelo key={v.id} v={v} ahora={ahora} anterior={v.fecha < hoy} tramite={tramiteDe(v)} equipos={data?.equipos.get(atencionDe(v)?.id ?? '') ?? 0} />
      ))}
    </ul>
  );

  const supervisa = rol === 'supervisor';
  const piden: Pide[] = [
    ...sinTomar.map((v): Pide => ({ id: `st-${v.id}`, tono: 'bad', icono: <PlaneLanding size={19} />, titulo: `${v.numero} aterrizó y nadie lo ha tomado`, detalle: [v.llegadaHora ? `Llegó a las ${hhmm(v.llegadaHora)}` : '', v.posicion ? `Posición ${v.posicion}` : '', v.asignados ? `Le toca a ${v.asignados}` : ''].filter(Boolean).join(' · '), boton: rol === 'gerencia' ? 'Ver vuelo' : v.asignados ? 'Cambiar persona' : 'Asignar a alguien', ir: () => irA(rol === 'gerencia' ? 'vuelo' : 'asignar', { vuelo: v.id }) })),
    ...urgentes.map((t): Pide => {
      const x = semaforo(t, ahora);
      return { id: `tr-${t.id}`, tono: x.vencido ? 'bad' : 'warn', icono: <Clock3 size={19} />, titulo: `${t.tramite} de ${t.vuelo}`, detalle: `DIAN · ${x.texto}`, boton: esDocumental(rol) ? 'Preparar' : 'Ver', ir: () => irA('vuelo', { vuelo: t.vueloId, tab: 'tramites' }) };
    }),
    ...criticos.map((e): Pide => ({ id: `ev-${e.id}`, tono: 'bad', icono: <ShieldAlert size={19} />, titulo: `${e.tipo}${e.vuelo ? ` en ${e.vuelo}` : ''}`, detalle: [e.descripcion, e.operario, hhmm(e.hora)].filter(Boolean).join(' · '), boton: rol === 'documental' ? 'Ver vuelo' : 'Revisar', ir: () => (rol === 'documental' ? irA('vuelo', { vuelo: e.vueloId }) : irA('eventos')) })),
    ...(data?.porAprobar.length
      ? [{ id: 'pa', tono: 'warn', icono: <ClipboardCheck size={19} />, titulo: data.porAprobar.length === 1 ? `${data.porAprobar[0]?.vuelo} está contado y falta cerrarlo` : `${data.porAprobar.length} vuelos contados y sin cerrar`, detalle: data.porAprobar.map((a) => a.vuelo).join(', '), ...(supervisa ? { boton: 'Revisar y cerrar', ir: () => irA('aprobar') } : {}) } as Pide]
      : []),
  ];
  const n = (k: number, uno: string, varios: string) => `${k} ${k === 1 ? uno : varios}`;

  return (
    <Pantalla activa="tablero"
      titulo="Vuelos de hoy"
      sub={
        <>
          {fechaLarga(hoy)}
          {data ? ` · ${n(vuelosHoy.length, 'vuelo', 'vuelos')}, ${n(grupos.en.length, 'en tierra', 'en tierra')}, ${n(grupos.vienen.length, 'por llegar', 'por llegar')}` : ''}
        </>
      }
      acciones={
        <>
          {esDocumental(rol) ? (
            <Boton tono="primario" onClick={() => irA('bandeja')} icono={<Inbox size={16} />}>
              Ir a mi bandeja
            </Boton>
          ) : null}
          <Boton onClick={() => void refresh()} icono={<RefreshCw size={16} />}>
            Actualizar
          </Boton>
        </>
      }
    >
      {error && data ? <ErrorCaja mensaje={`No se pudo actualizar: ${error}`} reintentar={() => void refresh()} /> : null}
      <Piden lista={piden} />

      <Estado
        cargando={loading}
        error={error}
        vacio={vacio || !todos.length}
        tituloVacio="No hay vuelos para hoy"
        textoVacio={<p>Cuando se registren los vuelos del día, aparecen aquí por hora de llegada.</p>}
        reintentar={() => void refresh()}
      >
        <Filtros
          valor={filtro}
          onChange={setFiltro}
          opciones={[
            { id: 'todos', texto: 'Todos', n: todos.length },
            { id: 'en', texto: 'En tierra', n: grupos.en.length },
            { id: 'vienen', texto: 'Por llegar', n: grupos.vienen.length },
            { id: 'atrasados', texto: 'Demorados', n: retrasados.length },
            { id: 'listos', texto: 'Terminados', n: grupos.listos.length },
          ]}
        />
        {filtro === 'todos' ? (
          <>
            {grupos.en.length ? <><Titulo>En tierra</Titulo>{lista(grupos.en)}</> : null}
            {grupos.vienen.length ? <><Titulo>Por llegar</Titulo>{lista(grupos.vienen)}</> : null}
            {grupos.listos.length ? <><Titulo>Terminados</Titulo>{lista(grupos.listos)}</> : null}
          </>
        ) : (
          <div style={{ marginTop: 14 }}>
            {(filtro === 'atrasados' ? retrasados : grupos[filtro]).length ? lista(filtro === 'atrasados' ? retrasados : grupos[filtro]) : <p className="oc-sub">Ninguno por ahora.</p>}
          </div>
        )}
      </Estado>

      <Titulo>Más del día</Titulo>
      <Pliegue titulo="Línea de tiempo" icono={<Plane size={18} />} nota="Los vuelos hora por hora">
        {vuelosHoy.length ? <Pista vuelos={vuelosHoy} onAbrir={(v) => irA('vuelo', { vuelo: v.id })} /> : <p className="oc-sub">No hay vuelos para hoy.</p>}
      </Pliegue>
      <Pliegue titulo="Cifras del día" icono={<Gauge size={18} />} nota={`${grupos.listos.length} de ${todos.length} terminados`}>
        <div className="oc-kpis">
          <Metrica etiqueta="Vuelos de hoy" valor={vuelosHoy.length} spark={ultimosDias.vuelos} pista="Últimos 7 días" />
          <Metrica etiqueta="Kilos recibidos" valor={kg(ultimosDias.kilos[6] ?? 0)} spark={ultimosDias.kilos} pista="Últimos 7 días" />
          <Metrica etiqueta="Demorados" valor={retrasados.length} tono={retrasados.length ? 'bad' : undefined} />
          <Metrica etiqueta="Sin tomar" valor={sinTomar.length} tono={sinTomar.length ? 'bad' : undefined} />
          <Metrica etiqueta="En atención" valor={data?.enAtencion.length ?? 0} tono="info" />
          <Metrica etiqueta="Por cerrar" valor={data?.porAprobar.length ?? 0} tono={data?.porAprobar.length ? 'warn' : undefined} />
          <Metrica etiqueta="Eventos críticos" valor={criticos.length} tono={criticos.length ? 'bad' : undefined} />
        </div>
      </Pliegue>
      <Pliegue titulo="Documentos, aprobaciones y eventos" icono={<FileCheck2 size={18} />} nota={`${n(activos.length, 'trámite activo', 'trámites activos')}`}>
      {data?.tramites ? (
        <div className="oc-sec">
          <Tarjeta
            titulo="Resumen documental"
            icono={<FileCheck2 size={18} />}
            tono={urgentes.length || conInconsistencias.length ? 'aviso' : undefined}
            derecha={
              <Boton chico tono={esDocumental(rol) ? 'primario' : 'suave'} onClick={() => irA(esDocumental(rol) ? 'bandeja' : 'tramites')} icono={<ArrowRight size={15} />}>
                {esDocumental(rol) ? 'Ir a la bandeja' : 'Ver trámites'}
              </Boton>
            }
          >
            <div className="oc-grid oc-g2">
              <div>
                <h3>Trámites por vencer</h3>
                {!urgentes.length ? (
                  <p className="oc-sub">{activos.length ? `${activos.length} activos, ninguno por vencer.` : 'Sin trámites activos.'}</p>
                ) : (
                  <ul className="oc-lista" style={{ marginTop: 8 }}>
                    {urgentes.slice(0, 4).map((t) => {
                      const x = semaforo(t, ahora);
                      return (
                        <li key={t.id}>
                          <button type="button" className={`oc-fila ${x.vencido ? 'bad' : 'hot'}`} onClick={() => irA('vuelo', { vuelo: t.vueloId, tab: 'tramites' })}>
                            <span className="h"><Clock3 size={18} /></span>
                            <span className="t"><b>{t.tramite}</b><small>{t.vuelo}</small></span>
                            <span className="d"><CuentaRegresiva t={t} ahora={ahora} /></span>
                            <span className="sig"><ArrowRight size={14} /> {x.vencido ? 'Presentar ya' : 'Presentar antes del vencimiento'}</span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
              <div>
                <h3>Inconsistencias</h3>
                {!conInconsistencias.length ? (
                  <p className="oc-sub">Ningún vuelo con inconsistencias en el cruce.</p>
                ) : (
                  <ul className="oc-lista" style={{ marginTop: 8 }}>
                    {conInconsistencias.slice(0, 4).map((v) => (
                      <li key={v.id}>
                        <button type="button" className="oc-fila bad" onClick={() => irA('vuelo', { vuelo: v.id, tab: 'guias' })}>
                          <span className="h"><AlertTriangle size={18} /></span>
                          <span className="t"><b>{v.numero}</b><small>{v.aerolinea}</small></span>
                          <span className="d"><Chip tono="bad">{v.inconsistencias} inconsistencias</Chip></span>
                          <span className="sig"><ArrowRight size={14} /> Revisar el cruce de guías</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </Tarjeta>
        </div>
      ) : data && esDocumental(rol) ? (
        <div className="oc-sec">
          <div className="oc-aviso" role="status">
            Falta aplicar los datos del documental (trámites DIAN, avisos, plazos). La bandeja funciona con lo que ya existe.
          </div>
        </div>
      ) : null}

      <div className="oc-grid oc-g2 oc-sec">
        <Tarjeta
          titulo="Por cerrar"
          derecha={
            data?.porAprobar.length ? (
              <Boton chico tono="suave" onClick={() => irA('aprobar')} icono={<ArrowRight size={15} />}>
                Revisar
              </Boton>
            ) : undefined
          }
        >
          {!data?.porAprobar.length ? (
            <p className="oc-sub">No hay atenciones esperando aprobación.</p>
          ) : (
            <ul className="oc-lista">
              {data.porAprobar.map((a) => (
                <li key={a.id}>
                  <button type="button" className={`oc-fila ${a.fueraDeMargen || a.fueraDeZona ? 'bad' : ''}`} onClick={() => irA('aprobar')}>
                    <span className="h" style={{ fontSize: 14 }}>{a.vuelo}</span>
                    <span className="t"><b>{a.operario}</b><small>Dif. kilos {a.difKilos === null ? '—' : kg(a.difKilos)}</small></span>
                    <span className="d">
                      {a.fueraDeMargen ? <Chip tono="bad">Fuera de margen</Chip> : <Chip tono="good">Dentro del margen</Chip>}
                      {a.fueraDeZona ? <Chip tono="bad">Fuera de zona</Chip> : null}
                    </span>
                    <span className="sig"><ArrowRight size={14} /> Revisar y aprobar</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Tarjeta>

        <Tarjeta titulo="Eventos críticos abiertos" icono={<ShieldAlert size={18} />} tono={criticos.length ? 'alerta' : undefined}>
          {!criticos.length ? (
            <p className="oc-sub">Sin eventos críticos abiertos.</p>
          ) : (
            <ul className="oc-lista">
              {criticos.map((e) => (
                <li key={e.id}>
                  <button type="button" className="oc-fila bad" onClick={() => irA('eventos')}>
                    <span className="h" style={{ fontSize: 14 }}>{hhmm(e.hora)}</span>
                    <span className="t"><b>{e.tipo}{e.vuelo ? ` · ${e.vuelo}` : ''}</b><small>{e.descripcion}</small></span>
                    <span className="d"><Chip tono="bad">Crítico</Chip></span>
                    <span className="sig"><ArrowRight size={14} /> Revisar y resolver · {e.operario}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Tarjeta>
      </div>

      {data?.fueraMargen.length ? (
        <div className="oc-sec">
          <Tarjeta titulo="Diferencias fuera de margen o de zona">
            <ul className="oc-lista">
              {data.fueraMargen.map((a) => (
                <li key={a.id} className="oc-item bad">
                  <div className="oc-item-top">
                    <strong>{a.vuelo}</strong>
                    <span className="oc-chips">
                      {a.fueraDeMargen ? <Chip tono="bad">Fuera de margen</Chip> : null}
                      {a.fueraDeZona ? <Chip tono="bad">Fuera de zona</Chip> : null}
                    </span>
                  </div>
                  <div className="oc-meta">
                    <span>{a.operario}</span>
                    <span>Kilos: {a.difKilos === null ? '—' : kg(a.difKilos)}</span>
                    <span>Pallets: {a.difPallets ?? '—'}</span>
                    <span>{a.estado}</span>
                  </div>
                </li>
              ))}
            </ul>
          </Tarjeta>
        </div>
      ) : null}
      </Pliegue>
    </Pantalla>
  );
}

type Filtro = 'todos' | 'en' | 'vienen' | 'atrasados' | 'listos';

function FilaVuelo({ v, ahora, anterior, tramite, equipos }: { v: Vuelo; ahora: number; anterior?: boolean; tramite?: Tramite; equipos: number }) {
  const m = marchaDe(v, ahora);
  const x = tramite ? semaforo(tramite, ahora) : null;
  const quien = v.atendidoPor || v.asignados;
  const llego = v.llegadaHora && !SIN_LLEGAR.includes(v.estado);
  const cambio = !llego && v.hora && v.horaActual && hhmm(v.hora) !== hhmm(v.horaActual);
  return (
    <li>
      <button type="button" className="cm-vuelo" onClick={() => irA('vuelo', { vuelo: v.id })}>
        <span className="cm-hora">
          {hhmm(llego ? v.llegadaHora : v.horaActual) || '—'}
          <small>{anterior ? fechaCorta(v.fecha) : llego ? 'llegó' : cambio ? <s>{hhmm(v.hora)}</s> : 'estimada'}</small>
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
        <ChevronRight size={18} aria-hidden="true" color="#8b8b93" />
      </button>
    </li>
  );
}
