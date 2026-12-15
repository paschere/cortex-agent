import { useMemo, useState } from 'react';
import { ArrowLeft, Check, Minus, Plus, Truck } from 'lucide-react';
import type { Equipo, Tarifa } from './datos';
import { hayCampo, isoBogota } from './documental';
import type { Esquema } from './documental';
import { N, dinero, hhmm, num } from './formato';
import { minTxt } from './formato';
import { actualizarSS } from './enVivo';
import { agregarPendiente, usePendientes } from './SinSenal';
import { Adjuntos, Boton, Chip, ErrorCaja, Hoja, SelectorArchivo, subirArchivo, useOperacion } from './ui';

/** EQUIPOS ALQUILADOS: se piden con tres toques (cuál, de quién, foto) y se devuelven con uno. */

const DURA: Record<string, number> = { 'Por hora': 1, 'Por turno': 8, 'Por día': 24 };
const UNIDAD: Record<string, [string, string]> = { 'Por hora': ['hora', 'horas'], 'Por turno': ['turno', 'turnos'], 'Por día': ['día', 'días'] };

/** Horas, turnos o días que se cobran (empezados se cobran completos). `null` = se cobra por uso. */
export function unidadesDe(unidad: string, inicioMs: number, finMs: number): number | null {
  const h = DURA[unidad];
  return h ? Math.max(1, Math.ceil((finMs - inicioMs - 60_000) / (h * 3600_000))) : null;
}
export const cobroTxt = (unidad: string): string => (UNIDAD[unidad] ? `por ${UNIDAD[unidad]?.[0]}` : 'por uso');

/** Lo que se guarda al empezar a usarlo. */
export const alEmpezar = (esq: Esquema): Record<string, unknown> => (hayCampo(esq, 'equipos_usados', 'inicio_uso') ? { inicio_uso: isoBogota(Date.now()) } : {});

/** Marca la devolución y, si se alquila por tiempo, cuánto se cobra. */
export function devolver(e: Equipo, ahora = Date.now()) {
  const u = e.inicioUso ? unidadesDe(e.unidad, e.inicioUso, ahora) : null;
  return actualizarSS('equipos_usados', e.id, { fin_uso: isoBogota(ahora), ...(u ? { unidades: u } : {}) });
}
export const enUso = (e: Equipo): boolean => !!e.inicioUso && !e.finUso;

/** Fotos tomadas sin señal: están en el celular y cuentan como tomadas (clave = fila). */
export const FOTO_EN_COLA = 'foto-en-cola';
export const fotoEnCola = (clave: string) => agregarPendiente({ localId: `foto-${clave}-${Date.now()}`, tabla: FOTO_EN_COLA, clave, titulo: 'Foto' });

export function ListaEquipos({ equipos, ahora, onCambio }: { equipos: Equipo[]; ahora: number; onCambio: () => Promise<unknown> }) {
  const op = useOperacion();
  const enCola = usePendientes(FOTO_EN_COLA);
  if (!equipos.length) return null;
  const correr = (fn: () => Promise<unknown>, ok?: string) => void op.correr(fn, ok).then(() => onCambio());
  return (
    <>
      <ul className="cp-equipos">
        {equipos.map((e) => {
          const u = e.inicioUso ? unidadesDe(e.unidad, e.inicioUso, e.finUso ?? ahora) : null;
          const nombre = UNIDAD[e.unidad];
          return (
            <li key={e.id} id={`eq-${e.id}`}>
              <div className="cp-eq-top">
                <span className={`cm-ic ${enUso(e) ? 'good' : ''}`}><Truck size={20} aria-hidden="true" /></span>
                <span className="cm-tx">
                  <b>{e.equipo || 'Equipo'}</b>
                  <span>
                    {e.proveedor}
                    {enUso(e) ? ` · en uso hace ${minTxt((ahora - (e.inicioUso as number)) / 60_000)}` : e.finUso ? ` · devuelto a las ${hhmm(new Date(e.finUso).toISOString())}` : ''}
                    {u && nombre ? ` · ${u} ${u === 1 ? nombre[0] : nombre[1]}` : ''}
                  </span>
                </span>
                <span className="cp-cant">
                  <button type="button" aria-label={`Quitar uno a ${e.equipo}`} disabled={op.ocupado || e.cantidad <= 1} onClick={() => correr(() => actualizarSS('equipos_usados', e.id, { cantidad: e.cantidad - 1 }))}><Minus size={18} /></button>
                  <b>{num(e.cantidad)}</b>
                  <button type="button" aria-label={`Sumar uno a ${e.equipo}`} disabled={op.ocupado} onClick={() => correr(() => actualizarSS('equipos_usados', e.id, { cantidad: e.cantidad + 1 }))}><Plus size={18} /></button>
                </span>
              </div>
              {e.foto.length ? (
                <Adjuntos lista={e.foto} />
              ) : enCola.some((p) => p.clave === e.id) ? (
                <p className="cp-encola"><Check size={18} aria-hidden="true" /> Foto guardada en tu celular</p>
              ) : (
                <SelectorArchivo
                  etiqueta="Falta la foto: tomarla"
                  camara="environment"
                  onArchivos={(fs) => fs[0] && correr(async () => { if (await subirArchivo(fs[0] as File, { table: 'equipos_usados', id: e.id, field: 'foto' }, { sinSenal: true })) fotoEnCola(e.id); }, 'Foto guardada.')}
                />
              )}
              {enUso(e) ? <Boton disabled={op.ocupado} onClick={() => correr(() => devolver(e), `${e.equipo}: devuelto.`)} icono={<Check size={20} />}>Ya lo devolví</Boton> : null}
            </li>
          );
        })}
      </ul>
      {op.error ? <ErrorCaja mensaje={op.error} /> : null}
    </>
  );
}

