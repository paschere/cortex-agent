import { useMemo, useState } from 'react';
import { cortex } from '@cortex/app-sdk';
import type { SdkRow } from '@cortex/app-sdk';
import { ClipboardCheck, FolderClock, History, Inbox, Plus, RefreshCw } from 'lucide-react';
import { RESPALDO_VIVO_MS, aGuia, aPrealerta, cargarVuelos, traerTodo, useCarga, useRol } from '../lib/datos';
import type { Guia, Prealerta, Vuelo } from '../lib/datos';
import { fechaLarga, num } from '../lib/formato';
import { hoyBogota, sumarDias } from '../lib/tiempo';
import { REQUERIDO, aAviso, aPlazo, aTramite, esActivo, faltantesDe, hayTabla, leerEsquema, puedeEditarDoc, useAhora } from '../lib/documental';
import type { AvisoCliente, Esquema, Plazo, Tramite } from '../lib/documental';
import { FaltaAplicar } from '../lib/PiezasDoc';
import { Piden, Pliegue, Titulo } from '../lib/Calma';
import { FilaDoc } from '../lib/FilaVuelo';
import { NuevoVuelo } from '../lib/FormVuelo';
import { prealertasDe, recorridoDe, urgencia } from '../lib/recorrido';
import type { Recorrido } from '../lib/recorrido';
import { aDoc, aRequerido, papelesDe } from '../lib/documentos';
import type { Doc, Requerido } from '../lib/documentos';
import { Boton, ErrorCaja, Estado, Pantalla } from '../lib/ui';

/**
 * MI BANDEJA — el día del documental: un renglón por vuelo que dice qué sigue, lo más urgente arriba.
 * Tocar el renglón abre el vuelo justo en ese paso. Se actualiza sola. Nada se manda a la DIAN desde aquí.
 */

interface Datos {
  esq: Esquema;
  vuelos: Vuelo[];
  prealertas: Prealerta[];
  guias: Guia[];
  tramites: Tramite[];
  plazos: Plazo[];
  avisos: AvisoCliente[];
  docs: Doc[];
  requeridos: Requerido[];
}

/** Si una tabla de apoyo falta o el rol no la ve, la bandeja sigue con lo demás. */
const opcional = (fn: () => Promise<SdkRow[]>) => fn().catch((): SdkRow[] => []);
const reciente = { order: { field: 'created_at', dir: 'desc' as const } };

async function cargar(): Promise<Datos> {
  const esq = await leerEsquema();
  // Guías y prealertas no son opcionales: sin ellas la bandeja diría, por error, que falta el manifiesto.
  const [vuelos, pre, guias, tramites, plazos, avisos, docs, reqs] = await Promise.all([
    cargarVuelos(300),
    traerTodo('prealertas', reciente, 1000),
    traerTodo('prefacturacion', reciente, 2000),
    hayTabla(esq, 'tramites_dian') ? opcional(() => traerTodo('tramites_dian', reciente, 600)) : [],
    hayTabla(esq, 'plazos_dian') ? opcional(() => traerTodo('plazos_dian', {}, 100)) : [],
    hayTabla(esq, 'avisos_cliente') ? opcional(() => traerTodo('avisos_cliente', reciente, 600)) : [],
    hayTabla(esq, 'documentos_vuelo') ? opcional(() => traerTodo('documentos_vuelo', reciente, 1500)) : [],
    hayTabla(esq, 'documentos_requeridos') ? opcional(() => traerTodo('documentos_requeridos', {}, 100)) : [],
  ]);
  return { esq, vuelos, prealertas: pre.map(aPrealerta), guias: guias.map(aGuia), tramites: tramites.map(aTramite), plazos: plazos.map(aPlazo), avisos: avisos.map(aAviso), docs: docs.map(aDoc), requeridos: reqs.map(aRequerido) };
}

const irA = (screen: string, prefill?: Record<string, string | number>) => void cortex.nav.go({ screen, prefill }).catch(() => undefined);

function porVuelo<X extends { vueloId: string }>(xs: X[]): Map<string, X[]> {
  const m = new Map<string, X[]>();
  for (const x of xs) if (x.vueloId) m.set(x.vueloId, [...(m.get(x.vueloId) ?? []), x]);
  return m;
}

