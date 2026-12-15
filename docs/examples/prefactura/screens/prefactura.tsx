import { cortex } from '@cortex/app-sdk';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCheck,
  ClipboardPaste,
  ExternalLink,
  Plus,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ETAPAS,
  type Cliente,
  type Grupo,
  type Guia,
  type Manifiesto,
  ORDEN_GUIAS,
  PAGINA,
  PARCIALES,
  type Pegada,
  T_GUIAS,
  T_MANIFIESTOS,
  type Tarifa,
  aGuia,
  aManifiesto,
  agrupar,
  catalogos,
  faltas,
  leerPegado,
  pagina,
  todo,
} from '../lib/datos';
import { cop, dia, entero, hoyIso, kg, tarifaTxt, trmTxt, usd } from '../lib/formato';
import '../lib/tema.css';

/**
 * PREFACTURACIÓN — tablero de manifiestos y ficha de cada uno.
 *
 * Hace lo mismo que la hoja: registrar guías por manifiesto, elegir la tarifa,
 * ver los totales en USD y COP, aprobar o rechazar con motivo, y seguir la
 * factura en Siigo. Cambia cómo se ve: cada manifiesto es una tarjeta que avanza
 * por etapas, y al abrirla las guías son renglones que se editan en su sitio.
 * Lo reciente carga primero; «Cargar más atrás» trae el resto por páginas.
 */

// ---------------------------------------------------------------------------
// Piezas pequeñas
// ---------------------------------------------------------------------------

/** «$ 4.812.300» con el signo más pequeño que los dígitos. */
function Plata({ texto }: { texto: string }) {
  const m = /^(\$|USD)\s(.+)$/.exec(texto);
  if (!m) return <>{texto}</>;
  return (
    <>
      <span className="peso">{m[1]}</span>
      {m[2]}
    </>
  );
}

function Chip({
  tono,
  children,
}: { tono?: 'rosa' | 'ambar' | 'verde' | 'azul'; children: ReactNode }) {
  return <span className={`chip ${tono ?? ''}`}>{children}</span>;
}

const TONO_ESTADO: Record<string, 'rosa' | 'ambar' | 'verde' | 'azul' | undefined> = {
  Pendiente: 'ambar',
  OK: 'verde',
  Rechazado: 'rosa',
  'Enviado a Siigo': 'azul',
};

function useBrindis() {
  const [b, setB] = useState<{ texto: string; mal: boolean } | null>(null);
  const reloj = useRef<number | null>(null);
  const decir = useCallback((texto: string, mal = false) => {
    setB({ texto, mal });
    if (reloj.current) window.clearTimeout(reloj.current);
    reloj.current = window.setTimeout(() => setB(null), mal ? 6000 : 2600);
  }, []);
  return {
    decir,
    vista: b ? <div className={`brindis ${b.mal ? 'mal' : ''}`}>{b.texto}</div> : null,
  };
}

const mensaje = (e: unknown): string =>
  e instanceof Error ? e.message : 'No se pudo guardar. Vuelve a intentar.';

// ---------------------------------------------------------------------------
// Pantalla
// ---------------------------------------------------------------------------

interface Datos {
  manifiestos: Manifiesto[];
  guias: Guia[];
  clientes: Cliente[];
  tarifas: Tarifa[];
  /** Cuántas guías se han pedido y si puede haber más hacia atrás. */
  pedidas: number;
  hayMas: boolean;
}

