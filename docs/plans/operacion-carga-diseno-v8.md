# Operación de carga v8 — «Torre de vidrio»

Aprobada por el dueño (2026-11-10, Dirección B de la maqueta v8) para las 15 pantallas. Las decisiones de v5 (por excepción,
siguiente acción en cada fila, estados color + texto + ícono, campo grande y de alto contraste, 120–200 ms solo para confirmar)
se mantienen; v8 cambia la piel, no las funciones. No se quitó ninguna función ni dato de v5–v7.

## Sistema (un solo lugar)
- **Tokens**: `lib/vidrio.css`, bloque `.oc{…}` (fondo azul acero #EAF0F6 con dos halos, vidrio `--vidrio`, tinta, turquesa `--acento` #0B7A8F,
  azul `--acento2` #3B6CF0, `--grad` entre ambos, estados `--ok/--aviso/--malo` para texto y `*-brillo` para rellenos, `--ahora`, tipografía
  Inter Tight + JetBrains Mono para cifras, guías, horas y reloj). `tema.css` conserva la estructura; `vidrio.css` va después y redefine.
- **Componentes**: `lib/vidrio.tsx` (sin dependencias internas; también lo usa el portal): `Vidrio`, `Anillo`, `Reloj`, `MARCA`.
  `lib/ui.tsx`: `Pantalla` (con `BarraSuperior`: logo, navegación en píldoras, «actualizado», reloj en vivo «10:20:41 BOG»), `Tarjeta`
  (vidrio), `Chip` (blanco con ícono/punto de color), `Metrica` (acepta `anillo` 0–100), `Boton` (primario con degradado).
  `lib/PiezasCentro.tsx`: `RadarPlataforma` (posiciones P-09…P-16 que pulsan según el cronómetro contra su objetivo; Centro y Torre).
- **Vidrio**: rgba(255,255,255,.66) + blur 16 px, borde blanco, radio 20, sombra azulada, se eleva 3 px al pasar el cursor (no en tarjetas con formularios/tablas).
- **Gantt**: barras en píldora con degradado (en curso turquesa→azul, listo verde, riesgo ámbar, atrasado rojo, pendiente blanco) y línea «ahora» roja.
- **Anillos** en lugar de algunas cifras: Avance del día (tablero), Coinciden (prealertas), Ya aprobado (costos), Fuera de margen (indicadores).
- **Campo** (al sol): vidrio casi blanco sólido, sin desenfoque, bordes de 2 px y texto más oscuro; objetivos ≥ 56 px.
- **Modo TV / oscuro del Centro**: azul noche del mismo sistema (`.oc.centro.oscuro` en `centro.css`).
- **Portal (mis_prealertas)**: misma piel vía `portal.css` + `BarraPortal` (logo y reloj, sin navegación ni datos internos).

## Accesibilidad
Texto con contraste AA sobre vidrio (colores de texto más oscuros que los de relleno), foco visible de 3 px azul, `prefers-reduced-motion`
apaga animaciones y elevaciones, `prefers-contrast: more` y navegadores sin `backdrop-filter` suben la opacidad del vidrio.

## Pendientes
- La navegación de la barra superior es fija (Tablero, Centro, Vuelos, Asignar, Costos) y no filtra por rol; un rol sin acceso a una sección verá el aviso del host.
- Insignia de pendientes en «Centro» (soportada por `BarraSuperior insignias`, aún sin alimentar).
- Mapa de la Torre (Leaflet) conserva los mosaicos gris claro; podría tintarse azul acero.
