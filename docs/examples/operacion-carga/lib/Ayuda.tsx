import { useState } from 'react';
import { CircleHelp } from 'lucide-react';
import { useGuardado } from './guardado';
import { Boton, Hoja } from './ui';

/**
 * «CÓMO FUNCIONA» — la guía corta de cada pantalla: para qué sirve, qué hacer en orden y qué hace Cortex solo.
 * Si cambia un botón o un paso de una pantalla, se cambia aquí también.
 */

interface Guia {
  para: string;
  /** Qué hacer, en orden: [lo que haces, qué pasa]. */
  pasos: [string, string][];
  solo?: string;
}

const GUIAS = {
  tablero: {
    para: 'Ver cómo va el día de un vistazo.',
    pasos: [
      ['Mira primero lo de arriba', 'Es lo que necesita a alguien ahora: un vuelo sin asignar, un trámite por vencer o un evento crítico.'],
      ['Lee la frase de cada vuelo', 'Dice en palabras cómo va. Con los filtros ves solo los que están en tierra, por llegar o demorados.'],
      ['Toca un vuelo para abrirlo', 'Más abajo, en «Más del día», están las cifras y la línea de tiempo.'],
    ],
    solo: 'Se actualiza sin que toques nada.',
  },
  bandeja: {
    para: 'Saber qué te toca hacer, en orden.',
    pasos: [
      ['Empieza por el primer vuelo', 'Lo más urgente siempre está arriba. Cada renglón dice qué falta.'],
      ['Tócalo', 'Se abre el vuelo justo en el paso que sigue.'],
      ['Termina y vuelve', 'Cuando un vuelo no necesita nada más, sale de la lista.'],
    ],
    solo: 'Cortex revisa los vuelos y arma esta lista. No tienes que acordarte de nada.',
  },
  prealertas: {
    para: 'Recibir lo que los clientes anuncian antes de que llegue el vuelo.',
    pasos: [
      ['Escríbela a mano, pega el correo o sube la foto o el PDF', 'Del correo y de los archivos, Cortex lee las guías, las piezas y los kilos.'],
      ['Revisa y crea', 'Corrige lo que haga falta. Nada se guarda hasta que tú lo confirmes.'],
      ['Únelas a su vuelo', 'Si el vuelo ya existe, toca «Unirla». Si no existe, el mismo botón lo crea.'],
    ],
    solo: 'Las prealertas que envían los clientes desde su pantalla también llegan aquí.',
  },
  vuelos: {
    para: 'Encontrar un vuelo o crear uno nuevo.',
    pasos: [
      ['Busca por número, o filtra por día', 'Con «Sin terminar» ves los que todavía tienen algo pendiente.'],
      ['Si no está, toca «Nuevo vuelo»', 'Con el número y la fecha basta para empezar.'],
      ['Toca el vuelo para abrirlo', 'Ahí trabajas todos sus papeles, paso por paso.'],
    ],
  },
  vuelo: {
    para: 'Llevar un vuelo de principio a fin, sin saltarte nada.',
    pasos: [
      ['Sigue los pasos de arriba', 'El círculo negro es el que toca ahora. Los verdes ya están.'],
      ['Prealertas y manifiesto', 'Une lo que anunciaron los clientes y sube el manifiesto: Cortex lo lee y arma las guías.'],
      ['Llegada y diferencias', 'Confirma qué llegó. Cortex compara con el manifiesto y te muestra solo lo que no cuadra.'],
      ['DIAN, clientes y documentos', 'Prepara el texto del trámite, avisa a los clientes y completa los papeles que falten.'],
    ],
    solo: 'A la DIAN no se envía nada desde aquí: lo presentas tú y luego escribes el número de radicado.',
  },
  tramites: {
    para: 'Que ningún plazo de la DIAN se venza.',
    pasos: [
      ['Atiende el de arriba', 'Es el que vence primero. Rojo es vencido y amarillo es que falta poco.'],
      ['Toca «Preparar»', 'Para el informe de descargue, Cortex deja listo el formato 1207 con el mismo orden de la pantalla de la DIAN, en PDF y en Excel. Pásalo campo por campo y guárdalo como soporte.'],
      ['Escribe el número de radicado', 'Así queda como presentado y deja de aparecer.'],
    ],
    solo: 'El reloj de cada plazo arranca solo. Las horas se cambian abajo, en «Los plazos de cada trámite».',
  },
  documentos: {
    para: 'Encontrar cualquier papel y ver a qué vuelos les falta alguno.',
    pasos: [
      ['Busca por vuelo, guía, cliente o documento', 'La guía la encuentras con guiones o sin ellos.'],
      ['Toca «Completar» en los que falte algo', 'Se abre el vuelo en sus documentos para subirlos.'],
      ['Si un documento no corresponde, márcalo «No aplica»', 'Deja de salir como faltante.'],
    ],
    solo: 'Lo que ya subiste en la prealerta, el manifiesto o el trámite cuenta solo. No lo subas otra vez.',
  },
  asignar: {
    para: 'Decidir quién atiende cada vuelo y quién hace cada tarea.',
    pasos: [
      ['Asigna los vuelos', 'Cada operario solo ve y empieza los vuelos que le asignes. Se los puedes pasar a otra persona antes de que empiece.'],
      ['Para una tarea, di qué hay que hacer', 'Recoger, entregar, trasladar o apoyar un vuelo, y de dónde a dónde.'],
      ['Elige quién y para cuándo', 'Primero salen los que están en turno, con lo que ya tienen pendiente.'],
      ['Toca «Crear y avisar»', 'Le llega al celular. Abajo ves cómo va cada tarea y puedes pasarla a otra persona.'],
    ],
  },
  aprobar: {
    para: 'Revisar lo que hizo el operario y cerrar el vuelo.',
    pasos: [
      ['Abre el vuelo', 'Ves en una hoja lo que llegó, los tiempos, los equipos y las fotos.'],
      ['Fíjate en los avisos', 'Te marcan si faltó carga o si se trabajó fuera de la zona.'],
      ['Cierra o pide corrección', 'Si algo está mal, escribe qué corregir y el vuelo vuelve al operario.'],
    ],
    solo: 'Si lo rechazas, los equipos de ese vuelo no se pagan.',
  },
  turnos: {
    para: 'Aprobar los turnos y saber cuántas horas pagar.',
    pasos: [
      ['Revisa «Por aprobar»', 'Está la entrada y la salida que cada persona marcó en su celular.'],
      ['Aprueba, o corrige la hora', 'Corrige cuando alguien olvidó marcar la salida.'],
      ['Mira «Horas de la quincena»', 'Ahí están las horas extras y los recargos de cada persona, listos para descargar a Excel.'],
    ],
    solo: 'Cortex calcula las extras y los recargos con los turnos aprobados.',
  },
  centro: {
    para: 'Seguir la plataforma en vivo, sin llamar a nadie.',
    pasos: [
      ['Mira las novedades', 'Entran solas. Las críticas suenan.'],
      ['Toca «Lo vi» o «Lo tomo»', 'Así los demás saben que alguien ya se está encargando.'],
      ['Usa el «Modo TV» en una pantalla grande', 'Se ve en letra grande y va cambiando de sección.'],
    ],
  },
  costos: {
    para: 'Saber cuánto se les debe a los proveedores y cuánto cuesta cada vuelo.',
    pasos: [
      ['Revisa «Por pagar»', '«Probable» es lo que falta confirmar. «Aprobado» es lo que ya se puede pagar.'],
      ['Mira «Por vuelo»', 'Compara por vuelo, aerolínea, proveedor o día.'],
      ['Mantén al día el «Tarifario»', 'De ahí sale el precio de cada equipo, por uso, hora, turno o día.'],
    ],
    solo: 'El costo aparece cuando el operario anota un equipo. En «Exportar» lo bajas para Excel.',
  },
  eventos: {
    para: 'Dejar registro de lo que pasa en plataforma: daños, demoras o equipos varados.',
    pasos: [
      ['Cuenta qué pasó', 'Puedes escribirlo o dictarlo, y agregar fotos.'],
      ['Dilo si es crítico', 'Los críticos les aparecen de primeros a los demás.'],
      ['El supervisor lo cierra', 'Lo marca como «Revisado» o «Resuelto» y puede dejar una nota.'],
    ],
  },
  indicadores: {
    para: 'Ver si la operación mejora o empeora.',
    pasos: [
      ['Elige el periodo', 'Este mes, el pasado, 7 días, 30 días o todo.'],
      ['Lee las preguntas de arriba', 'Cuánta carga, qué tan rápido, cuántos con diferencias y cuánto costó.'],
      ['Compara', 'Por aerolínea o por operario, en los cuadros de abajo.'],
    ],
    solo: 'Todo sale de lo que el equipo ya registró. Aquí no se digita nada.',
  },
  torre: {
    para: 'Ver en el mapa quién está dónde y qué vuelos vienen.',
    pasos: [
      ['Mira el mapa', 'Cada punto es un operario que está compartiendo su ubicación.'],
      ['Revisa los vuelos por llegar', 'Con su hora y su posición.'],
      ['Atiende las alertas', 'Trabajo fuera de la zona, diferencias y eventos críticos.'],
    ],
    solo: 'Esta pantalla es solo para mirar. No cambia nada.',
  },
  campo: {
    para: 'Hacer tu trabajo desde el celular, una cosa a la vez.',
    pasos: [
      ['Al llegar, toca «Entrar a turno»', 'Con eso se pagan tus horas. Al irte, toca «Salir».'],
      ['Empieza el vuelo que te asignaron', 'Solo ves los tuyos. Cuando te asignan uno, te llega el aviso.'],
      ['Sigue lo que te pregunta', 'Cuándo empezó el descargue, cuánto llegó y cuándo terminó.'],
      ['Anota los equipos alquilados con su foto', 'Cuando lo entregues, toca «Ya lo devolví».'],
      ['Toca «Cerrar vuelo»', 'El supervisor lo recibe para revisarlo.'],
    ],
    solo: '¿Sin señal? Sigue normal: todo se guarda y se envía solo cuando vuelva.',
  },
  portal: {
    para: 'Avisarnos qué carga viene, antes de que llegue el vuelo.',
    pasos: [
      ['Toca «Nueva prealerta»', 'Escribe la guía, el vuelo, las piezas y los kilos. Adjunta la guía aérea o la factura.'],
      ['¿Son muchas? Pégalas desde Excel', 'Las revisas antes de enviarlas.'],
      ['Sigue su estado en «Mis prealertas»', 'Ves cuándo viene en camino, cuándo llegó y si hubo alguna novedad.'],
    ],
  },
} satisfies Record<string, Guia>;

