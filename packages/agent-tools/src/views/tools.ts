import { ForbiddenError, NotFoundError } from '@cortex/core';
import { z } from 'zod';
import { isCompanyManager } from '../directory/store';
import { registerTool } from '../index';
import { SYNCED_TABLES_NOTE } from '../trackers/origin';
import { PLATFORM_SOURCES, platformSourcesGrammar } from './sources';
import { BLOCK_LABEL, trackersOf, viewSpecSchema } from './spec';
import {
  archiveView,
  createView,
  deleteView,
  listArchivedViews,
  listViews,
  loadViewSources,
  mustGetView,
  publicViewUrl,
  restoreView,
  setViewAccess,
  updateView,
  validateSpec,
  viewSummary,
} from './store';

/**
 * Vistas: pantallas que la empresa se arma hablando (migración 0156).
 *
 * El agente escribe el spec —bloques declarativos sobre las tablas
 * inventadas y, en sólo lectura, sobre las fuentes de la plataforma
 * (`cortex.ventas`, `cortex.pagos`…, ver sources.ts)— y la persona lo ve en
 * /views/<slug>, en Inicio si la fija, o
 * afuera por enlace. Crear y editar no piden confirmación porque cada guardado
 * es una versión y se deshace desde la pantalla. ABRIR LA PUERTA SÍ la pide,
 * siempre, sin mandato ni gracia que valga (mandatory-confirmation.ts): un
 * enlace saca filas de la empresa a quien lo tenga.
 *
 * La contraseña NO pasa por aquí. Lo que entra a una herramienta queda en la
 * auditoría, y una contraseña en un registro deja de serlo. Se pone desde la
 * pantalla de la vista.
 */

