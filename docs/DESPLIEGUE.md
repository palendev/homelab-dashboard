# Despliegue: LXC en LAB01 + mini PC como visor

```
                        ┌──────────── Proxmox LAB01 ─────────────┐
 LAN 192.168.1.0/24 ◄─────┤  CT homelab-panel (Debian, 1 vCPU,      │
 (páginas, APIs,        │  512 MB) · python3 server.py :8080      │
  VMs y LXC por IP)     │  /etc/homelab-panel/{config.json,       │
                        │                      secrets.env}       │
                        └───────────────▲─────────────────────────┘
                                        │ http://IP-DEL-CT:8080
                        ┌───────────────┴──────────┐   HDMI    ┌──────────────────────────┐
                        │ mini PC (Debian 13)    ├──────────►│ Wisecoco 7,84″ 1280×400  │
                        │ cage + Chromium --kiosk  │◄──────────┤ táctil · rack 10″ 2U     │
                        └──────────────────────────┘  USB-C    └──────────────────────────┘
                                                     (táctil + alimentación)
```

**El homelab es local.** El LXC comprueba los servicios por la LAN (NPM LXC 108 `192.168.1.221` con cabecera `Host`, y las VMs por IP). La mini PC solo habla con el LXC. YouTube está habilitado a solicitud de Jordan y necesita salida del LXC a Google APIs; GitHub sigue apagado.

El panel (servidor y datos) vive en el **LXC**: se puede probar desde cualquier navegador de la red antes de que llegue la mini PC. La mini PC solo abre el navegador a pantalla completa.

## Hoy: la mini PC nativa (desde el 24-nov-2026)

El esquema de arriba es el original. Desde el 24-nov el panel **corre nativo en una mini PC** (`dasboard-yayen`, `192.168.1.50`, Debian 13): servidor (`homelab-panel.service`, `/opt/homelab-panel/app`, datos en el SSD `/datos/homelab-panel`) y pantalla en la misma máquina. El CT 111 se destruyó esa noche. Lo que sigue de LXC vale como referencia, pero **`desplegar-ct111.sh` ya no tiene destino**.

El kiosco de la mini PC está en [`deploy/visor/`](../deploy/visor/) (`sudo sh deploy/visor/instalar.sh`); no uses `deploy/visor/kiosco.sh` en ella, que escribe otro lanzador:

- **`panel-kiosco`**: cage + Chromium contra `http://localhost:8080/?ligero=1` (localhost = contexto seguro, el micrófono funciona sin banderas). `?ligero=1` porque Yayen a 60 fps ponía la GPU (UHD 600) al 53–80 % y el compositor acababa **congelando la imagen**; en ligero va a 30 fps y la GPU a ~6 %. `WLR_DRM_NO_ATOMIC=1` porque wlroots 0.18 + i915 soltaba «Atomic commit failed: Device or resource busy» varias veces por hora. La salida de cage/Chromium va al journal: `journalctl -t kiosco`.
- **`vigia-pantalla`** (+ `.service`/`.timer`, cada minuto): pide una captura con `grim`; un compositor sano la da en <1 s y uno congelado se queda esperando. Dos fallos seguidos → mata cage y el bucle del lanzador lo relanza (si no, `systemctl restart getty@tty1`). Registro: `journalctl -u vigia-pantalla`.
- **Ojo**: el lanzador es un bucle que la sesión de tty1 carga en memoria. Matar cage repite el bucle *viejo*; para que un cambio del archivo surta efecto, `systemctl restart getty@tty1`.

## 1. Crear el LXC en LAB01 (una vez)

En el shell del nodo (web de Proxmox → LAB01 → Shell), como root:

```bash
# El repo es privado: cuando pida contraseña, usa un token de GitHub con "Contents: Read-only".
git clone https://github.com/palendev/dashboard-homelab-jmts.git /root/dashboard-homelab-jmts
cd /root/dashboard-homelab-jmts
bash deploy/lxc/crear-lxc.sh
```

El script:

