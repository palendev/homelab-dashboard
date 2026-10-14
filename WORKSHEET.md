# Worksheet · Panel táctil HomeLab JMTS

Hoja de trabajo compartida entre **Jordan**, **Codex** y Jordan. Es la fuente de verdad del proyecto: qué existe, qué falta, quién está en qué y cómo se hace. Léela completa antes de empezar y actualízala al terminar.

---

## 1. Objetivo y hardware

Panel de operaciones de **JMTS** (la empresa) y **JordanTechRD** (el canal de YouTube) en el rack de 10″:

| Pieza | Detalle |
|---|---|
| Pantalla | **Wisecoco 7,84″ IPS, 1280×400 (32:9)**, rack 10″ 2U, horizontal. Imagen por **HDMI**; **táctil + alimentación por USB-C** (HID, sin drivers). Botón trasero: pulsación corta = brillo, larga = girar 180°. |
| Servidor del panel | **LXC `homelab-panel` en Proxmox LAB01** (Debian, 1 vCPU, 512 MB). Python 3 sin dependencias. |
| Visor | **mini PC** (Debian 13, 2 GB) con `cage` + Chromium `--kiosk` apuntando al LXC. Puede convivir con el puente de impresoras de `sistema-jmts`. |
| Red (todo local) | `192.168.1.0/24`. LAB01/nodo `lab01` `192.168.1.250`; sunny `192.168.1.200`. VM 105 `jmts` `192.168.1.242`; VM 200 `JMFIDELIZA` `192.168.1.251`; JM Employee Core (LXC) `192.168.1.253:8443`; NPM LXC 108 `192.168.1.221` recibe los dominios. |

Principios:

1. **Lo importante primero.** Inicio dice si hay problemas sin tocar nada.
2. **Cada cosa, su pestaña.** Páginas, APIs/permisos, workflows, Proxmox, canal…
3. **Táctil de verdad.** Nada depende de hover. Deslizar cambia de pestaña. Tocar profundiza.
4. **Sin dependencias.** Servidor con la biblioteca estándar de Python; frontend sin build ni frameworks.
5. **Datos reales o nada.** El panel no incluye modo demo; para desarrollo se usa el estado real de la API.
6. **Secretos fuera de git.** Siempre como `${VARIABLE}` en `config.json` y su valor en `secrets.env`.
7. **Homelab local.** Los servicios de JMTS se consultan por la LAN. Por solicitud de Jordan, YouTube es una integración externa opcional que consulta Google y necesita salida a Internet; su clave vive solo en `secrets.env`.
8. **Interactivo y con control total.** Botones para revisar, filtrar y abrir detalle, y **encender, apagar y reiniciar VMs y LXC** (T-11). Cada VM/LXC muestra su **IP** (T-13).
9. **Modo grabación.** Un interruptor oculta **todas** las IPs de la pantalla para grabar contenido de JordanTechRD. Normalmente se ven (T-13).
10. **Primero se prueba desde el iPad** abriendo `http://IP-DEL-CT:8080`. El kiosco de la mini PC viene después, cuando llegue el equipo.

## 2. Estado actual (v3.3.0)

| Pestaña | Archivo | Fuente | Qué muestra |
|---|---|---|---|
| Inicio | `tabs/inicio.js` | todo | Estado global y 6 tarjetas: Páginas, APIs, Workflows, Proxmox, JordanTechRD y Actividad. Lista "Requiere atención" agregada de todas las fuentes (`Dash.issues`). |
| Páginas | `tabs/paginas.js` → `lib/checks.js` | `checks` `kind:"page"` | Rejilla con filtros por grupo, latencia, % disponible, últimas 30 comprobaciones; hoja de detalle. |
| APIs | `tabs/apis.js` → `lib/checks.js` | `checks` `kind:"api"` | Igual, más **permisos**: 401/403 = "Sin permiso", secreto ausente = "Falta secreto". Las de `"hidden": true` (Infraestructura) solo salen en el chip «Ocultas». |
| Workflows | `tabs/workflows.js` | Proxmox + checks configurados | Topología de nodos y VMs/LXC en vivo; checks se asocian solo cuando coinciden con una IP observada. Servicios sin IP coincidente quedan separados. NPM se etiqueta desde la URL y cabecera Host configuradas. |
| Servidores | `tabs/proxmox.js` (id `proxmox`) | `/api2/json/cluster/resources` + checks `kind:"server"` | Nodos de Proxmox (CPU, RAM, uptime), servidores sueltos por TCP y métricas opcionales de CPU/RAM desde un endpoint permitido en la LAN, almacenamiento y VMs/LXC. |
| Red | `tabs/red.js` | OPNsense API, agentes LAN, Proxmox y ARP | Tasas reales RX/TX por interfaz del firewall; PC/Raspberry desde agente local; guests/nodos desde Proxmox. API de OPNsense consulta contadores cada 5 s con TLS verificado. Para tasas por dispositivo se requiere NetFlow/Insight. |
| palen.dev | `tabs/palendev.js` | integración `palendev` (RSS + CMS) | Noticias al día (umbral `stale_hours`), últimas publicaciones, newsletter (con token del CMS, `docs/PALENDEV-CMS.md`) y apps del grupo palen.dev. |
| Canal | `tabs/canal.js` | YouTube Data API v3 | Suscriptores, vistas, vídeos y últimos 6 vídeos con métricas. |
| Actividad | `tabs/actividad.js` | SQLite local + API Proxmox | Tocar eventos y resúmenes abre una hoja con transición, hora, estado y metadatos; backups incluyen el registro real de la tarea Proxmox. |
| Ajustes (⚙) | `tabs/ajustes.js` | — | Vuelta a Inicio, atenuación nocturna, estado de cada integración y del LXC. Fuera del rail (`rail: false`). |

Las integraciones sin configurar muestran en su pestaña los pasos exactos para conectarlas (`Dash.util.setup`).

Despliegue listo: `deploy/lxc/crear-lxc.sh` (crea el CT y el token de Proxmox), `deploy/instalar.sh` (servicio systemd), `deploy/lxc/actualizar.sh`, `deploy/visor/kiosco.sh`. Guía: [`docs/DESPLIEGUE.md`](docs/DESPLIEGUE.md). Capturas a 1280×400: [`docs/capturas/`](docs/capturas/).

## 3. Mapa del código

```
deploy/
├── instalar.sh               # dentro del CT (o cualquier Debian): /opt/homelab-panel/app + systemd
├── lxc/crear-lxc.sh          # en LAB01: crea el CT, instala, crea panel@pve!lectura
├── lxc/actualizar.sh         # en LAB01: git pull + copiar + reinstalar (instala config.lab.json como config.json)
└── visor/kiosco.sh            # en la mini PC: autologin + cage + Chromium kiosk
docs/DESPLIEGUE.md · docs/capturas/
panel/
├── server.py                 # API + estáticos (solo static/) + hilos de fondo
├── config.lab.json           # configuración REAL del homelab; se instala en cada despliegue
├── secrets.env.example       # qué secretos hay y de dónde salen
├── tests/test_server.py      # python3 -m unittest discover tests
└── static/
    ├── index.html            # esqueleto: rail, barra superior (logo, píldora, ⟳, ⚙, reloj), vistas, hoja
    ├── css/app.css           # tokens de marca + estilos por pestaña
    ├── fonts/                # Geist y Geist Mono (OFL), sin Internet
    └── js/
        ├── core.js           # Dash: registro, utilidades, iconos, Dash.issues/overall, ajustes, API, hoja
        ├── lib/checks.js     # fábrica de pestañas de checks (Páginas y APIs)
        ├── app.js            # arranque: rail, sondeo, badges, gestos, inactividad
        └── tabs/*.js         # una pestaña por archivo
```

Servidor: `SystemSampler` (2 s), `CheckMonitor` paralelo con latencia alta configurable, y `Proxmox` para los dos nodos. Historial de checks/eventos y ajustes compartidos se guardan localmente en `/var/lib/homelab-panel`; `/api/status` lee de memoria e incluye resumen de actividad, copias y VMs protegidas.

## 4. Contrato de la API

> Si cambias la forma de estos datos, actualiza en el mismo commit **esta sección y `tests/test_server.py`**.

| Método | Ruta | Respuesta |
|---|---|---|
| GET | `/api/status` | Instantánea completa (abajo). |
| GET | `/api/health` | `{"ok": true, "version": "3.2.0", "revision": "abc1234"}` |
| POST | `/api/check` | `202` · revisa ya checks e integraciones. |
| POST | `/api/unlock` | `X-Panel: 1` + `{"pin":"…"}` · sesión de acciones con PIN durante 5 min. |
| POST | `/api/action` | `X-Panel: 1` + token de sesión · acciones Proxmox sobre guests del último sondeo. |
| POST | `/api/lock` | `X-Panel: 1` + token · invalida la sesión de acciones. |
| GET | `/api/youtube/avatar` | Logo del canal guardado en `DATA_DIR/youtube-avatar` (solo se descarga de `*.ggpht.com`/`*.googleusercontent.com` por https; se valida que sea JPEG/PNG/WebP). 404 si aún no hay. |
| GET | `/api/settings` | Ajustes compartidos entre iPad y mini PC, guardados en `/var/lib/homelab-panel/settings.json`. |
| POST | `/api/settings` | Actualiza ajustes locales; solicita el PIN actual al cambiar opciones de seguridad. |
| GET | `/api/proxmox/task-log?node=…&upid=…` | Líneas de una tarea `vzdump` que figura en el sondeo actual; sin acción de escritura. |

```jsonc
{
  "version": "3.3.0", "revision": "abc1234",
  "network": {"isp": {"name": "Internet", "detail": ""}, "firewall": {"name": "OPNsense", "ip": "192.168.1.1", "detail": ""}, "switch": {"name": "Switch", "detail": ""},
    "devices": [{"id": "jordan-pc", "name": "PC de Jordan", "mac": "aa:bb:cc:00:00:03", "ip": "192.168.1.188", "observed": true, "network": null}]},
  "host": "homelab-panel", "ip": "192.168.1.30", "timestamp": "ISO-8601 UTC",
  "panel": {                                   // el propio LXC
    "uptime": 0, "cpu": 3, "cores": 1, "load": [0.04, 0.03, 0.01],
    "memory": {"total": 0, "used": 0, "percent": 12},
    "disks": [{"mount": "/", "total": 0, "used": 0, "percent": 28}],
    "net": {"iface": "eth0", "rx_rate": 0, "tx_rate": 0},      // bytes/s, o null
    "cpu_history": [3, 4]
  },
  "checks": [{
    "id": "api-web", "kind": "page|api|server|net", "name": "Sistema · API web", "url": "http://…/${VAR} | tcp://IP:22",  // sin expandir
    "host": "sistema.jmtranscendsolutions.com",  // cabecera Host (vía NPM); los demás headers nunca se envían
    "ip": "192.168.1.242:3000",                     // dónde vive de verdad (se muestra; el modo grabación la oculta)
    "hidden": false, "os": "Debian 12", "icon": "shield",
    "metrics": {"cpu_percent": 37.2, "memory_used": 536870912, "memory_total": 1073741824, "memory_percent": 50.0, "sampled_at": 0, "network": {"iface": "eth0", "rx_rate": 1200, "tx_rate": 450, "source": "Contadores de interfaz del equipo"}}, // CPU/RAM y red solo con métricas LAN válidas; tasas en bytes/s
    "group": "Sistema JMTS", "description": "", "critical": true, "verify_tls": true, "expect": 200,
    "authenticated": true, "slow_ms": 500,     // latencia por encima del umbral se muestra como degraded
    "status": "up|down|auth|degraded|invalid|config", "detail": "Token rechazado (401)",
    "latency": 142, "code": 200, "checked_at": 0, "changed_at": 0,   // epoch s
    "uptime": 99.2, "history": [{"status": "up", "latency": 140}]   // últimas 40
  }],
  "summary": {
    "page": {"total": 9, "up": 8, "down": 1, "warn": 0, "critical_down": 0},
    "api":  {"total": 5, "up": 4, "down": 0, "warn": 1, "critical_down": 0},
    "server": {"total": 0, "up": 0, "down": 0, "warn": 0, "critical_down": 0},
    "net": {"total": 2, "up": 2, "down": 0, "warn": 0, "critical_down": 0},
    "last_check": 0, "checking": false, "interval": 30
  },
  "integrations": {                           // misma envoltura para todas
    "opnsense": {"enabled": true, "configured": true, "ok": true, "error": null, "updated_at": 0,
      "data": {"interfaces": [{"id": "wan", "name": "WAN", "rx_rate": 12000, "tx_rate": 3000, "source": "OPNsense API · contadores de interfaz"}], "sampled_at": 0}},
    "proxmox": {"enabled": true, "configured": true, "ok": true, "error": null, "hint": null, "updated_at": 0, "data": {
      "latency": 38,
      "protected": [105, 200], "latest_backup": {"node": "sunny", "status": "OK", "starttime": 0},
      "nodes":   [{"node": "lab01|sunny", "ip": "192.168.1.x", "status": "online", "cpu": 0.12, "maxcpu": 12, "mem": 0, "maxmem": 0, "disk": 0, "maxdisk": 0, "uptime": 0, "network": {"rx_rate": 12000, "tx_rate": 3000, "sampled_at": 0, "source": "Proxmox RRD · promedio de 1 min"}}],
      "guests":  [{"vmid": 105, "name": "jmts", "type": "qemu|lxc", "node": "lab01|sunny", "status": "running|stopped", "cpu": 0.1, "maxcpu": 2, "mem": 0, "maxmem": 0, "uptime": 0, "tags": "produccion;docker", "ips": ["192.168.1.x"], "network": {"rx_rate": 12000, "tx_rate": 3000, "sampled_at": 0, "source": "Proxmox · contadores del guest"}}],
      "storage": [{"storage": "ssd-empresa", "node": "LAB01", "disk": 0, "maxdisk": 0, "shared": 0, "plugintype": "lvmthin"}]}},
    "github": {"enabled": false, "…", "data": {"repos": [{"repo": "palendev/sistema-jmts", "access": true, "error": null, "workflows": [{
      "id": 123, "name": "CI", "status": "completed|in_progress|queued", "conclusion": "success|failure|cancelled|…",
      "branch": "main", "event": "push", "number": 212, "title": "", "actor": "palendev", "started_at": "ISO", "updated_at": "ISO"}]}]}},
    "palendev": {"enabled": true, …, "data": {"latency": 20, "count": 50, "stale_hours": 24, "last_news": 0, "last_blog": 0,
      "posts": [{"title": "", "ts": 0, "category": "", "type": "news|blog", "path": "/blog/slug/"}],
      "blog_posts": [{"title": "", "ts": null, "category": "Blog", "type": "blog", "path": "/blog/slug/"}], // hasta 2 desde /blog local
      "cms": {"suscriptores": {"confirmado": 1, "pendiente": 1, "baja": 0},
              "listas": {"newsletter": {"confirmado": 0, "pendiente": 1, "baja": 0}}},
      "cms_error": null}},   // cms: docs/PALENDEV-CMS.md
    "social": {"enabled": true, …, "data": {"accounts": [{"id": "ig-palendev", "network": "instagram|tiktok", "network_name": "Instagram",
      "name": "palen.dev", "handle": "@palen.dev", "connected": true, "pending": false, "followers": 1240,
      "new_comments": 5, "new_messages": 2,          // null = la API o el token no da acceso (nunca se inventa)
      "note": "El token no da acceso a …", "error": null, "updated_at": 0}]}},   // docs/REDES.md
    "youtube": {"enabled": true, …, "data": {"title": "JordanTechRD", "handle": "@…", "new_comments": 2,   // comentarios de las últimas 24 h
      "comments": [{"author": "", "text": "", "published_at": "ISO", "video": ""}], "avatar": "/api/youtube/avatar?v=hash|null", "subscribers": 0, "views": 0, "videos": 0,
      "latest": [{"id": "", "title": "", "published_at": "ISO", "views": 0, "likes": 0, "comments": 0}]}}
  },
  "activity": {"today": 0, "by_source": {}, "hours": [0], "events": [], "latest_backup": null},
  "settings": {"checkInterval": 30, "recording": false, "retentionDays": 30},
  "events": [{"ts": 0, "source": "page|api|server|workflow|proxmox|accion|backup",   // accion con id "settings" = ajustes guardados "id": "api-web | repo#workflowId | lab01/105",
              "service": "", "from": "up", "to": "down", "level": "ok|warn|error", "detail": ""}]   // más reciente primero
}
```