export const SPEC_GRAMMAR = `${SYNCED_TABLES_NOTE}
Spec: {version:1, subtitle?, accent?: primary|emerald|amber|sky|rose, blocks:[...]} with 1-24 blocks. Every block has id (short, unique, a-z0-9_-) and width: full|half|third (three thirds or two halves share a row).
Block types (tracker = a table slug from trackers.list OR a built-in platform source id below; field = a field key of that table/source, or label/created_at/updated_at):
- text {markdown}
- metric {title, tracker, aggregate: count|sum|avg|min|max, field? (numeric, required unless count), filters?, format?: number|money|percent, goal? (bar + traffic light), goalDirection?: up|down (up: goal is a floor; down: a ceiling such as returns or overdue days), tone?, caption?, compare?: "previous_period" (with period: day|week|month and dateField: a date field; shows this period vs the previous one with a trend arrow and a sparkline), goodWhen?: up|down (down for returns, overdue days, complaints)}
- table {title, tracker, columns?: [field], filters?, sort?: {field, dir: asc|desc}, limit? (≤200), searchable?}
- sheet {title, tracker, columns?: [≤24 fields in order], frozen?: 0-3 (columns fixed at the left while scrolling sideways, default 1), editable?: [fields editable in the cell with the keyboard: Enter/Tab/arrows/Esc; formulas and fields that come from an integration are read-only], sort?, limit? (≤2000), filters?, group?: {by: a field of this table (usually a relation to the parent, e.g. the manifest of a guide), parentTracker?: the parent table when by is a relation, parentFields?: [≤6 fields of the PARENT shown in the group header, e.g. manifest number, status, extra charge], editableParent?: [≤6 of those parentFields that the person edits inline in the group card (e.g. ["cobro_adicional"]); text/number/money/select/date only, never formulas or integration fields; the app role must edit the parent table], subtotals?: [≤6 numeric/money columns summed in the group header], collapsed?, sortBy?: a parent field, sortDir?}, rules?: [≤8 conditional formats {field, op (same ops as filters), value?, tone: rose|amber|emerald|sky|primary, paint?: cell|row, column?: the column to paint (default: field)}, e.g. field parcial = Sí → rose], totals?: [≤12 {field, op: sum|count|avg}] (footer; default: the sum of every number/money column), addRow? (default true: "Nueva fila"), paste? (default true: Ctrl+V pastes several rows and columns copied from Excel/Sheets, with a preview of what is created/updated and validation; idempotent), pasteKey?: the field that identifies a row so pasting again UPDATES instead of duplicating (e.g. the guide number), window?: {field?: a date field of this table (default: created_at), size?: "30d" (days) or "3m" (months), groups?: N (alternative to size: N groups, e.g. manifests, per block; needs group)} — ONLY the most recent rows are loaded (the query itself is filtered; a group that falls partly inside the window is shown complete so its subtotals are true) and the person loads older blocks with a button; search and column filters look at the WHOLE history on the server; footer totals say they are of the loaded range. ALWAYS propose it (e.g. {field: the date of the operation, size: "30d"}) on a sheet over a table that will grow to thousands of rows (guides, invoices, movements, tickets); omit it for small catalogs (prices, clients), density?: compact|comfortable, actions? (≤6), openRecord?, detailFields?, OPT-IN «notebook» options (omit them and the sheet looks as always): look?: "cuaderno" (cell lines, row numbers, group header as a card-band with serif title, parent-field chips, progress bar, fixed totals on warm paper), group.progress?: {field: the status select, done: [values that count as advanced, e.g. "OK","Enviado a Siigo"], label?: "OK" → "3 de 6 OK"}, addLabel? ("Nueva guía" → ghost row "+ Nueva guía"), decimals?: {kilos: 1} (fixed decimals, es-CO "1.250,0"), bulk?: {floating?: true, noun?: "guías", sum?: [≤4 number/money columns summed over the selected rows], actions?: [ids from actions, in order]} (floating bar when rows are selected: count, sums and the buttons; each button keeps its own confirm/role checks), mobile?: {title, badge?, badgeHide?: ["No"], subtitle?: [≤3], detail?: [≤3 joined with ×], amount, amountSub?, status?, approve?: action id, reject?: action id, rejectReason?: an editable field} (≤640 px: grouped list of cards with big ✓ Aprobar / ✕ Rechazar; all fields must be in columns; needs group), toolbar?: {chip?: {label: "TRM", field, by?: date field → the value of the most recent row}, filters?: [≤5 columns as filter chips]}} — a table worked like a spreadsheet: sticky header, frozen columns, in-cell editing, paste from Excel, per-column filter and sort, conditional colors, footer totals (full pesos; USD fields show 2 decimals), collapsible groups with parent fields and subtotals, CSV/Excel export that keeps the groups, horizontal scroll inside the box; on a phone, tap a cell to edit it in a bottom sheet and the row number opens the record. Use it for manifests with their guides, price lists, inventories, any "I keep this in a spreadsheet" screen. Needs spec.editing: "team" to write. Design variants: grid|airy.
- chart {title, tracker, chart: bar|line|donut|funnel|heatmap, groupBy: field (dates group by bucket: day|week|month; funnel: a select field, one stage per option in order; heatmap: created_at/updated_at, or a date field plus hourField: a time field), aggregate, field?, filters?, limit?, tone?, forecast?: {periods 1-12 default 6, method: trend|average|seasonal} (bar/line over a date groupBy only: projects the next periods with a band)}
- board {title, tracker, groupBy: a select field, cardFields?: [field], filters?}
- form {title, tracker, intro?, fields?: [field keys to ask], submitLabel?, successMessage?, editWindowMinutes?: 0-1440 (minutes the sender can "Corregir" what they sent; default 10, 0 = never), approval?: {field: a select field of the table, pending, approved, rejected (three of its options), notesField?: a text field for the rejection reason} (submissions are born as the pending option; writers see Approve/Reject buttons on tables/cards of the same table; needs spec.editing), steps?: [{title, fields: [field keys]}] (≤10 steps: progress bar, Next/Back, per-step validation, final summary), voice?: off|dictate|conversation (default dictate = a button to dictate the whole record; conversation adds "Llenar hablando": Cortex asks field by field out loud), lines?: {tracker: child table slug, parent: the child's relation field to THIS form's table, item: the child's relation field to the items table, qty: the child's number field, title?, itemLabel?, qtyLabel?, min?, max?: ≤50, decimals?, amount?: the child's calculated field (formula, e.g. cost = quantity × rate) shown on every line and summed at the bottom INSTANTLY, amountLabel?, photo?: the child's file-type field where EACH LINE's photo is saved (a camera button per line), photoRequired?: true = no line without photo (enforced on the server), photoLabel?} (a list of items with quantity, e.g. the equipment USED in an attention: each line is saved as a row of the child table linked to the form's row; required child fields other than parent/item/qty need a default; the line can be edited later — add, remove, change quantity — when the sender corrects it or when the form completes an existing record), moreLines?: [≤2 more lines sections, each its own child table, e.g. materials besides equipment], onRecord?: boolean (the form COMPLETES A RECORD THAT ALREADY EXISTS instead of adding one — start an attention in one form, then close it in this one with its steps and its lines; it is shown inside the detail whose completeWith names this form's id, same table; saves over that row with every rule of the table. To "register right there the equipment used with its quantity" in an attention: create the child table (relation to the attention, relation to the rate table, number quantity, lookup rate, formula cost), add lines with amount to the closing form, mark it onRecord and point the detail's completeWith at it; the starting form can use afterSubmit to open that screen), documentScan?: boolean (a "Tomar foto del documento" button: Cortex reads a waybill/invoice photo and suggests values for the fields, never overwriting what was typed; automatic when the form has 3+ readable fields, false turns it off), documentRows?: {tracker, parent, key, fields, defaults?, title?} (also reads the document's line items, e.g. a manifest's waybills, for review; on submit each becomes a child row), documentFile?: file field (keeps the scanned document on the record)} — adds a row to the table. Only on trackers: platform sources are read-only. Forms keep working without signal: the phone queues the record and sends it when back online.
- gallery {title, tracker, titleField? (default label), subtitleField?, metaFields?: [≤3 fields], badgeField?: a select field (colored tag), imageField?: a text field holding https image URLs, columns?: 2|3|4, sort?, limit? (≤48), filters?, actions?} — cards grid for catalogs, properties, vehicles, patients, courses, suppliers.
- calendar {title, tracker, dateField: a date field, labelField? (default label), colorField?: a select field, timeField?: a time field, mode?: month|agenda|week|day, modes?: [day|week|month] (lets the person switch), days? (agenda: 1-60, default 14), filters?, actions?} — month grid (previous/current/next month navigable), the agenda of the next days, or the week/day agenda sorted by time with colors per status: appointments, deliveries, arrivals, shifts, due dates.
- cards {title, tracker, titleField?, subtitleField?, imageField? (https text or a file field), statusField?: a select field, dataFields?: [≤4 fields], dateField?, chips?: [status|today|week|mine] (today/week need dateField; mine = rows the viewer created), searchable?, groupBy?, sort?, sortOptions?: [≤4 fields], pageSize? (4-48), paging?: more|infinite, limit? (≤200), filters?, actions?} — big cards with quick filter chips, search and sort: "my list" for phones and client portals.
- detail {tracker, title?, titleField?, subtitleField?, statusField?: a select field, completeWith?: id of an onRecord form block of the same table shown under the record to complete/close it, sections?: [{title, fields: [≤12]}] (≤6), gallery?: [file fields], related?: [{id (≤16 chars), title, tracker: another table, field: a field OF THAT table, match?: relation|value, parentField? (a field of this record; required with match value), columns?: [≤4], sort?, limit?, actions?: [row buttons of that table], add?: {label (≤32), screen: an app screen slug with a form on that table, prefill?: {field: fixed value or "{{fila}}" (this record as relation) or "{{campo}}" (a field of this record)}} ("+ Registrar evento" inside the record: opens that form already linked to this record; without prefill it sets field to this record)}] (≤4), actions?: [row buttons], recordEditable?, timeline?: false|{show?: [created|changes|approvals|automations|files], limit?: 5-100}, filters?} — the page of ONE record, hidden until a row of a table/cards/board/calendar block on the same table is opened (or via ?fila=<id>): header with title and status, grouped fields, photos, related records from other tables (match relation: that table's relation field points to this table; match value: both tables share a written value) with their own buttons, and a timeline (who created it, what changed from→to, approvals, automations, uploaded files; only fields the sections show). Only what sections list is shown, also on public links.
- map {title, tracker, locationField: a "location" type field, titleField?, subtitleField?, colorField?: a select field (marker color per status), people?: bool (live team layer: only inside an app with location sharing on, only for roles allowed to view locations, NEVER on a public link), peopleRoles?: [role keys], limit? (≤500), assign?: {assigneeField: text field that stores the person id, nameField?, titleField, descriptionField?, dueField?: date, dueTimeField?: time, priorityField?: select, statusField?: select + pendingValue?, roles?: [role keys], screen?: screen slug the notice opens} (tap a person -> "Asignar tarea" creates a row in the table and notifies them; needs spec.editing), filters?, actions?} — OpenStreetMap map: pins of the table's rows (colored by status, tap for a card that opens the record) and, optionally, the people on shift right now. Use it for deliveries, visits, flights, field teams.
- progress {title, tracker, groupBy?: field, aggregate, field?, target?: number, targets?: [{group: option value, target}], format?, limit? (≤24), tone?, filters?} — progress bars toward a goal: one bar (needs target) or one per group (per-group targets, else the global target, else relative to the largest).
- media {title?, kind: image|embed, url: https URL, alt?, caption?, aspect?: 16:9|4:3|1:1|3:4} — an image, or an embed ONLY from YouTube, Google Maps ("embed a map" URL), Loom, or Google Slides/Docs published to the web. Never other sites.
- links {title?, links: [{label (≤40), href: an internal path like /views/cartera or an https URL, description?, tone?}] (1-8), style?: buttons|cards} — navigation buttons.
- voice {title?, form: id of a form block in this same view, autoStart?: bool} — big hands-free panel for plant/field screens: Cortex asks the form's fields one by one out loud, listens, validates, skips what does not apply, reads the summary and submits on "sí". Best with theme.layout operator.
Record drawer: clicking a row/card/event/pin in table, board, zones, gallery, cards, calendar or map opens (or, if the view has a detail block on the same table, goes to that detail) its record with all fields. Optional per block: openRecord?: false to disable, detailFields?: [≤16 fields] (what the record shows; default: all fields of a custom table inside Cortex, only the block's own fields on a public link), recordEditable?: [fields editable from the record] (custom tables only; needs spec.editing).
View-level: filtersBar?: [{id, label, source: a table/source used by some block, field, kind: select|date_range|search}] (≤6) — controls at the top that filter every block reading that source. pages?: [{id, title, blockIds: [block ids]}] (≤8) — tabs; blocks in no page show on the first one; a block may appear in several pages. theme?: {accent?: tone, density?: comfortable|compact, header?: plain|hero, layout?: dashboard|operator|tv (operator = one-column phone screen for plant workers: form first, big controls, cards; tv = full-screen wall board: big text, dark, clock, rotates by itself between its pages/blocks every tv.rotateSeconds, no forms), tv?: {rotateSeconds? (5-120, default 15), clock?: bool}, style?: clean|bold|dark-panel, cover?: https image URL (hero only)}.
filters: [{field, op, value?}] with op eq|neq|contains|gt|gte|lt|lte|empty|not_empty|before_today|after_today|next_days|last_days (next/last_days take a number of days).
- zones {title, tracker, groupBy: a select field, layout?: [{zone: option value, x 0-11, y 0-11, w 1-12, h 1-6}], cardFields?: [≤2 fields], draggable?, actions?, filters?} — a floor plan: each option is a zone placed on a 12-column grid (dock, stand, bay, room, table…) and each row is a chip inside its zone; without layout the zones auto-place three per row.
Interactive (custom tables only, never platform sources): table {editable?: [field keys editable in place], actions?: [row buttons]}; board {draggable?: true (drag cards between columns to change the select field), actions?}; gallery, cards and calendar {actions?}; any record block {recordEditable?}. Row button: {id, label (≤32), kind: "set_field" (with field + value, e.g. estado=Pagada; select values must be options; requireFields?: [fields that must already have a value, e.g. photo and closing note before "Terminar"]) | "notify" (pings the view owner and admins with the row name) | "assign" ("Asignar a…": pick a person of the app; field = where the person id is stored, nameField?, statusField? + value? set on assigning, roles?: [role keys], screen?: screen the notice opens; only roles allowed to assign tasks, inside an app), confirm?: bool, tone?}. Any editable/draggable/button needs spec.editing: "team" (only the workspace, inside the app) or "public" (also whoever has the link); default "off".
Live: spec.refreshSeconds 0|10|30|60 (default 30). Alerts: spec.alerts: [{id, source: table slug or platform source id, filters?, message?, sound?: bool (default true), desktop?: bool, bell?: bool (bell notification to the view owner when a row arrives through this view's form)}] — fires when a new row matching the filters appears while the view is open.
Put the headline metrics first as thirds, then charts as halves, then the full-width table.
Per-block design (optional on EVERY block, never CSS, omit it to keep the default look): design: {surface?: plain|card|tinted|outline|elevated|hero (hero = brand-colored background with light text: ONLY for the single headline figure), size?: auto|third|half|two-thirds|full (grid width; wins over width), height?: auto|compact|tall, tone?: primary|emerald|amber|sky|rose (the block's accent), emphasis?: normal|quiet|strong, title?: shown|hidden, icon?: an icon name such as BarChart3|DollarSign|Truck, variant?: per block type}. Variants — metric: number|number-sparkline|ring (progress to goal; needs goal)|compare (vs previous period; needs compare)|split (value next to goal or previous); cards: compact|rich (status chips + avatar)|image (photo on top)|row (dense list); table: lined|zebra|minimal; sheet: grid|airy; board: columns|compact; chart: bar|line|area|donut (point charts only); detail: sections|timeline-first; calendar: month|agenda; gallery: grid|masonry; progress: bar|steps|ring; links: buttons|cards|tiles; text: plain|callout|quote. map, form, voice, zones, media take no variant. Good design: one or two strong blocks per screen; metrics on top in one row (thirds); hero only on the main figure; fewer surfaces, not more. To change a block by words ("make that block bigger", "metrics as rings"), update only its design and keep the rest of the spec.
Built-in platform sources (read-only, live company data; money fields are COP only, other currencies go to the *_otra_moneda number field). "Ventas" means cortex.ventas (confirmed sales invoices PLUS the invoices synced from the connected accounting program, field «Origen»; cartera = its saldo/estado); payments/abonos = cortex.pagos (includes the program's cash receipts, each with its invoice number). PERSONAL sources read only the rows of whoever opens the view (their own activations, operations, routines):
${platformSourcesGrammar()}
Feed tables (read-only, PRIVATE to the person who added them): feed.<attachment uuid>.<sheet index from 0> (a fixed Feed capture), feedsrc.<connected source uuid>.<sheet index> (always the latest sync of a connected Feed source; the open view refreshes by itself when the source syncs), feedview.<prepared view uuid>. Fields are the sheet headers without accents in lower_snake_case. Only the owner sees the rows; teammates see a notice on those blocks, and a view using them can never be shared by link. Prefer designing Feed views from /views, which lists the person's Feed tables with their fields.`;

