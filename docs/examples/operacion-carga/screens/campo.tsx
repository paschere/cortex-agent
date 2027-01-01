import { useEffect, useMemo, useState } from 'react';
import { cortex } from '@cortex/app-sdk';
import { CheckCircle2, ClipboardList, Clock, History, MapPin, Pencil, Plane, Play, Wrench } from 'lucide-react';
import { AtencionActiva } from '../lib/AtencionCampo';
import { Pliegue, Titulo } from '../lib/Calma';
import { Dictado } from '../lib/dictado';
import { RESPALDO_VIVO_MS, aAtencion, aTarifa, aVuelo, traerTodo, useCarga, useRol } from '../lib/datos';
import type { Atencion, Equipo, Evento, Vuelo } from '../lib/datos';
import { isoBogota, msDeIso, useEsquema } from '../lib/documental';
import type { Esquema } from '../lib/documental';
import { HojaEquipo, ListaEquipos, alEmpezar } from '../lib/EquiposCampo';
import { TONO_ATENCION, tono } from '../lib/estados';
import { N, cronometro, dinero, fechaCorta, hhmm, kg, num } from '../lib/formato';
import { marchaDe } from '../lib/marcha';
import { hoyBogota } from '../lib/tiempo';
import { TONO_TAREA, cargarTareas, equiposDeTarea, esMia, eventosDeTarea, registrarEvento, terminarTarea } from '../lib/tareas';
import type { Tarea } from '../lib/tareas';
import { BarraSinSenal, FilaPendiente, agregarPendiente, usePendientes } from '../lib/SinSenal';
import { TurnoCampo } from '../lib/TurnoCampo';
import { accionSS, actualizarSS, esEncolado, insertarSS, useSinRed } from '../lib/enVivo';
import { Boton, Campo, Cargando, Chip, ErrorCaja, Hoja, Numero, Pantalla, SelectorArchivo, Tarjeta, avisar, confirmar, mensajeDe, subirArchivo, useOperacion } from '../lib/ui';

/**
 * MI TRABAJO — pantalla del operario, para el teléfono y para leerse al sol. Una cosa a la vez:
 * entrar a turno → empezar el vuelo asignado → atenderlo paso a paso (lib/AtencionCampo) → salir. En vivo y sin señal.
 */

const CADA = RESPALDO_VIVO_MS;

interface Datos {
  vuelos: Vuelo[];
  atenciones: Atencion[];
  tareas: Tarea[];
}

async function cargar(): Promise<Datos> {
  const [vs, as, tareas] = await Promise.all([
    traerTodo('vuelos', { order: { field: 'fecha', dir: 'desc' } }, 200),
    cortex.tables.query('atenciones', { order: { field: 'created_at', dir: 'desc' }, limit: 40 }),
    cargarTareas(200),
  ]);
  return { vuelos: vs.map(aVuelo), atenciones: as.rows.map(aAtencion), tareas };
}

/** Lo que se espera, sin nombrar lo que no se sabe («0 pallets»). */
const cargaDe = (v: Vuelo) => [v.palletsEsp ? `${num(v.palletsEsp)} pallets` : '', v.kilosEsp ? kg(v.kilosEsp) : ''].filter(Boolean).join(' y ');

function useAhora(ms = 1000): number {
  const [t, setT] = useState(Date.now());
  useEffect(() => {
    const i = setInterval(() => setT(Date.now()), ms);
    return () => clearInterval(i);
  }, [ms]);
  return t;
}