Cada integración incluye `enabled`, que refleja su ajuste en `config.json`; si falta o está en falso, devuelve `configured: false` y `data: null`. Si está activada aunque falte un token, `enabled: true` y `configured: true`, para que la pestaña siga visible y explique el problema. Las IPs de los guests se actualizan cada 120 s; las demás métricas de Proxmox siguen cada 15 s.

## 5. Reglas de diseño (1280×400 táctil)

- **Área útil**: rail de 92 px + barra superior de 56 px → ~1170×330 px por pestaña. **Nada necesita scroll vertical en 1280×400**, salvo listas largas con scroll interno (`.scroll`).
- **Rail**: hasta **7 pestañas** (≈52 px cada una). Ajustes va en la barra superior. Si hace falta una 8.ª, ver T-12.
- **Objetivos táctiles**: ≥ 48 px en el rail y en los chips, ≥ 56 px en acciones (`--touch`).
- **Texto**: valores clave de 28 a 46 px en `--mono`; etiquetas de 11 px en mayúsculas; nunca menos de 11 px.
- **Marca JMTS** (tema oscuro de `jmts-web`): fondo `#000`, tarjetas `#161618`, morado `--brand #8A2BE2` (selección y botones primarios), `--accent #B07AFF` (datos y gráficas). Logo de Jordan Palen en la barra superior. Tipografía Geist / Geist Mono.
- **Color = estado**: `--green` bien, `--amber` aviso o permiso, `--red` caído o fallo, `--blue` en curso. El morado nunca indica estado.
- **Sin hover**: el feedback es `:active`. Todo lo que parece tocable hace algo.
- **Tocar = profundizar**: resumen → pestaña (`Dash.go(id, params)`), elemento → hoja (`Dash.sheet.open(html, owner)`).
- **Español**, formato `es-DO`, reloj de 24 h.

## 6. Cómo añadir una pestaña o integración

**Pestaña nueva** (`static/js/tabs/<id>.js`):

```js
(function () {
  'use strict';
  const { esc, setup } = Dash.util;
  Dash.registerTab({
    id: 'truenas', label: 'NAS', icon: Dash.icons.server, order: 55, title: 'TrueNAS',
    badge: d => null,                    // opcional: {n, level:'error'|'warn'}
    mount(el) { el.innerHTML = '<div data-k="body" style="height:100%"></div>'; },  // una vez
    render(d, el) {                      // en cada sondeo, solo si está visible
      const it = d.integrations.truenas;
      if (!it?.data) return void (el.querySelector('[data-k="body"]').innerHTML = setup(it, {title: 'TrueNAS', what: '…', steps: ['…']}));
      // …
    },
    onShow(el, params) {},               // opcional: al entrar con Dash.go(id, params)
  });
})();
```

Luego: `<script>` en `index.html`, estilos en un bloque propio de `app.css`, y si debe sumar problemas a Inicio, añádelo en `Dash.issues` (`core.js`).

**Integración nueva** (`server.py`): subclase de `Integration` con `key`, `interval` y `fetch(cfg)`. Lee secretos con `require(cfg, "campo")`. Lanza `IntegrationError(mensaje, pista)` para errores que entiende una persona. Llama a `record_event(...)` si hay cambios de estado. Regístrala en `INTEGRATIONS`, añade su bloque a `config.lab.json` y `secrets.env.example`, y actualiza §4 y los tests.

**Página o API nueva**: solo `config.json`, sin código.

## 7. Cómo verificar antes de hacer commit

```sh
cd panel
python3 -m unittest discover tests
for f in static/js/*.js static/js/lib/*.js static/js/tabs/*.js; do node --check "$f"; done
sh -n ../deploy/instalar.sh ../deploy/visor/kiosco.sh && bash -n ../deploy/lxc/*.sh
python3 server.py   # abre http://localhost:8080/ o ?tab=<id>; se conecta al estado real configurado
```

Revisa visualmente a **1280×400** (DevTools con touch activado). Si cambiaste el layout, actualiza la captura de `docs/capturas/`.

## 8. Protocolo de colaboración Jordan ↔ Codex

- **Reclama antes de empezar**: en el tablero (§9) pon tu nombre en *Responsable* y el estado en `en curso`, en un commit propio (`worksheet: reclama T-xx`). Si una tarea ya tiene responsable, no la toques: deja una nota.
- **Una tarea = una rama** (`rama/...` o `codex/...`) y un PR pequeño.
- **Territorios**:
  - Cada pestaña es un archivo; quien la reclama es su dueño.
  - Compartidos (cambios mínimos y aditivos, anotados en la bitácora): `core.js` (sobre todo `Dash.issues`), `app.js`, `index.html`, `lib/checks.js`, `server.py → snapshot()/INTEGRATIONS`, §4.
  - En `app.css`, cada uno trabaja en el bloque de su pestaña. Los tokens de `:root` solo se amplían.
- **Al terminar**: estado `hecho`, enlace al PR y una línea en la bitácora (§11).
- **Dudas para Jordan** → §10. No se resuelven adivinando.
- **Nunca** subas credenciales. Commits con el autor `Jordan Palen <hola@jordanpalen.com>`, como en `sistema-jmts`.

## 9. Tablero

Estados: `pendiente` · `en curso` · `bloqueada` · `hecho`. *Sugerido* es solo una propuesta de reparto.