const INTERNAL_SOURCE_IDS = [...PLATFORM_SOURCES.values()]
  .filter((s) => s.sensitivity !== 'shareable')
  .map((s) => s.id)
  .join(', ');

const summarySchema = z.object({
  id: z.string(),
  slug: z.string(),
  name: z.string(),
  description: z.string(),
  version: z.number().int(),
  visibility: z.enum(['workspace', 'link', 'password']),
  pinned: z.boolean(),
  blocks: z.number().int(),
  url: z.string(),
  publicUrl: z.string().nullable(),
  updatedAt: z.string(),
});

const DOOR: Record<'workspace' | 'link' | 'password', string> = {
  workspace: 'sólo el equipo',
  link: 'cualquiera con el enlace',
  password: 'enlace con contraseña',
};

export const viewsList = registerTool({
  id: 'views.list',
  description:
    'List the custom views (screens, dashboards, portals, forms) this workspace built on top of its tables. Use it before creating a view so you do not duplicate one, or when someone asks what dashboards exist. Read-only.',
  inputSchema: z.object({ limit: z.number().int().min(1).max(60).default(30) }),
  outputSchema: z.object({
    views: z.array(summarySchema),
    total: z.number().int(),
    markdown: z.string(),
  }),
  rateLimit: { perMinute: 40 },
  handler: async (input, ctx) => {
    const views = (await listViews(ctx.db, input.limit ?? 30)).map(viewSummary);
    const markdown = views.length
      ? views
          .map(
            (v) =>
              `- **[${v.name}](${v.url})** (\`${v.slug}\`) — ${v.blocks} bloques, ${DOOR[v.visibility]}${v.pinned ? ', fijada en Inicio' : ''}.`,
          )
          .join('\n')
      : 'Todavía no hay vistas. Se crean con views.create sobre las tablas de trackers.list.';
    return { views, total: views.length, markdown };
  },
});