export type Pantallas = keyof typeof GUIAS;
export const hayGuia = (id?: string): id is Pantallas => !!id && id in GUIAS;

/** Botón y hoja. Con texto hasta que la persona la abre la primera vez; después queda sólo el signo. */
export function Ayuda({ de }: { de: Pantallas }) {
  const [abierta, setAbierta] = useState(false);
  const [vista, setVista] = useGuardado<'no' | 'si'>(`guia:${de}`, 'no', ['no', 'si']);
  const g: Guia = GUIAS[de];
  const cerrar = () => {
    setAbierta(false);
    setVista('si');
  };
  return (
    <>
      <button type="button" className={`oc-btn chico ay-btn ${vista === 'si' ? 'solo' : ''}`} onClick={() => setAbierta(true)} aria-label="Cómo funciona esta pantalla" title="Cómo funciona">
        <CircleHelp size={17} aria-hidden="true" />
        {vista === 'si' ? null : <span className="ay-tx">Cómo funciona</span>}
      </button>
      {abierta ? (
        <Hoja titulo="Cómo funciona" onCerrar={cerrar}>
          <p className="ay-para">{g.para}</p>
          <ol className="ay-pasos">
            {g.pasos.map(([que, pasa]) => (
              <li key={que}>
                <b>{que}</b>
                <span>{pasa}</span>
              </li>
            ))}
          </ol>
          {g.solo ? <p className="ay-solo">{g.solo}</p> : null}
          <Boton tono="primario" onClick={cerrar}>Entendido</Boton>
        </Hoja>
      ) : null}
    </>
  );
}
