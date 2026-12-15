import { cortex } from '@cortex/app-sdk';
import { useMemo, useState } from 'react';
import { type Cliente, type Grupo, type Pegada, T_GUIAS, type Tarifa, leerPegado } from './datos';
import { entero, hoyIso, kg, tarifaTxt } from './formato';

/** Pegar varias guías copiadas de Excel en un manifiesto. */

export const mensaje = (e: unknown): string =>
  e instanceof Error ? e.message : 'No se pudo guardar. Vuelve a intentar.';

export function Pegar({
  g,
  clientes,
  tarifas,
  cerrar,
  recargar,
  decir,
}: {
  g: Grupo;
  clientes: Cliente[];
  tarifas: Tarifa[];
  cerrar: () => void;
  recargar: () => Promise<void>;
  decir: (t: string, mal?: boolean) => void;
}) {
  const [texto, setTexto] = useState('');
  const [avance, setAvance] = useState<number | null>(null);
  const filas: Pegada[] = useMemo(
    () => leerPegado(texto, clientes, tarifas),
    [texto, clientes, tarifas],
  );
  const buenas = filas.filter((f) => !f.problema);
  const yaEstan = new Set(g.guias.map((x) => x.guia));

  const crear = async () => {
    let hechas = 0;
    const fallas: string[] = [];
    setAvance(0);
    for (const f of buenas) {
      try {
        await cortex.tables.insert(T_GUIAS, {
          cliente: f.clienteId,
          aliado: f.aliado,
          guia: f.guia,
          parciales: 'No',
          piezas: f.piezas ?? '',
          kilos: f.kilos ?? '',
          tarifa: f.tarifaId,
          tarifa_usd: f.tarifaUsd ?? '',
          manifiesto: g.m.id,
          fecha_traslado: g.m.fechaTraslado || g.guias[0]?.fechaTraslado || hoyIso(),
          origen: 'Nuevo',
          etapa: 'Prefacturada',
        });
        hechas++;
      } catch (e) {
        fallas.push(`${f.guia}: ${mensaje(e)}`);
      }
      setAvance(hechas + fallas.length);
    }
    await recargar();
    setAvance(null);
    if (fallas.length)
      decir(`${hechas} guías creadas; ${fallas.length} no entraron. ${fallas[0]}`, true);
    else decir(`${hechas} guías creadas.`);
    cerrar();
  };

  return (
    <div
      className="modal-fondo"
      onClick={cerrar}
      onKeyDown={(e) => (e.key === 'Escape' ? cerrar() : undefined)}
      role="presentation"
    >
      <div
        className="modal"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Pegar desde Excel"
      >
        <h2 className="titulo" style={{ fontSize: 22, margin: 0 }}>
          Pegar guías desde Excel
        </h2>
        <p className="tenue" style={{ margin: '6px 0 12px' }}>
          Copia las filas en Excel y pégalas aquí. Columnas: Cliente, Guía, Piezas, Kilos y Tarifa.
          Si copias también los títulos, se acomodan solas.
        </p>
        <textarea
          className="campo"
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          placeholder={'BBIC\t729-4410 2231\t12\t310\t0,08'}
          aria-label="Filas pegadas"
        />
        {filas.length > 0 && (
          <table className="tabla num">
            <thead>
              <tr>
                <th>Cliente</th>
                <th>Guía</th>
                <th>Piezas</th>
                <th>Kilos</th>
                <th>Tarifa</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {filas.slice(0, 60).map((f, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: filas pegadas, sin id
                <tr key={i} className={f.problema ? 'mal' : ''}>
                  <td>
                    {f.cliente}
                    {f.aliado ? ` // ${f.aliado}` : ''}
                  </td>
                  <td>{f.guia}</td>
                  <td>{entero(f.piezas)}</td>
                  <td>{kg(f.kilos)}</td>
                  <td>{f.tarifaUsd === null ? 'Sin tarifa' : tarifaTxt(f.tarifaUsd)}</td>
                  <td>{f.problema || (yaEstan.has(f.guia) ? 'Ya está en el manifiesto' : '')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <div className="pie">
          <span className="tenue" style={{ fontSize: 12 }}>
            {filas.length
              ? `${buenas.length} de ${filas.length} filas se pueden crear${filas.length > 60 ? ' (se muestran 60)' : ''}.`
              : 'Todavía no hay filas.'}
          </span>
          <div className="acciones">
            <button type="button" className="btn plano" onClick={cerrar} disabled={avance !== null}>
              Cancelar
            </button>
            <button
              type="button"
              className="btn tinta"
              onClick={() => void crear()}
              disabled={!buenas.length || avance !== null}
            >
              {avance !== null
                ? `Creando ${avance} de ${buenas.length}…`
                : `Crear ${buenas.length} ${buenas.length === 1 ? 'guía' : 'guías'}`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
