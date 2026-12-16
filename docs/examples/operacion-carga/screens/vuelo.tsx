import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { cortex } from '@cortex/app-sdk';
import { ArrowLeft, ArrowRight, Check, FileScan, FileSpreadsheet, FileText, Gauge, History, Pencil, PlaneLanding, Plus, Search } from 'lucide-react';
import { T, aAtencion, aEquipo, aEvento, aGuia, aPrealerta, aVuelo, cargarVuelos, porRelacion, traerTodo, useAcciones, useCarga, useRol } from '../lib/datos';
import type { Atencion, Equipo, Evento, Guia, Prealerta, Vuelo } from '../lib/datos';
import { ManifiestoInteligente } from '../lib/ManifiestoInteligente';
import { RellenarVuelo, campoManifiesto, escanearManifiesto } from '../lib/ManifiestoVuelo';
import { ManifiestoNuevo } from '../lib/ManifiestoNuevo';
import type { Encabezado } from '../lib/encabezado';
import { leerEncabezado } from '../lib/encabezado';
import { FinDescargue, PasoDiferencias, TabAvisos, TabTramites, useCruceGuardado } from '../lib/TabsVuelo';
import { aAviso, aContacto, aPlazo, aTramite, asegurarTramites, cruzarTresVias, hayTabla, leerEsquema, puedeEditarDoc, semaforo, useAhora } from '../lib/documental';
import type { AvisoCliente, ClienteContacto, Esquema, Plazo, Tramite } from '../lib/documental';
import { Etapas, Medidor, TarjetaEmbarque } from '../lib/Piezas';
import { PARCIALES, TIPOS_GUIA, TONO_ATENCION, TONO_EVENTO, TONO_ETAPA, TONO_VUELO, fueraDeMargen, tono } from '../lib/estados';
import { N, cop, dinero, fechaCorta, hay, hhmm, kg, minTxt, num } from '../lib/formato';
import { normGuia } from '../lib/manifiesto';
import { SIN_LLEGAR, marchaDe } from '../lib/marcha';
import { parametro } from '../lib/ruta';
import { hoyBogota } from '../lib/tiempo';
import { ORDEN_PASOS, prealertasDe, recorridoDe } from '../lib/recorrido';
import type { PasoId } from '../lib/recorrido';
import { aDoc, aRequerido, carpetaDe, papelesDe } from '../lib/documentos';
import type { Doc, Requerido } from '../lib/documentos';
import { PasoDocumentos } from '../lib/DocsVuelo';
import { Pliegue, Titulo } from '../lib/Calma';
import { FilaVuelo } from '../lib/FilaVuelo';
import { Demora, FormVuelo, useAerolineas } from '../lib/FormVuelo';
import { Adjuntos, Boton, Campo, Chip, ES_VIVO, ErrorCaja, Estado, Hoja, Numero, Pantalla, SelectorArchivo, Tabla, Tarjeta, confirmar, subirArchivo, useOperacion } from '../lib/ui';
import { LineaVuelo } from '../lib/LineaVuelo';

/**
 * VUELO — un solo recorrido, de la prealerta al aviso al cliente: prealertas, manifiesto, llegada,
 * diferencias, DIAN, clientes y documentos. Se abre en el paso que toca y al terminarlo dice cuál sigue.
 * Lo de plataforma y los eventos quedan debajo, a un toque.
 */

interface Todo {
  vuelo: Vuelo;
  guias: Guia[];
  atenciones: Atencion[];
  equipos: Equipo[];
  eventos: Evento[];
  prealertas: Prealerta[];
  esq: Esquema;
  tramites: Tramite[];
  plazos: Plazo[];
  avisos: AvisoCliente[];
  docs: Doc[];
  requeridos: Requerido[];
}

async function cargar(id: string): Promise<Todo> {
  const fila = await cortex.tables.get('vuelos', id);
  const esq = await leerEsquema();
  const [gs, as, ev, pre, trs, pls, avs, dcs, rqs] = await Promise.all([
    porRelacion('prefacturacion', 'vuelo', id),
    porRelacion('atenciones', 'vuelo', id),
    porRelacion('eventos_operacion', 'vuelo', id),
    traerTodo('prealertas', { order: { field: 'created_at', dir: 'desc' } }, 1000).catch(() => []),
    hayTabla(esq, 'tramites_dian') ? porRelacion('tramites_dian', 'vuelo', id).catch(() => []) : Promise.resolve([]),
    hayTabla(esq, 'plazos_dian') ? traerTodo('plazos_dian', {}, 100).catch(() => []) : Promise.resolve([]),
    hayTabla(esq, 'avisos_cliente') ? porRelacion('avisos_cliente', 'vuelo', id, { order: { field: 'created_at', dir: 'desc' } }).catch(() => []) : Promise.resolve([]),
    hayTabla(esq, 'documentos_vuelo') ? porRelacion('documentos_vuelo', 'vuelo', id).catch(() => []) : Promise.resolve([]),
    hayTabla(esq, 'documentos_requeridos') ? traerTodo('documentos_requeridos', {}, 100).catch(() => []) : Promise.resolve([]),
  ]);
  const atenciones = as.map(aAtencion);
  let equipos: Equipo[] = [];
  if (atenciones.length) {
    const ids = new Set(atenciones.map((a) => a.id));
    const todos = await traerTodo('equipos_usados', { order: { field: 'created_at', dir: 'desc' } }, 1000).catch(() => []);
    equipos = todos.map(aEquipo).filter((e) => ids.has(e.atencionId));
  }
  return {
    vuelo: aVuelo(fila),
    guias: gs.map(aGuia),
    atenciones,
    equipos,
    eventos: ev.map(aEvento),
    prealertas: pre.map(aPrealerta),
    esq,
    tramites: trs.map(aTramite),
    plazos: pls.map(aPlazo),
    avisos: avs.map(aAviso),
    docs: dcs.map(aDoc),
    requeridos: rqs.map(aRequerido),
  };
}