export const viewsGet = registerTool({
  id: 'views.get',
  description:
    'Read one custom view including its full spec, so you can change it with views.update. Identify it by slug or id. Read-only.',
  inputSchema: z.object({
    view: z.string().trim().min(1).max(80).describe('Slug or id of the view.'),
  }),
  outputSchema: z.object({ view: summarySchema, spec: viewSpecSchema, markdown: z.string() }),
  rateLimit: { perMinute: 40 },
  handler: async (input, ctx) => {
    const view = await mustGetView(ctx.db, input.view);
    const summary = viewSummary(view);
    const blocks = view.spec.blocks
      .map((b) => `${BLOCK_LABEL[b.type]}${'title' in b ? ` «${b.title}»` : ''} (${b.id})`)
      .join(', ');
    return {
      view: summary,
      spec: view.spec,
      markdown: `Vista **[${view.name}](${summary.url})**, versión ${view.version}. Bloques: ${blocks}.`,
    };
  },
});

/**
 * Chequeo de una vista recién guardada: ¿alguna fuente que usan sus bloques no
 * trae ni una fila? Un tablero con bloques vacíos se ve «roto» y la persona
 * cree que el sistema falló. Devuelve la advertencia para el modelo (vacío si
 * todo trae datos). Nunca lanza: es una ayuda, no una condición para guardar.
 */
