# Worksheet · Panel táctil del homelab

Hoja de trabajo compartida entre **Jordan** y **Codex** (y Jordan). Es la fuente de verdad del proyecto: qué existe, qué falta, quién está en qué y cómo se hace. Léela completa antes de empezar y actualízala al terminar.

---

## 1. Objetivo

Un panel de operaciones del homelab que vive en la **pantalla táctil WISECO de rack 2U** (7,84″, **1280×400**, 32:9) conectada a una **mini PC** con Linux. Debe responder de un vistazo a *"¿está todo bien?"* y, con uno o dos toques, a *"¿qué falla y desde cuándo?"*.

Principios:

1. **Lo importante primero.** Inicio dice si hay problemas sin tocar nada.
2. **Táctil de verdad.** Nada depende de hover. Objetivos ≥ 56 px. Deslizar cambia de pestaña.
3. **Sin dependencias.** Servidor en Python 3 con la biblioteca estándar; frontend en HTML/CSS/JS sin build ni frameworks.
4. **Datos reales o nada.** No mostrar valores inventados en producción (el modo demo existe solo para diseñar).
5. **Crece por pestañas.** Cada necesidad nueva es una pestaña (o una tarjeta) en su propio archivo.

## 2. Estado actual (v2.0.0)

| Pestaña | Archivo | Qué muestra |
|---|---|---|
| Inicio | `static/js/tabs/inicio.js` | Estado global, servicios arriba/caídos, encendido, CPU/RAM/disco/temperatura, lista "Requieren atención" (o los más lentos). Todo es tocable y lleva al detalle. |
| Servicios | `static/js/tabs/servicios.js` | Rejilla con filtros (Todos / Con fallos / por grupo), latencia, % disponible y las últimas 30 comprobaciones. Toque → hoja de detalle con gráfica y "Revisar ahora". |
| Sistema | `static/js/tabs/sistema.js` | CPU y memoria con historial de 5 min, discos, red (bajada/subida/IP), temperatura, encendido y carga. |
| Actividad | `static/js/tabs/actividad.js` | Cambios de estado (caídas y recuperaciones) desde el arranque del servidor. |
| Ajustes | `static/js/tabs/ajustes.js` | Volver a Inicio por inactividad, atenuación nocturna, brillo por software, pantalla completa, recargar, info del equipo. |

Capturas de referencia a 1280×400 en [`docs/capturas/`](docs/capturas/).

## 3. Mapa del código

```
panel/
├── server.py                 # API + archivos estáticos (solo sirve static/)
├── services.json             # servicios vigilados (local, empieza vacío)
├── services.example.json     # ejemplo con los servicios del homelab
├── tests/test_server.py      # python3 -m unittest discover tests
└── static/
    ├── index.html            # esqueleto: rail, barra superior, vistas, hoja modal
    ├── css/app.css           # tokens de diseño + estilos de todas las pestañas
    └── js/
        ├── core.js           # Dash: registro de pestañas, utilidades, iconos, ajustes, API, hoja
        ├── demo.js           # datos simulados (?demo, ?demo=alert)
        ├── app.js            # arranque: rail, sondeo, gestos, inactividad, atenuación
        └── tabs/*.js         # una pestaña por archivo
```

Servidor: dos hilos en segundo plano. `SystemSampler` lee `/proc` y `/sys` cada 2 s (CPU, memoria, red, historial). `ServiceMonitor` comprueba todos los servicios en paralelo cada 30 s, guarda las últimas 120 comprobaciones y registra eventos al cambiar de estado. `/api/status` solo lee de memoria, así que responde al instante.

## 4. Contrato de la API

> Si cambias la forma de estos datos, actualiza **esta sección, `demo.js` y `tests/test_server.py`** en el mismo commit.

