# Cómo aportar

¡Gracias por querer mejorar el panel! Cualquiera puede proponer cambios: corregir un error, mejorar una pestaña, añadir una integración o pulir la documentación. Nadie edita el repositorio directamente; todo entra como **pull request** y lo revisa el autor antes de aceptarlo.

## Pasos

1. Haz un **fork** del repositorio y crea una rama para tu cambio.
2. Prueba el panel en local con datos de ejemplo:
   ```sh
   cd panel
   python3 server.py
   ```
   y abre `http://localhost:8080/?demo`.
3. Antes de enviar, pasa las pruebas y revisa la sintaxis:
   ```sh
   cd panel
   python3 -m unittest discover tests
   for f in static/js/*.js static/js/lib/*.js static/js/tabs/*.js; do node --check "$f"; done
   ```
4. Abre el pull request contra `main` explicando **qué** cambia y **por qué**. Si toca la interfaz, añade una captura.

## Reglas del proyecto

- **Sin dependencias.** El servidor es Python 3 con la biblioteca estándar; el frontend es HTML, CSS y JS sin build.
- **Pantalla objetivo:** Wisecoco 7,84″ a **1280×400**, táctil. Todo debe caber sin scroll vertical, con objetivos táctiles de al menos 48 px (chips) y 56 px (acciones). Los detalles están en [`WORKSHEET.md`](WORKSHEET.md).
- **Interfaz en español.**
- **Marca:** usa los tokens de `panel/static/css/app.css`. El morado es de marca y nunca indica estado.
- Si cambias la forma de `/api/status`, actualiza en el mismo pull request `WORKSHEET.md` §4 y `panel/tests/test_server.py`.

## Credenciales

- **Nunca subas credenciales.** Van como `${VARIABLE}` en `config.json` y su valor en `secrets.env`, que git ignora (ver `secrets.env.example`).

## Licencia

Al enviar un pull request aceptas que tu aporte se publique bajo la [licencia MIT](LICENSE) del proyecto.
