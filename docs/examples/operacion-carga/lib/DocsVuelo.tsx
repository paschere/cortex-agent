import { useState } from 'react';
import { cortex } from '@cortex/app-sdk';
import { Check, ExternalLink, FileText, FolderOpen, Plus } from 'lucide-react';
import type { Guia, Vuelo } from './datos';
import { Boton, Campo, Chip, ErrorCaja, Hoja, SelectorArchivo, avisar, confirmar, subirArchivo, useOperacion } from './ui';
import { soloExistentes } from './documental';
import type { Esquema } from './documental';
import { MOMENTOS } from './documentos';
import type { Papel } from './documentos';

/** LOS DOCUMENTOS DEL VUELO en pantalla: cada renglón dice si está, si falta o cuándo se pide. */

const ACEPTA = 'image/*,application/pdf,.xlsx,.xls,.csv,.doc,.docx';

interface Contexto {
  vuelo: Vuelo;
  esq: Esquema;
  puede: boolean;
  nombre: string;
  onCambio: () => void | Promise<void>;
  /** El manifiesto se lee además de guardarse. */
  onManifiesto: (f: File) => Promise<void>;
}

async function guardar(c: Contexto, p: Pick<Papel, 'documento' | 'guia' | 'destino'>, fs: File[]): Promise<void> {
  if (p.destino.tipo === 'manifiesto') {
    if (fs[0]) await c.onManifiesto(fs[0]);
    return;
  }
  if (p.destino.tipo === 'tramite') {
    for (const f of fs) await subirArchivo(f, { table: 'tramites_dian', id: p.destino.id, field: 'soporte' });
    return;
  }
  const id =
    p.destino.docId ||
    (await cortex.tables.insert('documentos_vuelo', soloExistentes(c.esq, 'documentos_vuelo', { vuelo: c.vuelo.id, documento: p.documento, guia: p.guia || undefined, estado: 'Recibido', subido_por: c.nombre || undefined }))).id;
  for (const f of fs) await subirArchivo(f, { table: 'documentos_vuelo', id, field: 'archivo' });
}

