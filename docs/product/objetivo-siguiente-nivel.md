# Cortex para toda la empresa: el siguiente nivel

> Auditoría y plan, diciembre de 2026. Punto de partida: `main` con SSO/SCIM
> (0260), la consola de gobierno de la IA, el ensayo de permisos de apps, el
> ensayo de reglas y fórmulas contra la historia real, el modo prueba de las
> apps de código, la pestaña viva del navegador e invitaciones con contraseña
> temporal.

## La idea en una frase

Hoy Cortex es un gerente excelente **para el gerente**. El siguiente nivel es
que también sea el compañero de trabajo de **quien ejecuta**: el operario de
bodega, la vendedora en la calle, el agente de soporte, la auxiliar contable,
el técnico de campo. Esas personas no abren un tablero. Abren WhatsApp, tienen
cinco minutos y necesitan saber **qué les toca, qué se les está pasando y cómo
dejar constancia de lo que hicieron con un toque**.

Tres principios guían todo lo de abajo:

1. **Un motor general y textos por oficio, no código por cliente.** Una función
   («comercial», «campo») es un perfil escrito: orden, palabras, atajos.
2. **Código decide, el modelo conversa.** Aprobar, contar y cuadrar cifras lo
   hacen reglas que se pueden probar; el modelo nunca aprueba ni inventa un
   número.
3. **Nada se quita.** Todo lo nuevo se suma a lo que ya funciona.

---

## 1. Uso empresarial

### Lo que existe

- Roles de la empresa: dueño, administrador, líder de equipo y miembro
  (`apps/web/lib/team/role-matrix.ts`, `OrgRole` en `packages/core`).
- Equipos con herramientas negadas, mandatos (delegación con techo de
  plata), SSO/SCIM (`/admin/acceso`), auditoría, consumo y gobierno
  (`/admin/gobierno`).
- «Tu día» (`briefing/build.ts`): el dueño ve la empresa y los demás ven lo suyo, con la misma plantilla.
- Apps con roles propios (`apps/permissions.ts`) y su ensayo.

### Huecos más grandes

1. **No existe «a qué se dedica» una persona.** El rol dice qué puede hacer,
   no a qué se dedica: un vendedor y una auxiliar contable son los dos
   «miembro» y reciben la misma mañana.
2. **Las pantallas de inicio son de gerente**: el tablero, `/overview` y `/al-dia` son contables o directivas. No hay un «mi día» en la web para quien ejecuta.
3. **No existe una bandeja «lo que me toca» que reúna todos los flujos**: lo que espera a mi rol en cada registrador.
4. No hay métricas de adopción por función: quién usa Cortex y para qué.

### Prioridades

| # | Qué | Para quién | Estado |
|---|-----|-----------|--------|
| 1 | Función por persona (operaciones, comercial, soporte, contable, campo) y «mi día» según la función | todos | **hecho en esta rama** |
| 2 | Pantalla web `/mi-dia` con lo de hoy, lo atrasado y los pasos de flujo que me esperan | quien ejecuta | siguiente |
| 3 | Bandeja «me toca» que reúna todos los flujos, con un botón por paso (`buildFlowView.next`) | operaciones, campo | siguiente |
| 4 | Adopción por función en `/admin/usage` | administradores | después |
| 5 | La función se toma del directorio al llegar por SCIM (atributo `title`), con un mapeo escrito | empresas grandes | después |

---

## 2. Datos que cuentan historias

### Lo que existe

- Pulso diario y revisión semanal con frases por reglas y un control de
  anclaje: cada número del texto del modelo tiene que existir en los hechos.
  Están en `views/pulse.ts` y `views/pulse-history.ts`.
- Cinco tipos de gráfico en las vistas: barras, línea, dona, embudo y mapa de
  calor, con pronóstico. Los dibujan primitivas SVG propias en
  `apps/web/components/charts`.
- Gráficos en el chat que se vuelven informe sin recalcular (`reports/chat-chart.ts`).
- Las cifras van en pesos completos y solo se abrevian desde mil millones (`formatCompactMoney`).

### Huecos más grandes

1. **Nadie explicaba POR QUÉ cambió una cifra.** `compareFacts` decía «subió
   $ X» y nada más. Faltaba descomponer la variación: qué cliente, producto o
   sede la movió.