export async function emptySourceWarning(
  db: Parameters<typeof loadViewSources>[0],
  spec: Parameters<typeof loadViewSources>[1],
  viewerId: string | null,
): Promise<string> {
  try {
    const sources = await loadViewSources(db, spec, { viewerId: viewerId ?? undefined });
    const lines: string[] = [];
    for (const [id, src] of sources) {
      if (src.rows.length > 0 || src.blocked) continue;
      const blocks = spec.blocks
        .filter((b) => 'tracker' in b && (b as { tracker?: string }).tracker === id)
        .map((b) => b.id);
      if (blocks.length)
        lines.push(`«${id}» no tiene ninguna fila (bloques: ${blocks.join(', ')})`);
    }
    if (!lines.length) return '';
    return `\n\nATENCIÓN, bloques vacíos: ${lines.join('; ')}. No entregues este tablero como terminado ni digas que funciona: dile a la persona que esos bloques salen vacíos y por qué, o cambia a una fuente que sí tenga datos (si hay un programa contable conectado, cortex.ventas ya incluye sus facturas y cortex.pagos sus recibos; si no, mira las tablas sincronizadas con trackers.list). Nunca copies a mano datos del programa contable a una tabla nueva.`;
  } catch {
    return '';
  }
}

export const viewsCreate = registerTool({
  id: 'views.create',
  description: `Create a custom view: a screen, dashboard, client portal or intake form built from this workspace's tables (trackers) and/or the platform's own data (sales invoices, payments, clients, deadlines, goals… listed below as cortex.* sources). Use it when someone asks for a dashboard, panel, tablero, portal, interface or form over data they keep in a table or that Cortex already holds. Call trackers.list first to know the table slugs and field keys; prefer a cortex.* source over copying platform data into a table, and NEVER rebuild accounting-program data (Siigo/Alegra/QuickBooks invoices, receipts) by hand into a new table: with a program connected, cortex.ventas already includes its invoices (field «Origen») and cortex.pagos its receipts — and also the rows of any sheet or table declared as an accounting source (accounting.sources_define: «Origen» = «Hoja: …», cortex.por_pagar uses «Fuente»), without duplicates, so a block can filter or group by origin and a dashboard should say which origins its totals come from —, so «ventas por mes / por cliente / abonos con su factura» are blocks over those sources; the rest of the program is synced too as tables named <program>_<thing> (siigo_compras, siigo_pagos_proveedores, siigo_movimientos_contables with account/third party/cost center, siigo_cotizaciones, siigo_existencias per warehouse, siigo_estados_financieros month by month, siigo_costo_nomina by month/area/concept, and the small catalogs siigo_centros_costo, siigo_impuestos, siigo_formas_pago, siigo_bodegas, siigo_tipos_documento, siigo_vendedores, siigo_cuentas_por_pagar (official payables with due dates), siigo_saldos_terceros (trial balance by third party per month), siigo_precios_productos (price per list), siigo_listas_precios, siigo_grupos_inventario, siigo_activos_fijos, siigo_ciudades; invoices and credit notes also carry factura_electronica (DIAN status), cufe, mensaje_dian and a pdf download link; suppliers are in the customers table with Relación = Proveedor; what is owed to suppliers is cortex.por_pagar): build dashboards, charts and rules over THOSE tables, not over live queries; pick the source that HAS rows (the result warns when a block's source is empty) and never hand over a dashboard with empty blocks without saying so; if the data exists nowhere yet, create a table with trackers.define first. The view opens at /views/<slug>. It stays internal to the team until someone shares it (views.share).
${SPEC_GRAMMAR}`,
  inputSchema: z.object({
    name: z.string().trim().min(1).max(80).describe('What people call the view.'),
    description: z
      .string()
      .trim()
      .max(500)
      .default('')
      .describe('One line on what the view is for.'),
    spec: viewSpecSchema,
    pinned: z.boolean().default(false).describe('Show it on the home dashboard.'),
  }),
  outputSchema: z.object({ view: summarySchema, markdown: z.string() }),
  rateLimit: { perMinute: 10 },
  handler: async (input, ctx) => {
    const spec = await validateSpec(ctx.db, input.spec, { viewerId: ctx.userId });
    let view = await createView(ctx.db, {
      name: input.name,
      description: input.description,
      spec,
      userId: ctx.userId,
      prompt: 'Creada desde el chat',
    });
    if (input.pinned)
      view = await setViewAccess(ctx.db, view.id, { pinned: true, userId: ctx.userId });
    const summary = viewSummary(view);
    const empty = await emptySourceWarning(ctx.db, spec, ctx.userId);
    return {
      view: summary,
      markdown: `Vista **[${view.name}](${summary.url})** creada con ${spec.blocks.length} bloques. Por ahora la ve sólo el equipo; desde la vista se puede compartir por enlace o con contraseña, y editar escribiendo lo que quieras cambiar.${empty}`,
    };
  },
});

