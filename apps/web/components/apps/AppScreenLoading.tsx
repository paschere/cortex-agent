'use client';

import { AppRunner, type AppShell } from '@/components/apps/AppRunner';
import { ScreenSkeleton } from '@/components/apps/AppSkeleton';
import { useShellMemory } from '@/components/apps/CodeFrameHost';
import { ViewBrandProvider } from '@/components/views/blocks/brand';
import { screenOfPath } from '@/lib/apps/local-nav';
import { usePathname } from 'next/navigation';

/**
 * Mientras llega una pantalla: si ya se estaba dentro de la app, el menú sigue en su sitio con la
 * pantalla nueva marcada y solo el contenido muestra su forma. Al entrar desde afuera todavía no
 * hay menú que conservar: el esqueleto de siempre.
 */
export function AppScreenLoading() {
  const shell = useShellMemory()?.current as AppShell | null | undefined;
  const pathname = usePathname();
  const slug = shell ? screenOfPath(shell.base, pathname) : null;
  if (!shell || !slug)
    return (
      <div className="mx-auto max-w-3xl pt-4">
        <ScreenSkeleton />
      </div>
    );
  return (
    <ViewBrandProvider brand={shell.brand}>
      <AppRunner
        {...shell.props}
        current={slug}
        title={shell.props.screens.find((s) => s.slug === slug)?.title ?? ''}
        pending
        screenContent={<ScreenSkeleton />}
      />
    </ViewBrandProvider>
  );
}
