import { useSyncExternalStore } from 'react';

/** ¿Cortex está en oscuro? El marco lo escribe en `data-theme` y lo cambia sin recargar la pantalla. */
const leer = () => document.documentElement.dataset.theme === 'dark';
const suscribir = (avisar: () => void) => {
  const o = new MutationObserver(avisar);
  o.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  return () => o.disconnect();
};

export function useOscuro(): boolean {
  return useSyncExternalStore(suscribir, leer, () => false);
}
