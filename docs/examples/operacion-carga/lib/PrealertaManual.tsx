import { useState } from 'react';
import { Save } from 'lucide-react';
import { aerolineaDe } from './aerolineas';
import type { Vuelo } from './datos';
import { fechaCorta } from './formato';
import { normGuia } from './manifiesto';
import { revisarGuia } from './portal-datos';
import { Boton, Campo, ErrorCaja, Hoja, Numero, SelectorArchivo, useOperacion } from './ui';

/**
 * PREALERTA ESCRITA A MANO — para la que llegó por teléfono, en un mensaje corto o en un papel.
 * Con la guía basta. Si el vuelo ya existe, al escribir su número se completa el resto.
 */

export interface DatosManual {
  guia: string;
  cliente: string;
  numeroVuelo: string;
  aerolinea: string;
  origen: string;
  fecha: string;
  piezas: string;
  kilos: string;
  descripcion: string;
  canal: string;
  vueloId: string;
  duplicada: boolean;
  archivo: File | null;
}

const VACIA: DatosManual = { guia: '', cliente: '', numeroVuelo: '', aerolinea: '', origen: '', fecha: '', piezas: '', kilos: '', descripcion: '', canal: '', vueloId: '', duplicada: false, archivo: null };

const sinEspacios = (s: string) => s.toUpperCase().replace(/[\s-]+/g, '');

