import { useEffect, useMemo, useRef, useState } from 'react';
import { cortex } from '@cortex/app-sdk';
import { FileScan, FileSpreadsheet, PlaneLanding } from 'lucide-react';
import type { Vuelo } from './datos';
import { N, hhmm } from './formato';
import { horaAhora, hoyBogota } from './tiempo';
import { useEsquema } from './documental';
import { NuevoDesdeManifiesto } from './ManifiestoVuelo';
import { ManifiestoNuevo } from './ManifiestoNuevo';
import { aerolineaDe, aprenderAerolineas, codigoAerolinea } from './aerolineas';
import { Pliegue } from './Calma';
import { Boton, Campo, ErrorCaja, Hoja, Numero, useOperacion } from './ui';

/** CREAR Y EDITAR VUELOS — una sola entrada para crear: se pregunta qué tiene la persona en la mano. */

type Como = 'foto' | 'armar' | 'datos';

export function NuevoVuelo({ vuelos, onCerrar, onCreado }: { vuelos: Vuelo[]; onCerrar: () => void; onCreado: (id: string, tab: 'manifiesto' | '') => void | Promise<void> }) {
  const [como, setComo] = useState<Como | null>(null);
  const esq = useEsquema();
  const { aerolineas, aprendidas } = useAerolineas(vuelos);
  const creado = useRef('');
  if (como === 'foto') return <NuevoDesdeManifiesto vuelos={vuelos} esq={esq} onCerrar={onCerrar} onListo={(id) => (id ? onCreado(id, 'manifiesto') : onCerrar())} />;
  if (como === 'armar')
    return (
      <ManifiestoNuevo
        vuelos={vuelos}
        esq={esq}
        onCerrar={() => void (creado.current ? onCreado(creado.current, 'manifiesto') : onCerrar())}
        onGuardado={(id) => {
          creado.current = id;
        }}
      />
    );
  if (como === 'datos') return <FormVuelo vuelo={null} aerolineas={aerolineas} aprendidas={aprendidas} onCerrar={onCerrar} onGuardado={(id) => (id ? onCreado(id, '') : onCerrar())} />;
  return (
    <Hoja titulo="Nuevo vuelo" onCerrar={onCerrar}>
      <p className="oc-sub" style={{ marginBottom: 14 }}>¿Qué tienes a la mano?</p>
      <div className="dc-como">
        <button type="button" onClick={() => setComo('foto')}>
          <span className="cm-ic"><FileScan size={20} /></span>
          <span className="cm-tx"><b>El manifiesto en foto o PDF</b><span>Cortex lee el vuelo y las guías; tú revisas</span></span>
        </button>
        <button type="button" onClick={() => setComo('armar')}>
          <span className="cm-ic"><FileSpreadsheet size={20} /></span>
          <span className="cm-tx"><b>Las guías, y hay que armar el manifiesto</b><span>Con el formato de la aerolínea, para imprimir o bajar en Excel</span></span>
        </button>
        <button type="button" onClick={() => setComo('datos')}>
          <span className="cm-ic"><PlaneLanding size={20} /></span>
          <span className="cm-tx"><b>Solo sé que viene el vuelo</b><span>Número, fecha y hora. El manifiesto se carga después</span></span>
        </button>
      </div>
    </Hoja>
  );
}

export function useAerolineas(vuelos: Vuelo[]): { aerolineas: string[]; aprendidas: Record<string, string> } {
  return useMemo(
    () => ({ aerolineas: [...new Set(vuelos.map((v) => v.aerolinea).filter(Boolean))].sort(), aprendidas: aprenderAerolineas(vuelos.map((v) => ({ numero: v.numero, aerolinea: v.aerolinea }))) }),
    [vuelos],
  );
}

export function Demora({ vuelo, onListo }: { vuelo: Vuelo; onListo: () => void | Promise<void> }) {
  const [hora, setHora] = useState(hhmm(vuelo.horaActual) || horaAhora());
  const op = useOperacion();
  return (
    <div className="oc-form">
      <Campo etiqueta="Nueva hora estimada de llegada" ayuda="Los operarios y el tablero verán esta hora.">
        <input type="time" value={hora} onChange={(e) => setHora(e.target.value)} />
      </Campo>
      {op.error ? <ErrorCaja mensaje={op.error} /> : null}
      <Boton
        tono="aviso"
        disabled={op.ocupado}
        onClick={async () => {
          const ok = await op.correr(async () => {
            if (hora && hora !== hhmm(vuelo.horaActual)) await cortex.tables.update('vuelos', vuelo.id, { hora_estimada_actual: hora });
            await cortex.tables.action('vuelos', vuelo.id, 'demorado');
          }, `${vuelo.numero}: Demorado`);
          if (ok) await onListo();
        }}
      >
        {op.ocupado ? 'Guardando…' : 'Marcar demorado'}
      </Boton>
    </div>
  );
}