| Método | Ruta | Respuesta |
|---|---|---|
| GET | `/api/status` | Instantánea completa (abajo). |
| GET | `/api/health` | `{"ok": true, "version": "2.0.0"}` |
| POST | `/api/check` | `202` · fuerza una ronda de comprobaciones ya. |

`/api/status`:

```jsonc
{
  "version": "2.0.0", "host": "visor-rack", "ip": "192.168.1.40", "timestamp": "ISO-8601 UTC",
  "uptime": 1036800,                     // segundos
  "cpu": 21, "cores": 4, "load": [0.42, 0.37, 0.31],
  "memory": {"total": 0, "used": 0, "percent": 50, "swap": {"total": 0, "used": 0, "percent": 5}},
  "disks": [{"mount": "/", "total": 0, "used": 0, "percent": 33}],   // PANEL_DISKS
  "temperature": 49.7,                   // °C o null
  "net": {"iface": "enp1s0", "rx_rate": 0, "tx_rate": 0, "rx_total": 0, "tx_total": 0},  // bytes/s; o null
  "history": {"cpu": [..], "memory": [..], "interval": 2},             // hasta 150 puntos
  "services": [{
    "id": "svc-0", "name": "Proxmox", "url": "https://...", "group": "Infraestructura",
    "description": "Host principal", "icon": "", "critical": true, "verify_tls": false,
    "status": "up|down|invalid", "latency": 142, "code": 200,
    "checked_at": 1791489385.6, "changed_at": 1791489000.0,           // epoch segundos
    "uptime": 99.2,                                                    // % sobre las comprobaciones guardadas
    "history": [{"status": "up", "latency": 140}]                      // últimas 40
  }],
  "summary": {"total": 8, "up": 7, "down": 1, "critical_down": 1, "last_check": 0, "checking": false, "interval": 30},
  "events": [{"ts": 0, "service": "Proxmox", "id": "svc-1", "from": "up", "to": "down", "level": "error"}]  // más reciente primero
}
```

`services.json` acepta una lista o `{"services": [...]}`. Campos: `name`, `url` (obligatorios), `id`, `group`, `description`, `icon`, `critical`, `verify_tls`.

Variables de entorno: `PANEL_HOST`, `PANEL_PORT`, `PANEL_CONFIG`, `PANEL_CHECK_INTERVAL` (s, mín. 5), `PANEL_CHECK_TIMEOUT` (s), `PANEL_DISKS` (`/,/mnt/nas`).

## 5. Reglas de diseño (pantalla 1280×400 táctil)

- **Área útil**: rail de 96 px a la izquierda + barra superior de 56 px → quedan ~1160×330 px para cada pestaña. **Nada debe necesitar scroll vertical en 1280×400**, salvo listas largas (servicios, eventos) que hacen scroll interno.
- **Objetivos táctiles ≥ 56 px** de alto (`--touch`). Chips y botones de icono: mínimo 44–48 px.
- **Texto**: valores clave 28–40 px en `--mono`; etiquetas 11–12 px en mayúsculas; nunca por debajo de 11 px.
- **Color = estado**: `--green` disponible, `--amber` degradado/revisar, `--red` caído, `--lime` acento/selección. Usa los tokens de `:root` en `app.css`; no añadas colores sueltos.
- **Sin hover**: el feedback es `:active`. Todo lo que parezca tocable debe hacer algo.
- **Tocar = profundizar**: los resúmenes llevan al detalle (`Dash.go('pestaña', params)`), el detalle abre en la hoja modal (`Dash.sheet.open(html)`).
- **Tema oscuro fijo**: es una pantalla de rack; el modo nocturno atenúa, no cambia de tema.
- **Español** en toda la interfaz, formato `es-DO`, reloj de 24 h.
- Debe seguir funcionando en 1024×600 y en móvil (<760 px el rail pasa abajo), pero **1280×400 manda**.

## 6. Cómo añadir una pestaña

