import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { cortex } from '@cortex/app-sdk';
import { Check, ClipboardCopy, FileSpreadsheet, FileText, Printer, MessageCircle, PackageCheck, PackageX, Pencil, Plus, Sparkles } from 'lucide-react';
import type { Guia, Prealerta, Vuelo } from './datos';
import { Adjuntos, Boton, Campo, Chip, ErrorCaja, SelectorArchivo, Tabla, avisar, confirmar, subirArchivo, useOperacion } from './ui';
import { Pliegue } from './Calma';
import { CuentaRegresiva, FaltaAplicar, porVencimiento } from './PiezasDoc';
import { fueraDeMargen } from './estados';
import { hoyBogota } from './tiempo';
import { fechaHora, hhmm, kg, num } from './formato';
import { normNombre } from './manifiesto';
import { porRelacion } from './datos';
import { MIME_XLSX_1207, faltaEn1207, formulario1207, html1207, nombre1207, totales1207, xlsx1207 } from './formulario1207';
import {
  CANALES_AVISO,
  ESTADOS_AVISO,
  REQUERIDO,
  TIPOS_AVISO,
  TONO_AVISO,
  TONO_CRUCE_DOC,
  aplicarCruce,
  armarBorrador,
  asegurarTramites,
  copiar,
  enlaceWa,
  esActivo,
  faltantesDe,
  hace,
  hayCampo,
  hayTabla,
  isoBogota,
  numeroWa,
  resumenCruce,
  semaforo,
  sinConfirmar,
  soloExistentes,
  sugerirAvisos,
  textoPedirDocumentos,
  useAhora,
} from './documental';
import type { AvisoCliente, ClienteContacto, Esquema, FilaCruce, Plazo, Tramite } from './documental';

/**
 * Pasos del vuelo para el documental: diferencias, DIAN y clientes.
 * Cortex nunca envía nada a la DIAN ni a los clientes: arma borradores y textos, y la persona
 * los carga en MUISCA o los manda por su propio WhatsApp o correo.
 */

/* ───────────── Diferencias ───────────── */

/**
 * Guarda el cruce solo, una vez por resultado: el documental no tiene que acordarse de «guardar el cruce».
 * Espera a que el vuelo esté contado y confirmado; antes de eso cambiaría a cada rato. Si falla, queda el botón.
 */
export function useCruceGuardado(vuelo: Vuelo | undefined, guias: Guia[], filas: FilaCruce[], esq: Esquema | undefined, puede: boolean, onCambio: () => void | Promise<void>): { fallo: boolean } {
  const visto = useRef('');
  const [fallo, setFallo] = useState(false);
  const ref = useRef(onCambio);
  ref.current = onCambio;
  useEffect(() => {
    if (!vuelo || !esq?.listo || !puede || !guias.length || !['Recibido', 'Cerrado'].includes(vuelo.estado) || sinConfirmar(guias, vuelo).length) return;
    const firma = `${vuelo.id}|${filas.map((f) => `${f.clave}:${f.estado}:${f.kilosRec}:${f.piezasRec}:${f.clienteId}`).join(',')}`;
    if (visto.current === firma) return;
    visto.current = firma;
    aplicarCruce(vuelo, filas, esq)
      .then((x) => {
        setFallo(false);
        return x.escritos ? ref.current() : undefined;
      })
      .catch(() => setFallo(true));
  }, [vuelo, guias, filas, esq, puede]);
  return { fallo };
}

const cifra = (kilos: number | null, piezas: number | null): ReactNode =>
  kilos === null && piezas === null ? '—' : (
    <>
      {kilos === null ? '' : kg(kilos)}
      {piezas === null ? null : <small>{num(piezas)} {piezas === 1 ? 'pieza' : 'piezas'}</small>}
    </>
  );

/** La diferencia en una frase. Las cifras ya se ven debajo, así que no se repiten. */
function quePaso(f: FilaCruce): string {
  const de = (rec: number | null, base: number | null, unidad: (n: number) => string) => (rec === null || base === null || Math.abs(rec - base) < 0.05 ? '' : `${unidad(Math.abs(rec - base))} ${rec < base ? 'menos' : 'más'}`);
  const piezas = (n: number) => `${num(n)} ${n === 1 ? 'pieza' : 'piezas'}`;
  const llego = f.kilosRec || f.piezasRec ? [de(f.kilosRec, f.kilosMan ?? f.kilosPre, kg), de(f.piezasRec, f.piezasMan ?? f.piezasPre, piezas)].filter(Boolean) : [];
  const anuncio = llego.length ? [] : [de(f.kilosMan, f.kilosPre, kg), de(f.piezasMan, f.piezasPre, piezas)].filter(Boolean);
  const otras = f.notas.filter((n) => !/^(kilos|piezas)\b/i.test(n));
  const frases = [...otras, llego.length ? `Llegaron ${llego.join(' y ')}` : '', anuncio.length && f.estado === 'Diferencia' ? `El manifiesto dice ${anuncio.join(' y ')} que lo anunciado` : ''].filter(Boolean);
  return `${(frases.length ? frases : f.notas).join('. ')}.`;
}

