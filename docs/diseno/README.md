# Diseño aprobado · Panel HomeLab JMTS

Mockups aprobados por Jordan el 08/10/2026. **Este es el aspecto final del panel** (tarea T-14). Codex implementa a partir de aquí.

| Archivo | Pantalla |
|---|---|
| [`00-inicio.png`](00-inicio.png) | Inicio (fuente editable: [`00-inicio.html`](00-inicio.html)) |
| [`01-ajustes.webp`](01-ajustes.webp) | Ajustes |
| [`02-actividad.webp`](02-actividad.webp) | Actividad |
| [`03-proxmox.webp`](03-proxmox.webp) | Proxmox (VMs y LXC con IP y botones) |
| [`04-apis.webp`](04-apis.webp) | APIs |
| [`05-paginas.webp`](05-paginas.webp) | Páginas |

**Inicio** lo diseñó Jordan con el mismo lenguaje que los otros cinco (ver §4).

> **Los datos de los mockups son ilustrativos.** Nombres como *OmniRouter*, *API de Usuarios*, *Webhook Stripe*, *jellyfin*, *adguard* o *grafana.jmts.local* son de ejemplo. El panel muestra solo lo que hay de verdad en `config.json` y en Proxmox. **Copia el diseño, no los datos.**

## 1. Escala

Los mockups miden ~2000×667 px (≈3:1). La pantalla mide **1280×400** (3,2:1): todo se escala a **×0,64**. Altura disponible: 400 px. Comprueba siempre a 1280×400 y luego en el iPad.

| Elemento | Mockup | En 1280×400 |
|---|---|---|
| Barra superior | ~78 px | **50 px** |
| Rail lateral | ~179 px, icono + texto en línea | **~112 px** |
| Título de pestaña ("Proxmox") | ~36 px | **22–24 px**, peso 700 |
| Valores grandes (VMID, %) | ~30 px | **19–20 px** mono |
| Texto secundario | ~18 px | **11–12 px** (mínimo 11) |
| Botones redondos de acción | ~52 px | **36–40 px** de dibujo, **≥ 44 px de zona táctil** |
| Chips de filtro | ~56 px de alto | **36–40 px** de dibujo, **≥ 44 px de zona táctil** |

Si una pantalla no cabe en 400 px, la rejilla o la lista hace scroll **interno**; la barra superior, el rail y el título no se mueven nunca.

## 2. Estructura común

- **Barra superior a todo el ancho** (por encima del rail):
  - Izquierda: logo (cuadrado blanco redondeado con los trazos y el punto morado) y luego `JMTS · HomeLab · lab01`. "JMTS" en blanco, "HomeLab" en morado claro y el nodo en blanco. En Proxmox puede decir `JMTS · Proxmox`.
  - Derecha: píldora de estado, botón de refrescar, **botón de ojo (modo grabación)** y la hora grande con la fecha debajo.
  - Fondo con un resplandor morado-azulado difuminado arriba en el centro, como en los mockups.
- **Píldora de estado** con cuatro variantes: verde `● TODO EN ORDEN`, roja `● 2 CON FALLOS`, ámbar `● 1 AVISO` y azul `● 3 EVENTOS NUEVOS` (eventos sin ver desde la última visita a Actividad). Borde del color, fondo muy oscuro del mismo tono y texto en mayúsculas mono.
- **Rail** con 6 pestañas: Inicio, Páginas, APIs, Proxmox, Actividad, Ajustes.
  - Icono a la izquierda y texto a la derecha, en línea.
  - Activa: bloque morado `#8A2BE2` con texto blanco y esquinas de 12 px.
  - Badge rojo redondo con número arriba a la derecha del icono.
  - Ajustes vuelve al rail, ya no va en la barra superior.
- **Encabezado de contenido**: el título de la pestaña grande a la izquierda. Los chips de filtro van a su derecha en la misma fila (Proxmox, Actividad) o justo debajo (APIs, Páginas).
- **Chips de filtro**: el activo en morado relleno con el contador en una burbuja más clara. Los inactivos van en gris oscuro con borde, punto de color o icono opcional, y el contador en burbuja gris.
- **Tarjetas**: fondo `#121214`–`#161618`, borde `#2A2A2E`, esquinas de 14–16 px, sin sombras.
- **Tira de historial**: unos 30 segmentos verticales redondeados de 4–5 px de ancho. Verde = OK, rojo = fallo, ámbar = aviso, gris oscuro = sin dato todavía. Va en Páginas y APIs, en la parte baja de la tarjeta.

