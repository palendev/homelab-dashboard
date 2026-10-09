# Panel HomeLab JMTS · aplicación

Servidor (`server.py`) + interfaz táctil (`static/`). Pensado para la pantalla Wisecoco 7,84″ **1280×400**; también se ve bien en 1024×600 y en el móvil.

## Ejecutar en local

```sh
python3 server.py                     # http://localhost:8080
python3 -m unittest discover tests    # pruebas
```

Sin `config.json`, el panel muestra las pantallas de conexión disponibles. Para ver datos, ejecútalo con la configuración local instalada y ábrelo por HTTP; abrir `static/index.html` como `file://` no conecta con la API del panel. `?tab=canal` abre una pestaña concreta.

En producción la configuración vive en `/etc/homelab-panel/` (ver [`../docs/DESPLIEGUE.md`](../docs/DESPLIEGUE.md)). En local, pon `config.json` y `secrets.env` en esta carpeta; git los ignora.

## Uso táctil

- **Rail izquierdo**: Inicio, Páginas, APIs, Workflows, Servidores, Red, palen.dev, Canal, Actividad y Ajustes. El número rojo/ámbar es la cantidad de fallos o avisos.
- **⟳** fuerza una revisión de todo. **👁** activa el modo grabación (oculta IPs y MAC).
- **Tocar un resumen lleva a su detalle**: el estado general y la píldora de arriba abren el primer problema. Cada página, API, workflow o VM abre una hoja con los datos.
- **Deslizar** a izquierda o derecha cambia de pestaña.
- Tras 2 minutos sin uso vuelve a Inicio. De 22:00 a 07:00 se atenúa (configurable en Ajustes).

## config.json

[`config.lab.json`](config.lab.json) es la configuración real y se instala como `/etc/homelab-panel/config.json` en cada despliegue: los cambios se hacen en el repo.

### checks: páginas, APIs y servidores

```json
{"id": "api-web", "kind": "api", "name": "Sistema · API web",
 "url": "http://192.168.1.242:3000/api/web/sitio",
 "headers": {"Authorization": "Bearer ${API_WEB_TOKEN}"}, "expect": 200,
 "group": "Sistema JMTS", "description": "Token de la web", "critical": true}
```

| Campo | Uso |
|---|---|
| `kind` | `page` (Páginas), `api` (APIs) `server` (Servidores: un Debian sin Proxmox, `url: "tcp://IP:22"`) o `net` (pestaña Red: `internet` y `net-opnsense`). |
| `name`, `url` | Obligatorios. `http://`, `https://` o `tcp://`. Admite `${SECRETO}`. |
| `ip` | IP:puerto real del servicio, para mostrarla (la URL puede ir por NPM). Se oculta en modo grabación. |
| `hidden` | `true` la guarda en el chip «Ocultas» (sigue comprobándose y avisando). |
| `os` | Texto del sistema en servidores (`Debian 12`). |
| `headers` | Cabeceras; los valores admiten `${SECRETO}`. Se marcan con 🔑 y nunca se envían al navegador. |
| `expect` | Código HTTP esperado (número o lista). |
| `method` | `GET` por defecto. |
| `group`, `description` | Filtros y texto bajo el nombre. |
| `critical` | Se ordena primero y se marca en el detalle. |
| `verify_tls` | `false` para certificados autofirmados (Proxmox, NPM…). |
| `id` | Fijo y único: mantiene el historial si cambias el nombre. |

### Todo local

Las comprobaciones del homelab funcionan sin Internet y van por la LAN. Solo los datos del canal YouTube requieren salida a Google APIs:

- **Dominios** (`jmfideliza.com`, `sistema.jmtranscendsolutions.com`…): a Nginx Proxy Manager LXC 108 `http://192.168.1.221/` con la cabecera `"Host": "dominio"`. Así se prueban NPM y el backend sin DNS.
- **Backends**: directo por IP y puerto (VM 105 `192.168.1.242`, VM 200 `192.168.1.251`, LAB01 `192.168.1.250`).
- **Redirecciones**: no se siguen. Un 301/302 hacia el dominio público cuenta como respuesta del servicio local.
- **YouTube**: la consulta de Google Data API necesita Internet. Si se corta la salida, el resto del panel local sigue funcionando.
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
"opnsense": {"url": "https://192.168.1.1", "key": "${OPNSENSE_API_KEY}", "secret": "${OPNSENSE_API_SECRET}", "verify_tls": true},
"github":  {"token": "${GITHUB_TOKEN}", "repos": ["palendev/sistema-jmts", "palendev/jmts-web"]},
"youtube": {"api_key": "${YOUTUBE_API_KEY}", "channel": "@JordanTechRD"}
```

Cada integración se consulta con su intervalo local. Las pestañas GitHub, YouTube y palen.dev permanecen visibles. YouTube está habilitado a solicitud de Jordan y consulta Google cada 30 min; requiere salida a Internet. Las demás integraciones externas apagadas muestran pasos de conexión sin consultar esos servicios.

#### OPNsense (solo LAN)

La pestaña Red lee `GET https://opnsense.internal/api/diagnostics/traffic/interface` cada 5 segundos y calcula RX/TX a partir de dos lecturas consecutivas. Interpreta los contadores acumulados `bytes received` y `bytes transmitted` que devuelve ese endpoint; también admite `inbytes`/`outbytes` del modo de transmisión continua. Usa Basic Auth con una llave local de solo lectura y verifica TLS. `opnsense.internal` se resuelve localmente a `192.168.1.1` y coincide con el nombre del certificado. Para obtener el certificado público desde la LAN, puedes guardarlo localmente con `openssl s_client -connect 192.168.1.1:443 -servername opnsense.internal -showcerts </dev/null 2>/dev/null | openssl x509 -out ~/opnsense-internal.crt`. Compara su huella SHA-256 con la que muestra OPNsense y, si coincide, ejecuta `bash deploy/lxc/confiar-certificado-opnsense.sh ~/opnsense-internal.crt`; solo instala el certificado público en `/etc/homelab-panel/opnsense-ca.pem` y no vuelve a pedir la API key/secret. Para cargar credenciales nuevas, usa `bash deploy/lxc/configurar-opnsense.sh`.

