import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Camera, Check, CheckCircle2, Flag, Package, Plus, TriangleAlert } from 'lucide-react';
import { Dictado } from './dictado';
import { RESPALDO_VIVO_MS, aEquipo, aEvento, aTarifa, porRelacion, traerTodo, useCarga } from './datos';
import type { Atencion, Evento, Vuelo } from './datos';
import { soloExistentes, useAhora } from './documental';
import type { Esquema } from './documental';
import { FOTO_EN_COLA, ListaEquipos, HojaEquipo, alEmpezar, devolver, enUso, fotoEnCola } from './EquiposCampo';
import { Medidor } from './Piezas';
import { TIPOS_EVENTO } from './estados';
import { N, hhmm, kg, minTxt, num } from './formato';
import { horaAhora, hoyBogota } from './tiempo';
import { FilaPendiente, agregarPendiente, usePendientes } from './SinSenal';
import { accionSS, actualizarSS, esEncolado, insertarSS } from './enVivo';
import { Adjuntos, Boton, Campo, Chip, ErrorCaja, Hoja, Numero, Paso, SelectorArchivo, Tarjeta, avisar, confirmar, mensajeDe, subirArchivo, useOperacion } from './ui';

/**
 * ATENDER UN VUELO — un paso a la vez y un solo botón grande abajo: descargue → conteo → equipos → foto →
 * cerrar. Los pasos se pueden tocar en cualquier orden; todo se guarda solo y funciona sin señal.
 */

const PASOS = ['Descargue', 'Conteo', 'Equipos', 'Foto', 'Cerrar'] as const;
const EMPEZO = 'Comienzo desempaque';
const TERMINO = 'Fin desempaque';

