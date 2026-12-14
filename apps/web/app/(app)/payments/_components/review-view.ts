/** Un hallazgo del revisor contable, listo para pintar (sin tocar agent-tools en el navegador). */
export interface ReviewFindingView {
  key: string;
  severity: 'alta' | 'media' | 'baja';
  title: string;
  detail: string;
  amount: string | null;
  suggestion: string;
  /** Enlace al chat con la frase lista para arreglarlo, si la regla trae una. */
  fixHref: string | null;
}