| ID | Tarea | Sugerido | Responsable | Estado | Notas |
|---|---|---|---|---|---|
| T-00 | Base v2: pestañas táctiles, monitor en segundo plano, demo, tests y worksheet | Jordan | Jordan | hecho | |
| T-00b | v3: marca JMTS, pestañas Páginas/APIs (permisos)/Workflows/Proxmox/Canal, integraciones, LXC y kiosco | Jordan | Jordan | hecho | Esta entrega. |
| T-01 | **Crear el LXC en LAB01 con una IP fija libre** y dejarlo funcionando con datos reales (pasos abajo) | Codex | Codex | bloqueada | CT 111 activo en `192.168.1.30:8080` (IP fija), MAC `AA:BB:CC:00:00:05`. Despliegue, tokens y checks completados; falta la reserva DHCP en OPNsense. Detalle en §11. |
| T-02 | **Probar `kiosco.sh` en la mini PC** con la pantalla: táctil por USB-C, modo 1280×400, arranque sin teclado | Codex | | bloqueada | Cuando llegue la mini PC. Si `cage` no elige 1280×400, forzar el modo con `wlr-randr`. |
| T-03 | **Persistencia**: historial y eventos en SQLite (stdlib) en `/var/lib/homelab-panel/`, para que sobrevivan reinicios; disponibilidad 24 h / 7 d; retención configurable | Codex | Codex | hecho | SQLite local, actividad horaria, retención 7/30/90 días y disponibilidad; `/api/status` sirve el estado en memoria. |
| T-04 | **Checks avanzados**: palabra clave en el cuerpo, JSON (`"json": {"ok": true}`), TCP (`tcp://host:puerto`), ping | Codex | | pendiente | TCP ya hecho (T-20). Falta palabra clave, JSON y ping. |
| T-05 | **Pestaña TrueNAS**: pools, capacidad, alertas, último snapshot/replicación (API v2.0 con API key) | Codex + Jordan | | pendiente | Ver P-02. |
| T-06 | **Copias de seguridad**: último respaldo del Sistema (contenedor `backup`, 03:00) y de Proxmox (vzdump / PBS) | Jordan | | pendiente | En Proxmox: `/cluster/backup` + tareas `vzdump` en `/nodes/{n}/tasks`. Ver P-04. |
| T-07 | **Notificaciones** de caídas críticas (ntfy / Telegram) con antirrebote | Codex | | pendiente | Ver P-03. |
| T-09 | **Más del Sistema JMTS**: impresoras (Brother, L3250, TM-m10, Polono) y su estado, cola de impresión | Jordan | | pendiente | Hace falta un endpoint de solo lectura en `sistema-jmts` (p. ej. `/api/panel/estado` con su token). |
| T-10 | **JM Fideliza / JM Employee**: añadir sus dominios y endpoints de salud a `config.json` | Jordan | | pendiente | Ver P-02. |
| T-11 | **Botones de encendido**: encender, apagar y reiniciar VMs y LXC desde el panel, con PIN | Codex | Codex | hecho | Acciones PIN, apagado ordenado y forzado tras 60 s; bloqueo al instante y sesión de 5 min. Rol `PanelOperador` aplicado en LAB01. PIN generado dentro de `secrets.env`, fuera de Git. |
| T-12 | **8.ª pestaña o más**: rail con scroll o pestaña "Más" | Jordan | | pendiente | Hacer cuando haga falta, no antes. |
| T-13 | **IPs y modo grabación**: IP de cada VM/LXC en Proxmox y un interruptor "Modo grabación" que oculta todas las IPs | Codex | Codex | en curso | 14/15 guests muestran IP detectada y el modo de grabación oculta IP/MAC en nodos de texto; QEMU 110 no tiene IP reportada por agente ni `ipconfig0`. |
| T-14 | **Rediseño según los mockups aprobados**: `docs/diseno/` (especificación completa en `docs/diseno/README.md`) | Codex → Jordan | Jordan | hecho | Primera versión de Codex no era fiel; Jordan rehízo la capa visual a escala exacta del mockup (lienzo de 667 px escalado con `zoom`). Capturas `docs/capturas/t14-*`. **Pendiente: desplegar en el CT 111 (Codex).** |
| T-15 | **Probar en el iPad**: Safari en horizontal y vertical, por IP. Añadir `apple-mobile-web-app-capable` e icono para "Añadir a pantalla de inicio" | Codex | Codex | bloqueada | Meta e icono listos; captura desktop a 1280×400. Falta el iPad real para validar Safari en ambas orientaciones. |
| T-16 | **Ocultar pestañas apagadas**: si `github` o `youtube` tienen `"enabled": false`, Workflows y Canal no salen en el rail | Codex | Codex | hecho | Comportamiento reemplazado por T-31: todas las pestañas permanecen visibles y muestran instrucciones cuando su integración está apagada. |
| T-17 | **Ajustes en el servidor**: `GET` y `POST /api/settings`, en `/var/lib/homelab-panel/settings.json` (con `StateDirectory`), editables desde la pantalla Ajustes del mockup, con PIN para Seguridad | Codex | Codex | hecho | La mini PC y el iPad comparten los ajustes locales. |
| T-18 | **Latencia alta** (`slow_ms` por check, por defecto 500): latencia en rojo y aviso "Latencia alta" | Codex | Codex | hecho | Los checks lentos pasan a `degraded` y muestran latencia y umbral. |
| T-20 | **Ronda de Jordan (v3.2)**: «Proxmox» → «Servidores» con servidores sueltos por TCP; APIs de Infraestructura ocultas; Páginas por categoría sin duplicados «directo»; IP real en cada tarjeta; logos JMTS + palen.dev; Inicio sin «lab01» ni «Revisado hace…»; almacenamiento sin contar dos veces el compartido; PIN siempre pedido al cambiar seguridad; Notificaciones más pequeña y sonido de alertas | Jordan | Jordan | hecho | Ver bitácora. |
| T-21 | **Desplegar v3.3 en el CT 111** (bundle → LAB01 → `SIN_PULL=1 bash deploy/lxc/actualizar.sh 111`) y verificar | Codex | Codex | hecho | Commit `9885521`; `/api/health` = 3.3.0. VM 110 ya muestra `192.168.1.220`, OPNsense responde en Red. RSS de palen.dev funciona por NPM `192.168.1.221`, cabecera `Host: palen.dev`, con 50 noticias. |
| T-22 | **Pestaña Red**: flujo animado Internet → OPNsense → Switch → servidores | Jordan | Jordan | hecho | Nombre del proveedor y del switch en `config.lab.json → network`. Codex revisa flujo basado en telemetría real en T-25. |
| T-23 | **Pestaña palen.dev**: noticias al día, newsletter y apps | Jordan | Jordan | hecho | RSS (50 entradas), 2 artículos del blog, estado agregado de Newsletter y checks de apps en verde. Captura real `docs/capturas/real-t26-palendev-token-estado.png`. |
| T-24 | **Endpoint `/api/panel/estado` en el CMS de palen.dev** + token en ambos lados | Jordan | Codex | hecho | Endpoint de solo lectura activo; token sincronizado desde el equipo local. `/api/status` devuelve noticias, borradores, newsletter y cola reales, sin datos personales. |
| T-25 | **Red real, Actividad legible y despliegue SSH del CT 111**: corregir recortes, mostrar telemetría disponible sin simular conexiones y preparar actualización remota autenticada | Codex | Codex | en curso | Red/Actividad rediseñadas; SSH de `jordan` funciona con llave dedicada. El instalador habilita un watcher para paquetes recibidos por SSH. API de OPNsense configurada en T-34; pendiente que Jordan genere y guarde la key con el comando local. La API devuelve nombres de interfaz, sin requerir confirmar WAN a mano. |
| T-26 | **Apps de operación y datos dinámicos**: noticias/blog y newsletter desde el CMS, accesos rápidos con selección de guests, regreso a Inicio tras 5 min, LAN real de OPNsense y descubrimiento de hosts/nodos | Codex | Codex | en curso | RSS/blog y CMS en vivo; Inicio vuelve a los 5 min (T-35); Red usa gateway `192.168.1.1` y omite switch/VLAN. Proxmox descubre nodos/guests automáticamente; IPs dependen del agente/ARP. Pendiente construir un ejecutor local autenticado para actualizaciones de guests, reinicio de red y despliegue; no hay botones falsos. Captura `docs/capturas/real-t26-palendev-token-estado.png`. |
| T-27 | **Actividad con detalle emergente + tráfico real por dispositivo** | Codex | Codex | bloqueada | Desplegada en CT 111, revisión `d5f74c7`. Detalles de eventos y registro real de backups `vzdump` funcionan. En producción hay tasa RRD para lab01, sunny y 15 guests. PC `192.168.1.188` y Raspberry `192.168.1.45` aparecen por ARP, sin tasa individual. P-18: habilitar NetFlow/Insight de solo lectura en OPNsense antes de mostrarlas como tráfico medido. |
| T-28 | **Estabilizar memoria y CPU del panel en LAB01**: encontrar crecimiento acumulado, limitar sondeos/concurrencia y aislar el servicio para que no presione al nodo | Codex | Codex | hecho | `a4bff18` desplegado en CT 111. Cierra cuerpos HTTP/SQLite, limita RRD a 60 s y reintentos de IP, y pone cuota systemd: MemoryHigh 320 MiB, MemoryMax 384 MiB, swap 64 MiB, CPU 70 %, 64 tareas y 256 descriptores. Validado en vivo: health 200, Proxmox 2 nodos/15 guests OK, 0 reinicios, 63 MiB actuales/68 MiB pico. 27 tests OK. |
| T-29 | **Alerta visual de saturación**: iluminar el borde global del panel cuando un nodo real supere el umbral de CPU, memoria o disco | Codex | Codex | hecho | Borde rojo con brillo suave al ≥90 % en nodos en línea; ignora métricas ausentes. Probado con umbral, CPU/RAM/disco y telemetría incompleta. Desplegado en CT 111; desde T-31 también se enciende ante cualquier alerta activa. |
| T-30 | **Alertas confiables y explicativas**: distinguir claramente el modo demo, quitar fallos simulados que contradicen servicios reales, enriquecer el detalle de eventos e identificar la Raspberry Pi por su nombre de red | Codex | Codex | hecho | `a62ab87` desplegado: demo rotulada, falso fallo de link eliminado, Actividad muestra destino/resultado/latencia/contexto. Raspberry identificada como Pi 3 Model B Rev 1.2 · AdGuard, 1 GB RAM, con check SSH real. Link HTTP 301 sigue arriba; umbral de latencia elevado de 500 ms a 1 s. |
| T-31 | **Panel operativo completo**: retirar el modo demo, mantener visibles todas las pestañas aunque las integraciones estén apagadas, iluminar el marco con cualquier alerta activa y revisar consumo RAM del host solicitado | Codex | Codex | en curso | `a89dfcd` desplegado en CT 111. Modo demo retirado; todas las pestañas visibles; borde global para alertas activas y desconexión. Capturas reales: `docs/capturas/real-t31-workflows.png` y `real-t31-canal.png` (1280×400). Proxmox en `sunny`: RAM 30.7/32.5 GB; TrueNAS 11.7/12.8 GB, ubuntu-docker 8.1/8.6 GB y home-assistant 4.0/4.3 GB. La llave SSH disponible no autentica en sunny ni VM110; falta telemetría interna para distinguir uso de procesos y caché, así que no se cambiaron asignaciones de RAM. |
| T-32 | **Canal y métricas de Raspberry**: habilitar YouTube con secreto local, nombrar el equipo «Raspberry Pi 3 Model B» y presentar CPU/RAM medidas por un agente LAN sin dependencias | Codex | Codex | en curso | `64064ee` desplegado al CT 111. Raspberry en línea; `/api/status` ya entrega CPU y RAM reales (última muestra 0 % CPU, 42.1 % RAM, ~399 MB/949 MB). YouTube recibe una clave pero Google la rechaza con `keyInvalid`; falta sustituirla por una API key válida. Captura real `docs/capturas/real-t32-servidores.png`; comprobación de telemetría desde el CT HTTP 200. |
| T-33 | **Panel útil en grabación y operación**: tráfico real OPNsense/PC/Raspberry, filtro de caídas, métricas verificables de newsletter, llamada visual de suscripción, navegación superior y evaluación de energía en sunny | Codex | Codex | en curso | Filtro, navegación, CTA y métricas newsletter corregidos; agentes Pi y PC entregan CPU/RAM/red reales. Tasas OPNsense ahora confirmadas en T-34. Energía pendiente de modelo CPU y diagnóstico del host sunny. Sin tasas ni consumo inventados. Capturas 1280×400 `docs/capturas/real-t33-*.png`. |
| T-34 | **Telemetría de OPNsense y flujos del homelab**: configurar API local sin exponer secretos; mostrar tráfico medido, y reemplazar GitHub Actions por relaciones reales entre nodos, guests y checks | Codex | Codex | hecho | `448c157` desplegada en CT 111. Workflows muestra topología real de 2 nodos y 15 guests; PC/Raspberry usan agentes y OPNsense entrega tasas reales de LAN, RED_BASICA y WAN. Se ajustó el parser a los nombres `bytes received`/`bytes transmitted` del endpoint (Homarr usa este mismo formato), conservando compatibilidad con `inbytes`/`outbytes`. TLS verificado; key/secret permanecen en `secrets.env`. |
| T-35 | **Ajustes visuales y monitor de nodos**: Workflows como araña/topología radial; Canal centrado en métricas de interacción; Red muestra solo WAN; retorno a Inicio tras 5 min; revisar y seguir RAM de los nodos y fallos de Servidores | Codex | Codex | hecho | `5c2c327` desplegada en CT 111. Workflows radial sin tarjetas; Canal muestra vistas, me gusta y comentarios sin texto técnico de sondeo; Red solo expone contadores WAN y su gráfica acumula muestras reales; Inicio vuelve tras 5 min. En la última consulta, ambos nodos online, checks de servidores y checks configurados en verde; sunny 26.5/30.3 GiB (87.5 %) con badge/alerta desde 85 %, lab01 10.7/15.5 GiB (69.1 %). Sin cambios de límites de memoria. Capturas 1280×400: `docs/capturas/real-t35-{workflows,canal,red,proxmox}.png`. |
| T-36 | **Canal, navegación y newsletter**: quitar texto técnico residual, hacer más visible el CTA de suscripción, dirigir apps/checks a su pestaña correspondiente y corregir el conteo real de suscriptores confirmados/pendientes; revisar RAM de sunny | Codex | Codex | hecho | `d7be1f6` desplegada en CT 111. Inicio enlaza Páginas, VMs·LXC y Servidores a su pestaña; las apps de palen.dev conservan page/API/server/red. El CMS ahora expone total y lista newsletter por separado: contactos 1 confirmado + 1 pendiente; newsletter 0 + 1. Canal consulta cada 60 s, el CTA ocupa mejor el recuadro y el texto “datos reales de YouTube” no aparece en la interfaz servida. Capturas 1280×400 `real-t36-{inicio,canal,palendev,proxmox}.png`. RAM actual: sunny 26.78/30.31 GiB (88.3 %), TrueNAS 10.87/11.94, ubuntu-docker 7.55/8 y Home Assistant 3.69/4; lab01 69.4 %. No cambié límites porque las métricas del hipervisor no separan caché/ARC de memoria de procesos. |
| T-37 | **Ajustar el borde por memoria a 95 % y preparar telemetría interna read-only de TrueNAS y ubuntu-docker; verificar newsletter/CMS** | Codex | Codex | en curso | Umbral desplegado en `6c18503`; `sunny` 88.0 %, `lab01` 69.6 %. Ubuntu Docker revisado por dentro: 34 contenedores. Se cambió qBittorrent a `SimplePreadPwrite` y se reinició solo ese contenedor. En la muestra posterior, uso del contenedor ≈45 MiB, tablas de páginas de la VM bajaron de ≈1.09 GiB a ≈90 MiB y `MemAvailable` subió de ≈4.7 a ≈5.35 GiB; los 34 contenedores siguen activos y sin OOM. Requiere seguimiento para confirmar que el ahorro se mantiene. Home Assistant System monitor instalado; última lectura ≈1.54 GiB usados, 2.32 GiB libres (39.9 %) y swap ≈213 MiB. Token local, no se añadió al repositorio ni a secrets.env. En Proxmox se habilitó ballooning sin reiniciar: VM 110 7/8 GiB y VM 120 Home Assistant 3/4 GiB. sunny pasó de 27.10/30.31 GiB (89.4 %) tras el ajuste a 26.50/30.31 GiB (87.4 %) en la lectura siguiente; swap de host sigue en 6.21/8 GiB. El cambio es efectivo en vivo, aunque falta seguimiento bajo cargas variables. TrueNAS aún requiere credenciales de lectura. CMS verificado. Capturas `real-t37-{inicio,servidores,palendev}.png`. |
| T-38 | **Workflows: mejorar el diagrama araña con iconos vectoriales legibles y movimiento de estado** | Codex | Codex | hecho | SVG diferenciados para Homelab, nodos Proxmox, VMs y LXC; checks asociados por IP visibles en la gráfica. Pulso animado solo para estados en línea; enlaces estáticos para no sugerir tráfico no medido. `4ddea2b` desplegado al CT 111; `/api/health` confirmó v3.3.0/rev `4ddea2b`. Captura real 1280×400: `docs/capturas/real-t38-workflows.png`. |
| T-39 | **Workflows interactivo**: animar enlaces activos, abrir detalles de Homelab/nodos/VMs/LXC, mostrar logo local de palen.dev y respetar modo grabación | Codex | Codex | hecho | Enlaces con movimiento solo cuando el nodo y el guest informan estado en línea; root usa el logo local de palen.dev. Root, nodos y los 15 guests abren detalles accesibles con teclado/toque y datos actuales de Proxmox (IP, CPU, RAM, estado; sin lectura se etiqueta). Modo grabación verificado también en el popup: 0 IPs visibles. `546f892` desplegado al CT 111; `/api/health` confirma v3.3.0/rev `546f892`. Captura real 1280×400: `docs/capturas/real-t39-workflows.png`. |
| T-40 | **Ajustar el diseño de Workflows y sus ventanas emergentes** según las referencias visuales adjuntas, sin cambiar otras pestañas | Codex | Codex | hecho | `f845b2d` desplegado en CT 111; `/api/health` confirma v3.3.0/rev `f845b2d`. Capturas reales 1280×400 en `docs/capturas/real-t40-*.png`. Solo cambian la araña, sus modales y la referencia de caché; no se alteraron las otras pestañas. |
| T-41 | **Desplegar y verificar en vivo el rediseño fiel de Workflows**: topología, detalle de VM/nodo, «Ver detalles» y modo grabación | Jordan | Codex | hecho | Rama `rama/eloquent-hawking-9n1dfi`, commit `114a5dc` desplegado al CT 111. Health v3.3.0/`114a5dc`; Workflows muestra 2 nodos y 15 guests. VM 105 y nodo lab01 abren fichas con datos actuales; «Ver detalles» llega a Servidores y abre la VM. Modo grabación probado con 0 IPv4 visibles y restaurado a apagado. Capturas reales 1280×400: `real-t41-{workflows,vm,nodo,ver-detalles,grabacion}.png`. |
| T-42 | **Canal con logo, suscriptores y «Suscríbete»**: desplegar y verificar avatar real de YouTube y ficha a 1280×400 | Jordan | Codex | hecho | `d7a9e8b` desplegado; parche `fe1b4bf` añade `HEAD` para el avatar. CT 111: `/api/youtube/avatar` responde 200 `image/jpeg` (87,262 bytes) después del sondeo; `/api/health` v3.3.0/rev `fe1b4bf`. Canal real Jordan Tech RD, avatar cargado (800 px), 90 suscriptores, CTA y métricas. Captura `docs/capturas/real-t42-canal.png` (1280×400). |
| T-45 | **Yayen en el Inicio**: desplegar y verificar en la mini PC el asistente (dos hojas), su globo, el menú en órbita, la nube de respuestas, la voz y el modo ligero | Jordan | Codex | por desplegar | Ver bitácora 2026-10-14. Comprobar a 1280×400: cara/insignia según el estado, toque → opciones con respuestas locales, mantener → aviso «Hermes aún no está enlazado», «Grabar» activa el modo grabación, cierre a los 45 s. Capturas `preview-t45-*` (datos de ejemplo). |
| T-19 | **Última copia**: tareas `vzdump` de Proxmox (`/nodes/{n}/tasks?typefilter=vzdump`) para la tarjeta de Actividad | Codex | Codex | hecho | Verificado que Proxmox devuelve tareas `vzdump` correctas; se consulta en ambos nodos. |

### T-01 · pasos para crear el LXC (Codex)

