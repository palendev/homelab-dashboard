# Panel HomeLab JMTS · aplicación

Servidor (`server.py`) + interfaz táctil (`static/`). Pensado para la pantalla Wisecoco 7,84″ **1280×400**; también se ve bien en 1024×600 y en el móvil.

## Ejecutar en local

```sh
python3 server.py                     # http://localhost:8080
python3 -m unittest discover tests    # pruebas
```

Sin `config.json`, el panel arranca vacío. Para verlo con datos: `?demo`, `?demo=alert` o `?demo=vacio`. `?tab=proxmox` abre una pestaña concreta.

En producción la configuración vive en `/etc/homelab-panel/` (ver [`../docs/DESPLIEGUE.md`](../docs/DESPLIEGUE.md)). En local, pon `config.json` y `secrets.env` en esta carpeta; git los ignora.

## Uso táctil

- **Rail izquierdo**: Inicio, Páginas, APIs, Workflows, Proxmox, Canal y Actividad. El número rojo/ámbar es la cantidad de fallos o avisos.
- **⚙** abre Ajustes. **⟳** fuerza una revisión de todo.
- **Tocar un resumen lleva a su detalle**: el estado general y la píldora de arriba abren el primer problema. Cada página, API, workflow o VM abre una hoja con los datos.
- **Deslizar** a izquierda o derecha cambia de pestaña.
- Tras 2 minutos sin uso vuelve a Inicio. De 22:00 a 07:00 se atenúa (configurable en Ajustes).

## config.json

Parte de [`config.example.json`](config.example.json), que ya trae los servicios de JMTS.

### checks: páginas y APIs

```json
{"id": "api-web", "kind": "api", "name": "Sistema · API web",
 "url": "http://192.168.1.242:3000/api/web/sitio",
 "headers": {"Authorization": "Bearer ${API_WEB_TOKEN}"}, "expect": 200,
 "group": "Sistema JMTS", "description": "Token de la web", "critical": true}
```

| Campo | Uso |
|---|---|
| `kind` | `page` (pestaña Páginas) o `api` (pestaña APIs). |
| `name`, `url` | Obligatorios. `http://` o `https://`. Admite `${SECRETO}`. |
| `headers` | Cabeceras; los valores admiten `${SECRETO}`. Se marcan con 🔑 y nunca se envían al navegador. |
| `expect` | Código HTTP esperado (número o lista). |
| `method` | `GET` por defecto. |
| `group`, `description` | Filtros y texto bajo el nombre. |
| `critical` | Se ordena primero y se marca en el detalle. |
| `verify_tls` | `false` para certificados autofirmados (Proxmox, NPM…). |
| `id` | Fijo y único: mantiene el historial si cambias el nombre. |

### Todo local

El panel funciona sin Internet. Las comprobaciones van por la LAN:

- **Dominios** (`jmfideliza.com`, `sistema.jmtranscendsolutions.com`…): a Nginx Proxy Manager `http://192.168.1.220/` con la cabecera `"Host": "dominio"`. Es lo mismo que le llega por el túnel, así que prueba NPM y el backend sin DNS ni Cloudflare.
- **Backends**: directo por IP y puerto (VM 105 `192.168.1.242`, VM 200 `192.168.1.251`, LAB01 `192.168.1.250`).
- **Redirecciones**: no se siguen. Un 301/302 hacia el dominio público cuenta como respuesta del servicio local.
- **Externo**: GitHub y YouTube necesitan Internet. Van en el grupo `Externas (Internet)`. El check `internet` (`http://1.1.1.1/`) detecta si se cae la salida. En ese caso Inicio muestra un único aviso, "Sin Internet", y lo externo queda en pausa sin contar como caída.
- Fuentes, iconos y logo van dentro del panel: la mini PC no descarga nada de fuera.

Estados:

| Estado | Cuándo |
|---|---|
| **En línea** | Responde. En páginas, un login (401/403) también cuenta como en línea. |
| **Caído** | Sin respuesta, tiempo agotado o error 5xx. |
| **Sin permiso** | APIs: 401/403. El token falla o le faltan permisos. |
| **Respuesta rara** | Respondió algo distinto de `expect`. |
| **Falta secreto** | Un `${SECRETO}` no está en `secrets.env`. |
| **Revisar URL** | La URL está mal escrita. |

Se comprueba todo en paralelo cada 30 s (`PANEL_CHECK_INTERVAL`). Los cambios en `checks` se aplican en la siguiente ronda, sin reiniciar.

### Integraciones

```json
"proxmox": {"url": "${PROXMOX_URL}", "token": "${PROXMOX_TOKEN}", "verify_tls": false},
"github":  {"token": "${GITHUB_TOKEN}", "repos": ["palendev/sistema-jmts", "palendev/jmts-web"]},
"youtube": {"api_key": "${YOUTUBE_API_KEY}", "channel": "@JordanTechRD"}
```

Cada una se consulta en segundo plano: Proxmox cada 15 s, GitHub cada 2 min y YouTube cada 30 min. Si una falta o tiene `"enabled": false`, su pestaña muestra los pasos para conectarla.

### secrets.env

`CLAVE=valor`, uno por línea (ver [`secrets.env.example`](secrets.env.example)). Tras cambiarlo: `systemctl restart homelab-panel`.

### Variables de entorno

`PANEL_HOST` (0.0.0.0), `PANEL_PORT` (8080), `PANEL_CONFIG`, `PANEL_SECRETS`, `PANEL_CHECK_INTERVAL` (30), `PANEL_CHECK_TIMEOUT` (6), `PANEL_DISKS` (`/`). También se aceptan los nombres antiguos `PANEL_*`.

## Seguridad

- Solo se sirve `static/`: `server.py`, `config.json` y `secrets.env` no se pueden descargar.
- Los tokens nunca llegan al navegador. La API devuelve la URL de cada check sin expandir (con `${…}`), y nunca sus cabeceras.
- El panel no tiene login: es para la LAN. No lo publiques en Internet sin un proxy con autenticación (p. ej. Cloudflare Access).