export function ListaPapeles({ papeles, ctx }: { papeles: Papel[]; ctx: Contexto }) {
  const op = useOperacion();
  const [subiendo, setSubiendo] = useState('');
  if (!papeles.length) return null;
  const subir = async (p: Papel, fs: File[]) => {
    setSubiendo(p.clave);
    const ok = await op.correr(() => guardar(ctx, p, fs), p.destino.tipo === 'manifiesto' ? undefined : 'Documento guardado.');
    setSubiendo('');
    if (ok) await ctx.onCambio();
  };
  const noAplica = async (p: Papel) => {
    if (!(await confirmar(`¿«${p.documento}»${p.de ? ` de ${p.de}` : ''} no aplica para este vuelo?`, 'No aplica'))) return;
    const docId = p.destino.tipo === 'doc' ? p.destino.docId : undefined;
    const ok = await op.correr(() => (docId ? cortex.tables.update('documentos_vuelo', docId, { estado: 'No aplica' }) : cortex.tables.insert('documentos_vuelo', soloExistentes(ctx.esq, 'documentos_vuelo', { vuelo: ctx.vuelo.id, documento: p.documento, guia: p.guia || undefined, estado: 'No aplica', subido_por: ctx.nombre || undefined }))), 'Anotado: no aplica.');
    if (ok) await ctx.onCambio();
  };
  return (
    <>
      {op.error ? <ErrorCaja mensaje={op.error} /> : null}
      <ul className="dc-lista dentro dc-papeles">
        {papeles.map((p) => (
          <li key={p.clave} className={p.estado === 'falta' && !p.obligatorio ? 'opcional' : p.estado}>
            <i aria-hidden="true">{p.estado === 'listo' ? <Check size={14} /> : null}</i>
            <span className="cm-tx">
              <b>{p.documento}</b>
              <span>
                {[
                  p.de,
                  p.estado === 'listo' ? (p.archivos.length === 1 ? p.archivos[0]?.name : `${p.archivos.length} archivos`) : p.estado === 'noaplica' ? 'No aplica' : p.estado === 'falta' ? (p.obligatorio ? 'Falta' : 'Si lo tienes') : p.momento === MOMENTOS[1] ? 'Se pide al terminar el descargue' : p.momento === MOMENTOS[2] ? 'Se pide al presentar en la DIAN' : 'Se pide con el manifiesto',
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </span>
            <span className="dc-bot">
              {p.archivos.slice(0, 4).map((a, i) => (
                <a key={a.url} className="oc-btn chico suave" href={a.url} target="_blank" rel="noreferrer" aria-label={`Ver ${a.name}`}>
                  <FileText size={15} /> {p.archivos.length > 1 ? `Ver ${i + 1}` : 'Ver'}
                </a>
              ))}
              {p.enDrive ? <a className="oc-btn chico suave" href={p.enDrive} target="_blank" rel="noreferrer"><ExternalLink size={14} /> Drive</a> : null}
              {ctx.puede && p.estado === 'noaplica' && p.docId ? <Boton chico tono="suave" disabled={op.ocupado} onClick={() => void op.correr(() => cortex.tables.update('documentos_vuelo', p.docId, { estado: 'Recibido' })).then((ok) => (ok ? ctx.onCambio() : undefined))}>Sí aplica</Boton> : null}
              {ctx.puede && (p.estado === 'falta' || p.estado === 'despues') ? (
                <>
                  {p.estado === 'falta' && p.obligatorio && p.destino.tipo === 'doc' ? <Boton chico tono="suave" disabled={op.ocupado} onClick={() => void noAplica(p)}>No aplica</Boton> : null}
                  <SelectorArchivo etiqueta={subiendo === p.clave ? 'Subiendo…' : 'Subir'} accept={ACEPTA} multiple={p.destino.tipo !== 'manifiesto'} disabled={op.ocupado} onArchivos={(fs) => void subir(p, fs)} />
                </>
              ) : null}
            </span>
          </li>
        ))}
      </ul>
    </>
  );
}

export function PasoDocumentos({ papeles, carpeta, guias, ctx }: { papeles: Papel[]; carpeta: string; guias: Guia[]; ctx: Contexto }) {
  const [otro, setOtro] = useState(false);
  const cuentan = papeles.filter((p) => p.obligatorio && p.estado !== 'noaplica');
  const listos = cuentan.filter((p) => p.estado === 'listo').length;
  // Primero lo que falta, luego lo que se pedirá, lo que ya está y al final lo opcional.
  const lugar = (p: Papel) => (p.estado === 'noaplica' ? 4 : p.estado === 'listo' ? 2 : !p.obligatorio ? 3 : p.estado === 'falta' ? 0 : 1);
  return (
    <>
      {cuentan.length ? (
        <div className="dc-avance" role="img" aria-label={`${listos} de ${cuentan.length} documentos`}>
          <b>{listos} de {cuentan.length}</b>
          <span><i style={{ width: `${Math.round((listos / cuentan.length) * 100)}%` }} /></span>
        </div>
      ) : null}
      <ListaPapeles papeles={[...papeles].sort((a, b) => lugar(a) - lugar(b))} ctx={ctx} />
      {!papeles.length ? <p className="dc-intro">Todavía no hay documentos en este vuelo.</p> : null}
      <div className="oc-btns">
        {ctx.puede ? <Boton onClick={() => setOtro(true)} icono={<Plus size={16} />}>Subir otro documento</Boton> : null}
        {carpeta ? <a className="oc-btn" href={carpeta} target="_blank" rel="noreferrer"><FolderOpen size={17} /> Abrir la carpeta en Drive</a> : null}
      </div>
      {otro ? <OtroDocumento guias={guias} ctx={ctx} onCerrar={() => setOtro(false)} /> : null}
    </>
  );
}

function OtroDocumento({ guias, ctx, onCerrar }: { guias: Guia[]; ctx: Contexto; onCerrar: () => void }) {
  const [nombre, setNombre] = useState('');
  const [guia, setGuia] = useState('');
  const [fs, setFs] = useState<File[]>([]);
  const op = useOperacion();
  return (
    <Hoja titulo="Subir otro documento" onCerrar={onCerrar}>
      <div className="oc-form">
        <Campo etiqueta="¿Qué documento es?">
          <input type="text" aria-label="¿Qué documento es?" list="dc-nombres" value={nombre} onChange={(e) => setNombre(e.target.value)} placeholder="Factura comercial" />
          <datalist id="dc-nombres">{['Factura comercial', 'Lista de empaque', 'Guía máster (MAWB)', 'Certificado de origen', 'Carta de responsabilidad'].map((x) => <option key={x} value={x} />)}</datalist>
        </Campo>
        {guias.length ? (
          <Campo etiqueta="¿Es de una guía?">
            <select aria-label="¿Es de una guía?" value={guia} onChange={(e) => setGuia(e.target.value)}>
              <option value="">No, es de todo el vuelo</option>
              {guias.map((g) => <option key={g.id} value={g.guia}>{[g.guia, g.cliente].filter(Boolean).join(' · ')}</option>)}
            </select>
          </Campo>
        ) : null}
        <SelectorArchivo etiqueta={fs.length ? (fs.length === 1 ? fs[0]?.name ?? '1 archivo' : `${fs.length} archivos`) : 'Elegir el archivo'} accept={ACEPTA} multiple onArchivos={setFs} />
        {op.error ? <ErrorCaja mensaje={op.error} /> : null}
        <Boton
          tono="primario"
          disabled={!nombre.trim() || !fs.length || op.ocupado}
          onClick={() =>
            void op.correr(() => guardar(ctx, { documento: nombre.trim(), guia, destino: { tipo: 'doc' } }, fs)).then(async (ok) => {
              if (!ok) return;
              avisar('Documento guardado.');
              onCerrar();
              await ctx.onCambio();
            })
          }
        >
          {op.ocupado ? 'Subiendo…' : 'Guardar'}
        </Boton>
      </div>
    </Hoja>
  );
}

export const EnDrive = ({ si }: { si: boolean }) => (si ? <Chip tono="good">En Drive</Chip> : null);
