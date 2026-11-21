# Pendientes desde Obsidian (T-87, revisado en T-108)

> **Dónde está el vault, y por qué sigue siendo Syncthing (T-108).** El vault del homelab es `JMTS-Homelab`
> y **vive en TrueNAS** (VM 100, `/mnt/tank/data/Hermes/Obsidian/JMTS-Homelab`), no en la PC: la PC lo abre
> por NFS como cualquier otro equipo. Así que el par de Syncthing **no es la PC, es TrueNAS**.
>
> Lo que manda sobre el diseño es otra cosa: **el panel tiene que seguir mostrando información con los nodos
> apagados**, y acabará en una PC independiente, fuera de Proxmox. Eso descarta que el panel lea el vault por
> red: necesita **su propia copia local**, y eso es lo que hace Syncthing.
>
> Como en TrueNAS no corre Syncthing, el par es **el nodo LAB01**, que monta el vault por NFS en solo lectura
> y se lo sirve al CT. Ver «Cómo está montado hoy».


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
      │ NFS de SOLO LECTURA
LAB01  /mnt/truenas-data/…   + Syncthing (solo envío)
      │ Syncthing
CT 111 /var/lib/homelab-panel/obsidian  (réplica, solo recepción) → panel
```

El par de Syncthing **no es la PC ni TrueNAS: es el nodo LAB01**, que lee el vault por NFS en solo lectura y
se lo sirve al CT. Así el panel tiene su copia local —sigue mostrando los pendientes con el NAS o el nodo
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
| LAB01 | `/mnt/truenas-data` por NFS, **ro**, en `/etc/fstab` con automount y `soft` |
| LAB01 | `obsidian-vault-syncthing.service`, home `/var/lib/syncthing-obsidian`, interfaz en `127.0.0.1:8385` |
| LAB01 | Carpeta `obsidian-vault` → el vault, **solo envío**, sin fsWatcher (NFS) y reescaneo cada 120 s |
| CT 111 | `homelab-panel-syncthing.service`, carpeta `obsidian-vault` → `/var/lib/homelab-panel/obsidian`, **solo recepción** |

El montaje es `ro` a propósito: así el nodo no puede tocar el vault ni por error. La única excepción es el
marcador `.stfolder` que Syncthing exige dentro de la carpeta; el guion remonta rw un instante, crea esa
carpeta oculta vacía y vuelve a ro. Ningún archivo del vault se modifica.

### Marcar tareas desde la pantalla: todavía no

El panel **lee** el vault, pero lo que marques en la pantalla del rack **no llega al vault**. Son dos frenos:
el montaje del nodo es `ro` y su carpeta es de solo envío, y por debajo las carpetas del vault son `775` del
uid `100000`, así que ni el usuario del panel ni el de la PC pueden escribir dentro.

El tic se queda en la copia del CT y se pierde la próxima vez que esa nota cambie en Obsidian. **Marca en
Obsidian**; el panel lo refleja en el siguiente sondeo (120 s de reescaneo más la caché de 10 s del panel).

Para habilitarlo algún día hacen falta las tres cosas: permisos o una ACL en TrueNAS para el usuario que
escribe, el montaje del nodo en `rw`, y las dos carpetas de Syncthing en «enviar y recibir».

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
