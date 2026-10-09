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
| `YOUTUBE_API_KEY` | API key de Google para **YouTube Data API v3** (necesita salida a Internet desde el LXC) | Pestaña Canal · JordanTechRD |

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

Con la llave SSH autorizada para el usuario `jordan` del CT, el despliegue directo desde este equipo empaqueta el commit actual y espera a que `/api/health` confirme la revisión:

```bash
bash deploy/lxc/desplegar-ct111.sh
```

La llave privada queda en `~/.ssh/codex_homelab_panel_ct111` y nunca entra al repo. El CT observa `/home/usuario/panel-update.tar.gz`; al recibir un bundle por SSH, instala `config.lab.json` como `/etc/homelab-panel/config.json`, conserva la anterior y reinicia el servicio. `secrets.env` y los datos SQLite quedan fuera del paquete. El servicio local registra el resultado en `journalctl -u homelab-panel-deploy`.

El despliegue requiere un commit limpio. Para otra IP, usuario o ubicación de llave se admiten `PANEL_HOST`, `PANEL_USER` y `PANEL_SSH_KEY`. El bundle se limita al código de la aplicación y los scripts de instalación; la autenticación SSH queda protegida por la clave pública de `jordan`.

Si SSH no está disponible, despliega desde la consola de LAB01 con el mecanismo de bundle local indicado por el operador. Comprobar: `http://192.168.1.30:8080/api/health` → versión y revisión del commit desplegado.

Hace `git pull`, copia al CT y reinstala. **`config.lab.json` del repo se instala como `/etc/homelab-panel/config.json`** (la anterior queda en `config.json.anterior`): las páginas, APIs y servidores se cambian en el repo, no en el CT. `secrets.env` nunca se toca. La pantalla recoge la versión nueva sola en el siguiente sondeo o al recargar.

## Abrir el panel

Desde cualquier navegador de la LAN: `http://IP-DEL-CT:8080/`. Las pestañas `?tab=workflows` y `?tab=canal` también se pueden abrir directamente; si falta una credencial, muestran los pasos de configuración. El HTML abierto como `file://` no consulta el estado local del servidor.
