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

**Todo es local.** El LXC comprueba los servicios por la LAN (NPM LXC 108 `192.168.1.221` con cabecera `Host`, y las VMs por IP). La mini PC solo habla con el LXC. No necesita Internet. GitHub y YouTube son opcionales y vienen apagados.

El panel (servidor y datos) vive en el **LXC**: se puede probar desde cualquier navegador de la red antes de que llegue la mini PC. La mini PC solo abre el navegador a pantalla completa.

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
| `API_WEB_TOKEN` | `.env` del Sistema en la VM 105 (`~/jmts/sistema-jmts/.env`) | API "Sistema · API web" |
| `AGENTE_TOKEN` | Mismo `.env` | API "Sistema · agente de impresión" |
| `GITHUB_TOKEN` (opcional, necesita Internet) | GitHub → token de grano fino, repos del panel, **Actions: Read-only** + Metadata | Pestaña Workflows, check "GitHub API" |
| `YOUTUBE_API_KEY` | Opcional (necesita Internet, apagado por defecto). API key de Google para **YouTube Data API v3** | Pestaña Canal, check "YouTube Data API" |

La VM 105 solo acepta el puerto 3000 desde `192.168.1.0/24` (ufw). El CT está en esa red, así que las APIs del Sistema se pueden comprobar por IP local.

La **pantalla Ajustes → Conexiones** del panel dice qué integración funciona, cuál falta y por qué (token rechazado, sin permiso, falta el secreto…).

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

- **Brillo**: pulsación corta del botón trasero de la pantalla. **Girar 180°**: pulsación larga.
- De 22:00 a 07:00 el panel se atenúa tras 1 min sin uso; el primer toque solo despierta.
- Cambiar la URL: vuelve a correr `kiosco.sh` con la nueva.

## 4. Actualizar

### Automático (recomendado, se configura una vez)

LAB01 revisa GitHub cada 2 minutos y, si la rama tiene commits nuevos, actualiza el CT 111. Nadie entra a la red de la casa: LAB01 *sale* a GitHub con una **deploy key de solo lectura**.

En LAB01 (`ssh root@192.168.1.250`):

```bash
# 1) Crear la llave y mostrarla
ssh-keygen -t ed25519 -N "" -C lab01-panel-deploy -f /root/.ssh/panel_deploy && cat /root/.ssh/panel_deploy.pub
```

2) GitHub → `palendev/dashboard-homelab-jmts` → **Settings → Deploy keys → Add deploy key**. Título `lab01-panel`, pega la llave y **no** marques «Allow write access».

```bash
# 3) Clonar con esa llave y activar el temporizador (hace el primer despliegue al momento)
GIT_SSH_COMMAND="ssh -i /root/.ssh/panel_deploy -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new" \
  git clone -b rama/eloquent-hawking-9n1dfi git@github.com:palendev/dashboard-homelab-jmts.git /root/panel-auto
bash /root/panel-auto/deploy/lxc/activar-auto.sh
```

- Registro: `journalctl -u panel-auto -n 30`. Pausar: `systemctl disable --now panel-auto.timer`.
- Qué versión corre: `http://192.168.1.30:8080/api/health` → `revision` (el commit corto).

### A mano

```bash
cd /root/dashboard-homelab-jmts && bash deploy/lxc/actualizar.sh
```

Hace `git pull`, copia al CT y reinstala. **`config.lab.json` del repo se instala como `/etc/homelab-panel/config.json`** (la anterior queda en `config.json.anterior`): las páginas, APIs y servidores se cambian en el repo, no en el CT. `secrets.env` nunca se toca. La pantalla recoge la versión nueva sola en el siguiente sondeo o al recargar.

## Probar sin nada configurado

Desde cualquier navegador: `http://IP-DEL-CT:8080/?demo` (todo bien), `?demo=alert` (con fallos) o `?demo=vacio` (integraciones sin configurar).
