'use client';

import { useEffect } from 'react';

/** Marca en este navegador que la persona ya vio su día (paso 3 del primer día). */
export function MarkMyDaySeen({ cookie }: { cookie: string }) {
  useEffect(() => {
    try {
      document.cookie = `${cookie}=1; path=/; max-age=31536000; samesite=lax`;
    } catch {
      /* sin cookies, el paso sigue abierto: no es grave */
    }
  }, [cookie]);
  return null;
}