export function PrealertaManual({ vuelos, clientes, canales, existentes, guardar, onCerrar }: { vuelos: Vuelo[]; clientes: string[]; canales: string[]; existentes: Set<string>; guardar: (d: DatosManual) => Promise<void>; onCerrar: () => void }) {
  const [d, setD] = useState<DatosManual>({ ...VACIA, canal: canales[0] ?? '' });
  const [hechas, setHechas] = useState<string[]>([]);
  const op = useOperacion();
  const poner = (c: Partial<DatosManual>) => setD((p) => ({ ...p, ...c }));

  const candidatos = vuelos.filter((v) => !['Cerrado', 'Cancelado'].includes(v.estado)).sort((a, b) => b.fecha.localeCompare(a.fecha));
  const mismoNumero = d.numeroVuelo.trim() ? candidatos.filter((v) => sinEspacios(v.numero) === sinEspacios(d.numeroVuelo)) : [];
  const vuelo = mismoNumero.find((v) => v.fecha === d.fecha);

  const alNumero = (numeroVuelo: string) => {
    const iguales = candidatos.filter((v) => sinEspacios(v.numero) === sinEspacios(numeroVuelo));
    // Un solo vuelo con ese número: es ese. Si hay varios, la persona elige la fecha.
    const v = iguales.length === 1 ? iguales[0] : undefined;
    poner(v ? { numeroVuelo, fecha: v.fecha, aerolinea: v.aerolinea || d.aerolinea, origen: v.origen || d.origen } : { numeroVuelo, aerolinea: aerolineaDe(numeroVuelo) || d.aerolinea });
  };

  const revisada = d.guia.trim() ? revisarGuia(d.guia) : null;
  const clave = normGuia(d.guia);
  const repetida = !!clave && (existentes.has(clave) || hechas.includes(clave));

  const mandar = async (otra: boolean) => {
    const guia = revisada?.ok ? revisada.formateada : d.guia.trim().toUpperCase();
    const ok = await op.correr(() => guardar({ ...d, guia, vueloId: vuelo?.id ?? '', duplicada: repetida }), repetida ? 'Guardada como duplicada.' : 'Prealerta guardada.');
    if (!ok) return;
    if (!otra) return onCerrar();
    // La siguiente suele venir en el mismo vuelo y del mismo cliente.
    setHechas((h) => [...h, clave]);
    setD((p) => ({ ...p, guia: '', piezas: '', kilos: '', descripcion: '', archivo: null }));
    document.getElementById('pm-guia')?.focus();
  };

  return (
    <Hoja titulo="Nueva prealerta" onCerrar={onCerrar}>
      <form
        className="oc-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (clave && !op.ocupado) void mandar(false);
        }}
      >
        {hechas.length ? <p className="cp-encola" role="status">{hechas.length === 1 ? 'Llevas 1 guardada.' : `Llevas ${hechas.length} guardadas.`} Sigue con la otra.</p> : null}
        <Campo etiqueta="Número de guía">
          {/* biome-ignore lint/a11y/noAutofocus: la hoja se abre para escribir la guía. */}
          <input id="pm-guia" type="text" autoFocus autoComplete="off" value={d.guia} onChange={(e) => poner({ guia: e.target.value })} placeholder="176-12345675" />
        </Campo>
        {repetida ? (
          <p className="oc-aviso">Esta guía ya está anunciada. Si la guardas, queda marcada como duplicada.</p>
        ) : revisada?.ok && !revisada.control ? (
          <p className="oc-aviso">Revisa el número: en una guía aérea, el último dígito debería ser {revisada.esperado}. Si está bien así, guárdala.</p>
        ) : null}
        <Campo etiqueta="Cliente">
          <input type="text" list="pm-clientes" autoComplete="off" value={d.cliente} onChange={(e) => poner({ cliente: e.target.value })} placeholder="Quién anuncia la carga" />
        </Campo>
        <datalist id="pm-clientes">{clientes.slice(0, 200).map((c) => <option key={c} value={c} />)}</datalist>
        <div className="oc-fila2">
          <Campo etiqueta="Vuelo">
            <input type="text" list="pm-vuelos" autoComplete="off" value={d.numeroVuelo} onChange={(e) => alNumero(e.target.value.toUpperCase())} placeholder="LA 8044" />
          </Campo>
          <Campo etiqueta="Fecha de llegada">
            <input type="date" value={d.fecha} onChange={(e) => poner({ fecha: e.target.value })} />
          </Campo>
        </div>
        <datalist id="pm-vuelos">{candidatos.slice(0, 40).map((v) => <option key={v.id} value={v.numero}>{`${fechaCorta(v.fecha)} · ${v.aerolinea}`}</option>)}</datalist>
        {d.numeroVuelo.trim() ? (
          <p className="oc-sub" role="status">
            {vuelo
              ? `Queda unida al ${vuelo.numero} del ${fechaCorta(vuelo.fecha)}.`
              : mismoNumero.length
                ? `Hay un ${mismoNumero[0]?.numero} el ${mismoNumero.slice(0, 3).map((v) => fechaCorta(v.fecha)).join(', el ')}. Elige esa fecha para unirla.`
                : 'Ese vuelo todavía no está en Cortex. La prealerta queda esperándolo.'}
          </p>
        ) : null}
        {vuelo ? null : (
          <div className="oc-fila2">
            <Campo etiqueta="Aerolínea"><input type="text" value={d.aerolinea} onChange={(e) => poner({ aerolinea: e.target.value })} /></Campo>
            <Campo etiqueta="Origen"><input type="text" value={d.origen} onChange={(e) => poner({ origen: e.target.value.toUpperCase() })} placeholder="MIA" /></Campo>
          </div>
        )}
        <div className="oc-fila2">
          <Campo etiqueta="Piezas"><Numero valor={d.piezas} onChange={(piezas) => poner({ piezas })} placeholder="0" /></Campo>
          <Campo etiqueta="Kilos"><Numero valor={d.kilos} onChange={(kilos) => poner({ kilos })} placeholder="0" /></Campo>
        </div>
        <Campo etiqueta="¿Qué es la carga? (opcional)">
          <input type="text" value={d.descripcion} onChange={(e) => poner({ descripcion: e.target.value })} placeholder="Flores, repuestos, medicamentos en frío…" />
        </Campo>
        <div className="oc-fila2">
          <Campo etiqueta="¿Por dónde avisaron?">
            <select value={d.canal} onChange={(e) => poner({ canal: e.target.value })}>{canales.map((c) => <option key={c}>{c}</option>)}</select>
          </Campo>
          <Campo etiqueta="Documento (opcional)">
            <SelectorArchivo etiqueta={d.archivo ? d.archivo.name : 'Adjuntar'} accept="image/*,application/pdf" disabled={op.ocupado} onArchivos={(fs) => poner({ archivo: fs[0] ?? null })} />
          </Campo>
        </div>
        {op.error ? <ErrorCaja mensaje={op.error} /> : null}
        <div className="oc-btns">
          <Boton type="submit" tono="primario" disabled={!clave || op.ocupado} icono={<Save size={17} />}>{op.ocupado ? 'Guardando…' : 'Guardar'}</Boton>
          <Boton type="button" disabled={!clave || op.ocupado} onClick={() => void mandar(true)}>Guardar y escribir otra</Boton>
        </div>
      </form>
    </Hoja>
  );
}