1. Descarga la plantilla de Debian 13 (o 12) si no está.
2. Crea el CT `homelab-panel` sin privilegios (1 vCPU, 512 MB, 4 GB, arranque automático, etiquetas `homelab;panel`).
3. Instala `python3`, copia el panel, crea el servicio `homelab-panel` y comprueba que responde.
4. Crea el usuario `panel@pve` con rol **PVEAuditor** (solo lectura) y su token, y los deja en `secrets.env` del CT. La pestaña Proxmox funciona desde el primer momento.

Opciones (variables antes del comando): `CTID=130`, `IP=192.168.1.30/24 GW=192.168.1.1` (IP fija en vez de DHCP), `ALMACEN=ssd-empresa`, `PUENTE=vmbr0`, `CREAR_TOKEN=0` (no tocar usuarios de Proxmox).

Al terminar imprime la URL, por ejemplo `http://192.168.1.30:8080`. **Reserva esa IP en el router** (o usa `IP=` fija).

## 2. Poner los secretos

```bash
pct enter <CTID>
nano /etc/homelab-panel/secrets.env      # tokens (ver comentarios dentro del archivo)
systemctl restart homelab-panel
journalctl -u homelab-panel -f           # registro en vivo
```

| Secreto | De dónde sale | Lo usa |
|---|---|---|
| `PROXMOX_URL`, `PROXMOX_TOKEN` | Los pone `crear-lxc.sh` (`https://192.168.1.250:8006`) | Pestaña Servidores, check oculto "Proxmox API" |
| `OPNSENSE_API_KEY`, `OPNSENSE_API_SECRET` | Llave de solo lectura del usuario OPNsense, Diagnostics → Traffic | Pestaña Red, tasas por interfaz |
| `API_WEB_TOKEN` | `.env` del Sistema en la VM 105 (`~/jmts/sistema-jmts/.env`) | API "Sistema · API web" |
| `AGENTE_TOKEN` | Mismo `.env` | API "Sistema · agente de impresión" |
| `GITHUB_TOKEN` (opcional, necesita Internet) | GitHub → token de grano fino, repos privados y **Actions: Read-only** + Metadata | Integración auxiliar apagada; Workflows representa la topología del HomeLab |
| `YOUTUBE_API_KEY` | API key de Google para **YouTube Data API v3** (necesita salida a Internet desde el LXC) | Pestaña Canal · JordanTechRD |

La VM 105 solo acepta el puerto 3000 desde `192.168.1.0/24` (ufw). El CT está en esa red, así que las APIs del Sistema se pueden comprobar por IP local.

La **pantalla Ajustes → Conexiones** del panel dice qué integración funciona, cuál falta y por qué (token rechazado, sin permiso, falta el secreto…).

Para cargar la API de OPNsense desde tu PC, en la raíz del repositorio ejecuta `bash deploy/lxc/configurar-opnsense.sh`. Solicita la key y el secret sin mostrarlos, la ruta al certificado CA local (opcional) y el sudo de `jordan` en el CT. Los valores viajan cifrados por SSH en stdin, quedan en `/etc/homelab-panel/secrets.env` con permisos 600 y se reinicia el panel. No pegues credenciales en el chat. La API oficial de interfaces entrega contadores agregados por interfaz; las tasas se calculan al comparar sondeos sucesivos.

## 3. Preparar la mini PC (cuando llegue)

1. Debian 13 sin escritorio (igual que en `sistema-jmts/docs/VISOR.md`). Si ya tiene el puente de impresoras, se queda: el kiosco convive con él.
2. Conecta la pantalla: **HDMI** para la imagen y **USB-C** a la mini PC para el táctil y la alimentación.
3. En la mini PC:

   ```bash
   git clone https://github.com/palendev/dashboard-homelab-jmts.git
   cd dashboard-homelab-jmts
   sudo sh deploy/visor/kiosco.sh http://IP-DEL-CT:8080
   sudo reboot
   ```

Arranca sola en el panel a pantalla completa. Si Chromium se cierra, vuelve a abrirse a los 3 s.

Lo que `kiosco.sh` resuelve en la mini PC 3040, por si se repite en otro equipo:

