# Instrucciones para agentes (Codex, Jordan y otros)

Este repositorio se trabaja entre **Jordan** y **Codex**. Antes de tocar nada:

1. Lee [`WORKSHEET.md`](WORKSHEET.md) completo: objetivo, contrato de la API, reglas de diseño táctil, tablero de tareas y protocolo de colaboración.
2. Reclama una tarea en el tablero (§9) antes de empezar; no trabajes en una tarea que ya tiene responsable.
3. Al terminar, marca la tarea como `hecho` y añade una línea a la bitácora (§11).

Reglas que no se negocian:

- La pantalla objetivo es táctil, **1280×400**. Todo debe caber sin scroll vertical a esa resolución y los objetivos táctiles miden ≥ 56 px.
- Sin dependencias: Python 3 (biblioteca estándar) en el servidor; HTML/CSS/JS sin build en el frontend.
- Interfaz en español.
- Si cambias la forma de `/api/status`, actualiza en el mismo commit `WORKSHEET.md` §4, `panel/static/js/demo.js` y `panel/tests/test_server.py`.
- Nunca subas credenciales; usa archivos locales ignorados por git y documenta un `*.example`.

Verificación mínima antes de cada commit:

```sh
cd panel
python3 -m unittest discover tests
for f in static/js/*.js static/js/tabs/*.js; do node --check "$f"; done
```
