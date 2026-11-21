# Pendientes desde Obsidian (T-87, revisado en T-108)

> **Dónde está el vault, y por qué sigue siendo Syncthing (T-108).** El vault del homelab es `JMTS-Homelab`
> y **vive en TrueNAS** (VM 100, `/mnt/tank/data/Hermes/Obsidian/JMTS-Homelab`), no en la PC: la PC lo abre
> por NFS como cualquier otro equipo. Así que el par de Syncthing **no es la PC, es TrueNAS**.
>
> Lo que manda sobre el diseño es otra cosa: **el panel tiene que seguir mostrando información con los nodos
> apagados**, y acabará en una PC independiente, fuera de Proxmox. Eso descarta leer el vault por red —ni
> montaje NFS desde el nodo, ni nada que muera con LAB01 o con el NAS—. El panel necesita **su propia copia
> local**, y eso es exactamente lo que hace Syncthing.
>
> Ventaja añadida: la copia es del usuario `homelab-panel`, así que **marcar y añadir tareas desde la pantalla
> funciona**, y Syncthing devuelve el cambio a TrueNAS. Con un montaje NFS no funcionaría sin tocar permisos.


## Cómo funciona

**Syncthing** guarda una copia del vault junto al panel y el panel lee esa copia, de modo que no depende de
que el otro extremo esté encendido. Los pasos de abajo son los de T-87, escritos cuando el vault estaba en la
PC; **hoy el extremo es TrueNAS** (ver «El par es TrueNAS»), pero el mecanismo y el script son los mismos.

```
Vault (TrueNAS) ⇄ Syncthing ⇄ copia local /var/lib/homelab-panel/obsidian → panel (pestaña Pendientes)
```

- Con el otro extremo apagado, el panel sigue mostrando la última copia, y puedes marcar tareas como hechas desde la pantalla.
- Cuando vuelve, Syncthing lleva los cambios en las dos direcciones.
- No hay nube de por medio: los dos equipos se hablan dentro de la LAN.

### 1. En el nodo de Proxmox (LAB01)

```sh
cd /root/dashboard-homelab-jmts && git pull
bash deploy/lxc/obsidian-syncthing.sh 111
```

Al terminar, el script imprime el **ID de Syncthing del CT** (8 grupos de 7 caracteres) y su dirección
`tcp://192.168.1.30:22000`. Cópialos.

### 2. En la PC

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

### 3. Otra vez en LAB01, con el ID de la PC

```sh
bash deploy/lxc/obsidian-syncthing.sh 111 XXXXXXX-XXXXXXX-XXXXXXX-XXXXXXX-XXXXXXX-XXXXXXX-XXXXXXX-XXXXXXX
```

En uno o dos minutos el vault aparece en el CT. La pestaña Pendientes cambia sola: arriba a la izquierda dice
**● Obsidian · N notas sincronizadas**. Mientras la carpeta no exista, sigue con la lista del panel y muestra un aviso.

## El par es TrueNAS (T-108)

```
TrueNAS VM 100  /mnt/tank/data/Hermes/Obsidian/JMTS-Homelab   ← el vault, el original
      │ NFS                                  │ Syncthing
      └─ PC  /mnt/truenas-data/…  (Obsidian) └─ panel  /var/lib/homelab-panel/obsidian  ← copia local
```

Cambia **quién es el otro extremo**, no el procedimiento: donde los pasos de arriba dicen «la PC», va
**TrueNAS**. En TrueNAS se instala la app de Syncthing y se comparte la carpeta del vault con el **ID de
carpeta `obsidian-vault`**, igual que haría la PC. Luego, en LAB01:

```sh
cd /root/dashboard-homelab-jmts && git pull
bash deploy/lxc/obsidian-syncthing.sh 111                  # imprime el ID del CT
bash deploy/lxc/obsidian-syncthing.sh 111 ID-DE-TRUENAS    # añade TrueNAS como par
```

Comprobar:

```sh
curl -s http://192.168.1.30:8080/api/status | python3 -c 'import json,sys; print(json.load(sys.stdin)["pendientes_origen"])'
```

Debe decir `{"tipo": "obsidian", ...}` con el número de notas. En la pestaña Pendientes aparece
**● Obsidian · N notas sincronizadas**.

### Por qué no un montaje NFS desde el nodo

Es tentador: un solo vault, sin copias ni conflictos. Pero ata el panel a que LAB01 y el NAS estén
encendidos, y **el panel tiene que seguir mostrando información justo cuando los nodos no están**. Además el
CT no tiene privilegios, así que el panel podría leer el vault pero no escribirlo sin tocar las ACL de
TrueNAS. Descartado por las dos razones.

### Cuando el panel se mude a su PC

El panel acabará en una PC independiente, fuera de Proxmox. La copia del vault se va con él: en esa PC se
instala Syncthing y se empareja con TrueNAS igual que aquí. `obsidian-syncthing.sh` hoy entra al CT con
`pct exec`, así que para esa máquina hará falta la versión local del mismo guion. Nada de esto vive solo
dentro del CT 111: el original siempre está en TrueNAS.

## Qué tareas salen

Es la configuración del bloque `pendientes` en `config.lab.json`:

```json
"pendientes": {"obsidian": "/var/lib/homelab-panel/obsidian", "nota": "00 - Inicio/Pendientes.md",
               "carpetas": [], "etiqueta": ""}
```

- **Sin `carpetas` ni `etiqueta` sale todo el vault** (T-108). Es lo que hay puesto: `JMTS-Homelab` es el vault
  del trabajo, y así no hay que mantener una lista de carpetas cada vez que aparece una nota nueva.
  Hoy son 71 tareas abiertas en 5 notas; debajo de cada una se ve de qué nota sale, que es la categoría.
- Si algún día hace falta filtrar, `carpetas` acepta prefijos de ruta (`01 - Homelab`, `02 - Clientes`…) y
  `etiqueta` deja pasar las tareas marcadas con ella en cualquier nota.
- Lo que añadas desde el panel (iPad o PC en `panel.lan`) se escribe al final de `00 - Inicio/Pendientes.md`, que es la nota que ya usas. Requiere permiso de escritura (ver «Escribir desde el panel»).
- El formato es el de Obsidian y el del plugin Tasks:

  | Marca | Significado |
  |---|---|
  | `⏫` o `🔺` | importante |
  | `📅 2026-11-15` | vence ese día; se pinta en rojo si ya pasó |
  | `✅ 2026-10-27` | hecha ese día; se ve una semana en «Hechos» |
  | `➕ 2026-10-20` | creada ese día |

- Al marcar o desmarcar desde el panel solo cambia esa línea del archivo.
- Las tareas de otras notas se pueden marcar, pero solo se borran en Obsidian. Desde el panel se borran solo las de `00 - Inicio/Pendientes.md`.
- Si el vault y el panel cambian la misma nota a la vez estando desconectados, Syncthing guarda una copia `.sync-conflict-…`. El panel la ignora; revísala en Obsidian.

## Notas técnicas

- Syncthing corre en el CT como `homelab-panel` (servicio `homelab-panel-syncthing`), con la interfaz web solo en `127.0.0.1:8384`.
- La carpeta `.obsidian` y la papelera no se copian al CT (`.stignore`).
- Para verlo desde la PC: `ssh -L 8384:127.0.0.1:8384 root@192.168.1.30` y abre `http://127.0.0.1:8384`.