export default function EnCampo() {
  const { id: miId, ref: miRef, nombre } = useRol();
  const esq = useEsquema();
  const hoy = hoyBogota();
  const { data, loading, error, refresh } = useCarga(cargar, [], CADA, ['vuelos', 'atenciones', 'tareas_operacion']);
  const op = useOperacion();
  const [zona, setZona] = useState<string | null>(null);
  const pendVuelos = usePendientes('vuelos');
  const sinRed = useSinRed();
  const enEspera = (id: string) => pendVuelos.some((p) => p.clave === id);

  const vuelosPorId = useMemo(() => new Map((data?.vuelos ?? []).map((v) => [v.id, v])), [data]);
  const enCurso = (data?.atenciones ?? []).filter((a) => a.estado === 'En atención' && (!miId || a.operarioId === miId));
  const recientes = (data?.atenciones ?? []).filter((a) => a.estado !== 'En atención' && (!miId || a.operarioId === miId)).slice(0, 8);
  // Mis tareas: las asignadas a mí (abiertas) y los vuelos que me asignaron y aún no atiendo.
  const misTareas = (data?.tareas ?? []).filter((t) => (t.estado === 'Asignada' || t.estado === 'En curso') && esMia(t.asignadosIds, miRef));
  const misVuelos = (data?.vuelos ?? []).filter((v) => esMia(v.asignadosIds, miRef) && ['Programado', 'En camino', 'Demorado', 'Aterrizó'].includes(v.estado));
  const tareasHechas = (data?.tareas ?? []).filter((t) => t.estado === 'Terminada' && esMia(t.asignadosIds, miRef)).slice(0, 5);
  // El operario no escoge: aquí sólo sale lo que el supervisor le asignó. El servidor exige lo mismo.
  const aterrizados = misVuelos.filter((v) => v.estado === 'Aterrizó').sort((a, b) => `${a.fecha}${a.llegadaHora}`.localeCompare(`${b.fecha}${b.llegadaHora}`));
  const conCompanero = (data?.vuelos ?? []).filter((v) => v.estado === 'En atención' && esMia(v.asignadosIds, miRef) && v.atendidoPorId !== miId && !enCurso.some((a) => a.vueloId === v.id));
  const vienen = misVuelos
    .filter((v) => v.estado !== 'Aterrizó')
    .sort((a, b) => `${a.fecha}${a.horaActual || '99'}`.localeCompare(`${b.fecha}${b.horaActual || '99'}`))
    .slice(0, 12);

  const empezar = async (v: Vuelo) => {
    let enCola = false;
    const ok = await op.correr(async () => {
      // La ubicación sirve para decir si estás dentro de la zona; el servidor la registra al tomar.
      const ub = await cortex.location.current().catch(() => null);
      setZona(ub ? (ub.zone ?? (ub.inside === false ? 'Fuera de las zonas' : null)) : null);
      // Sin señal queda en la cola del aparato y se toma en cuanto haya red.
      enCola = esEncolado(await accionSS('vuelos', v.id, 'tomar'));
      if (enCola) agregarPendiente({ localId: `tomar-${v.id}`, tabla: 'vuelos', clave: v.id, titulo: `Empezar ${v.numero}`, detalle: 'Empieza apenas haya señal.' });
    });
    if (ok) avisar(enCola ? `Quedó guardado: ${v.numero} empieza apenas se envíe.` : `Empezaste ${v.numero}.`);
    if (ok && !enCola) {
      await refresh();
      // La atención se crea sola al tomar: se vuelve a mirar un par de veces.
      setTimeout(() => void refresh(), 1500);
      setTimeout(() => void refresh(), 4000);
    }
  };

  return (
    <Pantalla ayuda="campo" clase="campo" titulo={nombre ? `Hola, ${nombre.split(' ')[0]}` : 'Mi trabajo'}>
      <BarraSinSenal alVaciar={() => void refresh()} />
      <TurnoCampo miId={miRef} ocupadoEn={enCurso[0]?.vuelo} />
      {op.error ? <ErrorCaja mensaje={op.error} /> : null}
      {error && data ? <ErrorCaja mensaje={`Sin señal para actualizar. ${error}`} reintentar={() => void refresh()} /> : null}
      {zona ? (
        <p className="oc-sub" style={{ marginBottom: 12 }}>
          <MapPin size={14} style={{ verticalAlign: -2 }} /> Empezaste en: {zona}
        </p>
      ) : null}

      {loading && !data ? <Cargando /> : null}
      {error && !data ? <ErrorCaja mensaje={error} reintentar={() => void refresh()} /> : null}

      {enCurso.map((a) => (
        <AtencionActiva key={a.id} a={a} vuelo={vuelosPorId.get(a.vueloId)} esq={esq} onCambio={refresh} />
      ))}

      {misTareas.length ? (
        <>
          <Titulo>Mis tareas</Titulo>
          <div style={{ display: 'grid', gap: 14 }}>
            {misTareas.map((t) => <TareaActiva key={t.id} t={t} esq={esq} onCambio={refresh} segunda={enCurso.length > 0} />)}
          </div>
        </>
      ) : null}

      {data ? (
        <>
          {aterrizados.length ? (
            <>
              <Titulo>{enCurso.length ? 'También te asignaron' : 'Te asignaron'}</Titulo>
              <div style={{ display: 'grid', gap: 12 }}>
                {aterrizados.map((v) => (
                  <section key={v.id} className="cm-ficha cp-tomar">
                    <div className="cp-turno-f">
                      <span className="cm-tx">
                        <b>{v.numero}</b>
                        <span>{[v.aerolinea, v.origen].filter(Boolean).join(' · ')}</span>
                      </span>
                      <span className="cp-pos"><small>Posición</small>{v.posicion || '—'}</span>
                    </div>
                    <p className="cp-nota" style={{ marginTop: 0 }}>
                      Llegó {v.fecha && v.fecha !== hoy ? `el ${fechaCorta(v.fecha)}${v.llegadaHora ? ` a las ${hhmm(v.llegadaHora)}` : ''}` : `a las ${hhmm(v.llegadaHora) || '—'}`}{cargaDe(v) ? `. Trae ${cargaDe(v)}` : ''}.
                    </p>
                    <Boton grande tono={enCurso.length ? undefined : 'primario'} disabled={op.ocupado || enEspera(v.id)} onClick={() => void empezar(v)} icono={<Plane size={24} />}>
                      {enEspera(v.id) ? (sinRed ? 'Empieza apenas haya señal' : 'Enviando…') : op.ocupado ? 'Empezando…' : `Empezar el ${v.numero}`}
                    </Boton>
                  </section>
                ))}
              </div>
            </>
          ) : !enCurso.length && !misTareas.length && !conCompanero.length ? (
            <section className="cm-ficha cp-fin">
              <span className="cm-ic"><Plane size={26} /></span>
              <h2>No tienes nada asignado</h2>
              <p className="oc-sub">Cuando tu supervisor te asigne un vuelo o una tarea, te llega el aviso y aparece aquí.</p>
            </section>
          ) : null}
        </>
      ) : null}

      {conCompanero.map((v) => (
        <p key={v.id} className="cp-encola" style={{ marginTop: 12 }}><Plane size={17} aria-hidden="true" /> {v.numero}: ya lo empezó {v.atendidoPor || 'tu compañero'}.</p>
      ))}

      {vienen.length ? (
        <Pliegue titulo="Tus próximos vuelos" icono={<Clock size={19} />} nota={`${vienen.length} por llegar`} abierto={!enCurso.length && !misTareas.length}>
          <ul className="cm-ficha cp-vienen">
            {vienen.map((v) => (
              <li key={v.id}>
                <b className="cm-hora">{hhmm(v.horaActual) || '—'}</b>
                <span className="cm-tx">
                  <b>{v.numero}</b>
                  <span>{[marchaDe(v).frase, v.posicion ? `Posición ${v.posicion}` : '', cargaDe(v)].filter(Boolean).join(' · ')}</span>
                </span>
              </li>
            ))}
          </ul>
        </Pliegue>
      ) : null}

      {recientes.length || tareasHechas.length ? (
        <Pliegue titulo="Lo que ya hice" icono={<History size={19} />}>
          <ul className="cm-ficha cp-vienen">
            {tareasHechas.map((t) => (
              <li key={t.id}>
                <span className="cm-ic good"><ClipboardList size={19} /></span>
                <span className="cm-tx"><b>{t.titulo}</b><span>{[t.duracionMin === null ? '' : `${t.duracionMin} min`, t.costoTotal ? dinero(t.costoTotal, 'COP') : ''].filter(Boolean).join(' · ') || 'Terminada'}</span></span>
              </li>
            ))}
            {recientes.map((a) => (
              <li key={a.id}>
                <span className="cm-tx">
                  <b>{a.vuelo}</b>
                  <span>{a.motivoRechazo ? `Rechazada: ${a.motivoRechazo}` : `${a.kilosRec === null ? 'Sin kilos' : kg(a.kilosRec)}${a.fueraDeMargen ? ' · fuera de margen' : ''}`}</span>
                </span>
                <Chip tono={tono(TONO_ATENCION, a.estado)}>{a.estado}</Chip>
              </li>
            ))}
          </ul>
        </Pliegue>
      ) : null}
    </Pantalla>
  );
}

