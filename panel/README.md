# Dashboard para mini PC

Panel web ligero, pensado para alojarse en Linux en la mini PC y mostrarse en la pantalla táctil WISECO de rack 2U (7,84″, 1280×400, formato 32:9). Usa únicamente Python 3 y la biblioteca estándar: no necesita base de datos, Node.js ni dependencias externas.

## Uso táctil

- **Rail izquierdo**: Inicio, Servicios, Sistema, Actividad y Ajustes. Un número rojo indica servicios con fallos.
- **Deslizar** a izquierda/derecha sobre el contenido cambia de pestaña.
- **Tocar un resumen lleva a su detalle**: el estado general abre los servicios con fallos, cada servicio abre una hoja con su gráfica de latencia y el botón *Revisar ahora*.
- El botón ⟳ de la barra superior fuerza una comprobación inmediata.
- Tras 2 minutos sin uso vuelve a Inicio; de 22:00 a 07:00 la pantalla se atenúa y el primer toque solo la despierta (configurable en Ajustes).

Para diseñar sin servidor ni red: `?demo` (todo bien) o `?demo=alert` (con caídas). `?tab=sistema` abre una pestaña concreta.

## Arranque rápido

```sh
cd panel
python3 server.py
```

Abre `http://IP-DEL-VISOR:8080` desde un equipo de la misma red. Para mantenerlo ejecutándose, instala el servicio systemd de abajo.

Con la pantalla conectada a la mini PC, abre el panel en el navegador local a pantalla completa, por ejemplo: `chromium --kiosk http://127.0.0.1:8080`. Selecciona 1280×400 en la configuración de pantalla del sistema.

## Configurar los servicios

Edita `services.json` con los servicios que quieras vigilar (parte de `services.example.json`):

```json
[
  {"name": "Proxmox", "url": "https://proxmox.lan:8006", "group": "Infraestructura", "description": "Host principal", "critical": true, "verify_tls": false},
  {"name": "TrueNAS", "url": "http://truenas.lan", "group": "Infraestructura"}
]
```

| Campo | Uso |
|---|---|
| `name`, `url` | Obligatorios. Solo `http://` y `https://`. |
| `group` | Agrupa los filtros de la pestaña Servicios (por defecto `General`). |
| `description` | Texto corto bajo el nombre. |
| `critical` | Marca el servicio como crítico en Inicio y lo ordena primero. |
| `verify_tls` | `false` para certificados autofirmados (Proxmox, TrueNAS…). |

El servidor comprueba todas las URLs en paralelo y en segundo plano cada 30 segundos (`PANEL_CHECK_INTERVAL`), guarda el historial reciente y registra cada caída y recuperación en la pestaña Actividad. Cualquier respuesta HTTP menor que 500 cuenta como disponible, porque páginas protegidas con inicio de sesión también responden correctamente. Los cambios en `services.json` se aplican en la siguiente ronda, sin reiniciar.

Las métricas de CPU, memoria, red, temperatura y tiempo encendido se leen de Linux en la mini PC. Por defecto se muestra el disco `/`; para ver más, `PANEL_DISKS=/,/mnt/nas`. Las comprobaciones de red salen desde la mini PC.

Pruebas: `python3 -m unittest discover tests`.

## Instalar como servicio

Copia esta carpeta a `/opt/homelab-panel` y crea `/etc/systemd/system/homelab-panel.service`:

```ini
[Unit]
Description=Dashboard de homelab para mini PC
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=/opt/homelab-panel
ExecStart=/usr/bin/python3 /opt/homelab-panel/server.py
Restart=on-failure
RestartSec=3
User=www-data
Group=www-data
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
```

Luego ejecuta `sudo systemctl daemon-reload && sudo systemctl enable --now panel`.

El servidor escucha en `0.0.0.0:8080` para que otros equipos de la LAN puedan abrir el panel. Limita el puerto a tu red local con el firewall del equipo. Puedes cambiar host y puerto con `PANEL_HOST` y `PANEL_PORT`. Para una instalación pública, colócalo detrás de un proxy con autenticación.
