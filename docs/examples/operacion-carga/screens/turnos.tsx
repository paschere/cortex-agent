import { useMemo, useState } from 'react';
import { cortex } from '@cortex/app-sdk';
import { Check, ChevronLeft, ChevronRight, Clock3, Download, Pencil, Plus, TriangleAlert, UserRound } from 'lucide-react';
import { Filtros, Titulo } from '../lib/Calma';
import { exportarCsv } from '../lib/csv';
import { T, traerTodo, useCarga, useRol } from '../lib/datos';
import { isoBogota, msBogota, useAhora } from '../lib/documental';
import { N, cop, fechaCorta, hhmm, minTxt, num } from '../lib/formato';
import { CLASES, extrasMin, excesos, horasTxt, sumar, totalMin, vacias, valorAdicional } from '../lib/horas';
import type { Horas, Marca } from '../lib/horas';
import { usePersonas } from '../lib/tareas';
import { hoyBogota, sumarDias } from '../lib/tiempo';
import { T_PERSONAS, T_SALARIOS, T_TURNOS, aMarca, aPersonaTurno, aSalario, aTurno, finDe, horasPorTurno, inicioDe, olvidado, quincenaDe, tardio } from '../lib/turnos';
import type { PersonaTurno, Salario, Turno } from '../lib/turnos';
import { Boton, Campo, Chip, ErrorCaja, Estado, Hoja, Numero, Pantalla, avisar, useOperacion } from '../lib/ui';

/**
 * TURNOS — quién está trabajando, qué turnos falta aprobar y cuánto se le paga de más a cada quien en la
 * quincena. Las horas extras y los recargos se calculan solos; el supervisor sólo confirma entrada y salida.
 */

interface Ficha extends PersonaTurno {
  documento: string;
}
interface Datos {
  turnos: Turno[];
  personas: Ficha[];
  salarios: Salario[] | null;
}

async function cargar(): Promise<Datos> {
  const [ts, ps, ss] = await Promise.all([
    traerTodo(T_TURNOS, { order: { field: 'entrada', dir: 'desc' } }, 3000),
    traerTodo(T_PERSONAS, {}, 500).catch(() => []),
    traerTodo(T_SALARIOS, {}, 500).catch(() => null),
  ]);
  return { turnos: ts.map(aTurno), personas: ps.map((r) => ({ ...aPersonaTurno(r), documento: T(r.values.documento) })), salarios: ss?.map(aSalario) ?? null };
}

const clave = (t: Turno) => t.personaId || t.persona;
const hora = (ms: number | null) => (ms ? hhmm(new Date(ms).toISOString()) : '—');

/** Lo raro de un turno, en palabras. Vacío = se puede aprobar sin mirar más. */
function dudas(t: Turno, ahora: number): string[] {
  const out: string[] = [];
  if (olvidado(t, ahora)) out.push('No marcó la salida');
  if (tardio(t)) out.push('La marcó sin señal o con otra hora en el celular');
  if (/^fuera/i.test(t.zonaEntrada)) out.push('Entró fuera de la zona');
  const i = inicioDe(t);
  const f = finDe(t);
  if (i && f && f - i > 14 * 3600_000) out.push('Turno de más de 14 horas');
  return out;
}