1. **Elegir una IP fija libre** (en LAB01, `ssh root@192.168.1.250`):
   ```bash
   ip route | grep default                       # puerta de enlace = OPNsense
   grep -rhoE 'ip=192\.168\.1\.[0-9]+' /etc/pve/nodes/*/lxc/*.conf | sort -u   # IPs ya usadas por CT
   for i in $(seq 20 99); do ping -c1 -W1 192.168.1.$i >/dev/null && echo "ocupada .$i"; done
   ip neigh | grep 192.168.1.                      # equipos vistos recientemente
   ```
   - Mira en OPNsense el rango DHCP de la LAN y elige una IP **fuera** de ese rango.
   - Debe no responder al ping, no aparecer en `ip neigh` y no estar en ninguna config de Proxmox.
   - Evita las ya conocidas: `.220`, `.242`, `.250`, `.251` y `.253`.
2. Crear el CT: `git clone https://github.com/palendev/dashboard-homelab-jmts.git /root/dashboard-homelab-jmts`, luego `cd /root/dashboard-homelab-jmts` y `IP=192.168.1.X/24 GW=<puerta> bash deploy/lxc/crear-lxc.sh`. Almacén: el que usen los otros CT (`pvesm status`; por defecto `local-lvm`).
3. **Reservar la IP en OPNsense**, para que nadie más la reciba:
   - Saca la MAC del CT: `pct config <CTID> | grep hwaddr`.
   - Crea la reserva según el servicio DHCP que use OPNsense: *Kea DHCP → Reservations*, *ISC DHCPv4 → LAN → Static mappings* o *Dnsmasq → Hosts*.
   - Si OPNsense no es accesible por API, deja anotado el paso para que lo haga Jordan.
4. Copia `/etc/homelab-panel/config.json` desde `config.example.json` (ya trae las IPs reales) y comprueba cada check con `curl` desde el CT. Ajusta los `Host` que NPM no tenga dados de alta (p. ej. `filem.de`, `palen.dev`).
5. En `secrets.env`: `API_WEB_TOKEN` y `AGENTE_TOKEN` del `.env` de la VM 105. `PROXMOX_*` ya los pone el script. GitHub y YouTube se quedan apagados.
6. Si `ufw` de la VM 105 solo deja entrar a `192.168.1.0/24`, el CT ya está dentro. JM Employee Core (`:8443`) solo acepta a NPM, por eso se prueba vía NPM.
7. Abre `http://192.168.1.X:8080` desde el iPad y revisa cada pestaña.
8. Anota en la bitácora la IP, el CTID y la MAC finales, si la reserva en OPNsense quedó hecha, y qué checks hubo que cambiar.

### T-11 · diseño de los botones de encendido

- **Servidor**: `POST /api/unlock {pin}` → token de 5 min en memoria. `POST /api/action {token, kind, …}` con `kind` = `proxmox.power` (`op`: `start`, `shutdown` o `reboot`; nunca `stop` forzado) o `github.run` (`op`: `rerun`, `failed` o `cancel`).
- **Seguridad**:
  - PIN en `PANEL_PIN` (secrets.env); sin PIN, las acciones están apagadas.
  - 5 PIN erróneos bloquean 5 min. Comparación en tiempo constante.
  - Cabecera `X-Panel: 1` contra CSRF y cuerpo de 4 KB como máximo.
  - Solo se actúa sobre VMs y runs presentes en el último sondeo.
  - **Control total**: todas las VMs/LXC se pueden encender, apagar y reiniciar.
  - Las de `proxmox.critical` (por defecto `[105, 200]`) piden una segunda confirmación: mantener pulsado el botón 2 s.
  - Apagar el propio CT del panel avisa de que la pantalla perderá la conexión.
  - "Apagar" usa `shutdown` (ordenado). Si la VM no responde en 60 s, ofrecer "Forzar apagado" (`stop`), también con PIN.
  - Cada acción va a Actividad (`source: "accion"`) y al journal.
- **Permisos**:
  - Proxmox: el rol `PanelOperador` (`VM.Audit`, `VM.PowerMgmt`, `VM.GuestAgent.Audit`) para `panel@pve`, además de `PVEAuditor`. Añádelo en `crear-lxc.sh`. En Proxmox 8 el agente usa `VM.Monitor` en lugar de `VM.GuestAgent.Audit`.
  - GitHub (opcional, apagado): relanzar o cancelar workflows solo si algún día se enciende.
- **UI**:
  - Hoja de confirmación con teclado numérico táctil (botones de 56 px o más).
  - Botones en el detalle de cada VM y workflow; el de apagar, en rojo.
  - Aviso emergente con el resultado.
  - En Ajustes: "Bloquear ahora" y tiempo restante.
  - En la demo, el PIN es `1234`.

### T-13 · IPs y modo grabación

- **Servidor**: añadir `ips: ["192.168.1.x", …]` a cada guest de Proxmox (cambio de contrato: §4 y tests).
  - LXC: `GET /nodes/{n}/lxc/{vmid}/interfaces` y, como respaldo, el `ip=` de `/lxc/{vmid}/config`.
  - QEMU: `GET /nodes/{n}/qemu/{vmid}/agent/network-get-interfaces` (necesita el agente invitado) y, como respaldo, `ipconfig0` de cloud-init si existe.
  - Refrescar las IPs cada 2 min, no cada 15 s.
- **UI**: la IP va visible en cada tarjeta de VM/LXC y en su detalle.
- **Modo grabación**:
  - Interruptor en la barra superior (icono de ojo) y en Ajustes.
  - Al activarlo, **todas** las IPv4 y MAC de la pantalla (tarjetas, detalles, descripciones, Ajustes, eventos) pasan a `•••.•••.•••.•••`. Hazlo en un único sitio: un pase sobre los nodos de texto tras cada render y al abrir la hoja.
  - Se guarda por pantalla (`localStorage`). Mientras está activo se ve un indicador "Grabando · IPs ocultas" para no olvidarlo.
  - Por defecto, desactivado.

## 10. Preguntas abiertas para Jordan

| ID | Pregunta | Respuesta |
|---|---|---|
| P-01 | Pantalla y montaje | **Respondida**: Wisecoco 7,84″ 1280×400, rack 10″ 2U, horizontal (enlace de AliExpress del 08/10). |
| P-02 | ¿URLs de JM Fideliza, JM Employee, TrueNAS y la IP de LAB01? | **Resuelta (de los repos)**: LAB01 `192.168.1.250`; JMF VM 200 `192.168.1.251`; JME Core `192.168.1.253:8443`. Falta TrueNAS y saber si hay más nodos. |
| P-03 | ¿Avisos al móvil? ¿Por qué canal (ntfy, Telegram, correo)? | |
| P-04 | ¿Proxmox respalda con vzdump a TrueNAS, con PBS u otra cosa? | |
| P-05 | Canal de YouTube | **Respondida**: JordanTechRD (`@JordanTechRD`). |
| P-06 | Colores del canal | **Respondida**: los mismos de JMTS. |
| P-07 | ¿Botones de acción? | **Respondida**: sí, el panel es interactivo (T-11). |
| P-08 | ¿Qué VMs/CT se pueden apagar? | **Respondida**: todas (control total). 105 y 200 piden doble confirmación. |
| P-09 | IP del CT del panel | **Respondida**: Codex elige una IP fija libre fuera del rango DHCP y se reserva en OPNsense. |
| P-11 | ¿Más máquinas en Infraestructura (APP01, Core01…)? ¿Servidores Debian sin Proxmox? | **Respondida**: eran solo de referencia; por ahora no hay más máquinas que las actuales. |
| P-10 | ¿Qué servicio DHCP usa OPNsense (Kea, ISC o Dnsmasq) y cuál es el rango de la LAN? | Jordan confirma usar `.30` dentro de `192.168.1.0/24` y ajustar DHCP después. La reserva queda pendiente; OPNsense exige aceptar manualmente su certificado local. |
| P-12 | ¿Qué VM no productiva puedo reiniciar para terminar la prueba T-21 sin tocar 105 ni 200? | Pendiente de Jordan. El panel muestra 100 TrueNAS, 110 ubuntu-docker, 120 home-assistant y 130 palen-jmts; no hay una VM identificada como desechable/de pruebas. El diálogo ya confirmó que guardar «Solicitar PIN» apagado pide el PIN actual. Jordan debe introducirlo en el diálogo abierto; no compartirlo por chat. |
| P-13 | ¿Cuál es el nombre de la interfaz WAN de OPNsense y cuándo quedará habilitada la API de solo lectura? | Jordan indicó que Hermes conoce la API. La consulta local a Hermes falló por SSH sin respuesta; aún faltan interfaz, endpoint y credencial para CT 111. No guardar claves en git ni compartirlas por chat. |
| P-14 | Sincronizar token de solo lectura del CMS de palen.dev | **Resuelta**: Jordan ejecutó `deploy/lxc/sincronizar-token-palendev.sh`; API del CMS y panel autenticaron correctamente. |
| P-15 | ¿Puedes poner una credencial de solo lectura de OPNsense y confirmar el nombre de WAN? | Los endpoints API consultados sin autenticación redirigen al login. La LAN conocida es `192.168.1.1` según `config.lab.json`; la IP WAN necesita lectura autenticada. Guardar la clave solo en `secrets.env`. |
| P-16 | ¿Qué ejecutor local autorizamos para actualizaciones de guests, reinicio de red y despliegue del panel? | La llave SSH disponible solo autentica en CT 111 como `jordan`; LAB01 rechaza acceso root por llave. Proxmox solo da inventario/energía al panel hoy. No habilitar botones falsos ni conceder shell root al proceso web; instalar un agente local con comandos limitados y token autenticado. |
| P-17 | ¿Hay credencial local de solo lectura para listar hosts de Nginx Proxy Manager? | `GET http://192.168.1.221:81/api/nginx/proxy-hosts` devuelve HTTP 403 sin autenticación. El check actual solo comprueba `/api/`; hace falta una credencial de lectura para descubrir automáticamente nuevos subdominios. |
| P-18 | ¿Habilitamos NetFlow/Insight de solo lectura en OPNsense para medir tráfico por equipo? | Pendiente. Hoy se detectan por ARP la PC `192.168.1.188` y la Raspberry `192.168.1.45`, pero ARP no aporta bytes/segundo. El panel muestra tasas únicamente cuando recibe contadores reales de Proxmox o del router. |
| P-19 | ¿Cuál es el modelo exacto de la Raspberry Pi `raspi-adguard.local` (`192.168.1.45`)? | **Respondida por Jordan**: Raspberry Pi 3 Model B Rev 1.2, 1 GB RAM. |
| P-20 | ¿Podemos activar NetFlow/Insight en OPNsense y cuál es la interfaz WAN? | API local de solo lectura disponible según Jordan, pero no hay endpoint/credencial configurados en el panel ni acceso utilizable a Hermes desde este equipo. Para OPNsense se puede leer `/api/diagnostics/traffic/interface`; por equipo hace falta habilitar NetFlow/Insight (evitar el endpoint top-talkers basado en `iftop`, que puede elevar carga). Captura y credenciales solo en LAN/secrets.env; no mostrar tasas hasta recibir datos reales. |
| P-21 | Permitir al panel leer el agente local de la PC | El agente read-only corre como servicio de usuario y solo acepta consultas desde `192.168.1.30`. UFW está activo y el CT no alcanza `192.168.1.188:9123`. En la PC ejecutar: `sudo ufw allow from 192.168.1.30 to any port 9123 proto tcp comment 'HomeLab metrics read-only'`. Después Codex fuerza el siguiente check del panel. |
| P-22 | ¿La huella del certificado OPNsense coincide con la mostrada en su certificado local? | Antes de instalar la confianza en el CT, compara SHA-256 `AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99` con la que muestra el certificado OPNsense. Si coincide, el script de confianza local solicita escribir `CONFIRMO`. |
| P-23 | ¿Habilitamos/consultamos telemetría interna read-only en TrueNAS 100 y ubuntu-docker 110 para separar procesos, ARC/caché y memoria realmente disponible antes de ajustar RAM? | En progreso: acceso SSH previo a VM 110 como `jordan` permitió lectura y el cambio acotado de qBittorrent autorizado por Jordan; en la muestra posterior `MemAvailable` ≈5.35 GiB y 0 OOM. En esta sesión SSH ya no autenticó, por lo que no pude repetir lectura interna. Proxmox ahora permite ballooning: VM 110 7/8 GiB, VM 120 3/4 GiB; cambios aceptados en caliente y verificados en Hardware, sin reinicio. sunny bajó de 27.10/30.31 GiB (89.4 %) a 26.50/30.31 GiB (87.4 %) en lecturas sucesivas; swap 6.21/8 GiB. Falta observar el comportamiento con cargas variables. TrueNAS `.210` no acepta SSH y falta API key read-only. Home Assistant API `.230:8123` autenticada por token local; System monitor indica 1.54 GiB usados, 2.32 GiB libres y 39.9 % usada. |