/** Cuál → de quién → cuántos y foto. Un paso a la vez, sin listas desplegables. */
export function HojaEquipo({ tarifas, cargando, guardar, onCerrar }: { tarifas: Tarifa[]; cargando: boolean; guardar: (t: Tarifa, cantidad: number, foto: File) => Promise<unknown>; onCerrar: () => void }) {
  const [nombre, setNombre] = useState('');
  const [tarifaId, setTarifaId] = useState('');
  const [cant, setCant] = useState(1);
  const [foto, setFoto] = useState<File | null>(null);
  const op = useOperacion();
  const nombres = useMemo(() => [...new Set(tarifas.map((t) => t.equipo))].filter(Boolean).sort(), [tarifas]);
  const opciones = tarifas.filter((t) => t.equipo === nombre);
  const t = tarifas.find((x) => x.id === tarifaId);
  const elegir = (n: string) => {
    const os = tarifas.filter((x) => x.equipo === n);
    setNombre(n);
    setTarifaId(os.length === 1 ? (os[0]?.id ?? '') : '');
  };
  return (
    <Hoja titulo={!nombre ? '¿Qué equipo vas a usar?' : !t ? '¿De quién es?' : nombre} onCerrar={onCerrar}>
      <div className="oc-form campo">
        {nombre ? (
          <Boton chico tono="suave" icono={<ArrowLeft size={16} />} onClick={() => { if (t && opciones.length > 1) setTarifaId(''); else { setNombre(''); setTarifaId(''); } }}>
            Cambiar
          </Boton>
        ) : null}
        {!tarifas.length ? <p className="oc-sub">{cargando ? 'Cargando equipos…' : 'No hay equipos cargados. Pídele al supervisor que los agregue en Costos.'}</p> : null}
        {!nombre ? (
          <div className="cp-opciones">{nombres.map((n) => <button key={n} type="button" onClick={() => elegir(n)}>{n}</button>)}</div>
        ) : !t ? (
          <div className="cp-opciones">
            {opciones.map((o) => (
              <button key={o.id} type="button" onClick={() => setTarifaId(o.id)}>
                {o.proveedor || 'Sin proveedor'}
                <small>{dinero(o.tarifa, o.moneda)} {cobroTxt(o.unidad)}</small>
              </button>
            ))}
          </div>
        ) : (
          <>
            <p className="oc-sub">{t.proveedor} · {dinero(t.tarifa, t.moneda)} {cobroTxt(t.unidad)}</p>
            <div className="oc-paso-b">
              <span className="oc-label">¿Cuántos?</span>
              <div className="oc-paso">
                <button type="button" onClick={() => setCant((c) => Math.max(1, c - 1))} aria-label="Menos"><Minus /></button>
                <input type="text" inputMode="numeric" aria-label="Cantidad" value={cant} onChange={(e) => setCant(Math.max(1, Math.floor(N(e.target.value)) || 1))} />
                <button type="button" onClick={() => setCant((c) => c + 1)} aria-label="Más"><Plus /></button>
              </div>
            </div>
            <SelectorArchivo grande={!foto} etiqueta={foto ? 'Cambiar la foto' : 'Tomar foto del equipo'} camara="environment" tono={foto ? undefined : 'primario'} onArchivos={(fs) => setFoto(fs[0] ?? null)} />
            {foto ? <Chip tono="good">Foto lista</Chip> : null}
            {op.error ? <ErrorCaja mensaje={op.error} /> : null}
            {foto ? (
              <Boton grande tono="primario" disabled={op.ocupado} onClick={async () => (await op.correr(() => guardar(t, cant, foto), 'Equipo anotado.')) && onCerrar()}>
                {op.ocupado ? 'Guardando…' : 'Empezar a usarlo'}
              </Boton>
            ) : null}
          </>
        )}
      </div>
    </Hoja>
  );
}