/* ───────────── Tarea asignada ───────────── */

type Hoja_ = 'proceso' | 'equipo' | 'fin';

/** Una tarea mía: Iniciar → En proceso → Usé un equipo → Terminar, con botones grandes. */
/**
 * `segunda`: el operario ya tiene un vuelo en curso. La tarea se ve compacta (qué, dónde y
 * desde cuándo) y se abre al tocarla, para que en la pantalla haya UN solo botón principal:
 * el del vuelo. Lo urgente llega abierto, pero su botón no compite en negro.
 */
function TareaActiva({ t, esq, onCambio, segunda = false }: { t: Tarea; esq: Esquema; onCambio: () => Promise<void>; segunda?: boolean }) {
  const [abierta, setAbierta] = useState(!segunda || t.prioridad === 'Urgente');
  const ahora = useAhora();
  const op = useOperacion();
  const [hoja, setHoja] = useState<Hoja_ | null>(null);
  const [terminada, setTerminada] = useState<string | null>(null);
  const eq = useCarga(() => equiposDeTarea(t.id), [t.id, t.estado], RESPALDO_VIVO_MS, ['equipos_usados']);
  const ev = useCarga(() => eventosDeTarea(t.id), [t.id, t.estado], RESPALDO_VIVO_MS, ['eventos_operacion']);
  const enCurso = t.estado === 'En curso';
  const ini = msDeIso(t.inicio);
  const seg = enCurso && ini ? (ahora - ini) / 1000 : 0;
  const equipos = eq.data ?? [];
  const eventos = ev.data ?? [];
  const pendEq = usePendientes('equipos_usados', t.id);
  const pendEv = usePendientes('eventos_operacion', t.id);
  const costoEq = equipos.reduce((s, e) => s + (e.costoCop || (e.moneda === 'COP' ? e.tarifa * e.cantidad : 0)), 0);

  const refrescar = async () => {
    await Promise.all([eq.refresh(), ev.refresh(), onCambio()]);
  };

  const iniciar = async () => {
    const ok = await op.correr(async () => {
      const r = await actualizarSS('tareas_operacion', t.id, { estado: 'En curso', inicio: isoBogota(Date.now()) });
      await registrarEvento(esq, { tipo: 'Inicio', tarea: t, descripcion: `Inicia: ${t.titulo}` }, { sinSenal: true }).catch(() => undefined);
      if (esEncolado(r)) avisar('Sin señal: el inicio quedó guardado y se envía solo.');
    }, 'Tarea iniciada.');
    if (ok) await refrescar();
  };

  if (terminada) {
    return (
      <Tarjeta tono="ok">
        <p style={{ display: 'flex', gap: 10, alignItems: 'center', fontSize: 20 }}><CheckCircle2 /> {terminada}</p>
      </Tarjeta>
    );
  }

  if (!abierta) {
    return (
      <button type="button" className={`oc-card oc-tarea oc-tarea-compacta ${t.prioridad === 'Urgente' ? 'alerta' : ''}`} onClick={() => setAbierta(true)} aria-expanded={false}>
        <span className="oc-tarea-c-tx">
          <span className="oc-sub">{t.tipo}</span>
          <b>{t.titulo}</b>
          {t.desde || t.hasta ? <span className="oc-sub"><MapPin size={14} style={{ verticalAlign: -2 }} /> {t.desde || '—'} → {t.hasta || '—'}</span> : null}
        </span>
        <span className="oc-tarea-c-der">
          {enCurso ? <span className="oc-mono">{cronometro(seg)}</span> : <Chip tono={TONO_TAREA[t.estado] ?? 'neutral'}>{t.estado}</Chip>}
          <span className="oc-sub">Abrir</span>
        </span>
      </button>
    );
  }

  return (
    <div className={`oc-card oc-tarea ${t.prioridad === 'Urgente' ? 'alerta' : ''}`}>
      <div className="oc-item-top">
        <span>
          <span className="oc-sub">{t.tipo}{t.prioridad === 'Urgente' ? ' · URGENTE' : ''}</span>
          <div style={{ fontSize: 24, fontWeight: 700, lineHeight: 1.2 }}>{t.titulo}</div>
        </span>
        <Chip tono={TONO_TAREA[t.estado] ?? 'neutral'} vivo={enCurso}>{t.estado}</Chip>
      </div>
      {t.desde || t.hasta ? (
        <p style={{ fontSize: 20, margin: '10px 0 2px' }}><MapPin size={18} style={{ verticalAlign: -3 }} /> <b>{t.desde || '—'}</b> → <b>{t.hasta || '—'}</b></p>
      ) : null}
      <div className="oc-meta" style={{ fontSize: 17 }}>
        {t.vuelo ? <span><Plane size={15} style={{ verticalAlign: -2 }} /> {t.vuelo}</span> : null}
        {t.paraHora ? <span>Para las {hhmm(t.paraHora)}</span> : null}
      </div>
      {t.descripcion ? <p style={{ marginTop: 8, fontSize: 18 }}>{t.descripcion}</p> : null}

      {enCurso ? (
        <>
          <div className="oc-reloj" style={{ margin: '14px 0 2px' }}>{cronometro(seg)}</div>
          <p className="oc-sub" style={{ textAlign: 'center' }}>Desde las {ini ? hhmm(new Date(ini).toISOString()) : '—'}{costoEq ? ` · equipos ${dinero(costoEq, 'COP')}` : ''}</p>
        </>
      ) : null}

      {op.error ? <div style={{ marginTop: 12 }}><ErrorCaja mensaje={op.error} /></div> : null}

      <div className="oc-pasos" style={{ marginTop: 14 }}>
        {!enCurso ? (
          <Boton grande tono={segunda ? undefined : 'senal'} disabled={op.ocupado} onClick={() => void iniciar()} icono={<Play size={26} />}>{op.ocupado ? 'Iniciando…' : 'Iniciar'}</Boton>
        ) : (
          <>
            <Boton grande onClick={() => setHoja('proceso')} icono={<Pencil size={24} />}>En proceso: nota, foto o voz</Boton>
            <Boton grande onClick={() => setHoja('equipo')} icono={<Wrench size={24} />}>Usé un equipo</Boton>
            <Boton grande tono="ok" onClick={() => setHoja('fin')} icono={<CheckCircle2 size={26} />}>Terminar</Boton>
          </>
        )}
      </div>

      {enCurso && pendEq.length ? (
        <ul className="oc-lista" style={{ marginTop: 14 }}>
          {pendEq.map((p) => <FilaPendiente key={p.localId} p={p} />)}
        </ul>
      ) : null}
      {enCurso ? <ListaEquipos equipos={equipos} ahora={ahora} onCambio={eq.refresh} /> : null}
      {enCurso && (eventos.length || pendEv.length) ? (
        <ul className="oc-lista" style={{ marginTop: 14 }}>
          {pendEv.map((p) => <FilaPendiente key={p.localId} p={p} />)}
          {eventos.map((e) => (
            <li key={e.id} className="oc-item">
              <div className="oc-item-top"><b>{e.tipo}</b><span className="oc-mono">{hhmm(e.hora)}</span></div>
              {e.descripcion && e.descripcion !== e.tipo ? <p>{e.descripcion}</p> : null}
              {e.costo ? <span className="oc-sub">Gasto {dinero(e.costo, 'COP')}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}

      {segunda ? (
        <button type="button" className="oc-tarea-cerrar" onClick={() => setAbierta(false)}>Ver más pequeño</button>
      ) : null}

      {hoja === 'proceso' ? <ProcesoTarea t={t} esq={esq} onCerrar={() => setHoja(null)} onListo={async () => { setHoja(null); await refrescar(); }} /> : null}
      {hoja === 'equipo' ? <EquipoTarea t={t} esq={esq} onCerrar={() => setHoja(null)} onListo={async () => { setHoja(null); await refrescar(); }} /> : null}
      {hoja === 'fin' ? (
        <FinTarea
          t={t}
          esq={esq}
          sinFoto={equipos.filter((e) => !e.foto.length).length}
          equipos={equipos}
          eventos={eventos}
          onCerrar={() => setHoja(null)}
          onListo={async (msg) => { setHoja(null); setTerminada(msg); await onCambio(); }}
        />
      ) : null}
    </div>
  );
}

function ProcesoTarea({ t, esq, onCerrar, onListo }: { t: Tarea; esq: Esquema; onCerrar: () => void; onListo: () => void | Promise<void> }) {
  const [nota, setNota] = useState('');
  const [gasto, setGasto] = useState('');
  const [fotos, setFotos] = useState<File[]>([]);
  const op = useOperacion();
  return (
    <Hoja titulo="En proceso" onCerrar={onCerrar}>
      <div className="oc-form campo">
        <Campo etiqueta="¿Cómo va? (opcional)">
          <textarea value={nota} onChange={(e) => setNota(e.target.value)} rows={3} placeholder="Ya recogí, voy hacia la bodega…" />
        </Campo>
        <div><Dictado grande onTexto={(x) => setNota((d) => (d ? `${d} ${x}` : x))} /></div>
        <Campo etiqueta="Gasto en pesos (si hubo: parqueadero, flete…)"><Numero valor={gasto} onChange={setGasto} placeholder="0" /></Campo>
        <div className="oc-btns">
          <SelectorArchivo etiqueta={fotos.length ? `${fotos.length} foto(s)` : 'Agregar foto'} camara="environment" multiple onArchivos={(fs) => setFotos((p) => [...p, ...fs])} />
        </div>
        {op.error ? <ErrorCaja mensaje={op.error} /> : null}
        <Boton grande tono="primario" disabled={op.ocupado} onClick={async () => {
          const ok = await op.correr(() => registrarEvento(esq, { tipo: 'En proceso', tarea: t, descripcion: nota, costo: gasto.trim() ? N(gasto) : undefined, fotos }, { sinSenal: true }), 'Registrado.');
          if (ok) await onListo();
        }}>{op.ocupado ? 'Guardando…' : 'Guardar'}</Boton>
      </div>
    </Hoja>
  );
}

function EquipoTarea({ t, esq, onCerrar, onListo }: { t: Tarea; esq: Esquema; onCerrar: () => void; onListo: () => void | Promise<void> }) {
  const tarifas = useCarga(async () => (await traerTodo('tarifas_proveedores', {}, 600)).map(aTarifa), []);
  return (
    <HojaEquipo
      tarifas={tarifas.data ?? []}
      cargando={tarifas.loading}
      onCerrar={onCerrar}
      guardar={async (tf, cant, foto) => {
        // Igual que en la atención: el servidor calcula el costo en pesos al crear la fila.
        const fila = await insertarSS('equipos_usados', { tarea: t.id, tarifa: tf.id, cantidad: cant, ...alEmpezar(esq) });
        if (esEncolado(fila)) agregarPendiente({ localId: fila.localId, tabla: 'equipos_usados', clave: t.id, titulo: `${tf.equipo} × ${cant}`, detalle: tf.proveedor });
        const anotar = () => registrarEvento(esq, { tipo: 'Uso de equipo', tarea: t, descripcion: `${tf.equipo} × ${cant}`, equipo: tf.equipo, proveedor: tf.proveedor }, { sinSenal: true });
        try {
          await subirArchivo(foto, { table: 'equipos_usados', id: esEncolado(fila) ? fila.localId : fila.id, field: 'foto' }, { sinSenal: true });
        } catch (e) {
          avisar(`El equipo quedó anotado, pero la foto no subió (${mensajeDe(e)}). Tómala de nuevo en la lista.`);
        }
        await anotar().catch(() => undefined);
        await onListo();
      }}
    />
  );
}

function FinTarea({ t, esq, sinFoto, equipos, eventos, onCerrar, onListo }: { t: Tarea; esq: Esquema; sinFoto: number; equipos: Equipo[]; eventos: Evento[]; onCerrar: () => void; onListo: (mensaje: string) => void | Promise<void> }) {
  const [notas, setNotas] = useState('');
  const [fotos, setFotos] = useState<File[]>([]);
  const op = useOperacion();
  return (
    <Hoja titulo="Terminar tarea" onCerrar={onCerrar}>
      <div className="oc-form campo">
        {sinFoto ? <div className="oc-aviso">Falta la foto de {sinFoto} equipo(s). Agrégala desde la lista antes de terminar.</div> : null}
        <Campo etiqueta="Notas de cierre (opcional)">
          <textarea value={notas} onChange={(e) => setNotas(e.target.value)} rows={3} placeholder="Entregado a… / quedó en…" />
        </Campo>
        <div><Dictado grande onTexto={(x) => setNotas((d) => (d ? `${d} ${x}` : x))} /></div>
        <div className="oc-btns">
          <SelectorArchivo etiqueta={fotos.length ? `${fotos.length} foto(s)` : 'Agregar foto'} camara="environment" multiple onArchivos={(fs) => setFotos((p) => [...p, ...fs])} />
        </div>
        {op.error ? <ErrorCaja mensaje={op.error} /> : null}
        <Boton grande tono="ok" disabled={op.ocupado || sinFoto > 0} icono={<CheckCircle2 size={26} />} onClick={async () => {
          if (!(await confirmar('¿Terminar la tarea?', 'Terminar'))) return;
          let mensaje = '';
          const ok = await op.correr(async () => {
            const c = await terminarTarea(esq, t, notas, fotos, { sinSenal: true, equipos, eventos });
            mensaje = `Terminaste «${t.titulo}»: ${c.duracionMin} min${c.costoTotal ? ` · ${dinero(c.costoTotal, 'COP')}` : ''}.`;
          });
          if (ok) {
            avisar(mensaje);
            await onListo(mensaje);
          }
        }}>{op.ocupado ? 'Terminando…' : 'Terminar tarea'}</Boton>
      </div>
    </Hoja>
  );
}
