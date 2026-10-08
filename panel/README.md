# Dashboard para mini PC

Panel web ligero, pensado para alojarse en Linux en la mini PC y mostrarse en la pantalla táctil WISECO de rack 2U (7,84″, 1280×400, formato 32:9). El diseño compacto mantiene las métricas y servicios en una sola vista. Usa únicamente Python 3 y la biblioteca estándar: no necesita base de datos, Node.js ni dependencias externas.

## Arranque rápido

```sh
cd panel
python3 server.py
```

Abre `http://IP-DEL-VISOR:8080` desde un equipo de la misma red. Para mantenerlo ejecutándose, instala el servicio systemd de abajo.

Con la pantalla conectada a la mini PC, abre el panel en el navegador local a pantalla completa, por ejemplo: `chromium --kiosk http://127.0.0.1:8080`. Selecciona 1280×400 en la configuración de pantalla del sistema.

## Configurar los servicios

Edita `services.json` con los servicios que quieras vigilar. Por ejemplo:

```json
[
  {"name": "Proxmox", "url": "https://proxmox.lan:8006"},
  {"name": "TrueNAS", "url": "http://truenas.lan"}
]
```

El servidor comprueba cada URL por HTTP/HTTPS cada vez que el panel solicita una actualización (15 segundos). Cualquier respuesta HTTP menor que 500 cuenta como disponible, porque páginas protegidas con inicio de sesión también pueden responder correctamente.

Las métricas de CPU, memoria, disco y tiempo encendido se leen de Linux en la mini PC. El disco mostrado es el sistema de archivos donde está instalado el panel. Las comprobaciones de red salen desde la mini PC.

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
