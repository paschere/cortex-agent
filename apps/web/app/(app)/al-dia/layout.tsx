import { ModuleGate } from '@/lib/modules/page';
import type { ReactNode } from 'react';

/** /al-dia es de Finanzas (0186): apagado el módulo, la pantalla de módulo apagado. */
export default function CatchupLayout({ children }: { children: ReactNode }) {
  return <ModuleGate module="finance">{children}</ModuleGate>;
}
