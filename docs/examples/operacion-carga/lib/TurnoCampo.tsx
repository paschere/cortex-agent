import { useEffect, useState } from 'react';
import { cortex } from '@cortex/app-sdk';
import { LogIn, LogOut, TriangleAlert } from 'lucide-react';
import { useCarga, RESPALDO_VIVO_MS } from './datos';
import { useAhora } from './documental';
import { esEncolado } from './enVivo';
import { fechaCorta, hhmm, minTxt } from './formato';
import { agregarPendiente, usePendientes } from './SinSenal';
import { T_TURNOS, aTurno, marcarEntrada, marcarSalida, olvidado } from './turnos';
import { Boton, ErrorCaja, avisar, confirmar, useOperacion } from './ui';

const zonaDe = async () => {
  const u = await cortex.location.current().catch(() => null);
  return u ? (u.zone ?? (u.inside === false ? 'Fuera de las zonas' : '')) : '';
};

/** Entrada y salida del turno. Si la tabla todavía no existe o el rol no la ve, no muestra nada. */
export function TurnoCampo({ miId, ocupadoEn }: { miId: string; ocupadoEn?: string }) {
  const ahora = useAhora(20_000);
  const op = useOperacion();
  const { data, refresh } = useCarga(
    async () => cortex.tables.query(T_TURNOS, { order: { field: 'created_at', dir: 'desc' }, limit: 10 }).then((r) => r.rows.map(aTurno).filter((t) => !miId || !t.personaId || t.personaId === miId)).catch(() => null),
    [miId],
    RESPALDO_VIVO_MS,
    [T_TURNOS],
  );
  const pend = usePendientes(T_TURNOS);
  const [local, setLocal] = useState<'entro' | 'salio' | null>(null);
  // Cuando lo guardado sin señal ya se envió, manda lo que diga el servidor.
  useEffect(() => {
    if (!pend.length) {
      setLocal(null);
      void refresh();
    }
  }, [pend.length, refresh]);
  if (!data) return null;
  const viejo = data.find((t) => olvidado(t, ahora));
  const abierto = local === 'salio' ? undefined : data.find((t) => t.estado === 'En turno' && !olvidado(t, ahora));
  const dentro = !!abierto || local === 'entro';

  const marcar = async (sale: boolean) => {
    if (sale && !(await confirmar(ocupadoEn ? `Todavía tienes abierto el vuelo ${ocupadoEn}. ¿Salir del turno de todas formas?` : '¿Terminar tu turno ahora?', 'Salir del turno'))) return;
    await op.correr(async () => {
      const zona = await zonaDe();
      const r = sale ? await marcarSalida((abierto as { id: string }).id, zona) : await marcarEntrada(zona, miId);
      if (esEncolado(r)) {
        setLocal(sale ? 'salio' : 'entro');
        agregarPendiente({ localId: r.localId, tabla: T_TURNOS, clave: miId, titulo: sale ? 'Salida del turno' : 'Entrada al turno' });
      }
      avisar(sale ? 'Turno terminado. Que descanses.' : '¡Listo! Ya estás en turno.');
    });
    await refresh();
  };

  return (
    <section className={`cp-turno ${dentro ? 'dentro' : ''}`} aria-label="Mi turno">
      {viejo ? (
        <p className="cp-olvido">
          <TriangleAlert size={18} aria-hidden="true" /> No marcaste la salida del {fechaCorta(viejo.fecha)}. Dile a tu supervisor a qué hora saliste.
        </p>
      ) : null}
      {dentro ? (
        <div className="cp-turno-f">
          <span className="cm-tx">
            <b>En turno</b>
            <span>{abierto?.entrada ? `Desde las ${hhmm(new Date(abierto.entrada).toISOString())} · ${minTxt((ahora - abierto.entrada) / 60_000)}` : 'La entrada se envía apenas haya señal'}</span>
          </span>
          {abierto ? <Boton disabled={op.ocupado} onClick={() => void marcar(true)} icono={<LogOut size={18} />}>Salir</Boton> : null}
        </div>
      ) : (
        <>
          <span className="cm-tx"><b>No has entrado a turno</b><span>Márcalo al llegar: con eso se pagan tus horas.</span></span>
          <Boton grande tono="primario" disabled={op.ocupado} onClick={() => void marcar(false)} icono={<LogIn size={24} />}>{op.ocupado ? 'Marcando…' : 'Entrar a turno'}</Boton>
        </>
      )}
      {op.error ? <ErrorCaja mensaje={op.error} /> : null}
    </section>
  );
}