export default function Bandeja() {
  const hoy = hoyBogota();
  const { data: d, loading, error, refresh } = useCarga(cargar, [], RESPALDO_VIVO_MS, ['vuelos', 'prealertas', 'prefacturacion', 'tramites_dian', 'avisos_cliente', 'documentos_vuelo']);
  const { rol } = useRol();
  const ahora = useAhora(30_000);
  const [nuevo, setNuevo] = useState(false);

  const grupos = useMemo(() => {
    const g = { toca: [] as [Vuelo, Recorrido][], atras: [] as [Vuelo, Recorrido][], espera: [] as [Vuelo, Recorrido][], listos: [] as [Vuelo, Recorrido][], viejos: [] as [Vuelo, Recorrido][] };
    if (!d) return g;
    const guias = porVuelo(d.guias);
    const tramites = porVuelo(d.tramites);
    const avisos = porVuelo(d.avisos);
    const docs = porVuelo(d.docs);
    for (const v of d.vuelos) {
      if (v.estado === 'Cancelado') continue;
      const conTramite = (tramites.get(v.id) ?? []).some(esActivo);
      const viejo = v.fecha < sumarDias(hoy, -7);
      if (viejo && v.estado === 'Cerrado' && !conTramite) continue;
      const base = { prealertas: prealertasDe(v, d.prealertas), guias: guias.get(v.id) ?? [], tramites: tramites.get(v.id) ?? [] };
      const papeles = papelesDe(v, { ...base, requeridos: d.requeridos, docs: docs.get(v.id) ?? [] });
      const r = recorridoDe(v, { ...base, papeles, avisos: avisos.get(v.id) ?? [], plazos: d.plazos }, ahora);
      if (viejo && !conTramite) {
        if (!r.terminado) g.viejos.push([v, r]);
      }
      // Lo de días anteriores sin plazo corriendo no tapa lo de hoy.
      else if (r.toca) (v.fecha < sumarDias(hoy, -1) && !conTramite ? g.atras : g.toca).push([v, r]);
      else if (r.terminado) {
        if (v.fecha >= sumarDias(hoy, -7)) g.listos.push([v, r]);
      } else g.espera.push([v, r]);
    }
    const orden = (a: [Vuelo, Recorrido], b: [Vuelo, Recorrido]) => urgencia(...a) - urgencia(...b);
    g.toca.sort(orden);
    g.espera.sort(orden);
    g.atras.sort((a, b) => b[0].fecha.localeCompare(a[0].fecha));
    g.listos.reverse();
    g.viejos.sort((a, b) => b[0].fecha.localeCompare(a[0].fecha));
    return g;
  }, [d, hoy, ahora]);

  const sinVuelo = useMemo(() => (d?.prealertas ?? []).filter((p) => !p.vueloId && p.estado !== 'Duplicada' && (!p.estadoCruce || p.estadoCruce === 'Sin vuelo')), [d]);
  const noListas = useMemo(() => {
    const nombre = new Map((d?.vuelos ?? []).map((v) => [v.id, v.numero]));
    const m = porVuelo((d?.guias ?? []).filter((g) => g.listaPrefactura === 'No' && g.etapa !== 'Prefacturada'));
    return [...m.entries()].map(([id, gs]) => ({ id, numero: nombre.get(id) ?? 'Vuelo', gs })).sort((a, b) => b.gs.length - a.gs.length);
  }, [d]);
  const faltan = d ? faltantesDe(d.esq, { tramites_dian: REQUERIDO.tramites_dian ?? [], avisos_cliente: REQUERIDO.avisos_cliente ?? [] }) : [];

  const lista = (xs: [Vuelo, Recorrido][]) => (
    <ul className="cm-ficha cm-vuelos">
      {xs.map(([v, r]) => (
        <FilaDoc key={v.id} v={v} r={r} ahora={ahora} hoy={hoy} plazos={d?.plazos} />
      ))}
    </ul>
  );
  const n = grupos.toca.length;

  return (
    <Pantalla
      activa="bandeja"
      titulo="Mi bandeja"
      sub={
        <>
          {fechaLarga(hoy)}
          {d ? ` · ${n ? `${num(n)} ${n === 1 ? 'vuelo necesita' : 'vuelos necesitan'} algo de ti` : 'nada por hacer ahora'}` : ''}
        </>
      }
      acciones={
        <>
          {d && puedeEditarDoc(rol) ? (
            <Boton tono="primario" onClick={() => setNuevo(true)} icono={<Plus size={17} />}>
              Nuevo vuelo
            </Boton>
          ) : null}
          <Boton onClick={() => void refresh()} icono={<RefreshCw size={16} />}>
            Actualizar
          </Boton>
        </>
      }
    >
      {error && d ? <ErrorCaja mensaje={`No se pudo actualizar: ${error}`} reintentar={() => void refresh()} /> : null}
      <FaltaAplicar faltan={faltan} />

      <Estado cargando={loading} error={error} vacio={!d} tituloVacio="No se pudo cargar la bandeja" reintentar={() => void refresh()}>
        <Piden
          lista={
            sinVuelo.length
              ? [{ id: 'sv', tono: 'warn', icono: <Inbox size={19} />, titulo: sinVuelo.length === 1 ? '1 prealerta no tiene vuelo' : `${num(sinVuelo.length)} prealertas no tienen vuelo`, detalle: [...new Set(sinVuelo.map((p) => p.cliente).filter(Boolean))].slice(0, 3).join(', '), boton: 'Ubicarlas', ir: () => irA('prealertas', { estado: 'Sin vuelo' }) }]
              : []
          }
        />
        <Titulo nota={n || undefined}>Te toca ahora</Titulo>
        {n ? (
          lista(grupos.toca)
        ) : (
          <div className="cm-ficha dc-dia">
            <span className="cm-ic good"><ClipboardCheck size={20} /></span>
            <span className="cm-tx"><b>Estás al día</b><span>Cuando un vuelo necesite algo, aparece aquí.</span></span>
          </div>
        )}
        {grupos.espera.length ? <><Titulo nota={grupos.espera.length}>Sin pendientes por ahora</Titulo>{lista(grupos.espera)}</> : null}

        {grupos.atras.length || noListas.length || grupos.listos.length || grupos.viejos.length ? <Titulo>Más</Titulo> : null}
        {grupos.atras.length ? <Pliegue titulo="Quedaron pendientes de días anteriores" icono={<History size={18} />} nota={num(grupos.atras.length)} abierto={!n}>{lista(grupos.atras)}</Pliegue> : null}
        {noListas.length ? (
          <Pliegue titulo="Guías que no pueden pasar a prefactura" icono={<FolderClock size={18} />} nota={num(noListas.reduce((a, x) => a + x.gs.length, 0))}>
            <ul className="cm-ficha dc-lista">
              {noListas.map((x) => (
                <li key={x.id}>
                  <span className="cm-tx">
                    <b>{x.numero} · {num(x.gs.length)} {x.gs.length === 1 ? 'guía' : 'guías'}</b>
                    <span>{x.gs.slice(0, 3).map((g) => `${g.guia}: ${(g.falta || 'revisar').replace(/^Falta: /, 'falta ')}`).join(' · ')}{x.gs.length > 3 ? ` y ${x.gs.length - 3} más` : ''}</span>
                  </span>
                  <Boton chico onClick={() => irA('vuelo', { vuelo: x.id, tab: 'diferencias' })}>Revisar</Boton>
                </li>
              ))}
            </ul>
          </Pliegue>
        ) : null}
        {grupos.listos.length ? <Pliegue titulo="Terminados esta semana" icono={<ClipboardCheck size={18} />} nota={num(grupos.listos.length)}>{lista(grupos.listos)}</Pliegue> : null}
        {grupos.viejos.length ? <Pliegue titulo="Vuelos viejos sin terminar" icono={<History size={18} />} nota={`${num(grupos.viejos.length)}, de hace más de una semana`}>{lista(grupos.viejos.slice(0, 60))}</Pliegue> : null}
      </Estado>

      {nuevo ? (
        <NuevoVuelo
          vuelos={d?.vuelos ?? []}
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