## 3. Pantallas

### Proxmox (`03-proxmox.webp`)

- **Columna izquierda (~28 %)**: tarjeta del nodo.
  - `lab01 · 192.168.1.250` y `● En línea` en verde.
  - Barras de CPU y RAM moradas, con el % a la derecha.
  - Separador, icono de reloj y "Tiempo activo" con el valor grande en morado claro (`23d 0h`).
  - Separador y "Almacenamiento": cada almacén con su icono, nombre, % en morado, barra y "328 GB / 1.0 TB".
  - Si hay más nodos, una tarjeta por nodo con scroll.
- **Derecha**: chips `Todos 10 · ● Encendidos 9 · ● Apagados 1` (añade un chip por nodo solo si hay varios) y una **rejilla de 3 columnas** de tarjetas de VM/LXC. Cada tarjeta lleva:
  - Fila 1: **VMID grande en morado claro**, nombre en blanco, etiqueta `VM` o `LXC` con borde, y a la derecha `● En línea` (verde) o `● Apagada` (rojo).
  - Fila 2: **IP** en mono, en gris claro. Sale de T-13 y se oculta con el modo grabación.
  - Fila 3: icono de CPU y %, e icono de RAM y %.
  - A la derecha, tres **botones redondos**: ▶ encender, ↻ reiniciar y ⏻ apagar (este, **rojo relleno**).
  - **Corrección al mockup**: si está encendida, ▶ va desactivado. Si está apagada, solo ▶ está activo, y ↻ y ⏻ van atenuados. La tarjeta apagada se atenúa entera.
  - Tocar los botones abre la confirmación con PIN (T-11). Tocar la tarjeta abre el detalle.

### APIs (`04-apis.webp`)

- Chips con icono: `Todas`, `● Con fallos`, y luego un chip por **grupo** de `config.json` con su icono. El mockup muestra Auth, Servicios, Webhooks e Infra; usa los grupos reales, con un icono asignado por grupo en el config (campo nuevo `icon` del grupo).
- Rejilla de **4 columnas**, tarjetas altas. Cada una lleva:
  - Punto de estado grande y nombre en negrita.
  - A la derecha, la **latencia coloreada**: verde si es normal, roja si es lenta o falla. En lugar de la latencia puede ir el estado: `Sin permiso` en ámbar.
  - Debajo, la descripción: `Token JWT · VM 105 :4000 · 100 %`.
  - Abajo, la tira de historial.
- **Latencia alta**: añade un umbral por check (`slow_ms`, por defecto 500). Si se supera, la latencia sale en rojo y el check cuenta como aviso ("Latencia alta"), como la tarjeta "API de Usuarios" del mockup.

### Páginas (`05-paginas.webp`)

- Igual que APIs, pero los chips llevan solo texto y contador: Todas, JMTS, JM Fideliza, JordanTechRD, Infraestructura (los grupos reales).
- Descripción: `Vía NPM → VM 105 :3100 · 100 %` o `Vía local → VM 100 :3080 · 100 %`.

### Actividad (`02-actividad.webp`)

- **Columna izquierda**:
  - Tarjeta "Hoy · N eventos" con 4 mini tarjetas tocables (cambios, reinicios, caídas y backups), cada una con un icono en cuadrado de color y un número grande.
  - Debajo, "Actividad por hora": barras de las 24 h, con la hora actual en morado brillante y el resto en morado apagado, y el eje `00 03 06 … 21`.
- **Centro**: chips por categoría con punto de color (Todo, Infraestructura, Páginas, APIs, Proxmox) y lista de eventos. Cada fila lleva:
  - Icono redondo de color según el tipo.
  - Hora grande con "hace X" debajo.
  - Título en negrita con el detalle debajo.
  - **Píldora de estado**: `EN PROCESO` (azul, contorno), `COMPLETADO` (verde), `ADVERTENCIA` (ámbar), `CRÍTICO` (rojo), `CAMBIO` (azul) o `INFORMATIVO` (gris).
  - Chevron, que abre el detalle o va a la pestaña del elemento.
- **Columna derecha**, tres tarjetas resumen:
  - **Última copia**: tareas `vzdump` de Proxmox, con `GET /nodes/{n}/tasks?typefilter=vzdump`, que es local.
  - **Último despliegue**: el mockup usa GitHub, pero eso necesita Internet. Usa en su lugar el **último reinicio o arranque de una VM/LXC** o el último cambio de config detectado.
  - **Última alerta resuelta**.
