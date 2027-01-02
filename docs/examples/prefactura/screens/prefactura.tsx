import { cortex } from '@cortex/app-sdk';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  ClipboardPaste,
  ExternalLink,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  type ReactNode,
  type KeyboardEvent as TeclaReact,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  type Cliente,
  type Grupo,
  type Guia,
  type Manifiesto,
  ORDEN_GUIAS,
  PAGINA,
  PARCIALES,
  T_GUIAS,
  T_MANIFIESTOS,
  type Tarifa,
  aGuia,
  aManifiesto,
  agrupar,
  catalogos,
  faltas,
  pagina,
  todo,
} from '../lib/datos';
import { cop, dia, entero, hoyIso, kg, tarifaTxt, trmTxt, usd } from '../lib/formato';
import { type Llegada, Llegadas, cargarLlegadas, pasarAManifiesto } from '../lib/llegadas';
import { useAyuda } from '../lib/ayuda';
import { Pegar, mensaje } from '../lib/pegar';
import '../lib/tema.css';

/**
 * PREFACTURACIÓN — mesa rápida.
 *
 * Una sola pantalla para encontrar un manifiesto o una guía y actuar ya: se
 * escribe en el buscador, se corrige en el renglón (piezas, kilos, tarifa), se
 * eligen varias guías y se aprueban, rechazan, cambian de tarifa o de manifiesto
 * de una vez. Crear y editar a fondo se hace en un panel lateral, sin salir de
 * la lista. Mismas tablas, permisos y reglas de siempre: las decide el servidor.
 */

// El borrado llega con una versión nueva del motor: si no está, los botones no salen.
type Borrar = (tabla: string, id: string) => Promise<unknown>;
const borrarFila = (cortex.tables as unknown as { delete?: Borrar }).delete?.bind(cortex.tables) as
  | Borrar
  | undefined;

const aNum = (s: string): number | '' => {
  const t = s.trim().replace(/\./g, '').replace(',', '.');
  if (!t) return '';
  const n = Number(t);
  return Number.isFinite(n) ? n : '';
};
const redondo = (n: number) => Math.round(n * 100) / 100;
/** Sin mayúsculas ni tildes: así se compara lo que se busca. */
const plano = (s: string) => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');

/** Marca dentro de un texto lo que se escribió en el buscador. */
function Resalta({ texto, fichas }: { texto: string; fichas: string[] }) {
  const base = plano(texto);
  if (!fichas.length || !texto || base.length !== texto.length) return <>{texto}</>;
  const tramos: [number, number][] = [];
  for (const f of fichas) {
    let i = base.indexOf(f);
    while (i >= 0) {
      tramos.push([i, i + f.length]);
      i = base.indexOf(f, i + f.length);
    }
  }
  if (!tramos.length) return <>{texto}</>;
  tramos.sort((a, b) => a[0] - b[0]);
  const out: ReactNode[] = [];
  let en = 0;
  for (const [a, b] of tramos) {
    if (b <= en) continue;
    const desde = Math.max(a, en);
    if (desde > en) out.push(texto.slice(en, desde));
    out.push(<mark key={desde}>{texto.slice(desde, b)}</mark>);
    en = b;
  }
  if (en < texto.length) out.push(texto.slice(en));
  return <>{out}</>;
}

/** Recalcula los totales de una guía con un cambio que todavía va camino al servidor. */
const conTotales = (x: Guia, p: Partial<Guia>): Partial<Guia> => {
  const y = { ...x, ...p };
  const totalUsd = y.kilos !== null && y.tarifaUsd !== null ? redondo(y.kilos * y.tarifaUsd) : null;
  return {
    ...p,
    totalUsd,
    totalCop: totalUsd !== null && y.trm !== null ? Math.round(totalUsd * y.trm) : null,
  };
};
const TOPE = 25;

function Plata({ texto }: { texto: string }) {
  const m = /^(−?)(\$|USD)\s(.+)$/.exec(texto);
  if (!m) return <>{texto}</>;
  return (
    <>
      {m[1]}
      <span className="peso">{m[2]}</span>
      {m[3]}
    </>
  );
}

type Tono = 'rosa' | 'ambar' | 'verde' | 'azul';
function Chip({ tono, children }: { tono?: Tono; children: ReactNode }) {
  return <span className={`chip ${tono ?? ''}`}>{children}</span>;
}
const TONO: Record<string, Tono | undefined> = {
  Pendiente: 'ambar',
  OK: 'verde',
  Rechazado: 'rosa',
  'Enviado a Siigo': 'azul',
  'Error al enviar a Siigo': 'rosa',
};
/** Sólo lo que se lee en pantalla: lo guardado sigue siendo Pendiente, OK, Rechazado… */
const PALABRA: Record<string, string> = {
  Pendiente: 'Por aprobar',
  OK: 'Aprobada',
  Rechazado: 'Rechazada',
};
const estadoDe = (x: Guia): { texto: string; tono?: Tono } => {
  const f = faltas(x);
  if (x.estado === 'Pendiente' && f.length) return { texto: `Falta ${f[0]}`, tono: 'rosa' };
  return { texto: PALABRA[x.estado] ?? x.estado, tono: TONO[x.estado] };
};

interface Accion {
  texto: string;
  hacer: () => void;
}
type Decir = (texto: string, mal?: boolean, accion?: Accion) => void;

function useBrindis() {
  const [b, setB] = useState<{ texto: string; mal: boolean; accion?: Accion } | null>(null);
  const reloj = useRef<number | null>(null);
  const decir: Decir = useCallback((texto, mal, accion) => {
    setB({ texto, mal: !!mal, accion });
    if (reloj.current) window.clearTimeout(reloj.current);
    reloj.current = window.setTimeout(() => setB(null), mal || accion ? 7000 : 2400);
  }, []);
  return {
    decir,
    vista: b ? (
      <output className={`brindis ${b.mal ? 'mal' : ''}`}>
        {b.texto}
        {b.accion && (
          <button
            type="button"
            className="brindis-btn"
            onClick={() => {
              b.accion?.hacer();
              setB(null);
            }}
          >
            {b.accion.texto}
          </button>
        )}
      </output>
    ) : null,
  };
}

/** En pantallas táctiles no se enfoca solo: el teclado del celular taparía media pantalla. */
const esTactil = () => window.matchMedia?.('(hover: none)').matches ?? false;

function useAngosto() {
  const [angosto, setAngosto] = useState(
    () => window.matchMedia?.('(max-width: 720px)').matches ?? false,
  );
  useEffect(() => {
    const m = window.matchMedia?.('(max-width: 720px)');
    if (!m) return;
    const oir = () => setAngosto(m.matches);
    m.addEventListener('change', oir);
    return () => m.removeEventListener('change', oir);
  }, []);
  return angosto;
}

// ---------------------------------------------------------------------------
// Pantalla
// ---------------------------------------------------------------------------

interface Datos {
  manifiestos: Manifiesto[];
  guias: Guia[];
  clientes: Cliente[];
  tarifas: Tarifa[];
  pedidas: number;
  hayMas: boolean;
}
type Filtro = 'todo' | 'aprobar' | 'incompletas' | 'rechazadas' | 'aprobadas';
type Panel =
  | { tipo: 'guia'; guia: Guia | null; manifiestoId: string; numero?: string }
  | { tipo: 'manifiesto'; grupo: Grupo | null }
  | null;
type Correr = (fn: () => Promise<unknown>, listo: string) => Promise<boolean>;
/** Cambia una guía al instante: lo que viaja, cómo queda aquí y cómo estaba. */
type Editar = (
  x: Guia,
  campos: Record<string, unknown>,
  local: Partial<Guia>,
  previo: Record<string, unknown>,
) => void;

const pasa = (x: Guia, f: Filtro): boolean =>
  f === 'todo' ||
  (f === 'aprobar' && x.estado === 'Pendiente' && !faltas(x).length) ||
  (f === 'incompletas' && x.estado === 'Pendiente' && faltas(x).length > 0) ||
  (f === 'rechazadas' && x.estado === 'Rechazado') ||
  (f === 'aprobadas' && x.estado === 'OK');