## 11. Bitácora
- 2026-10-14 · Jordan · T-45 · Quitada la X del panel de Yayen (un toque abre, otro cierra). Huecos para Hermes y la voz local en `secrets.env.example` (`HERMES_URL`, `HERMES_CHAT_PATH`, `HERMES_TOKEN`, `HERMES_MODEL`, `YAYEN_STT_URL`, `YAYEN_TTS_URL`, `YAYEN_TTS_VOICE`) y en `config.lab.json → yayen` como `${VARIABLE}` (el servidor aún no los usa). `deploy/instalar.sh` ahora **añade al final del `secrets.env` existente las claves nuevas que falten** (con el valor de ejemplo, vacías las secretas) y nunca cambia las que ya tienen valor; probado dos veces seguidas sin duplicar. Guía: `docs/YAYEN.md`. **Codex:** al desplegar, confirmar que el CT muestra «claves nuevas añadidas» y avisar a Jordan para que rellene `HERMES_*`.
- 2026-10-14 · Jordan · T-45 · Ajustes pedidos por Jordan: Yayen habla como persona (frases cortas y variadas: «Todo está bien, Jordan. Todo en orden.», «Mira, Jordan: X está caído…»; la voz lee solo la frase, no el título). «¿Qué falla?» pasa a **«¿Qué hay de nuevo?»**: primero lo que falla y, si no hay nada, «todo bien» más lo interesante del día (comentarios nuevos de YouTube, un servicio que volvió, la última noticia, la última copia). **Un toque abre y otro toque cierra** (sobre Yayen, la nube o el fondo; la X sigue como alternativa); **mantener pulsado** = Hermes, también desde el Yayen grande. Voz elegida para más adelante: **«Digital»** (Piper es-mls_10246 +2 semitonos, tempo 1,03, coro y eco leves).
- 2026-10-14 · Jordan · T-45 · **Yayen en el Inicio** (diseño aprobado por Jordan en un prototipo). Nuevo `static/js/yayen.js` (no es pestaña: lo monta Inicio) en lugar del cuadro de estado: personaje con dos hojas, globo con borde azul→morado y la insignia verde/ámbar/roja (el morado sigue sin indicar estado). La cara y el texto salen de `Dash.overall()`: en orden rota frases con datos reales (páginas/APIs, suscriptores, última noticia, RAM del nodo más cargado), con fallo nombra el primero y el globo lleva a él; de noche (horario de atenuación) duerme; en modo grabación lleva gafas. **Un toque**: capa con 7 opciones en órbita (Revisar todo, ¿Qué falla?, Servidores, Grabar, palen.dev, Redes, Descansa) que responden **en local** con `/api/status` dentro de una nube blanca de pensamiento; si la respuesta apunta a una pestaña, tocar la nube lleva allí. «Grabar» usa `Dash.saveSettings({recording})`. Voz con `speechSynthesis` del navegador (botón «Voz», preferencia en `localStorage` de esa pantalla); la voz propia con Piper local queda pendiente. **Mantener pulsado** (0,45 s): modo Hermes; como Hermes aún no está enlazado, solo lo avisa y **no abre el micrófono**. Modo ligero automático (`deviceMemory ≤ 2` o ≤ 2 núcleos): sin animaciones continuas ni brillos. La capa se cierra sola a los 45 s o al cambiar de pestaña. Sin cambios en el servidor ni en `/api/status`. Capturas con datos de ejemplo: `docs/capturas/preview-t45-{inicio-noche,inicio-fallo,menu,nube,hermes}.png`. 39 tests Python y `node --check` OK.
- 2026-10-09 · Codex · T-42 · Desplegué `rama/eloquent-hawking-9n1dfi` commit solicitado `d7a9e8b` al CT 111. El primer sondeo real de YouTube obtuvo `Jordan Tech RD` y su avatar; detecté que `curl -I` devolvía 404 porque faltaba manejar `HEAD`, añadí la ruta y la prueba automatizada en `fe1b4bf`, y desplegué ese parche. Verificado en el CT: `HEAD /api/youtube/avatar` → 200 `image/jpeg`, 87,262 bytes; health v3.3.0/rev `fe1b4bf`. A 1280×400 el Canal presenta el logo real (imagen 800×800), @jordantechrd, 90 suscriptores, «Suscríbete» y métricas reales. Captura: `docs/capturas/real-t42-canal.png`. 34 pruebas Python y `node --check` pasaron.
- 2026-10-09 · Codex · T-41 · Desplegué en CT 111 la rama `rama/eloquent-hawking-9n1dfi`, commit `114a5dc`, que incluye `codex/panel-local` hasta `8f98413`. `/api/health` confirma v3.3.0/`114a5dc`; `/api/status` muestra 2 nodos y 15 guests. A 1280×400 confirmé el mapa real; VM 105 `jmts` mostró IP `192.168.1.242`, CPU 3 %, RAM 3.1/4.0 GB y uptime 8d 17h. El nodo lab01 mostró IP `192.168.1.250` y su ficha sin desbordarse. «Ver detalles» abrió Servidores y la ficha de VM 105. Activé modo grabación: la IP de la VM y todas las IPv4 quedaron ocultas (0 visibles); lo restauré apagado y `/api/status` confirma `recording: false`. Capturas: `docs/capturas/real-t41-{workflows,vm,nodo,ver-detalles,grabacion}.png`.
- 2026-10-09 · Codex · T-40 · Adapté Workflows a las referencias adjuntas: columna de guests a cada lado, nodos y HomeLab en el eje central, logo wordmark de palen.dev en lugar del icono central y enlaces curvos animados según disponibilidad real. Rediseñé las hojas emergentes con estado visible, IP centrada, RAM usada con barra contra la asignada y tarjetas para CPU, RAM total, uptime, nodo, tipo e ID. El cierre del pie ahora funciona. Verifiqué el enmascarado en modo grabación con cero IPv4 visibles en página y popup; en producción el modo quedó apagado. Los datos de métricas vienen del inventario Proxmox, sin valores inventados. Solo se modificaron `workflows.js`, el bloque CSS de Workflows y las referencias de caché en `index.html`. Capturas 1280×400: `docs/capturas/real-t40-{workflows,home,node,vm,lxc}.png`; previews locales en `preview-t40-*`. `f845b2d` desplegado al CT 111; `/api/health` confirma v3.3.0/rev `f845b2d`. 32 tests Python y sintaxis de todos los JS pasan.
- 2026-10-09 · Codex · T-40 · Reclamada para adaptar solamente Workflows y sus ventanas emergentes a las cuatro referencias visuales adjuntas.
- 2026-10-09 · Codex · T-39 · Los enlaces de Workflows ahora mueven segmentos únicamente cuando el nodo y su guest están en línea; la animación señala disponibilidad de la relación, no volumen de red. Añadí el logo local de palen.dev al nodo raíz y fichas interactivas para el resumen, nodos Proxmox, cada VM y LXC. Las fichas muestran IP, CPU, RAM, estado y otros datos disponibles del inventario; valores ausentes se indican como no reportados. Verifiqué a 1280×400 un nodo, una VM, un LXC y el resumen. Con modo grabación activo, la IP del popup quedó enmascarada y no hubo IPv4 visible; restauré la opción apagada. `546f892` desplegado; health confirma v3.3.0/rev `546f892`. Captura real: `docs/capturas/real-t39-workflows.png`.
- 2026-10-09 · Codex · T-39 · Reclamada. Añadir movimiento a las relaciones activas y ventanas de detalle en la araña para el logo/HomeLab, los dos nodos y cada VM/LXC. Mostrar valores solo desde Proxmox y asegurar que el enmascarado global cubra las IPs que aparezcan en las hojas emergentes.
- 2026-10-09 · Codex · T-38 · Rediseñé la araña de Workflows con iconos SVG propios para Homelab, nodos Proxmox, VMs y contenedores LXC. Los checks solo aparecen junto al equipo cuando su IP coincide con la del inventario; el pulso se limita a equipos cuyo estado real está en línea y las líneas no se animan como tráfico. `4ddea2b` se desplegó al CT 111 y `/api/health` confirmó v3.3.0/rev `4ddea2b`; la vista real a 1280×400 muestra los 2 nodos y 15 guests. Captura: `docs/capturas/real-t38-workflows.png`.
- 2026-10-09 · Codex · T-37 · Revisé ambos guests en Proxmox y confirmé dispositivo VirtIO de ballooning activo, pero mínimos iguales a los máximos. Ajusté solo el mínimo, conservando el máximo: ubuntu-docker VM 110 de 8 a 7 GiB y Home Assistant VM 120 de 4 a 3 GiB. Proxmox confirmó los rangos `7.00/8.00 GiB` y `3.00/4.00 GiB` en Hardware; no se reinició ninguna VM. System Monitor de Home Assistant siguió respondiendo: 1,537 MiB usados, 2,318 MiB libres (39.9 %). sunny informó 27.10/30.31 GiB (89.41 %) poco después y 26.50/30.31 GiB (87.43 %) en la lectura siguiente; swap de host 6.21/8 GiB. El rango de ballooning está activo, aunque falta seguimiento bajo cargas variables. SSH a VM 110 no autenticó en esta sesión, así que no repetí la lectura interna.
- 2026-10-09 · Codex · T-37 · Desde la UI de Home Assistant agregué la integración oficial integrada System monitor y habilité las entidades de memoria usada/libre/porcentaje, CPU y swap. Verificación por API local: 1,553.6 MiB usados, 2,301.1 MiB libres, 40.3 % de memoria, CPU 7 % y swap 213.3 MiB; las lecturas son variables y se actualizaron durante la consulta. Token en archivo local privado; no se mostró ni se copió al panel. No instalé add-ons ni reinicié Home Assistant.
- 2026-10-09 · Codex · T-37 · Jordan guardó localmente un token de Home Assistant; se validó `GET /api/` (HTTP 200) y se consultaron 439 estados de entidades sin imprimir el token. No se encontraron sensores de memoria/CPU del host (solo resúmenes de Proxmox/Docker y temperatura de la PC). Para obtener la telemetría interna, habrá que habilitar los sensores correspondientes de System monitor; sus valores estarán disponibles en la API de estados.
- 2026-10-09 · Codex · T-37 · Optimización reversible de qBittorrent en VM 110: guardé copia `qBittorrent.conf.before-simple-pread-20261009T202708Z`, configuré `Session\DiskIOType=SimplePreadPwrite` y reinicié únicamente qBittorrent. Tras estabilizar: contenedor ≈45 MiB frente a 2.49 GiB justo antes del cambio; tablas de páginas ≈90 MiB frente a 1.09 GiB; `MemAvailable` ≈5.35 GiB frente a ≈4.7 GiB; CPU se estabilizó en ≈17 %. Los 34 contenedores siguen activos, reinicios inesperados 0 y eventos OOM 0. Son muestras antes/después, queda observar estabilidad bajo carga. Home Assistant VM 120: HTTP API pide autenticación y SSH está cerrado; no se ha cambiado allí nada. Pendiente que Jordan habilite el add-on oficial Terminal & SSH con llave pública.
- 2026-10-09 · Codex · T-37 · Diagnóstico interno de ubuntu-docker, con comandos de lectura. Hay 34 contenedores; qBittorrent lidera con 3.4 GiB en `docker stats`. Proceso con ~3.50 GiB RSS, casi todo `RssFile` (3.51 GiB mapeados, ~19 MiB `RssAnon`) y ~1.00 GiB de tablas de páginas; cgroup 5.44 GiB, con 4.31 GiB de `file`. `free` indica 4.9 GiB disponibles; swap 3.6 GiB ocupada, sin swap-out en muestra de 10 s y presión PSI reciente menor a 0.3 %; 0 eventos OOM. Los 34 contenedores carecen de límite individual. qBittorrent no fija `DiskIOType`/caché en config; su backend predeterminado en 64-bit suele usar mmap. QEMU guest agent no está instalado; dispositivo virtio-balloon sí está enlazado. No modifiqué configuración. Home Assistant requiere token API y TrueNAS API key read-only. |
- 2026-10-09 · Codex · T-37 · Revisión adicional de ubuntu-docker y Home Assistant, solo lectura. VM 110 (`192.168.1.220`) sigue ejecutando con 7.53/8 GiB reportados por Proxmox (94.2 %); SSH con la llave disponible es rechazado para `jordan` y `ubuntu`, y Docker API `2375`, métricas `9323`/`9100` no están expuestas. Home Assistant VM 120 (`192.168.1.230`) informa 3.70/4 GiB (92.4 %); API `8123` requiere autenticación (401) y SSH está cerrado. No se pudo ver inventario, límites ni `docker stats`, por lo que no recomiendo optimizar o detener servicios sin lectura interna. Actualizado P-23; se necesita acceso de solo lectura limitado para continuar.
- 2026-10-09 · Codex · T-37 · Revisión adicional de ubuntu-docker y Home Assistant, solo lectura. VM 110 (`192.168.1.220`) sigue ejecutando con 7.53/8 GiB reportados por Proxmox (94.2 %); SSH con la llave disponible es rechazado para `jordan` y `ubuntu`, y Docker API `2375`, métricas `9323`/`9100` no están expuestas. Home Assistant VM 120 (`192.168.1.230`) informa 3.70/4 GiB (92.4 %); API `8123` requiere autenticación (401) y SSH está cerrado. No se pudo ver inventario, límites ni `docker stats`, por lo que no recomiendo optimizar o detener servicios sin lectura interna. Actualizado P-23; se necesita acceso de solo lectura limitado para continuar.
- 2026-10-09 · Codex · T-37 · Umbral de alerta crítica de RAM cambiado a 95 % (advertencia ámbar desde 70 %) en Inicio, Servidores y alerta global; commit `6c18503` desplegado a CT 111, `/api/health` confirma v3.3.0/rev `6c18503`. Prueba de frontera: 94.9 % no genera saturación y 95 % sí; captura real a 1280×400 confirma borde global apagado. Estado medido: `sunny` 26.68/30.31 GiB (88.0 %), `lab01` 10.79/15.50 GiB (69.6 %); mayores guests de sunny: ubuntu-docker 7.53/8 GiB (94.2 %), TrueNAS 10.86/11.94 (91.0 %), home-assistant 3.70/4 (92.4 %). Métricas de procesos/cache no disponibles con acceso actual; P-23 sigue abierta, sin cambios de límites. CMS sano y reciente: 50 RSS, 2 blogs, 1 contacto confirmado global (no suscrito a newsletter), lista newsletter 0 confirmados/1 pendiente; cola 0 pendientes/0 fallidos. El endpoint implementa esos conteos según `Subscriber.status` y `Subscriber.newsletter`; no se modificó ninguna preferencia. Capturas reales 1280×400: `real-t37-inicio.png`, `real-t37-servidores.png`, `real-t37-palendev.png`.
- 2026-10-09 · Codex · T-36 · `d7be1f6` desplegada al CT 111; `/api/health` confirma v3.3.0/rev `d7be1f6`. Se confirmó en el CMS (VM palen) que había 1 contacto `confirmado` para cursos (sin marcar newsletter) y 1 `pendiente` de la lista newsletter; el endpoint ahora devuelve ambos totales y la lista por separado. CMS healthy tras reconstruir solo `news-cms`; API de estado responde con las cifras reales. La interfaz muestra ambas categorías, encuesta YouTube cada 60 s y conserva 90 suscriptores/887 vistas actuales; la API pública redondea subscriberCount a 3 cifras significativas. Tocar Páginas/VMs·LXC/Servidores desde Inicio y apps page/API navega a la pestaña correcta (prueba con Chromium); Canal ya no contiene el rótulo técnico; CTA ampliado. Capturas reales 1280×400: `real-t36-inicio.png`, `real-t36-canal.png`, `real-t36-palendev.png`, `real-t36-proxmox.png`. RAM: sunny 26.78/30.31 GiB (88.3 %, CPU 40.5 % durante la muestra), TrueNAS 10.87/11.94 (91 %), ubuntu-docker 7.55/8 (94.4 %), home-assistant 3.69/4 (92.3 %); lab01 10.76/15.50 (69.4 %). No cambié límites ni umbral; falta lectura interna de procesos/ARC/caché (P-23). 32 pruebas Python, sintaxis JS, compilación Python, JSON y `git diff --check` correctos. |
- 2026-10-09 · Codex · T-35 · `5c2c327` desplegada y subida a `codex/panel-local`; `/api/health` confirma v3.3.0/revisión y `/api/settings` conserva `autoHomeMinutes: 5`. Capturas 1280×400 con datos del CT en `real-t35-workflows.png`, `real-t35-canal.png`, `real-t35-red.png` y `real-t35-proxmox.png`. Workflows usa conexiones reales entre los nodos Proxmox y sus guests, no tarjetas; Canal deja métricas de vistas/me gusta/comentarios y elimina “datos reales/actualizado/consulta”; Red muestra únicamente WAN, con tasas RX/TX de OPNsense y gráfico sin muestras inventadas; Servidores compacta las tarjetas para mostrar lab01 y sunny a la vez y destacar RAM ≥85 %. En vivo: lab01 69.1 %, sunny 87.5 %; ambos nodos, los checks configurados y los checks físicos PC/Raspberry están en línea. El borde rojo avisa por la RAM de sunny. No ajusté RAM de las VMs. 31 tests Python, sintaxis JS/shell, JSON y diff check pasan.
- 2026-10-09 · Codex · T-35 · Reclamada. Jordan solicita Workflows en forma de araña, Canal sin textos técnicos de consulta/actualización y con métricas de vistas/me gusta/comentarios, Red enfocada en WAN, retorno automático a Inicio a los 5 minutos y revisión continua de RAM en sunny. Primera lectura del CT: sunny 26.32/30.31 GiB (86.8 %), lab01 10.81/15.50 GiB (69.8 %); revisar incidencias reales de Servidores sin cambiar límites a ciegas.
- 2026-10-09 · Codex · T-34 · `448c157` desplegada y subida en `codex/panel-local`; `/api/health` confirma v3.3.0/revisión. Causa: el panel esperaba `inbytes`/`outbytes`, pero el endpoint normal devuelve `bytes received`/`bytes transmitted`, igual que consume Homarr. El parser ya admite ambos formatos. `/api/status` confirma interfaces LAN, RED_BASICA y WAN_DELANCER con tasas RX/TX reales tras la segunda muestra; en una muestra LAN registró ~1.33 MB/s RX y ~161 kB/s TX, WAN ~114 kB/s RX y ~1.29 MB/s TX. TLS validado; no se imprimieron ni modificaron credenciales. 31 pruebas Python y verificaciones JS/shell/JSON correctas.
- 2026-10-09 · Codex · T-34 · Reclamada. Jordan ejecutó el agente de métricas de la PC y generará una API key/secret de solo lectura de OPNsense. Sustituir GitHub Actions en Workflows por topología observada del homelab; conectar medición real de tráfico OPNsense sin desactivar validación TLS.
- 2026-10-09 · Codex · T-34 · `3d63f94` desplegada en CT 111 y subida a `codex/panel-local`; `/api/health` confirma v3.3.0/revisión. Verifiqué que Workflows carga 2 nodos y 15 VMs/LXC, y que Red carga en 1280×400. La PC `192.168.1.188` y la Raspberry `192.168.1.45` entregan tasas a través de sus agentes (la muestra cambia continuamente). OPNsense aún no tiene la key/secret; la integración queda sin activar, sin alertas de credenciales pendientes ni tasas inventadas. Capturas tomadas directamente del panel en vivo: `docs/capturas/real-t34-workflows.png`, `real-t34-red.png`. 30 pruebas Python, sintaxis JS/Python/shell y JSON pasan. |
- 2026-10-09 · Codex · T-34 · Revisión a petición de Jordan: `/api/status` indica credenciales configuradas, pero OPNsense no llega a autenticar porque falla antes el certificado TLS autofirmado. La hoja de certificado anuncia `OPNsense.internal` (sin SAN IP); la huella SHA-256 observada desde LAN es `AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99`. Nunca desactivé TLS ni mostré key/secret. Preparé URL por nombre, confianza aislada en `/etc/homelab-panel/opnsense-ca.pem` y el script `deploy/lxc/confiar-certificado-opnsense.sh`, que conserva las credenciales existentes y pide confirmar la huella; falta que Jordan la compare con OPNsense.
- 2026-10-09 · Codex · T-34 · `6064eb5` desplegada y subida. `/api/health` = 3.3.0/`6064eb5`; `/api/status` confirma que la integración tiene credenciales configuradas, pero no hay PEM local y la llamada no llega a autenticar. Cambié a `https://opnsense.internal`, configuré CA aislada y desplegué el asistente de confianza. El script para extraer el certificado público no requiere volver a ingresar la API key ni secret. Pendiente verificar la huella contra la que muestra OPNsense y correr el asistente.
- 2026-10-09 · Codex · T-34 · Confirmé que las dos variables de API sí están en el CT, pero la validación TLS impide todavía comprobar si la pareja es válida. El certificado de OPNsense es autofirmado y solo tiene SAN DNS `OPNsense.internal`; el CT no resuelve ese nombre. Configuré el panel para usar ese hostname con CA aislada y preparé un instalador que muestra la huella, exige compararla con el certificado local de OPNsense y preserva las credenciales actuales. Para extraer el PEM en la PC: `openssl s_client -connect 192.168.1.1:443 -servername opnsense.internal -showcerts </dev/null 2>/dev/null | openssl x509 -out ~/opnsense-internal.crt`; luego ejecutar el instalador solo si la huella coincide. |