- Necesita **historial persistente** (T-03, SQLite) para "por hora", "hoy" y la retención de días.

### Ajustes (`01-ajustes.webp`)

- Rejilla de **6 tarjetas (3×2)**. Cada tarjeta lleva un icono en un cuadrado morado, el título y un subtítulo, y filas con icono, texto y subtexto, el control y un chevron. Abajo, una barra fija con **Guardar cambios** (morado, ancho) y **Restablecer** (gris).
  - **Comprobación**: intervalo de comprobación (selector: 15, 30 o 60 s, etc.) y tiempo de refresco manual.
  - **Seguridad**: "Solicitar PIN para reiniciar y apagar" (interruptor) y "Cambiar PIN" (puntos del PIN; pide el PIN actual con el teclado numérico).
  - **Pantalla**: brillo (deslizador; velo por software, porque el brillo físico va con el botón de la pantalla), modo nocturno (interruptor) y tema (`Oscuro` / `Contraste alto`).
  - **Grabación**: "Ocultar IPs al grabar" (interruptor, el mismo estado que el botón de ojo) y "Conservar eventos" (7, 30 o 90 días; necesita T-03).
  - **Notificaciones**: sonido de alertas (interruptor; suena en el navegador de la pantalla) y canal.
    - **Sin Internet**: solo `Pantalla` y `Sonido`.
    - Telegram y Correo **no se implementan** (necesitan Internet). Muéstralos desactivados con la nota "requiere Internet", o no los muestres.
  - **Acciones críticas**: confirmar reinicio y confirmar apagado (interruptores).
- Estos ajustes se guardan **en el servidor**, no en el navegador, para que la mini PC y el iPad vean lo mismo:
  - Endpoints `GET /api/settings` y `POST /api/settings` (con PIN si tocan Seguridad).
  - Archivo: `/var/lib/homelab-panel/settings.json` (`StateDirectory=homelab-panel` en el servicio, porque `/etc` es de solo lectura con `ProtectSystem=strict`).
- Si no cabe en 400 px, la rejilla hace scroll interno y la barra de Guardar queda fija.

## 4. Inicio (`00-inicio.png`)

Se toma como referencia `00-inicio.html`: es HTML y CSS estático, a 2000×667, con las fuentes del repo y medidas exactas. Ábrelo en el navegador para ver colores y tamaños. Se ve así:

- Encabezado: "Inicio" y, a su lado, "Revisado hace 8 s · cada 30 s · todo por IP local".
- **Izquierda, estado general**:
  - Etiqueta `JMTS × JORDANTECHRD`.
  - Icono en cuadrado verde, ámbar o rojo, con "Todo en orden", "1 aviso" o "2 problemas".
  - Abajo, 3 mini tarjetas: Servicios `19/20`, VMs·LXC `9/10` y el tiempo activo de lab01.
  - Tocarla abre el primer problema.
- **Centro, 6 tarjetas en 3×2**:
  - Cada una lleva un icono en cuadrado de color, el título, un chevron, el valor grande en mono, una descripción y un indicador.
  - Páginas y APIs llevan la tira de historial (un segmento por check). Proxmox, un punto por VM (rojo con borde si está apagada). CPU, RAM y Almacenamiento, una barra morada en degradado.
  - Cada tarjeta lleva a su pestaña.
- **Derecha, "Requiere atención"**:
  - Filas como las de Actividad: icono redondo, título, detalle y píldora de estado (`SIN PERMISO`, `INFORMATIVO`, `COMPLETADA`…).
  - Cuando no hay nada, "Sin incidencias" y los últimos eventos.
  - Abajo, dos botones: **Revisar todo** (morado) y **Modo grabación**.

## 5. Modo grabación

- Se activa con el botón de ojo de la barra superior o desde Ajustes → Grabación.
- Al activarlo, **todas** las IPv4 y MAC de cualquier pantalla pasan a `•••.•••.•••.•••`.
- El ojo se pone morado y aparece la etiqueta `● GRABANDO · IPs ocultas` junto a la píldora de estado.
- Ver T-13 en `WORKSHEET.md`.

## 6. Iconos

Trazo de 2 px, redondeado, estilo lucide: casa, documento, `</>`, servidor, pulso, engranaje, refrescar, ojo, play, reiniciar, power, CPU, base de datos, escudo, candado, campana, cámara, monitor, sol, luna, paleta, triángulo de alerta y papelera.

Dibújalos en SVG en línea dentro de `core.js` (`Dash.icons`), sin librerías externas.