2. No hay gráfico de cascada ni de causas al lado de la frase.
3. Los gráficos no traen anotaciones del tipo «aquí entró el cliente nuevo».

### Prioridades

| # | Qué | Estado |
|---|-----|--------|
| 1 | Motor «qué cambió y por qué» (`views/drivers.ts`) con cascada que cuadra exacto, y la herramienta `views.explain_change` | **hecho en esta rama** |
| 2 | Componente web de cascada (`WaterfallChart`) y la tarjeta del chat `ChangeStory` para `views.explain_change`: frases y cascada juntas, con las cifras escritas desde el servidor | **hecho en esta rama** |
| 3 | El pulso diario y semanal llaman a `explainChange` cuando la vista tiene una dimensión: «subieron porque…» en el mismo resumen | siguiente |
| 4 | Anotaciones en `CartesianChart` a partir de los cambios más grandes | después |

---

## 3. Seguridad

### Lo que existe

- Matriz de riesgo (`security/policy.ts`), política CEL por empresa con
  ensayo, mandatos con techo y familias que nunca se delegan, gobierno
  (pausa y reglas por área), permiso de plan con tope de llamadas y
  confirmación humana obligatoria. Se suma la auditoría con detalle sin
  secretos (`audit-detail.ts`).
- La identidad en WhatsApp es el número vinculado. Un número desconocido nunca
  corre herramientas.

### Lo que encontró la auditoría y quedó corregido en esta rama

1. **Escape del bloque de grupo.** En `renderGroupContext`, un mensaje que
   contuviera `</grupo>` cerraba el bloque de contexto antes de tiempo. Lo que
   venía después se leía como si fuera de Cortex, y el asunto del grupo
   entraba entre comillas sin escapar. Ahora `neutralizeUntrusted` aplana el
   texto, quita los caracteres invisibles y desarma etiquetas.
2. **Mensajes directos sin tope de largo.** Ahora se recortan a 4.000
   caracteres. Si traen frases de inyección («ignora tus instrucciones»,
   «system:»), el turno lleva una nota que se lo advierte al modelo. No se
   bloquea a la persona.
3. **La auditoría solo ocultaba secretos por el nombre de la llave.** Ahora
   también oculta los valores que parecen secretos: JWT, llaves `sk-…`,
   «Bearer …» y tarjetas que pasan el dígito de control de Luhn. De las
   tarjetas deja los últimos cuatro dígitos.
4. **La política CEL no tenía topes.** Ahora admite como máximo 50 reglas por
   lista y 500 caracteres por regla, porque cada expresión se evalúa en cada
   llamada.

### Pendientes

| # | Qué |
|---|-----|
| 1 | Validar las familias de `parseFamilyRules` contra las que existen. Revisado: la consola de gobierno arma las reglas desde grupos fijos (`rulesFromGroups`), así que desde la pantalla no se puede escribir una familia mal. Queda sólo para quien edite la tabla a mano. |
| 2 | `isValidMandatePattern`: revisado; los mandatos guardan las herramientas ya resueltas (`covered_tool_ids`), así que un patrón raro no amplía nada. Riesgo bajo. |
| 3 | **Hecho en esta rama:** aprobar por WhatsApp algo de $ 1.000.000 o más (o en otra moneda) pide «aprobar K7QX sí». El monto sale de `declaredAmount` + `typedAmount`, la misma lectura estricta de los mandatos; la lista de pendientes lo muestra. Rechazar nunca lo pide. |
| 4 | Alerta en `/admin/security` cuando un número vinculado dispara muchas señales de inyección. |

---

## 4. Automatizaciones

### Lo que existe

- Diez disparadores: fila creada o cambiada, formulario, aprobación decidida,
  horario, botón, sondeo, evento contable y otros.
- Más de veinte acciones, con ramas y esperas `stillIf`.
- Simulación y ensayo contra la historia, y límites de uso.
- Cuatro plantillas: duplicado al supervisor, rechazo al operario, resumen
  diario y aprobado → despachado.

### Huecos más grandes