const irA = (screen: string, prefill?: Record<string, string | number>) => void cortex.nav.go({ screen, prefill }).catch(() => undefined);

export default function VueloPantalla() {
  const [id, setId] = useState(parametro('vuelo') || parametro('id'));
  if (!id) return <Selector onElegir={setId} />;
  return <Detalle key={id} id={id} onVolver={() => setId('')} />;
}

function Selector({ onElegir }: { onElegir: (id: string) => void }) {
  const { data, loading, error, refresh } = useCarga(() => cargarVuelos(120), []);
  const ahora = useAhora(60_000);
  const [q, setQ] = useState('');
  const hoy = hoyBogota();
  const lista = (data ?? []).filter((v) => !q.trim() || `${v.numero} ${v.aerolinea}`.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <Pantalla ayuda="vuelo" titulo="Vuelo" sub="Elige el vuelo que quieres ver.">
      <div style={{ maxWidth: 360, marginBottom: 16 }}>
        <input type="search" placeholder="Buscar vuelo o aerolínea" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <Estado cargando={loading} error={error} vacio={!lista.length} tituloVacio="No hay vuelos" textoVacio={<p>Crea uno en la pantalla Vuelos.</p>} reintentar={() => void refresh()}>
        <ul className="cm-ficha cm-vuelos">
          {lista.map((v) => <FilaVuelo key={v.id} v={v} ahora={ahora} anterior={v.fecha !== hoy} onAbrir={() => onElegir(v.id)} />)}
        </ul>
      </Estado>
    </Pantalla>
  );
}

/** El paso con el que se abre: el que pidieron (también con los nombres de antes) o el que toca. */
const PEDIDO: Record<string, PasoId> = { guias: 'manifiesto', tramites: 'dian', avisos: 'clientes' };
function pasoPedido(): PasoId | null {
  const t = parametro('tab');
  return PEDIDO[t] ?? (ORDEN_PASOS as string[]).find((x) => x === t) as PasoId ?? null;
}

const TITULAR: Record<PasoId, string> = {
  prealertas: 'Lo que anunciaron los clientes',
  manifiesto: 'El manifiesto y sus guías',
  llegada: 'La llegada y el descargue',
  diferencias: 'Lo que llegó y lo que no cuadra',
  dian: 'Lo que hay que presentar en la DIAN',
  clientes: 'Avisar a los clientes',
  documentos: 'Los documentos del vuelo',
};