export const viewsUpdate = registerTool({
  id: 'views.update',
  description: `Change an existing custom view: its name, description, blocks, or whether it is pinned on the home dashboard. Read it with views.get first and send the WHOLE new spec (not a diff). Every save is a new version the person can undo from the view.
${SPEC_GRAMMAR}`,
  inputSchema: z.object({
    view: z.string().trim().min(1).max(80).describe('Slug or id of the view.'),
    name: z.string().trim().min(1).max(80).optional(),
    description: z.string().trim().max(500).optional(),
    spec: viewSpecSchema.optional(),
    pinned: z.boolean().optional(),
    change: z
      .string()
      .trim()
      .max(300)
      .optional()
      .describe('One line describing the change, shown in the history.'),
  }),
  outputSchema: z.object({ view: summarySchema, markdown: z.string() }),
  rateLimit: { perMinute: 20 },
  handler: async (input, ctx) => {
    const current = await mustGetView(ctx.db, input.view);
    let view = current;
    if (input.spec || input.name || input.description !== undefined) {
      const spec = input.spec
        ? await validateSpec(ctx.db, input.spec, {
            viewerId: ctx.userId,
            keep: trackersOf(current.spec),
          })
        : undefined;
      view = await updateView(ctx.db, current.id, {
        name: input.name,
        description: input.description,
        spec,
        userId: ctx.userId,
        prompt: input.change ?? 'Editada desde el chat',
      });
    }
    if (input.pinned !== undefined && input.pinned !== view.pinned)
      view = await setViewAccess(ctx.db, view.id, { pinned: input.pinned, userId: ctx.userId });
    const summary = viewSummary(view);
    const empty = input.spec ? await emptySourceWarning(ctx.db, view.spec, ctx.userId) : '';
    return {
      view: summary,
      markdown: `Vista **[${view.name}](${summary.url})** actualizada (versión ${view.version}).${view.pinned ? ' Está fijada en Inicio.' : ''}${empty}`,
    };
  },
});

