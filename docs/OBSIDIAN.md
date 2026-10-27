# Pendientes desde Obsidian (T-87)

El vault de Obsidian vive en la PC. Para que la pestaña **Pendientes** no dependa de que la PC esté encendida,
**Syncthing** guarda una copia del vault dentro del CT 111 y el panel lee esa copia.

```
PC (Obsidian) ⇄ Syncthing ⇄ CT 111 /var/lib/homelab-panel/obsidian → panel (pestaña Pendientes)
```

- Con la PC apagada, el panel sigue mostrando la última copia, y puedes marcar tareas como hechas desde la pantalla.
- Al encender la PC, Syncthing lleva los cambios en las dos direcciones.
- No hay nube de por medio: los dos equipos se hablan dentro de la LAN.

## 1. En el nodo de Proxmox (LAB01)

```sh
cd /root/dashboard-homelab-jmts && git pull
bash deploy/lxc/obsidian-syncthing.sh 111
```

Al terminar, el script imprime el **ID de Syncthing del CT** (8 grupos de 7 caracteres) y su dirección
`tcp://192.168.1.30:22000`. Cópialos.

## 2. En la PC

1. Instala Syncthing desde <https://syncthing.net/downloads/>. En Windows, «SyncTrayzor» o el instalador oficial lo dejan arrancando con el sistema.
2. Abre `http://127.0.0.1:8384`.
3. **Añadir dispositivo remoto**:
   - Pega el ID del CT.
   - Nombre: `Panel HomeLab`.
   - En *Avanzado → Direcciones*, escribe `tcp://192.168.1.30:22000`.
4. Copia el **ID de tu PC**: *Acciones → Mostrar ID*.
5. **Añadir carpeta**:
   - Etiqueta: `Obsidian`.
   - **ID de carpeta: `obsidian-vault`**. Tiene que ser exactamente ese.
   - Ruta: la carpeta de tu vault, la que contiene `.obsidian`.
   - En *Compartir*, marca `Panel HomeLab`.
   - En *Versionado de archivos* conviene «Sencillo», así queda una copia si algo se pisa.

## 3. Otra vez en LAB01, con el ID de la PC

```sh
bash deploy/lxc/obsidian-syncthing.sh 111 XXXXXXX-XXXXXXX-XXXXXXX-XXXXXXX-XXXXXXX-XXXXXXX-XXXXXXX-XXXXXXX
```

En uno o dos minutos el vault aparece en el CT. La pestaña Pendientes cambia sola: arriba a la izquierda dice
**● Obsidian · N notas sincronizadas**. Mientras la carpeta no exista, sigue con la lista del panel y muestra un aviso.

## Qué tareas salen

Es la configuración del bloque `pendientes` en `config.lab.json`:

```json
"pendientes": {"obsidian": "/var/lib/homelab-panel/obsidian", "nota": "Homelab/Pendientes.md",
               "carpetas": ["Homelab"], "etiqueta": "#homelab"}
```

- Salen las tareas `- [ ] …` de la carpeta `Homelab/` del vault y las de cualquier otra nota que lleven `#homelab`.
- Las notas personales no salen.
- Si quitas `carpetas` y `etiqueta`, sale todo el vault.
- Lo que añadas desde el panel (iPad o PC en `panel.lan`) se escribe al final de `Homelab/Pendientes.md`. Si esa nota no existe, se crea.
- El formato es el de Obsidian y el del plugin Tasks:

  | Marca | Significado |
  |---|---|
  | `⏫` o `🔺` | importante |
  | `📅 2026-11-15` | vence ese día; se pinta en rojo si ya pasó |
  | `✅ 2026-10-27` | hecha ese día; se ve una semana en «Hechos» |
  | `➕ 2026-10-20` | creada ese día |

- Al marcar o desmarcar desde el panel solo cambia esa línea del archivo.
- Las tareas de otras notas se pueden marcar, pero solo se borran en Obsidian. Desde el panel se borran solo las de `Homelab/Pendientes.md`.
- Si la PC y el panel cambian la misma nota a la vez estando desconectados, Syncthing guarda una copia `.sync-conflict-…`. El panel la ignora; revísala en Obsidian.

## Notas técnicas

- Syncthing corre en el CT como `homelab-panel` (servicio `homelab-panel-syncthing`), con la interfaz web solo en `127.0.0.1:8384`.
- La carpeta `.obsidian` y la papelera no se copian al CT (`.stignore`).
- Para verlo desde la PC: `ssh -L 8384:127.0.0.1:8384 root@192.168.1.30` y abre `http://127.0.0.1:8384`.
