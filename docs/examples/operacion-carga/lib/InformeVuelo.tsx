import { useMemo } from 'react';
import { cortex } from '@cortex/app-sdk';
import { Printer } from 'lucide-react';
import { T, aEvento, aVuelo, porRelacion, relId, useCarga } from './datos';
import type { Atencion, Equipo, Evento, Vuelo } from './datos';
import { aTramite, semaforo } from './documental';
import type { Tramite } from './documental';
import { unidadesDe } from './EquiposCampo';
import { N, cop, fechaCorta, fechaHora, fechaLarga, hay, hhmm, minTxt, num } from './formato';
import { hoyBogota } from './tiempo';
import { T_TURNOS, aTurno } from './turnos';
import { Adjuntos, Boton, Chip, ErrorCaja, useOperacion } from './ui';

/** INFORME DE CIERRE — qué llegó, cuánto tardó, quién lo atendió, qué se usó, qué se va a cobrar y qué falta ante la DIAN. */

interface GuiaInf {
  guia: string;
  cliente: string;
  esp: number;
  rec: number | null;
  kEsp: number;
  kRec: number | null;
  novedad: string;
  tarifa: boolean;
  cop: number;
}
interface Datos {
  vuelo: Vuelo | null;
  guias: GuiaInf[];
  eventos: Evento[];
  tramites: Tramite[];
  manifiesto: { numero: string; estado: string } | null;
  personas: string[];
}

async function cargar(a: Atencion): Promise<Datos> {
  const r = await cortex.tables.get('vuelos', a.vueloId);
  const mid = relId(r.values.manifiesto_prefactura);
  const [gs, es, ts, m, tu] = await Promise.all([
    porRelacion('prefacturacion', 'vuelo', a.vueloId),
    porRelacion('eventos_operacion', 'vuelo', a.vueloId),
    porRelacion('tramites_dian', 'vuelo', a.vueloId).catch(() => []),
    mid ? cortex.tables.get('manifiestos_prefactura', mid).catch(() => null) : Promise.resolve(null),
    cortex.tables.query(T_TURNOS, { order: { field: 'entrada', dir: 'desc' }, limit: 300 }).then((x) => x.rows.map(aTurno)).catch(() => []),
  ]);
  const vuelo = aVuelo(r);
  const ini = Date.parse(`${a.fecha || vuelo.fecha}T${hhmm(a.horaInicio) || '00:00'}:00-05:00`);
  const fin = a.horaFin ? Date.parse(`${a.fecha || vuelo.fecha}T${hhmm(a.horaFin)}:00-05:00`) : Date.now();
  const enTurno = tu.filter((t) => t.entrada && t.entrada < (fin < ini ? fin + 86_400_000 : fin) && (t.salida ?? Date.now()) > ini).map((t) => t.persona);
  return {
    vuelo,
    guias: gs.map(({ label, values: v }) => ({
      guia: T(v.guia) || label,
      cliente: T(v.cliente),
      esp: N(v.piezas_esperadas),
      rec: hay(v.piezas_recibidas) ? N(v.piezas_recibidas) : null,
      kEsp: N(v.kilos_esperados),
      kRec: hay(v.kilos_recibidos) ? N(v.kilos_recibidos) : null,
      novedad: T(v.novedad_guia),
      tarifa: !!relId(v.tarifa),
      cop: N(v.total_cop),
    })),
    eventos: es.map(aEvento).sort((x, y) => x.hora.localeCompare(y.hora)),
    tramites: ts.map(aTramite),
    manifiesto: m ? { numero: T(m.values.n_manifiesto) || m.label, estado: T(m.values.estado) } : null,
    personas: [...new Set(enTurno)],
  };
}

const entre = (a: string, b: string): number | null => {
  const m = (h: string) => (/^\d{1,2}:\d{2}/.test(h) ? Number(h.split(':')[0]) * 60 + Number(h.split(':')[1]) : null);
  const x = m(a);
  const y = m(b);
  return x === null || y === null ? null : (y - x + 1440) % 1440;
};
const tiempoDe = (e: Equipo): string => {
  if (!e.inicioUso) return '';
  const fin = e.finUso ?? Date.now();
  const u = e.unidades ?? unidadesDe(e.unidad, e.inicioUso, fin);
  const t = minTxt((fin - e.inicioUso) / 60_000);
  return u && e.unidad !== 'Por uso' ? `${t}, se cobran ${u} ${UNID[e.unidad]?.[u === 1 ? 0 : 1] ?? ''}` : t;
};
const UNID: Record<string, [string, string]> = { 'Por hora': ['hora', 'horas'], 'Por turno': ['turno', 'turnos'], 'Por día': ['día', 'días'] };
const faltaTxt = (d: number, que: string) => (d < 0 ? `Faltan ${num(-d, 1)} ${que}` : `Sobran ${num(d, 1)} ${que}`);

