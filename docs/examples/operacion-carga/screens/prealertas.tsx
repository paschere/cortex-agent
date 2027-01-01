import { useMemo, useState } from 'react';
import type { DragEvent } from 'react';
import { cortex } from '@cortex/app-sdk';
import { ClipboardPaste, Copy, FileScan, Link2, PencilLine, Plane, PlaneLanding, Plus, Search, Trash2, UploadCloud } from 'lucide-react';
import { MAX_ESCANEO, reducirImagen } from '../lib/archivos';
import { aPrealerta, cargarVuelos, traerTodo, useCarga, useOpciones, useRol } from '../lib/datos';
import type { Prealerta, Vuelo } from '../lib/datos';
import { fechaCorta, kg, num, N } from '../lib/formato';
import { desdeTexto, leer, normGuia, normNombre, normVuelo, sinMiles } from '../lib/manifiesto';
import { fechaIso } from '../lib/encabezado';
import { aerolineaDe } from '../lib/aerolineas';
import { CANALES_PREALERTA, faltantesDe, hayCampo, leerEsquema, puedeEditarDoc, soloExistentes, hace } from '../lib/documental';
import { FaltaAplicar } from '../lib/PiezasDoc';
import { PrealertaManual } from '../lib/PrealertaManual';
import type { DatosManual } from '../lib/PrealertaManual';
import { parametro } from '../lib/ruta';
import { Filtros, Piden, Titulo } from '../lib/Calma';
import { Boton, Campo, Chip, ErrorCaja, Estado, Hoja, Pantalla, SelectorArchivo, avisar, mensajeDe, useOperacion } from '../lib/ui';
import { useGuardado } from '../lib/guardado';

/**
 * PREALERTAS — la entrada del documental. Escribirla a mano, soltar fotos o PDF, o pegar un correo: se leen
 * las guías, se revisan y recién ahí se crean, enlazadas a su vuelo. Las que anuncian un vuelo que
 * todavía no existe se agrupan: un toque crea el vuelo y las une todas.
 */

interface Borrador {
  k: string;
  incluir: boolean;
  guia: string;
  cliente: string;
  numeroVuelo: string;
  aerolinea: string;
  origen: string;
  fecha: string;
  piezas: string;
  kilos: string;
  canal: string;
  duplicada: boolean;
  descripcion?: string;
  vueloId: string;
  fuente: string;
  archivo: File | null;
}

const A = {
  guia: ['guia', 'guía', 'awb', 'hawb', 'mawb', 'numero_guia', 'numero de guia', 'waybill', 'documento'],
  cliente: ['cliente', 'consignatario', 'consignee', 'destinatario', 'importador', 'shipper'],
  vuelo: ['numero_vuelo', 'vuelo', 'flight', 'flight_number', 'numero de vuelo'],
  aerolinea: ['aerolinea', 'airline', 'carrier'],
  origen: ['origen', 'origin', 'procedencia'],
  fecha: ['fecha_estimada', 'fecha', 'date', 'eta', 'fecha de llegada'],
  piezas: ['piezas', 'pieces', 'pcs', 'bultos'],
  kilos: ['kilos', 'kg', 'peso', 'weight', 'gross_weight'],
};

let SEQ = 0;
const nuevaClave = () => `b${Date.now().toString(36)}${SEQ++}`;

/** Lo que más pide acción va primero. */
const PRIORIDAD = (p: Prealerta): number => (p.estado === 'Duplicada' ? 5 : p.estadoCruce === 'Diferencia' ? 0 : p.estadoCruce === 'Faltante' || p.estadoCruce === 'Sobrante' ? 1 : p.estadoCruce === 'Sin vuelo' || !p.vueloId ? 2 : p.estadoCruce === 'En vuelo' ? 3 : 4);

/** En qué va una prealerta, en palabras de todos los días. */
const EN_QUE_VA = (p: Prealerta): [string, 'good' | 'warn' | 'bad' | 'info' | 'neutral'] =>
  p.estado === 'Duplicada' ? ['Duplicada', 'neutral'] : p.estadoCruce === 'Diferencia' ? ['No cuadra', 'bad'] : p.estadoCruce === 'Faltante' ? ['No vino en el vuelo', 'bad'] : p.estadoCruce === 'Coincide' ? ['Cuadra', 'good'] : p.vueloId ? ['En un vuelo', 'info'] : ['Sin vuelo', 'warn'];