Formato: `AAAA-MM-DD · agente · tarea · resumen`. Lo más reciente arriba.

- 2026-10-10 · Jordan · T-44 · Redes con lectores reales: Instagram (Graph API de Meta, tokens `IG…` con renovación automática cada 7 días o `EAA…` vía la página ligada: seguidores, comentarios de 24 h en las 5 últimas publicaciones y DM con actividad en 24 h si el token tiene el permiso) y TikTok (Display API: seguidores y comentarios de hoy por diferencia; sin DM porque la API no los da; token de 24 h renovado con el refresh token guardado en `DATA_DIR`). **X quitado** (Jordan no pagará su API). `tools/redes.py` (dentro del CT, como usuario del servicio, nunca imprime tokens): `instagram` comprueba qué ve cada token y `tiktok-url`/`tiktok-codigo` autorizan TikTok. Guía: `docs/REDES.md`. Secretos nuevos en `secrets.env.example`. 39 tests OK (Graph API simulada).

- 2026-10-10 · Jordan · T-43 · **Canal → Redes** (vista previa, sin desplegar hasta que Jordan la apruebe): YouTube a la izquierda (logo, suscriptores, «Suscríbete», comentarios de las últimas 24 h y vistas; al tocar, comentarios y vídeos recientes) y tarjetas de Instagram palen.dev/JMTS/JM Fideliza, X palen.dev y TikTok palen.dev con seguidores, comentarios nuevos y DM, más una bandeja con los totales. Integración `social` (config `social.accounts`) sin lectores todavía: cada cuenta sale «Sin conectar» con lo que falta, sin cifras inventadas. YouTube añade `commentThreads` (1 unidad de cuota). Cuentas confirmadas por Jordan: Instagram `@palen.dev`, `@jmts.rd` (JMTS) y `@jmfideliza` (aún por crear → `"pending": true`, sale «Por crear»); TikTok `@palen.dev`; X `@palendev`. Pendiente: tokens de cada API. 35 tests OK.

- 2026-10-09 · Jordan · T-42 · Canal con cabecera tipo YouTube: logo del canal en círculo (el servidor lo descarga una vez de la API y lo sirve en `/api/youtube/avatar`, la pantalla no carga nada de Internet; sin logo muestra la inicial), nombre, @ y nº de vídeos, suscriptores en grande y botón rojo «Suscríbete» con brillo; debajo siguen vistas, me gusta y comentarios. Solo cambian `canal.js`, su CSS, `server.py` (logo) y la caché de `index.html`. 33 tests OK.

- 2026-10-09 · Jordan · T-41 · Workflows rehecho sobre `codex/panel-local` (el layout desplegado) con el mapa fiel a las 4 imágenes de Jordan: sunny y lab01 a los lados del círculo «palen.dev HomeLab», VMs/LXC en columnas con etiqueta VM/LXC y punto de estado, cables morados animados (apagadas en gris quieto), leyenda Nodo/VM/LXC y fichas con borde morado (IP grande que se oculta en modo grabación, CPU, memoria usada/asignada, uptime, nodo, tipo, ID; «Ver detalles» abre la VM en Servidores con sus botones). **Solo cambian** `tabs/workflows.js`, el bloque CSS de Workflows (sustituye al de T-40) y la versión de caché en `index.html`; ninguna otra pestaña ni el orden. Capturas `docs/capturas/t41-workflows-*`.
- 2026-10-09 · Codex · T-33 · Reclamada. Investigar telemetría real de OPNsense/PC/Raspberry, corregir el filtro «caídas», distinguir métricas confirmadas/pendientes del CMS, añadir una llamada «Suscríbete» para grabación, mover navegación al borde superior y evaluar el consumo de sunny sin aplicar cambios de kernel/firmware a ciegas.
- 2026-10-09 · Codex · T-33 · Corregí el botón «caídas» (ahora filtra errores y transiciones a down), añadí filtro Red, llevé todas las pestañas incl. Ajustes a una barra horizontal superior con selección visible y deslizamiento, puse CTA animado «SUSCRÍBETE» junto a los 90 suscriptores reales de YouTube y distinguí CMS confirmados (0) de pendientes (1), mostrando cuándo actualizó. Actualicé por SSH el agente existente de la Raspberry; `raspi-metrics.service` sigue activo y ahora incluye bytes/s RX/TX de la interfaz por defecto. El lector del panel ya valida y publica esas tasas. Capturas 1280×400 creadas para Inicio, Red, Actividad, Canal, palen.dev y Ajustes. En vivo: OPNsense está en línea por TCP (66 ms), pero no hay credencial API en `config.lab.json` ni NetFlow/Insight configurado para tasas por interfaz/equipo; PC `.188` sigue identificada por ARP. `sunny`: ~94.3 % RAM y ~26.5 % CPU; no apliqué tuning: no se obtuvo modelo CPU ni estado Intel P-state del host, y no hay un parche Proxmox genérico seguro. OPNsense API/NetFlow y diagnóstico de energía siguen pendientes.
- 2026-10-09 · Codex · T-33 · Desplegué `b3d6eaf` al CT 111 desde este equipo por SSH; `/api/health` confirma v3.3.0/`b3d6eaf`. Tras instalar el agente en la Pi, `/api/status` informa `eth0` RX 394 B/s, TX 1.1 KB/s (medición real); la Pi también mantiene CPU 0.5 %, RAM 41.5 %. Reordené Red para mostrar OPNsense, PC y Raspberry antes del listado largo de VMs/LXC; ahora la Raspberry y sus tasas aparecen sin desplazarse. Ajusté el rótulo al sondeo real y aclaré que Proxmox RRD promedia 1 min. OPNsense responde TCP en 11 ms, pero no expone tasas al panel: aún falta conectar la API de lectura o NetFlow/Insight. `sunny` mide 18.1 % CPU y 93.4 % RAM; el borde rojo es por memoria, no por carga de CPU. Actualicé capturas reales 1280×400.
- 2026-10-09 · Codex · T-33 · PC identificada en este equipo como `wlan0`/`192.168.1.188`. Instalé `homelab-metrics-agent.service` como servicio de usuario `jordan` (CPU/memoria y bytes de red, stdlib, sin privilegios); su comprobación local responde y solo autoriza a `192.168.1.30`. El CT puede comprobar SSH/22, pero HTTP/9123 expira porque UFW está activo. Añadí PC al inventario de Servidores/Red y anoté la regla mínima P-21 para permitir solo desde el CT. Pendiente que Jordan ejecute esa regla; el panel mostrará tasas tras el siguiente check.

