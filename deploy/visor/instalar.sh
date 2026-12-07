#!/bin/sh
# Kiosco de la mini PC, donde el panel corre NATIVO (no es un visor de un LXC): cage + Chromium contra
# http://localhost:8080 y el vigía que reinicia la pantalla si la imagen se congela. Es lo que corre en
# dasboard-yayen (192.168.1.50) desde el 26-nov; los archivos de esta carpeta son copia de lo desplegado.
# También el EDID corregido de la pantalla del rack (edid/), que se aplica en el arranque.
#
#   sudo sh deploy/visor/instalar.sh
#
# Para la mini PC 3040 que solo hace de visor sigue siendo deploy/visor/kiosco.sh (no la uses aquí: escribe
# otro /usr/local/bin/panel-kiosco, sin WLR_DRM_NO_ATOMIC ni ?ligero=1).
set -eu
[ "$(id -u)" -eq 0 ] || { echo "Córrelo como root (sudo)."; exit 1; }
AQUI="$(cd "$(dirname "$0")" && pwd)"
USUARIO="${USUARIO:-kiosk}"   # el de la mini PC; el vigía también busca su cage con este nombre

echo "» Paquetes (cage, chromium, grim para el vigía)"
apt-get update -qq
DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends \
  cage chromium grim seatd curl pulseaudio-utils fonts-noto-color-emoji >/dev/null

echo "» Usuario $USUARIO con inicio automático en tty1"
id "$USUARIO" >/dev/null 2>&1 || useradd --create-home --shell /bin/bash "$USUARIO"
for GRUPO in audio video input render; do   # uno a uno: con -aG a,b,c basta que falte uno para que falle entero
  getent group "$GRUPO" >/dev/null 2>&1 && usermod -aG "$GRUPO" "$USUARIO" || true
done
mkdir -p /etc/systemd/system/getty@tty1.service.d
cat > /etc/systemd/system/getty@tty1.service.d/autologin.conf <<CONF
[Service]
ExecStart=
ExecStart=-/sbin/agetty --autologin $USUARIO --noclear %I \$TERM
CONF
cat > "/home/$USUARIO/.bash_profile" <<'PROFILE'
if [ "$(tty)" = "/dev/tty1" ]; then exec /usr/local/bin/panel-kiosco; fi
PROFILE
chown "$USUARIO:$USUARIO" "/home/$USUARIO/.bash_profile"

echo "» Lanzador y vigía"
install -m 755 "$AQUI/panel-kiosco" /usr/local/bin/panel-kiosco
install -m 755 "$AQUI/vigia-pantalla" /usr/local/bin/vigia-pantalla
install -m 644 "$AQUI/vigia-pantalla.service" "$AQUI/vigia-pantalla.timer" /etc/systemd/system/
# El vigía busca el cage del usuario «kiosk»; si se instaló con otro, se le cambia el nombre.
[ "$USUARIO" = kiosk ] || sed -i "s/\bkiosk\b/$USUARIO/g" /usr/local/bin/vigia-pantalla

echo "» Chromium sin traducción, sincronización ni avisos"
mkdir -p /etc/chromium/policies/managed
cat > /etc/chromium/policies/managed/kiosco.json <<'JSON'
{
  "TranslateEnabled": false,
  "BrowserSignin": 0,
  "SyncDisabled": true,
  "MetricsReportingEnabled": false,
  "DefaultBrowserSettingEnabled": false,
  "PromotionalTabsEnabled": false,
  "SpellcheckEnabled": false,
  "BackgroundModeEnabled": false
}
JSON

echo "» EDID corregido de la pantalla Wisecoco 1280x400 (HDMI-A-2)"
# El suyo trae una línea de 1441 px y una sincronía de 440 px que no cabe; desde el apagón del 7-dic la pantalla
# ya no lo tolera (imagen corrida e inclinada). Con 1440 px y sincronía de 40 se ve bien. Va en el initramfs
# porque i915 se carga desde ahí. Original en edid/wisecoco-original.bin.
install -d /usr/lib/firmware/edid /etc/default/grub.d
install -m 644 "$AQUI/edid/wisecoco-1280x400.bin" /usr/lib/firmware/edid/wisecoco-1280x400.bin
install -m 755 "$AQUI/edid/initramfs-hook" /etc/initramfs-tools/hooks/edid-wisecoco
install -m 644 "$AQUI/edid/grub.cfg" /etc/default/grub.d/edid-wisecoco.cfg
update-initramfs -u >/dev/null
update-grub >/dev/null 2>&1
echo "  aplicado al próximo arranque (drm.edid_firmware=HDMI-A-2:…)"

systemctl daemon-reload
systemctl enable --now seatd >/dev/null 2>&1 || true
systemctl enable --now vigia-pantalla.timer
echo
echo "✓ Listo. El lanzador es un bucle que la sesión de tty1 carga en memoria: para que use este archivo,"
echo "  systemctl restart getty@tty1 (o reinicia). Registro: journalctl -t kiosco · journalctl -u vigia-pantalla"