type Filtro = 'todas' | 'Sin vuelo' | 'En vuelo' | 'problema' | 'Coincide' | 'duplicadas';
const ES: Record<Filtro, (p: Prealerta) => boolean> = {
  todas: () => true,
  'Sin vuelo': (p) => p.estado !== 'Duplicada' && !p.vueloId && (!p.estadoCruce || p.estadoCruce === 'Sin vuelo'),
  'En vuelo': (p) => p.estado !== 'Duplicada' && !!p.vueloId && (!p.estadoCruce || ['En vuelo', 'Sin vuelo'].includes(p.estadoCruce)),
  problema: (p) => p.estado !== 'Duplicada' && ['Diferencia', 'Faltante', 'Sobrante'].includes(p.estadoCruce),
  Coincide: (p) => p.estadoCruce === 'Coincide',
  duplicadas: (p) => p.estado === 'Duplicada',
};
const esFiltro = (x: string): x is Filtro => x in ES;

const irA = (screen: string, prefill?: Record<string, string | number>) => void cortex.nav.go({ screen, prefill }).catch(() => undefined);

interface Datos {
  pre: Prealerta[];
  vuelos: Vuelo[];
  esq: Awaited<ReturnType<typeof leerEsquema>>;
}

async function cargar(): Promise<Datos> {
  const [esq, filas, vuelos] = await Promise.all([leerEsquema(), traerTodo('prealertas', { order: { field: 'created_at', dir: 'desc' } }, 800), cargarVuelos(300)]);
  return { esq, pre: filas.map(aPrealerta), vuelos };
}

/** El vuelo que corresponde a un número y fecha (si la fecha viene, debe coincidir). */
function buscarVuelo(vuelos: Vuelo[], numero: string, fecha: string): Vuelo | null {
  const n = normVuelo(numero);
  if (!n) return null;
  return vuelos.find((v) => normVuelo(v.numero) === n && (!fecha || v.fecha === fecha)) ?? null;
}

