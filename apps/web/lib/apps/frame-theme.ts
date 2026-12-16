/**
 * EL TEMA DE CORTEX DENTRO DE UNA PANTALLA CON CÓDIGO.
 *
 * El marco tiene origen nulo y Chrome no le pasa el `color-scheme` del iframe que lo contiene:
 * ahí dentro `prefers-color-scheme` es el del computador, no lo que la persona eligió en Cortex.
 * Por eso el host se lo dice: al nacer, en el nombre del iframe (`cortex-tema:dark`); después, con
 * `{ cortex: 1, event: 'theme', theme }`, sin recargar la pantalla.
 *
 * `FRAME_THEME_SCRIPT` corre en el marco antes que la pantalla y hace que valgan las dos formas de
 * escribir un tema, sin volver a compilar nada: `data-theme` en <html>, y las reglas
 * `@media (prefers-color-scheme: …)` y `matchMedia`, que pasan a seguir a Cortex.
 */

export type FrameTheme = 'light' | 'dark';
export const FRAME_THEME_PREFIX = 'cortex-tema:';

/** El tema que de verdad se ve ahora mismo en el host (globals.css lo declara en `color-scheme`). */
export function hostTheme(): FrameTheme {
  if (typeof window === 'undefined') return 'light';
  return getComputedStyle(document.documentElement).colorScheme.includes('dark') ? 'dark' : 'light';
}

/** Avisa cuando cambia el tema del host: la persona lo eligió o lo cambió el sistema. */
export function watchHostTheme(fn: (theme: FrameTheme) => void): () => void {
  const check = () => fn(hostTheme());
  const observer = new MutationObserver(check);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-theme', 'class'],
  });
  const media = window.matchMedia('(prefers-color-scheme: dark)');
  media.addEventListener('change', check);
  check();
  return () => {
    observer.disconnect();
    media.removeEventListener('change', check);
  };
}

/** Sube si cambia el script: su dirección se guarda un año. */
export const FRAME_THEME_VERSION = 1;

export const FRAME_THEME_SCRIPT = `(function () {
  var root = document.documentElement;
  var born = /^${FRAME_THEME_PREFIX}(dark|light)$/.exec(window.name || '');
  if (!born) return; // Abierta suelta: sigue al sistema, como cualquier página.
  var theme = born[1];
  var Q = /\\(\\s*prefers-color-scheme\\s*:\\s*(dark|light)\\s*\\)/gi;
  var has = function (s) { Q.lastIndex = 0; return Q.test(s); };
  var fix = function (s) {
    return s.replace(Q, function (_, k) {
      return k.toLowerCase() === theme ? '(min-width: 0px)' : '(max-width: 0px)';
    });
  };
  var medias = [];
  var seen = [];
  var aware = false; // ¿La pantalla sabe verse en oscuro? Si no, se queda como la dibujaron.
  function walk(rules) {
    for (var i = 0; i < rules.length; i++) {
      var r = rules[i];
      if (r.media && has(r.media.mediaText)) {
        medias.push({ list: r.media, text: r.media.mediaText });
        aware = true;
      }
      if (r.selectorText && r.selectorText.indexOf('data-theme') >= 0) aware = true;
      if (r.cssRules) walk(r.cssRules);
    }
  }
  function scan() {
    for (var i = 0; i < document.styleSheets.length; i++) {
      var s = document.styleSheets[i];
      if (seen.indexOf(s) >= 0) continue;
      seen.push(s);
      try { walk(s.cssRules); } catch (e) {} // Hoja de otro sitio (fuentes): no se puede leer.
    }
  }
  var real = window.matchMedia.bind(window);
  var queries = [];
  window.matchMedia = function (text) {
    if (!has(String(text))) return real(text);
    aware = true;
    var target = new EventTarget();
    var q = {
      media: String(text),
      onchange: null,
      get matches() { return real(fix(this.media)).matches; },
      addEventListener: target.addEventListener.bind(target),
      removeEventListener: target.removeEventListener.bind(target),
      dispatchEvent: target.dispatchEvent.bind(target),
      addListener: function (f) { target.addEventListener('change', f); },
      removeListener: function (f) { target.removeEventListener('change', f); }
    };
    queries.push(q);
    return q;
  };
  function paint() {
    root.setAttribute('data-theme', theme);
    for (var i = 0; i < medias.length; i++) medias[i].list.mediaText = fix(medias[i].text);
    root.style.colorScheme = aware ? theme : 'light';
  }
  function apply(next) {
    if (next !== 'dark' && next !== 'light') return;
    if (next === theme) return;
    theme = next;
    scan();
    paint();
    for (var i = 0; i < queries.length; i++) {
      var ev = new Event('change');
      ev.matches = queries[i].matches;
      ev.media = queries[i].media;
      queries[i].dispatchEvent(ev);
      if (typeof queries[i].onchange === 'function') queries[i].onchange(ev);
    }
  }
  scan();
  paint();
  window.addEventListener('message', function (e) {
    var m = e.data;
    if (e.source === window.parent && m && m.cortex === 1 && m.event === 'theme') apply(m.theme);
  });
  // Estilos que la pantalla agrega al correr.
  new MutationObserver(function () { scan(); paint(); }).observe(document.head, { childList: true });
})();
`;
