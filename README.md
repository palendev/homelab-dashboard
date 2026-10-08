# Dashboard HomeLab JMTS

Panel de operaciones para el homelab, preparado para alojarse en una mini PC y mostrarse en la pantalla táctil WISECO de rack 2U (7,84″, 1280×400, formato 32:9).

## Contenido

- `panel/`: aplicación web ligera con métricas de Linux, comprobación configurable de servicios y modo de pantalla compacta.
- `dashboard-homelab-concepto.html`: concepto de interfaz con vistas de overview, disponibilidad e infraestructura.
- `mockups/`: referencias visuales del concepto en formato normal y 7 pulgadas.

## Ejecutar

```sh
cd panel
python3 server.py
```

Abre `http://IP-DEL-VISOR:8080` desde la red local. Para ver el panel en la pantalla conectada a la mini PC, abre Chromium en modo kiosco con `chromium --kiosk http://127.0.0.1:8080`. Configura la salida de vídeo a 1280×400. Consulta [`panel/README.md`](panel/README.md) para instalarlo como servicio y configurar URLs vigiladas.
