# Prompt para generar los mockups (ChatGPT)

Pega el bloque de abajo en ChatGPT. Pide **una imagen por pantalla** y después las variantes. Guarda las que apruebes en `docs/diseno/` (p. ej. `docs/diseno/01-inicio.png`). Codex implementa a partir de ellas (T-14).

---

```
Diseña mockups de UI de alta fidelidad para un panel de control táctil de un homelab.
Es una interfaz real que se va a programar: quiero imágenes nítidas, planas, de pantalla
completa (no una foto ni un dispositivo en perspectiva), con texto legible en español.

PANTALLA
- Monitor táctil horizontal ultra-ancho de 7,84 pulgadas, 1280 × 400 píxeles (proporción 32:9),
  montado en un rack de 10 pulgadas. Si no puedes generar 32:9, usa un lienzo panorámico y
  dibuja el panel de 1280×400 centrado, con bordes negros arriba y abajo.
- Es TÁCTIL: botones grandes (mínimo 48–56 px de alto), nada que dependa del ratón, mucho
  contraste, se lee a un metro de distancia.

MARCA (JMTS × JordanTechRD)
- Fondo negro puro #000000, tarjetas gris carbón #161618 con borde #2A2A2E y esquinas de 16 px.
- Color de marca morado #8A2BE2 (botón/pestaña activa) y morado claro #B07AFF (datos, gráficas).
  El morado nunca indica estado.
- Estados: verde #30D158 = en línea / encendido, ámbar #FFB340 = aviso, rojo #FF6961 = caído / apagar,
  azul #64D2FF = en curso.
- Tipografía Geist (títulos y textos) y Geist Mono (números, IPs, latencias). Números grandes.
- Estilo: minimalista, elegante, tipo Apple / Vercel en modo oscuro, un leve resplandor morado
  difuminado en la parte superior del fondo. Sin degradados chillones, sin 3D, sin sombras duras.
- Logo arriba a la izquierda: cuadrado blanco redondeado con cuatro trazos diagonales negros
  y un punto morado (#8A2BE2) arriba a la derecha. Junto al logo: "JMTS · HomeLab · lab01".

ESTRUCTURA (igual en todas las pantallas)
- Barra lateral izquierda de 92 px con 6 pestañas apiladas (icono + texto pequeño):
  Inicio, Páginas, APIs, Proxmox, Actividad, Ajustes. La activa en morado #8A2BE2
  con texto blanco. Algunas con un globito rojo con número de fallos.
- Barra superior: título de la pestaña, una píldora de estado ("● TODO EN ORDEN" en verde o
  "● 2 CON FALLOS" en rojo), botón cuadrado de refrescar, botón de ojo (modo grabación),
  y a la derecha la hora grande "20:14" con la fecha "JUE, 08 OCT".

PANTALLA 1 — INICIO
- Tarjeta grande a la izquierda con el estado general: icono de check verde en un cuadrado,
  "Todo en orden", "Revisado hace 8 s · cada 30 s", y arriba "JMTS × JordanTechRD" en morado.
- Centro: 6 tarjetas en 2 filas: Páginas "14/14", APIs "6/6", Proxmox "9/10 encendidas",
  CPU del nodo "13 %", Almacenamiento "33 %", Actividad "2 cambios hoy". Cada una con una
  tira de pequeños rectángulos verdes que representan las últimas comprobaciones.
- Derecha: lista "Requiere atención" (o "Sin incidencias") con filas táctiles.

PANTALLA 2 — PROXMOX (la más importante)
- Columna izquierda: tarjeta del nodo "lab01 · 192.168.1.250" con barras de CPU y RAM,
  tiempo encendido "23d 0h", y debajo almacenamiento (ssd-empresa 33 %, local-lvm 34 %).
- Derecha: filtros tipo chip arriba (Todos 10 · Encendidos 9 · Apagados 1) y una rejilla de
  tarjetas de VMs y contenedores. Cada tarjeta: número VMID en morado claro (105), nombre
  (jmts), tipo (VM / LXC), IP en Geist Mono (192.168.1.242), CPU y RAM pequeñas, punto verde
  de encendido, y tres botones redondos de icono: encender (▶), reiniciar (↻) y apagar (⏻,
  en rojo suave). Ejemplos: 105 jmts VM 192.168.1.242 · 200 JMFIDELIZA VM 192.168.1.251 ·
  103 homelab-panel LXC · 104 jmemployee-core LXC 192.168.1.253 · 108 nginx-cloudflare LXC 192.168.1.221 ·
  120 win11-pruebas VM apagada (tarjeta atenuada, solo botón encender).

PANTALLA 3 — CONFIRMAR ACCIÓN CON PIN
- Hoja modal centrada sobre Proxmox oscurecido: "Reiniciar 105 · jmts", texto
  "VM crítica: mantén pulsado para confirmar", a la izquierda 4 puntos del PIN,
  a la derecha un teclado numérico táctil 3×4 con teclas grandes, y abajo botones
  "Cancelar" (gris) y "Mantén para reiniciar" (morado, con barra de progreso).

PANTALLA 4 — MODO GRABACIÓN
- La misma pantalla Proxmox pero con todas las IPs sustituidas por "•••.•••.•••.•••",
  el botón de ojo activo en morado y una pequeña etiqueta "● GRABANDO · IPs ocultas"
  en la barra superior.

PANTALLA 5 — PÁGINAS Y APIS
- Chips de filtro (Todas · Con fallos · JMTS · JM Fideliza · JM Employee · Infraestructura)
  y una rejilla de 4 columnas de tarjetas: punto de estado, nombre (jmtranscendsolutions.com,
  app.jmfideliza.com, Sistema JMTS, Nginx Proxy Manager…), latencia "66 ms" a la derecha,
  descripción pequeña "Vía NPM → VM 105 :3100 · 100 %", y una tira de 30 mini barras verdes
  (una roja). Una tarjeta en estado ámbar con "Sin permiso" (token rechazado).

Entrega cada pantalla como imagen separada, misma estética exacta en todas.
```

---

## Variantes útiles (después de la primera tanda)

- *"Haz la pantalla 2 en versión iPad horizontal (1180×820), misma estética, con la barra lateral y tarjetas más grandes."*
- *"Muéstrame el panel montado en un rack de 10 pulgadas negro, en una foto realista de estudio, con la pantalla encendida mostrando la pantalla 1."* (para el canal)
- *"Dame una alternativa de la pantalla 2 con las VMs en lista en vez de rejilla."*

Cuando tengas la versión buena, súbela a `docs/diseno/` y pídele a Codex la tarea T-14.