export default function Prefactura() {
  const [datos, setDatos] = useState<Datos | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(true);
  const [ocupado, setOcupado] = useState(false);
  const [acciones, setAcciones] = useState<string[] | null>(null);
  const [llegadas, setLlegadas] = useState<Llegada[]>([]);
  const [rol, setRol] = useState('');
  const [buscar, setBuscar] = useState('');
  const [filtro, setFiltro] = useState<Filtro>('todo');
  const [elegidas, setElegidas] = useState<Set<string>>(new Set());
  const [abiertos, setAbiertos] = useState<Set<string> | null>(null);
  const [cuantos, setCuantos] = useState(12);
  const [panel, setPanel] = useState<Panel>(null);
  const [pegar, setPegar] = useState<Grupo | null>(null);
  const [motivoLote, setMotivoLote] = useState<string | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [completos, setCompletos] = useState<Set<string>>(new Set());
  const [guardando, setGuardando] = useState<Set<string>>(new Set());
  const [progreso, setProgreso] = useState<{ hecho: number; de: number } | null>(null);
  const caja = useRef<HTMLInputElement>(null);
  const raiz = useRef<HTMLDivElement>(null);
  const pegado = useRef<HTMLDivElement>(null);
  // Cada escritura sube la versión: una lectura que empezó antes ya no se pinta.
  const version = useRef(0);
  const enCurso = useRef(0);
  const relojRecarga = useRef<number | null>(null);
  const ultima = useRef<string | null>(null);
  const brindis = useBrindis();
  const decir = brindis.decir;

  const cargar = useCallback(async (paginas = 2) => {
    setCargando(true);
    // Aparte: si Operación todavía no está unida o el rol no ve los vuelos, la mesa abre igual.
    cargarLlegadas()
      .then(setLlegadas)
      .catch(() => setLlegadas([]));
    const v0 = version.current;
    try {
      const [ms, cat, ...gs] = await Promise.all([
        todo(T_MANIFIESTOS, { order: { field: 'fecha_traslado', dir: 'desc' } }, 1500),
        catalogos(),
        ...Array.from({ length: paginas }, (_, i) => pagina(T_GUIAS, ORDEN_GUIAS, i * PAGINA)),
      ]);
      if (v0 !== version.current || enCurso.current) return;
      setDatos({
        manifiestos: ms.map(aManifiesto),
        guias: gs.flat().map(aGuia),
        clientes: cat.clientes,
        tarifas: cat.tarifas,
        pedidas: paginas * PAGINA,
        hayMas: (gs[gs.length - 1]?.length ?? 0) === PAGINA,
      });
      setError(null);
    } catch (e) {
      setError(mensaje(e));
    } finally {
      setCargando(false);
    }
  }, []);

  useEffect(() => {
    void cargar();
    cortex.user
      .me()
      .then((u) => setRol(u.role))
      .catch(() => setRol(''));
    cortex.tables
      .listActions(T_GUIAS)
      .then((a) => setAcciones(a.map((x) => x.key)))
      .catch(() => setAcciones(null));
  }, [cargar]);

  const recargar = useCallback(
    () => cargar(Math.max(2, Math.round((datos?.pedidas ?? 0) / PAGINA))),
    [cargar, datos?.pedidas],
  );
  const puede = useCallback(
    (clave: string) => (acciones ? acciones.includes(clave) : true),
    [acciones],
  );

  const recargarRef = useRef(recargar);
  recargarRef.current = recargar;

  const correr: Correr = useCallback(
    async (fn, listo) => {
      setOcupado(true);
      version.current++;
      try {
        await fn();
        await recargar();
        decir(listo);
        return true;
      } catch (e) {
        await recargar().catch(() => undefined);
        decir(mensaje(e), true);
        return false;
      } finally {
        setOcupado(false);
      }
    },
    [recargar, decir],
  );

  // ---- Al vuelo: el cambio se ve ya, se guarda por detrás y se puede deshacer
  const parchar = useCallback(
    (id: string, p: Partial<Guia>) =>
      setDatos((d) => d && { ...d, guias: d.guias.map((x) => (x.id === id ? { ...x, ...p } : x)) }),
    [],
  );
  const alVuelo = useCallback(
    async (
      x: Guia,
      local: Partial<Guia>,
      escribir: () => Promise<unknown>,
      listo: string,
      deshacer?: () => void,
    ) => {
      version.current++;
      enCurso.current++;
      parchar(x.id, local);
      setGuardando((s) => new Set(s).add(x.id));
      try {
        await escribir();
        decir(listo, false, deshacer ? { texto: 'Deshacer', hacer: deshacer } : undefined);
      } catch (e) {
        parchar(x.id, x);
        decir(mensaje(e), true);
      } finally {
        enCurso.current--;
        setGuardando((s) => {
          const n = new Set(s);
          n.delete(x.id);
          return n;
        });
        if (!enCurso.current) {
          if (relojRecarga.current) window.clearTimeout(relojRecarga.current);
          relojRecarga.current = window.setTimeout(() => void recargarRef.current(), 900);
        }
      }
    },
    [parchar, decir],
  );
  const editar: Editar = useCallback(
    (x, campos, local, previo) => {
      const nuevo = conTotales(x, local);
      const viejo: Partial<Guia> = {
        piezas: x.piezas,
        kilos: x.kilos,
        tarifa: x.tarifa,
        tarifaUsd: x.tarifaUsd,
        totalUsd: x.totalUsd,
        totalCop: x.totalCop,
      };
      void alVuelo(
        x,
        nuevo,
        () => cortex.tables.update(T_GUIAS, x.id, campos),
        `Guía ${x.guia} guardada.`,
        () =>
          void alVuelo(
            { ...x, ...nuevo },
            viejo,
            () => cortex.tables.update(T_GUIAS, x.id, previo),
            `Guía ${x.guia} quedó como estaba.`,
          ),
      );
    },
    [alVuelo],
  );
  const aprobarUnaYa = useCallback(
    (x: Guia) =>
      void alVuelo(
        x,
        { estado: 'OK' },
        () => cortex.tables.action(T_GUIAS, x.id, 'aprobar'),
        `Guía ${x.guia} aprobada.`,
      ),
    [alVuelo],
  );

  const grupos = useMemo(
    () =>
      datos
        ? agrupar(datos.manifiestos, datos.guias).sort((a, b) => b.fecha.localeCompare(a.fecha))
        : [],
    [datos],
  );
  const porId = useMemo(() => new Map((datos?.guias ?? []).map((x) => [x.id, x])), [datos]);

  /* Aprobar la última guía de un manifiesto lo deja aprobado, y la regla «Prefactura al aprobar el
   * manifiesto» crea su factura en Siigo (sin enviarla a la DIAN). Se avisa antes, con el valor. */
  const confirmarFactura = useCallback(
    async (lista: Guia[]): Promise<boolean> => {
      const ids = new Set(lista.filter((x) => x.estado === 'Pendiente').map((x) => x.id));
      if (!ids.size) return true;
      const salen = grupos.filter(
        (g) =>
          !g.m.factura &&
          !g.m.cruce.startsWith('Cuadra') &&
          g.m.cruce !== 'Diferencia' &&
          g.guias.some((x) => ids.has(x.id)) &&
          g.guias.every((x) => ids.has(x.id) || x.estado === 'OK' || x.estado === 'Enviado a Siigo'),
      );
      if (!salen.length) return true;
      const total = salen.reduce((a, g) => a + g.cop, 0);
      const uno = salen.length === 1 ? salen[0] : null;
      const texto = uno
        ? `Con esta aprobación queda completo el manifiesto ${uno.m.numero || uno.m.nombre}: Cortex crea su factura en Siigo por ${cop(total)}${uno.m.facturarA ? ` a ${uno.m.facturarA}` : ''}. Queda sin enviar a la DIAN: la timbra quien factura, desde Siigo.`
        : `Con esta aprobación quedan completos ${salen.length} manifiestos: Cortex crea sus ${salen.length} facturas en Siigo por ${cop(total)} en total. Quedan sin enviar a la DIAN: las timbra quien factura, desde Siigo.`;
      return cortex.ui.confirm(texto, { confirmLabel: uno ? 'Aprobar y crear la factura' : 'Aprobar y crear las facturas' });
    },
    [grupos],
  );
  const aprobarUna = useCallback(
    (x: Guia) =>
      void confirmarFactura([x]).then((si) => {
        if (si) aprobarUnaYa(x);
      }),
    [confirmarFactura, aprobarUnaYa],
  );

  // Lo que se ve: cada manifiesto con las guías que pasan la búsqueda y el filtro.
  // Varias palabras afinan: «tranexco 729» encuentra la guía 729… de ese cliente.
  const q = plano(buscar).trim().replace(/\s+/g, ' ');
  const fichas = useMemo(() => (q ? q.split(' ') : []), [q]);
  const vista = useMemo(() => {
    const out: { g: Grupo; guias: Guia[]; porManifiesto: boolean }[] = [];
    for (const g of grupos) {
      const m = g.m;
      const tm = plano([m.nombre, m.numero, m.fva, m.factura, m.vuelo].join(' '));
      const delManifiesto = fichas.length > 0 && fichas.every((t) => tm.includes(t));
      const guias = g.guias.filter((x) => {
        if (!pasa(x, filtro)) return false;
        if (!fichas.length || delManifiesto) return true;
        const tx = plano(`${x.guia} ${x.cliente?.label ?? ''} ${x.aliado} ${x.vuelo}`);
        return fichas.every((t) => tx.includes(t) || tm.includes(t));
      });
      if (
        guias.length ||
        (delManifiesto && filtro === 'todo') ||
        (!q && filtro === 'todo' && !g.guias.length && !m.factura)
      )
        out.push({ g, guias, porManifiesto: delManifiesto });
    }
    return out;
  }, [grupos, q, fichas, filtro]);
  const activo = !!q || filtro !== 'todo';
  const visibles = activo ? vista.slice(0, 40) : vista.slice(0, cuantos);
  const estaAbierto = (id: string, i: number) =>
    abiertos ? abiertos.has(id) : activo ? true : i < 2;
  const alternar = (id: string, i: number) => {
    const base =
      abiertos ?? new Set(visibles.filter((v, k) => estaAbierto(v.g.m.id, k)).map((v) => v.g.m.id));
    const s = new Set(base);
    if (estaAbierto(id, i)) s.delete(id);
    else s.add(id);
    setAbiertos(s);
  };
  // Al cambiar la búsqueda o el filtro, lo abierto vuelve a decidirse solo.
  // biome-ignore lint/correctness/useExhaustiveDependencies: sólo al cambiar q o filtro
  useEffect(() => setAbiertos(null), [q, filtro]);

  // Las guías que se ven, en el orden de la pantalla: por ahí camina el teclado.
  const orden: Guia[] = [];
  visibles.forEach((v, i) => {
    if (estaAbierto(v.g.m.id, i))
      orden.push(...(completos.has(v.g.m.id) ? v.guias : v.guias.slice(0, TOPE)));
  });
  const irA = (id: string | null) => {
    setCursor(id);
    if (id)
      requestAnimationFrame(() =>
        raiz.current?.querySelector(`[data-fila="${id}"]`)?.scrollIntoView({ block: 'nearest' }),
      );
  };
  const mover = (paso: number) => {
    if (!orden.length) return;
    const i = orden.findIndex((x) => x.id === cursor);
    const n = i < 0 ? (paso > 0 ? 0 : orden.length - 1) : i + paso;
    irA(orden[Math.max(0, Math.min(orden.length - 1, n))]?.id ?? null);
  };

  // La barra de búsqueda se queda arriba; los títulos de manifiesto se pegan debajo.
  useEffect(() => {
    const el = pegado.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() =>
      raiz.current?.style.setProperty('--alto-pegado', `${el.offsetHeight}px`),
    );
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const cuenta = useMemo(() => {
    const c = { aprobar: 0, incompletas: 0, rechazadas: 0, aprobadas: 0, copAprobar: 0 };
    for (const g of grupos)
      for (const x of g.guias) {
        if (pasa(x, 'aprobar')) {
          c.aprobar++;
          c.copAprobar += x.totalCop ?? 0;
        } else if (pasa(x, 'incompletas')) c.incompletas++;
        else if (pasa(x, 'rechazadas')) c.rechazadas++;
        else if (pasa(x, 'aprobadas')) c.aprobadas++;
      }
    return c;
  }, [grupos]);

  // ---- Elegir y actuar en lote
  const sel = useMemo(
    () => [...elegidas].map((id) => porId.get(id)).filter((x): x is Guia => !!x),
    [elegidas, porId],
  );
  const marcar = (ids: string[], on: boolean) =>
    setElegidas((s) => {
      const n = new Set(s);
      for (const id of ids) on ? n.add(id) : n.delete(id);
      return n;
    });
  /** Una casilla: con Mayús se eligen todas las que hay entre ésta y la anterior. */
  const elegir = (id: string, on: boolean, rango: boolean) => {
    const a = orden.findIndex((x) => x.id === ultima.current);
    const b = orden.findIndex((x) => x.id === id);
    if (rango && a >= 0 && b >= 0)
      marcar(
        orden.slice(Math.min(a, b), Math.max(a, b) + 1).map((x) => x.id),
        on,
      );
    else marcar([id], on);
    ultima.current = id;
  };
  const listasSel = sel.filter((x) => x.estado === 'Pendiente' && !faltas(x).length);
  const incompletasSel = sel.filter((x) => x.estado === 'Pendiente' && faltas(x).length).length;
  const editables = sel.filter((x) => x.estado !== 'Enviado a Siigo');

  const enLote = async (
    lista: Guia[],
    fn: (x: Guia) => Promise<unknown>,
    hecho: (n: number) => string,
    /** Cómo devolver una guía a como estaba; si se da, el aviso ofrece «Deshacer». */
    volver?: (x: Guia) => Promise<unknown>,
  ) => {
    if (!lista.length) return;
    let falla = '';
    let i = 0;
    let n = 0;
    const hechas: Guia[] = [];
    setOcupado(true);
    setProgreso({ hecho: 0, de: lista.length });
    version.current++;
    // De a tres a la vez: rápido sin atropellar al servidor.
    const obrero = async () => {
      while (i < lista.length) {
        const x = lista[i++] as Guia;
        try {
          await fn(x);
          hechas.push(x);
        } catch (e) {
          falla = `${x.guia}: ${mensaje(e)}`;
        }
        setProgreso({ hecho: ++n, de: lista.length });
      }
    };
    await Promise.all(Array.from({ length: Math.min(3, lista.length) }, obrero));
    await recargar().catch(() => undefined);
    setOcupado(false);
    setProgreso(null);
    setElegidas(new Set());
    const ok = hechas.length;
    if (falla) decir(`${hecho(ok)} ${lista.length - ok} no se pudieron. ${falla}`, true);
    else
      decir(
        hecho(ok),
        false,
        volver && {
          texto: 'Deshacer',
          hacer: () =>
            void enLote(
              hechas,
              volver,
              (k) => `${k} ${k === 1 ? 'guía quedó' : 'guías quedaron'} como antes.`,
            ),
        },
      );
  };
  const aprobarVarias = async (lista: Guia[]) => {
    if (await confirmarFactura(lista)) await aprobarVariasYa(lista);
  };
  const aprobarVariasYa = (lista: Guia[]) =>
    enLote(
      lista,
      (x) => cortex.tables.action(T_GUIAS, x.id, 'aprobar'),
      (n) => `${n} ${n === 1 ? 'guía aprobada' : 'guías aprobadas'}.`,
    );
  const rechazarVarias = (motivo: string) =>
    enLote(
      sel.filter((x) => x.estado === 'Pendiente'),
      async (x) => {
        await cortex.tables.update(T_GUIAS, x.id, { motivo_rechazo: motivo });
        await cortex.tables.action(T_GUIAS, x.id, 'rechazar', { reason: motivo });
      },
      (n) => `${n} ${n === 1 ? 'guía rechazada' : 'guías rechazadas'}.`,
    );
  const tarifaVarias = (t: Tarifa) =>
    enLote(
      editables,
      (x) => cortex.tables.update(T_GUIAS, x.id, { tarifa: t.id, tarifa_usd: t.usd }),
      (n) => `Tarifa ${tarifaTxt(t.usd)} en ${n} ${n === 1 ? 'guía' : 'guías'}.`,
      (x) =>
        cortex.tables.update(T_GUIAS, x.id, {
          tarifa: x.tarifa?.id ?? '',
          tarifa_usd: x.tarifaUsd ?? '',
        }),
    );
  const moverVarias = (id: string) =>
    enLote(
      editables,
      (x) => cortex.tables.update(T_GUIAS, x.id, { manifiesto: id }),
      (n) => `${n} ${n === 1 ? 'guía movida' : 'guías movidas'}.`,
      (x) => cortex.tables.update(T_GUIAS, x.id, { manifiesto: x.manifiestoId }),
    );
  const borrarVarias = async () => {
    if (!borrarFila) return;
    const lista = sel.filter((x) => x.estado === 'Pendiente' || x.estado === 'Rechazado');
    if (!lista.length) return decir('Sólo se borran guías pendientes o rechazadas.', true);
    const ok = await cortex.ui
      .confirm(
        `Borrar ${lista.length} ${lista.length === 1 ? 'guía' : 'guías'}. No se puede deshacer.`,
        { confirmLabel: 'Borrar' },
      )
      .catch(() => false);
    if (ok)
      await enLote(
        lista,
        (x) => borrarFila(T_GUIAS, x.id),
        (n) => `${n} ${n === 1 ? 'guía borrada' : 'guías borradas'}.`,
      );
  };

  // ---- Teclado: «/» busca, ↑↓ recorre, X elige, Enter abre, E kilos, A aprueba, R rechaza
  useEffect(() => {
    const tecla = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const casilla = t?.tagName === 'INPUT' && (t as HTMLInputElement).type === 'checkbox';
      const escribiendo =
        !!t &&
        !casilla &&
        (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT');
      const enBoton = casilla || t?.tagName === 'BUTTON' || t?.tagName === 'A';
      if (panel || pegar) return;
      if (e.key === '/' && !escribiendo) {
        e.preventDefault();
        caja.current?.focus();
        caja.current?.select();
        return;
      }
      if (e.key === 'Escape') {
        if (escribiendo) (t as HTMLElement).blur();
        else if (elegidas.size) setElegidas(new Set());
        else if (cursor) setCursor(null);
        else setBuscar('');
        return;
      }
      if (escribiendo || e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key.toLowerCase();
      const actual = orden.find((x) => x.id === cursor) ?? null;
      if (k === 'arrowdown' || k === 'j') {
        e.preventDefault();
        mover(1);
      } else if (k === 'arrowup' || k === 'k') {
        e.preventDefault();
        mover(-1);
      } else if ((k === 'x' || (k === ' ' && !enBoton)) && actual) {
        e.preventDefault();
        elegir(actual.id, !elegidas.has(actual.id), e.shiftKey);
      } else if (k === 'enter' && !enBoton && actual) {
        e.preventDefault();
        setPanel({ tipo: 'guia', guia: actual, manifiestoId: actual.manifiestoId });
      } else if (k === 'e' && actual) {
        e.preventDefault();
        raiz.current
          ?.querySelector<HTMLElement>(`[data-fila="${actual.id}"] [data-celda="kilos"]`)
          ?.click();
      } else if (k === 'a' && puede('aprobar') && !ocupado) {
        if (elegidas.size) void aprobarVarias(listasSel);
        else if (actual && actual.estado === 'Pendiente' && !faltas(actual).length) {
          const i = orden.indexOf(actual);
          aprobarUna(actual);
          irA((orden[i + 1] ?? orden[i - 1] ?? actual).id);
        } else if (actual) decir('Esa guía no se puede aprobar todavía.', true);
      } else if (k === 'r' && puede('rechazar') && !ocupado) {
        if (!elegidas.size && actual?.estado === 'Pendiente') marcar([actual.id], true);
        if (elegidas.size || actual?.estado === 'Pendiente') {
          e.preventDefault();
          setMotivoLote('');
        }
      }
    };
    window.addEventListener('keydown', tecla);
    return () => window.removeEventListener('keydown', tecla);
  });

  const ayuda = useAyuda();
  const filtros: { id: Filtro; texto: string; n?: number }[] = [
    { id: 'todo', texto: 'Todo' },
    { id: 'aprobar', texto: 'Por aprobar', n: cuenta.aprobar },
    { id: 'incompletas', texto: 'Incompletas', n: cuenta.incompletas },
    { id: 'rechazadas', texto: 'Rechazadas', n: cuenta.rechazadas },
    { id: 'aprobadas', texto: 'Aprobadas', n: cuenta.aprobadas },
  ];
  // Para pasar de una guía a otra sin cerrar el panel.
  const enPanel = panel?.tipo === 'guia' && panel.guia ? panel.guia.id : null;
  const iPanel = enPanel ? orden.findIndex((x) => x.id === enPanel) : -1;
  const abrir = (x: Guia) => setPanel({ tipo: 'guia', guia: x, manifiestoId: x.manifiestoId });
  // La siguiente que espera aprobación: primero hacia abajo y, si no hay, desde arriba.
  const sigPorAprobar =
    iPanel >= 0
      ? [...orden.slice(iPanel + 1), ...orden.slice(0, iPanel)].find((x) => pasa(x, 'aprobar'))
      : undefined;
  const angosto = useAngosto();
  const aprobador = puede('aprobar');
  /** La tarjeta de «lo que sigue»: lista la vista y abre la primera. */
  const atender = (f: 'aprobar' | 'incompletas') => {
    setBuscar('');
    setFiltro(f);
    const primera = grupos.flatMap((g) => g.guias).find((x) => pasa(x, f));
    if (primera) abrir(primera);
  };
  const sigue =
    !datos || !rol
      ? null
      : aprobador
        ? cuenta.aprobar
          ? ('aprobar' as const)
          : null
        : cuenta.incompletas
          ? ('incompletas' as const)
          : null;
  const resumen = [
    sigue === 'aprobar'
      ? ''
      : cuenta.aprobar
        ? `${entero(cuenta.aprobar)} guías por aprobar (${cop(cuenta.copAprobar)})`
        : 'Nada por aprobar',
    cuenta.incompletas && sigue !== 'incompletas'
      ? `${entero(cuenta.incompletas)} incompletas`
      : '',
    cuenta.rechazadas ? `${entero(cuenta.rechazadas)} rechazadas` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  const nGuias = visibles.reduce((t, v) => t + v.guias.length, 0);
  let desde = '';
  for (let i = (datos?.guias.length ?? 0) - 1; i >= 0 && !desde; i--)
    desde = datos?.guias[i]?.fechaTraslado ?? '';
  const rechazarLote = () => {
    if (motivoLote?.trim()) void rechazarVarias(motivoLote.trim());
    setMotivoLote(null);
  };

  return (
    <div className={`pf ${sel.length ? 'con-lote' : ''}`} ref={raiz}>
      <header className="cab entra">
        <div>
          <h1 className="titulo">Prefacturación</h1>
          {resumen && <p className="tenue num">{resumen}</p>}
        </div>
        <div className="acciones">
          <button
            type="button"
            className="btn icono"
            onClick={() => void recargar()}
            aria-label="Actualizar"
            disabled={cargando}
          >
            <RefreshCw size={16} />
          </button>
          <button
            type="button"
            className="btn"
            onClick={() =>
              setPanel({ tipo: 'guia', guia: null, manifiestoId: visibles[0]?.g.m.id ?? '' })
            }
            disabled={!datos}
          >
            <Plus size={16} /> Nueva guía
          </button>
          <button
            type="button"
            className={`btn ${aprobador ? '' : 'tinta'}`}
            onClick={() => setPanel({ tipo: 'manifiesto', grupo: null })}
            disabled={!datos}
          >
            <Plus size={16} /> Nuevo manifiesto
          </button>
          {ayuda.boton}
        </div>
      </header>

      {ayuda.hoja}

      {sigue && (
        <section className="sigue entra" aria-label="Lo que sigue">
          <span className={`llegada-ic ${sigue === 'aprobar' ? 'verde' : 'ambar'}`}>
            {sigue === 'aprobar' ? <Check size={18} /> : <Pencil size={16} />}
          </span>
          <div className="sigue-tx num">
            {sigue === 'aprobar' ? (
              <>
                <b>
                  {entero(cuenta.aprobar)}{' '}
                  {cuenta.aprobar === 1 ? 'guía lista' : 'guías listas'} para aprobar
                </b>
                <span>{cop(cuenta.copAprobar)}</span>
              </>
            ) : (
              <>
                <b>
                  {entero(cuenta.incompletas)}{' '}
                  {cuenta.incompletas === 1 ? 'incompleta' : 'incompletas'}
                </b>
                <span>Les falta un dato para poder aprobarse</span>
              </>
            )}
          </div>
          <button type="button" className="btn tinta" onClick={() => atender(sigue)}>
            {sigue === 'aprobar' ? 'Revisar' : 'Completar'}
          </button>
        </section>
      )}

      <div className="pegado" ref={pegado}>
        <label className="buscon entra">
          <Search size={20} aria-hidden />
          <input
            ref={caja}
            // biome-ignore lint/a11y/noAutofocus: la pantalla abre lista para buscar
            autoFocus={!esTactil()}
            value={buscar}
            onChange={(e) => setBuscar(e.target.value)}
            onKeyDown={(e) => {
              // Enter abre si quedó una sola; si no, baja a la lista para seguir con el teclado.
              if (e.key !== 'Enter' && e.key !== 'ArrowDown') return;
              const primera = orden[0];
              if (!primera) return;
              e.preventDefault();
              if (e.key === 'Enter' && orden.length === 1 && q) return abrir(primera);
              e.currentTarget.blur();
              irA(primera.id);
            }}
            placeholder={
              angosto
                ? 'Buscar guía o cliente'
                : 'Busca una guía, manifiesto, FVA, factura o cliente'
            }
            aria-label="Buscar"
          />
          {activo && (
            <span className="tenue num" style={{ fontSize: 12, whiteSpace: 'nowrap' }}>
              {entero(nGuias)} {nGuias === 1 ? 'guía' : 'guías'} en {visibles.length}{' '}
              {visibles.length === 1 ? 'manifiesto' : 'manifiestos'}
            </span>
          )}
          {buscar ? (
            <button
              type="button"
              className="btn plano icono chico"
              onClick={() => setBuscar('')}
              aria-label="Limpiar búsqueda"
            >
              <X size={16} />
            </button>
          ) : (
            <kbd className="tecla">/</kbd>
          )}
        </label>

        <div className="filtros">
          {filtros.map((f) => (
            <button
              key={f.id}
              type="button"
              className={`seg ${filtro === f.id ? 'on' : ''}`}
              onClick={() => setFiltro(f.id)}
              aria-pressed={filtro === f.id}
            >
              {f.texto}
              {f.n ? <span className="num"> · {entero(f.n)}</span> : null}
            </button>
          ))}
          <span className="atajos muy-tenue">
            <kbd className="tecla">↑↓</kbd> recorre <kbd className="tecla">X</kbd> elige{' '}
            <kbd className="tecla">Enter</kbd> abre <kbd className="tecla">E</kbd> kilos{' '}
            <kbd className="tecla">A</kbd> aprueba <kbd className="tecla">R</kbd> rechaza
          </span>
        </div>
      </div>

      {!activo && datos && (
        <Llegadas
          lista={llegadas}
          puedePasar={rol !== 'aprobador'}
          ocupado={ocupado}
          pasar={(l) =>
            void correr(
              () => pasarAManifiesto(l, datos.manifiestos),
              `Las guías de ${l.vuelo.numero} ya están en su manifiesto.`,
            )
          }
        />
      )}

      {error && (
        <div className="aviso rosa" role="alert">
          <AlertTriangle size={16} /> {error}
        </div>
      )}

      {!datos && cargando ? (
        <div className="pila" style={{ marginTop: 14 }}>
          <div className="esqueleto" />
          <div className="esqueleto" />
          <div className="esqueleto" />
        </div>
      ) : (
        <div className="pila" style={{ marginTop: 14, gap: 12 }}>
          {visibles.map((v, i) => (
            <Bloque
              key={v.g.m.id}
              v={v}
              abierto={estaAbierto(v.g.m.id, i)}
              alternar={() => alternar(v.g.m.id, i)}
              completo={!activo || v.porManifiesto}
              tarifas={datos?.tarifas ?? []}
              fichas={fichas}
              elegidas={elegidas}
              marcar={marcar}
              elegir={elegir}
              cursor={cursor}
              ponCursor={setCursor}
              guardando={guardando}
              todas={completos.has(v.g.m.id)}
              verTodas={() => setCompletos((s) => new Set(s).add(v.g.m.id))}
              puede={puede}
              ocupado={ocupado}
              editar={editar}
              aprobarUna={aprobarUna}
              aprobar={aprobarVarias}
              abrirGuia={abrir}
              nuevaGuia={() => setPanel({ tipo: 'guia', guia: null, manifiestoId: v.g.m.id })}
              detalles={() => setPanel({ tipo: 'manifiesto', grupo: v.g })}
              pegar={() => setPegar(v.g)}
            />
          ))}
          {!visibles.length && filtro === 'aprobar' && !q && (
            <div className="vacio al-dia">
              <Check size={22} />
              <b>Todo al día</b>
              <span>No hay guías esperando aprobación.</span>
              <button type="button" className="btn chico" onClick={() => setFiltro('todo')}>
                Ver todo
              </button>
            </div>
          )}
          {!visibles.length && !(filtro === 'aprobar' && !q) && (
            <div className="vacio">
              {activo
                ? 'Nada coincide. Prueba con menos letras o quita el filtro.'
                : 'Todavía no hay manifiestos. Crea el primero.'}
              {q && (
                <div className="acciones" style={{ justifyContent: 'center', marginTop: 12 }}>
                  {filtro !== 'todo' && (
                    <button type="button" className="btn chico" onClick={() => setFiltro('todo')}>
                      Buscar en todo
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn chico tinta"
                    onClick={() =>
                      setPanel({
                        tipo: 'guia',
                        guia: null,
                        manifiestoId: grupos.find((g) => g.etapa !== 'facturado')?.m.id ?? '',
                        numero: buscar.trim(),
                      })
                    }
                  >
                    <Plus size={14} /> Crear la guía «{buscar.trim()}»
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {datos && (
        <div className="mas">
          {!activo && vista.length > cuantos && (
            <button type="button" className="btn chico" onClick={() => setCuantos(cuantos + 20)}>
              Ver {Math.min(20, vista.length - cuantos)} manifiestos más
            </button>
          )}
          <span>
            Cargadas las {entero(datos.guias.length)} guías más recientes
            {desde ? ` (desde el ${dia(desde)})` : ''}
            .
          </span>
          {datos.hayMas && (
            <button
              type="button"
              className="btn chico"
              disabled={cargando}
              onClick={() => void cargar(Math.round(datos.pedidas / PAGINA) + 2)}
            >
              {cargando ? 'Cargando…' : 'Cargar más atrás'}
            </button>
          )}
        </div>
      )}

      {sel.length > 0 && datos && (
        <section className="barra-lote entra" aria-label="Acciones sobre las guías elegidas">
          {motivoLote !== null ? (
            <>
              <b>Rechazar {sel.filter((x) => x.estado === 'Pendiente').length}</b>
              <input
                className="campo oscuro"
                // biome-ignore lint/a11y/noAutofocus: se abre para escribir el motivo
                autoFocus
                placeholder="Motivo del rechazo"
                value={motivoLote}
                onChange={(e) => setMotivoLote(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') rechazarLote();
                  if (e.key === 'Escape') setMotivoLote(null);
                  e.stopPropagation();
                }}
                aria-label="Motivo del rechazo"
              />
              <button type="button" className="btn-lote" onClick={() => setMotivoLote(null)}>
                Cancelar
              </button>
              <button
                type="button"
                className="btn-lote claro"
                disabled={!motivoLote.trim() || ocupado}
                onClick={rechazarLote}
              >
                Rechazar
              </button>
            </>
          ) : (
            <>
              <div className="lote-cuenta">
                <b>
                  {sel.length} {sel.length === 1 ? 'guía elegida' : 'guías elegidas'}
                </b>
                <div className="num" style={{ fontSize: 12, opacity: 0.7 }} aria-live="polite">
                  {progreso ? (
                    `Trabajando… ${progreso.hecho} de ${progreso.de}`
                  ) : (
                    <>
                      {kg(sel.reduce((t, x) => t + (x.kilos ?? 0), 0))} kg ·{' '}
                      {usd(redondo(sel.reduce((t, x) => t + (x.totalUsd ?? 0), 0)))} ·{' '}
                      {cop(sel.reduce((t, x) => t + (x.totalCop ?? 0), 0))}
                      {incompletasSel > 0 &&
                        ` · ${incompletasSel} ${incompletasSel === 1 ? 'incompleta no se aprueba' : 'incompletas no se aprueban'}`}
                    </>
                  )}
                </div>
              </div>
              <button
                type="button"
                className="btn-lote lote-cerrar"
                onClick={() => setElegidas(new Set())}
                aria-label="Soltar la selección"
              >
                <X size={15} />
              </button>
              <div className="lote-acciones">
                <label className="btn-lote">
                  Tarifa
                  <select
                    aria-label="Cambiar la tarifa de las elegidas"
                    value=""
                    disabled={ocupado || !editables.length}
                    onChange={(e) => {
                      const t = datos.tarifas.find((z) => z.id === e.target.value);
                      if (t) void tarifaVarias(t);
                    }}
                  >
                    <option value="">Cambiar…</option>
                    {datos.tarifas.map((t) => (
                      <option key={t.id} value={t.id}>
                        {tarifaTxt(t.usd)} USD/kg
                      </option>
                    ))}
                  </select>
                </label>
                <label className="btn-lote">
                  Mover a
                  <select
                    aria-label="Mover las elegidas a otro manifiesto"
                    value=""
                    disabled={ocupado || !editables.length}
                    onChange={(e) =>
                      e.target.value ? void moverVarias(e.target.value) : undefined
                    }
                  >
                    <option value="">Manifiesto…</option>
                    {grupos
                      .filter((g) => g.etapa !== 'facturado')
                      .slice(0, 60)
                      .map((g) => (
                        <option key={g.m.id} value={g.m.id}>
                          {g.m.numero || g.m.nombre}
                        </option>
                      ))}
                  </select>
                </label>
                {borrarFila && (
                  <button
                    type="button"
                    className="btn-lote"
                    disabled={ocupado}
                    onClick={() => void borrarVarias()}
                  >
                    <Trash2 size={15} /> Borrar
                  </button>
                )}
                {puede('rechazar') && (
                  <button
                    type="button"
                    className="btn-lote"
                    disabled={ocupado || !sel.some((x) => x.estado === 'Pendiente')}
                    onClick={() => setMotivoLote('')}
                  >
                    <X size={15} /> Rechazar <kbd>R</kbd>
                  </button>
                )}
                {puede('aprobar') && (
                  <button
                    type="button"
                    className="btn-lote claro"
                    disabled={ocupado || !listasSel.length}
                    onClick={() => void aprobarVarias(listasSel)}
                  >
                    <Check size={15} /> Aprobar {listasSel.length} <kbd>A</kbd>
                  </button>
                )}
              </div>
            </>
          )}
        </section>
      )}

      {panel?.tipo === 'guia' && datos && (
        <PanelGuia
          key={panel.guia?.id ?? 'nueva'}
          guia={panel.guia ? (porId.get(panel.guia.id) ?? panel.guia) : null}
          manifiestoId={panel.manifiestoId}
          numero={panel.numero}
          nav={
            iPanel >= 0
              ? {
                  pos: iPanel + 1,
                  de: orden.length,
                  ant: orden[iPanel - 1] ? () => abrir(orden[iPanel - 1] as Guia) : undefined,
                  sig: orden[iPanel + 1] ? () => abrir(orden[iPanel + 1] as Guia) : undefined,
                }
              : undefined
          }
          tras={() => (sigPorAprobar ? abrir(sigPorAprobar) : setPanel(null))}
          haySiguiente={!!sigPorAprobar}
          antesDeAprobar={(x) => confirmarFactura([x])}
          grupos={grupos}
          clientes={datos.clientes}
          tarifas={datos.tarifas}
          puede={puede}
          ocupado={ocupado}
          correr={correr}
          cerrar={() => setPanel(null)}
          decir={decir}
        />
      )}
      {panel?.tipo === 'manifiesto' && (
        <PanelManifiesto
          key={panel.grupo?.m.id ?? 'nuevo'}
          grupo={panel.grupo ? (grupos.find((g) => g.m.id === panel.grupo?.m.id) ?? panel.grupo) : null}
          ocupado={ocupado}
          correr={correr}
          cerrar={() => setPanel(null)}
          decir={decir}
          creado={(id) => setPanel({ tipo: 'guia', guia: null, manifiestoId: id })}
        />
      )}
      {pegar && datos && (
        <Pegar
          g={pegar}
          clientes={datos.clientes}
          tarifas={datos.tarifas}
          cerrar={() => setPegar(null)}
          recargar={recargar}
          decir={decir}
        />
      )}
      {brindis.vista}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Un manifiesto con sus guías
// ---------------------------------------------------------------------------

interface BloqueProps {
  v: { g: Grupo; guias: Guia[] };
  abierto: boolean;
  alternar: () => void;
  /** Se ven todas sus guías (no sólo las que coinciden con la búsqueda). */
  completo: boolean;
  tarifas: Tarifa[];
  fichas: string[];
  elegidas: Set<string>;
  marcar: (ids: string[], on: boolean) => void;
  elegir: (id: string, on: boolean, rango: boolean) => void;
  cursor: string | null;
  ponCursor: (id: string) => void;
  guardando: Set<string>;
  todas: boolean;
  verTodas: () => void;
  puede: (clave: string) => boolean;
  ocupado: boolean;
  editar: Editar;
  aprobarUna: (x: Guia) => void;
  aprobar: (lista: Guia[]) => Promise<void>;
  abrirGuia: (x: Guia) => void;
  nuevaGuia: () => void;
  detalles: () => void;
  pegar: () => void;
}

const ETAPA: Record<Grupo['etapa'], { texto: string; tono?: Tono }> = {
  registro: { texto: 'Por completar' },
  aprobar: { texto: 'Por aprobar', tono: 'ambar' },
  aprobado: { texto: 'Aprobado', tono: 'verde' },
  facturado: { texto: 'Facturado', tono: 'azul' },
};

function Bloque({
  v,
  abierto,
  alternar,
  completo,
  tarifas,
  fichas,
  elegidas,
  marcar,
  elegir,
  cursor,
  ponCursor,
  guardando,
  todas,
  verTodas,
  puede,
  ocupado,
  editar,
  aprobarUna,
  aprobar,
  abrirGuia,
  nuevaGuia,
  detalles,
  pegar,
}: BloqueProps) {
  const { g, guias } = v;
  const m = g.m;
  const tope = todas ? guias.length : TOPE;
  const ids = guias.map((x) => x.id);
  const todasElegidas = ids.length > 0 && ids.every((id) => elegidas.has(id));
  const listas = g.guias.filter((x) => x.estado === 'Pendiente' && !faltas(x).length);
  const facturado = g.etapa === 'facturado';
  const conError = !!m.error || m.estado.startsWith('Error');
  const etapa: { texto: string; tono?: Tono } = conError
    ? { texto: 'Error en Siigo', tono: 'rosa' }
    : ETAPA[g.etapa];
  const sinGuias = !g.guias.length;

  return (
    <section className="bloque" aria-label={`Manifiesto ${m.numero || m.nombre}`}>
      <div className="bloque-cab">
        <button type="button" className="bloque-titulo" onClick={alternar} aria-expanded={abierto}>
          {abierto ? <ChevronDown size={18} /> : <ChevronRight size={18} />}
          <span className="titulo" style={{ fontSize: 19 }}>
            <Resalta texto={m.numero || m.nombre} fichas={fichas} />
          </span>
          <span className="tenue num" style={{ fontSize: 12 }}>
            {m.vuelo ? `${m.vuelo} · ` : ''}
            {dia(g.fecha)}
            {sinGuias
              ? ''
              : ` · ${entero(g.guias.length)} ${g.guias.length === 1 ? 'guía' : 'guías'} · ${kg(g.kilos)} kg`}
          </span>
        </button>
        <div className="chips" style={{ marginTop: 0 }}>
          <Chip tono={etapa.tono}>{etapa.texto}</Chip>
          {g.incompletas > 0 && (
            <Chip tono="rosa">
              {g.incompletas} {g.incompletas === 1 ? 'incompleta' : 'incompletas'}
            </Chip>
          )}
          {g.rechazadas > 0 && (
            <Chip tono="rosa">
              {g.rechazadas} {g.rechazadas === 1 ? 'rechazada' : 'rechazadas'}
            </Chip>
          )}
          {m.cobroUsd ? <Chip>Cobro adicional {usd(m.cobroUsd)}</Chip> : null}
          {m.fva && <Chip>FVA {m.fva}</Chip>}
          {m.factura &&
            (m.facturaEnlace ? (
              <a className="chip azul" href={m.facturaEnlace} target="_blank" rel="noreferrer">
                {m.factura} <ExternalLink size={11} />
              </a>
            ) : (
              <Chip tono="azul">{m.factura}</Chip>
            ))}
          {m.cruce === 'Diferencia' && <Chip tono="rosa">Diferencia {cop(m.difCop)}</Chip>}
        </div>
        <div className="bloque-total num">
          {sinGuias && !g.cop ? (
            <span className="tenue">Sin guías</span>
          ) : (
            <>
              <b>
                <Plata texto={cop(g.cop)} />
              </b>
              <span className="tenue">{usd(g.usd)}</span>
            </>
          )}
        </div>
        <div className="acciones">
          {puede('aprobar') && listas.length > 0 && (
            <button
              type="button"
              className="btn verde chico"
              disabled={ocupado}
              onClick={() => void aprobar(listas)}
            >
              <Check size={14} /> Aprobar {listas.length}
            </button>
          )}
          {!facturado && (
            <>
              <button type="button" className="btn chico" onClick={nuevaGuia}>
                <Plus size={14} /> Guía
              </button>
              <button
                type="button"
                className="btn chico pegar-excel"
                onClick={pegar}
                aria-label="Pegar guías desde Excel"
                title="Pegar desde Excel"
              >
                <ClipboardPaste size={14} /> <span>Pegar Excel</span>
              </button>
            </>
          )}
          <button
            type="button"
            className="btn chico icono"
            onClick={detalles}
            aria-label="Detalles del manifiesto"
            title="Detalles del manifiesto"
          >
            <Pencil size={14} />
          </button>
        </div>
        {conError && m.error && (
          <p className="bloque-error">
            <AlertTriangle size={14} /> {m.error}
          </p>
        )}
      </div>

      {abierto && (
        <div className="guias">
          {guias.length > 0 && (
            <div className="g-fila g-cab">
              <label className="marca">
                <input
                  type="checkbox"
                  checked={todasElegidas}
                  onChange={(e) => marcar(ids, e.target.checked)}
                  aria-label="Elegir todas las guías de este manifiesto"
                />
              </label>
              <span>Guía y cliente</span>
              <span className="der oc">Piezas</span>
              <span className="der">Kilos</span>
              <span className="der">Tarifa</span>
              <span className="der oc">USD</span>
              <span className="der oc">COP</span>
              <span>Estado</span>
              <span />
            </div>
          )}
          {guias.slice(0, tope).map((x) => (
            <Fila
              key={x.id}
              x={x}
              tarifas={tarifas}
              fichas={fichas}
              elegida={elegidas.has(x.id)}
              elegir={(on, rango) => elegir(x.id, on, rango)}
              enCursor={cursor === x.id}
              ponCursor={() => ponCursor(x.id)}
              guardando={guardando.has(x.id)}
              puede={puede}
              ocupado={ocupado}
              editar={editar}
              aprobar={() => aprobarUna(x)}
              abrir={() => abrirGuia(x)}
            />
          ))}
          {guias.length > tope && (
            <button
              type="button"
              className="btn plano chico"
              style={{ margin: '6px 8px' }}
              onClick={verTodas}
            >
              Ver las otras {guias.length - tope} guías
            </button>
          )}
          {!guias.length && (
            <div className="vacio">
              Este manifiesto no tiene guías todavía.
              {sinGuias && !facturado && (
                <div className="acciones vacio-acciones">
                  <button type="button" className="btn tinta" onClick={pegar}>
                    <ClipboardPaste size={15} /> Pegar desde Excel
                  </button>
                  <button type="button" className="btn" onClick={nuevaGuia}>
                    <Plus size={15} /> Agregar guía
                  </button>
                </div>
              )}
            </div>
          )}
          {!completo && g.guias.length > guias.length && (
            <div className="vacio" style={{ padding: 8 }}>
              Se muestran {guias.length} de {g.guias.length} guías de este manifiesto.
            </div>
          )}
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Un renglón: se corrige ahí mismo
// ---------------------------------------------------------------------------

/** Una cifra que se edita en su sitio: clic para escribir, Enter guarda, Esc deja como estaba. */
function Celda({
  valor,
  vacio,
  bloqueada,
  guardar,
  etiqueta,
  nombre,
}: {
  valor: string;
  vacio: string;
  bloqueada: boolean;
  guardar: (v: number | '') => void;
  etiqueta: string;
  nombre: string;
}) {
  const [texto, setTexto] = useState<string | null>(null);
  if (texto === null)
    return (
      <button
        type="button"
        data-celda={nombre}
        className={`celda num ${valor ? '' : 'falta'}`}
        disabled={bloqueada}
        onClick={() => setTexto(valor)}
        aria-label={`${etiqueta}: ${valor || 'sin dato'}. Editar`}
      >
        {valor || vacio}
      </button>
    );
  const cerrar = (guarda: boolean) => {
    if (guarda && texto.trim() !== valor) guardar(aNum(texto));
    setTexto(null);
  };
  return (
    <input
      className="celda num editando"
      // biome-ignore lint/a11y/noAutofocus: la celda se abre para escribir
      autoFocus
      inputMode="decimal"
      value={texto}
      aria-label={etiqueta}
      onFocus={(e) => e.target.select()}
      onChange={(e) => setTexto(e.target.value)}
      onBlur={() => cerrar(true)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          // Como en una hoja: guarda y sigue con la misma columna del renglón de abajo.
          let fila = e.currentTarget.closest('[data-fila]')?.nextElementSibling;
          while (fila && !fila.matches('[data-fila]')) fila = fila.nextElementSibling;
          const abajo = fila?.querySelector<HTMLButtonElement>(`[data-celda="${nombre}"]`);
          cerrar(true);
          if (abajo && !abajo.disabled) abajo.click();
        }
        if (e.key === 'Escape') cerrar(false);
        e.stopPropagation();
      }}
    />
  );
}

function Fila({
  x,
  tarifas,
  fichas,
  elegida,
  elegir,
  enCursor,
  ponCursor,
  guardando,
  puede,
  ocupado,
  editar,
  aprobar,
  abrir,
}: {
  x: Guia;
  tarifas: Tarifa[];
  fichas: string[];
  elegida: boolean;
  elegir: (on: boolean, rango: boolean) => void;
  enCursor: boolean;
  ponCursor: () => void;
  guardando: boolean;
  puede: (c: string) => boolean;
  ocupado: boolean;
  editar: Editar;
  aprobar: () => void;
  abrir: () => void;
}) {
  const bloqueada = x.estado === 'Enviado a Siigo' || ocupado;
  const e = estadoDe(x);
  const cifra = (campo: 'piezas' | 'kilos', v: number | '') =>
    editar(x, { [campo]: v }, { [campo]: v === '' ? null : v }, { [campo]: x[campo] ?? '' });
  const dec = (n: number | null) => (n === null ? '' : String(n).replace('.', ','));
  return (
    <div
      data-fila={x.id}
      onPointerDown={ponCursor}
      className={`g-fila ${elegida ? 'elegida' : ''} ${x.estado === 'Rechazado' ? 'rechazada' : ''} ${enCursor ? 'cursor' : ''} ${guardando ? 'guardando' : ''}`}
    >
      <label className="marca">
        <input
          type="checkbox"
          checked={elegida}
          onChange={() => undefined}
          onClick={(ev) => elegir(!elegida, ev.shiftKey)}
          aria-label={`Elegir la guía ${x.guia}`}
        />
      </label>
      <button type="button" className="g-nombre" onClick={abrir} title="Abrir la guía">
        <span className="g num">
          <Resalta texto={x.guia} fichas={fichas} />{' '}
          {x.parcial !== 'No' && <Chip>{x.parcial}</Chip>}{' '}
          {x.alerta && <Chip tono="rosa">Repetida</Chip>}
        </span>
        <span className="d">
          <Resalta
            texto={[
              x.cliente?.label ?? 'Sin cliente',
              x.aliado && `aliado ${x.aliado}`,
              x.estado === 'Rechazado' && x.motivo ? `Rechazada: ${x.motivo}` : '',
            ]
              .filter(Boolean)
              .join(' · ')}
            fichas={fichas}
          />
        </span>
      </button>
      <span className="g-cliente">{x.cliente?.label ?? 'Sin cliente'}</span>
      <span className="der oc g-piezas">
        <Celda
          valor={dec(x.piezas)}
          vacio="—"
          bloqueada={bloqueada}
          etiqueta={`Piezas de ${x.guia}`}
          nombre="piezas"
          guardar={(v) => cifra('piezas', v)}
        />
      </span>
      <span className="der g-kilos">
        <Celda
          valor={dec(x.kilos)}
          vacio="Falta"
          bloqueada={bloqueada}
          etiqueta={`Kilos de ${x.guia}`}
          nombre="kilos"
          guardar={(v) => cifra('kilos', v)}
        />
      </span>
      <span className="der g-tarifa">
        <select
          className={`celda num ${x.tarifa ? '' : 'falta'}`}
          disabled={bloqueada}
          value={x.tarifa?.id ?? ''}
          aria-label={`Tarifa de ${x.guia}`}
          onChange={(ev) => {
            const t = tarifas.find((z) => z.id === ev.target.value);
            if (t)
              editar(
                x,
                { tarifa: t.id, tarifa_usd: t.usd },
                { tarifa: { id: t.id, label: t.nombre }, tarifaUsd: t.usd },
                { tarifa: x.tarifa?.id ?? '', tarifa_usd: x.tarifaUsd ?? '' },
              );
          }}
        >
          {!x.tarifa && <option value="">Elegir</option>}
          {tarifas.map((t) => (
            <option key={t.id} value={t.id}>
              {tarifaTxt(t.usd)}
            </option>
          ))}
        </select>
      </span>
      <span className="der num oc">{x.totalUsd === null ? '—' : usd(x.totalUsd)}</span>
      <span className="der num g-cop">
        <b>{cop(x.totalCop)}</b>
      </span>
      <span className="g-estado">
        <Chip tono={e.tono}>{e.texto}</Chip>
      </span>
      <span className="g-acciones">
        {x.estado === 'Pendiente' && puede('aprobar') && !faltas(x).length && (
          <button
            type="button"
            className="btn verde chico icono"
            disabled={ocupado || guardando}
            onClick={aprobar}
            aria-label={`Aprobar la guía ${x.guia}`}
            title="Aprobar"
          >
            <Check size={15} />
          </button>
        )}
        <button
          type="button"
          className="btn plano chico icono"
          onClick={abrir}
          aria-label={`Editar la guía ${x.guia}`}
          title="Editar a fondo"
        >
          <Pencil size={14} />
        </button>
      </span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Panel lateral: crear o editar
// ---------------------------------------------------------------------------

function Lateral({
  titulo,
  sub,
  cerrar,
  children,
  pie,
  extra,
  enviar,
}: {
  titulo: string;
  sub?: ReactNode;
  cerrar: () => void;
  children: ReactNode;
  pie: ReactNode;
  /** Botones junto a la X (pasar a la guía anterior o siguiente). */
  extra?: ReactNode;
  /** Lo que hace ⌘/Ctrl + Enter. */
  enviar?: () => void;
}) {
  const teclas = (e: TeclaReact) => {
    if (e.key === 'Escape') cerrar();
    else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && enviar) {
      e.preventDefault();
      enviar();
    }
    e.stopPropagation();
  };
  // Con el panel abierto, las teclas llegan aunque el foco esté fuera de un campo.
  const caja = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!caja.current?.contains(document.activeElement)) caja.current?.focus();
  }, []);
  return (
    <div className="lateral-fondo" onClick={cerrar} onKeyDown={teclas} role="presentation">
      <div
        ref={caja}
        tabIndex={-1}
        className="lateral"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={teclas}
        role="dialog"
        aria-modal="true"
        aria-label={titulo}
      >
        <div className="lateral-cab">
          <div style={{ minWidth: 0 }}>
            <h2 className="titulo" style={{ fontSize: 22, margin: 0 }}>
              {titulo}
            </h2>
            {sub && (
              <div className="tenue" style={{ marginTop: 4, fontSize: 12 }}>
                {sub}
              </div>
            )}
          </div>
          <div className="acciones" style={{ flexWrap: 'nowrap', gap: 2 }}>
            {extra}
            <button type="button" className="btn plano icono" onClick={cerrar} aria-label="Cerrar">
              <X size={18} />
            </button>
          </div>
        </div>
        <div className="lateral-cuerpo">{children}</div>
        <div className="lateral-pie">{pie}</div>
      </div>
    </div>
  );
}

function Seccion({ titulo, children }: { titulo: string; children: ReactNode }) {
  return (
    <fieldset className="seccion">
      <legend>{titulo}</legend>
      {children}
    </fieldset>
  );
}

function Campo({
  rotulo,
  error,
  ayuda,
  children,
  ancho,
}: { rotulo: string; error?: string; ayuda?: string; children: ReactNode; ancho?: number }) {
  return (
    <label className="campo-caja" style={{ flex: `${ancho ?? 1} 1 ${(ancho ?? 1) * 110}px` }}>
      <span className="rotulo">{rotulo}</span>
      {children}
      {error ? (
        <span className="nota mal">{error}</span>
      ) : ayuda ? (
        <span className="nota">{ayuda}</span>
      ) : null}
    </label>
  );
}

interface PanelGuiaProps {
  guia: Guia | null;
  manifiestoId: string;
  grupos: Grupo[];
  clientes: Cliente[];
  tarifas: Tarifa[];
  puede: (c: string) => boolean;
  ocupado: boolean;
  correr: Correr;
  cerrar: () => void;
  decir: (t: string, mal?: boolean) => void;
  /** Número con el que nace (cuando se crea desde una búsqueda sin resultados). */
  numero?: string;
  /** En qué puesto de la lista va y cómo pasar a la de al lado. */
  nav?: { pos: number; de: number; ant?: () => void; sig?: () => void };
  /** Después de aprobar o rechazar: a la siguiente pendiente, o cerrar. */
  tras: () => void;
  haySiguiente: boolean;
  /** El mismo aviso de la lista cuando la aprobación crea la factura. */
  antesDeAprobar: (x: Guia) => Promise<boolean>;
}

function PanelGuia({
  guia,
  manifiestoId,
  grupos,
  clientes,
  tarifas,
  puede,
  ocupado,
  correr,
  cerrar: cerrarYa,
  decir,
  numero,
  nav,
  tras,
  haySiguiente,
  antesDeAprobar,
}: PanelGuiaProps) {
  const txt = (n: number | null) => (n === null ? '' : String(n).replace('.', ','));
  const grupoDe = (id: string) => grupos.find((g) => g.m.id === id);
  const [inicial, setInicial] = useState(() => ({
    manifiesto: guia?.manifiestoId || manifiestoId,
    cliente: guia?.cliente?.label ?? '',
    aliado: guia?.aliado ?? '',
    guia: guia?.guia ?? numero ?? '',
    parciales: guia?.parcial ?? 'No',
    piezas: txt(guia?.piezas ?? null),
    kilos: txt(guia?.kilos ?? null),
    tarifa: guia?.tarifa?.id ?? '',
    vuelo_aerolinea: guia?.vuelo ?? '',
    fecha_arribo: guia?.fechaArribo ?? '',
    fecha_traslado: guia?.fechaTraslado || grupoDe(manifiestoId)?.m.fechaTraslado || hoyIso(),
    trm: txt(guia?.trm ?? null),
  }));
  const [v, setV] = useState(inicial);
  const [tocado, setTocado] = useState(false);
  const [motivo, setMotivo] = useState(guia?.motivo ?? '');
  const [rechazando, setRechazando] = useState(false);
  const primero = useRef<HTMLInputElement>(null);
  const pon = (k: keyof typeof v) => (e: { target: { value: string } }) =>
    setV((a) => ({ ...a, [k]: e.target.value }));
  const bloqueada = guia?.estado === 'Enviado a Siigo';
  // Con cambios sin guardar no se sale (ni se pasa a otra guía) sin preguntar.
  const sucio = (Object.keys(inicial) as (keyof typeof inicial)[]).some(
    (k) => v[k] !== inicial[k] && !(k === 'guia' && !guia && v.guia === (numero ?? '')),
  );
  const salir = async (sigue: () => void) => {
    if (sucio && !bloqueada) {
      const ok = await cortex.ui
        .confirm('Hay cambios sin guardar. ¿Los descartas?', { confirmLabel: 'Descartar' })
        .catch(() => true);
      if (!ok) return;
    }
    sigue();
  };
  const cerrar = () => void salir(cerrarYa);

  const cli = clientes.find((c) => plano(c.nombre) === plano(v.cliente.trim()));
  /** Al salir del campo: si lo escrito sólo puede ser un cliente, se completa. */
  const completarCliente = () => {
    const t = plano(v.cliente.trim());
    if (!t || cli) return;
    const cand = clientes.filter((c) => plano(c.nombre).includes(t));
    const uno = cand.length === 1 ? cand[0] : cand.find((c) => plano(c.nombre).startsWith(t));
    if (
      uno &&
      (cand.length === 1 || cand.filter((c) => plano(c.nombre).startsWith(t)).length === 1)
    )
      setV((a) => ({ ...a, cliente: uno.nombre }));
  };
  const tar = tarifas.find((t) => t.id === v.tarifa);
  const kilos = aNum(v.kilos);
  const g = grupoDe(v.manifiesto);
  const trm = aNum(v.trm) || g?.m.trm || g?.guias.find((x) => x.trm)?.trm || null;
  const totalUsd = kilos !== '' && tar ? redondo(kilos * tar.usd) : null;
  const totalCop = totalUsd !== null && trm ? Math.round(totalUsd * trm) : null;
  // La tarifa que más ha usado este cliente en lo cargado: se sugiere, no se impone.
  const habitual = useMemo(() => {
    if (!cli) return null;
    const veces = new Map<string, number>();
    for (const gr of grupos)
      for (const x of gr.guias)
        if (x.cliente?.id === cli.id && x.tarifa)
          veces.set(x.tarifa.id, (veces.get(x.tarifa.id) ?? 0) + 1);
    const mejor = [...veces.entries()].sort((a, b) => b[1] - a[1])[0];
    return mejor ? (tarifas.find((t) => t.id === mejor[0]) ?? null) : null;
  }, [cli, grupos, tarifas]);
  const repetida =
    !!v.guia.trim() &&
    !!g?.guias.some(
      (x) => x.id !== guia?.id && x.guia === v.guia.trim() && x.parcial === v.parciales,
    );

  const err = {
    manifiesto: v.manifiesto ? '' : 'Elige el manifiesto.',
    cliente: !v.cliente.trim()
      ? 'Escribe el cliente.'
      : cli
        ? ''
        : 'Ese cliente no está en la lista.',
    guia: v.guia.trim() ? '' : 'Escribe el número de la guía.',
    // Una guía que ya existe puede guardarse sin tarifa: queda incompleta, como estaba.
    tarifa: v.tarifa || (guia && !inicial.tarifa) ? '' : 'Elige la tarifa.',
  };
  const valido = !err.manifiesto && !err.cliente && !err.guia && !err.tarifa;

  const valores = (): Record<string, unknown> => ({
    manifiesto: v.manifiesto,
    cliente: cli?.id ?? '',
    aliado: v.aliado.trim(),
    guia: v.guia.trim(),
    parciales: v.parciales,
    piezas: aNum(v.piezas),
    kilos,
    tarifa: v.tarifa,
    tarifa_usd: tar?.usd ?? '',
    vuelo_aerolinea: v.vuelo_aerolinea.trim(),
    fecha_arribo: v.fecha_arribo,
    fecha_traslado: v.fecha_traslado,
    ...(v.trm.trim() ? { trm: aNum(v.trm) } : {}),
  });

  const guardar = async (otra: boolean) => {
    setTocado(true);
    if (!valido) return decir('Revisa los campos marcados.', true);
    if (guia) {
      // Sólo viaja lo que cambió.
      const todos = valores();
      const cambios: Record<string, unknown> = {};
      for (const k of Object.keys(inicial) as (keyof typeof inicial)[])
        if (v[k] !== inicial[k]) cambios[k] = todos[k] ?? '';
      if ('tarifa' in cambios) cambios.tarifa_usd = todos.tarifa_usd;
      if (!Object.keys(cambios).length) return cerrarYa();
      if (
        await correr(
          () => cortex.tables.update(T_GUIAS, guia.id, cambios),
          `Guía ${v.guia.trim()} guardada.`,
        )
      )
        cerrarYa();
      return;
    }
    const ok = await correr(
      () => cortex.tables.insert(T_GUIAS, { ...valores(), origen: 'Nuevo', etapa: 'Prefacturada' }),
      `Guía ${v.guia.trim()} creada.`,
    );
    if (!ok) return;
    if (!otra) return cerrarYa();
    // Queda listo para la siguiente del mismo cliente y manifiesto.
    const limpio = { ...v, guia: '', piezas: '', kilos: '', parciales: 'No' };
    setV(limpio);
    setInicial(limpio);
    setTocado(false);
    primero.current?.focus();
  };
  const borrar = async () => {
    if (!guia || !borrarFila) return;
    const ok = await cortex.ui
      .confirm(`Borrar la guía ${guia.guia}. No se puede deshacer.`, { confirmLabel: 'Borrar' })
      .catch(() => false);
    if (ok && (await correr(() => borrarFila(T_GUIAS, guia.id), `Guía ${guia.guia} borrada.`)))
      cerrarYa();
  };
  const rechazar = async () => {
    if (!guia) return;
    const ok = await correr(async () => {
      await cortex.tables.update(T_GUIAS, guia.id, { motivo_rechazo: motivo.trim() });
      await cortex.tables.action(T_GUIAS, guia.id, 'rechazar', { reason: motivo.trim() });
    }, `Guía ${guia.guia} rechazada.`);
    if (ok) tras();
  };
  const hacer = async (fn: () => Promise<unknown>, listo: string, luego = cerrarYa) => {
    if (await correr(fn, listo)) luego();
  };

  const aprobar = () =>
    void salir(async () => {
      if (!guia || !(await antesDeAprobar(guia))) return;
      await hacer(
        () => cortex.tables.action(T_GUIAS, guia.id, 'aprobar'),
        `Guía ${guia.guia} aprobada.`,
        tras,
      );
    });
  const porDecidir =
    guia?.estado === 'Pendiente' && (puede('aprobar') || puede('rechazar')) ? guia : null;

  const m = g?.m;
  return (
    <Lateral
      titulo={guia ? `Guía ${guia.guia}` : 'Nueva guía'}
      sub={
        guia ? (
          <Chip tono={estadoDe(guia).tono}>{estadoDe(guia).texto}</Chip>
        ) : m ? (
          `En el manifiesto ${m.numero || m.nombre}`
        ) : undefined
      }
      cerrar={cerrar}
      enviar={bloqueada ? undefined : () => void guardar(!guia)}
      extra={
        nav && (
          <>
            <span className="tenue num" style={{ fontSize: 12, marginRight: 6 }}>
              {nav.pos} de {nav.de}
            </span>
            <button
              type="button"
              className="btn plano icono"
              disabled={!nav.ant}
              onClick={() => nav.ant && void salir(nav.ant)}
              aria-label="Guía anterior"
              title="Guía anterior"
            >
              <ChevronUp size={18} />
            </button>
            <button
              type="button"
              className="btn plano icono"
              disabled={!nav.sig}
              onClick={() => nav.sig && void salir(nav.sig)}
              aria-label="Guía siguiente"
              title="Guía siguiente"
            >
              <ChevronDown size={18} />
            </button>
          </>
        )
      }
      pie={
        bloqueada ? (
          <span className="tenue">Esta guía ya se envió a Siigo: no se edita desde aquí.</span>
        ) : rechazando && porDecidir ? (
          <div className="pie-motivo">
            <input
              className="campo"
              // biome-ignore lint/a11y/noAutofocus: se abre para escribir el motivo
              autoFocus
              placeholder="¿Por qué se rechaza?"
              aria-label="Motivo del rechazo"
              value={motivo}
              onChange={(e) => setMotivo(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') setRechazando(false);
                else if (e.key === 'Enter' && motivo.trim() && !ocupado) void salir(rechazar);
                else return;
                e.preventDefault();
                e.stopPropagation();
              }}
            />
            <span style={{ flex: 1 }} />
            <button type="button" className="btn" onClick={() => setRechazando(false)}>
              Cancelar
            </button>
            <button
              type="button"
              className="btn rosa"
              disabled={ocupado || !motivo.trim()}
              onClick={() => void salir(rechazar)}
            >
              <X size={15} /> {haySiguiente ? 'Rechazar y seguir' : 'Rechazar'}
            </button>
          </div>
        ) : (
          <>
            {guia && borrarFila && (guia.estado === 'Pendiente' || guia.estado === 'Rechazado') && (
              <button
                type="button"
                className="btn rosa pie-borrar"
                disabled={ocupado}
                onClick={() => void borrar()}
              >
                <Trash2 size={15} /> Borrar
              </button>
            )}
            <span className="pie-aire" />
            {!guia && (
              <button
                type="button"
                className="btn"
                disabled={ocupado}
                onClick={() => void guardar(true)}
              >
                Guardar y crear otra <kbd className="tecla">⌘↵</kbd>
              </button>
            )}
            <button
              type="button"
              className={`btn ${!guia || sucio ? 'tinta pie-principal' : ''}`}
              disabled={ocupado}
              onClick={() => void guardar(false)}
            >
              {guia ? 'Guardar cambios' : 'Crear guía'}
              {guia && sucio && <kbd className="tecla">⌘↵</kbd>}
            </button>
            {porDecidir && puede('rechazar') && (
              <button
                type="button"
                className="btn rosa"
                disabled={ocupado}
                onClick={() => setRechazando(true)}
              >
                <X size={15} /> Rechazar
              </button>
            )}
            {porDecidir && puede('aprobar') && (
              <button
                type="button"
                className={`btn ${sucio ? 'verde' : 'tinta pie-principal'}`}
                disabled={ocupado || faltas(porDecidir).length > 0}
                title={
                  faltas(porDecidir).length
                    ? `Para aprobar falta: ${faltas(porDecidir).join(', ')}`
                    : undefined
                }
                onClick={aprobar}
              >
                <Check size={15} /> {haySiguiente ? 'Aprobar y seguir' : 'Aprobar'}
              </button>
            )}
          </>
        )
      }
    >
      {guia?.estado === 'Rechazado' && guia.motivo && (
        <div className="aviso rosa" style={{ marginTop: 0 }}>
          <AlertTriangle size={16} />
          <span>
            <b>Rechazada:</b> {guia.motivo}
            <button
              type="button"
              className="btn chico"
              style={{ marginLeft: 10 }}
              disabled={ocupado}
              onClick={() =>
                void hacer(
                  () => cortex.tables.update(T_GUIAS, guia.id, { estado: 'Pendiente' }),
                  `Guía ${guia.guia} vuelve a revisión.`,
                )
              }
            >
              Volver a enviar a revisión
            </button>
          </span>
        </div>
      )}

      <div className="cuenta num" aria-live="polite">
        <div>
          <span className="r">Kilos</span>
          <b>{kilos === '' ? '—' : kg(kilos)}</b>
        </div>
        <span className="op">×</span>
        <div>
          <span className="r">Tarifa</span>
          <b>{tar ? tarifaTxt(tar.usd) : '—'}</b>
        </div>
        <span className="op">=</span>
        <div>
          <span className="r">Total USD</span>
          <b>{totalUsd === null ? '—' : usd(totalUsd)}</b>
        </div>
        <span className="op">×</span>
        <div>
          <span className="r">TRM</span>
          <b>{trm ? trmTxt(trm) : 'la del día'}</b>
        </div>
        <span className="op">=</span>
        <div className="grande">
          <span className="r">Total COP</span>
          <b>{totalCop === null ? '—' : <Plata texto={cop(totalCop)} />}</b>
        </div>
      </div>

      <fieldset disabled={bloqueada} className="sin-borde">
        <Seccion titulo="La guía">
          <div className="fila-campos">
            <Campo
              rotulo="Cliente"
              ancho={2}
              error={tocado || (v.cliente.trim() && !cli) ? err.cliente : ''}
            >
              <input
                className={`campo ${tocado && err.cliente ? 'falta' : ''}`}
                list="pf-clientes"
                // biome-ignore lint/a11y/noAutofocus: una guía nueva empieza por el cliente
                autoFocus={!guia && !esTactil()}
                value={v.cliente}
                onChange={pon('cliente')}
                onBlur={completarCliente}
                placeholder="Empieza a escribir…"
              />
              <datalist id="pf-clientes">
                {clientes.map((c) => (
                  <option key={c.id} value={c.nombre} />
                ))}
              </datalist>
            </Campo>
            <Campo
              rotulo="Número de guía"
              ancho={2}
              error={tocado ? err.guia : ''}
              ayuda={repetida ? 'Ya hay una guía con este número en el manifiesto.' : undefined}
            >
              <input
                ref={primero}
                className={`campo num ${tocado && err.guia ? 'falta' : ''}`}
                value={v.guia}
                onChange={pon('guia')}
              />
            </Campo>
          </div>
          <div className="fila-campos">
            <Campo rotulo="Manifiesto" ancho={2} error={tocado ? err.manifiesto : ''}>
              <select className="campo" value={v.manifiesto} onChange={pon('manifiesto')}>
                <option value="">Elegir…</option>
                {grupos
                  .filter((x) => x.etapa !== 'facturado' || x.m.id === v.manifiesto)
                  .slice(0, 80)
                  .map((x) => (
                    <option key={x.m.id} value={x.m.id}>
                      {x.m.numero || x.m.nombre} · {dia(x.fecha)}
                    </option>
                  ))}
              </select>
            </Campo>
            <Campo
              rotulo="Aliado"
              ancho={2}
              ayuda="Sólo si va por cuenta de otro, como BBIC con TRANEXCO."
            >
              <input className="campo" value={v.aliado} onChange={pon('aliado')} />
            </Campo>
          </div>
          <div>
            <span className="rotulo">¿Es parcial?</span>
            <div className="segmentos">
              {PARCIALES.map((p) => (
                <button
                  key={p}
                  type="button"
                  className={`seg ${v.parciales === p ? 'on' : ''}`}
                  aria-pressed={v.parciales === p}
                  onClick={() => setV((a) => ({ ...a, parciales: p }))}
                >
                  {p === 'No' ? 'Completa' : p}
                </button>
              ))}
            </div>
          </div>
        </Seccion>

        <Seccion titulo="La carga y el cobro">
          <div className="fila-campos">
            <Campo rotulo="Piezas">
              <input
                className="campo num"
                inputMode="numeric"
                value={v.piezas}
                onChange={pon('piezas')}
              />
            </Campo>
            <Campo rotulo="Kilos" ayuda="Sin kilos no se puede aprobar.">
              <input
                className="campo num"
                inputMode="decimal"
                value={v.kilos}
                onChange={pon('kilos')}
              />
            </Campo>
          </div>
          <div>
            <span className="rotulo">
              Tarifa en USD por kilo
              {habitual ? ` · ${cli?.nombre} suele ir a ${tarifaTxt(habitual.usd)}` : ''}
            </span>
            <div className="segmentos">
              {tarifas.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  className={`seg num grande ${v.tarifa === t.id ? 'on' : ''} ${habitual?.id === t.id && v.tarifa !== t.id ? 'sugerida' : ''}`}
                  aria-pressed={v.tarifa === t.id}
                  title={t.nombre}
                  onClick={() => setV((a) => ({ ...a, tarifa: t.id }))}
                >
                  {tarifaTxt(t.usd)}
                </button>
              ))}
            </div>
            {tocado && err.tarifa && <span className="nota mal">{err.tarifa}</span>}
          </div>
        </Seccion>

        <Seccion titulo="Vuelo y fechas">
          <div className="fila-campos">
            <Campo rotulo="N° de vuelo y aerolínea" ancho={2}>
              <input
                className="campo"
                value={v.vuelo_aerolinea}
                onChange={pon('vuelo_aerolinea')}
                placeholder="QT4005 // Avianca Cargo"
              />
            </Campo>
            <Campo rotulo="Fecha de arribo">
              <input
                className="campo"
                type="date"
                value={v.fecha_arribo}
                onChange={pon('fecha_arribo')}
              />
            </Campo>
          </div>
          <div className="fila-campos">
            <Campo rotulo="Fecha de traslado" ayuda="Con ella se trae la TRM oficial.">
              <input
                className="campo"
                type="date"
                value={v.fecha_traslado}
                onChange={pon('fecha_traslado')}
              />
            </Campo>
            <Campo rotulo="TRM" ayuda="Déjala vacía para usar la oficial.">
              <input
                className="campo num"
                inputMode="decimal"
                value={v.trm}
                onChange={pon('trm')}
              />
            </Campo>
          </div>
        </Seccion>
      </fieldset>

      {guia?.estado === 'Pendiente' && (puede('aprobar') || puede('rechazar')) && (
        <Seccion titulo="Decisión">
          {faltas(guia).length > 0 && (
            <span className="nota mal">Para aprobar falta: {faltas(guia).join(', ')}.</span>
          )}
          <div className="fila-campos" style={{ alignItems: 'flex-end' }}>
            {puede('rechazar') && (
              <Campo rotulo="Motivo, si la rechazas" ancho={3}>
                <input
                  className="campo"
                  value={motivo}
                  onChange={(e) => setMotivo(e.target.value)}
                />
              </Campo>
            )}
            {puede('rechazar') && (
              <button
                type="button"
                className="btn rosa"
                disabled={ocupado || !motivo.trim()}
                onClick={() => void rechazar()}
              >
                <X size={15} /> {haySiguiente ? 'Rechazar y seguir' : 'Rechazar'}
              </button>
            )}
            {puede('aprobar') && (
              <button
                type="button"
                className="btn verde"
                disabled={ocupado || faltas(guia).length > 0}
                onClick={aprobar}
              >
                <Check size={15} /> {haySiguiente ? 'Aprobar y seguir' : 'Aprobar'}
              </button>
            )}
          </div>
        </Seccion>
      )}
    </Lateral>
  );
}

interface PanelManifiestoProps {
  grupo: Grupo | null;
  ocupado: boolean;
  correr: Correr;
  cerrar: () => void;
  decir: (t: string, mal?: boolean) => void;
  creado: (id: string) => void;
}

function PanelManifiesto({ grupo, ocupado, correr, cerrar, decir, creado }: PanelManifiestoProps) {
  const m = grupo?.m ?? null;
  const [inicial] = useState(() => ({
    n_manifiesto: m?.numero ?? '',
    fecha_traslado: m?.fechaTraslado || hoyIso(),
    fva: m?.fva ?? '',
    cobro_adicional:
      m?.cobroUsd === null || m?.cobroUsd === undefined ? '' : String(m.cobroUsd).replace('.', ','),
    cobro_adicional_detalle: m?.cobroDetalle ?? '',
  }));
  const [v, setV] = useState(inicial);
  const [tocado, setTocado] = useState(false);
  const pon = (k: keyof typeof v) => (e: { target: { value: string } }) =>
    setV((a) => ({ ...a, [k]: e.target.value }));
  const facturado = grupo?.etapa === 'facturado';

  const guardar = async () => {
    setTocado(true);
    if (!v.n_manifiesto.trim()) return decir('Escribe el número del manifiesto.', true);
    const todos: Record<string, unknown> = {
      ...v,
      n_manifiesto: v.n_manifiesto.trim(),
      fva: v.fva.trim(),
      cobro_adicional: aNum(v.cobro_adicional),
    };
    if (!m) {
      let id = '';
      const ok = await correr(async () => {
        const fila = (await cortex.tables.insert(T_MANIFIESTOS, {
          ...todos,
          nombre: v.n_manifiesto.trim(),
          estado: 'Pendiente',
        })) as { id: string };
        id = fila.id;
      }, `Manifiesto ${v.n_manifiesto.trim()} creado. Agrega su primera guía.`);
      if (ok && id) creado(id);
      return;
    }
    const cambios: Record<string, unknown> = {};
    for (const k of Object.keys(inicial) as (keyof typeof inicial)[])
      if (v[k] !== inicial[k]) cambios[k] = todos[k];
    if ('n_manifiesto' in cambios) cambios.nombre = todos.n_manifiesto;
    if (!Object.keys(cambios).length) return cerrar();
    if (
      await correr(() => cortex.tables.update(T_MANIFIESTOS, m.id, cambios), 'Manifiesto guardado.')
    )
      cerrar();
  };
  const borrar = async () => {
    if (!m || !borrarFila) return;
    const ok = await cortex.ui
      .confirm(`Borrar el manifiesto ${m.numero || m.nombre}. No se puede deshacer.`, {
        confirmLabel: 'Borrar',
      })
      .catch(() => false);
    if (ok && (await correr(() => borrarFila(T_MANIFIESTOS, m.id), 'Manifiesto borrado.')))
      cerrar();
  };

  return (
    <Lateral
      titulo={m ? `Manifiesto ${m.numero || m.nombre}` : 'Nuevo manifiesto'}
      sub={
        grupo
          ? `${entero(grupo.guias.length)} guías · ${kg(grupo.kilos)} kg · ${usd(grupo.usd)} · ${cop(grupo.cop)}`
          : 'Después de crearlo agregas sus guías.'
      }
      cerrar={cerrar}
      enviar={() => void guardar()}
      pie={
        <>
          {m && borrarFila && grupo && grupo.guias.length === 0 && !m.factura && (
            <button
              type="button"
              className="btn rosa"
              disabled={ocupado}
              onClick={() => void borrar()}
            >
              <Trash2 size={15} /> Borrar
            </button>
          )}
          <span style={{ flex: 1 }} />
          <button
            type="button"
            className="btn tinta"
            disabled={ocupado}
            onClick={() => void guardar()}
          >
            {m ? 'Guardar cambios' : 'Crear manifiesto'}
          </button>
        </>
      }
    >
      {m?.error && (
        <div className="aviso rosa" style={{ marginTop: 0 }}>
          <AlertTriangle size={16} />
          <span style={{ flex: 1 }}>
            Siigo no recibió la factura: {m.error}
            <br />
            Corrige lo que dice y vuelve a intentarlo.
          </span>
          <button
            type="button"
            className="btn"
            disabled={ocupado}
            onClick={() =>
              void correr(
                () => cortex.tables.update(T_MANIFIESTOS, m.id, { estado: 'OK', fact_error: '' }),
                'Se pidió otra vez la factura a Siigo.',
              )
            }
          >
            Reintentar
          </button>
        </div>
      )}
      {m && m.estado === 'Enviado a Siigo' && m.factura && !m.cruce.startsWith('Cuadra') && (
        <div className="aviso ambar" style={{ marginTop: 0 }}>
          <Check size={16} /> La factura {m.factura} quedó creada en Siigo. Falta timbrarla: ábrela en Siigo y envíala a la DIAN.
        </div>
      )}
      <Seccion titulo="El manifiesto">
        <div className="fila-campos">
          <Campo
            rotulo="N° de manifiesto"
            ancho={2}
            error={tocado && !v.n_manifiesto.trim() ? 'Escribe el número.' : ''}
          >
            <input
              className="campo num"
              // biome-ignore lint/a11y/noAutofocus: el panel se abre para escribir
              autoFocus={!m && !esTactil()}
              value={v.n_manifiesto}
              onChange={pon('n_manifiesto')}
              onKeyDown={(e) => (e.key === 'Enter' ? void guardar() : undefined)}
            />
          </Campo>
          <Campo rotulo="Fecha de traslado" ayuda="Con ella se trae la TRM oficial.">
            <input
              className="campo"
              type="date"
              value={v.fecha_traslado}
              onChange={pon('fecha_traslado')}
            />
          </Campo>
        </div>
        <div className="fila-campos">
          <Campo rotulo="FVA" ayuda="El consecutivo de la factura, cuando lo tengas.">
            <input className="campo num" value={v.fva} onChange={pon('fva')} disabled={facturado} />
          </Campo>
        </div>
      </Seccion>
      <Seccion titulo="Cobro adicional">
        <div className="fila-campos">
          <Campo rotulo="Valor en USD" ayuda="Se suma al total del manifiesto.">
            <input
              className="campo num"
              inputMode="decimal"
              value={v.cobro_adicional}
              onChange={pon('cobro_adicional')}
              placeholder="0"
              disabled={facturado}
            />
          </Campo>
          <Campo rotulo="Por qué se cobra" ancho={2}>
            <input
              className="campo"
              value={v.cobro_adicional_detalle}
              onChange={pon('cobro_adicional_detalle')}
              placeholder="Almacenamiento, aduanero…"
              disabled={facturado}
            />
          </Campo>
        </div>
      </Seccion>
      {m && (m.factura || m.cruce) && (
        <Seccion titulo="En Siigo">
          <div className="chips" style={{ marginTop: 0 }}>
            <Chip tono={TONO[m.estado]}>{m.estado}</Chip>
            {m.factura && <Chip tono="azul">{m.factura}</Chip>}
            {m.cruce === 'Cuadra' && <Chip tono="verde">Cuadra con contabilidad</Chip>}
            {m.cruce === 'Diferencia' && <Chip tono="rosa">Diferencia de {cop(m.difCop)}</Chip>}
            {m.trm ? <Chip>TRM {trmTxt(m.trm)}</Chip> : null}
          </div>
        </Seccion>
      )}
    </Lateral>
  );
}