1. **Falta la acción «escribirle por WhatsApp a una persona del equipo».** Hoy los avisos llegan por campana, push o correo. El puente solo contesta y solo escribe a grupos permitidos.
2. **Ningún disparador sirve de SLA o escalamiento**, del tipo «lleva X horas en este estado». Hoy se arma a mano con sondeo y espera.
3. Pocas plantillas, y ninguna pensada para quien ejecuta.

### Prioridades

| # | Qué |
|---|-----|
| 1 | Disparador `state_stale` (X horas en un estado del flujo) con escalamiento al rol siguiente |
| 2 | Acción `whatsapp_member`: a una persona vinculada, con texto aprobado, permiso de la empresa y tope diario. Es lo mismo que pide el `TODO` de `inngest/functions/briefing.ts`. |
| 3 | Plantillas por función: seguimiento de cotización a los 3 días, caso de soporte sin respuesta en 4 horas, visita sin cerrar al final del día |

---

## 5. Flujos

### Lo que existe

- Flujos por estado dentro de cualquier registrador (`trackers/flow.ts`). Cada
  uno define sus saltos por rol y lo que se exige para entrar a un estado:
  dato, foto, firma o comentario. Puede avisar al entrar a un estado, y el
  servidor lo hace cumplir en todas partes.
- Botones de «siguiente paso» (`buildFlowView.next`) y acciones de fila de un
  toque: asignar, tomar y cambiar campo.

### Huecos más grandes

1. **No había un catálogo de procesos de personas.** Cada flujo se describía desde cero.
2. No hay cadenas de aprobación con umbral de monto («más de $ 5.000.000 va al gerente»).
3. Los pasos de un flujo no se mueven desde WhatsApp.

### Prioridades

| # | Qué | Estado |
|---|-----|--------|
| 1 | Siete plantillas de flujo listas para armar: solicitud de compra, permisos y vacaciones, visita de campo (GPS, foto y firma), caso de soporte, reembolso de gastos (foto del soporte), cotización a venta y novedad en la operación. Se exponen con `trackers.workflow_templates`. | **hecho en esta rama** |
| 2 | Umbral por monto en cada paso (`above: {field, amount, roles}`): por encima del monto lo da otro rol. En el motor (`rolesFor`), en las plantillas de compra y reembolso (`seniorRole` + `aboveAmount`) y en el editor de flujos de la web | **hecho en esta rama** |
| 3 | «mover PEDIDO-1043 a despachado» desde WhatsApp, con el mismo `checkTransition` y la foto adjunta como requisito | siguiente |
| 4 | Plantillas que se ofrecen solas según la función de la persona (`workflowTemplatesFor`) | siguiente |

---

## 6. WhatsApp

### Lo que existe

- Identidad por número vinculado. Si el número es de alguien de fuera, se le
  atiende con una lista cerrada de respuestas.
- Las tareas en segundo plano empiezan con «Cortex, …».
- Al saludar llega la carta de pendientes.
- Las notas de voz se transcriben.
- En los grupos se contesta cuando mencionan a Cortex, y cada grupo queda
  archivado como memoria.

### Huecos más grandes

1. **No se podía aprobar desde WhatsApp.** Lo que necesitaba aprobación decía «se envió» y la tarjeta llegaba por correo.
2. No había un menú ni comandos cortos, y todo pasaba por el modelo.
3. «Registrar algo» no tenía una forma fija.
4. Cortex no le puede escribir primero a una persona, así que «mi día» no llega solo por WhatsApp.

### Prioridades

| # | Qué | Estado |
|---|-----|--------|
| 1 | Comandos cortos que reconoce el código y no el modelo: **menú**, **mi día**, **pendientes**, **aprobar K7QX** y **rechazar K7QX**. Aprobar va por los mismos caminos que el botón de la web: `decideApproval` con `runApprovedAction`, y `decideAutopilotItem`. | **hecho en esta rama** |
| 2 | **registrar …** pasa al agente con una instrucción fija: buscar dónde va, preguntar solo el dato que falte y confirmar en una línea | **hecho en esta rama** |
| 3 | Mandar «mi día» por WhatsApp a las 7:00 a quien lo active, con el permiso de la empresa | siguiente |
| 4 | Fotos y ubicación de WhatsApp como requisito de un paso de flujo | siguiente |
| 5 | Menú con botones interactivos cuando el puente los soporte | después |