- **GPU**: mete al usuario `kiosco` en `video`, `input`, `render` y `audio` **uno a uno**. Con `usermod -aG a,b,c` basta
  que falte un grupo (en Debian 13 no existe `_seatd`) para que falle entero; así se quedó sin `render`, sin
  `/dev/dri/renderD128`, y Chromium pintaba por software: **237 % de CPU** sostenidos en un Atom de 4 núcleos, con todo
  lento, la voz incluida.
- **Sonido**: la tarjeta analógica de la mini PC 3040 (`cht-bsw-rt5672`) **no acepta reproducción** (`Unable to install hw
  params`), pero es la tarjeta 0 y por tanto la predeterminada de ALSA, así que Chromium tropezaba con ella antes de sonar.
  El script prueba cada tarjeta, prefiere una que no sea HDMI (altavoz USB o jack) y fija la que funcione en
  `/etc/asound.conf`.
- **lightdm**: si está instalado deja un Xorg corriendo en otra consola compitiendo por CPU y memoria; el script lo apaga.
  Para recuperarlo: `sudo systemctl enable --now lightdm`.

- **Brillo**: pulsación corta del botón trasero de la pantalla. **Girar 180°**: pulsación larga.
- De 22:00 a 07:00 el panel se atenúa tras 1 min sin uso; el primer toque solo despierta.
- Cambiar la URL: vuelve a correr `kiosco.sh` con la nueva.

## 4. Actualizar

Con la llave SSH autorizada para el usuario `jordan` del CT, el despliegue directo desde este equipo empaqueta el commit actual y espera a que `/api/health` confirme la revisión:

```bash
bash deploy/lxc/desplegar-ct111.sh
```

La llave privada queda en `~/.ssh/codex_homelab_panel_ct111` y nunca entra al repo. El CT observa `/home/usuario/panel-update.tar.gz`; al recibir un bundle por SSH, instala `config.lab.json` como `/etc/homelab-panel/config.json`, conserva la anterior y reinicia el servicio. `secrets.env` y los datos SQLite quedan fuera del paquete. El servicio local registra el resultado en `journalctl -u homelab-panel-deploy`.

El despliegue requiere un commit limpio. Para otra IP, usuario o ubicación de llave se admiten `PANEL_HOST`, `PANEL_USER` y `PANEL_SSH_KEY`. El bundle se limita al código de la aplicación y los scripts de instalación; la autenticación SSH queda protegida por la clave pública de `jordan`.

Si SSH no está disponible, despliega desde la consola de LAB01 con el mecanismo de bundle local indicado por el operador. Comprobar: `http://192.168.1.30:8080/api/health` → versión y revisión del commit desplegado.

Hace `git pull`, copia al CT y reinstala. **`config.lab.json` del repo se instala como `/etc/homelab-panel/config.json`** (la anterior queda en `config.json.anterior`): las páginas, APIs y servidores se cambian en el repo, no en el CT. `secrets.env` nunca se toca. La pantalla recoge la versión nueva sola en el siguiente sondeo o al recargar.

## Pendientes desde Obsidian

El vault de la PC se copia al CT con Syncthing: `bash deploy/lxc/obsidian-syncthing.sh 111` y los pasos de [OBSIDIAN.md](OBSIDIAN.md).

## Configuración desde la pantalla

Credenciales, IPs y servicios vigilados también se cambian en **Ajustes → Configuración** (con PIN). Eso se guarda en `/var/lib/homelab-panel` y manda sobre `secrets.env` y `config.json`: [CONFIGURACION.md](CONFIGURACION.md).

## Mientras llega la mini PC: LAB01 como visor (T-102)

Con la pantalla conectada al nodo, como root (en la web de Proxmox: LAB01 → Shell):

```sh
sh deploy/lxc/kiosco-lab01.sh              # la pantalla pasa a mostrar el panel, sin reiniciar
sh deploy/lxc/kiosco-lab01.sh --quitar     # cuando llegue la mini PC: lo deja todo como estaba
```

Monta `cage` (compositor Wayland de kiosco) con `cog` (navegador WebKit) en la consola física 1, arrancados
por la unit `panel-kiosco.service`, que es lo que hace que **la pantalla vuelva sola tras un reinicio**.

Qué hace y qué no toca:

- Solo cambia la consola física 1 (tty1), relevando a su `getty`.
- El navegador corre como el usuario **`kiosco`**, sin contraseña ni sudo: nada de esto va como root.
- La consola de rescate sigue en Ctrl+Alt+F2 y la web de Proxmox en :8006. SSH, intacto.
- No toca `/etc/hosts`, el arranque, la red ni el sonido.
- `--quitar` borra la unit, el usuario y solo los paquetes que instaló (anotados en `/var/lib/kiosco-lab01/paquetes`).

Comprobar:

```sh
systemctl status panel-kiosco
XDG_RUNTIME_DIR=/run/kiosco WAYLAND_DISPLAY=wayland-0 wlr-randr   # la salida y su modo
```

Dos detalles que ahorran un rato de depuración:

- El `chvt 1` previo al arranque **es imprescindible**: cage solo toma la pantalla si su consola es la activa.
  Sin él falla con «Atomic commit failed: Device or resource busy» y no se ve nada.
- Aun funcionando, ese mismo mensaje aparece en el registro cada pocos segundos. La salida queda habilitada a
  1280×400 y la página carga; son reintentos de wlroots y **están sin explicar** (T-109). Ya salían cuando el
  navegador corría como root, así que no vienen del usuario.

## Encender y apagar equipos

Wake-on-LAN desde la Raspberry y apagado desde el panel: [ENERGIA.md](ENERGIA.md).

## HTTPS local: https://panel.lan

El micrófono de Yayen **solo funciona en un origen seguro**: en `http://192.168.1.30:8080` el navegador no lo abre. La
solución que no expone nada a internet es un dominio interno `.lan` servido por NPM con una CA propia.

Por qué una CA propia y no Let's Encrypt: `.lan` no es un dominio público, así que nadie lo firma. A cambio, el nombre
**no existe fuera de la LAN** (lo resuelve AdGuard, no el DNS público) y el comodín `*.lan` sirve para todos los
servicios internos que vengan, no solo el panel.

Una vez, desde esta computadora:

```sh
bash deploy/lan/crear-ca.sh                                   # CA + certificado comodín de *.lan
python3 deploy/lan/publicar-en-lan.py panel.lan 192.168.1.30:8080   # sube el cert a NPM y añade el DNS
sudo bash deploy/lan/confiar-ca.sh                            # confía la CA en este equipo
```

El segundo pide por terminal el usuario y la contraseña de NPM y de AdGuard (no se muestran, no se guardan) y hace
tres cosas: sube el certificado comodín a NPM, crea el *proxy host* `panel.lan → 192.168.1.30:8080` con SSL forzado,
HTTP/2 y websockets, y añade en AdGuard la reescritura `panel.lan → 192.168.1.221`. La clave de la CA se queda en
`~/.local/share/jmts-lan-ca` con permisos 600 y **nunca entra en git**.

En cada equipo que vaya a abrir el panel (tu computadora, la mini PC, lo que conectes a la Xeneon Edge) hay que confiar la
CA una vez. Chromium en Linux no usa el almacén del sistema sino la base NSS de cada usuario, y `confiar-ca.sh` escribe
en los dos. En la mini PC, con el usuario del kiosco:

```sh
scp ~/.local/share/jmts-lan-ca/ca.crt jordan@192.168.1.113:/tmp/
ssh -t jordan@192.168.1.113 'sudo CA=/tmp/ca.crt USUARIOS="kiosco jordan" bash /home/usuario/confiar-ca.sh'
sudo sh /home/usuario/kiosco.sh https://panel.lan        # y la URL del kiosco pasa a ser la segura
```

Con eso el kiosco ya no necesita `--unsafely-treat-insecure-origin-as-secure`, aunque no estorba. El panel sigue
respondiendo en `http://192.168.1.30:8080` para lo de siempre.

## Abrir el panel

Desde cualquier navegador de la LAN: `http://IP-DEL-CT:8080/`. Las pestañas `?tab=workflows` y `?tab=canal` también se pueden abrir directamente; si falta una credencial, muestran los pasos de configuración. El HTML abierto como `file://` no consulta el estado local del servidor.
