/**
 * El ejemplo de plugin: el punto de partida de «Sube tu propio plugin» y el
 * modelo de forma que lee `plugins.draft`. Un solo ejemplo para los dos, así
 * lo que Cortex escribe se parece a lo que una persona ve.
 */
export const PLUGIN_EXAMPLE = {
  slug: 'mi_plugin',
  name: 'Precios de la competencia',
  tagline: 'Compara tus precios con los que se ven publicados en internet.',
  area: 'Mercado',
  author: 'Tu empresa',
  instructions:
    'Cuando compares precios, di siempre de dónde sale cada precio y su fecha. No inventes precios: si no aparece, dilo.',
  recipes: [
    {
      key: 'comparar',
      title: 'Comparar un producto',
      description: 'Busca el producto en internet y lo compara con tu precio.',
      instruction:
        'Busca «{{producto}}» en tiendas colombianas con web.search. Haz una tabla de tienda · precio · enlace, y compárala con nuestro precio de {{precio}}. Cierra con si estamos caros, en el rango o baratos.',
      params: [
        { key: 'producto', label: 'Producto', placeholder: 'taladro percutor 650W' },
        { key: 'precio', label: 'Tu precio', placeholder: '$ 289.000' },
      ],
      tools: ['web.search', 'web.scrape'],
    },
  ],
  routines: [] as unknown[],
};
