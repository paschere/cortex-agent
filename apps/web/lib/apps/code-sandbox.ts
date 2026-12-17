import type { SbState } from '@/lib/apps/code-sandbox-ops';

/**
 * LA COPIA DE PRUEBA EN EL NAVEGADOR de una app con código («Ver como…» → «Datos de prueba»).
 *
 * La primera pantalla que la pide la trae del servidor (`/sdk` → `/sandbox`, con la misma
 * dirección de «Ver como…») y desde ahí TODAS las pantallas de esa app y ese rol comparten
 * una sola copia: lo que el operario toma en «Mi trabajo» aparece tomado en «Eventos».
 * Se guarda en sessionStorage de la pestaña, así que sobrevive a recargar; «Volver a
 * empezar» la borra. Nada sale del navegador: el servidor nunca recibe una escritura.
 */

const STORE_PREFIX = 'cortex-prueba:';

export type SandboxReply = { ok: true; data: unknown } | { ok: false; error: string };

type Listener = (table: string) => void;

export class CodeSandbox {
  private state: SbState | null = null;
  private loading: Promise<SbState> | null = null;
  private listeners = new Set<Listener>();

  constructor(
    private readonly appId: string,
    /** La dirección `/sandbox` de una pantalla, con `?como=…&modo=prueba`. */
    private readonly url: string,
  ) {}

  private storageKey(key: string) {
    return `${STORE_PREFIX}${this.appId}:${key}`;
  }

  private async load(): Promise<SbState> {
    if (this.state) return this.state;
    this.loading ??= (async () => {
      const res = await fetch(this.url, { cache: 'no-store' });
      const json = (await res.json().catch(() => null)) as {
        ok?: boolean;
        data?: SbState;
        error?: string;
      } | null;
      if (!res.ok || !json?.data)
        throw sandboxError(json?.error ?? 'No se pudieron traer los datos de prueba.');
      const fresh = json.data;
      // Si ya había una copia de este rol y estos datos en la pestaña, se sigue con ella.
      let saved: SbState | null = null;
      try {
        const raw = sessionStorage.getItem(this.storageKey(fresh.key));
        saved = raw ? (JSON.parse(raw) as SbState) : null;
      } catch {
        saved = null;
      }
      this.state = saved?.key === fresh.key ? saved : fresh;
      return this.state;
    })();
    try {
      return await this.loading;
    } catch (err) {
      this.loading = null;
      throw err;
    }
  }

  private save() {
    if (!this.state) return;
    try {
      sessionStorage.setItem(this.storageKey(this.state.key), JSON.stringify(this.state));
    } catch {
      // Sin espacio: la copia sigue en memoria mientras la pestaña esté abierta.
    }
  }

  /** Avisa cuando una escritura de la prueba cambia una tabla. */
  onChange(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Corre una operación del SDK; `file` ya viene preparado por el puente. */
  async run(op: string, args: unknown, file?: File): Promise<SandboxReply> {
    try {
      const state = await this.load();
      const stored = file ? await fileRef(file) : undefined;
      // Las operaciones (y las fórmulas) se cargan sólo cuando alguien abre la prueba.
      const { runSandboxOp } = await import('@/lib/apps/code-sandbox-ops');
      const res = runSandboxOp(state, op, args, { file: stored });
      if (res.changed) {
        this.save();
        for (const fn of this.listeners) fn(res.changed);
      }
      return { ok: true, data: res.data };
    } catch (err) {
      if (err instanceof Error && err.name === 'SandboxError')
        return { ok: false, error: err.message };
      return { ok: false, error: 'La prueba no pudo hacer eso. Intenta de nuevo.' };
    }
  }

  /** Una posición dentro de la primera zona de la app: en la prueba siempre «estás en la zona». */
  async position(): Promise<SandboxReply> {
    try {
      const state = await this.load();
      const g = state.geofences[0];
      if (!g) return { ok: true, data: null };
      return {
        ok: true,
        data: { lat: g.lat, lng: g.lng, accuracy: 10, zone: g.name, inside: true },
      };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Sin datos de prueba.' };
    }
  }
}

/** Un archivo de la prueba se guarda como data: (la pantalla vive en un iframe aislado y no ve blob: del padre). */
function fileRef(file: File): Promise<{ url: string; name: string; mime: string; size: number }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      resolve({ url: String(reader.result), name: file.name, mime: file.type, size: file.size });
    reader.onerror = () => reject(sandboxError('No se pudo leer el archivo.'));
    reader.readAsDataURL(file);
  });
}

/** Un error con mensaje para quien prueba (se reconoce por el nombre, sin cargar las operaciones). */
function sandboxError(message: string): Error {
  const err = new Error(message);
  err.name = 'SandboxError';
  return err;
}

const registry = new Map<string, CodeSandbox>();

/** ¿Esta dirección de «Ver como…» es en modo prueba? */
export function isSandboxQuery(como: string): boolean {
  return /(?:^|[?&])modo=prueba(?:&|$)/.test(como);
}

/** La copia de una app para esta dirección de «Ver como…» (una sola por app y rol). */
export function sandboxFor(appId: string, sdkUrl: string, como: string): CodeSandbox | null {
  if (!isSandboxQuery(como)) return null;
  const key = `${appId}\u0000${como}`;
  let box = registry.get(key);
  if (!box) {
    // `/api/apps/<app>/code/<pantalla>/sdk?…` → `/api/apps/<app>/code/<pantalla>/sandbox?…`
    box = new CodeSandbox(appId, sdkUrl.replace(/\/sdk(\?|$)/, '/sandbox$1'));
    registry.set(key, box);
  }
  return box;
}

/** «Volver a empezar»: borra las copias de esta app en la pestaña. */
export function resetSandbox(appId: string): void {
  for (const k of [...registry.keys()]) if (k.startsWith(`${appId}\u0000`)) registry.delete(k);
  try {
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const k = sessionStorage.key(i);
      if (k?.startsWith(`${STORE_PREFIX}${appId}:`)) sessionStorage.removeItem(k);
    }
  } catch {
    // Sin sessionStorage no hay nada guardado que borrar.
  }
}