export function PasoDiferencias({
  vuelo,
  guias,
  filas,
  esq,
  puede,
  falloGuardado,
  onCambio,
  onGuia,
  onAgregar,
}: {
  vuelo: Vuelo;
  guias: Guia[];
  filas: FilaCruce[];
  esq: Esquema;
  puede: boolean;
  falloGuardado: boolean;
  onCambio: () => void | Promise<void>;
  onGuia: (g: Guia) => void;
  onAgregar: (p: Prealerta) => void;
}) {
  const r = useMemo(() => resumenCruce(filas), [filas]);
  const op = useOperacion();
  const [progreso, setProgreso] = useState('');
  const faltan = sinConfirmar(guias, vuelo);
  const malas = filas.filter((f) => f.estado !== 'Coincide');
  const total = (f: (x: FilaCruce) => number | null) => filas.reduce((a, x) => a + (f(x) ?? 0), 0);
  const manifiesto = guias.reduce((a, g) => a + g.kilosEsp, 0);
  const m = fueraDeMargen({ kilosEsp: manifiesto, kilosRec: vuelo.kilosRec, palletsEsp: 0, palletsRec: null, margenKilosPct: vuelo.margenKilos, margenPallets: vuelo.margenPallets });

  const llegaron = async () => {
    if (m.kilos && !(await confirmar(`En plataforma contaron ${kg(vuelo.kilosRec ?? 0)} y el manifiesto dice ${kg(manifiesto)}. ¿Seguro que ${faltan.length === 1 ? 'esta guía llegó completa' : `estas ${faltan.length} guías llegaron completas`}?`, 'Sí, llegaron completas'))) return;
    const ok = await op.correr(async () => {
      let i = 0;
      for (const g of faltan) {
        i += 1;
        setProgreso(`Guardando ${i} de ${faltan.length}…`);
        await cortex.tables.update('prefacturacion', g.id, { kilos_recibidos: g.kilosEsp, piezas_recibidas: g.piezasEsp });
      }
    }, 'Listo: quedó confirmado lo que llegó.');
    setProgreso('');
    if (!ok) avisar('No se pudieron guardar todas. Vuelve a intentarlo: sigue con las que faltan.');
    await onCambio();
  };
  const noVino = async (g: Guia) => {
    if (!(await confirmar(`¿La guía ${g.guia} no llegó en este vuelo?`, 'No llegó'))) return;
    const ok = await op.correr(() => cortex.tables.update('prefacturacion', g.id, { kilos_recibidos: 0, piezas_recibidas: 0 }), 'Anotada como no llegó.');
    if (ok) await onCambio();
  };

  if (!filas.length) return <p className="oc-sub">Aquí se compara lo anunciado, lo del manifiesto y lo que llegó. Primero carga el manifiesto.</p>;
  return (
    <>
      {op.error ? <ErrorCaja mensaje={op.error} /> : null}
      {faltan.length ? (
        <>
          <p className="dc-intro">En plataforma contaron el total del vuelo. Di qué guías llegaron distinto; las demás se confirman de una vez.</p>
          <div className="dc-tres">
            <div><span>Dice el manifiesto</span><b>{kg(manifiesto)}</b></div>
            <div><span>Contaron en plataforma</span><b className={m.kilos ? 'bad' : ''}>{vuelo.kilosRec === null ? '—' : kg(vuelo.kilosRec)}</b></div>
          </div>
          <ul className="dc-lista dentro">
            {faltan.map((g) => (
              <li key={g.id}>
                <span className="cm-tx">
                  <b>{g.guia}</b>
                  <span>{[g.cliente, `${num(g.piezasEsp)} piezas`, kg(g.kilosEsp)].filter(Boolean).join(' · ')}</span>
                </span>
                {puede ? (
                  <span className="dc-bot">
                    <Boton chico disabled={op.ocupado} onClick={() => onGuia(g)} icono={<Pencil size={14} />}>Llegó distinto</Boton>
                    <Boton chico tono="suave" disabled={op.ocupado} onClick={() => void noVino(g)} icono={<PackageX size={15} />}>No llegó</Boton>
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
          {puede ? (
            <Boton tono="primario" disabled={op.ocupado} onClick={() => void llegaron()} icono={<PackageCheck size={18} />}>
              {progreso || (faltan.length === guias.length ? 'Todo llegó como dice el manifiesto' : faltan.length === 1 ? 'La que falta llegó bien' : `Las otras ${faltan.length} llegaron bien`)}
            </Boton>
          ) : null}
        </>
      ) : null}

      {malas.length ? (
        <>
          {faltan.length ? <h3>Diferencias encontradas</h3> : <p className="dc-intro">{r.coinciden ? `${num(r.coinciden)} de ${num(r.total)} guías cuadran. ` : ''}Corrige lo que sea un error. Al informe de la DIAN sólo va lo que difiere del manifiesto.</p>}
          <ul className="dc-difs">
            {malas.map((f) => (
              <li key={f.clave}>
                <div className="dc-dif-top">
                  <span className="cm-tx">
                    <b>{f.guia}</b>
                    <span>{f.cliente || 'Sin cliente'}</span>
                  </span>
                  <Chip tono={TONO_CRUCE_DOC[f.estado] ?? 'neutral'}>{f.estado === 'Sobrante' ? 'Sin prealerta' : f.estado}</Chip>
                </div>
                <p>{quePaso(f)}</p>
                {f.aduana ? <p className="dc-aduana"><b>Va en el informe de la DIAN:</b> {f.notaAduana}.</p> : <p className="oc-sub">Se aclara con el cliente; no va en el informe de la DIAN.</p>}
                <dl>
                  <div><dt>Anunciado</dt><dd>{cifra(f.kilosPre, f.piezasPre)}</dd></div>
                  <div><dt>Manifiesto</dt><dd>{cifra(f.kilosMan, f.piezasMan)}</dd></div>
                  <div><dt>Llegó</dt><dd>{cifra(f.kilosRec, f.piezasRec)}</dd></div>
                </dl>
                {puede && f.g ? <Boton chico onClick={() => f.g && onGuia(f.g)} icono={<Pencil size={14} />}>Corregir la guía</Boton> : null}
                {puede && !f.g && f.pre ? <Boton chico onClick={() => f.pre && onAgregar(f.pre)} icono={<Plus size={15} />}>Agregarla al vuelo</Boton> : null}
              </li>
            ))}
          </ul>
        </>
      ) : !faltan.length ? (
        <div className="cp-cuadra"><Check size={20} /> {['Recibido', 'Cerrado'].includes(vuelo.estado) ? 'Todo cuadra' : 'Hasta ahora todo cuadra'}: {num(filas.length)} {filas.length === 1 ? 'guía' : 'guías'}.</div>
      ) : null}

      {puede && falloGuardado ? (
        <Boton disabled={op.ocupado} onClick={() => void op.correr(() => aplicarCruce(vuelo, filas, esq), 'Comparación guardada.').then((ok) => (ok ? onCambio() : undefined))}>
          {op.ocupado ? 'Guardando…' : 'Guardar esta comparación'}
        </Boton>
      ) : null}

      <Pliegue titulo="Ver todas las guías lado a lado" nota={num(filas.length)}>
        <Tabla
          columnas={[{ t: 'Guía' }, { t: 'Cliente' }, { t: 'Anunciado (kg)', n: true }, { t: 'Manifiesto (kg)', n: true }, { t: 'Llegó (kg)', n: true }, { t: '' }]}
          pie={
            <tr>
              <td colSpan={2}>{num(filas.length)} {filas.length === 1 ? 'guía' : 'guías'}</td>
              <td className="n">{num(total((f) => f.kilosPre), 1)}</td>
              <td className="n">{num(total((f) => f.kilosMan), 1)}</td>
              <td className="n">{num(total((f) => f.kilosRec), 1)}</td>
              <td />
            </tr>
          }
        >
          {filas.map((f) => (
            <tr key={f.clave}>
              <td className="oc-mono"><b>{f.guia}</b></td>
              <td>{f.cliente || '—'}</td>
              <td className="n">{f.kilosPre === null ? '—' : num(f.kilosPre, 1)}</td>
              <td className="n">{f.kilosMan === null ? '—' : num(f.kilosMan, 1)}</td>
              <td className="n">{f.kilosRec === null ? '—' : num(f.kilosRec, 1)}</td>
              <td><Chip tono={TONO_CRUCE_DOC[f.estado] ?? 'neutral'}>{f.estado === 'Sobrante' ? 'Sin prealerta' : f.estado}</Chip></td>
            </tr>
          ))}
        </Tabla>
      </Pliegue>
    </>
  );
}

/* ───────────── Fin del descargue ───────────── */

export function FinDescargue({ vuelo, plazos, esq, puede, onCambio }: { vuelo: Vuelo; plazos: Plazo[]; esq: Esquema; puede: boolean; onCambio: () => void | Promise<void> }) {
  const op = useOperacion();
  const [cambiar, setCambiar] = useState(false);
  const [fecha, setFecha] = useState(vuelo.finDescargueFecha || vuelo.fecha || hoyBogota());
  const [hora, setHora] = useState(hhmm(vuelo.finDescargueHora));
  if (!hayCampo(esq, 'vuelos', 'fin_descargue_fecha') || !hayCampo(esq, 'vuelos', 'fin_descargue_hora')) return <p className="oc-sub">Falta aplicar los campos de fin de descargue del vuelo.</p>;

  const guardar = async (f: string, h: string) => {
    const ok = await op.correr(async () => {
      await cortex.tables.update('vuelos', vuelo.id, { fin_descargue_fecha: f, fin_descargue_hora: h });
      const n = await asegurarTramites({ ...vuelo, finDescargueFecha: f, finDescargueHora: h }, plazos, esq);
      if (n) avisar(n === 1 ? 'Empezó a correr 1 plazo de la DIAN.' : `Empezaron a correr ${n} plazos de la DIAN.`);
    }, 'Fin del descargue guardado.');
    if (!ok) return;
    setCambiar(false);
    await onCambio();
  };

  if (vuelo.finDescargueHora && !cambiar)
    return (
      <span className="dc-valor">
        <b>{hhmm(vuelo.finDescargueHora)}</b>
        {puede ? <Boton chico tono="suave" onClick={() => setCambiar(true)}>Cambiar</Boton> : null}
      </span>
    );
  if (!puede) return <span className="dc-valor">Sin anotar</span>;
  return (
    <div className="dc-hora">
      {op.error ? <ErrorCaja mensaje={op.error} /> : null}
      <input type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} aria-label="Fecha en que terminó el descargue" />
      <input type="time" value={hora} onChange={(e) => setHora(e.target.value)} aria-label="Hora en que terminó el descargue" />
      <Boton tono="primario" disabled={op.ocupado || !fecha || !hora} onClick={() => void guardar(fecha, hora)}>Guardar</Boton>
      <Boton
        disabled={op.ocupado}
        onClick={() => {
          const iso = isoBogota(Date.now());
          void guardar(iso.slice(0, 10), iso.slice(11, 16));
        }}
      >
        Terminó ahora
      </Boton>
    </div>
  );
}

/* ───────────── DIAN ───────────── */

export function TabTramites({
  vuelo,
  tramites,
  plazos,
  guias,
  filas,
  esq,
  puede,
  nombre,
  onCambio,
  onConfirmar,
}: {
  vuelo: Vuelo;
  tramites: Tramite[];
  plazos: Plazo[];
  guias: Guia[];
  filas: FilaCruce[];
  esq: Esquema;
  puede: boolean;
  nombre: string;
  onCambio: () => void | Promise<void>;
  onConfirmar: () => void;
}) {
  const ahora = useAhora(15_000);
  const op = useOperacion();
  const faltan = faltantesDe(esq, { tramites_dian: REQUERIDO.tramites_dian ?? [], plazos_dian: REQUERIDO.plazos_dian ?? [] });
  const plazoDe = new Map(plazos.map((p) => [normNombre(p.tramite), p]));
  const ordenados = [...tramites].sort((a, b) => Number(esActivo(b)) - Number(esActivo(a)) || porVencimiento(a, b));
  const porDecir = sinConfirmar(guias, vuelo).length;

  return (
    <>
      <p className="dc-intro">Cortex deja listo cada formulario con los datos del vuelo y lleva la cuenta del plazo. <b>Tú lo presentas en la DIAN</b>: desde aquí no se envía nada.</p>
      <FaltaAplicar faltan={faltan} />
      {op.error ? <ErrorCaja mensaje={op.error} /> : null}
      {porDecir && ordenados.some(esActivo) ? (
        <div className="oc-aviso dc-ojo">
          <span>Falta confirmar qué llegó de {num(porDecir)} {porDecir === 1 ? 'guía' : 'guías'}. Hazlo antes de presentar, para que el informe salga completo.</span>
          <Boton chico onClick={onConfirmar}>Confirmar</Boton>
        </div>
      ) : null}

      {!ordenados.length ? <p className="oc-sub">Los trámites aparecen solos, con su plazo, cuando el vuelo aterriza o termina el descargue.</p> : null}
      {ordenados.map((t, i) => (
        <TarjetaTramite key={t.id} t={t} primero={i === 0} plazo={plazoDe.get(normNombre(t.tramite))} vuelo={vuelo} filas={filas} ahora={ahora} plazos={plazos} esq={esq} puede={puede} nombre={nombre} onCambio={onCambio} />
      ))}

      {puede && hayTabla(esq, 'tramites_dian') ? (
        <Boton
          chico
          tono="suave"
          disabled={op.ocupado}
          onClick={() =>
            void op
              .correr(async () => {
                const n = await asegurarTramites(vuelo, plazos, esq);
                avisar(n ? `${n === 1 ? 'Se creó 1 trámite' : `Se crearon ${n} trámites`}.` : 'No falta ninguno por ahora.');
              })
              .then(() => onCambio())
          }
        >
          ¿Falta algún trámite? Revisar
        </Boton>
      ) : null}
    </>
  );
}

function TarjetaTramite({
  t,
  primero,
  plazo,
  vuelo,
  filas,
  ahora,
  plazos,
  esq,
  puede,
  nombre,
  onCambio,
}: {
  t: Tramite;
  primero: boolean;
  plazo: Plazo | undefined;
  vuelo: Vuelo;
  filas: FilaCruce[];
  ahora: number;
  plazos: Plazo[];
  esq: Esquema;
  puede: boolean;
  nombre: string;
  onCambio: () => void | Promise<void>;
}) {
  const s = semaforo(t, ahora, plazo?.avisarHorasAntes ?? 3);
  const op = useOperacion();
  const [borrador, setBorrador] = useState(t.borrador);
  const [notas, setNotas] = useState(t.notas);
  const [radicado, setRadicado] = useState(t.radicado);
  const [armando, setArmando] = useState(false);
  const [copiado, setCopiado] = useState(false);
  const cerrado = t.estado === 'Presentado' || t.estado === 'No aplica';
  const armado = !!borrador.trim();
  // El informe de descargue se llena en la pantalla del formato 1207 de la DIAN: lo dejamos armado en ese mismo orden.
  const esInforme = /informe/i.test(t.tramite) && !/justific/i.test(t.tramite);
  const [inicio, setInicio] = useState('');
  useEffect(() => {
    if (!esInforme) return;
    let vivo = true;
    void porRelacion('eventos_operacion', 'vuelo', vuelo.id)
      .then((rs) => {
        const ini = rs
          .map((r) => r.values)
          .filter((x) => String(x.tipo) === 'Comienzo desempaque' && x.fecha)
          .map((x) => `${String(x.fecha).slice(0, 10)} ${String(x.hora ?? '').slice(0, 5)}`.trim())
          .sort()[0];
        if (vivo) setInicio(ini ?? '');
      })
      .catch(() => undefined);
    return () => {
      vivo = false;
    };
  }, [esInforme, vuelo.id]);
  const f1207 = useMemo(() => formulario1207(vuelo, filas, inicio), [vuelo, filas, inicio]);
  const falta1207 = faltaEn1207(f1207);
  const t1207 = totales1207(f1207);
  const imprimir1207 = async () => {
    const html = html1207(f1207);
    const ui = cortex.ui as { print?: (h: string, o?: { title?: string }) => Promise<void> };
    try {
      if (typeof ui.print !== 'function') throw new Error('sin impresión');
      await ui.print(html, { title: nombre1207(f1207) });
    } catch {
      await cortex.ui.download(`${nombre1207(f1207)}.html`, html, 'text/html').catch(() => undefined);
      avisar('Se descargó el formulario: ábrelo e imprímelo o guárdalo como PDF.');
    }
  };
  const excel1207 = () => void op.correr(async () => cortex.ui.download(`${nombre1207(f1207)}.xlsx`, await xlsx1207(f1207), MIME_XLSX_1207));
  const bloque1207 = esInforme ? (
    <div className="dc-1207">
      <p>
        <b>Formato 1207 listo</b>, con el orden de la pantalla de la DIAN: {num(f1207.documentos.length)} {f1207.documentos.length === 1 ? 'documento' : 'documentos'}, {num(t1207.bultos)} bultos y {kg(t1207.peso)} descargados
        {t1207.conInconsistencia ? `, ${t1207.conInconsistencia} con inconsistencia` : ', sin inconsistencias'}.
      </p>
      {falta1207.length ? <p className="oc-aviso">Antes de presentarlo falta {falta1207.join(', ')}.</p> : null}
      <div className="oc-btns">
        <Boton tono="primario" onClick={() => void imprimir1207()} icono={<Printer size={16} />}>Ver e imprimir (PDF)</Boton>
        <Boton disabled={op.ocupado} onClick={excel1207} icono={<FileSpreadsheet size={16} />}>Descargar en Excel</Boton>
      </div>
    </div>
  ) : null;

  const armar = async () => {
    if (armado && !(await confirmar('Ya hay un texto. ¿Armar uno nuevo y reemplazarlo?', 'Reemplazar'))) return;
    setArmando(true);
    const r = await armarBorrador(vuelo, filas, t.tramite);
    setBorrador(r.texto);
    setCopiado(false);
    const ok = await op.correr(
      () => cortex.tables.update('tramites_dian', t.id, { borrador: r.texto, ...(t.estado === 'Pendiente' ? { estado: 'En curso' } : {}) }),
      r.conIa ? 'Texto armado. Revísalo.' : 'Texto armado con la plantilla. Revísalo.',
    );
    setArmando(false);
    if (ok) await onCambio();
  };
  const guardarTexto = () => {
    if (borrador !== t.borrador) void op.correr(() => cortex.tables.update('tramites_dian', t.id, { borrador }), 'Texto guardado.').then((ok) => (ok ? onCambio() : undefined));
  };
  const presentar = async () => {
    const ok = await op.correr(
      () => cortex.tables.update('tramites_dian', t.id, { estado: 'Presentado', numero_radicado: radicado.trim(), presentado_por: nombre || undefined, presentado_en: isoBogota(Date.now()) }),
      'Quedó como presentado.',
    );
    if (!ok) return;
    try {
      // Presentar el informe arranca el reloj de lo que depende de él (p. ej. la justificación).
      const n = await asegurarTramites(vuelo, plazos, esq);
      if (n) avisar('Empezó a correr el siguiente plazo.');
    } catch {
      /* se reintenta al volver a abrir el vuelo */
    }
    await onCambio();
  };
  const subir = (
    <SelectorArchivo
      etiqueta={t.soporte.length ? 'Subir otro' : 'Subir el acuse o pantallazo'}
      accept="image/*,application/pdf"
      multiple
      disabled={op.ocupado}
      onArchivos={(fs) =>
        void op
          .correr(async () => {
            for (const f of fs) await subirArchivo(f, { table: 'tramites_dian', id: t.id, field: 'soporte' });
          }, 'Soporte guardado.')
          .then((ok) => (ok ? onCambio() : undefined))
      }
    />
  );

  const cuerpo = cerrado ? (
    <>
      <p className="oc-sub">{t.estado === 'Presentado' ? `Radicado ${t.radicado || '—'} · ${t.presentadoEn ? fechaHora(t.presentadoEn) : ''}${t.presentadoPor ? ` · ${t.presentadoPor}` : ''}` : 'No aplica para este vuelo.'}</p>
      {bloque1207}
      <Adjuntos lista={t.soporte} />
      {puede ? <div className="oc-btns">{subir}</div> : null}
      {armado ? <details className="dc-texto"><summary>Ver el texto presentado</summary><textarea rows={8} value={borrador} readOnly aria-label="Texto presentado" /></details> : null}
    </>
  ) : (
    <ol className="dc-tres-pasos">
      <li className={armado ? 'ok' : 'ya'}>
        <i>{armado ? <Check size={15} /> : 1}</i>
        <div>
          {bloque1207}
          <b>{esInforme ? (armado ? 'Revisa la nota del informe' : 'Si quieres, arma una nota con el resumen') : armado ? 'Revisa el texto' : 'Arma el texto'}</b>
          {armado ? (
            <textarea rows={9} value={borrador} disabled={!puede} onChange={(e) => setBorrador(e.target.value)} onBlur={guardarTexto} aria-label="Texto para MUISCA" />
          ) : (
            <p className="oc-sub">Con los datos del vuelo y las diferencias que encontramos.</p>
          )}
          {puede ? (
            <Boton chico={armado} tono={armado ? 'suave' : 'primario'} disabled={armando || op.ocupado} onClick={() => void armar()} icono={<Sparkles size={16} />}>
              {armando ? 'Armando…' : armado ? 'Armarlo de nuevo' : 'Armar el texto'}
            </Boton>
          ) : null}
        </div>
      </li>
      <li className={copiado ? 'ok' : armado ? 'ya' : ''}>
        <i>{copiado ? <Check size={15} /> : 2}</i>
        <div>
          <b>{esInforme ? 'Pásalo a la pantalla de la DIAN, campo por campo' : 'Cárgalo en MUISCA'}</b>
          {armado ? (
            <Boton
              tono={copiado ? undefined : 'primario'}
              onClick={() =>
                void copiar(borrador).then((ok) => {
                  setCopiado(ok);
                  avisar(ok ? 'Texto copiado. Pégalo en MUISCA.' : 'No se pudo copiar: selecciona el texto y cópialo a mano.');
                })
              }
              icono={<ClipboardCopy size={16} />}
            >
              {copiado ? 'Copiar otra vez' : 'Copiar el texto'}
            </Boton>
          ) : null}
        </div>
      </li>
      <li className={copiado || radicado.trim() ? 'ya' : ''}>
        <i>3</i>
        <div>
          <b>Escribe el radicado que te dio</b>
          {puede ? (
            <div className="dc-hora">
              <input type="text" value={radicado} onChange={(e) => setRadicado(e.target.value)} placeholder="Número de radicado" aria-label="Número de radicado" />
              <Boton tono={radicado.trim() ? 'primario' : undefined} disabled={op.ocupado || !radicado.trim()} onClick={() => void presentar()} icono={<Check size={16} />}>
                Ya lo presenté
              </Boton>
            </div>
          ) : null}
          <Adjuntos lista={t.soporte} />
          {puede ? <div className="oc-btns">{subir}</div> : null}
        </div>
      </li>
    </ol>
  );

  const cabeza = (
    <>
      <FileText size={18} />
      <span className="cm-tx">
        <b>{t.tramite}</b>
        <span>{t.vence && !cerrado ? `Vence ${fechaHora(t.vence)}` : cerrado ? t.estado : 'Sin fecha de vencimiento'}</span>
      </span>
      <CuentaRegresiva t={t} ahora={ahora} avisarHoras={plazo?.avisarHorasAntes} />
    </>
  );
  return (
    <details className={`dc-tramite ${s.vencido && !cerrado ? 'bad' : ''}`} open={primero && !cerrado}>
      <summary>{cabeza}</summary>
      <div>
        {op.error ? <ErrorCaja mensaje={op.error} /> : null}
        {cuerpo}
        <details className="dc-texto">
          <summary>Notas y de dónde sale el plazo</summary>
          <p className="oc-sub">
            {t.desdeEvento ? `Se cuenta desde: ${t.desdeEvento.toLowerCase()}${t.inicio ? `, ${fechaHora(t.inicio)}` : ''}. ` : ''}
            {plazo?.descripcion ?? ''}
          </p>
          {puede ? (
            <Campo etiqueta="Notas">
              <textarea rows={2} value={notas} onChange={(e) => setNotas(e.target.value)} onBlur={() => notas !== t.notas && void op.correr(() => cortex.tables.update('tramites_dian', t.id, { notas }), 'Nota guardada.')} />
            </Campo>
          ) : t.notas ? (
            <p>{t.notas}</p>
          ) : null}
        </details>
      </div>
    </details>
  );
}

/* ───────────── Clientes ───────────── */

export function TabAvisos({
  vuelo,
  filas,
  avisos,
  contactos,
  esq,
  puede,
  nombre,
  onCambio,
}: {
  vuelo: Vuelo;
  filas: FilaCruce[];
  avisos: AvisoCliente[];
  contactos: ClienteContacto[];
  esq: Esquema;
  puede: boolean;
  nombre: string;
  onCambio: () => void | Promise<void>;
}) {
  const sugerencias = useMemo(() => sugerirAvisos(filas, vuelo, contactos), [filas, vuelo, contactos]);
  const faltan = faltantesDe(esq, { avisos_cliente: REQUERIDO.avisos_cliente ?? [] });
  const ahora = useAhora(60_000);
  const op = useOperacion();
  const contado = ['Recibido', 'Cerrado'].includes(vuelo.estado);
  const marcar = (a: AvisoCliente, e: string) =>
    void op
      .correr(() => cortex.tables.update('avisos_cliente', a.id, { estado: e, ...(e === 'Enviado' && !a.enviadoEn ? { enviado_por: nombre || undefined, enviado_en: isoBogota(Date.now()) } : {}) }), `Aviso: ${e.toLowerCase()}.`)
      .then((ok) => (ok ? onCambio() : undefined));

  return (
    <>
      <p className="dc-intro">El mensaje ya está escrito según lo que pasó con sus guías. <b>Lo envías tú</b>, por WhatsApp o correo.</p>
      <FaltaAplicar faltan={faltan} />
      {op.error ? <ErrorCaja mensaje={op.error} /> : null}
      {!contado && sugerencias.length ? <div className="oc-aviso">La carga todavía no está contada. Si avisas ahora, revisa el mensaje antes de enviarlo.</div> : null}
      {!sugerencias.length ? (
        <p className="oc-sub">Cuando el vuelo tenga guías con cliente, aquí sale un mensaje para cada uno.</p>
      ) : (
        <div className="dc-clientes">
          {sugerencias.map((s) => (
            <AvisoPorCliente
              key={s.clienteId || s.cliente}
              s={s}
              vuelo={vuelo}
              contacto={contactos.find((c) => c.id === s.clienteId) ?? contactos.find((c) => normNombre(c.nombre) === normNombre(s.cliente))}
              previos={avisos.filter((a) => (s.clienteId && a.clienteId ? a.clienteId === s.clienteId : normNombre(a.cliente) === normNombre(s.cliente)))}
              esq={esq}
              puede={puede}
              nombre={nombre}
              onCambio={onCambio}
            />
          ))}
        </div>
      )}

      {avisos.length ? (
        <Pliegue titulo="Avisos registrados" nota={num(avisos.length)} abierto={!sugerencias.length}>
          <ul className="oc-lista">
            {avisos.map((a) => (
              <li key={a.id} className="oc-item">
                <div className="oc-item-top">
                  <span><b>{a.cliente || 'Cliente'}</b> <span className="oc-sub">· {a.tipo} · {a.canal}</span></span>
                  <Chip tono={TONO_AVISO[a.estado] ?? 'neutral'}>{a.estado}</Chip>
                </div>
                <p className="oc-sub" style={{ whiteSpace: 'pre-wrap' }}>{a.mensaje}</p>
                {a.enviadoEn ? <p className="oc-sub">{a.enviadoPor ? `${a.enviadoPor} · ` : ''}{fechaHora(a.enviadoEn)} · {hace(a.enviadoEn, ahora)}</p> : null}
                {puede ? (
                  <div className="oc-btns">
                    {ESTADOS_AVISO.filter((e) => e !== a.estado).map((e) => (
                      <Boton key={e} chico disabled={op.ocupado} onClick={() => marcar(a, e)}>Marcar {e.toLowerCase()}</Boton>
                    ))}
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        </Pliegue>
      ) : null}
    </>
  );
}

const QUE_PASO: Record<string, string> = { Llegada: 'Todo llegó bien', Faltante: 'Le faltó carga', 'Diferencia de peso': 'Llegó con diferencia', Sobrante: 'Llegó sin prealerta' };

function AvisoPorCliente({
  s,
  vuelo,
  contacto,
  previos,
  esq,
  puede,
  nombre,
  onCambio,
}: {
  s: ReturnType<typeof sugerirAvisos>[number];
  vuelo: Vuelo;
  contacto: ClienteContacto | undefined;
  previos: AvisoCliente[];
  esq: Esquema;
  puede: boolean;
  nombre: string;
  onCambio: () => void | Promise<void>;
}) {
  const pendiente = previos.find((p) => p.estado === 'Por enviar');
  const enviado = previos.find((p) => p.estado !== 'Por enviar');
  const [mensaje, setMensaje] = useState(pendiente?.mensaje || s.mensaje);
  const [tipo, setTipo] = useState<string>(pendiente?.tipo || s.tipo);
  const [canal, setCanal] = useState<string>('Correo');
  const [enlace, setEnlace] = useState(previos.find((p) => p.enlace)?.enlace ?? '');
  const [whatsapp, setWhatsapp] = useState(contacto?.whatsapp ?? '');
  const tocado = useRef(false);
  const op = useOperacion();
  // El aviso que quedó «por enviar» se completa; no se crea otro.
  const registrado = useRef<string>(pendiente?.id ?? '');
  const numero = numeroWa(whatsapp);
  const tablaOk = hayTabla(esq, 'avisos_cliente');
  const conProblema = s.guias.filter((g) => g.estado !== 'Coincide');

  // Mientras la persona no lo cambie, el mensaje sigue a lo que se va sabiendo del vuelo.
  useEffect(() => {
    if (!tocado.current && !pendiente) {
      setMensaje(s.mensaje);
      setTipo(s.tipo);
    }
  }, [s.mensaje, s.tipo, pendiente]);
  useEffect(() => {
    if (contacto?.whatsapp) setWhatsapp((w) => w || contacto.whatsapp);
  }, [contacto?.whatsapp]);

  const registrar = async (canalUso: string, estado: 'Por enviar' | 'Enviado', texto = mensaje, tipoUso = tipo) => {
    if (!tablaOk) return;
    const valores = soloExistentes(esq, 'avisos_cliente', {
      vuelo: vuelo.id,
      guia: s.guias.length === 1 ? s.guias[0]?.g?.id : undefined,
      cliente: s.clienteId || undefined,
      tipo: tipoUso,
      canal: canalUso,
      mensaje: texto,
      estado,
      enviado_por: estado === 'Enviado' ? nombre || undefined : undefined,
      enviado_en: estado === 'Enviado' ? isoBogota(Date.now()) : undefined,
      enlace_documentos: enlace.trim() || undefined,
    });
    if (registrado.current) await cortex.tables.update('avisos_cliente', registrado.current, valores);
    else registrado.current = (await cortex.tables.insert('avisos_cliente', valores)).id;
    if (estado === 'Enviado') registrado.current = '';
    await onCambio();
  };

  const guardarWhatsapp = async () => {
    if (!contacto || whatsapp.trim() === contacto.whatsapp || !hayCampo(esq, 'clientes_facturacion', 'whatsapp')) return;
    await op.correr(() => cortex.tables.update('clientes_facturacion', contacto.id, { whatsapp: whatsapp.trim() }), 'WhatsApp del cliente guardado.');
  };
  const pedirDocs = async () => {
    const texto = textoPedirDocumentos(s.cliente, vuelo, (conProblema.length ? conProblema : s.guias).map((g) => g.guia), enlace.trim());
    const ok = await copiar(texto);
    avisar(ok ? 'Texto copiado: pégalo en tu mensaje.' : 'No se pudo copiar. Selecciona el texto del mensaje.');
    tocado.current = true;
    setMensaje(texto);
    setTipo('Documento faltante');
    await op.correr(() => registrar(canal, 'Por enviar', texto, 'Documento faltante'));
  };
  const bien = s.tipo === 'Llegada';

  return (
    <section className="dc-cliente">
      <div className="dc-dif-top">
        <span className="cm-tx">
          <b>{s.cliente}</b>
          <span>{num(s.guias.length)} {s.guias.length === 1 ? 'guía' : 'guías'} · {kg(s.guias.reduce((a, g) => a + (g.kilosRec ?? g.kilosMan ?? 0), 0))}</span>
        </span>
        {pendiente ? <Chip tono="warn">Por enviar</Chip> : enviado ? <Chip tono="good">{enviado.estado === 'Respondido' ? 'Respondió' : 'Avisado'}</Chip> : <Chip tono={bien ? 'quiet' : 'warn'}>{QUE_PASO[s.tipo] ?? s.tipo}</Chip>}
      </div>
      {op.error ? <ErrorCaja mensaje={op.error} /> : null}
      {puede ? (
        <div className="oc-btns">
          {numero ? (
            <a className={`oc-btn ${enviado && !pendiente ? '' : 'ok'}`} href={enlaceWa(numero, mensaje)} target="_blank" rel="noreferrer" onClick={() => void op.correr(() => registrar('WhatsApp', 'Enviado'))}>
              <MessageCircle size={17} /> {enviado && !pendiente ? 'Escribir otra vez' : 'Enviar por WhatsApp'}
            </a>
          ) : null}
          <Boton
            onClick={async () => {
              const ok = await copiar(mensaje);
              avisar(ok ? 'Mensaje copiado. Cuando lo envíes, toca «Ya lo envié».' : 'No se pudo copiar: ábrelo abajo y cópialo a mano.');
              await op.correr(() => registrar(canal, 'Por enviar'));
            }}
            icono={<ClipboardCopy size={16} />}
          >
            Copiar el mensaje
          </Boton>
          {pendiente ? <Boton tono="primario" disabled={op.ocupado} onClick={() => void op.correr(() => registrar(pendiente.canal || canal, 'Enviado'), 'Quedó como enviado.')} icono={<Check size={16} />}>Ya lo envié</Boton> : null}
        </div>
      ) : null}
      <details className="dc-texto">
        <summary>{numero ? 'Ver y cambiar el mensaje' : 'Ver el mensaje y poner el WhatsApp'}</summary>
        <div className="oc-form">
          <Campo etiqueta="Mensaje">
            <textarea
              rows={7}
              value={mensaje}
              disabled={!puede}
              onChange={(e) => {
                tocado.current = true;
                setMensaje(e.target.value);
              }}
            />
          </Campo>
          <Campo etiqueta="WhatsApp del cliente" ayuda={numero ? `Se abrirá el chat con +${numero}.` : 'Escríbelo una vez y queda guardado para los próximos vuelos.'}>
            <input type="tel" value={whatsapp} disabled={!puede} onChange={(e) => setWhatsapp(e.target.value)} onBlur={() => void guardarWhatsapp()} placeholder="300 123 4567" />
          </Campo>
          <div className="oc-fila2">
            <Campo etiqueta="Motivo">
              <select value={tipo} disabled={!puede} onChange={(e) => setTipo(e.target.value)}>
                {TIPOS_AVISO.map((x) => <option key={x}>{x}</option>)}
              </select>
            </Campo>
            <Campo etiqueta="Si lo copias, ¿por dónde lo envías?">
              <select value={canal} disabled={!puede} onChange={(e) => setCanal(e.target.value)}>
                {CANALES_AVISO.map((c) => <option key={c}>{c}</option>)}
              </select>
            </Campo>
          </div>
          <Campo etiqueta="Enlace para que suba documentos (opcional)">
            <input type="url" value={enlace} disabled={!puede} onChange={(e) => setEnlace(e.target.value)} placeholder="https://…" />
          </Campo>
          {puede ? <div><Boton chico onClick={() => void pedirDocs()} icono={<FileText size={15} />}>Pedirle los documentos</Boton></div> : null}
        </div>
      </details>
    </section>
  );
}