- 2026-10-09 · Codex · T-32 · `64064ee` desplegado al CT 111 y rama subida a GitHub. El agente de la Pi responde HTTP 200 al LXC; arreglé `read_checks()` para conservar `metrics_url`. `/api/status` ya informa para Raspberry Pi 3 Model B CPU 0 % y RAM 42.1 % (399,343,616/949,006,336 bytes). Mejoré los errores de YouTube para incluir el motivo seguro que devuelve Google: la clave guardada falla como `keyInvalid` («API key not valid»); no expuse su valor. Se requiere reemplazarla por una API key válida de Google Cloud con YouTube Data API v3 habilitada. Captura real 1280×400 `docs/capturas/real-t32-servidores.png`. 29 tests Python, sintaxis JS/Python/shell y JSON validados.
- 2026-10-09 · Codex · T-32 · `f8f9a69` desplegado al CT 111 y subido a `codex/panel-local`. El check de la Pi muestra «Raspberry Pi 3 Model B»; Servidores presenta CPU/RAM sin cifras inventadas hasta que se instale el agente LAN. YouTube está habilitado para `@JordanTechRD`; el estado devolvía `Falta YOUTUBE_API_KEY en secrets.env`. Dejé el comando para guardarla sin eco en `panel/README.md` y los comandos para instalar el agente en la Pi. Google APIs requiere salida a Internet desde el CT. 28 pruebas Python, sintaxis JS/Python/shell y JSON pasaron; captura preliminar 1280×400 guardada.
- 2026-10-09 · Codex · T-31 · `a89dfcd` desplegado en CT 111; `/api/health` confirma v3.3.0/rev `a89dfcd`. Retiré `demo.js` y los bypasses simulados. Workflows y Canal siguen visibles con GitHub/YouTube apagados y ofrecen configuración; verificado en HTTP y capturas reales 1280×400 (`real-t31-workflows.png`, `real-t31-canal.png`). El borde se activa ante alertas generales o presión de nodos; en el sondeo actual se muestran 6 avisos. Métricas de Proxmox en sunny: 30.7/32.5 GB; TrueNAS 11.7/12.8 GB, ubuntu-docker 8.1/8.6 GB, home-assistant 4.0/4.3 GB. No cambié asignaciones: la telemetría del hipervisor no separa memoria de procesos y caché, y SSH con la llave disponible fue rechazado por sunny/VM110. 27 tests Python, sintaxis JS/shell y validación JSON pasaron.
- 2026-10-09 · Codex · T-32 · Reclamada. Jordan ya tiene la API key de YouTube; habilitar JordanTechRD sin incluir la clave en git ni el chat, simplificar el nombre de la Raspberry Pi a «Raspberry Pi 3 Model B» y presentar CPU/RAM reales. La telemetría de la Raspberry requerirá ejecutar el agente local read-only; sin esas métricas, el panel debe decir que no hay lectura.
- 2026-10-09 · Codex · T-31 · `a89dfcd` desplegado en CT 111; `/api/health` confirma v3.3.0/rev `a89dfcd`. Retiré `demo.js` y los bypasses simulados. Workflows y Canal siguen visibles con GitHub/YouTube apagados y ofrecen configuración; verificado en HTTP y capturas reales 1280×400 (`real-t31-workflows.png`, `real-t31-canal.png`). El borde se activa ante alertas generales o presión de nodos; en el sondeo actual se muestran 6 avisos. Métricas de Proxmox en sunny: 30.7/32.5 GB; TrueNAS 11.7/12.8 GB, ubuntu-docker 8.1/8.6 GB, home-assistant 4.0/4.3 GB. No cambié asignaciones: la telemetría del hipervisor no separa memoria de procesos y caché, y SSH con la llave disponible fue rechazado por sunny/VM110. 27 tests Python, sintaxis JS/shell y validación JSON pasaron.
- 2026-10-09 · Codex · T-30 · Jordan confirmó la Raspberry Pi 3 Model B Rev 1.2, 1 GB RAM; la etiqueta del check de Servidores y el nombre en Red/demo ya incluyen el modelo y el rol AdGuard. Revisé las latencias HTTP 301 del enlace: 204, 427, 514 y 481 ms. Elevé solo su umbral de aviso a 1 s; en el último sondeo real quedó arriba (301, 481 ms), y la Raspberry quedó arriba (TCP/22, 65 ms). Revisión `a62ab87` desplegada; health 3.3.0/`a62ab87`. T-30 completada; P-19 respondida.
- 2026-10-09 · Codex · T-29 · Commit `06f127d` desplegado por SSH al CT 111; `/api/health` confirma v3.3.0/revisión `06f127d`. `/api/status` aporta métricas válidas: lab01 CPU 4.2 %, RAM 69.2 %, disco 7.7 %; sunny CPU 24.9 %, RAM 93.5 %, disco 34.4 %. Como sunny supera 90 % de RAM, el borde global se activa con datos actuales. Verificación: 27 tests Python y comprobaciones JS/shell sin errores.
- 2026-10-09 · Codex · T-30 · Revisión `7377948` desplegada al CT 111; health 3.3.0/`7377948`. En vivo: `link.jordanpalen.com` HTTP 301 y 427 ms (arriba); la Raspberry responde TCP/22 en 4 ms, estado arriba y nombre `Raspberry Pi · AdGuard`; ARP la identifica como `raspi-adguard.local`, `192.168.1.45`. `?demo=alert` ya indica simulación, no marca link ni Raspberry caídos y conserva ejemplos explícitos. Actividad ahora detalla destino, respuesta, latencia, umbral y contexto asociado de check/VM/workflow/backup. 27 tests Python, sintaxis JS/shell y JSON validado. El modelo de hardware sigue sin confirmación porque SSH deniega las llaves disponibles (P-19).
- 2026-10-09 · Codex · T-30 · Cambios listos localmente: rótulo persistente “SIMULACIÓN”, eliminado el falso fallo demo de `link.jordanpalen.com`, renombrada la Pi como `Raspberry Pi · AdGuard`, añadido check TCP local de SSH y enriquecidos detalles de Actividad con destino/respuesta/latencia y contexto de Proxmox/workflows. El modelo exacto sigue pendiente (P-19). Link confirmado activo con HTTP 301 en NPM.
- 2026-10-09 · Codex · T-30 · Reclamada. La pestaña abierta está en `?demo=alert`, que simulaba `link.jordanpalen.com` caído y un `debian-01` ficticio. El estado real muestra link arriba (HTTP 301; 204 ms) y `192.168.1.45` se resuelve como `raspi-adguard.local`; se confirma TCP 22/53/80, pero no se pudo leer el modelo por SSH. Mejorar la etiqueta de simulación, los detalles de alertas y corregir el fixture de la Raspberry sin afirmar un modelo no verificado.
- 2026-10-09 · Codex · T-29 · Reclamada para añadir un borde rojo global alimentado por métricas reales de CPU, memoria y disco de los nodos Proxmox; validar ausencia de falsos positivos cuando falta telemetría y desplegar al CT 111.
- 2026-10-09 · Codex · T-28 · Causa inmediata: `homelab-panel` acumuló 504 MiB RSS de los 512 MiB del CT; al saturarse dejó de responder HTTP. T-27 consultaba RRD de Proxmox cada 15 s aunque el dato es promedio de 1 min; además no se cerraban respuestas HTTP fallidas ni conexiones SQLite de forma explícita. Cerré esos recursos, limité RRD a 60 s, reintentos sin IP a 120 s y concurrencia de esos sondeos a 4; limpié cachés de guests eliminados. El instalador impone cuotas systemd (MemoryHigh 320 MiB, MemoryMax 384 MiB, MemorySwapMax 64 MiB, CPU 70 %, TasksMax 64, NOFILE 256) y demora de reinicio de 10 s para contener futuras regresiones. Commit `a4bff18` desplegado por SSH al CT 111. Tras 45 s: servicio activo, 0 reinicios, 63 MiB actuales/68 MiB pico; `/api/health` HTTP 200, v3.3.0/rev `a4bff18`; Proxmox OK con 2 nodos y 15 guests. 27 tests Python (incluidos cierres de recursos y límites de sondeo), sintaxis JS/shell y `git diff --check` OK. LAB01: quórum, almacenamiento y ZFS sanos; la memoria máxima del servicio evita que vuelva a consumir los 512 MiB del CT.
- 2026-10-09 · Codex · T-28 · Reclamada. CT 111 alcanzó ~504 MiB RSS y 229 MiB de swap; `homelab-panel` dejó de responder en HTTP aunque seguía escuchando en `:8080`. LAB01 tenía load 11.28 y 652 MiB de swap usados. El pool ZFS, quórum del clúster y almacenamiento estaban saludables. Reinicié únicamente el servicio del panel; `/` y `/api/health` volvieron a HTTP 200 (v3.3.0, rev `d5f74c7`) y el CT bajó a ~93 MiB. Investigar crecimiento y agregar contención antes de desplegar.
- 2026-10-08 · Codex · T-27 · Commit `d5f74c7` desplegado por SSH en CT 111; `/api/health` confirmó v3.3.0. En producción, RRD informa tasas reales para 2 nodos y 15 guests; OPNsense confirma disponibilidad y ARP detecta PC `.188` y Raspberry `.45`, sin bytes por equipo. Los detalles emergentes de Actividad muestran los campos de backup y el log real `vzdump` (VM 120). Capturas reales 1280×400: `docs/capturas/real-t27-*.png`. Código: 24 tests OK, sintaxis JS y scripts OK. T-27 queda bloqueada hasta decidir/habilitar NetFlow/Insight local para tasas de equipos físicos (P-18).
- 2026-10-08 · Codex · T-27 · Reclamada para detalle contextual de eventos/backups en Actividad y panel de tráfico por dispositivo con telemetría de LAN real. Investigar fuentes OPNsense, Proxmox y dispositivos físicos antes de diseñar la visualización.
- 2026-10-08 · Codex · T-23 / T-24 / T-26 · Jordan ejecutó el helper de sincronización del token desde su equipo. Tras `POST /api/check`, `/api/status` del CT muestra CMS conectado y sin error: 806 noticias publicadas, 10 de hoy, 0 borradores; 0 suscriptores confirmados y 1 pendiente; cola 0 pendientes/0 fallidos; SMTP activo. RSS devuelve 50 elementos y el blog local 2 entradas. Captura real actualizada a 1280×400 en `docs/capturas/real-t26-palendev-token-estado.png`. T-23 y T-24 completadas. T-26 sigue abierta por el ejecutor de operaciones local.
- 2026-10-08 · Codex · T-24 / T-26 · Instalé en el CMS activo de VM palen (`/opt/palen-web/cms`) `GET /api/panel/estado`, protegido por `X-Panel-Token`, con resumen agregado de noticias, suscriptores, última campaña y cola (sin datos personales). Guardé backups timestamped de los archivos tocados y recreé solo `news-cms`; `/health` devuelve 200. Con token de prueba, endpoint devuelve 404 como debe mientras `PANEL_TOKEN` esté vacío en `/opt/palen-dev/.env`. El CT confirma que el token del panel sí está definido; la cuenta SSH no permite leerlo sin autenticación interactiva. Dejé `deploy/lxc/sincronizar-token-palendev.sh` para realizar esa sincronización desde el equipo local y validar la respuesta. Actualicé el mensaje de Newsletter para indicar que la configuración pendiente está en el CMS. Desplegué el ajuste como rev `f0247a8`; `/api/health` = 3.3.0 y `/api/status` en vivo muestra 50 RSS, 2 entradas de blog y que falta `PANEL_TOKEN` en CMS. Captura real `docs/capturas/real-t26-palendev-token-estado.png` y demo `t26-palendev-token-estado-1280x400.png`, ambas a 1280×400. Las apps de operaciones siguen pendientes de un ejecutor local autenticado con permisos limitados; no se añadieron controles ficticios.

- 2026-10-08 · Codex · T-25 · Commit local `a1d1fba` en `codex/panel-local`; 19 tests Python, `node --check`, sintaxis shell y `git diff --check` correctos. La llave dedicada autentica como `jordan` en CT 111 (`192.168.1.30`); se añadieron empaquetador SSH y watcher systemd al instalador, pero el watcher aún no está instalado. El bundle no llegó a LAB01: la consola web quedó bloqueada intentando descargar desde el equipo y el canal SSH de Hermes no respondió, así que el CT aún sirve `9885521`. Capturas de revisión local marcadas `preview-demo` (no representan datos reales). Red muestra tasas RX/TX reales del CT cada 2 s; se quitaron los paquetes animados y el check externo `1.1.1.1`. Actividad compacta las filas/tarjetas, habilita scroll interno y evita recortar los iconos de reinicio/copias. RSS: NPM `192.168.1.221` + `Host: palen.dev` responde HTTP 200 (50 entradas); `config.lab.json` ya apunta allí. Jordan indica que Hermes tiene la API de OPNsense; la consulta autorizada falló porque Hermes no respondió. Pendiente desplegar `a1d1fba`, confirmar interfaz WAN/API y comprobar el resultado con datos reales.
- 2026-10-08 · Codex · T-26 · Reclamada en `97bd0e1`; commit de código `2034e60`, autor Jordan Palen. Desplegué en CT 111 con `deploy/lxc/desplegar-ct111.sh`; `/api/health` confirma v3.3.0/rev `2034e60`. El estado del CT reporta que `PALENDEV_PANEL_TOKEN` falta. Integración lee `/blog/` y las dos páginas reales por NPM `192.168.1.221`, Host `palen.dev`; `/api/status` devuelve 50 RSS, dos blogs, CMS sin token. Inicio vuelve tras 60 s. Red muestra puerta de enlace LAN `192.168.1.1`, quita switch/VLAN y conserva solo contadores reales del CT; WAN pública sigue sin telemetría autenticada. Proxmox descubre nodos/guests desde `/cluster/resources`, pero las IPs de nodos nuevos requieren añadir el mapa en `proxmox.nodes`. LAB01 rechaza SSH root y OPNsense redirige al login sin credencial; no habilité acciones que no podrían ejecutarse. Capturas reales `docs/capturas/real-t26-{palendev,red}.png` a 1280×400 y vistas demo `preview-t26-*`. Verificación: 19 tests Python, `node --check` en todos los JS y `git diff --check`.
- 2026-10-08 · Codex · T-25 · Reclamada en `codex/panel-local`. Rediseño de Red/Actividad y acceso SSH autenticado para desplegar el panel en CT 111. No se inventarán flujos; la lectura directa del RSS en `.240:80` agotó el tiempo, aunque la ruta por NPM respondió correctamente.
- 2026-10-08 · Codex · T-21 / T-23 · Desplegada la v3.3 en CT 111 desde el commit `9885521`. `/api/health` devuelve `3.3.0` y revisión `9885521`; Servidores muestra ubuntu-docker VM 110 en `192.168.1.220`; OPNsense aparece en Red con 1 ms. La petición directa a `192.168.1.240:80` expiró; por NPM `192.168.1.221` con `Host: palen.dev`, `/rss.xml` devolvió HTTP 200 y 50 noticias. Sin acciones de energía.
- 2026-10-08 · Codex · T-21 · Desplegada rama `rama/eloquent-hawking-9n1dfi` commit `4cd5446` en CT 111 mediante bundle local y `SIN_PULL=1 bash deploy/lxc/actualizar.sh 111`. El instalador copió `config.lab.json` a `/etc/homelab-panel/config.json`; ambos SHA-256 coinciden y `config.json.anterior` existe. Servicio `homelab-panel` activo; `/api/health` devolvió `3.2.0` y revisión `4cd5446`. En la UI, Páginas 14/14, APIs 7/7, Servidores 15/15 guests y 2/2 nodos; Proxmox `ok`, ambos nodos online. Ojo probado en Servidores: las IPs se enmascaran también al cambiar filtros; IPs sin detectar para guests 107 y 110. Ajustes: al guardar «Solicitar PIN» apagado apareció «PIN actual»; cancelé/salí sin guardar ni exponer el secreto. No hubo acciones de energía. La revisión siguiente quedó en T-21.
- 2026-10-08 · Jordan · T-22 / T-23 · Ronda 2 de Jordan tras desplegar v3.2 (v3.3.0):
  - **IPs de VMs**: antes solo cada 2 min; ahora las encendidas sin IP, recién arrancadas o que cambiaron de estado se consultan en cada vuelta (15 s) y se conserva la última IP conocida. VMs sin agente QEMU (ubuntu-docker): IP por su MAC en la tabla ARP del CT (barrido UDP de la /24 como mucho cada 5 min). El texto pasa a «Buscando IP…» / «Sin IP (apagada)». El detalle de una VM abierto se actualiza solo y tras una acción se vuelve a preguntar durante ~2 min.
  - Marca: logos JMTS y palen.dev sin recuadro sobre el negro (`palendev-mark-light.png`), título solo «HomeLab». Hora en 12 h (reloj y eventos).
  - Ajustes: sin «Ocultar IPs» (ya está el ojo de arriba); comprobación 15 s por defecto; «Refresco de la pantalla»; conservar eventos desde 1 día.
  - Actividad: columnas fijas (pastillas alineadas) y eventos agrupados por día.
  - JM Employee pasa al grupo palen.dev (Páginas y APIs).
  - Pestañas nuevas **Red** y **palen.dev**; checks `kind: "net"` (`internet` tcp 1.1.1.1:53, `net-opnsense` tcp 192.168.1.1:443). Rail a 62 px para 8 pestañas. 19 tests OK.