1. Crea `static/js/tabs/<id>.js`:

   ```js
   (function () {
     'use strict';
     const { esc } = Dash.util;
     Dash.registerTab({
       id: 'red', label: 'Red', icon: Dash.icons.activity, order: 35, title: 'Red y conectividad',
       badge: d => null,                   // opcional: número rojo en el rail
       mount(el) { el.innerHTML = `...`; }, // una vez: estructura + listeners (delegados en el)
       render(d, el) { /* cada sondeo, solo si la pestaña está visible */ },
       onShow(el, params) { /* opcional: al entrar con Dash.go(id, params) */ },
     });
   })();
   ```

2. Añade su `<script>` en `index.html` (antes de `app.js`). El orden visual lo da `order`.
3. Estilos en `app.css` bajo un bloque `/* ---------- <Nombre> ---------- */`.
4. Si necesita datos nuevos: amplía `snapshot()` en `server.py` **con una clave propia** (p. ej. `"proxmox": {...}`), refléjalo en `demo.js`, en la sección 4 y en los tests.
5. El rail admite **6 pestañas** cómodas en 400 px de alto. A partir de la 7.ª hay que agrupar (decisión pendiente, ver §9).

## 7. Cómo verificar antes de hacer commit

```sh
cd panel
python3 -m unittest discover tests        # servidor y contrato de la API
for f in static/js/*.js static/js/tabs/*.js; do node --check "$f"; done
python3 server.py                          # y abre:
#   http://localhost:8080/?demo             datos simulados, todo bien
#   http://localhost:8080/?demo=alert       datos simulados con 2 caídas
#   http://localhost:8080/?demo&tab=sistema abrir directamente una pestaña
```

Revisa visualmente a **1280×400** (DevTools → dimensiones personalizadas, con touch activado) y, si cambiaste el layout, actualiza la captura correspondiente en `docs/capturas/`.

## 8. Protocolo de colaboración Jordan ↔ Codex

- **Reclamar antes de empezar**: en el tablero (§9) pon tu nombre en *Responsable* y el estado en `en curso`, con commit propio (`worksheet: reclama T-xx`). Si una tarea ya tiene responsable, no la toques: deja una nota en *Notas*.
- **Una tarea = una rama** (`rama/...` o `codex/...`) y un PR pequeño. No mezcles tareas.
- **Territorios para no pisarse**:
  - Cada pestaña es un archivo; quien la reclama es dueño de ese archivo.
  - `core.js`, `app.js`, `index.html`, `server.py → snapshot()` y la sección 4 son **compartidos**: cambios mínimos, aditivos, y anotados en la bitácora (§11).
  - En `app.css`, cada uno trabaja en el bloque de su pestaña; los tokens de `:root` solo se amplían, no se cambian.
- **Al terminar**: estado `hecho`, enlace al PR, y una línea en la bitácora con lo que cambió y lo que el otro debe saber.
- **Dudas para Jordan** van a §10, no se resuelven adivinando.
- **Nunca** subas credenciales (tokens de Proxmox, TrueNAS, etc.). Van en un archivo local ignorado por git (`secrets.json` / variables de entorno) y se documentan con un `*.example`.

## 9. Tablero

Estados: `pendiente` · `en curso` · `bloqueada` · `hecho`. *Sugerido* es solo una propuesta de reparto (backend/integraciones → Codex, UI/pestañas → Jordan); cualquiera puede reclamar.