export const viewsShare = registerTool({
  id: 'views.share',
  description: `Open or close the outside door of a custom view. visibility "link" gives a public URL anyone with it can open without an account (optionally expiring after N days); "workspace" closes it again and kills the old link. Password protection cannot be set from chat: tell the person to set it from the view screen (Compartir). A view that uses an INTERNAL or PERSONAL platform source (${INTERNAL_SOURCE_IDS}) or any Feed table (feed.*, feedsrc.*, feedview.*) can never be shared by link or password; say so instead of trying. Always requires the person's explicit approval, because a link exposes the table rows the view shows.`,
  inputSchema: z.object({
    view: z.string().trim().min(1).max(80).describe('Slug or id of the view.'),
    visibility: z.enum(['workspace', 'link']),
    days: z
      .number()
      .int()
      .min(1)
      .max(365)
      .optional()
      .describe('Expire the link after this many days. Omit for no expiry.'),
    rotate: z.boolean().default(false).describe('Issue a new link and kill the previous one.'),
  }),
  outputSchema: z.object({ view: summarySchema, markdown: z.string() }),
  requiresConfirmation: true,
  rateLimit: { perMinute: 10 },
  handler: async (input, ctx) => {
    const current = await mustGetView(ctx.db, input.view);
    const view = await setViewAccess(ctx.db, current.id, {
      visibility: input.visibility,
      days: input.visibility === 'link' ? (input.days ?? null) : undefined,
      rotate: input.rotate,
      userId: ctx.userId,
    });
    const summary = viewSummary(view);
    return {
      view: summary,
      markdown:
        view.visibility === 'workspace'
          ? `La vista **${view.name}** volvió a ser sólo del equipo. El enlace anterior ya no abre.`
          : `Enlace de **${view.name}**: ${view.share_token ? publicViewUrl(view.share_token) : ''}${view.share_expires_at ? ` (vence el ${view.share_expires_at.slice(0, 10)})` : ''}. Quien lo tenga ve lo que muestra la vista, sin cuenta.`,
    };
  },
});

