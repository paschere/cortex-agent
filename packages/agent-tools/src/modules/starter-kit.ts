import { MODULE_PRESETS, type ModulePreset } from './presets';

/**
 * «ARRANCA CON ESTO»: LO QUE SE LE SUGIERE A CADA TIPO DE EMPRESA.
 *
 * Después de «¿Qué hace tu empresa?», la puesta en marcha ofrece 2–3
 * plantillas de flujo y 1–2 plugins hechos para ese tipo de empresa, cada uno
 * con el porqué en palabras de la empresa. Es una SUGERENCIA: crear una
 * plantilla pasa por el chat y su tarjeta de aprobación (`trackers.define`), e
 * instalar un plugin es de un administrador, como en /plugins.
 *
 * Puro y sin importaciones de valor fuera de ./presets: lo lee también la
 * pantalla (componente cliente) por ruta directa.
 */

export type PresetKey = ModulePreset['key'];

export interface StarterItem {
  /** Id de la plantilla (`WORKFLOW_TEMPLATES`) o slug del plugin (`PLUGIN_CATALOG`). */
  id: string;
  /** Por qué le sirve a ESTE tipo de empresa. */
  why: string;
}

export interface StarterKit {
  preset: PresetKey;
  templates: StarterItem[];
  plugins: StarterItem[];
}

export const STARTER_KITS: Readonly<Record<PresetKey, Omit<StarterKit, 'preset'>>> = {
  comercio: {
    templates: [
      {
        id: 'cotizacion_venta',
        why: 'Cada cotización con su estado hasta que se vende o se pierde, y por qué.',
      },
      {
        id: 'solicitud_compra',
        why: 'Lo que pide la tienda o la bodega, aprobado antes de comprar.',
      },
      {
        id: 'caso_soporte',
        why: 'Garantías, cambios y reclamos, sin que se pierda ninguno.',
      },
    ],
    plugins: [{ id: 'seo', why: 'Que te encuentren en Google antes que a la competencia.' }],
  },
  servicios: {
    templates: [
      {
        id: 'cotizacion_venta',
        why: 'Cada propuesta con su estado hasta que el cliente firma.',
      },
      {
        id: 'caso_soporte',
        why: 'Cada solicitud de un cliente con responsable y fecha.',
      },
      {
        id: 'reembolso_gastos',
        why: 'Los gastos del equipo con su foto, aprobados antes de pagar.',
      },
    ],
    plugins: [
      { id: 'seo', why: 'Que los clientes que buscan tu servicio te encuentren.' },
      {
        id: 'licitaciones',
        why: 'Los procesos públicos abiertos en lo tuyo, con lo que te falta para presentarte.',
      },
    ],
  },
  logistica: {
    templates: [
      {
        id: 'novedad_operacion',
        why: 'Retrasos, daños y accidentes reportados desde la ruta, con foto.',
      },
      {
        id: 'visita_campo',
        why: 'Entregas y visitas con ubicación, foto y firma del cliente.',
      },
      {
        id: 'reembolso_gastos',
        why: 'Peajes, combustible y viáticos con su soporte.',
      },
    ],
    plugins: [
      {
        id: 'licitaciones',
        why: 'Contratos de transporte del Estado que se abren cada semana.',
      },
      {
        id: 'politica_tendencias',
        why: 'Normas de tránsito, peajes y combustible que cambian tu costo.',
      },
    ],
  },
  manufactura: {
    templates: [
      {
        id: 'solicitud_compra',
        why: 'Materia prima e insumos aprobados antes de comprar.',
      },
      {
        id: 'novedad_operacion',
        why: 'Paradas de máquina, calidad y accidentes en la planta.',
      },
      {
        id: 'permiso_vacaciones',
        why: 'Permisos y vacaciones del personal sin papeles.',
      },
    ],
    plugins: [
      {
        id: 'politica_tendencias',
        why: 'Normas, aranceles y precios de insumos que te afectan.',
      },
      { id: 'licitaciones', why: 'Compras públicas de lo que fabricas.' },
    ],
  },
};

export function starterKit(preset: PresetKey): StarterKit {
  return { preset, ...STARTER_KITS[preset] };
}

/**
 * El tipo de empresa que mejor explica los módulos prendidos, o null si nadie
 * eligió todavía o si ninguno se parece (mejor no sugerir que sugerir mal).
 * Gana el que más de sus `on` tiene prendidos y menos de sus `off`; un empate
 * no se adivina.
 */
export function guessPreset(
  states: ReadonlyArray<{ key: string; enabled: boolean; isDefault: boolean }>,
): PresetKey | null {
  if (states.every((s) => s.isDefault)) return null;
  const on = new Set(states.filter((s) => s.enabled).map((s) => s.key));
  const scored = MODULE_PRESETS.map((p) => ({
    key: p.key,
    score:
      p.on.filter((k) => on.has(k)).length / p.on.length -
      p.off.filter((k) => on.has(k)).length / Math.max(1, p.off.length),
  })).sort((a, b) => b.score - a.score);
  const [best, second] = scored;
  if (!best || best.score < 0.6) return null;
  if (second && Math.abs(best.score - second.score) < 1e-9) return null;
  return best.key;
}