export default function Turnos() {
  const { rol, nombre } = useRol();
  const ahora = useAhora(30_000);
  const { data, loading, error, refresh } = useCarga(cargar, [], 120_000, [T_TURNOS, T_PERSONAS]);
  const op = useOperacion();
  const [vista, setVista] = useState<'aprobar' | 'quincena'>('aprobar');
  const [ancla, setAncla] = useState(hoyBogota());
  const [editar, setEditar] = useState<Turno | 'nuevo' | null>(null);
  const [persona, setPersona] = useState<string | null>(null);
  const [abierta, setAbierta] = useState<string | null>(null);
  const aprueba = rol === 'supervisor' || rol === 'admin';

  const turnos = useMemo(() => data?.turnos ?? [], [data]);
  const horas = useMemo(() => horasPorTurno(turnos, data?.personas ?? []), [turnos, data]);
  const dentro = turnos.filter((t) => t.estado === 'En turno' && !olvidado(t, ahora));
  const porAprobar = turnos.filter((t) => t.estado === 'Por aprobar' || olvidado(t, ahora)).sort((a, b) => Number(dudas(b, ahora).length > 0) - Number(dudas(a, ahora).length > 0) || (b.entrada ?? 0) - (a.entrada ?? 0));
  const limpios = porAprobar.filter((t) => !dudas(t, ahora).length);

  const q = quincenaDe(ancla);
  const filas = useMemo(() => {
    const por = new Map<string, { id: string; nombre: string; turnos: Turno[]; horas: Horas; valor: number | null; sinAprobar: number; avisos: string[] }>();
    for (const t of turnos.filter((x) => x.fecha >= q.desde && x.fecha <= q.hasta)) {
      const k = clave(t);
      const f = por.get(k) ?? { id: k, nombre: t.persona, turnos: [], horas: vacias(), valor: null, sinAprobar: 0, avisos: [] };
      f.turnos.push(t);
      f.horas = sumar(f.horas, horas.get(t.id) ?? vacias());
      if (t.estado !== 'Aprobado') f.sinAprobar += 1;
      por.set(k, f);
    }
    for (const f of por.values()) {
      f.avisos = excesos(f.turnos.map(aMarca).filter((m): m is Marca => !!m), horas);
      const s = data?.salarios?.find((x) => x.personaId === f.id)?.salario;
      if (s) f.valor = f.turnos.reduce((v, t) => v + valorAdicional(horas.get(t.id) ?? vacias(), s, t.fecha), 0);
    }
    return [...por.values()].sort((a, b) => a.nombre.localeCompare(b.nombre));
  }, [turnos, horas, data, q.desde, q.hasta]);
  const total = filas.reduce((h, f) => sumar(h, f.horas), vacias());
  const valorTotal = filas.reduce((v, f) => v + (f.valor ?? 0), 0);
  const verPlata = !!data?.salarios && rol !== 'supervisor';
  const sinAprobar = filas.reduce((n, f) => n + f.sinAprobar, 0);

  const aprobar = (lista: Turno[]) =>
    op
      .correr(async () => {
        for (const t of lista)
          await cortex.tables.update(T_TURNOS, t.id, { aprobacion: 'Aprobado', aprobado_por: nombre, entrada_aprobada: isoBogota(inicioDe(t) as number), salida_aprobada: isoBogota(finDe(t) as number) });
      }, lista.length === 1 ? 'Turno aprobado.' : `${lista.length} turnos aprobados.`)
      .then(() => refresh());

  const descargar = () =>
    op.correr(async () => {
      const ficha = (id: string) => data?.personas.find((p) => p.personaId === id);
      const h = (m: number) => num(m / 60, 2);
      await exportarCsv(
        `horas-${q.desde}-a-${q.hasta}`,
        ['Persona', 'Documento', 'Turnos', 'Horas totales', ...CLASES.map((c) => c.titulo), ...(verPlata ? ['Pago adicional (COP)'] : []), 'Turnos sin aprobar'],
        filas.map((f) => [f.nombre, ficha(f.id)?.documento ?? '', f.turnos.length, h(totalMin(f.horas)), ...CLASES.map((c) => h(f.horas[c.id])), ...(verPlata ? [f.valor ?? ''] : []), f.sinAprobar]),
      );
    }, 'Archivo listo para Excel.');

  return (
    <Pantalla
      activa="turnos"
      titulo="Turnos"
      sub={data ? (dentro.length ? `${dentro.length} ${dentro.length === 1 ? 'persona está' : 'personas están'} trabajando ahora` : 'Nadie está en turno ahora') : undefined}
      acciones={aprueba ? <Boton onClick={() => setEditar('nuevo')} icono={<Plus size={17} />}>Agregar turno</Boton> : undefined}
    >
      {dentro.length ? (
        <ul className="tu-dentro" aria-label="En turno ahora">
          {dentro.map((t) => (
            <li key={t.id}>
              <b>{t.persona}</b>
              <span>desde las {hora(t.entrada)} · {minTxt((ahora - (t.entrada as number)) / 60_000)}</span>
            </li>
          ))}
        </ul>
      ) : null}

      <Filtros valor={vista} onChange={setVista} opciones={[{ id: 'aprobar', texto: 'Por aprobar', n: porAprobar.length }, { id: 'quincena', texto: 'Horas de la quincena' }]} />
      {op.error ? <ErrorCaja mensaje={op.error} /> : null}

      <Estado
        cargando={loading}
        error={error}
        vacio={!data || (vista === 'aprobar' ? !porAprobar.length : false)}
        tituloVacio="Turnos al día"
        textoVacio={<p>No hay turnos por aprobar. Cuando alguien marque su salida, aparece aquí.</p>}
        reintentar={() => void refresh()}
      >
        {vista === 'aprobar' ? (
          <>
            {aprueba && limpios.length > 1 ? (
              <div className="tu-todos">
                <span className="cm-tx"><b>{limpios.length} turnos sin nada raro</b><span>Entraron en la zona y marcaron la salida.</span></span>
                <Boton tono="primario" disabled={op.ocupado} onClick={() => void aprobar(limpios)} icono={<Check size={18} />}>{op.ocupado ? 'Aprobando…' : `Aprobar los ${limpios.length}`}</Boton>
              </div>
            ) : null}
            <ul className="cm-ficha tu-lista">
              {(aprueba && limpios.length > 1 ? porAprobar.filter((t) => dudas(t, ahora).length || !finDe(t)) : porAprobar).map((t) => {
                const h = horas.get(t.id) ?? vacias();
                const d = dudas(t, ahora);
                return (
                  <li key={t.id}>
                    <span className="cm-tx"><b>{t.persona}</b><span>{fechaCorta(t.fecha)}</span></span>
                    <span className="tu-horas">
                      <b>{hora(inicioDe(t))} a {hora(finDe(t))}</b>
                      <span>{finDe(t) ? horasTxt(totalMin(h)) : 'Falta la salida'}{extrasMin(h) ? ` · ${horasTxt(extrasMin(h))} extra` : ''}</span>
                    </span>
                    <span className="tu-dudas">{d.map((x) => <Chip key={x} tono="warn">{x}</Chip>)}</span>
                    {aprueba ? (
                      <span className="tu-bot">
                        <Boton onClick={() => setEditar(t)} icono={<Pencil size={16} />}>Corregir</Boton>
                        {finDe(t) ? <Boton tono={d.length ? undefined : 'ok'} disabled={op.ocupado} onClick={() => void aprobar([t])} icono={<Check size={17} />}>Aprobar</Boton> : null}
                      </span>
                    ) : null}
                  </li>
                );
              })}
            </ul>
            {aprueba && limpios.length > 1 ? (
              // Los turnos sin nada raro van juntos y compactos: el «Aprobar los N» de arriba los cubre.
              <details className="tu-limpios">
                <summary>
                  <span className="cm-tx"><b>{limpios.length} sin novedad</b><span>Toca uno para revisarlo o corregirlo</span></span>
                </summary>
                <ul className="cm-ficha tu-lista tu-compacta">
                  {limpios.map((t) => {
                    const h = horas.get(t.id) ?? vacias();
                    return (
                      <li key={t.id}>
                        <button type="button" className="tu-fila" onClick={() => setEditar(t)}>
                          <b>{t.persona}</b>
                          <span>{fechaCorta(t.fecha)} · {hora(inicioDe(t))} a {hora(finDe(t))} · {horasTxt(totalMin(h))}{extrasMin(h) ? ` · ${horasTxt(extrasMin(h))} extra` : ''}</span>
                        </button>
                        <Boton chico disabled={op.ocupado} onClick={() => void aprobar([t])} icono={<Check size={15} />}>Aprobar</Boton>
                      </li>
                    );
                  })}
                </ul>
              </details>
            ) : null}
          </>
        ) : (
          <>
            <div className="tu-periodo">
              <Boton aria-label="Quincena anterior" onClick={() => setAncla(sumarDias(q.desde, -1))} icono={<ChevronLeft size={18} />} />
              <b>{fechaCorta(q.desde).replace(/^\S+ /, '')} a {fechaCorta(q.hasta).replace(/^\S+ /, '')}</b>
              <Boton aria-label="Quincena siguiente" disabled={q.hasta >= hoyBogota()} onClick={() => setAncla(sumarDias(q.hasta, 1))} icono={<ChevronRight size={18} />} />
              <Boton tono="primario" disabled={!filas.length || op.ocupado} onClick={() => void descargar()} icono={<Download size={17} />}>Descargar para Excel</Boton>
            </div>
            <div className="tu-cifras cm-ficha">
              <div><span>Horas trabajadas</span><b>{horasTxt(totalMin(total))}</b></div>
              <div><span>Horas extras</span><b>{horasTxt(extrasMin(total))}</b></div>
              {verPlata ? <div><span>Para pagar además del salario</span><b>{cop(valorTotal)}</b></div> : <div><span>Personas</span><b>{filas.length}</b></div>}
            </div>
            {sinAprobar ? <p className="tu-ojo"><TriangleAlert size={17} aria-hidden="true" /> {sinAprobar} {sinAprobar === 1 ? 'turno está sin aprobar: la cifra puede cambiar.' : 'turnos están sin aprobar: las cifras pueden cambiar.'}</p> : null}
            {!filas.length ? <p className="oc-sub" style={{ marginTop: 16 }}>Nadie marcó turno en esta quincena.</p> : null}
            <ul className="cm-ficha tu-gente">
              {filas.map((f) => {
                const abre = abierta === f.id;
                return (
                  <li key={f.id}>
                    <button type="button" className="tu-fila" aria-expanded={abre} onClick={() => setAbierta(abre ? null : f.id)}>
                      <span className="cm-tx"><b>{f.nombre}</b><span>{f.turnos.length} {f.turnos.length === 1 ? 'turno' : 'turnos'}{f.sinAprobar ? ` · ${f.sinAprobar} sin aprobar` : ''}</span></span>
                      <span className="tu-n"><small>Total</small>{horasTxt(totalMin(f.horas))}</span>
                      <span className="tu-n"><small>Extras</small>{extrasMin(f.horas) ? horasTxt(extrasMin(f.horas)) : '—'}</span>
                      {verPlata ? <span className="tu-n"><small>Adicional</small>{f.valor === null ? 'Falta salario' : cop(f.valor)}</span> : null}
                      <ChevronRight size={18} aria-hidden="true" className={abre ? 'gira' : ''} />
                    </button>
                    {abre ? (
                      <div className="tu-detalle">
                        {f.avisos.map((x) => <p key={x} className="tu-ojo"><TriangleAlert size={17} aria-hidden="true" /> {x}. La ley permite 2 al día y 12 a la semana.</p>)}
                        <dl>
                          {CLASES.filter((c) => f.horas[c.id]).map((c) => <div key={c.id}><dt>{c.titulo}</dt><dd>{horasTxt(f.horas[c.id])}</dd></div>)}
                        </dl>
                        <Boton onClick={() => setPersona(f.id)} icono={<UserRound size={17} />}>{verPlata ? 'Documento, jornada y salario' : 'Documento y jornada'}</Boton>
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
            <Titulo>Cómo se calcula</Titulo>
            <p className="oc-sub" style={{ margin: '0 4px', maxWidth: 720 }}>
              Es extra lo que pasa de la jornada del día de cada persona o de 42 horas en la semana. La noche va de 7 p. m. a 6 a. m. Recargos: noche 35 %, domingo o festivo 90 %, extra de día 25 % y extra de noche 75 %.
            </p>
          </>
        )}
      </Estado>

      {editar ? <FormTurno t={editar === 'nuevo' ? null : editar} por={nombre} onCerrar={() => setEditar(null)} onListo={async () => { setEditar(null); await refresh(); }} /> : null}
      {persona ? (
        <FormPersona
          id={persona}
          nombre={turnos.find((t) => clave(t) === persona)?.persona ?? ''}
          ficha={data?.personas.find((p) => p.personaId === persona)}
          salario={verPlata ? (data?.salarios?.find((s) => s.personaId === persona) ?? null) : undefined}
          puedeFicha={aprueba}
          onCerrar={() => setPersona(null)}
          onListo={async () => { setPersona(null); await refresh(); }}
        />
      ) : null}
    </Pantalla>
  );
}

/** Corrige un turno (o agrega el que nadie marcó) y lo deja aprobado. */
function FormTurno({ t, por, onCerrar, onListo }: { t: Turno | null; por: string; onCerrar: () => void; onListo: () => Promise<void> }) {
  const i = t ? inicioDe(t) : null;
  const f = t ? finDe(t) : null;
  const { personas } = usePersonas();
  const [quien, setQuien] = useState('');
  const [fecha, setFecha] = useState(t?.fecha || hoyBogota());
  const [entra, setEntra] = useState(i ? hora(i) : '');
  const [sale, setSale] = useState(f ? hora(f) : '');
  const [descanso, setDescanso] = useState(t?.descanso ? String(t.descanso) : '');
  const [nota, setNota] = useState(t?.nota ?? '');
  const op = useOperacion();
  const ini = msBogota(fecha, entra);
  const mismo = msBogota(fecha, sale);
  // Si sale antes de la hora de entrada, fue al día siguiente.
  const fin = ini !== null && mismo !== null ? (mismo <= ini ? mismo + 86_400_000 : mismo) : null;
  const p = personas.find((x) => x.ref === quien);
  const listo = ini !== null && fin !== null && (t || p);
  return (
    <Hoja titulo={t ? `Turno de ${t.persona}` : 'Agregar un turno'} onCerrar={onCerrar}>
      <div className="oc-form">
        {t ? (
          <p className="oc-sub">Marcó de {hora(t.entrada)} a {hora(t.salida)}. Lo que marcó queda guardado; aquí se pone la hora que vale para el pago.</p>
        ) : (
          <Campo etiqueta="Persona">
            <select value={quien} onChange={(e) => setQuien(e.target.value)}>
              <option value="">Elige…</option>
              {personas.map((x) => <option key={x.ref} value={x.ref}>{x.name}</option>)}
            </select>
          </Campo>
        )}
        <Campo etiqueta="Día en que entró"><input type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} /></Campo>
        <div className="oc-fila2">
          <Campo etiqueta="Entró"><input type="time" value={entra} onChange={(e) => setEntra(e.target.value)} /></Campo>
          <Campo etiqueta="Salió"><input type="time" value={sale} onChange={(e) => setSale(e.target.value)} /></Campo>
        </div>
        {ini !== null && fin !== null ? <p className="tu-queda"><Clock3 size={17} aria-hidden="true" /> {horasTxt((fin - ini) / 60_000 - N(descanso))}{mismo !== fin ? ', sale al día siguiente' : ''}</p> : null}
        <Campo etiqueta="Minutos de descanso que no se pagan"><Numero valor={descanso} onChange={setDescanso} placeholder="0" /></Campo>
        <Campo etiqueta="Nota (opcional)"><textarea rows={2} value={nota} onChange={(e) => setNota(e.target.value)} placeholder="Por qué se corrigió" /></Campo>
        {op.error ? <ErrorCaja mensaje={op.error} /> : null}
        <Boton
          tono="primario"
          disabled={!listo || op.ocupado}
          onClick={async () => {
            const v = { fecha, entrada_aprobada: isoBogota(ini as number), salida_aprobada: isoBogota(fin as number), descanso_min: N(descanso), nota_supervisor: nota.trim(), aprobacion: 'Aprobado', aprobado_por: por };
            const ok = await op.correr(
              () => (t ? cortex.tables.update(T_TURNOS, t.id, v) : cortex.tables.insert(T_TURNOS, { ...v, persona: p?.name, persona_id: p?.ref, entrada: v.entrada_aprobada, salida: v.salida_aprobada })),
              'Turno aprobado.',
            );
            if (ok) await onListo();
          }}
        >
          {op.ocupado ? 'Guardando…' : 'Guardar y aprobar'}
        </Boton>
      </div>
    </Hoja>
  );
}

function FormPersona({ id, nombre, ficha, salario, puedeFicha, onCerrar, onListo }: { id: string; nombre: string; ficha?: Ficha; salario?: Salario | null; puedeFicha: boolean; onCerrar: () => void; onListo: () => Promise<void> }) {
  const [doc, setDoc] = useState(ficha?.documento ?? '');
  const [dia, setDia] = useState(String(ficha?.horasDia ?? 8));
  const [sal, setSal] = useState(salario ? String(salario.salario) : '');
  const op = useOperacion();
  return (
    <Hoja titulo={nombre} onCerrar={onCerrar}>
      <div className="oc-form">
        <Campo etiqueta="Documento"><input type="text" inputMode="numeric" disabled={!puedeFicha} value={doc} onChange={(e) => setDoc(e.target.value)} /></Campo>
        <Campo etiqueta="Horas de jornada al día" ayuda="Lo que pase de aquí es extra."><Numero disabled={!puedeFicha} valor={dia} onChange={setDia} /></Campo>
        {salario === undefined ? null : <Campo etiqueta="Salario mensual en pesos" ayuda="Sólo lo ve gerencia."><Numero valor={sal} onChange={setSal} /></Campo>}
        {op.error ? <ErrorCaja mensaje={op.error} /> : null}
        <Boton
          tono="primario"
          disabled={op.ocupado}
          onClick={async () => {
            const ok = await op.correr(async () => {
              if (puedeFicha) {
                const v = { persona: nombre, persona_id: id, documento: doc.trim(), horas_dia: N(dia) || 8 };
                await (ficha ? cortex.tables.update(T_PERSONAS, ficha.id, v) : cortex.tables.insert(T_PERSONAS, v));
              }
              if (salario !== undefined && sal.trim()) {
                const v = { persona: nombre, persona_id: id, salario_mensual: N(sal) };
                await (salario ? cortex.tables.update(T_SALARIOS, salario.id, v) : cortex.tables.insert(T_SALARIOS, v));
              }
            }, 'Guardado.');
            if (ok) await onListo();
            else avisar('No se pudo guardar.');
          }}
        >
          {op.ocupado ? 'Guardando…' : 'Guardar'}
        </Boton>
      </div>
    </Hoja>
  );
}