export const viewsArchive = registerTool({
  id: 'views.archive',
  description:
    'Archive a custom view: it disappears from the list and from the home dashboard, and its outside link stops working. The table data is untouched. Requires confirmation.',
  inputSchema: z.object({
    view: z.string().trim().min(1).max(80).describe('Slug or id of the view.'),
  }),
  outputSchema: z.object({ archived: z.boolean(), markdown: z.string() }),
  requiresConfirmation: true,
  rateLimit: { perMinute: 10 },
  handler: async (input, ctx) => {
    const view = await mustGetView(ctx.db, input.view);
    const archived = await archiveView(ctx.db, view.id);
    return {
      archived,
      markdown: archived
        ? `Vista **${view.name}** archivada. Los datos de sus tablas siguen intactos.`
        : 'Esa vista ya no estaba activa.',
    };
  },
});

export const viewsRestore = registerTool({
  id: 'views.restore',
  description:
    'Restore an ARCHIVED custom view: it comes back to the list, shared with the team only (its outside link was removed when it was archived). Find it by id, slug or name among the archived ones. Requires confirmation; company owners/admins only.',
  inputSchema: z.object({
    view: z.string().trim().min(1).max(80).describe('Id, slug or name of the archived view.'),
  }),
  outputSchema: z.object({ restored: z.boolean(), markdown: z.string() }),
  requiresConfirmation: true,
  rateLimit: { perMinute: 10 },
  handler: async (input, ctx) => {
    if (!(await isCompanyManager(ctx.db, ctx.userId)))
      throw new ForbiddenError(
        'Sólo quien administra la empresa o es su dueño puede restaurar una vista.',
      );
    const wanted = input.view.trim().toLowerCase();
    const archived = await listArchivedViews(ctx.db, 100);
    const view = archived.find(
      (v) => v.id === input.view || v.slug === input.view || v.name.trim().toLowerCase() === wanted,
    );
    if (!view) throw new NotFoundError(`No hay una vista archivada «${input.view}».`);
    const restored = await restoreView(ctx.db, view.id);
    return {
      restored,
      markdown: restored
        ? `Vista **${view.name}** restaurada. Vuelve sólo para el equipo; si la compartías por enlace, hay que compartirla otra vez.`
        : 'Esa vista ya no estaba archivada.',
    };
  },
});

export const viewsDelete = registerTool({
  id: 'views.delete',
  description:
    'Permanently DELETE a custom view (not just archive it): it disappears for good with its versions, submissions and outside link. The table data is untouched. Refused, naming the apps, if the view is a screen of an application. Cannot be undone. Requires human confirmation; company owners/admins only.',
  inputSchema: z.object({
    view: z.string().trim().min(1).max(80).describe('Slug or id of the view.'),
  }),
  outputSchema: z.object({ deleted: z.boolean(), markdown: z.string() }),
  requiresConfirmation: true,
  rateLimit: { perMinute: 10 },
  handler: async (input, ctx) => {
    if (!(await isCompanyManager(ctx.db, ctx.userId)))
      throw new ForbiddenError(
        'Sólo quien administra la empresa o es su dueño puede eliminar una vista.',
      );
    const view = await mustGetView(ctx.db, input.view);
    const deleted = await deleteView(ctx.db, view.id);
    return {
      deleted,
      markdown: deleted
        ? `Vista **${view.name}** eliminada. Los datos de sus tablas siguen intactos.`
        : 'Esa vista ya no existía.',
    };
  },
});