| ID | Tarea | Sugerido | Responsable | Estado | Notas |
|---|---|---|---|---|---|
| T-00 | Base v2: pestañas táctiles, monitor en segundo plano, API, demo, tests, worksheet | Jordan | Jordan | hecho | Esta entrega. |
| T-01 | **Instalación kiosco**: script `install.sh` (copia a `/opt`, servicio systemd, Chromium `--kiosk` al arrancar, sin salvapantallas/DPMS, salida 1280×400, rotación/calibración táctil) | Codex | | pendiente | Necesita respuesta de Jordan a P-01. |
| T-02 | **Fuentes offline**: incluir DM Mono y Manrope en `static/fonts/` y quitar el `@import` de Google Fonts | Codex | | pendiente | El kiosco puede arrancar sin Internet. Comprobar licencias (OFL). |
| T-03 | **Pestaña Proxmox**: nodos, VMs/LXC (estado, CPU, RAM), almacenamiento, vía API con token de solo lectura | Codex (backend) + Jordan (pestaña) | | pendiente | Clave `proxmox` en `/api/status`. Token en archivo local. Ver P-02. |
| T-04 | **Persistencia**: guardar historial y eventos en SQLite (stdlib) para que sobrevivan reinicios; disponibilidad 24 h / 7 d | Codex | | pendiente | Mantener `/api/status` rápido (leer de memoria, escribir en lote). |
| T-05 | **Comprobaciones avanzadas**: código esperado, palabra clave en la respuesta, comprobación TCP (`tcp://host:puerto`) y ping | Codex | | pendiente | Retrocompatible con `services.json` actual. |
| T-06 | **Pestaña Red**: gateway, Internet (latencia a 1.1.1.1), DNS, IP pública, gráfico de tráfico | Jordan | | pendiente | Depende parcialmente de T-05 (TCP/ping). |
| T-07 | **Notificaciones** de caídas críticas (ntfy / Telegram) con antirrebote | Codex | | pendiente | Ver P-03. |
| T-08 | **Almacenamiento / TrueNAS**: pools, capacidad, estado SMART, último snapshot | Codex + Jordan | | pendiente | Ver P-02. |
| T-09 | **Copias de seguridad y tareas programadas** (último backup, próxima tarea) — estaba en el concepto | Jordan | | pendiente | Fuente de datos por decidir (P-04). |
| T-10 | **Sensores / Home Assistant** (p. ej. humedad del Adenium del concepto) | Jordan | | pendiente | Ver P-05. |
| T-11 | **Brillo por hardware** (backlight/DDC) si la WISECO lo permite; hoy es un velo CSS | Codex | | pendiente | Investigar con la pantalla conectada. |
| T-12 | **Agrupar pestañas** cuando pasen de 6 (pestaña "Más" o rail con scroll) | Jordan | | pendiente | Hacer cuando haga falta, no antes. |

## 10. Preguntas abiertas para Jordan

| ID | Pregunta | Respuesta |
|---|---|---|
| P-01 | ¿Qué distro y entorno gráfico tiene la mini PC (Debian + X11, Wayland/cage, DietPi…)? ¿La pantalla se ve en horizontal sin rotar? | |
| P-02 | ¿URLs reales de Proxmox y TrueNAS, y te parece bien crear tokens de **solo lectura** para el panel? | |
| P-03 | ¿Quieres avisos al móvil? ¿Por qué canal (ntfy, Telegram, correo)? | |
| P-04 | ¿Qué hace las copias de seguridad (Proxmox Backup Server, vzdump, TrueNAS replication…)? | |
| P-05 | ¿Tienes Home Assistant o los sensores publican por MQTT? | |
| P-06 | ¿Qué pestañas nuevas te hacen falta primero? (propuesta: Proxmox → Red → Almacenamiento) | |

## 11. Bitácora

Formato: `AAAA-MM-DD · agente · tarea · resumen`. Lo más reciente arriba.

- 2026-10-08 · Jordan · T-00 · Rehecho el panel como app de pestañas táctil para 1280×400: Inicio, Servicios (filtros + hoja de detalle), Sistema (historial 5 min), Actividad (eventos), Ajustes (vuelta a Inicio, atenuación nocturna, brillo). Servidor con muestreo y comprobaciones en segundo plano (paralelas), historial, eventos, `POST /api/check`, temperatura, red, varios discos y `verify_tls`. Ahora solo se sirve `static/` (antes se podía descargar `server.py` y `services.json`). Modo `?demo`, tests y este worksheet.