function Detalle({ id, onVolver }: { id: string; onVolver: () => void }) {
  const { data, loading, error, refresh } = useCarga(() => cargar(id), [id], 30_000);
  const acc = useAcciones('vuelos');
  const op = useOperacion();
  const [extra, setExtra] = useState<Prealerta[]>([]);
  const [guiaForm, setGuiaForm] = useState<Guia | 'nueva' | null>(null);
  const [clientes, setClientes] = useState<{ id: string; label: string }[]>([]);
  const [contactos, setContactos] = useState<ClienteContacto[]>([]);
  const [elegido, setElegido] = useState<PasoId | null>(pasoPedido());
  const [leer, setLeer] = useState(false);
  const [relleno, setRelleno] = useState<{ enc: Encabezado; archivo: File | null } | null>(null);
  const [verManifiesto, setVerManifiesto] = useState(false);
  const [editando, setEditando] = useState(false);
  const [demora, setDemora] = useState(false);
  const { rol, nombre } = useRol();
  const puede = puedeEditarDoc(rol);
  const ahora = useAhora(20_000);
  const aseguradoPara = useRef('');
  const panel = useRef<HTMLElement | null>(null);

  useEffect(() => {
    void traerTodo('clientes_facturacion', {}, 1500)
      .then((rows) => {
        setClientes(rows.map((r) => ({ id: r.id, label: T(r.values.nombre) || T(r.values.razon_social) || r.label })));
        setContactos(rows.map(aContacto));
      })
      .catch(() => undefined); // sin clientes no se puede crear una guía: la revisión lo avisa
  }, []);

  const v = data?.vuelo;
  const pdv = useMemo(() => (data && v ? prealertasDe(v, data.prealertas) : []), [data, v]);
  const filas = useMemo(() => (data && v ? cruzarTresVias(pdv, data.guias, v) : []), [data, v, pdv]);
  const listaAero = useMemo(() => (v ? [v] : []), [v]);
  const { aerolineas, aprendidas } = useAerolineas(listaAero);
  const { fallo } = useCruceGuardado(v, data?.guias ?? [], filas, data?.esq, puede && rol !== 'supervisor', refresh);

  // Al abrir el vuelo se aseguran los trámites que falten (idempotente por vuelo + trámite).
  useEffect(() => {
    if (!data || !v || !puede || aseguradoPara.current === v.id) return;
    if (!data.plazos.length || !hayTabla(data.esq, 'tramites_dian')) return;
    aseguradoPara.current = v.id;
    void asegurarTramites(v, data.plazos, data.esq)
      .then((n) => (n ? refresh() : undefined))
      .catch(() => undefined);
  }, [data, v, puede, refresh]);

  // El paso inicial se fija una vez: si algo cambia mientras trabaja, la pantalla no salta sola.
  const papeles = useMemo(() => (data && v ? papelesDe(v, { requeridos: data.requeridos, docs: data.docs, prealertas: pdv, guias: data.guias, tramites: data.tramites }) : []), [data, v, pdv]);
  const r = data && v ? recorridoDe(v, { papeles, prealertas: pdv, guias: data.guias, tramites: data.tramites, avisos: data.avisos, plazos: data.plazos, filas }, ahora) : null;
  const inicial = r ? (r.toca ?? r.pasos.find((p) => p.estado === 'espera')?.id ?? 'manifiesto') : null;
  useEffect(() => {
    if (!elegido && inicial) setElegido(inicial);
  }, [elegido, inicial]);

  if (error && !data) {
    return (
      <Pantalla ayuda="vuelo" titulo="Vuelo" acciones={<Boton onClick={onVolver} icono={<ArrowLeft size={16} />}>Otros vuelos</Boton>}>
        <ErrorCaja mensaje={error} reintentar={() => void refresh()} />
      </Pantalla>
    );
  }
  if (!data || !v || !r) {
    return (
      <Pantalla ayuda="vuelo" titulo="Vuelo">
        <Estado cargando={loading} error={error} vacio tituloVacio="No se encontró el vuelo" textoVacio={<p>Puede que lo hayan borrado o que tu rol no lo vea.</p>}>
          <span />
        </Estado>
      </Pantalla>
    );
  }

  const paso = elegido ?? inicial ?? 'manifiesto';
  const irPaso = (p: PasoId) => {
    setElegido(p);
    requestAnimationFrame(() => panel.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
  };
  const agregar = (p: Prealerta) => {
    setExtra([p]);
    setLeer(true);
    irPaso('manifiesto');
  };
  const accion = async (clave: string, texto: string, confirma?: string) => {
    if (confirma && !(await confirmar(confirma, texto))) return;
    const ok = await op.correr(() => cortex.tables.action('vuelos', v.id, clave), `${v.numero}: ${texto}`);
    if (ok) await refresh();
  };

  const m = fueraDeMargen({ kilosEsp: v.kilosEsp, kilosRec: v.kilosRec, palletsEsp: v.palletsEsp, palletsRec: v.palletsRec, margenKilosPct: v.margenKilos, margenPallets: v.margenPallets });
  const enLista = new Set(data.guias.map((g) => normGuia(g.guia)));
  const idsPre = new Set(data.guias.map((g) => g.prealertaId));
  const yaEsGuia = (p: Prealerta) => idsPre.has(p.id) || enLista.has(normGuia(p.guia));
  const sinLlegar = SIN_LLEGAR.includes(v.estado);
  const tramite = r.tramite;
  const actual = r.pasos.find((p) => p.id === paso);
  const otroToca = r.toca && r.toca !== paso ? r.toca : null;

  const contenido: Record<PasoId, () => ReactNode> = {
    prealertas: () => (
      <>
        {pdv.length ? (
          <ul className="dc-lista dentro">
            {pdv.map((p) => (
              <li key={p.id}>
                <span className="cm-tx">
                  <b>{p.guia}</b>
                  <span>{[p.cliente, p.piezas ? `${num(p.piezas)} piezas` : '', p.kilos ? kg(p.kilos) : ''].filter(Boolean).join(' · ')}</span>
                </span>
                {p.documento[0] ? <a className="oc-btn chico suave" href={p.documento[0].url} target="_blank" rel="noreferrer"><FileText size={15} /> Ver</a> : null}
                {p.estado === 'Duplicada' ? <Chip tono="bad">Duplicada</Chip> : yaEsGuia(p) ? <Chip tono="good">En el manifiesto</Chip> : puede && data.guias.length ? <Boton chico onClick={() => agregar(p)}>Agregar al vuelo</Boton> : <Chip tono="neutral">Anunciada</Chip>}
              </li>
            ))}
          </ul>
        ) : (
          <p className="dc-intro">Nadie ha anunciado carga para {v.numero}. No es obligatorio: puedes seguir con el manifiesto.</p>
        )}
        {puede ? (
          <>
            <div className="oc-btns"><Boton onClick={() => irA('prealertas')} icono={<Plus size={16} />}>Traer prealertas</Boton></div>
            <Pliegue titulo="Buscar una prealerta que quedó en otro lado">
              <BuscarPrealertas onAsociar={agregar} />
            </Pliegue>
          </>
        ) : null}
      </>
    ),
    manifiesto: () => (
      <>
        {puede && (!data.guias.length || leer) ? (
          <ManifiestoInteligente
            vuelo={v}
            existentes={data.guias}
            prealertas={data.prealertas}
            clientes={clientes}
            extra={extra}
            onExtraUsado={() => setExtra([])}
            onListo={async () => {
              setLeer(true); // si alguna guía falló, la revisión sigue abierta con ella
              await refresh();
            }}
            campoArchivo={campoManifiesto(data.esq)}
            onEscaneo={(fields, rows) => setRelleno({ enc: leerEncabezado(fields, rows), archivo: null })}
          />
        ) : null}
        {data.guias.length ? (
          <>
            <div className="oc-btns">
              <Boton tono={leer ? undefined : 'primario'} onClick={() => setVerManifiesto(true)} icono={<FileSpreadsheet size={17} />}>{puede ? 'Editar o imprimir el manifiesto' : 'Ver e imprimir el manifiesto'}</Boton>
              {puede ? <Boton onClick={() => setGuiaForm('nueva')} icono={<Plus size={16} />}>Agregar una guía</Boton> : null}
              {puede ? <Boton tono="suave" onClick={() => setLeer(!leer)} icono={<FileScan size={16} />}>{leer ? 'Cerrar la lectura' : 'Leer otra foto o PDF'}</Boton> : null}
            </div>
            <div className="dc-ancho">
            <Tabla
              columnas={[{ t: 'Guía' }, { t: 'Cliente' }, { t: 'Piezas', n: true }, { t: 'Kilos', n: true }, { t: 'Llegó (kg)', n: true }, { t: 'Va en' }, { t: '' }]}
              pie={
                <tr>
                  <td colSpan={2}>{num(data.guias.length)} {data.guias.length === 1 ? 'guía' : 'guías'}</td>
                  <td className="n">{num(data.guias.reduce((a, g) => a + g.piezasEsp, 0))}</td>
                  <td className="n">{num(data.guias.reduce((a, g) => a + g.kilosEsp, 0), 1)}</td>
                  <td className="n">{data.guias.some((g) => g.kilosRec !== null) ? num(data.guias.reduce((a, g) => a + (g.kilosRec ?? 0), 0), 1) : '—'}</td>
                  <td colSpan={2} />
                </tr>
              }
            >
              {data.guias.map((g) => (
                <tr key={g.id}>
                  <td className="oc-mono"><b>{g.guia}</b>{g.tipo || g.madre ? <div className="oc-sub">{[g.tipo, g.madre ? `madre ${g.madre}` : ''].filter(Boolean).join(' · ')}</div> : null}</td>
                  <td>{g.cliente || <span style={{ color: 'var(--malo)' }}>Falta el cliente</span>}</td>
                  <td className="n">{num(g.piezasEsp)}</td>
                  <td className="n">{num(g.kilosEsp, 1)}</td>
                  <td className="n">{g.kilosRec === null ? '—' : num(g.kilosRec, 1)}{g.novedad ? <div style={{ color: 'var(--malo)', fontSize: 12 }}>{g.novedad}</div> : null}</td>
                  <td>{g.etapa ? <Chip tono={tono(TONO_ETAPA, g.etapa)}>{g.etapa}</Chip> : '—'}</td>
                  <td>{puede ? <Boton chico tono="suave" onClick={() => setGuiaForm(g)} aria-label={`Editar ${g.guia}`} icono={<Pencil size={15} />} /> : null}</td>
                </tr>
              ))}
            </Tabla>
            </div>
            <ul className="dc-lista dentro dc-angosto">
              {data.guias.map((g) => (
                <li key={g.id}>
                  <span className="cm-tx">
                    <b>{g.guia}</b>
                    <span>{g.cliente || 'Falta el cliente'}</span>
                    <span>{num(g.piezasEsp)} piezas · {kg(g.kilosEsp)}{g.kilosRec === null ? '' : ` · llegaron ${kg(g.kilosRec)}`}</span>
                  </span>
                  {puede ? <Boton chico onClick={() => setGuiaForm(g)} icono={<Pencil size={15} />}>Editar</Boton> : null}
                </li>
              ))}
            </ul>
          </>
        ) : puede ? (
          <p className="oc-sub">¿No hay manifiesto todavía y tienes las guías? <button type="button" className="dc-enlace" onClick={() => setVerManifiesto(true)}>Ármalo aquí con el formato de la aerolínea</button>.</p>
        ) : (
          <p className="dc-intro">El documental todavía no ha cargado el manifiesto.</p>
        )}
        <Adjuntos lista={v.manifiestoArchivo} />
      </>
    ),
    llegada: () => (
      <>
        <p className="dc-intro">{sinLlegar ? 'Cuando aterrice, la persona asignada lo empieza desde su celular y aquí se va llenando solo.' : 'Esto lo va anotando el operario desde su celular. Si se le pasó algo, complétalo aquí.'}</p>
        {sinLlegar ? (
          <div className="oc-btns">
            {acc.tiene('llego') ? <Boton tono="primario" disabled={op.ocupado} onClick={() => void accion('llego', 'Llegó', `¿Confirmas que ${v.numero} aterrizó? ${v.asignados ? `Se avisa a ${v.asignados}.` : 'No tiene a nadie asignado: se avisa al supervisor.'}`)} icono={<PlaneLanding size={17} />}>Ya llegó</Boton> : null}
            {acc.tiene('en_camino') && v.estado !== 'En camino' ? <Boton disabled={op.ocupado} onClick={() => void accion('en_camino', 'En camino')}>Viene en camino</Boton> : null}
            {acc.tiene('demorado') && v.estado !== 'Demorado' ? <Boton disabled={op.ocupado} onClick={() => setDemora(true)}>Se demoró</Boton> : null}
          </div>
        ) : null}
        <dl className="dc-hechos">
          <div className={v.llegadaHora && !sinLlegar ? 'ok' : ''}><dt>Aterrizó</dt><dd>{sinLlegar ? `Estimado ${hhmm(v.horaActual) || 'sin hora'}` : hhmm(v.llegadaHora) || 'Sí, sin hora'}</dd></div>
          <div className={v.atendidoPor ? 'ok' : ''}><dt>Lo atiende</dt><dd>{v.atendidoPor ? `${v.atendidoPor}, ${hhmm(v.tomadoHora)}` : v.asignados ? `${v.asignados}, sin empezar` : 'Sin asignar'}</dd></div>
          <div className={v.finDescargueHora ? 'ok' : ''}><dt>Terminó el descargue</dt><dd>{sinLlegar ? '—' : <FinDescargue vuelo={v} plazos={data.plazos} esq={data.esq} puede={puede} onCambio={refresh} />}</dd></div>
          <div className={v.kilosRec !== null ? 'ok' : ''}><dt>Contaron</dt><dd>{v.kilosRec === null ? '—' : <>{[kg(v.kilosRec), v.palletsRec === null ? '' : `${num(v.palletsRec)} pallets`].filter(Boolean).join(' · ')} {m.kilos || m.pallets ? <Chip tono="bad">Fuera del margen</Chip> : null}</>}</dd></div>
        </dl>
      </>
    ),
    diferencias: () => <PasoDiferencias vuelo={v} guias={data.guias} filas={filas} esq={data.esq} puede={puede} falloGuardado={fallo} onCambio={refresh} onGuia={setGuiaForm} onAgregar={agregar} />,
    dian: () => <TabTramites vuelo={v} tramites={data.tramites} plazos={data.plazos} guias={data.guias} filas={filas} esq={data.esq} puede={puede} nombre={nombre} onCambio={refresh} onConfirmar={() => irPaso('diferencias')} />,
    clientes: () => <TabAvisos vuelo={v} filas={filas} avisos={data.avisos} contactos={contactos} esq={data.esq} puede={puede} nombre={nombre} onCambio={refresh} />,
    documentos: () => (
      <PasoDocumentos
        papeles={papeles}
        carpeta={carpetaDe(v, data.docs)}
        guias={data.guias}
        ctx={{
          vuelo: v,
          esq: data.esq,
          puede,
          nombre,
          onCambio: refresh,
          // El manifiesto se guarda y, de paso, completa los datos del vuelo.
          onManifiesto: async (f) => {
            const x = await escanearManifiesto(f);
            setRelleno({ enc: x.enc, archivo: x.archivo });
          },
        }}
      />
    ),
  };

  return (
    <Pantalla ayuda="vuelo"
      titulo={v.numero}
      sub={
        <span className="dc-sub">
          {[v.aerolinea, `${v.origen || '—'} → ${v.destino || 'BOG'}`, fechaCorta(v.fecha), v.posicion ? `Posición ${v.posicion}` : ''].filter(Boolean).join(' · ')}
          <Chip tono={tono(TONO_VUELO, v.estado)} vivo={ES_VIVO.has(v.estado)}>{v.estado}</Chip>
          {tramite && semaforo(tramite, ahora).vencido ? <Chip tono="bad">DIAN vencida</Chip> : null}
        </span>
      }
      acciones={
        <>
          {puede ? <Boton onClick={() => setEditando(true)} icono={<Pencil size={15} />}>Editar</Boton> : null}
          <Boton onClick={onVolver} icono={<ArrowLeft size={16} />}>Otros vuelos</Boton>
        </>
      }
    >
      {op.error ? <ErrorCaja mensaje={op.error} /> : null}
      {error ? <ErrorCaja mensaje={`No se pudo actualizar: ${error}`} reintentar={() => void refresh()} /> : null}

      <ol className="dc-riel" aria-label="Pasos del vuelo">
        {r.pasos.map((p, i) => (
          <li key={p.id}>
            <button type="button" className={`${p.estado} ${p.id === r.toca ? 'sigue' : ''}`} aria-current={p.id === paso ? 'step' : undefined} onClick={() => irPaso(p.id)}>
              <i>{p.estado === 'hecho' ? <Check size={15} aria-label="Listo" /> : i + 1}</i>
              <b>{p.id === 'documentos' ? <>Doc<span className="dc-largo">umento</span>s</> : p.titulo}</b>
              <small>{p.frase}</small>
            </button>
          </li>
        ))}
      </ol>

      <section className="cm-ficha dc-paso" ref={panel} aria-label={actual?.titulo}>
        <header>
          <h2>{TITULAR[paso]}</h2>
          {actual ? <p className={actual.estado}>{actual.frase}</p> : null}
        </header>
        {contenido[paso]()}
        {puede ? (
          <footer>
            {otroToca ? (
              <>
                <span>Sigue: {r.frase.toLowerCase().startsWith('falta') || r.frase.startsWith('Hay') ? r.frase.charAt(0).toLowerCase() + r.frase.slice(1) : r.frase}</span>
                <Boton tono={actual?.estado === 'toca' ? undefined : 'primario'} onClick={() => irPaso(otroToca)} icono={<ArrowRight size={16} />}>{r.accion}</Boton>
              </>
            ) : r.toca ? null : (
              <>
                <span>{r.terminado ? 'Este vuelo está listo. No falta nada.' : `Por ahora no te toca nada. ${marchaDe(v, ahora).frase}.`}</span>
                <Boton onClick={() => irA('bandeja')} icono={<ArrowRight size={16} />}>Ir a mi bandeja</Boton>
              </>
            )}
          </footer>
        ) : null}
      </section>

      <Titulo>Más de este vuelo</Titulo>
      <Pliegue titulo="Cómo fue en plataforma" icono={<Gauge size={18} />} nota="Esperado y recibido, tiempos, atención y equipos">
        <TarjetaEmbarque v={v} />
        <div style={{ margin: '16px 0' }}><Etapas estado={v.estado} /></div>
      <div className="oc-sec oc-grid oc-g2">
        <Tarjeta titulo="Esperado y recibido">
          <div className="oc-form">
            <Medidor titulo="Kilos" esperado={v.kilosEsp} real={v.kilosRec} margen={(v.kilosEsp * v.margenKilos) / 100} formato={(n) => kg(n)} />
            <Medidor titulo="Pallets" esperado={v.palletsEsp} real={v.palletsRec} margen={v.margenPallets} formato={(n) => num(n)} />
            <dl className="oc-pares">
              <dt>Piezas</dt>
              <dd>
                {num(v.piezasEsp)} esperadas · {v.piezasRec === null ? 'sin registrar' : `${num(v.piezasRec)} recibidas`}
              </dd>
              <dt>Margen</dt>
              <dd>
                {num(v.margenKilos, 1)} % en kilos · {num(v.margenPallets)} pallets
              </dd>
              {m.kilos || m.pallets ? (
                <>
                  <dt>Alerta</dt>
                  <dd className="oc-dif bad">Diferencia fuera del margen</dd>
                </>
              ) : null}
            </dl>
          </div>
        </Tarjeta>

        <Tarjeta titulo="Tiempos y atención">
          <dl className="oc-pares">
            <dt>Aterrizó</dt>
            <dd>{hhmm(v.llegadaHora) || '—'}</dd>
            <dt>Empezó la atención</dt>
            <dd>{v.atendidoPor ? `${hhmm(v.tomadoHora)} · ${v.atendidoPor}` : '—'}</dd>
            <dt>Espera hasta empezar</dt>
            <dd>{minTxt(v.minToma)}</dd>
            <dt>Atención</dt>
            <dd>{minTxt(v.minAtencion)}</dd>
            <dt>Total</dt>
            <dd>{minTxt(v.minTotal)}</dd>
            <dt>Zona al empezar</dt>
            <dd>
              {v.zonaToma || '—'} {v.fueraZonaToma === 'Sí' ? <Chip tono="bad">Fuera de zona</Chip> : null}
            </dd>
          </dl>
          {v.observaciones ? <p className="oc-sub" style={{ marginTop: 10 }}>{v.observaciones}</p> : null}
        </Tarjeta>
      </div>

      <div className="oc-sec">
        <h3 style={{ margin: '0 0 10px' }}>Atención y equipos</h3>
        {!data.atenciones.length ? (
          <Tarjeta><p className="oc-sub">Este vuelo todavía no tiene atención. Se crea sola cuando la persona asignada lo empieza.</p></Tarjeta>
        ) : (
          data.atenciones.map((a) => {
            const eq = data.equipos.filter((e) => e.atencionId === a.id);
            return (
              <Tarjeta key={a.id} titulo={`${a.operario || 'Sin operario'} · ${fechaCorta(a.fecha)}`} derecha={<Chip tono={tono(TONO_ATENCION, a.estado)} vivo={ES_VIVO.has(a.estado)}>{a.estado}</Chip>}>
                <dl className="oc-pares">
                  <dt>Horario</dt><dd>{hhmm(a.horaInicio) || '—'} → {hhmm(a.horaFin) || '—'}</dd>
                  <dt>Kilos</dt><dd>{a.kilosRec === null ? 'sin registrar' : `${kg(a.kilosRec)} (dif. ${a.difKilos === null ? '—' : kg(a.difKilos)})`}</dd>
                  <dt>Pallets</dt><dd>{a.palletsRec === null ? 'sin registrar' : `${num(a.palletsRec)} (dif. ${a.difPallets ?? '—'})`}</dd>
                  <dt>Margen</dt><dd>{a.fueraDeMargen ? <Chip tono="bad">Fuera de margen</Chip> : <Chip tono="good">Dentro</Chip>} {a.fueraDeZona ? <Chip tono="bad">Fuera de zona</Chip> : null}</dd>
                  <dt>Costo de equipos</dt><dd>{cop(a.costoEquipos || eq.reduce((t, e) => t + (e.costoCop || e.porPagar), 0))}</dd>
                </dl>
                {a.novedades ? <p style={{ margin: '10px 0' }}>{a.novedades}</p> : null}
                {a.notaCorreccion ? <div className="oc-aviso" style={{ margin: '10px 0' }}>Corrección pedida: {a.notaCorreccion}</div> : null}
                <Adjuntos lista={a.fotos} />
                {eq.length ? (
                  <div style={{ marginTop: 12 }}>
                    <Tabla columnas={[{ t: 'Equipo' }, { t: 'Cant.', n: true }, { t: 'Tarifa', n: true }, { t: 'Por pagar', n: true }, { t: 'Foto' }]}>
                      {eq.map((e) => (
                        <tr key={e.id}>
                          <td>{e.equipo}<div className="oc-sub">{e.proveedor}</div></td>
                          <td className="n">{num(e.cantidad)}</td>
                          <td className="n">{dinero(e.tarifa, e.moneda)}</td>
                          <td className="n">{cop(e.porPagar || e.costoCop)}</td>
                          <td><Adjuntos lista={e.foto} /></td>
                        </tr>
                      ))}
                    </Tabla>
                  </div>
                ) : null}
              </Tarjeta>
            );
          })
        )}
      </div>
      </Pliegue>
      <Pliegue titulo="Eventos y línea de tiempo" icono={<History size={18} />} nota={data.eventos.length ? `${num(data.eventos.length)} ${data.eventos.length === 1 ? 'evento' : 'eventos'}` : 'Sin eventos'}>
        <div className="oc-grid oc-g2">
        <Tarjeta titulo="Eventos">
          {!data.eventos.length ? (
            <p className="oc-sub">Sin eventos registrados.</p>
          ) : (
            <ul className="oc-lista">
              {data.eventos.map((e) => (
                <li key={e.id} className={`oc-item ${e.critico ? 'bad' : ''}`}>
                  <div className="oc-item-top">
                    <b>{e.tipo}</b>
                    <Chip tono={tono(TONO_EVENTO, e.estado)}>{e.estado}</Chip>
                  </div>
                  <p>{e.descripcion}</p>
                  <div className="oc-meta"><span>{hhmm(e.hora)}</span><span>{e.operario}</span>{e.costo ? <span>{cop(e.costo)}</span> : null}</div>
                  <Adjuntos lista={e.fotos} />
                </li>
              ))}
            </ul>
          )}
          <div style={{ marginTop: 12 }}>
            <Boton chico onClick={() => irA('eventos', { vuelo: v.id })}>Registrar evento</Boton>
          </div>
        </Tarjeta>
        <Tarjeta titulo="Qué ha pasado">
          <LineaVuelo v={v} atenciones={data.atenciones} eventos={data.eventos} />
        </Tarjeta>
        </div>
      </Pliegue>

      {editando ? (
        <FormVuelo
          vuelo={v}
          aerolineas={aerolineas}
          aprendidas={aprendidas}
          onCerrar={() => setEditando(false)}
          onGuardado={async () => {
            setEditando(false);
            await refresh();
          }}
        />
      ) : null}
      {demora ? (
        <Hoja titulo={`${v.numero} se demoró`} onCerrar={() => setDemora(false)}>
          <Demora
            vuelo={v}
            onListo={async () => {
              setDemora(false);
              await refresh();
            }}
          />
        </Hoja>
      ) : null}

      {verManifiesto ? (
        <ManifiestoNuevo
          vuelo={v}
          vuelos={[v]}
          esq={data.esq}
          soloLectura={!puede}
          onCerrar={() => {
            setVerManifiesto(false);
            void refresh();
          }}
        />
      ) : null}

      {relleno ? (
        <RellenarVuelo
          vuelo={v}
          enc={relleno.enc}
          esq={data.esq}
          archivo={relleno.archivo}
          onCerrar={() => setRelleno(null)}
          onListo={async () => {
            setRelleno(null);
            await refresh();
          }}
        />
      ) : null}

      {guiaForm ? (
        <FormGuia
          guia={guiaForm === 'nueva' ? null : guiaForm}
          vuelo={v}
          clientes={clientes}
          onCerrar={() => setGuiaForm(null)}
          onGuardado={async () => {
            setGuiaForm(null);
            await refresh();
          }}
        />
      ) : null}
    </Pantalla>
  );
}

function BuscarPrealertas({ onAsociar }: { onAsociar: (p: Prealerta) => void }) {
  const [q, setQ] = useState('');
  const [res, setRes] = useState<Prealerta[] | null>(null);
  const op = useOperacion();
  const buscar = () =>
    void op.correr(async () => {
      if (!q.trim()) return;
      const r = await cortex.tables.query('prealertas', { search: q.trim(), limit: 20 });
      setRes(r.rows.map(aPrealerta));
    });
  return (
    <div style={{ marginTop: 16 }}>
      <Campo etiqueta="Buscar otra prealerta por guía o cliente">
        <div style={{ display: 'flex', gap: 8 }}>
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && buscar()} placeholder="Número de guía" />
          <Boton onClick={buscar} disabled={op.ocupado} icono={<Search size={16} />}>Buscar</Boton>
        </div>
      </Campo>
      {op.error ? <ErrorCaja mensaje={op.error} /> : null}
      {res && !res.length ? <p className="oc-sub" style={{ marginTop: 8 }}>No hay prealertas con ese texto.</p> : null}
      {res?.length ? (
        <ul className="oc-lista" style={{ marginTop: 10 }}>
          {res.map((p) => (
            <li key={p.id} className="oc-item-top">
              <span><b className="oc-mono">{p.guia}</b> <span className="oc-sub">{[p.cliente, p.numeroVuelo, p.kilos ? kg(p.kilos) : ''].filter(Boolean).join(' · ')}</span></span>
              <Boton chico onClick={() => onAsociar(p)}>Asociar a este vuelo</Boton>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function FormGuia({
  guia,
  vuelo,
  clientes,
  onCerrar,
  onGuardado,
}: {
  guia: Guia | null;
  vuelo: Vuelo;
  clientes: { id: string; label: string }[];
  onCerrar: () => void;
  onGuardado: () => void | Promise<void>;
}) {
  const [f, setF] = useState({
    guia: guia?.guia ?? '',
    tipo: guia?.tipo ?? '',
    madre: guia?.madre ?? '',
    cliente: guia?.cliente ?? '',
    parciales: guia?.parciales ?? '',
    piezas: guia ? String(guia.piezasEsp || '') : '',
    kilos: guia ? String(guia.kilosEsp || '') : '',
    pallets: guia ? String(guia.palletsEsp || '') : '',
    piezasRec: guia?.piezasRec != null ? String(guia.piezasRec) : '',
    kilosRec: guia?.kilosRec != null ? String(guia.kilosRec) : '',
    palletsRec: guia?.palletsRec != null ? String(guia.palletsRec) : '',
    novedad: guia?.novedad ?? '',
  });
  const set = (k: keyof typeof f) => (v: string) => setF((p) => ({ ...p, [k]: v }));
  const op = useOperacion();
  const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
  const clienteId = clientes.find((c) => norm(c.label) === norm(f.cliente))?.id ?? (guia && norm(guia.cliente) === norm(f.cliente) ? guia.clienteId : '');

  const guardar = async () => {
    const num_ = (s: string) => (hay(s) && s !== '' ? N(s) : undefined);
    const val: Record<string, unknown> = {
      guia: f.guia.trim().toUpperCase(),
      tipo_guia: f.tipo || undefined,
      guia_madre: f.madre.trim() || undefined,
      parciales: f.parciales || undefined,
      piezas_esperadas: num_(f.piezas),
      kilos_esperados: num_(f.kilos),
      pallets_esperados: num_(f.pallets),
      piezas_recibidas: num_(f.piezasRec),
      kilos_recibidos: num_(f.kilosRec),
      pallets_recibidos: num_(f.palletsRec),
      novedad_guia: f.novedad.trim() || undefined,
    };
    if (clienteId) val.cliente = clienteId;
    const limpio = Object.fromEntries(Object.entries(val).filter(([, x]) => x !== undefined));
    const ok = await op.correr(async () => {
      if (guia) {
        // Solo lo que cambió: así un rol que no puede tocar lo esperado puede guardar lo recibido.
        const antes: Record<string, unknown> = {
          guia: guia.guia, tipo_guia: guia.tipo || undefined, guia_madre: guia.madre || undefined, parciales: guia.parciales || undefined,
          piezas_esperadas: guia.piezasEsp || undefined, kilos_esperados: guia.kilosEsp || undefined, pallets_esperados: guia.palletsEsp || undefined,
          piezas_recibidas: guia.piezasRec ?? undefined, kilos_recibidos: guia.kilosRec ?? undefined, pallets_recibidos: guia.palletsRec ?? undefined,
          novedad_guia: guia.novedad || undefined, cliente: guia.clienteId,
        };
        const cambios = Object.fromEntries(Object.entries(limpio).filter(([k, x]) => antes[k] !== x));
        if (!Object.keys(cambios).length) return;
        await cortex.tables.update('prefacturacion', guia.id, cambios);
      } else {
        if (!clienteId) throw new Error('Elige un cliente de la lista.');
        await cortex.tables.insert('prefacturacion', { ...limpio, vuelo: vuelo.id });
      }
    }, guia ? 'Guía actualizada.' : 'Guía agregada al vuelo.');
    if (ok) await onGuardado();
  };

  return (
    <Hoja titulo={guia ? `Guía ${guia.guia}` : 'Agregar guía'} onCerrar={onCerrar}>
      <div className="oc-form">
        <Campo etiqueta="Número de guía">
          <input type="text" value={f.guia} onChange={(e) => set('guia')(e.target.value)} />
        </Campo>
        <div className="oc-fila2">
          <Campo etiqueta="Tipo de guía">
            <select value={f.tipo} onChange={(e) => set('tipo')(e.target.value)}>
              <option value="">—</option>
              {TIPOS_GUIA.map((t) => <option key={t}>{t}</option>)}
            </select>
          </Campo>
          <Campo etiqueta="Guía madre">
            <input type="text" value={f.madre} onChange={(e) => set('madre')(e.target.value)} />
          </Campo>
        </div>
        <div className="oc-fila2">
          <Campo etiqueta="Cliente" ayuda={f.cliente && !clienteId ? 'Elige un cliente de la lista.' : undefined}>
            <input type="text" list="oc-clientes-f" value={f.cliente} onChange={(e) => set('cliente')(e.target.value)} />
            <datalist id="oc-clientes-f">{clientes.map((c) => <option key={c.id} value={c.label} />)}</datalist>
          </Campo>
          <Campo etiqueta="Parcial">
            <select value={f.parciales} onChange={(e) => set('parciales')(e.target.value)}>
              <option value="">—</option>
              {PARCIALES.map((t) => <option key={t}>{t}</option>)}
            </select>
          </Campo>
        </div>
        <h3>Esperado</h3>
        <div className="oc-fila3">
          <Campo etiqueta="Piezas"><Numero valor={f.piezas} onChange={set('piezas')} /></Campo>
          <Campo etiqueta="Kilos"><Numero valor={f.kilos} onChange={set('kilos')} /></Campo>
          <Campo etiqueta="Pallets"><Numero valor={f.pallets} onChange={set('pallets')} /></Campo>
        </div>
        {guia ? (
          <>
            <h3>Recibido</h3>
            <div className="oc-fila3">
              <Campo etiqueta="Piezas"><Numero valor={f.piezasRec} onChange={set('piezasRec')} /></Campo>
              <Campo etiqueta="Kilos"><Numero valor={f.kilosRec} onChange={set('kilosRec')} /></Campo>
              <Campo etiqueta="Pallets"><Numero valor={f.palletsRec} onChange={set('palletsRec')} /></Campo>
            </div>
            <Campo etiqueta="Novedad de la guía">
              <input type="text" value={f.novedad} onChange={(e) => set('novedad')(e.target.value)} />
            </Campo>
          </>
        ) : null}
        {op.error ? <ErrorCaja mensaje={op.error} /> : null}
        <Boton tono="primario" disabled={op.ocupado || !f.guia.trim()} onClick={() => void guardar()}>
          {op.ocupado ? 'Guardando…' : 'Guardar'}
        </Boton>
      </div>
    </Hoja>
  );
}
