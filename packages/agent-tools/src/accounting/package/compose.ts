/**
 * EL PAQUETE CONTABLE: un solo documento con lo que un contador o un socio
 * pide cada mes — cartera, por pagar, resultados, lo que falta por facturar y
 * lo que hay que revisar. Aquí sólo se ARMA el texto a partir de secciones ya
 * leídas; cada sección puede faltar (no se pudo leer) y el paquete lo dice en
 * vez de salir incompleto en silencio. Puro.
 */

export interface PackageSection {
  title: string;
  /** Markdown listo. null = no se pudo leer. */
  body: string | null;
  /** Por qué no se pudo leer, en una frase. */
  error?: string | null;
}

export interface PackageInput {
  company: string;
  /** «diciembre de 2026». */
  periodLabel: string;
  today: string;
  sections: PackageSection[];
}

export interface AccountingPackage {
  title: string;
  markdown: string;
  /** Secciones que no se pudieron leer: quien envía debe saberlo antes de mandar. */
  missing: string[];
}

export function composePackage(input: PackageInput): AccountingPackage {
  const title = `Paquete contable · ${input.company} · ${input.periodLabel}`;
  const missing = input.sections.filter((s) => s.body === null).map((s) => s.title);
  const out: string[] = [`# ${title}`, `Corte al ${input.today}. Cifras completas en pesos.`];
  if (missing.length)
    out.push(
      `> **Incompleto:** no se pudo leer ${missing.length === 1 ? 'la sección' : 'las secciones'} ${missing.map((m) => `«${m}»`).join(', ')}. Revísalo antes de enviarlo.`,
    );
  for (const s of input.sections) {
    out.push('', `## ${s.title}`);
    out.push(s.body ?? `_No se pudo leer${s.error ? `: ${s.error}` : '.'}_`);
  }
  out.push(
    '',
    '_Generado por Cortex con lo sincronizado del programa contable, el banco y lo registrado en la empresa. Los saldos mandan los del programa contable._',
  );
  return { title, markdown: out.join('\n'), missing };
}

/** Una tabla markdown sencilla. */
export function table(head: string[], rows: string[][]): string {
  if (!rows.length) return '_Sin datos._';
  return [
    `| ${head.join(' | ')} |`,
    `| ${head.map(() => '---').join(' | ')} |`,
    ...rows.map((r) => `| ${r.join(' | ')} |`),
  ].join('\n');
}