---

## Lo que hace especial a esto

- **Aprobar desde WhatsApp sin que el modelo apruebe.** El código sale de la
  huella de lo que se mostró y del día. Si la cosa cambió, el código deja de
  existir. No guarda estado, vence solo y pasa por el mismo camino que el
  botón de la web.
- **El porqué de una cifra cuadra.** La cascada suma exactamente el total
  nuevo, y la frase sale de reglas («Acme, $ 8.000.000 más, 65 % del
  cambio»), no de una impresión del modelo.
- **Una mañana por oficio con un solo motor.** Seis perfiles escritos como
  texto. La función no da permisos: la plata de la empresa sale solo si el rol
  la deja ver.
- **Procesos de personas listos y vigilados por el servidor.** Foto, firma y
  ubicación son requisitos de entrada al estado. No es una sugerencia de la
  interfaz.

## Lo construido en esta rama, en resumen

| Área | Archivos |
|------|----------|
| Seguridad | `security/untrusted.ts` y sus usos en `whatsapp/mentions.ts`, `audit-detail.ts`, `security/action-policy.ts` y la ruta `bridge/dm` |
| Mi día por función | `briefing/my-day.ts`, `briefing/my-day-load.ts`, migración `0261_member_job_functions.sql`, el selector en `/admin/users/[id]` y `inngest/functions/briefing.ts` |
| WhatsApp | `whatsapp/commands.ts`, `apps/web/lib/whatsapp/commands.ts` y la ruta `bridge/dm` |
| Datos | `views/drivers.ts`, `views/drivers-tools.ts` |
| Flujos | `trackers/flow-templates.ts`, el umbral por monto en `trackers/flow.ts` y `components/trackers/FlowEditor.tsx` |
| Cascada en el chat | `components/charts/WaterfallChart.tsx`, `components/chat/results/ChangeStory.tsx` |
| Mi día en la web | `components/team/MyDayCard.tsx` arriba de «Mi semana» (`/team/yo`) |
| Arranque del fundador | Paso «Trae a tu equipo» en `/onboarding` (`lib/first-run/steps.ts`, `FirstFifteen.tsx`), con el formulario de Personas y la salida «por ahora trabajo solo»; la función viaja con la invitación (migración `0262_invitation_job_function.sql`, `lib/team/invite-flow.ts`) y se aplica al aceptar |
| Primer día de cada persona | `/bienvenida` con tres pasos según su función (`lib/first-run/member-day.ts`): pedir su WhatsApp (migración `0263_whatsapp_link_requests.sql`; un administrador lo aprueba en Personas), su primer registro y su día. Aviso en Inicio hasta terminar |
| Cortex escribe plugins | «Descríbelo y Cortex lo escribe» en /plugins: el chat arma el manifiesto, `plugins.draft` lo pasa por `reviewPlugin` y lo guarda como borrador (migración `0266_company_plugin_drafts.sql`); un administrador lo abre, revisa e instala. Si no pasa, no se guarda y el modelo corrige |
| Arranca con esto | Al elegir el tipo de empresa, la puesta en marcha sugiere 2–3 plantillas de flujo (se crean en el chat, con aprobación) y 1–2 plugins (los prende quien administra), con el porqué (`packages/agent-tools/src/modules/starter-kit.ts`, `components/onboarding/StarterKitPicker.tsx`) |
| Invitar por WhatsApp | Nombre + celular + función, sin correo: correo sintético en un dominio `.invalid` y clave temporal (`lib/team/phone-identity.ts`, ruta `api/team/invite-phone`); el mensaje sale del WhatsApp de quien invita; se entra con el celular; al aceptar, el número queda vinculado (migración `0265_invitation_phone.sql`) |
| Plugins | `packages/agent-tools/src/plugins/` (manifiesto, revisión, catálogo SEO · Política y tendencias · Licitaciones, herramientas `plugins.list` y `plugins.recipe`), migración `0264_company_plugins.sql`, pantalla `/plugins` para prender, usar recetas, programar rutinas y subir un plugin propio en JSON |
| Reglas de WhatsApp | «aprobar CÓDIGO sí» para montos grandes en `whatsapp/commands.ts` |
