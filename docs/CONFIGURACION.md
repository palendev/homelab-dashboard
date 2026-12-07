# Configuración desde el panel (T-107)

**Ajustes → Configuración**, con el PIN. Para escribir hace falta teclado: entra desde el iPad o la PC (`https://panel.lan`).

| Sección | Qué cambia | Dónde se guarda |
|---|---|---|
| **Credenciales y APIs** | Todas las `${VARIABLES}` que usa `config.json`: tokens, claves, usuarios, URLs de APIs. Cada una dice si **falta**, si sale de `secrets.env` o si está **guardada aquí**. | `/var/lib/homelab-panel/secretos.json` (0600) |
| **Direcciones e IPs** | Los valores sueltos de `config.json`: IPs de los nodos, URLs de Home Assistant, OPNsense o palen.dev, interruptores «Activado»… Lo cambiado se marca «Cambiado aquí» con el valor del repo al lado, y «Volver al del repo» lo deshace. | `/var/lib/homelab-panel/config.local.json` (0600) |
| **Servicios vigilados** | Las páginas, APIs y servidores que se comprueban: añadir, editar (nombre, URL, IP, Host de NPM, tipo, crítico, oculto) y borrar. «Volver a la lista del repo» deshace todo. | `config.local.json` |

Reglas:

- **Lo del panel manda.**
  - Una clave guardada aquí pisa la de `secrets.env`.
  - Un valor cambiado aquí pisa el de `config.json`.
  - Se aplica al momento, sin reiniciar.
- **Sobrevive a los despliegues.** `actualizar.sh` reinstala `config.json` desde el repo, pero no toca `/var/lib/homelab-panel`.
- **Las claves solo se escriben.**
  - El panel nunca las devuelve: en pantalla solo dice «Guardada aquí».
  - Para cambiar una clave, escribes la nueva.
  - «Quitar del panel» vuelve a usar la de `secrets.env`, si la hay.
- **Todo pide el PIN**, y cada cambio queda en Actividad, sin el valor.
- **Copia de seguridad:** esos dos archivos están en el directorio de estado del CT (`/var/lib/homelab-panel`). Entran en el backup del CT 111.