La API de interfaces mide el tráfico agregado de cada interfaz de OPNsense; para conocer el tráfico individual de PC/Raspberry se requiere NetFlow/Insight. PC y Raspberry muestran las tasas de sus agentes LAN.

#### Workflows del HomeLab

La pestaña Workflows presenta la topología actual de Proxmox (nodos y guests) y asocia checks configurados cuando coinciden con una IP observada. Un check cuya URL va por NPM y que tiene una cabecera `Host` se etiqueta como servicio detrás de NPM. Los checks sin IP coincidente quedan en un grupo aparte; no se infieren dependencias que Proxmox/configuración no demuestran.

### Activar la API del canal

La clave de Google se guarda en `/etc/homelab-panel/secrets.env`. En el LXC, ejecuta el bloque siguiente: `getpass` la pide sin mostrarla ni incluirla en el historial. `config.lab.json` ya habilita YouTube y usa `@JordanTechRD`.

```sh
sudo python3 - <<'PY'
from getpass import getpass
from pathlib import Path
import grp, os

p = Path('/etc/homelab-panel/secrets.env')
key = getpass('Pega la API key de YouTube (entrada oculta): ').strip()
if not key or '\n' in key:
    raise SystemExit('Clave vacía o no válida; no se cambió el archivo.')
lines = p.read_text().splitlines() if p.exists() else []
lines = [line for line in lines if not line.startswith('YOUTUBE_API_KEY=')]
lines.append('YOUTUBE_API_KEY=' + key)
tmp = p.with_name('.secrets.env.tmp')
tmp.write_text('\n'.join(lines) + '\n')
os.chown(tmp, 0, grp.getgrnam('homelab-panel').gr_gid)
os.chmod(tmp, 0o640)
os.replace(tmp, p)
print('Clave guardada; el valor no se muestra.')
PY
sudo systemctl restart homelab-panel
curl -fsS http://127.0.0.1:8080/api/status | python3 -c 'import json,sys; d=json.load(sys.stdin)["integrations"]["youtube"]; print("YouTube:", "OK" if d.get("ok") else d.get("error") or "consultando", "· canal", (d.get("data") or {}).get("title", "sin datos"))'
```

### CPU/RAM de la Raspberry Pi

`deploy/raspi/instalar-metricas.sh` instala un agente Python estándar de solo lectura, limitado a responder al LXC `192.168.1.30` en la LAN. Desde el equipo con el repositorio, copia e instálalo (cambia `jordan` por el usuario SSH de la Pi si es distinto):

```sh
ssh jordan@192.168.1.45 'mkdir -p /tmp/raspi-metrics-install'
scp deploy/raspi/metrics-agent.py deploy/raspi/raspi-metrics.service deploy/raspi/instalar-metricas.sh jordan@192.168.1.45:/tmp/raspi-metrics-install/
ssh -t jordan@192.168.1.45 'sudo sh /tmp/raspi-metrics-install/instalar-metricas.sh'
```

En Servidores se mostrarán CPU y RAM cuando llegue esa telemetría; mientras no esté instalado o responda, aparece «Sin telemetría de CPU/RAM».

### secrets.env

`CLAVE=valor`, uno por línea (ver [`secrets.env.example`](secrets.env.example)). Tras cambiarlo: `systemctl restart homelab-panel`.

### Variables de entorno

`PANEL_HOST` (0.0.0.0), `PANEL_PORT` (8080), `PANEL_CONFIG`, `PANEL_SECRETS`, `PANEL_CHECK_INTERVAL` (30), `PANEL_CHECK_TIMEOUT` (6), `PANEL_DISKS` (`/`). También se aceptan los nombres antiguos `PANEL_*`.

## Seguridad

- Solo se sirve `static/`: `server.py`, `config.json` y `secrets.env` no se pueden descargar.
- Los tokens nunca llegan al navegador. La API devuelve la URL de cada check sin expandir (con `${…}`), y nunca sus cabeceras.
- El panel no tiene login: es para la LAN. No lo expongas fuera de la red de la casa.