export function InformeVuelo({ a, equipos, costo }: { a: Atencion; equipos: Equipo[]; costo: number }) {
  const { data, loading, error, refresh } = useCarga(() => cargar(a), [a.id, a.estado]);
  const op = useOperacion();
  const v = data?.vuelo;
  const eventos = data?.eventos ?? [];
  const fin = hhmm(v?.finDescargueHora) || hhmm(eventos.find((e) => e.tipo === 'Fin desempaque')?.hora);
  const empezo = hhmm(eventos.find((e) => e.tipo === 'Comienzo desempaque')?.hora);
  const llegada = [
    ['Pallets', a.palletsEsp, a.palletsRec, a.margenPallets, 'pallets'],
    ['Piezas', a.piezasEsp, a.piezasRec, 0, 'piezas'],
    ['Kilos', a.kilosEsp, a.kilosRec, (a.kilosEsp * a.margenKilos) / 100, 'kg'],
  ] as const;
  const linea = [
    ['Llegó', hhmm(v?.llegadaHora)],
    ['Lo tomaron', hhmm(a.horaInicio)],
    ['Empezó descargue', empezo],
    ['Terminó descargue', fin],
    ['Cerró el operario', hhmm(a.horaFin)],
  ].filter((x): x is [string, string] => !!x[1]);
  const total = entre(hhmm(v?.llegadaHora) || hhmm(a.horaInicio), hhmm(a.horaFin));
  const conDif = useMemo(() => (data?.guias ?? []).filter((g) => g.novedad || (g.rec !== null && g.rec !== g.esp)), [data]);
  const sinTarifa = (data?.guias ?? []).filter((g) => !g.tarifa).length;
  const cobrar = (data?.guias ?? []).reduce((s, g) => s + g.cop, 0);
  const novedades = eventos.filter((e) => !['Comienzo desempaque', 'Fin desempaque', 'Comienzo recepción'].includes(e.tipo));
  const quienes = [a.operario, ...(v?.asignados ?? '').split(/[,;]/).map((x) => x.trim())].filter((x, i, l) => x && l.indexOf(x) === i);

  const imprimir = () =>
    op.correr(async () => {
      const html = htmlInforme({ a, v, linea, total, llegada: llegada.map(([t, e, r, , u]) => [t, num(e, 1), r === null ? 'Sin dato' : num(r, 1), r === null || !e || r === e ? '' : faltaTxt(r - e, u)]), quienes, turno: data?.personas ?? [], equipos, costo, guias: data?.guias ?? [], novedades, tramites: data?.tramites ?? [], manifiesto: data?.manifiesto?.numero ?? v?.manifiestoNumero ?? '', cobrar, sinTarifa });
      await cortex.ui.print(html, { title: `Cierre ${a.vuelo} ${a.fecha}` });
    });

  return (
    <div className="if">
      <div className="if-llego">
        {llegada.map(([t, e, r, m, u]) => {
          const d = r === null || !e ? null : r - e;
          const bien = d === null || Math.abs(d) <= m + 1e-9;
          return (
            <div key={t}>
              <span>{t}</span>
              <b>{r === null ? '—' : num(r, 1)}</b>
              <small className={d === null ? '' : bien ? 'ok' : 'bad'}>{d === null ? (e ? `Esperaban ${num(e, 1)}` : 'Sin dato esperado') : d === 0 ? 'Completo' : `${faltaTxt(d, u)}${bien ? ', en el margen' : ''}`}</small>
            </div>
          );
        })}
      </div>

      <ol className="if-linea">
        {linea.map(([t, h]) => <li key={t}><b>{h}</b><span>{t}</span></li>)}
        {total !== null ? <li className="tot"><b>{minTxt(total)}</b><span>En total</span></li> : null}
      </ol>

      {error ? <ErrorCaja mensaje={error} reintentar={() => void refresh()} /> : null}
      <dl className="if-datos">
        <div>
          <dt>Quién lo atendió</dt>
          <dd>{quienes.join(', ') || '—'}{data?.personas.length ? <small>En turno a esa hora: {data.personas.join(', ')}</small> : null}</dd>
        </div>
        <div>
          <dt>Equipos</dt>
          <dd>
            {equipos.length ? (
              <ul>
                {equipos.map((e) => (
                  <li key={e.id}>
                    <span>{num(e.cantidad)} {e.equipo}<small>{[e.proveedor, tiempoDe(e)].filter(Boolean).join(' · ')}</small>{e.foto.length ? null : <Chip tono="warn">Sin foto</Chip>}</span>
                    <b>{cop(e.costoCop || e.porPagar)}</b>
                  </li>
                ))}
                {equipos.length > 1 ? <li className="tot"><span>Total equipos</span><b>{cop(costo)}</b></li> : null}
              </ul>
            ) : 'No se usaron equipos'}
          </dd>
        </div>
        <div>
          <dt>Guías</dt>
          <dd>
            {loading && !data ? 'Cargando…' : data?.guias.length ? `${data.guias.length} ${data.guias.length === 1 ? 'guía' : 'guías'}, ${conDif.length ? `${conDif.length} con diferencias` : 'todas completas'}` : 'Este vuelo no tiene guías cargadas'}
            {conDif.length ? <ul>{conDif.map((g) => <li key={g.guia}><span>{g.guia}<small>{[g.cliente, g.novedad || (g.rec !== null ? faltaTxt(g.rec - g.esp, 'piezas') : '')].filter(Boolean).join(' · ')}</small></span></li>)}</ul> : null}
          </dd>
        </div>
        <div>
          <dt>Prefactura</dt>
          <dd>
            {data?.manifiesto ? `Manifiesto ${data.manifiesto.numero}` : v?.manifiestoNumero ? `Manifiesto ${v.manifiestoNumero}` : 'Sin número de manifiesto todavía'}
            <small>{[cobrar ? `${cop(cobrar)} por cobrar` : '', sinTarifa ? `${sinTarifa} ${sinTarifa === 1 ? 'guía sin tarifa' : 'guías sin tarifa'}` : '', data?.manifiesto?.estado ?? ''].filter(Boolean).join(' · ')}</small>
          </dd>
        </div>
        <div>
          <dt>DIAN</dt>
          <dd>
            {data?.tramites.length ? <ul>{data.tramites.map((t) => <li key={t.id}><span>{t.tramite}<small>{t.estado === 'Presentado' ? `Presentado${t.radicado ? `, radicado ${t.radicado}` : ''}` : `${semaforo(t, Date.now()).texto}${t.vence ? ` · vence ${fechaHora(t.vence)}` : ''}`}</small></span></li>)}</ul> : 'Sin trámites abiertos'}
          </dd>
        </div>
        {a.novedades || novedades.length ? (
          <div>
            <dt>Novedades</dt>
            <dd>{a.novedades}{novedades.length ? <ul>{novedades.map((e) => <li key={e.id}><span>{hhmm(e.hora)} · {e.tipo}{e.descripcion && e.descripcion !== e.tipo ? <small>{e.descripcion}</small> : null}</span>{e.costo ? <b>{cop(e.costo)}</b> : null}</li>)}</ul> : null}</dd>
          </div>
        ) : null}
        <div>
          <dt>Fotos</dt>
          <dd>{a.fotos.length || equipos.some((e) => e.foto.length) ? <Adjuntos lista={[...a.fotos, ...equipos.flatMap((e) => e.foto)]} /> : 'Sin fotos'}</dd>
        </div>
        <div>
          <dt>Ubicación</dt>
          <dd>{a.zonaInicio || 'Sin ubicación'}{a.zonaCierre && a.zonaCierre !== a.zonaInicio ? ` → ${a.zonaCierre}` : ''}{a.fueraDeZona ? <small className="bad">Algún registro quedó fuera de la zona</small> : null}</dd>
        </div>
      </dl>
      {op.error ? <ErrorCaja mensaje={op.error} /> : null}
      <Boton disabled={op.ocupado || !data} onClick={() => void imprimir()} icono={<Printer size={17} />}>Imprimir el informe</Boton>
    </div>
  );
}