export default function Prefactura() {
  const [datos, setDatos] = useState<Datos | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(true);
  const [acciones, setAcciones] = useState<string[] | null>(null);
  const [abierto, setAbierto] = useState<string | null>(null);
  const [buscar, setBuscar] = useState('');
  const [nuevo, setNuevo] = useState(false);
  const brindis = useBrindis();

  const cargar = useCallback(async (paginas = 2) => {
    setCargando(true);
    try {
      const [ms, cat, ...gs] = await Promise.all([
        todo(T_MANIFIESTOS, { order: { field: 'fecha_traslado', dir: 'desc' } }, 1500),
        catalogos(),
        ...Array.from({ length: paginas }, (_, i) => pagina(T_GUIAS, ORDEN_GUIAS, i * PAGINA)),
      ]);
      const guias = gs.flat().map(aGuia);
      setDatos({
        manifiestos: ms.map(aManifiesto),
        guias,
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
    cortex.tables
      .listActions(T_GUIAS)
      .then((a) => setAcciones(a.map((x) => x.key)))
      .catch(() => setAcciones(null));
  }, [cargar]);

  const recargar = useCallback(
    () => cargar(Math.max(2, Math.round((datos?.pedidas ?? 0) / PAGINA))),
    [cargar, datos?.pedidas],
  );
  // Si no se pudo saber qué botones tiene el rol, se muestran: el servidor responde claro si no corresponde.
  const puede = useCallback(
    (clave: string) => (acciones ? acciones.includes(clave) : true),
    [acciones],
  );

  const grupos = useMemo(() => (datos ? agrupar(datos.manifiestos, datos.guias) : []), [datos]);
  const visibles = useMemo(() => {
    const q = buscar.trim().toLowerCase();
    // Sin búsqueda: los manifiestos con guías ya cargadas, más los vacíos recién creados.
    const base = grupos.filter((g) => g.guias.length || !g.m.factura);
    if (!q) return base.filter((g) => g.guias.length || g.etapa === 'registro');
    return grupos.filter(
      (g) =>
        g.m.nombre.toLowerCase().includes(q) ||
        g.m.numero.toLowerCase().includes(q) ||
        g.m.fva.toLowerCase().includes(q) ||
        g.m.factura.toLowerCase().includes(q) ||
        g.clientes.some((c) => c.toLowerCase().includes(q)) ||
        g.guias.some((x) => x.guia.toLowerCase().includes(q)),
    );
  }, [grupos, buscar]);

  const grupoAbierto = abierto ? (grupos.find((g) => g.m.id === abierto) ?? null) : null;

  if (grupoAbierto && datos)
    return (
      <div className="pf">
        <Ficha
          key={grupoAbierto.m.id}
          g={grupoAbierto}
          clientes={datos.clientes}
          tarifas={datos.tarifas}
          puede={puede}
          volver={() => setAbierto(null)}
          recargar={recargar}
          decir={brindis.decir}
        />
        {brindis.vista}
      </div>
    );

  const porAprobar = visibles.filter((g) => g.etapa === 'aprobar');
  const enRegistro = visibles.filter((g) => g.etapa === 'registro');
  const aprobados = visibles.filter((g) => g.etapa === 'aprobado');
  const conDiferencia = visibles.filter((g) => g.m.cruce === 'Diferencia' || g.m.error);
  const suma = (gs: Grupo[], f: (g: Grupo) => number) => gs.reduce((t, g) => t + f(g), 0);
  const guiasListas = suma(porAprobar, (g) => g.pendientes);
  const guiasConFalta = suma(enRegistro, (g) => g.incompletas + g.rechazadas);

  return (
    <div className="pf">
      <header className="cab entra">
        <div>
          <h1 className="titulo">Prefacturación</h1>
          <p className="tenue">
            Cada manifiesto avanza de registro a factura. Ábrelo para ver y editar sus guías.
          </p>
        </div>
        <div className="acciones">
          <label className="buscador">
            <Search size={16} aria-hidden />
            <input
              className="campo"
              placeholder="Guía, manifiesto, FVA o cliente"
              value={buscar}
              onChange={(e) => setBuscar(e.target.value)}
              aria-label="Buscar"
            />
          </label>
          <button
            type="button"
            className="btn icono"
            onClick={() => void recargar()}
            aria-label="Actualizar"
            disabled={cargando}
          >
            <RefreshCw size={16} />
          </button>
          <button type="button" className="btn tinta" onClick={() => setNuevo(true)}>
            <Plus size={16} /> Nuevo manifiesto
          </button>
        </div>
      </header>

      {error && (
        <div className="aviso rosa" role="alert">
          <AlertTriangle size={16} /> {error}
        </div>
      )}

      <section className="cifras escalon" aria-label="Resumen">
        <div className="cifra manda">
          <span className="r">
            {porAprobar.length > 0 && <span className="punto ambar" />}Por aprobar
          </span>
          <span className="v num">
            <Plata texto={cop(suma(porAprobar, (g) => g.cop))} />
          </span>
          <span className="n num">
            {usd(suma(porAprobar, (g) => g.usd))} · {entero(guiasListas)}{' '}
            {guiasListas === 1 ? 'guía' : 'guías'} en {porAprobar.length}{' '}
            {porAprobar.length === 1 ? 'manifiesto' : 'manifiestos'}
          </span>
        </div>
        <div className="cifra">
          <span className="r">
            <span className={`punto ${guiasConFalta ? 'rosa' : 'verde'}`} />
            En registro
          </span>
          <span className="v num">{entero(enRegistro.length)}</span>
          <span className="n">
            {guiasConFalta ? `${entero(guiasConFalta)} guías con algo pendiente` : 'Nada pendiente'}
          </span>
        </div>
        <div className="cifra">
          <span className="r">Aprobado sin facturar</span>
          <span className="v num">
            <Plata texto={cop(suma(aprobados, (g) => g.cop))} />
          </span>
          <span className="n">
            {aprobados.length} {aprobados.length === 1 ? 'manifiesto listo' : 'manifiestos listos'}{' '}
            para Siigo
          </span>
        </div>
        <div className="cifra">
          <span className="r">
            <span className={`punto ${conDiferencia.length ? 'rosa' : 'verde'}`} />
            Diferencias con Siigo
          </span>
          <span className="v num">{entero(conDiferencia.length)}</span>
          <span className="n">
            {conDiferencia.length
              ? 'Lo facturado no cuadra con lo prefacturado'
              : 'Todo lo facturado cuadra'}
          </span>
        </div>
      </section>

      {!datos && cargando ? (
        <div className="tablero">
          {ETAPAS.map((e) => (
            <div key={e.id} className="columna">
              <div className="pila">
                <div className="esqueleto" />
                <div className="esqueleto" />
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="tablero">
          {ETAPAS.map((e) => {
            const lista = visibles
              .filter((g) => g.etapa === e.id)
              .sort((a, b) => b.fecha.localeCompare(a.fecha));
            const tope = e.id === 'facturado' && !buscar ? 12 : 200;
            return (
              <section key={e.id} className="columna" aria-label={e.titulo}>
                <header title={e.ayuda}>
                  <b>{e.titulo}</b>
                  <span className="num">{lista.length}</span>
                </header>
                <div className="pila escalon">
                  {lista.slice(0, tope).map((g) => (
                    <Tarjeta key={g.m.id} g={g} abrir={() => setAbierto(g.m.id)} />
                  ))}
                  {!lista.length && (
                    <div className="vacio">{buscar ? 'Nada coincide aquí' : 'Sin manifiestos'}</div>
                  )}
                  {lista.length > tope && (
                    <div className="vacio">y {lista.length - tope} más: búscalos por número</div>
                  )}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {datos && (
        <div className="mas">
          <span>
            Se ven las {entero(datos.guias.length)} guías más recientes
            {datos.guias.length
              ? ` (desde el ${dia(datos.guias[datos.guias.length - 1]?.fechaTraslado ?? '')})`
              : ''}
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

      {nuevo && (
        <NuevoManifiesto
          cerrar={() => setNuevo(false)}
          creado={async (id) => {
            setNuevo(false);
            await recargar();
            setAbierto(id);
          }}
          decir={brindis.decir}
        />
      )}
      {brindis.vista}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tarjeta del tablero
// ---------------------------------------------------------------------------

function Tarjeta({ g, abrir }: { g: Grupo; abrir: () => void }) {
  const total = g.guias.length;
  const avance = total ? Math.round((g.aprobadas / total) * 100) : 0;
  return (
    <button type="button" className="tarjeta" onClick={abrir}>
      <span className="nom">
        <span>{g.m.numero || g.m.nombre}</span>
        <span className="muy-tenue num" style={{ fontWeight: 500, fontSize: 12 }}>
          {dia(g.fecha)}
        </span>
      </span>
      <span className="sub" style={{ display: 'block' }}>
        {g.clientes.slice(0, 2).join(', ') || 'Sin guías todavía'}
        {g.clientes.length > 2 ? ` y ${g.clientes.length - 2} más` : ''}
      </span>
      {total > 0 && (
        <>
          <span className="plata num" style={{ display: 'block' }}>
            <Plata texto={cop(g.cop)} />
          </span>
          <span className="sub num" style={{ display: 'block' }}>
            {entero(total)} {total === 1 ? 'guía' : 'guías'} · {kg(g.kilos)} kg · {usd(g.usd)}
          </span>
        </>
      )}
      {g.etapa !== 'facturado' && total > 0 && (
        <span className="avance" title={`${g.aprobadas} de ${total} aprobadas`}>
          <span style={{ width: `${avance}%` }} />
        </span>
      )}
      <span className="chips">
        {g.incompletas > 0 && <Chip tono="ambar">{g.incompletas} sin completar</Chip>}
        {g.rechazadas > 0 && <Chip tono="rosa">{g.rechazadas} rechazadas</Chip>}
        {g.etapa === 'aprobar' && (
          <Chip>
            {g.aprobadas} de {total} aprobadas
          </Chip>
        )}
        {g.m.factura && <Chip tono="azul">{g.m.factura}</Chip>}
        {g.m.cruce === 'Cuadra' && <Chip tono="verde">Cuadra</Chip>}
        {g.m.cruce === 'Diferencia' && <Chip tono="rosa">Diferencia {cop(g.m.difCop)}</Chip>}
        {g.m.error && <Chip tono="rosa">Error en Siigo</Chip>}
        {g.guias.some((x) => x.parcial !== 'No') && <Chip tono="rosa">Parcial</Chip>}
      </span>
    </button>
  );
}

// ---------------------------------------------------------------------------
// Ficha de un manifiesto
// ---------------------------------------------------------------------------

interface FichaProps {
  g: Grupo;
  clientes: Cliente[];
  tarifas: Tarifa[];
  puede: (clave: string) => boolean;
  volver: () => void;
  recargar: () => Promise<void>;
  decir: (texto: string, mal?: boolean) => void;
}

function Ficha({ g, clientes, tarifas, puede, volver, recargar, decir }: FichaProps) {
  const [abierta, setAbierta] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [pegar, setPegar] = useState(false);
  const [cobro, setCobro] = useState(g.m.cobroUsd === null ? '' : String(g.m.cobroUsd));
  const m = g.m;

  const correr = async (fn: () => Promise<unknown>, listo: string) => {
    setOcupado(true);
    try {
      await fn();
      await recargar();
      decir(listo);
      return true;
    } catch (e) {
      decir(mensaje(e), true);
      return false;
    } finally {
      setOcupado(false);
    }
  };

  const listas = g.guias.filter((x) => x.estado === 'Pendiente' && !faltas(x).length);
  const aprobarTodas = async () => {
    const ok = await cortex.ui
      .confirm(`Aprobar las ${listas.length} guías completas de ${m.numero || m.nombre}.`, {
        confirmLabel: 'Aprobar',
      })
      .catch(() => true);
    if (!ok) return;
    await correr(async () => {
      for (const x of listas) await cortex.tables.action(T_GUIAS, x.id, 'aprobar');
    }, `${listas.length} guías aprobadas.`);
  };

  const guardarCobro = async () => {
    const n = cobro.trim() === '' ? null : Number(cobro.replace(',', '.'));
    if (n !== null && !Number.isFinite(n))
      return decir('El cobro adicional debe ser un número en USD.', true);
    if (n === m.cobroUsd) return;
    await correr(
      () => cortex.tables.update(T_MANIFIESTOS, m.id, { cobro_adicional: n ?? '' }),
      'Cobro adicional guardado.',
    );
  };

  const porCliente = useMemo(() => {
    const mapa = new Map<string, Guia[]>();
    for (const x of g.guias) {
      const k = x.cliente?.label || 'Sin cliente';
      const l = mapa.get(k);
      if (l) l.push(x);
      else mapa.set(k, [x]);
    }
    return [...mapa.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [g.guias]);

  return (
    <div className="entra">
      <button type="button" className="btn plano" onClick={volver} style={{ marginBottom: 10 }}>
        <ArrowLeft size={16} /> Tablero
      </button>
      <div className="ficha">
        <div className="ficha-cab">
          <div>
            <h2 className="titulo">{m.numero || m.nombre}</h2>
            <p className="tenue" style={{ margin: '6px 0 0' }}>
              {m.numero && m.nombre !== m.numero ? `${m.nombre} · ` : ''}Traslado {dia(g.fecha)} ·
              TRM {trmTxt(m.trm ?? g.guias.find((x) => x.trm)?.trm ?? null)}
              {m.fva ? ` · FVA ${m.fva}` : ' · FVA pendiente'}
            </p>
            <div className="chips">
              <Chip tono={TONO_ESTADO[m.estado]}>{m.estado}</Chip>
              {m.factura &&
                (m.facturaEnlace ? (
                  <a className="chip azul" href={m.facturaEnlace} target="_blank" rel="noreferrer">
                    {m.factura} <ExternalLink size={11} />
                  </a>
                ) : (
                  <Chip tono="azul">{m.factura}</Chip>
                ))}
              {m.cruce === 'Cuadra' && <Chip tono="verde">Cuadra con Siigo</Chip>}
              {m.cruce === 'Diferencia' && (
                <Chip tono="rosa">Diferencia de {cop(m.difCop)} con Siigo</Chip>
              )}
            </div>
          </div>
          <div className="acciones">
            <button type="button" className="btn" onClick={() => setPegar(true)} disabled={ocupado}>
              <ClipboardPaste size={16} /> Pegar desde Excel
            </button>
            {puede('aprobar') && listas.length > 0 && (
              <button
                type="button"
                className="btn tinta"
                onClick={() => void aprobarTodas()}
                disabled={ocupado}
              >
                <CheckCheck size={16} /> Aprobar {listas.length}{' '}
                {listas.length === 1 ? 'guía' : 'guías'}
              </button>
            )}
          </div>
        </div>

        {m.error && (
          <div className="aviso rosa">
            <AlertTriangle size={16} /> Siigo no recibió la factura: {m.error}
          </div>
        )}
        {g.incompletas > 0 && (
          <div className="aviso ambar">
            <AlertTriangle size={16} /> {g.incompletas}{' '}
            {g.incompletas === 1
              ? 'guía no se puede aprobar todavía'
              : 'guías no se pueden aprobar todavía'}
            : les falta kilos, tarifa o fecha de traslado.
          </div>
        )}

        <div className="tejas escalon">
          <div className="teja">
            <div className="r">Guías</div>
            <div className="v num">{entero(g.guias.length)}</div>
          </div>
          <div className="teja">
            <div className="r">Piezas</div>
            <div className="v num">{entero(g.piezas)}</div>
          </div>
          <div className="teja">
            <div className="r">Kilos</div>
            <div className="v num">{kg(g.kilos)}</div>
          </div>
          <div className="teja">
            <div className="r">Total USD</div>
            <div className="v num">
              <Plata texto={usd(g.usd)} />
            </div>
          </div>
          <div className="teja">
            <div className="r">Total COP</div>
            <div className="v num">
              <Plata texto={cop(g.cop)} />
            </div>
          </div>
          <div className="teja">
            <label className="r" htmlFor="cobro">
              Cobro adicional (USD)
            </label>
            <input
              id="cobro"
              className="campo num"
              style={{ marginTop: 4, minHeight: 32 }}
              inputMode="decimal"
              placeholder="0"
              value={cobro}
              onChange={(e) => setCobro(e.target.value)}
              onBlur={() => void guardarCobro()}
              title={m.cobroDetalle || 'Almacenamiento, aduanero u otro cargo del manifiesto'}
            />
          </div>
        </div>

        {porCliente.map(([cliente, lista]) => (
          <section key={cliente} className="grupo-cliente">
            <header>
              <b>{cliente}</b>
              <span className="num">
                {lista.length} {lista.length === 1 ? 'guía' : 'guías'} ·{' '}
                {kg(lista.reduce((t, x) => t + (x.kilos ?? 0), 0))} kg ·{' '}
                {usd(lista.reduce((t, x) => t + (x.totalUsd ?? 0), 0))}
              </span>
            </header>
            <div className="fila cab-fila">
              <span>Guía</span>
              <span className="der oc">Piezas</span>
              <span className="der oc">Kilos</span>
              <span className="der oc">Tarifa</span>
              <span className="der oc">Total USD</span>
              <span className="der oc">Total COP</span>
              <span>Estado</span>
            </div>
            {lista.map((x) => (
              <FilaGuia
                key={x.id}
                x={x}
                abierta={abierta === x.id}
                alternar={() => setAbierta(abierta === x.id ? null : x.id)}
                clientes={clientes}
                tarifas={tarifas}
                puede={puede}
                ocupado={ocupado}
                correr={correr}
              />
            ))}
          </section>
        ))}
        {!g.guias.length && (
          <div className="vacio">
            Este manifiesto todavía no tiene guías. Agrega la primera abajo o pégalas desde Excel.
          </div>
        )}

        <GuiaRapida
          g={g}
          clientes={clientes}
          tarifas={tarifas}
          ocupado={ocupado}
          correr={correr}
          decir={decir}
        />
      </div>

      {pegar && (
        <Pegar
          g={g}
          clientes={clientes}
          tarifas={tarifas}
          cerrar={() => setPegar(false)}
          recargar={recargar}
          decir={decir}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Un renglón de guía y su editor
// ---------------------------------------------------------------------------

type Correr = (fn: () => Promise<unknown>, listo: string) => Promise<boolean>;

function FilaGuia({
  x,
  abierta,
  alternar,
  clientes,
  tarifas,
  puede,
  ocupado,
  correr,
}: {
  x: Guia;
  abierta: boolean;
  alternar: () => void;
  clientes: Cliente[];
  tarifas: Tarifa[];
  puede: (clave: string) => boolean;
  ocupado: boolean;
  correr: Correr;
}) {
  const f = faltas(x);
  return (
    <>
      <div
        className={`fila ${abierta ? 'abierta' : ''} ${x.estado === 'Rechazado' ? 'rechazada' : ''}`}
        onClick={alternar}
        onKeyDown={(e) => (e.key === 'Enter' ? alternar() : undefined)}
        role="button"
        tabIndex={0}
        aria-expanded={abierta}
      >
        <span style={{ minWidth: 0 }}>
          <span className="g num" style={{ display: 'block' }}>
            {x.guia} {x.parcial !== 'No' && <Chip tono="rosa">{x.parcial}</Chip>}{' '}
            {x.alerta && <Chip tono="rosa">Repetida</Chip>}
          </span>
          <span className="d" style={{ display: 'block' }}>
            {[
              x.aliado && `Aliado ${x.aliado}`,
              x.vuelo,
              x.estado === 'Rechazado' && x.motivo ? `Rechazada: ${x.motivo}` : '',
            ]
              .filter(Boolean)
              .join(' · ') || ' '}
          </span>
        </span>
        <span className="der num oc">{entero(x.piezas)}</span>
        <span className="der num oc">
          {x.kilos ? kg(x.kilos) : <Chip tono="ambar">Falta</Chip>}
        </span>
        <span className="der num oc">
          {x.tarifaUsd !== null ? tarifaTxt(x.tarifaUsd) : <Chip tono="ambar">Elegir</Chip>}
        </span>
        <span className="der num oc">{usd(x.totalUsd)}</span>
        <span className="der num oc">{cop(x.totalCop)}</span>
        <span>
          <Chip tono={f.length && x.estado === 'Pendiente' ? 'ambar' : TONO_ESTADO[x.estado]}>
            {f.length && x.estado === 'Pendiente' ? 'Incompleta' : x.estado}
          </Chip>
        </span>
      </div>
      {abierta && (
        <Editor
          x={x}
          clientes={clientes}
          tarifas={tarifas}
          puede={puede}
          ocupado={ocupado}
          correr={correr}
          cerrar={alternar}
        />
      )}
    </>
  );
}

function Editor({
  x,
  clientes,
  tarifas,
  puede,
  ocupado,
  correr,
  cerrar,
}: {
  x: Guia;
  clientes: Cliente[];
  tarifas: Tarifa[];
  puede: (clave: string) => boolean;
  ocupado: boolean;
  correr: Correr;
  cerrar: () => void;
}) {
  const [v, setV] = useState({
    cliente: x.cliente?.id ?? '',
    guia: x.guia,
    parciales: x.parcial,
    vuelo_aerolinea: x.vuelo,
    fecha_arribo: x.fechaArribo,
    fecha_traslado: x.fechaTraslado,
    piezas: x.piezas === null ? '' : String(x.piezas),
    kilos: x.kilos === null ? '' : String(x.kilos),
    tarifa: x.tarifa?.id ?? '',
    trm: x.trm === null ? '' : String(x.trm),
  });
  const [motivo, setMotivo] = useState(x.motivo);
  const bloqueada = x.estado === 'Enviado a Siigo';
  const pon = (k: keyof typeof v) => (e: { target: { value: string } }) =>
    setV((a) => ({ ...a, [k]: e.target.value }));

  const guardar = () => {
    const cambios: Record<string, unknown> = {};
    const antes: Record<string, string> = {
      cliente: x.cliente?.id ?? '',
      guia: x.guia,
      parciales: x.parcial,
      vuelo_aerolinea: x.vuelo,
      fecha_arribo: x.fechaArribo,
      fecha_traslado: x.fechaTraslado,
      piezas: x.piezas === null ? '' : String(x.piezas),
      kilos: x.kilos === null ? '' : String(x.kilos),
      tarifa: x.tarifa?.id ?? '',
      trm: x.trm === null ? '' : String(x.trm),
    };
    for (const k of Object.keys(v) as (keyof typeof v)[]) {
      if (v[k] === antes[k]) continue;
      cambios[k] =
        k === 'piezas' || k === 'kilos' || k === 'trm'
          ? v[k] === ''
            ? ''
            : Number(v[k].replace(',', '.'))
          : v[k];
    }
    // Al cambiar la tarifa, el USD por kilo vuelve a salir de la tarifa elegida.
    if ('tarifa' in cambios) cambios.tarifa_usd = tarifas.find((t) => t.id === v.tarifa)?.usd ?? '';
    if (!Object.keys(cambios).length) return cerrar();
    void correr(() => cortex.tables.update(T_GUIAS, x.id, cambios), `Guía ${v.guia} guardada.`);
  };

  return (
    <div
      className="editor entra"
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
      role="presentation"
    >
      <fieldset disabled={bloqueada || ocupado} style={{ border: 0, padding: 0, margin: 0 }}>
        <div className="rejilla">
          <label>
            <span className="rotulo">Cliente</span>
            <select className="campo" value={v.cliente} onChange={pon('cliente')}>
              <option value="">Elegir…</option>
              {clientes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.nombre}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className="rotulo">Guía</span>
            <input className="campo num" value={v.guia} onChange={pon('guia')} />
          </label>
          <label>
            <span className="rotulo">{'N° vuelo // aerolínea'}</span>
            <input className="campo" value={v.vuelo_aerolinea} onChange={pon('vuelo_aerolinea')} />
          </label>
          <label>
            <span className="rotulo">Fecha de arribo</span>
            <input
              className="campo"
              type="date"
              value={v.fecha_arribo}
              onChange={pon('fecha_arribo')}
            />
          </label>
          <label>
            <span className="rotulo">Fecha de traslado</span>
            <input
              className={`campo ${v.fecha_traslado ? '' : 'falta'}`}
              type="date"
              value={v.fecha_traslado}
              onChange={pon('fecha_traslado')}
            />
          </label>
          <label>
            <span className="rotulo">Piezas</span>
            <input
              className="campo num"
              inputMode="numeric"
              value={v.piezas}
              onChange={pon('piezas')}
            />
          </label>
          <label>
            <span className="rotulo">Kilos</span>
            <input
              className={`campo num ${v.kilos ? '' : 'falta'}`}
              inputMode="decimal"
              value={v.kilos}
              onChange={pon('kilos')}
            />
          </label>
          <label>
            <span className="rotulo">TRM</span>
            <input
              className="campo num"
              inputMode="decimal"
              value={v.trm}
              onChange={pon('trm')}
              placeholder="La oficial del día de traslado"
            />
          </label>
        </div>
        <div style={{ marginTop: 12 }}>
          <span className="rotulo">Tarifa (USD por kilo)</span>
          <div className="segmentos">
            {tarifas.map((t) => (
              <button
                key={t.id}
                type="button"
                className={`seg num ${v.tarifa === t.id ? 'on' : ''}`}
                onClick={() => setV((a) => ({ ...a, tarifa: t.id }))}
                title={t.nombre}
              >
                {tarifaTxt(t.usd)}
              </button>
            ))}
          </div>
        </div>
        <div style={{ marginTop: 12 }}>
          <span className="rotulo">Parcial</span>
          <div className="segmentos">
            {PARCIALES.map((p) => (
              <button
                key={p}
                type="button"
                className={`seg ${v.parciales === p ? 'on' : ''}`}
                onClick={() => setV((a) => ({ ...a, parciales: p }))}
              >
                {p}
              </button>
            ))}
          </div>
        </div>
      </fieldset>

      {bloqueada && (
        <p className="tenue" style={{ margin: '12px 0 0', fontSize: 12 }}>
          Esta guía ya se envió a Siigo: no se edita desde aquí.
        </p>
      )}

      <div className="pie">
        <div className="acciones">
          {!bloqueada && (
            <button type="button" className="btn tinta chico" onClick={guardar} disabled={ocupado}>
              Guardar
            </button>
          )}
          <button type="button" className="btn plano chico" onClick={cerrar}>
            Cerrar
          </button>
        </div>
        {x.estado === 'Pendiente' && (puede('aprobar') || puede('rechazar')) && (
          <div className="acciones">
            {puede('rechazar') && (
              <>
                <input
                  className="campo"
                  style={{ width: 240, minHeight: 30 }}
                  placeholder="Motivo del rechazo"
                  value={motivo}
                  onChange={(e) => setMotivo(e.target.value)}
                  aria-label="Motivo del rechazo"
                />
                <button
                  type="button"
                  className="btn rosa chico"
                  disabled={ocupado || !motivo.trim()}
                  onClick={() =>
                    void correr(async () => {
                      // El rechazo exige el motivo escrito en la guía, igual que en la hoja.
                      await cortex.tables.update(T_GUIAS, x.id, { motivo_rechazo: motivo.trim() });
                      await cortex.tables.action(T_GUIAS, x.id, 'rechazar', {
                        reason: motivo.trim(),
                      });
                    }, `Guía ${x.guia} rechazada.`)
                  }
                >
                  <X size={14} /> Rechazar
                </button>
              </>
            )}
            {puede('aprobar') && (
              <button
                type="button"
                className="btn verde chico"
                disabled={ocupado || faltas(x).length > 0}
                title={faltas(x).length ? `Falta: ${faltas(x).join(', ')}` : undefined}
                onClick={() =>
                  void correr(
                    () => cortex.tables.action(T_GUIAS, x.id, 'aprobar'),
                    `Guía ${x.guia} aprobada.`,
                  )
                }
              >
                <Check size={14} /> Aprobar
              </button>
            )}
          </div>
        )}
        {x.estado === 'Rechazado' && (
          <button
            type="button"
            className="btn chico"
            disabled={ocupado}
            onClick={() =>
              void correr(
                () => cortex.tables.update(T_GUIAS, x.id, { estado: 'Pendiente' }),
                `Guía ${x.guia} vuelve a revisión.`,
              )
            }
          >
            Volver a enviar a revisión
          </button>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Agregar una guía sin salir de la ficha
// ---------------------------------------------------------------------------

function GuiaRapida({
  g,
  clientes,
  tarifas,
  ocupado,
  correr,
  decir,
}: {
  g: Grupo;
  clientes: Cliente[];
  tarifas: Tarifa[];
  ocupado: boolean;
  correr: Correr;
  decir: (t: string, mal?: boolean) => void;
}) {
  const ultimo = g.guias[g.guias.length - 1];
  const [cliente, setCliente] = useState(ultimo?.cliente?.id ?? '');
  const [guia, setGuia] = useState('');
  const [piezas, setPiezas] = useState('');
  const [kilos, setKilos] = useState('');
  const [tarifa, setTarifa] = useState('');
  const [parcial, setParcial] = useState('No');
  const primera = useRef<HTMLInputElement>(null);

  const agregar = async () => {
    if (!cliente) return decir('Elige el cliente de la guía.', true);
    if (!guia.trim()) return decir('Escribe el número de la guía.', true);
    if (!tarifa) return decir('Elige la tarifa: la decide quien registra la guía.', true);
    const repetida = g.guias.some((x) => x.guia === guia.trim() && x.parcial === parcial);
    if (
      repetida &&
      !(await cortex.ui
        .confirm(`La guía ${guia.trim()} ya está en este manifiesto. Agregarla otra vez.`, {
          confirmLabel: 'Agregar',
        })
        .catch(() => true))
    )
      return;
    const t = tarifas.find((z) => z.id === tarifa);
    const ok = await correr(
      () =>
        cortex.tables.insert(T_GUIAS, {
          cliente,
          guia: guia.trim(),
          parciales: parcial,
          piezas: piezas === '' ? '' : Number(piezas.replace(',', '.')),
          kilos: kilos === '' ? '' : Number(kilos.replace(',', '.')),
          tarifa,
          tarifa_usd: t?.usd ?? '',
          manifiesto: g.m.id,
          fecha_traslado: g.m.fechaTraslado || ultimo?.fechaTraslado || hoyIso(),
          origen: 'Nuevo',
          etapa: 'Prefacturada',
        }),
      `Guía ${guia.trim()} agregada.`,
    );
    if (ok) {
      setGuia('');
      setPiezas('');
      setKilos('');
      setParcial('No');
      primera.current?.focus();
    }
  };
  const alEnter = (e: { key: string }) => (e.key === 'Enter' ? void agregar() : undefined);

  return (
    <div className="rapida">
      <span className="rotulo">Agregar guía a este manifiesto</span>
      <div className="linea">
        <select
          className="campo"
          value={cliente}
          onChange={(e) => setCliente(e.target.value)}
          aria-label="Cliente"
        >
          <option value="">Cliente…</option>
          {clientes.map((c) => (
            <option key={c.id} value={c.id}>
              {c.nombre}
            </option>
          ))}
        </select>
        <input
          ref={primera}
          className="campo num"
          placeholder="Número de guía"
          value={guia}
          onChange={(e) => setGuia(e.target.value)}
          onKeyDown={alEnter}
          aria-label="Guía"
        />
        <input
          className="campo num"
          placeholder="Piezas"
          inputMode="numeric"
          value={piezas}
          onChange={(e) => setPiezas(e.target.value)}
          onKeyDown={alEnter}
          aria-label="Piezas"
        />
        <input
          className="campo num"
          placeholder="Kilos"
          inputMode="decimal"
          value={kilos}
          onChange={(e) => setKilos(e.target.value)}
          onKeyDown={alEnter}
          aria-label="Kilos"
        />
      </div>
      <div className="pie">
        <div className="segmentos" role="group" aria-label="Tarifa en USD por kilo">
          {tarifas.map((t) => (
            <button
              key={t.id}
              type="button"
              className={`seg num ${tarifa === t.id ? 'on' : ''}`}
              onClick={() => setTarifa(t.id)}
              title={t.nombre}
            >
              {tarifaTxt(t.usd)}
            </button>
          ))}
          <span className="muy-tenue" style={{ alignSelf: 'center', fontSize: 12, marginLeft: 4 }}>
            USD/kg
          </span>
        </div>
        <div className="acciones">
          <div className="segmentos" role="group" aria-label="Parcial">
            {PARCIALES.map((p) => (
              <button
                key={p}
                type="button"
                className={`seg ${parcial === p ? 'on' : ''}`}
                onClick={() => setParcial(p)}
              >
                {p === 'No' ? 'Completa' : p}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="btn tinta"
            onClick={() => void agregar()}
            disabled={ocupado}
          >
            <Plus size={16} /> Agregar
          </button>
        </div>
      </div>
      {kilos && tarifa && (
        <p className="tenue num" style={{ margin: '10px 0 0', fontSize: 12 }}>
          Total de esta guía:{' '}
          {usd(
            Math.round(
              Number(kilos.replace(',', '.')) *
                (tarifas.find((t) => t.id === tarifa)?.usd ?? 0) *
                100,
            ) / 100,
          )}
        </p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Pegar varias guías desde Excel
// ---------------------------------------------------------------------------

function Pegar({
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

// ---------------------------------------------------------------------------
// Manifiesto nuevo
// ---------------------------------------------------------------------------

function NuevoManifiesto({
  cerrar,
  creado,
  decir,
}: {
  cerrar: () => void;
  creado: (id: string) => Promise<void>;
  decir: (t: string, mal?: boolean) => void;
}) {
  const [numero, setNumero] = useState('');
  const [fecha, setFecha] = useState(hoyIso());
  const [ocupado, setOcupado] = useState(false);
  const crear = async () => {
    if (!numero.trim()) return decir('Escribe el número del manifiesto.', true);
    setOcupado(true);
    try {
      const fila = await cortex.tables.insert(T_MANIFIESTOS, {
        nombre: numero.trim(),
        n_manifiesto: numero.trim(),
        fecha_traslado: fecha,
        estado: 'Pendiente',
      });
      decir(`Manifiesto ${numero.trim()} creado.`);
      await creado((fila as { id: string }).id);
    } catch (e) {
      decir(mensaje(e), true);
      setOcupado(false);
    }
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
        style={{ width: 'min(440px, 100%)' }}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Nuevo manifiesto"
      >
        <h2 className="titulo" style={{ fontSize: 22, margin: '0 0 14px' }}>
          Nuevo manifiesto
        </h2>
        <label>
          <span className="rotulo">N° de manifiesto</span>
          <input
            className="campo num"
            value={numero}
            onChange={(e) => setNumero(e.target.value)}
            onKeyDown={(e) => (e.key === 'Enter' ? void crear() : undefined)}
          />
        </label>
        <label style={{ display: 'block', marginTop: 10 }}>
          <span className="rotulo">Fecha de traslado</span>
          <input
            className="campo"
            type="date"
            value={fecha}
            onChange={(e) => setFecha(e.target.value)}
          />
        </label>
        <div className="pie">
          <span />
          <div className="acciones">
            <button type="button" className="btn plano" onClick={cerrar}>
              Cancelar
            </button>
            <button
              type="button"
              className="btn tinta"
              onClick={() => void crear()}
              disabled={ocupado}
            >
              Crear y abrir
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
