# Dashboard HomeLab JMTS

Panel de operaciones táctil para el homelab, alojado en una mini PC y mostrado en la pantalla táctil WISECO de rack 2U (7,84″, 1280×400, formato 32:9).

![Inicio a 1280×400](docs/capturas/inicio.png)

## Contenido

- `panel/`: la aplicación (servidor Python sin dependencias + interfaz por pestañas: Inicio, Servicios, Sistema, Actividad, Ajustes).
- [`WORKSHEET.md`](WORKSHEET.md): hoja de trabajo compartida entre Jordan y Codex: contrato de la API, reglas de diseño, tablero de tareas y preguntas abiertas.
- `docs/capturas/`: capturas actuales a 1280×400.
- `dashboard-homelab-concepto.html` y `mockups/`: concepto visual original.

## Ejecutar

```sh
cd panel
cp services.example.json services.json   # y edítalo con tus URLs
python3 server.py
```

Abre `http://IP-DEL-VISOR:8080` desde la red local, o `http://localhost:8080/?demo` para ver el panel con datos simulados. En la mini PC: `chromium --kiosk http://127.0.0.1:8080` con la salida de vídeo a 1280×400. Más detalles en [`panel/README.md`](panel/README.md).
