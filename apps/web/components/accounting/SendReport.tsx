'use client';

import { sendAccountingReport } from '@/app/(app)/reports/accounting-actions';
import { clsx } from 'clsx';
import { CalendarClock, Send } from 'lucide-react';
import Link from 'next/link';
import { useState, useTransition } from 'react';
import { REPORT_IDS, REPORT_INFO, type ReportId, parseRecipients } from './report-links';

/**
 * «Envíaselo al contador»: correo(s), qué reporte y una nota. Manda el PDF
 * adjunto con las cifras de este momento. «Cada mes» lleva al chat con el
 * pedido ya escrito, porque una rutina la crea Cortex y la confirma la persona.
 */
export function SendReport({ chatHref }: { chatHref: string }) {
  const [to, setTo] = useState('');
  const [report, setReport] = useState<ReportId>('paquete');
  const [note, setNote] = useState('');
  const [pending, start] = useTransition();
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const { emails, bad } = parseRecipients(to);
  const ready = emails.length > 0 && bad.length === 0;
  const monthly = `${chatHref}${chatHref.includes('?') ? '&' : '?'}prompt=${encodeURIComponent(
    `Programa el envío de ${REPORT_INFO[report].title.toLowerCase()} en PDF el día 1 de cada mes a ${emails.join(', ') || '(escribe aquí el correo)'}.`,
  )}`;
  const field =
    'w-full rounded-[12px] border-0 bg-white/10 px-3.5 py-2.5 text-sm text-white outline-none transition-shadow placeholder:text-white/40 focus:shadow-[0_0_0_1.5px_rgb(255_255_255)] disabled:opacity-50';

  return (
    <form
      className="flex flex-col gap-2.5"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ready) return;
        setResult(null);
        start(async () => {
          const out = await sendAccountingReport({ report, to, note });
          setResult(out);
          if (out.ok) setNote('');
        });
      }}
    >
      <label className="text-xs font-semibold text-white/70" htmlFor="report-to">
        Enviar por correo
      </label>
      <input
        id="report-to"
        className={field}
        type="text"
        inputMode="email"
        autoComplete="off"
        spellCheck={false}
        placeholder="contador@empresa.com, socio@empresa.com"
        value={to}
        disabled={pending}
        onChange={(e) => setTo(e.target.value)}
      />
      <div className="grid gap-2.5 sm:grid-cols-[minmax(0,11rem)_minmax(0,1fr)]">
        <select
          aria-label="Qué reporte"
          className={clsx(field, '[&>option]:text-neutral-950')}
          value={report}
          disabled={pending}
          onChange={(e) => setReport(e.target.value as ReportId)}
        >
          {REPORT_IDS.map((id) => (
            <option key={id} value={id}>
              {REPORT_INFO[id].title}
            </option>
          ))}
        </select>
        <input
          aria-label="Nota para quien lo recibe"
          className={field}
          type="text"
          maxLength={600}
          placeholder="Nota (opcional)"
          value={note}
          disabled={pending}
          onChange={(e) => setNote(e.target.value)}
        />
      </div>
      {bad.length > 0 && (
        <p className="text-xs text-rose-300">Revisa este correo: {bad.join(', ')}</p>
      )}
      <div className="flex flex-wrap items-center gap-2 pt-1">
        <button
          type="submit"
          disabled={!ready || pending}
          className="inline-flex min-h-10 items-center gap-1.5 rounded-pill bg-white px-4 text-sm font-semibold text-neutral-950 transition-transform duration-150 hover:-translate-y-px active:scale-[0.97] disabled:opacity-40 disabled:hover:translate-y-0 motion-reduce:transition-none"
        >
          <Send className="h-4 w-4" aria-hidden />
          {pending ? 'Enviando…' : 'Enviar PDF'}
        </button>
        <Link
          href={monthly}
          className="inline-flex min-h-10 items-center gap-1.5 rounded-pill bg-white/10 px-4 text-sm font-semibold text-white transition-colors hover:bg-white/15"
        >
          <CalendarClock className="h-4 w-4" aria-hidden /> Cada mes
        </Link>
      </div>
      {result && (
        <output
          className={clsx(
            'rounded-[12px] px-3 py-2 text-xs leading-snug',
            result.ok ? 'bg-emerald-400/15 text-emerald-200' : 'bg-rose-400/15 text-rose-200',
          )}
        >
          {result.message}
        </output>
      )}
    </form>
  );
}
