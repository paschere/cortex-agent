import { CircleHelp, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

/** «CÓMO FUNCIONA» — la guía corta de Prefacturación. Si cambia un botón o un paso, se cambia aquí también. */
const PASOS: [string, string][] = [
  [
    'Las guías llegan de Operación',
    'Cuando un vuelo queda recibido, su manifiesto aparece aquí con las guías adentro. También puedes crearlas con «Nueva guía», o pegarlas desde Excel dentro de un manifiesto.',
  ],
  [
    'Busca lo que necesitas',
    'Escribe una guía, un manifiesto, una factura o un cliente. Los filtros te dejan ver solo lo que está por aprobar o incompleto.',
  ],
  [
    'Completa y corrige en el mismo renglón',
    'Las piezas, los kilos y la tarifa se cambian ahí. El total se calcula solo.',
  ],
  [
    'Aprueba o rechaza',
    'De una en una, o eligiendo varias. Si rechazas, escribe el motivo para que se pueda corregir.',
  ],
];

/** Enfoca sin correr la hoja hacia abajo en el celular. */
const enfocar = (e: HTMLButtonElement | null) => e?.focus({ preventScroll: true });

const LLAVE = 'pf:guia';
const leer = () => {
  try {
    return window.localStorage.getItem(LLAVE) === 'si';
  } catch {
    return false;
  }
};

/** El botón va en el encabezado y la hoja fuera de él: el encabezado se anima y encerraría una ventana fija. */
export function useAyuda() {
  const [abierta, setAbierta] = useState(false);
  const [vista, setVista] = useState(leer);
  const boton = useRef<HTMLButtonElement>(null);
  const cerrar = () => {
    setAbierta(false);
    setVista(true);
    boton.current?.focus();
    try {
      window.localStorage.setItem(LLAVE, 'si');
    } catch {
      /* sin almacenamiento: el botón sigue con su texto */
    }
  };
  // Con la guía abierta, los atajos de la lista (A aprueba, R rechaza…) no deben actuar por detrás.
  useEffect(() => {
    if (!abierta) return;
    const tecla = (e: KeyboardEvent) => {
      e.stopPropagation();
      if (e.key === 'Escape') cerrar();
    };
    window.addEventListener('keydown', tecla, true);
    return () => window.removeEventListener('keydown', tecla, true);
  });
  return {
    boton: (
      <button
        ref={boton}
        type="button"
        className={`btn ${vista ? 'icono' : ''}`}
        onClick={() => setAbierta(true)}
        aria-label="Cómo funciona esta pantalla"
        title="Cómo funciona"
      >
        <CircleHelp size={16} /> {vista ? null : <span className="ayuda-txt">Cómo funciona</span>}
      </button>
    ),
    hoja: abierta ? (
      <div
        className="modal-fondo"
        role="presentation"
        onMouseDown={(e) => e.target === e.currentTarget && cerrar()}
      >
        <div className="modal guia" role="dialog" aria-modal="true" aria-label="Cómo funciona">
          <div className="guia-cab">
            <h2>Cómo funciona</h2>
            <button type="button" className="btn plano icono" onClick={cerrar} aria-label="Cerrar">
              <X size={18} />
            </button>
          </div>
          <p className="guia-para">Revisar y aprobar las guías que se van a facturar.</p>
          <ol>
            {PASOS.map(([que, pasa]) => (
              <li key={que}>
                <b>{que}</b>
                <span>{pasa}</span>
              </li>
            ))}
          </ol>
          <p className="guia-solo">
            Cuando todas las guías de un manifiesto están aprobadas, el manifiesto queda aprobado
            solo y Cortex crea su factura en Siigo (antes te pregunta). Queda sin enviar a la DIAN:
            quien factura la revisa y la timbra desde Siigo.
          </p>
          <button type="button" className="btn tinta" onClick={cerrar} ref={enfocar}>
            Entendido
          </button>
        </div>
      </div>
    ) : null,
  };
}