export function FormVuelo({
  vuelo,
  aerolineas,
  aprendidas,
  onCerrar,
  onGuardado,
}: {
  vuelo: Vuelo | null;
  aerolineas: string[];
  aprendidas: Record<string, string>;
  onCerrar: () => void;
  onGuardado: (id: string | null, nuevo: boolean) => void | Promise<void>;
}) {
  const [f, setF] = useState({
    numero: vuelo?.numero ?? '',
    fecha: vuelo?.fecha ?? hoyBogota(),
    hora: hhmm(vuelo?.hora),
    horaActual: hhmm(vuelo?.horaActual),
    posicion: vuelo?.posicion ?? '',
    aerolinea: vuelo?.aerolinea ?? '',
    origen: vuelo?.origen ?? '',
    kilos: vuelo ? String(vuelo.kilosEsp || '') : '',
    pallets: vuelo ? String(vuelo.palletsEsp || '') : '',
    piezas: vuelo ? String(vuelo.piezasEsp || '') : '',
    margenKilos: vuelo ? String(vuelo.margenKilos || '') : '',
    margenPallets: vuelo ? String(vuelo.margenPallets || '') : '',
    obs: vuelo?.observaciones ?? '',
  });
  const set = (k: keyof typeof f) => (v: string) => setF((p) => ({ ...p, [k]: v }));
  // Lo aprendido de las prealertas se suma a lo de los vuelos (lo de los vuelos manda).
  const [dePrealertas, setDePrealertas] = useState<Record<string, string>>({});
  useEffect(() => {
    let vivo = true;
    cortex.tables
      .query('prealertas', { limit: 500 })
      .then((r) => {
        if (!vivo) return;
        setDePrealertas(
          aprenderAerolineas(
            r.rows.map((x) => ({ numero: String(x.values.numero_vuelo ?? ''), aerolinea: String(x.values.aerolinea ?? '') })),
          ),
        );
      })
      .catch(() => {});
    return () => {
      vivo = false;
    };
  }, []);
  // La aerolínea se llena sola mientras la persona no la haya escrito a mano.
  const aeroAuto = useRef(!vuelo?.aerolinea);
  const [aeroSugerida, setAeroSugerida] = useState('');
  const cambiarNumero = (v: string) => {
    const nombre = aerolineaDe(v, { ...dePrealertas, ...aprendidas });
    setF((p) => ({ ...p, numero: v, aerolinea: aeroAuto.current && nombre ? nombre : aeroAuto.current && !codigoAerolinea(v) ? '' : p.aerolinea }));
    setAeroSugerida(aeroAuto.current && nombre ? codigoAerolinea(v) ?? '' : '');
  };
  const op = useOperacion();
  const falta = !f.numero.trim() ? 'Escribe el número de vuelo.' : !f.aerolinea.trim() ? 'Escribe la aerolínea.' : !f.fecha ? 'Elige la fecha.' : '';

  const guardar = async () => {
    if (falta) return;
    const valores: Record<string, unknown> = {
      numero_vuelo: f.numero.trim().toUpperCase(),
      fecha: f.fecha,
      hora_estimada: f.hora || undefined,
      posicion: f.posicion.trim() || undefined,
      aerolinea: f.aerolinea.trim(),
      origen: f.origen.trim() || undefined,
      kilos_esperados: f.kilos ? N(f.kilos) : undefined,
      pallets_esperados: f.pallets ? N(f.pallets) : undefined,
      piezas_esperadas: f.piezas ? N(f.piezas) : undefined,
      margen_kilos_pct: f.margenKilos ? N(f.margenKilos) : undefined,
      margen_pallets: f.margenPallets ? N(f.margenPallets) : undefined,
      observaciones: f.obs.trim() || undefined,
    };
    if (vuelo && f.horaActual) valores.hora_estimada_actual = f.horaActual;
    if (!vuelo) valores.estado = 'Programado';
    let id: string | null = vuelo?.id ?? null;
    const ok = await op.correr(async () => {
      if (vuelo) {
        const cambios = Object.fromEntries(Object.entries(valores).filter(([, v]) => v !== undefined));
        await cortex.tables.update('vuelos', vuelo.id, cambios);
      } else {
        const limpio = Object.fromEntries(Object.entries(valores).filter(([, v]) => v !== undefined));
        const r = await cortex.tables.insert('vuelos', limpio);
        id = r.id;
      }
    }, vuelo ? 'Vuelo actualizado.' : 'Vuelo creado. Ahora agrégale las guías.');
    if (ok) await onGuardado(id, !vuelo);
  };

  return (
    <Hoja titulo={vuelo ? `Editar ${vuelo.numero}` : 'Nuevo vuelo'} onCerrar={onCerrar}>
      <div className="oc-form">
        <div className="oc-fila2">
          <Campo etiqueta="Número de vuelo">
            <input type="text" value={f.numero} onChange={(e) => cambiarNumero(e.target.value.toUpperCase())} placeholder="Ej. AV 123, LA8044" autoCapitalize="characters" />
          </Campo>
          <Campo etiqueta="Fecha">
            <input type="date" value={f.fecha} onChange={(e) => set('fecha')(e.target.value)} />
          </Campo>
        </div>
        <div className="oc-fila2">
          <Campo etiqueta="Aerolínea" ayuda={aeroSugerida ? `Según el código ${aeroSugerida}` : undefined}>
            <input
              type="text"
              list="oc-aerolineas"
              value={f.aerolinea}
              onChange={(e) => {
                aeroAuto.current = e.target.value.trim() === '';
                setAeroSugerida('');
                set('aerolinea')(e.target.value);
              }}
            />
            <datalist id="oc-aerolineas">
              {aerolineas.map((a) => (
                <option key={a} value={a} />
              ))}
            </datalist>
          </Campo>
          <Campo etiqueta="Origen">
            <input type="text" value={f.origen} onChange={(e) => set('origen')(e.target.value)} />
          </Campo>
        </div>
        <div className="oc-fila2">
          <Campo etiqueta="Hora estimada">
            <input type="time" value={f.hora} onChange={(e) => set('hora')(e.target.value)} />
          </Campo>
          {vuelo ? (
            <Campo etiqueta="Hora estimada actual">
              <input type="time" value={f.horaActual} onChange={(e) => set('horaActual')(e.target.value)} />
            </Campo>
          ) : null}
        </div>
        <Pliegue titulo="Más datos" nota="Posición, kilos, piezas y márgenes. Son opcionales" abierto={!!vuelo}>
        <div className="oc-form">
        <div className="oc-fila2">
          <Campo etiqueta="Posición">
            <input type="text" value={f.posicion} onChange={(e) => set('posicion')(e.target.value)} placeholder="Ej. 12" />
          </Campo>
        </div>
        <div className="oc-fila3">
          <Campo etiqueta="Kilos esperados">
            <Numero valor={f.kilos} onChange={set('kilos')} />
          </Campo>
          <Campo etiqueta="Pallets esperados">
            <Numero valor={f.pallets} onChange={set('pallets')} />
          </Campo>
          <Campo etiqueta="Piezas esperadas">
            <Numero valor={f.piezas} onChange={set('piezas')} />
          </Campo>
        </div>
        <div className="oc-fila2">
          <Campo etiqueta="Margen de kilos (%)" ayuda="Diferencia tolerada sobre lo esperado.">
            <Numero valor={f.margenKilos} onChange={set('margenKilos')} />
          </Campo>
          <Campo etiqueta="Margen de pallets" ayuda="Pallets de diferencia tolerados.">
            <Numero valor={f.margenPallets} onChange={set('margenPallets')} />
          </Campo>
        </div>
        <Campo etiqueta="Observaciones">
          <textarea value={f.obs} onChange={(e) => set('obs')(e.target.value)} />
        </Campo>
        </div>
        </Pliegue>
        {falta ? <p className="oc-sub">{falta}</p> : null}
        {op.error ? <ErrorCaja mensaje={op.error} /> : null}
        <Boton tono="primario" disabled={op.ocupado || !!falta} onClick={() => void guardar()}>
          {op.ocupado ? 'Guardando…' : vuelo ? 'Guardar cambios' : 'Crear vuelo'}
        </Boton>
      </div>
    </Hoja>
  );
}