const h = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);

function htmlInforme(d: { a: Atencion; v?: Vuelo | null; linea: [string, string][]; total: number | null; llegada: (readonly string[])[]; quienes: string[]; turno: string[]; equipos: Equipo[]; costo: number; guias: GuiaInf[]; novedades: Evento[]; tramites: Tramite[]; manifiesto: string; cobrar: number; sinTarifa: number }): string {
  const { a, v } = d;
  const tabla = (cab: string[], filas: (string | number)[][], der: number[] = []) =>
    `<table><thead><tr>${cab.map((c, i) => `<th${der.includes(i) ? ' class="d"' : ''}>${h(c)}</th>`).join('')}</tr></thead><tbody>${filas.map((f) => `<tr>${f.map((c, i) => `<td${der.includes(i) ? ' class="d"' : ''}>${h(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Cierre ${h(a.vuelo)}</title><style>
@page{size:letter;margin:16mm}body{font:12px/1.45 Inter,Helvetica,Arial,sans-serif;color:#0a0a0b;margin:0}h1{font-size:24px;letter-spacing:-.02em;margin:0}h2{font-size:13px;margin:18px 0 6px}p{margin:2px 0}.g{color:#55555c}
table{width:100%;border-collapse:collapse}th{text-align:left;font-weight:600;color:#55555c;border-bottom:1px solid #0a0a0b;padding:4px 8px 4px 0}td{padding:5px 8px 5px 0;border-bottom:1px solid #e2e2e6;vertical-align:top}th.d,td.d{text-align:right;padding-right:22px}th:last-child,td:last-child{padding-right:0}tr{break-inside:avoid}
.f{display:flex;gap:40px;margin-top:46px}.f div{flex:1;border-top:1px solid #0a0a0b;padding-top:5px}</style></head><body>
<h1>Cierre del vuelo ${h(a.vuelo)}</h1><p class="g">${h([v?.aerolinea, v?.origen, fechaLarga(a.fecha || v?.fecha || hoyBogota()), v?.posicion ? `posición ${v.posicion}` : ''].filter(Boolean).join(' · '))}</p>
<h2>Lo que llegó</h2>${tabla(['', 'Esperado', 'Recibido', 'Diferencia'], d.llegada.map((x) => [...x]), [1, 2])}
<h2>Tiempos</h2><p>${d.linea.map(([t, x]) => `${h(t)} ${h(x)}`).join(' · ')}${d.total === null ? '' : ` · <b>${h(minTxt(d.total))} en total</b>`}</p>
<h2>Personas</h2><p>${h(d.quienes.join(', ') || '—')}</p>${d.turno.length ? `<p class="g">En turno: ${h(d.turno.join(', '))}</p>` : ''}
<h2>Equipos</h2>${d.equipos.length ? tabla(['Equipo', 'Proveedor', 'Cantidad', 'Tiempo', 'Costo'], [...d.equipos.map((e) => [e.equipo, e.proveedor, num(e.cantidad), tiempoDe(e) || '—', cop(e.costoCop || e.porPagar)]), ['Total', '', '', '', cop(d.costo)]], [2, 4]) : '<p>No se usaron equipos.</p>'}
<h2>Guías${d.manifiesto ? ` del manifiesto ${h(d.manifiesto)}` : ''}</h2>${d.guias.length ? tabla(['Guía', 'Cliente', 'Piezas', 'Kilos', 'Novedad'], d.guias.map((g) => [g.guia, g.cliente, `${g.rec ?? '—'} de ${num(g.esp)}`, `${g.kRec === null ? '—' : num(g.kRec, 1)} de ${num(g.kEsp, 1)}`, g.novedad || (g.rec !== null && g.rec !== g.esp ? faltaTxt(g.rec - g.esp, 'piezas') : '')]), [2, 3]) : '<p>Sin guías cargadas.</p>'}
${d.cobrar ? `<p><b>${h(cop(d.cobrar))}</b> por cobrar${d.sinTarifa ? `; ${d.sinTarifa} ${d.sinTarifa === 1 ? 'guía' : 'guías'} sin tarifa` : ''}.</p>` : ''}
${d.novedades.length || a.novedades ? `<h2>Novedades</h2>${a.novedades ? `<p>${h(a.novedades)}</p>` : ''}${d.novedades.map((e) => `<p>${h(hhmm(e.hora))} · ${h(e.tipo)}${e.descripcion !== e.tipo ? `: ${h(e.descripcion)}` : ''}</p>`).join('')}` : ''}
${d.tramites.length ? `<h2>Trámites ante la DIAN</h2>${tabla(['Trámite', 'Estado', 'Vence', 'Radicado'], d.tramites.map((t) => [t.tramite, t.estado, t.vence ? fechaHora(t.vence) : '—', t.radicado || '—']))}` : ''}
<div class="f"><div>Operario: ${h(a.operario)}</div><div>Supervisor</div></div><p class="g" style="margin-top:14px">Impreso el ${h(fechaCorta(hoyBogota()))}</p></body></html>`;
}
