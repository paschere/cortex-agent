'use client';

import { DuplicatesPanel } from '@/app/(app)/payments/_components/DuplicatesPanel';
import { Fold } from '@/app/(app)/payments/_components/Fold';
import { ReviewPanel } from '@/app/(app)/payments/_components/ReviewPanel';
import type { DuplicateView } from '@/app/(app)/payments/_components/duplicates-view';
import type { ReviewFindingView } from '@/app/(app)/payments/_components/review-view';
import { CarteraScreen } from '@/components/cartera/CarteraScreen';
import { PageHeader } from '@/components/ui/page-header';
import type { CarteraModel } from '@cortex/agent-tools/src/payments/cartera';
import { Banknote, Sparkles } from 'lucide-react';
import { useEffect, useState } from 'react';

const FINDINGS: ReviewFindingView[] = [
  {
    key: 'balance:siigo:f-9001',
    severity: 'alta',
    title: 'FV-2-311 tiene un saldo mayor que su total',
    detail:
      'Total $ 4.760.000 y saldo $ 5.950.000. Un saldo no puede pasar del valor de la factura.',
    amount: '$ 5.950.000',
    suggestion: 'Revisa en Siigo las notas y abonos aplicados a esta factura.',
    fixHref: '/chat',
  },
  {
    key: 'gap:siigo:FV-2:104-106',
    severity: 'media',
    title: 'Faltan FV-2-104 a FV-2-106',
    detail: 'En la serie FV-2 hay 3 números que no llegaron entre FV-2-103 y FV-2-107.',
    amount: null,
    suggestion: 'Confirma en Siigo si se eliminaron o si están en borrador.',
    fixHref: '/chat',
  },
  {
    key: 'no-nit:ferreteria la 14',
    severity: 'media',
    title: 'Ferretería La 14 no tiene NIT',
    detail: '4 facturas por $ 12.480.000 a un tercero sin identificación.',
    amount: '$ 12.480.000',
    suggestion: 'Completa el NIT del cliente en Siigo; sin él no se cruza con el banco.',
    fixHref: null,
  },
];

const DUPLICATES: DuplicateView[] = [
  {
    id: 'd1',
    domain: 'invoice',
    what: 'Factura',
    reason: 'Los números se confunden entre sí y son del mismo tercero.',
    autoMerged: false,
    amountsDiffer: true,
    left: {
      origin: 'Siigo',
      number: 'FV-1-68',
      party: 'Coltrans S.A.S.',
      taxId: '900123456',
      amount: '$48.215.000 COP',
      date: '3 nov 2026',
    },
    right: {
      origin: 'Documento leído',
      number: 'FV-16-8',
      party: 'COLTRANS SAS',
      taxId: '900123456',
      amount: '$12.900.000 COP',
      date: '5 nov 2026',
    },
  },
  {
    id: 'd2',
    domain: 'invoice',
    what: 'Factura',
    reason: 'Mismo número, pero a una de las dos le falta el NIT para confirmarlo.',
    autoMerged: true,
    amountsDiffer: false,
    left: {
      origin: 'Siigo',
      number: 'FV-2-1001',
      party: 'Nexa Logística S.A.S.',
      taxId: '901555222',
      amount: '$7.140.000 COP',
      date: '12 nov 2026',
    },
    right: {
      origin: 'Alegra',
      number: 'FV2-1001',
      party: 'Nexa Logistica',
      taxId: null,
      amount: '$7.140.000 COP',
      date: '12 nov 2026',
    },
  },
  {
    id: 'd3',
    domain: 'movement',
    what: 'Movimiento',
    reason:
      'Hay más de un movimiento con el mismo valor y la misma fecha en otra fuente: Cortex no eligió ninguno.',
    autoMerged: false,
    amountsDiffer: false,
    left: {
      origin: 'Extracto del banco',
      number: null,
      party: 'PAGO PSE TRANSPORTES ANDINOS',
      taxId: null,
      amount: '$3.500.000 COP',
      date: '9 dic 2026',
    },
    right: {
      origin: 'Programa contable',
      number: null,
      party: 'Transportes Andinos Ltda',
      taxId: '800777111',
      amount: '$3.500.000 COP',
      date: '10 dic 2026',
    },
  },
];

