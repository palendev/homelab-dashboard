# Pendientes desde Obsidian (T-87, revisado en T-108)

> **Dónde está el vault, y por qué sigue siendo Syncthing (T-108).** El vault del homelab es `JMTS-Homelab`
> y **vive en TrueNAS** (VM 100, `/mnt/tank/data/Hermes/Obsidian/JMTS-Homelab`), no en la PC: la PC lo abre
> por NFS como cualquier otro equipo. Así que el par de Syncthing **no es la PC, es TrueNAS**.
>
> Lo que manda sobre el diseño es otra cosa: **el panel tiene que seguir mostrando información con los nodos
> apagados**, y acabará en una PC independiente, fuera de Proxmox. Eso descarta que el panel lea el vault por
> red: necesita **su propia copia local**, y eso es lo que hace Syncthing.
>
> Como en TrueNAS no corre Syncthing, el par es **el nodo LAB01**, que monta el vault por NFS y se lo sirve
> al CT en los dos sentidos. Ver «Cómo está montado hoy».


## Cómo funciona

**Syncthing** guarda una copia del vault junto al panel y el panel lee esa copia, de modo que no depende de
que el otro extremo esté encendido. Eso es lo que hace que el panel siga sirviendo los pendientes con el NAS
o el nodo apagados. Quién es el otro extremo ha cambiado con el tiempo: hoy es LAB01, y así está montado.

```
Vault (TrueNAS) ⇄ Syncthing ⇄ copia local /var/lib/homelab-panel/obsidian → panel (pestaña Pendientes)
```

- Con el otro extremo apagado, el panel sigue mostrando la última copia, y puedes marcar tareas como hechas desde la pantalla.
- Cuando vuelve, Syncthing lleva los cambios en las dos direcciones.
- No hay nube de por medio: los dos equipos se hablan dentro de la LAN.

## Cómo está montado hoy (T-108)

```
TrueNAS VM 100  /mnt/tank/data/Hermes/Obsidian/JMTS-Homelab    ← el vault, el original
      │ NFS
LAB01  /mnt/truenas-data/…   + Syncthing (como el dueño del vault)
      │ Syncthing, en los dos sentidos
CT 111 /var/lib/homelab-panel/obsidian  (copia local) → panel
```

El par de Syncthing **no es la PC ni TrueNAS: es el nodo LAB01**, que monta el vault por NFS y se lo sirve
al CT. Así el panel tiene su copia local —sigue mostrando los pendientes con el NAS o el nodo
apagados— sin que haga falta instalar nada en TrueNAS ni en la PC de Jordan.

Todo esto lo deja puesto, de una vez, `deploy/lxc/obsidian-nfs-lab01.sh`, en el nodo y como root, **después**
de haber corrido `obsidian-syncthing.sh` en el CT:

```sh
bash deploy/lxc/obsidian-syncthing.sh 111     # Syncthing dentro del CT
bash deploy/lxc/obsidian-nfs-lab01.sh 111     # NFS + Syncthing en el nodo, y empareja los dos
```

Lo que queda montado:

| Dónde | Qué |
|---|---|
| LAB01 | `/mnt/truenas-data` por NFS en `/etc/fstab`, con automount y `soft` |
| LAB01 | `obsidian-vault-syncthing.service`, home `/var/lib/syncthing-obsidian`, interfaz en `127.0.0.1:8385` |
| LAB01 | Carpeta `obsidian-vault` → el vault, **enviar y recibir**, sin fsWatcher (NFS) y reescaneo cada 120 s |
| CT 111 | `homelab-panel-syncthing.service`, carpeta `obsidian-vault` → `/var/lib/homelab-panel/obsidian`, **enviar y recibir** |

Lo único que el guion añade al vault es `.stfolder`, la carpeta oculta vacía que Syncthing exige como
marcador. Ninguna nota se modifica al instalar.

### Marcar tareas desde la pantalla (T-108)

Funciona en los dos sentidos: lo que marcas o añades en la pantalla del rack llega al vault de TrueNAS en
unos 10–15 s, y lo que escribes en Obsidian aparece en el panel en el siguiente reescaneo.

La parte que no es obvia es **con qué usuario escribe el nodo**. El NFS está en `sec=sys` con `root_squash`:
root se convierte en `nobody` y el NAS le niega la escritura. Los archivos del vault son del uid `100000` (el
mapeo de root de los CT sin privilegios: ya hay otro contenedor escribiendo ahí), así que la salida es correr
el Syncthing del nodo **con ese mismo uid**, que para el NAS es el dueño de todo y escribe sin tocar permisos
ni ACL en TrueNAS.

Ojo con leer los permisos de memoria: en modo POSIX las carpetas salen `775` del uid `100000`, lo que haría
pensar que ningún otro usuario escribe. No es así —el uid `1000` de la PC sí puede, porque el dataset lleva
ACL de TrueNAS por encima—. Lo único que el modo POSIX acierta aquí es que root, ya convertido en `nobody`,
se queda fuera. Si hace falta saberlo de verdad, se prueba:

```sh
setpriv --reuid=100000 --regid=100000 --clear-groups touch "$VAULT/00 - Inicio/.prueba" && echo puede
```

Se hace con `setpriv` en el `ExecStart`, no con `User=`: systemd exige un usuario con nombre y no hace falta
crear uno en el nodo para un uid que ya existe como mapeo de los contenedores. Para acotar lo que ese proceso
alcanza —uid 100000 es root dentro de cualquier CT sin privilegios—, el servicio lleva `ProtectSystem=strict`
con `ReadWritePaths` limitado a su propia carpeta de estado y al montaje del vault.

Si algún día el vault cambia de dueño, hay que ajustar `UID_VAULT` en el guion:

```sh
stat -c %u "/mnt/truenas-data/Hermes/Obsidian/JMTS-Homelab/Inicio.md"
```

Probado de punta a punta: tarea creada desde `/api/pendientes` → en el vault en ~10 s; marcada como hecha →
`✅` en el vault en ~15 s; borrada → la nota vuelve a quedar byte a byte como estaba.

### Cuando el panel se mude a su PC

El panel acabará en una PC independiente, fuera de Proxmox. La copia del vault se va con él: en esa máquina
se instala Syncthing y se empareja con LAB01 igual que el CT, o directamente con TrueNAS si algún día corre
allí la app de Syncthing. Nada de esto vive solo dentro del CT 111: el original siempre está en TrueNAS.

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
- El de LAB01 corre como root (servicio `obsidian-vault-syncthing`), con la interfaz solo en `127.0.0.1:8385`.
- Para ver cualquiera de los dos desde la PC, un túnel SSH:
  `ssh -L 8384:127.0.0.1:8384 root@192.168.1.30` (el del CT) o `ssh -L 8385:127.0.0.1:8385 root@192.168.1.250` (el del nodo).

## Apéndice: si el vault volviera a la PC

Los pasos originales de T-87, cuando el vault era un archivo local de la PC. Hoy no aplican —el vault está
en TrueNAS y el par es LAB01—, pero el mecanismo es el mismo y `obsidian-syncthing.sh` los implementa.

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