export default function Prealertas() {
  const { rol } = useRol();
  const { data, loading, error, refresh } = useCarga(cargar, [], 60_000);
  const [borradores, setBorradores] = useState<Borrador[]>([]);
  const [leyendo, setLeyendo] = useState('');
  const [errorLectura, setErrorLectura] = useState<string | null>(null);
  const [texto, setTexto] = useState('');
  const [canalTexto, setCanalTexto] = useState<string>('Correo');
  const [filtroG, setFiltroG] = useGuardado<string>('prealertas-filtro', 'todas');
  const [filtroU, setFiltroU] = useState<string>(parametro('estado'));
  const pedido = filtroU || filtroG;
  const filtro: Filtro = esFiltro(pedido) ? pedido : 'todas';
  const setFiltro = (v: Filtro) => {
    setFiltroU(v);
    setFiltroG(v);
  };
  const [pegando, setPegando] = useState(false);
  const [aMano, setAMano] = useState(false);
  // Por dónde avisan cuando alguien la escribe: los demás canales llegan solos.
  const canalesMano = useOpciones('prealertas', 'canal', CANALES_PREALERTA).filter((c) => ['Correo', 'WhatsApp', 'Llamada'].includes(c));
  const [ver, setVer] = useState(40);
  const [q, setQ] = useState('');
  const [enlazar, setEnlazar] = useState<Prealerta | null>(null);
  const [arrastrando, setArrastrando] = useState(false);
  const op = useOperacion();
  const lista = data?.pre ?? [];
  const vuelos = data?.vuelos ?? [];
  const esq = data?.esq;
  const puede = puedeEditarDoc(rol);
  const [progreso, setProgreso] = useState('');

  const faltan = esq ? faltantesDe(esq, { prealertas: ['vuelo', 'estado_cruce', 'guia_normalizada', 'documento', 'canal'] }) : [];

  const existentes = useMemo(() => {
    const s = new Set<string>();
    for (const p of lista) if (p.estado !== 'Duplicada') s.add(normGuia(p.guia));
    return s;
  }, [lista]);

  /** Convierte lo leído (renglones o encabezado) en borradores revisables. */
  const aBorradores = (rows: Record<string, string | number>[], base: { canal: string; fuente: string; archivo: File | null }): Borrador[] => {
    const out: Borrador[] = [];
    for (const r of rows) {
      const guia = leer(r, A.guia).toUpperCase().replace(/\s+/g, '');
      if (!guia) continue;
      const numero = leer(r, A.vuelo).toUpperCase().replace(/\s+/g, '');
      const fecha = fechaIso(leer(r, A.fecha));
      const v = buscarVuelo(vuelos, numero, fecha);
      out.push({
        k: nuevaClave(),
        incluir: true,
        guia,
        cliente: leer(r, A.cliente),
        numeroVuelo: numero || v?.numero || '',
        aerolinea: leer(r, A.aerolinea) || v?.aerolinea || '',
        origen: leer(r, A.origen) || v?.origen || '',
        fecha: fecha || v?.fecha || '',
        piezas: leer(r, A.piezas),
        kilos: leer(r, A.kilos),
        canal: base.canal,
        duplicada: false,
        vueloId: v?.id ?? '',
        fuente: base.fuente,
        archivo: base.archivo,
      });
    }
    return out;
  };

  /** Marca duplicadas: ya existe como prealerta o se repite entre los borradores. */
  const conDuplicadas = (bs: Borrador[]): Borrador[] => {
    const vistos = new Set<string>();
    return bs.map((b) => {
      const k = normGuia(b.guia);
      const repetida = !!k && (existentes.has(k) || vistos.has(k));
      if (k) vistos.add(k);
      return repetida ? { ...b, duplicada: true } : b;
    });
  };

  const leerArchivos = async (files: File[]) => {
    if (!puede) return;
    setErrorLectura(null);
    const nuevos: Borrador[] = [];
    const fallos: string[] = [];
    let i = 0;
    for (const f of files) {
      i += 1;
      setLeyendo(`Leyendo ${f.name} (${i} de ${files.length})…`);
      try {
        const listo = await reducirImagen(f);
        if (listo.size > MAX_ESCANEO) throw new Error('pesa más de 4 MB');
        let r = await cortex.docs.scan(listo, { kind: 'general', rows: true });
        let rows = r.rows.length ? r.rows : [r.fields];
        let bs = aBorradores(rows, { canal: 'Escaneo', fuente: f.name, archivo: listo });
        if (!bs.length) {
          r = await cortex.docs.scan(listo, { kind: 'guia' });
          rows = r.rows.length ? r.rows : [r.fields];
          bs = aBorradores(rows, { canal: 'Escaneo', fuente: f.name, archivo: listo });
        }
        if (!bs.length) fallos.push(`${f.name}: no se encontró ninguna guía`);
        nuevos.push(...bs);
      } catch (e) {
        fallos.push(`${f.name}: ${mensajeDe(e)}`);
      }
    }
    setLeyendo('');
    if (fallos.length) setErrorLectura(fallos.join(' · '));
    setBorradores((p) => conDuplicadas([...p, ...nuevos]));
  };

  const leerTexto = async () => {
    if (!texto.trim() || !puede) return;
    setErrorLectura(null);
    setLeyendo('Leyendo el texto…');
    let rows: Record<string, string | number>[] = [];
    try {
      const resp = await cortex.ai.ask(
        'Del siguiente texto (un correo o mensaje de prealerta de carga aérea) extrae TODAS las guías aéreas. Responde SOLO un arreglo JSON, sin comentarios, donde cada elemento tenga las claves: guia, cliente, numero_vuelo, aerolinea, origen, fecha (AAAA-MM-DD), piezas, kilos. Usa "" si un dato no aparece. No inventes guías.',
        { texto: texto.slice(0, 12_000) },
      );
      const i = resp.indexOf('[');
      const j = resp.lastIndexOf(']');
      const arr = JSON.parse(resp.slice(i, j + 1)) as unknown;
      if (Array.isArray(arr)) rows = arr.filter((x): x is Record<string, string | number> => !!x && typeof x === 'object');
    } catch {
      rows = desdeTexto(texto);
    }
    let bs = aBorradores(rows, { canal: canalTexto, fuente: 'Texto pegado', archivo: null });
    if (!bs.length) bs = aBorradores(desdeTexto(texto), { canal: canalTexto, fuente: 'Texto pegado', archivo: null });
    setLeyendo('');
    if (!bs.length) {
      setErrorLectura('No se reconoció ninguna guía en el texto. Escribe una por línea: guía, piezas y kilos.');
      return;
    }
    setBorradores((p) => conDuplicadas([...p, ...bs]));
    setTexto('');
  };

  const cambiar = (k: string, c: Partial<Borrador>) =>
    setBorradores((p) =>
      p.map((b) => {
        if (b.k !== k) return b;
        const n = { ...b, ...c };
        if ('numeroVuelo' in c || 'fecha' in c) {
          const v = buscarVuelo(vuelos, n.numeroVuelo, n.fecha);
          n.vueloId = v?.id ?? '';
        }
        return n;
      }),
    );

  const clientes = useMemo(() => [...new Set(lista.map((p) => p.cliente).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [lista]);

  /** Guarda una. Si el documento no sube, la prealerta queda igual y se dice. */
  const insertar = async (e: Awaited<ReturnType<typeof leerEsquema>>, b: Omit<Borrador, 'k' | 'incluir' | 'fuente'>): Promise<string> => {
    const v = b.vueloId ? vuelos.find((x) => x.id === b.vueloId) : undefined;
    const fila = await cortex.tables.insert(
      'prealertas',
      soloExistentes(e, 'prealertas', {
        guia: b.guia.trim(),
        cliente: b.cliente.trim() || undefined,
        numero_vuelo: b.numeroVuelo.trim() || undefined,
        aerolinea: b.aerolinea.trim() || undefined,
        origen: b.origen.trim() || undefined,
        fecha_estimada: b.fecha || undefined,
        piezas: b.piezas ? N(b.piezas) : undefined,
        kilos: b.kilos ? N(sinMiles(b.kilos)) : undefined,
        descripcion_carga: b.descripcion?.trim() || undefined,
        estado: b.duplicada ? 'Duplicada' : undefined,
        canal: b.canal || undefined,
        guia_normalizada: normGuia(b.guia),
        vuelo: v?.id,
        estado_cruce: v ? 'En vuelo' : 'Sin vuelo',
      }),
    );
    if (!b.archivo || !hayCampo(e, 'prealertas', 'documento')) return '';
    try {
      await cortex.files.upload(b.archivo, { table: 'prealertas', id: fila.id, field: 'documento', name: b.archivo.name });
      return '';
    } catch (err) {
      return mensajeDe(err);
    }
  };

  const guardarAMano = async (d: DatosManual) => {
    if (!esq) throw new Error('Espera un momento y vuelve a intentarlo.');
    const sinDoc = await insertar(esq, { ...d, archivo: d.archivo ? await reducirImagen(d.archivo) : null });
    if (sinDoc) avisar(`La prealerta quedó guardada, pero el documento no subió: ${sinDoc}`);
    await refresh();
  };

  const elegidos = borradores.filter((b) => b.incluir && b.guia.trim());

  const crear = async () => {
    if (!esq) return;
    let hechas = 0;
    const malas: string[] = [];
    const ok = new Set<string>();
    for (const b of elegidos) {
      setProgreso(`Creando ${hechas + malas.length + 1} de ${elegidos.length}…`);
      try {
        const sinDoc = await insertar(esq, b);
        if (sinDoc) malas.push(`${b.guia} (documento): ${sinDoc}`);
        hechas += 1;
        ok.add(b.k);
      } catch (e) {
        malas.push(`${b.guia}: ${mensajeDe(e)}`);
      }
    }
    setProgreso('');
    setBorradores((p) => p.filter((b) => !ok.has(b.k)));
    if (hechas) avisar(hechas === 1 ? '1 prealerta creada.' : `${hechas} prealertas creadas.`);
    if (malas.length) throw new Error(`No se pudo crear: ${malas.join(' · ')}`);
    await refresh();
  };

  const filtradas = useMemo(() => {
    const qn = normNombre(q);
    return lista
      .filter((p) => (qn ? normNombre(`${p.guia} ${p.cliente} ${p.numeroVuelo}`).includes(qn) : ES[filtro](p)))
      .sort((a, b) => PRIORIDAD(a) - PRIORIDAD(b));
  }, [lista, filtro, q]);
  const conteo = (f: Filtro) => lista.filter(ES[f]).length;

  /** Sin vuelo pero con su número escrito: se resuelven juntas, por vuelo. */
  const porUnir = useMemo(() => {
    const m = new Map<string, { numero: string; fecha: string; ps: Prealerta[]; vuelo: Vuelo | null }>();
    for (const p of lista) {
      if (!ES['Sin vuelo'](p) || !normVuelo(p.numeroVuelo)) continue;
      const k = `${normVuelo(p.numeroVuelo)}|${p.fecha}`;
      const g = m.get(k) ?? { numero: p.numeroVuelo, fecha: p.fecha, ps: [], vuelo: p.fecha ? buscarVuelo(vuelos, p.numeroVuelo, p.fecha) : null };
      g.ps.push(p);
      m.set(k, g);
    }
    return [...m.values()].filter((g) => g.fecha).sort((a, b) => b.fecha.localeCompare(a.fecha));
  }, [lista, vuelos]);

  const unir = async (g: (typeof porUnir)[number]) => {
    if (!esq) return;
    const n = g.ps.length;
    const ok = await op.correr(async () => {
      let id = g.vuelo?.id ?? '';
      if (!id) {
        // Se vuelve a mirar justo antes de crear: otra persona pudo hacerlo mientras tanto.
        id = buscarVuelo(await cargarVuelos(300), g.numero, g.fecha)?.id ?? '';
      }
      if (!id) {
        const p = g.ps[0];
        const fila = await cortex.tables.insert('vuelos', soloExistentes(esq, 'vuelos', { numero_vuelo: g.numero.trim().toUpperCase(), fecha: g.fecha, aerolinea: g.ps.find((x) => x.aerolinea)?.aerolinea || aerolineaDe(g.numero) || undefined, origen: p?.origen || undefined, estado: 'Programado', estado_documental: 'Prealertado' }));
        id = fila.id;
      }
      let i = 0;
      for (const p of g.ps) {
        i += 1;
        setProgreso(`Uniendo ${i} de ${n}…`);
        await cortex.tables.update('prealertas', p.id, soloExistentes(esq, 'prealertas', { vuelo: id, estado_cruce: 'En vuelo' }));
      }
    }, g.vuelo ? `${n === 1 ? 'Quedó unida' : `Quedaron unidas ${n}`} a ${g.numero}.` : `Se creó ${g.numero} con ${n === 1 ? '1 prealerta' : `${n} prealertas`}.`);
    setProgreso('');
    await refresh();
    return ok;
  };

  const merflex = useMemo(() => {
    const m = lista.filter((p) => p.canal === 'Hoja MERFLEX');
    const base = m.length ? m : lista.filter((p) => !p.canal);
    return base.length ? base.reduce((a, b) => (a.creada > b.creada ? a : b)) : null;
  }, [lista]);

  const soltar = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setArrastrando(false);
    const fs = Array.from(e.dataTransfer.files).filter((f) => f.type.startsWith('image/') || f.type === 'application/pdf');
    if (fs.length) void leerArchivos(fs);
  };

  return (
    <Pantalla
      activa="prealertas"
      titulo="Prealertas"
      sub={data ? `${num(lista.length)} anunciadas${merflex ? ` · la última de MERFLEX llegó ${hace(merflex.creada)}` : ''}` : 'Lo que anuncian los clientes antes de que llegue el vuelo'}
    >
      <FaltaAplicar faltan={faltan} />

      {puede ? (
        <section
          className={`cm-ficha dc-entrada ${arrastrando ? 'encima' : ''}`}
          onDragOver={(e) => {
            e.preventDefault();
            setArrastrando(true);
          }}
          onDragLeave={() => setArrastrando(false)}
          onDrop={soltar}
        >
          <div className="dc-entrada-f">
            <span className="cm-ic"><UploadCloud size={20} /></span>
            <span className="cm-tx"><b>Trae prealertas nuevas</b><span>Escríbela, pega el correo o suelta aquí las fotos o PDF. Si Cortex la lee, tú revisas.</span></span>
            <span className="oc-btns">
              <SelectorArchivo etiqueta="Subir fotos o PDF" accept="image/*,application/pdf" multiple tono="primario" disabled={!!leyendo || op.ocupado} onArchivos={(fs) => void leerArchivos(fs)} />
              <Boton disabled={!esq || !!leyendo || op.ocupado} onClick={() => setAMano(true)} icono={<PencilLine size={17} />}>Escribir a mano</Boton>
              <Boton aria-expanded={pegando} onClick={() => setPegando(!pegando)} icono={<ClipboardPaste size={17} />}>Pegar un correo</Boton>
              <span className="dc-camara"><SelectorArchivo etiqueta="Tomar foto" camara="environment" disabled={!!leyendo || op.ocupado} onArchivos={(fs) => void leerArchivos(fs)} /></span>
            </span>
          </div>
          {pegando ? (
            <div className="oc-form">
              <textarea className="oc-pegar" rows={6} value={texto} onChange={(e) => setTexto(e.target.value)} aria-label="Texto del correo o mensaje" placeholder={'Pega el correo completo, o una guía por línea:\n176-12345678  12  340,5'} />
              <div className="dc-hora">
                <select aria-label="¿Por dónde llegó?" value={canalTexto} onChange={(e) => setCanalTexto(e.target.value)}>
                  {CANALES_PREALERTA.filter((c) => c !== 'Escaneo').map((c) => (
                    <option key={c} value={c}>Llegó por {c}</option>
                  ))}
                </select>
                <Boton tono="primario" onClick={() => void leerTexto()} disabled={!texto.trim() || !!leyendo}>Leer las guías</Boton>
              </div>
            </div>
          ) : null}
          {leyendo ? (
            <>
              <div className="oc-escaner" aria-hidden="true" />
              <div className="oc-aviso" role="status"><FileScan size={16} style={{ verticalAlign: -3 }} /> {leyendo}</div>
            </>
          ) : null}
          {errorLectura ? <ErrorCaja mensaje={errorLectura} /> : null}
        </section>
      ) : null}

      {borradores.length ? (
        <section className="cm-ficha dc-paso" style={{ marginTop: 16 }}>
          <header>
            <h2>Revisa antes de crear</h2>
            <p>{borradores.length === 1 ? 'Se leyó 1 guía' : `Se leyeron ${borradores.length} guías`}</p>
          </header>
          <ul className="dc-revisar">
            {borradores.map((b) => (
              <li key={b.k} className={b.incluir ? '' : 'sin'}>
                <label className="dc-si"><input type="checkbox" checked={b.incluir} onChange={(e) => cambiar(b.k, { incluir: e.target.checked })} aria-label={`Crear ${b.guia}`} /></label>
                <label className="g2">Guía<input type="text" value={b.guia} onChange={(e) => cambiar(b.k, { guia: e.target.value.toUpperCase() })} /></label>
                <label className="g2">Cliente<input type="text" value={b.cliente} onChange={(e) => cambiar(b.k, { cliente: e.target.value })} /></label>
                <label>Vuelo<input type="text" value={b.numeroVuelo} onChange={(e) => cambiar(b.k, { numeroVuelo: e.target.value.toUpperCase() })} /></label>
                <label>Fecha<input type="date" value={b.fecha} onChange={(e) => cambiar(b.k, { fecha: e.target.value })} /></label>
                <label>Piezas<input type="text" inputMode="decimal" value={b.piezas} onChange={(e) => cambiar(b.k, { piezas: e.target.value })} /></label>
                <label>Kilos<input type="text" inputMode="decimal" value={b.kilos} onChange={(e) => cambiar(b.k, { kilos: e.target.value })} /></label>
                <Boton chico tono="suave" aria-label={`Quitar ${b.guia}`} onClick={() => setBorradores((p) => p.filter((x) => x.k !== b.k))} icono={<Trash2 size={16} />} />
                <div className="dc-nota">
                  {b.vueloId ? <Chip tono="info">Va a un vuelo que ya existe</Chip> : b.numeroVuelo ? <Chip tono="warn">Ese vuelo todavía no existe</Chip> : <Chip tono="warn">Sin número de vuelo</Chip>}
                  <label className="dc-dup"><input type="checkbox" checked={b.duplicada} onChange={(e) => cambiar(b.k, { duplicada: e.target.checked })} /> {existentes.has(normGuia(b.guia)) ? 'Ya existía: es duplicada' : 'Es duplicada'}</label>
                  <select value={b.canal} onChange={(e) => cambiar(b.k, { canal: e.target.value })} aria-label={`Por dónde llegó ${b.guia}`}>
                    {CANALES_PREALERTA.map((c) => <option key={c}>{c}</option>)}
                  </select>
                  <span className="oc-sub">{b.fuente}</span>
                </div>
              </li>
            ))}
          </ul>
          {op.error ? <ErrorCaja mensaje={op.error} /> : null}
          <footer>
            <Boton tono="suave" disabled={op.ocupado} onClick={() => setBorradores([])}>Descartar todo</Boton>
            <Boton tono="primario" disabled={!elegidos.length || op.ocupado} onClick={() => void op.correr(crear)} icono={<Plus size={17} />}>
              {op.ocupado ? progreso || 'Creando…' : elegidos.length === 1 ? 'Crear la prealerta' : `Crear las ${elegidos.length} prealertas`}
            </Boton>
          </footer>
        </section>
      ) : op.error && !enlazar ? (
        <ErrorCaja mensaje={op.error} />
      ) : null}

      {puede && porUnir.length ? (
        <>
          <Titulo nota={op.ocupado ? progreso : undefined}>Anunciadas para un vuelo</Titulo>
          <Piden
            lista={porUnir.map((g) => ({
              id: `${g.numero}${g.fecha}`,
              tono: g.vuelo ? 'info' : 'warn',
              icono: <PlaneLanding size={19} />,
              titulo: `${g.numero} del ${fechaCorta(g.fecha)} · ${g.ps.length === 1 ? '1 prealerta' : `${num(g.ps.length)} prealertas`}`,
              detalle: g.vuelo ? g.ps.length === 1 ? 'El vuelo ya existe, falta unirla' : 'El vuelo ya existe, falta unirlas' : 'Ese vuelo todavía no existe en Cortex',
              boton: g.vuelo ? (g.ps.length === 1 ? 'Unirla' : 'Unirlas') : g.ps.length === 1 ? 'Crear el vuelo y unirla' : 'Crear el vuelo y unirlas',
              ir: () => void (op.ocupado ? undefined : unir(g)),
            }))}
          />
        </>
      ) : null}

      <div className="dc-buscar">
        <Search size={18} aria-hidden="true" />
        <input type="search" placeholder="Guía, cliente o vuelo" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar una prealerta" />
      </div>
      {q.trim() ? null : (
        <Filtros
          valor={filtro}
          onChange={setFiltro}
          opciones={[
            { id: 'todas', texto: 'Todas', n: lista.length },
            { id: 'Sin vuelo', texto: 'Sin vuelo', n: conteo('Sin vuelo') },
            { id: 'En vuelo', texto: 'En un vuelo', n: conteo('En vuelo') },
            { id: 'problema', texto: 'No cuadran', n: conteo('problema') },
            { id: 'Coincide', texto: 'Cuadran', n: conteo('Coincide') },
            { id: 'duplicadas', texto: 'Duplicadas', n: conteo('duplicadas') },
          ]}
        />
      )}
      <Estado cargando={loading} error={error} vacio={!filtradas.length} tituloVacio={q.trim() ? 'No encontré esa prealerta' : 'No hay prealertas aquí'} textoVacio={<p>{puede ? 'Escríbela a mano, pega un correo o sube una foto para crear la primera.' : 'Cuando los clientes anuncien carga, aparece aquí.'}</p>} reintentar={() => void refresh()}>
        <ul className="cm-ficha dc-lista" style={{ marginTop: 14 }}>
          {filtradas.slice(0, ver).map((p) => {
            const [va, color] = EN_QUE_VA(p);
            return (
              <li key={p.id}>
                <span className="cm-tx">
                  <b>{p.guia}</b>
                  <span>{[p.cliente || 'Sin cliente', p.numeroVuelo ? `Vuelo ${p.numeroVuelo}` : '', p.fecha ? fechaCorta(p.fecha) : '', p.piezas ? `${num(p.piezas)} piezas` : '', p.kilos ? kg(p.kilos) : '', p.canal].filter(Boolean).join(' · ')}</span>
                </span>
                <Chip tono={color}>{va}</Chip>
                <span className="dc-bot">
                  {/* Una sola acción a la vista; lo demás, en «Más». */}
                  {p.vueloId ? (
                    <Boton chico onClick={() => irA('vuelo', { vuelo: p.vueloId, tab: ES.problema(p) ? 'diferencias' : 'prealertas' })} icono={<Plane size={14} />}>Abrir vuelo</Boton>
                  ) : puede && p.estado !== 'Duplicada' ? (
                    <Boton chico onClick={() => setEnlazar(p)} icono={<Link2 size={14} />}>Elegir el vuelo</Boton>
                  ) : null}
                  {p.documento[0] || (puede && p.estado !== 'Duplicada') ? (
                    <details className="dc-mas-menu">
                      <summary aria-label="Más acciones">Más</summary>
                      <span className="dc-mas-lista">
                        {p.documento[0] ? <a className="oc-btn chico suave" href={p.documento[0].url} target="_blank" rel="noreferrer">Ver documento</a> : null}
                        {puede && p.estado !== 'Duplicada' && p.vueloId ? <Boton chico tono="suave" onClick={() => setEnlazar(p)} icono={<Link2 size={14} />}>Cambiar el vuelo</Boton> : null}
                        {puede && p.estado !== 'Duplicada' && !p.vueloId ? (
                          <Boton chico tono="suave" disabled={op.ocupado} onClick={() => void op.correr(() => cortex.tables.update('prealertas', p.id, { estado: 'Duplicada' }), 'Marcada como duplicada.').then((ok) => (ok ? refresh() : undefined))} icono={<Copy size={14} />}>
                            Es duplicada
                          </Boton>
                        ) : null}
                      </span>
                    </details>
                  ) : null}
                </span>
              </li>
            );
          })}
        </ul>
        {filtradas.length > ver ? <div className="dc-mas"><Boton onClick={() => setVer(ver + 60)}>Ver más ({num(filtradas.length - ver)})</Boton></div> : null}
      </Estado>

      {aMano ? <PrealertaManual vuelos={vuelos} clientes={clientes} canales={canalesMano} existentes={existentes} guardar={guardarAMano} onCerrar={() => setAMano(false)} /> : null}
      {enlazar ? (
        <EnlazarVuelo
          prealerta={enlazar}
          vuelos={vuelos}
          onCerrar={() => setEnlazar(null)}
          onListo={async () => {
            setEnlazar(null);
            await refresh();
          }}
        />
      ) : null}
    </Pantalla>
  );
}

function EnlazarVuelo({ prealerta, vuelos, onCerrar, onListo }: { prealerta: Prealerta; vuelos: Vuelo[]; onCerrar: () => void; onListo: () => void | Promise<void> }) {
  const [id, setId] = useState(prealerta.vueloId);
  const [q, setQ] = useState('');
  const op = useOperacion();
  // Primero los de fechas cercanas a la anunciada.
  const base = Date.parse(prealerta.fecha || prealerta.creada.slice(0, 10)) || Date.now();
  const cerca = (v: Vuelo) => Math.abs((Date.parse(v.fecha) || 0) - base);
  const opciones = vuelos
    .filter((v) => !['Cancelado'].includes(v.estado))
    .filter((v) => !q.trim() || normNombre(`${v.numero} ${v.aerolinea} ${v.fecha}`).includes(normNombre(q)))
    .sort((a, b) => cerca(a) - cerca(b))
    .slice(0, 30);
  return (
    <Hoja titulo={`Guía ${prealerta.guia}`} onCerrar={onCerrar}>
      <div className="oc-form">
        <p className="oc-sub">
          {prealerta.numeroVuelo || prealerta.fecha ? `Anunciada para ${[prealerta.numeroVuelo, prealerta.fecha ? `el ${fechaCorta(prealerta.fecha)}` : ''].filter(Boolean).join(', ')}.` : 'No dice en qué vuelo viene.'} ¿En cuál va?
        </p>
        <input type="search" placeholder="Buscar vuelo, aerolínea o fecha" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar vuelo" />
        <div className="dc-elegir">
          {opciones.map((v) => (
            <button key={v.id} type="button" aria-pressed={id === v.id} onClick={() => setId(v.id)}>
              <span className="cm-tx"><b>{v.numero}</b><span>{[fechaCorta(v.fecha), v.aerolinea, v.estado].filter(Boolean).join(' · ')}</span></span>
            </button>
          ))}
          {!opciones.length ? <p className="oc-sub">No hay vuelos con ese texto.</p> : null}
        </div>
        {op.error ? <ErrorCaja mensaje={op.error} /> : null}
        <Boton
          tono="primario"
          disabled={!id || op.ocupado}
          onClick={async () => {
            const v = vuelos.find((x) => x.id === id);
            const ok = await op.correr(
              () =>
                cortex.tables.update('prealertas', prealerta.id, {
                  vuelo: id,
                  estado_cruce: 'En vuelo',
                  ...(prealerta.numeroVuelo ? {} : { numero_vuelo: v?.numero }),
                }),
              'Quedó en el vuelo.',
            );
            if (ok) await onListo();
          }}
        >
          {op.ocupado ? 'Guardando…' : 'Va en este vuelo'}
        </Boton>
      </div>
    </Hoja>
  );
}
