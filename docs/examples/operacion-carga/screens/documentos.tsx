import { useMemo, useState } from 'react';
import { cortex } from '@cortex/app-sdk';
import { ExternalLink, FileText, FolderOpen, ListChecks, Pencil, Plus, Search } from 'lucide-react';
import { aGuia, aPrealerta, cargarVuelos, traerTodo, useCarga, useRol } from '../lib/datos';
import type { Vuelo } from '../lib/datos';
import { aTramite, hayTabla, leerEsquema, puedeEditarDoc } from '../lib/documental';
import { MOMENTOS, UNO_POR, aDoc, aRequerido, carpetaDe, faltanDe, frasePapeles, papelesDe } from '../lib/documentos';
import type { Papel, Requerido } from '../lib/documentos';
import { prealertasDe } from '../lib/recorrido';
import { fechaCorta, num } from '../lib/formato';
import { normNombre } from '../lib/manifiesto';
import { Filtros, Pliegue } from '../lib/Calma';
import { Boton, Campo, Chip, ErrorCaja, Estado, Hoja, Pantalla, Segmentos, useOperacion } from '../lib/ui';
import { hoyBogota, sumarDias } from '../lib/tiempo';

/** DOCUMENTOS — encontrar cualquier papel por vuelo, guía, cliente o tipo, y ver a qué vuelos les falta algo. */

const irA = (screen: string, prefill?: Record<string, string | number>) => void cortex.nav.go({ screen, prefill }).catch(() => undefined);
const reciente = { order: { field: 'created_at', dir: 'desc' as const } };

async function cargar() {
  const esq = await leerEsquema();
  const [vuelos, pre, gs, trs, docs, reqs] = await Promise.all([
    cargarVuelos(400),
    traerTodo('prealertas', reciente, 1500).catch(() => []),
    traerTodo('prefacturacion', reciente, 2000).catch(() => []),
    hayTabla(esq, 'tramites_dian') ? traerTodo('tramites_dian', reciente, 800).catch(() => []) : [],
    hayTabla(esq, 'documentos_vuelo') ? traerTodo('documentos_vuelo', reciente, 2000) : [],
    hayTabla(esq, 'documentos_requeridos') ? traerTodo('documentos_requeridos', {}, 100) : [],
  ]);
  return { vuelos, prealertas: pre.map(aPrealerta), guias: gs.map(aGuia), tramites: trs.map(aTramite), docs: docs.map(aDoc), requeridos: reqs.map(aRequerido) };
}

type Filtro = 'faltan' | 'todos';