export function AtencionActiva({ a, vuelo, esq, onCambio }: { a: Atencion; vuelo?: Vuelo; esq: Esquema; onCambio: () => Promise<void> }) {
  const ahora = useAhora(15_000);
  const op = useOperacion();
  const guardado = useOperacion();
  const inicial = useRef(a.id);
  const [horaFin, setHoraFin] = useState(hhmm(a.horaFin));
  const [kilos, setKilos] = useState(a.kilosRec === null ? '' : String(a.kilosRec));
  const [pallets, setPallets] = useState(a.palletsRec === null ? '' : String(a.palletsRec));
  const [piezas, setPiezas] = useState(a.piezasRec === null ? '' : String(a.piezasRec));
  const [novedades, setNovedades] = useState(a.novedades);
  const [sucio, setSucio] = useState(false);
  const [evento, setEvento] = useState<string | null>(null);
  const [hojaEq, setHojaEq] = useState(false);
  const [hecho, setHecho] = useState<boolean | 'cola'>(false);
  const [paso, setPaso] = useState<number | null>(null);
  /** Lo marcado en este aparato, por si todavía no llega al servidor. */
  const [marcas, setMarcas] = useState<Record<string, string>>({});

  // Si cambió la atención (otra distinta), se reinicia el formulario; el sondeo no lo toca.
  useEffect(() => {
    if (inicial.current === a.id) return;
    inicial.current = a.id;
    setHoraFin(hhmm(a.horaFin));
    setKilos(a.kilosRec === null ? '' : String(a.kilosRec));
    setPallets(a.palletsRec === null ? '' : String(a.palletsRec));
    setPiezas(a.piezasRec === null ? '' : String(a.piezasRec));
    setNovedades(a.novedades);
    setSucio(false);
    setPaso(null);
    setMarcas({});
  }, [a]);

  const eq = useCarga(async () => (await porRelacion('equipos_usados', 'atencion', a.id)).map(aEquipo), [a.id], RESPALDO_VIVO_MS, ['equipos_usados']);
  const ev = useCarga(async () => (await porRelacion('eventos_operacion', 'atencion', a.id)).map(aEvento), [a.id], RESPALDO_VIVO_MS, ['eventos_operacion']);
  const tarifas = useCarga(async () => (await traerTodo('tarifas_proveedores', {}, 600)).map(aTarifa), []);
  const pendEq = usePendientes('equipos_usados', a.id);
  const enCola = usePendientes(FOTO_EN_COLA);
  const fotosCarga = a.fotos.length + enCola.filter((p) => p.clave === a.id).length;
  const equipos = eq.data ?? [];
  const eventos = ev.data ?? [];
  const horaDe = (tipo: string) => marcas[tipo] ?? hhmm(eventos.find((e) => e.tipo === tipo)?.hora);
  const empezo = horaDe(EMPEZO);
  const termino = horaDe(TERMINO) || hhmm(vuelo?.finDescargueHora);

  const esp = {
    kilos: a.kilosEsp || vuelo?.kilosEsp || 0,
    pallets: a.palletsEsp || vuelo?.palletsEsp || 0,
    piezas: a.piezasEsp || vuelo?.piezasEsp || 0,
    pct: a.margenKilos || vuelo?.margenKilos || 0,
    mp: a.margenPallets || vuelo?.margenPallets || 0,
  };
  const kReal = kilos.trim() ? N(kilos) : null;
  const pReal = pallets.trim() ? N(pallets) : null;
  const pzReal = piezas.trim() ? N(piezas) : null;
  const sinFoto = equipos.filter((e) => !e.foto.length && !enCola.some((p) => p.clave === e.id));
  const usando = equipos.filter(enUso);
  const cuadra = pReal !== null && pReal === esp.pallets && (!esp.piezas || pzReal === esp.piezas) && (kReal === null || Math.abs(kReal - esp.kilos) <= (esp.kilos * esp.pct) / 100);

  const listos = [!!termino, pReal !== null && !!termino, equipos.length > 0 && !sinFoto.length, fotosCarga > 0, false];
  const actual = paso ?? (!termino ? 0 : pReal === null ? 1 : 2);

  // Cada paso empieza arriba: en el celular el anterior pudo quedar a media pantalla.
  const pasoAntes = useRef(actual);
  useEffect(() => {
    if (pasoAntes.current === actual) return;
    pasoAntes.current = actual;
    document.querySelector('.cp-vuelo')?.scrollIntoView({ block: 'start' });
  }, [actual]);

  const marcar = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    setSucio(true);
  };
  const campos = () => {
    const v: Record<string, unknown> = {};
    if (horaFin) v.hora_fin = horaFin;
    if (kilos.trim()) v.kilos_recibidos = N(kilos);
    if (pallets.trim()) v.pallets_recibidos = N(pallets);
    if (piezas.trim()) v.piezas_recibidas = N(piezas);
    if (novedades.trim() !== a.novedades.trim()) v.novedades = novedades.trim();
    return v;
  };
  const guardar = async () => {
    const v = campos();
    if (!Object.keys(v).length) return true;
    const ok = await guardado.correr(() => actualizarSS('atenciones', a.id, v));
    if (ok) setSucio(false);
    return ok;
  };
  // Guarda solo un momento después del último cambio (también al usar − / +).
  // biome-ignore lint/correctness/useExhaustiveDependencies: depende de los valores que se guardan.
  useEffect(() => {
    if (!sucio) return;
    const t = setTimeout(() => void guardar(), 1200);
    return () => clearTimeout(t);
  }, [sucio, kilos, pallets, piezas, horaFin, novedades]);

  const anotar = (tipo: string) =>
    op.correr(async () => {
      const hora = horaAhora();
      const r = await insertarSS('eventos_operacion', { tipo, descripcion: tipo, vuelo: a.vueloId || undefined, atencion: a.id });
      // La hora de fin de descargue arranca los plazos de la DIAN.
      if (tipo === TERMINO && a.vueloId) await actualizarSS('vuelos', a.vueloId, { fin_descargue_fecha: hoyBogota(), fin_descargue_hora: hora });
      setMarcas((m) => ({ ...m, [tipo]: hora }));
      if (tipo === TERMINO) setPaso(1);
      avisar(esEncolado(r) ? 'Sin señal: quedó guardado y se envía solo.' : `Anotado a las ${hora}.`);
      void ev.refresh();
    });

  const cerrar = async () => {
    if (!termino) {
      setPaso(0);
      return avisar('Marca cuándo terminó el descargue: de ahí salen los plazos de la DIAN.');
    }
    if (!pallets.trim()) {
      setPaso(1);
      return avisar('Anota los pallets recibidos para cerrar.');
    }
    if (sinFoto.length) {
      setPaso(2);
      return avisar('Cada equipo necesita su foto antes de cerrar.');
    }
    const hf = horaFin || horaAhora();
    const dev = usando.length ? ` ${usando.length === 1 ? 'El equipo en uso queda devuelto' : `Los ${usando.length} equipos en uso quedan devueltos`} a esta hora.` : '';
    if (!(await confirmar(`¿Cerrar el vuelo ${a.vuelo}? Pasa al supervisor.${dev}`, 'Cerrar vuelo'))) return;
    let enCola = false;
    const ok = await op.correr(async () => {
      setHoraFin(hf);
      for (const e of usando) await devolver(e);
      const r1 = await actualizarSS('atenciones', a.id, { ...campos(), hora_fin: hf });
      const r2 = await accionSS('atenciones', a.id, 'cerrar');
      enCola = esEncolado(r1) || esEncolado(r2);
    });
    if (ok) {
      setHecho(enCola ? 'cola' : true);
      if (!enCola) avisar(`${a.vuelo} cerrado. Ya lo tiene el supervisor.`);
      await onCambio();
    }
  };

  if (hecho)
    return (
      <section className="cm-ficha cp-fin" role="status">
        <span className="cm-ic good"><Check size={26} /></span>
        <h2>{a.vuelo} cerrado</h2>
        <p className="oc-sub">{hecho === 'cola' ? 'Se envía al supervisor apenas haya señal.' : 'El supervisor ya lo tiene para revisar.'}</p>
      </section>
    );

  const desde = empezo || hhmm(a.horaInicio);
  const boton: { texto: string; icono?: React.ReactNode; hacer: () => void; tono?: 'primario' | 'ok'; apagado?: boolean } =
    actual === 0
      ? !empezo && !termino
        ? { texto: 'Empezó el descargue', hacer: () => void anotar(EMPEZO) }
        : !termino
          ? { texto: 'Terminó el descargue', hacer: () => void anotar(TERMINO) }
          : { texto: 'Seguir', hacer: () => setPaso(1) }
      : actual === 2 && sinFoto[0]
        ? { texto: sinFoto.length === 1 ? 'Falta una foto' : `Faltan ${sinFoto.length} fotos`, icono: <Camera size={22} />, hacer: () => document.getElementById(`eq-${sinFoto[0]?.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }) }
      : actual === 4
        ? { texto: 'Cerrar vuelo', tono: 'ok', icono: <CheckCircle2 size={24} />, hacer: () => void cerrar() }
        : { texto: actual === 2 && !equipos.length && !pendEq.length ? 'No usé equipos' : actual === 3 && !fotosCarga ? 'Seguir sin foto' : 'Seguir', apagado: actual === 1 && pReal === null, hacer: () => { void guardar(); setPaso(actual + 1); } };

  return (
    <div className="cp-atiende">
      {a.notaCorreccion ? (
        <div className="cp-corrige"><AlertTriangle size={22} /><span><b>Te pidieron corregir algo</b>{a.notaCorreccion}</span></div>
      ) : null}
      <header className="cp-vuelo">
        <span className="cm-tx">
          <b>{a.vuelo}</b>
          <span>{[vuelo?.posicion ? `Posición ${vuelo.posicion}` : '', vuelo?.aerolinea, vuelo?.origen].filter(Boolean).join(' · ')}</span>
        </span>
        <Boton chico onClick={() => setEvento('')} icono={<TriangleAlert size={17} />}>¿Pasó algo?</Boton>
      </header>
      <ol className="cp-pasos">
        {PASOS.map((p, i) => (
          <li key={p}>
            <button type="button" aria-current={i === actual ? 'step' : undefined} className={listos[i] ? 'ok' : ''} onClick={() => { void guardar(); setPaso(i); }}>
              <i>{listos[i] && i !== actual ? <Check size={15} /> : i + 1}</i>
              {p}
            </button>
          </li>
        ))}
      </ol>

      <section className="cm-ficha cp-paso" key={actual}>
        {actual === 0 ? (
          <>
            <h2>{termino ? `Descargado a las ${termino}` : empezo ? 'Descargando' : '¿Ya empezó el descargue?'}</h2>
            {termino ? (
              <p className="cp-nota">{empezo ? `Empezó a las ${empezo}.` : ''} Ahora cuenta lo que llegó.</p>
            ) : empezo ? (
              <p className="cp-nota"><span className="cp-grande">{minTxt(minutos(a.fecha, desde, ahora))}</span>Empezó a las {empezo}. Cuando bajen el último pallet, toca el botón.</p>
            ) : (
              <p className="cp-nota">Toca el botón cuando bajen el primer pallet. La hora se anota sola.</p>
            )}
            <div className="cp-espera">
              <Package size={20} aria-hidden="true" />
              <span>Deben llegar <b>{num(esp.pallets)} pallets</b>{esp.piezas ? <>, <b>{num(esp.piezas)} piezas</b></> : null}{esp.kilos ? <> y <b>{kg(esp.kilos)}</b></> : null}</span>
            </div>
            <Boton onClick={() => setHojaEq(true)} icono={<Plus size={20} />}>Voy a usar un equipo</Boton>
          </>
        ) : null}

        {actual === 1 ? (
          <>
            <h2>¿Cuánto llegó?</h2>
            {cuadra ? <p className="cp-cuadra" role="status"><CheckCircle2 size={22} /> Cuadra con lo esperado</p> : null}
            <Paso etiqueta="Pallets" valor={pallets} onChange={marcar(setPallets)} onBlur={() => void guardar()} esperado={esp.pallets ? num(esp.pallets) : undefined} />
            <Dif real={pReal} esperado={esp.pallets} margen={esp.mp} que="pallets" />
            <Paso etiqueta="Piezas" valor={piezas} onChange={marcar(setPiezas)} onBlur={() => void guardar()} esperado={esp.piezas ? num(esp.piezas) : undefined} />
            <Dif real={pzReal} esperado={esp.piezas} margen={0} que="piezas" />
            <Paso etiqueta="Kilos" valor={kilos} onChange={marcar(setKilos)} onBlur={() => void guardar()} paso={50} esperado={esp.kilos ? num(esp.kilos) : undefined} />
            <Medidor titulo="Kilos" esperado={esp.kilos} real={kReal} margen={(esp.kilos * esp.pct) / 100} formato={(n) => kg(n)} />
          </>
        ) : null}

        {actual === 2 ? (
          <>
            <h2>{equipos.length || pendEq.length ? 'Equipos usados' : '¿Usaste equipos alquilados?'}</h2>
            {eq.error && !equipos.length ? <ErrorCaja mensaje={eq.error} /> : null}
            <ListaEquipos equipos={equipos} ahora={ahora} onCambio={eq.refresh} />
            {pendEq.length ? <ul className="oc-lista">{pendEq.map((p) => <FilaPendiente key={p.localId} p={p} />)}</ul> : null}
            <Boton onClick={() => setHojaEq(true)} icono={<Plus size={20} />}>{equipos.length ? 'Agregar otro equipo' : 'Agregar un equipo'}</Boton>
          </>
        ) : null}

        {actual === 3 ? (
          <>
            <h2>Foto de la carga</h2>
            <Adjuntos lista={a.fotos} />
            {fotosCarga > a.fotos.length ? <p className="cp-encola"><Check size={18} aria-hidden="true" /> {fotosCarga - a.fotos.length === 1 ? 'Una foto guardada' : `${fotosCarga - a.fotos.length} fotos guardadas`} en tu celular</p> : null}
            <SelectorArchivo
              etiqueta={fotosCarga ? 'Tomar otra foto' : 'Tomar foto'}
              camara="environment"
              multiple
              tono={fotosCarga ? undefined : 'primario'}
              grande={!fotosCarga}
              disabled={guardado.ocupado}
              onArchivos={(fs) =>
                void guardado
                  .correr(async () => {
                    for (const f of fs) if (await subirArchivo(f, { table: 'atenciones', id: a.id, field: 'fotos' }, { sinSenal: true })) fotoEnCola(a.id);
                  }, 'Foto guardada.')
                  .then(() => onCambio())
              }
            />
            <Campo etiqueta="¿Algo que deba saber el supervisor?">
              <textarea value={novedades} onChange={(e) => marcar(setNovedades)(e.target.value)} onBlur={() => sucio && void guardar()} rows={3} placeholder="Cajas rotas, faltantes, mojado…" />
            </Campo>
            <Dictado grande onTexto={(t) => marcar(setNovedades)(novedades ? `${novedades} ${t}` : t)} />
          </>
        ) : null}

        {actual === 4 ? (
          <>
            <h2>Revisa y cierra</h2>
            <dl className="cp-resumen">
              <Dato t="Descargue" v={termino ? `${desde} a ${termino}` : 'Falta marcar el fin'} falta={!termino} ir={() => setPaso(0)} />
              <Dato t="Pallets" v={pReal === null ? 'Falta' : `${num(pReal)} de ${num(esp.pallets)}`} falta={pReal === null || pReal !== esp.pallets} ir={() => setPaso(1)} />
              {esp.piezas || pzReal !== null ? <Dato t="Piezas" v={pzReal === null ? 'Sin contar' : `${num(pzReal)} de ${num(esp.piezas)}`} falta={pzReal !== esp.piezas} ir={() => setPaso(1)} /> : null}
              {esp.kilos || kReal !== null ? <Dato t="Kilos" v={kReal === null ? 'Sin pesar' : `${num(kReal)} de ${num(esp.kilos)}`} falta={kReal === null || Math.abs(kReal - esp.kilos) > (esp.kilos * esp.pct) / 100} ir={() => setPaso(1)} /> : null}
              <Dato t="Equipos" v={sinFoto.length ? `Falta la foto de ${sinFoto.length}` : equipos.length ? num(equipos.reduce((s, e) => s + e.cantidad, 0)) : 'Ninguno'} falta={!!sinFoto.length} ir={() => setPaso(2)} />
              <Dato t="Fotos" v={fotosCarga ? num(fotosCarga) : 'Sin foto'} ir={() => setPaso(3)} />
            </dl>
            <Campo etiqueta="Hora en que terminaste">
              <input type="time" value={horaFin || horaAhora(ahora)} onChange={(e) => marcar(setHoraFin)(e.target.value)} onBlur={() => sucio && void guardar()} />
            </Campo>
            <EventosLista eventos={eventos} clave={a.id} />
            {a.fueraDeZona ? <p className="oc-aviso">Quedó marcado un registro fuera de zona.</p> : null}
          </>
        ) : null}
      </section>

      {guardado.error ? <ErrorCaja mensaje={guardado.error} reintentar={() => void guardar()} /> : null}
      {op.error ? <ErrorCaja mensaje={op.error} /> : null}

      <div className="oc-accion-fija">
        <Boton grande tono={boton.tono ?? 'primario'} disabled={op.ocupado || boton.apagado} onClick={boton.hacer} icono={boton.icono}>
          {op.ocupado ? 'Guardando…' : boton.texto}
        </Boton>
        <p className="cp-guardado" role="status">{guardado.ocupado || sucio ? 'Guardando…' : 'Todo se guarda solo'}</p>
      </div>

      {hojaEq ? (
        <HojaEquipo
          tarifas={tarifas.data ?? []}
          cargando={tarifas.loading}
          onCerrar={() => setHojaEq(false)}
          guardar={async (t, cantidad, foto) => {
            const fila = await insertarSS('equipos_usados', { atencion: a.id, tarifa: t.id, cantidad, ...alEmpezar(esq) });
            if (esEncolado(fila)) agregarPendiente({ localId: fila.localId, tabla: 'equipos_usados', clave: a.id, titulo: `${t.equipo} × ${cantidad}`, detalle: t.proveedor });
            try {
              await subirArchivo(foto, { table: 'equipos_usados', id: esEncolado(fila) ? fila.localId : fila.id, field: 'foto' }, { sinSenal: true });
            } catch (e) {
              setHojaEq(false);
              setPaso(2);
              avisar(`El equipo quedó anotado, pero la foto no subió (${mensajeDe(e)}). Tómala de nuevo en la lista.`);
            }
            void eq.refresh();
          }}
        />
      ) : null}
      {evento === '' ? (
        <Hoja titulo="¿Qué pasó?" onCerrar={() => setEvento(null)}>
          <div className="cp-opciones">
            {TIPOS_EVENTO.filter((t) => t !== EMPEZO && t !== TERMINO).map((t) => <button key={t} type="button" onClick={() => setEvento(t)}>{t}</button>)}
          </div>
        </Hoja>
      ) : evento ? (
        <EventoRapido tipo={evento} a={a} onCerrar={() => setEvento(null)} onListo={async () => { setEvento(null); await ev.refresh(); }} />
      ) : null}
    </div>
  );
}

const minutos = (fecha: string, hora: string, ahora: number): number => {
  const t = Date.parse(`${fecha || hoyBogota()}T${hora || '00:00'}:00-05:00`);
  return Number.isFinite(t) ? Math.max(0, (ahora - t) / 60_000) : 0;
};

function Dif({ real, esperado, margen, que }: { real: number | null; esperado: number; margen: number; que: string }) {
  if (real === null || !esperado || real === esperado) return null;
  const d = real - esperado;
  return <p className={`cp-dif ${Math.abs(d) <= margen ? '' : 'bad'}`}>{d > 0 ? 'Sobran' : 'Faltan'} {num(Math.abs(d))} {que}</p>;
}

function Dato({ t, v, falta, ir }: { t: string; v: string; falta?: boolean; ir: () => void }) {
  return (
    <div className={falta ? 'falta' : ''}>
      <dt>{t}</dt>
      <dd>{v}</dd>
      <button type="button" onClick={ir} aria-label={`Cambiar ${t.toLowerCase()}`}>Cambiar</button>
    </div>
  );
}

/* ───────────── Eventos ───────────── */

function EventosLista({ eventos, clave }: { eventos: Evento[]; clave: string }) {
  const pend = usePendientes('eventos_operacion', clave);
  if (!eventos.length && !pend.length) return null;
  return (
    <div>
      <h3 className="cp-sub"><Flag size={16} aria-hidden="true" /> Lo que se anotó</h3>
      <ul className="cp-eventos">
        {pend.map((p) => <FilaPendiente key={p.localId} p={p} />)}
        {eventos.map((e) => (
          <li key={e.id}>
            <b>{hhmm(e.hora)}</b>
            <span className={e.critico ? 'bad' : ''}>{e.tipo}{e.descripcion && e.descripcion !== e.tipo ? `: ${e.descripcion}` : ''}</span>
            {e.fueraDeZona ? <Chip tono="bad">Fuera de zona</Chip> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

const CON_EQUIPO = new Set(['Tanqueo de combustible', 'Equipo varado', 'Daño o incidente']);

function EventoRapido({ tipo, a, onCerrar, onListo }: { tipo: string; a: Atencion; onCerrar: () => void; onListo: () => void | Promise<void> }) {
  const [desc, setDesc] = useState('');
  const [equipo, setEquipo] = useState('');
  const [proveedor, setProveedor] = useState('');
  const [costo, setCosto] = useState('');
  const [fotos, setFotos] = useState<File[]>([]);
  const op = useOperacion();
  const conEquipo = CON_EQUIPO.has(tipo);

  const registrar = async () => {
    const ok = await op.correr(async () => {
      const fila = await insertarSS('eventos_operacion', {
        tipo,
        descripcion: desc.trim() || tipo,
        vuelo: a.vueloId || undefined,
        atencion: a.id,
        ...(equipo.trim() ? { equipo: equipo.trim() } : {}),
        ...(proveedor.trim() ? { proveedor: proveedor.trim() } : {}),
        ...(costo.trim() ? { costo: N(costo) } : {}),
      });
      if (esEncolado(fila)) {
        agregarPendiente({ localId: fila.localId, tabla: 'eventos_operacion', clave: a.id, titulo: tipo, detalle: desc.trim() || undefined });
        avisar(`Sin señal: «${tipo}» quedó guardado y se envía solo.`);
      } else avisar(`${tipo}: registrado.`);
      for (const f of fotos) await subirArchivo(f, { table: 'eventos_operacion', id: esEncolado(fila) ? fila.localId : fila.id, field: 'fotos' }, { sinSenal: true });
    });
    if (ok) await onListo();
  };

  return (
    <Hoja titulo={tipo} onCerrar={onCerrar}>
      <div className="oc-form campo">
        <Campo etiqueta="¿Qué pasó? (opcional)">
          <textarea value={desc} onChange={(e) => setDesc(e.target.value)} rows={3} placeholder={tipo} />
        </Campo>
        <div><Dictado grande onTexto={(t) => setDesc((d) => (d ? `${d} ${t}` : t))} /></div>
        {conEquipo ? (
          <>
            <div className="oc-fila2">
              <Campo etiqueta="Equipo"><input type="text" value={equipo} onChange={(e) => setEquipo(e.target.value)} /></Campo>
              <Campo etiqueta="Proveedor"><input type="text" value={proveedor} onChange={(e) => setProveedor(e.target.value)} /></Campo>
            </div>
            <Campo etiqueta="Costo en pesos (si costó)"><Numero valor={costo} onChange={setCosto} placeholder="0" /></Campo>
          </>
        ) : null}
        <div className="oc-btns">
          <SelectorArchivo etiqueta={fotos.length ? `${fotos.length} foto(s)` : 'Agregar foto'} camara="environment" multiple onArchivos={(fs) => setFotos((p) => [...p, ...fs])} />
        </div>
        {op.error ? <ErrorCaja mensaje={op.error} /> : null}
        <Boton grande tono="primario" disabled={op.ocupado} onClick={() => void registrar()}>
          {op.ocupado ? 'Registrando…' : 'Registrar'}
        </Boton>
      </div>
    </Hoja>
  );
}