/** Cartera con datos inventados. Emparejar contesta en pantalla sin tocar ninguna base. */
export function CarteraShowcase({
  dark,
  plazo,
  model,
}: {
  dark: boolean;
  plazo: number | null;
  model: CarteraModel;
}) {
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  }, [dark]);
  const modo = dark ? '&modo=oscuro' : '';
  const [duplicates, setDuplicates] = useState(DUPLICATES);
  const [findings, setFindings] = useState(FINDINGS);
  return (
    <div className="cortex-workspace min-h-screen bg-canvas">
      <div className="mx-auto max-w-[1320px] space-y-6 px-4 py-6 sm:px-6 sm:py-8">
        <PageHeader
          title="Cartera y pagos"
          subtitle="Quién te debe, cuánto está vencido y qué se espera cobrar. Los saldos son los de tu programa contable."
          icon={<Banknote className="h-5 w-5" aria-hidden />}
          actions={
            <span className="inline-flex min-h-11 items-center gap-2 rounded-pill bg-primary px-5 text-sm font-bold text-white">
              <Sparkles className="h-4 w-4" aria-hidden />
              Pregúntale a Cortex sobre la cartera
            </span>
          }
        />
        <CarteraScreen
          model={model}
          plazo={plazo ?? 30}
          savedTerm={30}
          plazoBase={`/v/cartera-showcase${modo ? `?${modo.replace(/^&/, '')}` : ''}`}
          askHref="/chat"
          actions={{
            setTerm: async () => {
              await new Promise((r) => setTimeout(r, 300));
              return { ok: true };
            },
            match: async () => {
              await new Promise((r) => setTimeout(r, 300));
              return { ok: true, note: '(escaparate) Atado a la factura bajo tu nombre.' };
            },
          }}
        />
        <Fold
          id="duplicados"
          title="Posibles duplicados entre fuentes"
          hint="La misma factura o el mismo pago que llegó por dos fuentes y Cortex no pudo confirmar solo."
          badge={duplicates.length > 0 ? `${duplicates.length} por revisar` : 'Ninguno'}
          badgeTone={duplicates.length > 0 ? 'amber' : 'emerald'}
        >
          <DuplicatesPanel
            items={duplicates}
            canDecide
            actions={{
              decide: async ({ id, decision }) => {
                await new Promise((r) => setTimeout(r, 300));
                setDuplicates((list) => list.filter((d) => d.id !== id));
                return {
                  ok: true,
                  note:
                    decision === 'same'
                      ? '(escaparate) Listo: cuentan una sola vez.'
                      : '(escaparate) Listo: son dos y cuentan las dos.',
                };
              },
              rescan: async () => {
                await new Promise((r) => setTimeout(r, 300));
                return { ok: true, note: '(escaparate) Nada nuevo por revisar.' };
              },
            }}
          />
        </Fold>
        <Fold
          id="revision"
          title="Revisión contable"
          hint="Saltos de consecutivo, terceros sin NIT, plata sin factura, saldos que no pueden ser: lo que Cortex encontró hoy."
          badge={findings.length > 0 ? `${findings.length} por revisar` : 'Todo en orden'}
          badgeTone={
            findings.some((f) => f.severity === 'alta')
              ? 'rose'
              : findings.length
                ? 'amber'
                : 'emerald'
          }
        >
          <ReviewPanel
            items={findings}
            total={findings.length}
            dismissed={2}
            partial={false}
            canDecide
            dismiss={async ({ key }) => {
              await new Promise((r) => setTimeout(r, 300));
              setFindings((list) => list.filter((f) => f.key !== key));
              return { ok: true, note: '(escaparate) Listo: no vuelve a salir.' };
            }}
          />
        </Fold>
      </div>
    </div>
  );
}