export default function Documentos() {
  const { data: d, loading, error, refresh } = useCarga(cargar, [], 60_000);
  const { rol } = useRol();
  const puede = puedeEditarDoc(rol);
  const [filtro, setFiltro] = useState<Filtro>('faltan');
  const [q, setQ] = useState('');
  const [editar, setEditar] = useState<Requerido | 'nuevo' | null>(null);

  const vuelos = useMemo(() => {
    if (!d) return [];
    return d.vuelos
      .filter((v) => v.estado !== 'Cancelado')
      .map((v) => {
        const guias = d.guias.filter((g) => g.vueloId === v.id);
        const docs = d.docs.filter((x) => x.vueloId === v.id);
        const papeles = papelesDe(v, { requeridos: d.requeridos, docs, prealertas: prealertasDe(v, d.prealertas), guias, tramites: d.tramites.filter((t) => t.vueloId === v.id) });
        return { v, papeles, faltan: faltanDe(papeles), carpeta: carpetaDe(v, docs), cliente: new Map(guias.map((g) => [g.guia, g.cliente])) };
      })
      .sort((a, b) => b.v.fecha.localeCompare(a.v.fecha));
  }, [d]);

  const desde = sumarDias(hoyBogota(), -30);
  const conFaltas = vuelos.filter((x) => x.faltan.length && x.v.fecha >= desde);
  const qn = normNombre(q);
  const hallados = useMemo(() => {
    if (!qn) return [];
    const palabras = qn.split(' ').filter(Boolean);
    const out: { v: Vuelo; p: Papel; cliente: string }[] = [];
    for (const x of vuelos)
      for (const p of x.papeles) {
        if (!p.archivos.length) continue;
        const cliente = x.cliente.get(p.guia) ?? '';
        const t = normNombre(`${x.v.numero} ${x.v.fecha} ${x.v.aerolinea} ${p.documento} ${p.de} ${cliente} ${p.archivos.map((a) => a.name).join(' ')}`);
        // «04555501234» también encuentra «045-55501234».
        const junto = t.replace(/ /g, '');
        if (palabras.every((w) => t.includes(w) || junto.includes(w))) out.push({ v: x.v, p, cliente });
      }
    return out;
  }, [vuelos, qn]);
  const lista = filtro === 'faltan' ? conFaltas : vuelos.filter((x) => x.papeles.some((p) => p.archivos.length));

  return (
    <Pantalla activa="documentos" titulo="Documentos" sub={d ? (conFaltas.length ? `A ${num(conFaltas.length)} ${conFaltas.length === 1 ? 'vuelo le falta' : 'vuelos les falta'} algún documento` : 'Todos los vuelos tienen sus documentos') : 'Los papeles de cada vuelo'}>
      <div className="dc-buscar">
        <Search size={18} aria-hidden="true" />
        <input type="search" placeholder="Vuelo, guía, cliente o documento" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar un documento" />
      </div>
      {qn ? null : (
        <Filtros
          valor={filtro}
          onChange={setFiltro}
          opciones={[
            { id: 'faltan', texto: 'Les falta algo', n: conFaltas.length },
            { id: 'todos', texto: 'Con documentos' },
          ]}
        />
      )}
      <Estado
        cargando={loading}
        error={error}
        vacio={qn ? !hallados.length : !lista.length}
        tituloVacio={qn ? 'No encontré ese documento' : filtro === 'faltan' ? 'No falta ningún documento' : 'Todavía no hay documentos'}
        textoVacio={<p>{qn ? 'Prueba con el número de la guía o del vuelo.' : 'Cada vuelo pide los suyos cuando llega el momento.'}</p>}
        reintentar={() => void refresh()}
      >
        {qn ? (
          <ul className="cm-ficha dc-lista" style={{ marginTop: 16 }}>
            {hallados.slice(0, 80).map(({ v, p, cliente }) => (
              <li key={`${v.id}${p.clave}`}>
                <span className="cm-tx">
                  <b>{p.documento}</b>
                  <span>{[v.numero, fechaCorta(v.fecha), p.de, cliente].filter(Boolean).join(' · ')}</span>
                </span>
                <span className="dc-bot">
                  {p.archivos.slice(0, 4).map((a, i) => <a key={a.url} className="oc-btn chico" href={a.url} target="_blank" rel="noreferrer"><FileText size={15} /> {p.archivos.length > 1 ? `Ver ${i + 1}` : 'Ver'}</a>)}
                  {p.enDrive ? <a className="oc-btn chico suave" href={p.enDrive} target="_blank" rel="noreferrer"><ExternalLink size={14} /> Drive</a> : null}
                  <Boton chico tono="suave" onClick={() => irA('vuelo', { vuelo: v.id, tab: 'documentos' })}>Vuelo</Boton>
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <ul className="cm-ficha dc-lista" style={{ marginTop: 14 }}>
            {lista.slice(0, 80).map(({ v, papeles, faltan, carpeta }) => {
              const cuentan = papeles.filter((p) => p.obligatorio && p.estado !== 'noaplica');
              return (
                <li key={v.id}>
                  <span className="cm-tx">
                    <b>{v.numero} · {fechaCorta(v.fecha)}</b>
                    <span>{faltan.length ? `Falta: ${frasePapeles(faltan)}` : v.aerolinea}</span>
                  </span>
                  <Chip tono={faltan.length ? 'warn' : 'good'}>{cuentan.filter((p) => p.estado === 'listo').length} de {cuentan.length}</Chip>
                  <span className="dc-bot">
                    {carpeta ? <a className="oc-btn chico suave" href={carpeta} target="_blank" rel="noreferrer"><FolderOpen size={15} /> Drive</a> : null}
                    <Boton chico onClick={() => irA('vuelo', { vuelo: v.id, tab: 'documentos' })}>{faltan.length && puede ? 'Completar' : 'Ver'}</Boton>
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </Estado>

      {d ? (
        <Pliegue titulo="Qué documentos se piden" icono={<ListChecks size={18} />} nota={num(d.requeridos.filter((r) => r.activo).length)}>
          <ul className="cm-ficha dc-lista">
            {[...d.requeridos].sort((a, b) => a.orden - b.orden).map((r) => (
              <li key={r.id}>
                <span className="cm-tx">
                  <b>{r.documento}</b>
                  <span>{[r.unoPor === 'Vuelo' ? 'Uno por vuelo' : r.unoPor === 'Guía' ? 'Uno por cada guía' : 'Uno por cada trámite', r.momento.toLowerCase(), r.obligatorio ? 'obligatorio' : 'opcional'].join(' · ')}</span>
                </span>
                {r.activo ? null : <Chip tono="quiet">Ya no se pide</Chip>}
                {puede ? <Boton chico onClick={() => setEditar(r)} icono={<Pencil size={14} />}>Cambiar</Boton> : null}
              </li>
            ))}
            {puede ? <li><Boton chico onClick={() => setEditar('nuevo')} icono={<Plus size={15} />}>Pedir otro documento</Boton></li> : null}
          </ul>
        </Pliegue>
      ) : null}
      {editar ? <FormRequerido r={editar === 'nuevo' ? null : editar} orden={(d?.requeridos.length ?? 0) + 1} onCerrar={() => setEditar(null)} onListo={async () => { setEditar(null); await refresh(); }} /> : null}
    </Pantalla>
  );
}

function FormRequerido({ r, orden, onCerrar, onListo }: { r: Requerido | null; orden: number; onCerrar: () => void; onListo: () => Promise<void> }) {
  const [f, setF] = useState({ documento: r?.documento ?? '', momento: r?.momento ?? (MOMENTOS[0] as string), uno_por: r?.unoPor ?? 'Vuelo', obligatorio: r && !r.obligatorio ? 'No' : 'Sí', activo: r && !r.activo ? 'No' : 'Sí' });
  const op = useOperacion();
  const poner = (k: keyof typeof f) => (v: string) => setF((p) => ({ ...p, [k]: v }));
  const valores = { ...f, documento: f.documento.trim(), orden: r?.orden ?? orden };
  return (
    <Hoja titulo={r ? r.documento : 'Pedir otro documento'} onCerrar={onCerrar}>
      <div className="oc-form">
        <Campo etiqueta="Documento"><input type="text" aria-label="Documento" value={f.documento} onChange={(e) => poner('documento')(e.target.value)} placeholder="Lista de empaque" /></Campo>
        <Campo etiqueta="¿Cuándo se pide?"><select aria-label="¿Cuándo se pide?" value={f.momento} onChange={(e) => poner('momento')(e.target.value)}>{MOMENTOS.map((m) => <option key={m}>{m}</option>)}</select></Campo>
        <Campo etiqueta="¿Uno por cada qué?"><select aria-label="¿Uno por cada qué?" value={f.uno_por} onChange={(e) => poner('uno_por')(e.target.value)}>{UNO_POR.map((m) => <option key={m}>{m}</option>)}</select></Campo>
        <Campo etiqueta="¿Es obligatorio?"><Segmentos valor={f.obligatorio} onChange={poner('obligatorio')} opciones={[{ id: 'Sí', texto: 'Sí' }, { id: 'No', texto: 'No' }]} /></Campo>
        {r ? <Campo etiqueta="¿Se sigue pidiendo?"><Segmentos valor={f.activo} onChange={poner('activo')} opciones={[{ id: 'Sí', texto: 'Sí' }, { id: 'No', texto: 'No' }]} /></Campo> : null}
        {op.error ? <ErrorCaja mensaje={op.error} /> : null}
        <Boton tono="primario" disabled={!valores.documento || op.ocupado} onClick={() => void op.correr(() => (r ? cortex.tables.update('documentos_requeridos', r.id, valores) : cortex.tables.insert('documentos_requeridos', valores)), 'Guardado.').then((ok) => (ok ? onListo() : undefined))}>Guardar</Boton>
      </div>
    </Hoja>
  );
}