- 2026-10-08 · Jordan · T-20 / T-21 · Ronda de cambios de Jordan tras desplegar T-14 (v3.2.0):
  - `config.example.json` → **`config.lab.json`** (la config real) y `instalar.sh` la copia a `/etc/homelab-panel/config.json` en cada despliegue (la anterior queda en `config.json.anterior`; `secrets.env` no se toca). Páginas: JMTS (principal, tienda, sistema), JM Fideliza (principal, app, jmf.lu), JM Employee, Jordan (jordanpalen.com, link.), palen.dev (web, administración), Infraestructura (NPM, Proxmox lab01/sunny). Sin «directo» ni Filem.de. Cada check lleva `ip` (servicio real) para mostrarla.
  - Pestaña **Servidores** (antes Proxmox): checks `kind: "server"` por TCP (`tcp://IP:22`) para Debian sin Proxmox, junto a los nodos. Almacenamiento compartido contado una vez (era el «3 TB libres»).
  - APIs `hidden: true` (Proxmox API, NPM API) en el chip «Ocultas».
  - Marca: logos JMTS (fondo negro) + palen.dev, «JMTS · palen.dev · HomeLab»; sin «lab01». Inicio: sin «Revisado hace…», tercer dato = Servidores x/y, «X libres de Y».
  - Modo grabación: ahora hay IPs en Páginas/APIs/Servidores; probado 14→0, 5→0 y 16→0.
  - Ajustes: Guardar/Restablecer junto al título; toda la fila cambia el interruptor; sin «›» decorativos; Notificaciones = sonido + historial; **el PIN se pide siempre** al cambiar PIN/confirmaciones (antes no se pedía con «Solicitar PIN» apagado y el servidor lo rechazaba). Sonido de alertas implementado (WebAudio, sin Internet).
  - `REVISION` (commit desplegado) en `/api/health`. 18 tests OK. Jordan no quiere despliegue automático: se quitaron `activar-auto.sh`/`auto-actualizar.sh`; despliega Codex (T-21).

- 2026-10-08 · Codex · T-14 · Integrada y subida la revisión de Jordan (`e2aa2ba`) a `codex/panel-local`; no edité CSS ni HTML de pestañas en esta revisión. Copié el bundle completo de esa rama a LAB01: `/tmp/dashboard-homelab-jmts.bundle`. El CT sigue sirviendo versión `3.0.0`, así que T-14 **aún no está desplegada**. El clone HTTPS en LAB01 pidió credenciales GitHub que no están configuradas; no introduje credenciales. Para completar desde la shell de LAB01: `git clone --branch codex/panel-local /tmp/dashboard-homelab-jmts.bundle /root/panel-deploy && bash /root/panel-deploy/deploy/lxc/actualizar.sh 111` (el `git pull --ff-only` desde el bundle se verificó localmente). El CT informa 15 guests encendidos; no ejecuté acciones de energía. La sesión autenticada de Proxmox dejó de estar disponible al cambiar el navegador, y la conexión nueva presenta certificado local no validado; no lo omití. Safari/iPad no está disponible en las superficies conectadas, y no generé capturas `real-*` para no presentar la UI anterior o datos obsoletos como el diseño desplegado.

- 2026-10-08 · Jordan · T-14 · Rediseño **fiel a los mockups** sobre el trabajo de Codex (se conservan PIN, acciones, IPs, ajustes en servidor y actividad persistente):
  - CSS reescrito en píxeles del mockup (alto 667). `app.js` → `fit()` escala el lienzo con `zoom`: 1280×400 = 0,6 (idéntico a la imagen); iPad horizontal lienzo ≥1700 (`body.mid`, 2 columnas de VMs); vertical `body.narrow` (rail abajo, scroll).
  - Barra superior a todo el ancho; rail con icono + texto; título grande con filtros a su lado (`#heading-slot`, `Dash.setHeading`).
  - Inicio = `00-inicio`; Páginas/APIs = tarjetas de 4 columnas con latencia coloreada y tira de 30 barras; Proxmox = nodos + almacenamiento + tarjetas con VMID, IP, CPU/RAM y botones ▶ ↻ ⏻; Actividad con resumen, gráfico por hora, lista y 3 tarjetas; Ajustes 3×2 con interruptores verdes, segmentados y barra Guardar/Restablecer.
  - Botones de las tarjetas abren la confirmación: teclado PIN + «Mantén para…» (2 s) en críticas o si Ajustes lo pide; tras apagar, si sigue encendida a los 60 s ofrece forzar. Cambiar PIN y guardar ajustes de seguridad también usan el teclado.
  - **Modo grabación corregido**: antes las IPs reaparecían al redibujar (filtros, sondeo). Ahora un `MutationObserver` las oculta siempre; probado: 0 IPs visibles tras cambiar filtros.
  - El filtro de brillo pasa de `body` a `.app` (en `body` rompía los elementos fijos del iPad vertical).
  - Demo con la red real (lab01/sunny, 14 guests e IPs). 15 tests OK.

- 2026-10-08 · Codex · T-03 / T-14 / T-17 / T-18 / T-19 · Implementadas las seis pantallas según `docs/diseno/README.md`, persistencia SQLite, ajustes compartidos en `/api/settings`, umbral `slow_ms` y copia `vzdump` por nodo. Capturas demo de revisión en `docs/capturas/t14-*-1280x400.png` (1280×400). Proxmox confirmó nodos `lab01` y `sunny` en línea y devolvió tareas de backup `vzdump`. En Ajustes de Proxmox, Jordan confirmó no proteger TrueNAS VM 100; se mantienen protegidas 105 y 200. `config.example.json` y `config.json` del CT ahora apuntan NPM/LXC 108 a `192.168.1.221` (incluido `:81`); check desde CT devolvió HTTP 200 usando Python urllib porque `curl` no está instalado. La actualización del código en el CT quedó pendiente: la LAN no permite conexiones desde LAB01/CT hacia el equipo de trabajo para transferir el paquete. La reserva DHCP sigue pendiente; URL actual del panel `http://192.168.1.30:8080`.

- 2026-10-08 · Codex · T-01 / T-14 · Estado para publicación en `codex/panel-local`: CT 111 en LAB01 con IP fija `192.168.1.30/24`, puerta `192.168.1.1`, MAC `AA:BB:CC:00:00:05`; URL para iPad: `http://192.168.1.30:8080`. La reserva DHCP en OPNsense **no quedó hecha**; sigue pendiente añadir la MAC y esa IP en LAN → DHCP según el servicio configurado (Kea: Reservations; ISC: DHCPv4 → LAN → Static mappings; Dnsmasq: Hosts), guardar y aplicar. En esa fecha los checks `api-sistema-web`, `api-sistema-agente` y `api-proxmox` devolvieron HTTP 200 desde el CT. Los mockups y especificación están en `docs/diseno/`.

- 2026-10-08 · Codex · T-16 · `enabled` ahora forma parte del estado de cada integración; Workflows y Canal se ocultan del rail cuando GitHub/YouTube están apagados. Estado validado en el CT (`false` para ambas).
- 2026-10-08 · Codex · T-13 · El estado de Proxmox incluye IPs de guests y actualiza ese dato cada 120 s; 14 de 15 tienen dirección. Se ven en tarjeta y detalle; el escaneo central de texto también enmascara IP y MAC al activar el ojo. VM 110 no informó IP por interfaces/agente ni tiene `ipconfig0`; queda anotada.
- 2026-10-08 · Codex · T-11 · Acciones PIN de 5 min, comparación constante, bloqueo tras 5 PIN fallidos, límites de cuerpo y `X-Panel`; encendido/apagado ordenado/reinicio, confirmación mantenida 2 s para 105/200 y opción de forzar apagado pasados 60 s. Se creó y aplicó `PanelOperador` con permisos de auditoría, energía y Guest Agent. Se generó `PANEL_PIN` localmente en `secrets.env`; desbloqueo, rechazo de guest inexistente, bloqueo inmediato y rechazo posterior se verificaron sin ejecutar una acción real.
- 2026-10-08 · Codex · T-01 · QEMU Guest Agent de VM 105 permitió leer sus tokens sin exponerlos en la salida; instalados en `secrets.env` del CT con permisos 640. Checks `api-sistema-web`, `api-sistema-agente` y `api-proxmox` están en HTTP 200. Falta crear la reserva DHCP en OPNsense.
- 2026-10-08 · Codex · T-15 · Añadidos metadatos de pantalla de inicio e icono local de 180×180. Chromium escritorio confirmó carga a 1280×400; falta Safari en iPad horizontal y vertical.
- 2026-10-08 · Codex · T-01 · Creado CT 111 en LAB01, Debian 13/Python local, `192.168.1.30/24`, puerta `.1`, MAC `AA:BB:CC:00:00:05`; health responde. Reserva DHCP pendiente: en OPNsense, LAN → DHCP (Kea: Reservations; ISC: DHCPv4 → LAN → Static mappings; Dnsmasq: Hosts), crea entrada con MAC e IP `192.168.1.30`, guarda y aplica. Desde el CT: `.242:3000`, `.242:3100`, `.251:3000` y `.251:4000` devolvieron HTTP 200; `.220:80` y `.220:81` rechazaron conexión; token de Proxmox válido. La SSH directa a VM 105 rechazó la clave; los tokens se copiaron después por QEMU Guest Agent (ver entrada superior). No se consultó Internet.
- 2026-10-08 · Codex · T-01 · IP `.30` no respondía al ping ni figuraba en configuraciones/neighbors de Proxmox; Jordan indicó usarla y ajustar DHCP después. LAB01 tiene la plantilla Debian 13 con Python 3 local; se adaptó `crear-lxc.sh` para no consultar mirrors ni descargar paquetes. Reserva OPNsense pendiente.
- 2026-10-08 · Codex · T-01 · Reclamada en `codex/panel-local`, creada desde `rama/eloquent-hawking-9n1dfi`.

- 2026-10-08 · Jordan · plan · Instrucciones de Jordan:
  - Todo por IP local, sin Internet ni referencias a la nube. GitHub y YouTube apagados.
  - Control total de VMs/LXC (T-11).
  - IPs visibles, con modo grabación (T-13).
  - Primero se prueba desde el iPad.
  - El diseño sale de mockups (T-14, prompt en `docs/PROMPT-IMAGENES.md`).
  - Codex crea el CT con una IP fija libre y la reserva en OPNsense (T-01).
  - Orden: **T-01 → T-15 → (imágenes de Jordan) → T-14 + T-11 + T-13 → T-16**.
- 2026-10-08 · Jordan · diseño · Mockup de **Inicio** (`docs/diseno/00-inicio.png` y su HTML fuente) con el lenguaje de los otros cinco. Al revisarlo, Codex aún no había subido nada a GitHub: ni rama `codex/…`, ni anotación de la IP o el CTID del LXC.
- 2026-10-08 · Jordan · diseño · Jordan aprobó 5 mockups (Ajustes, Actividad, Proxmox, APIs, Páginas) → `docs/diseno/` con la especificación escalada a 1280×400. T-14 desbloqueada. Tareas nuevas que salen del diseño: T-17 (ajustes en el servidor), T-18 (latencia alta), T-19 (última copia). T-03 pasa a ser necesaria. Orden: **T-01 → T-15 → T-14 (con T-11, T-13, T-03, T-17, T-18, T-19) → T-16**.
- 2026-10-08 · Codex · integración · Fusionada `origin/rama/eloquent-hawking-9n1dfi`: se conservaron los estados Codex de T-01/T-11/T-13/T-15/T-16 y se incorporaron los mockups y las tareas T-14/T-17/T-18/T-19 con sus notas de Jordan.

- 2026-10-08 · Jordan · v3.1 · **Todo local**:
- Los checks van por la LAN; los dominios, contra NPM `192.168.1.221` (LXC 108) con cabecera `Host`.
  - No se siguen redirecciones.
  - Nuevo check `internet`; sin salida, lo externo se resume en un aviso.
  - IPs reales sacadas de `jm-fideliza-infra`, `jmfideliza-v2`, `jm-employee` y `sistema-jmts`.
  - Canal renombrado a JordanTechRD.
  - Chromium del kiosco sin tráfico de fondo.
  - 13 tests.
  - T-01 asignada a Codex con pasos.
  - T-11 diseñada y bloqueada a la espera de la autorización de Jordan en la sesión de Jordan.

- 2026-10-08 · Jordan · T-00b · v3.0.0. Marca JMTS (tokens de `jmts-web`, Geist local, logo) y "JMTS × JordanTechRD". Pestañas nuevas: Páginas y APIs (fábrica común en `lib/checks.js`; estados `auth`/`degraded`/`config` para probar tokens y permisos), Workflows (GitHub Actions), Proxmox (cluster/resources) y Canal (YouTube). Ajustes pasa a la barra superior y la pestaña Sistema desaparece: sus datos del LXC están en Ajustes. `services.json` → `config.json` + `secrets.env` con `${VAR}`; el formato viejo se sigue leyendo. Despliegue: `crear-lxc.sh` crea el CT y el token `panel@pve!lectura` (PVEAuditor); `instalar.sh` probado en limpio; `kiosco.sh` sin probar en hardware (T-02). 12 tests. Variables `PANEL_*` (se aceptan las antiguas `PANEL_*`).
- 2026-10-08 · Jordan · T-00 · v2: panel por pestañas para 1280×400, monitor en segundo plano, eventos, `POST /api/check`, modo demo, tests y este worksheet. Solo se sirve `static/`.
