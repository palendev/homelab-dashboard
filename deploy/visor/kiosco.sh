#!/bin/sh
# Todo es local: Chromium solo habla con el LXC (sin servicios de Google en segundo plano).
# Convierte la mini PC en el visor del panel: al encender entra sola en Chromium a pantalla completa
# (cage, un compositor Wayland de una sola app) apuntando al LXC. No hace falta escritorio.
# Convive con el puente de impresoras USB (jmts-impresora@*) de sistema-jmts.
#
#   sudo sh deploy/visor/kiosco.sh http://IP-DEL-LXC:8080
#
# Pantalla: Wisecoco 7,84" 1280×400 por HDMI; táctil y alimentación por USB-C (sin drivers).
set -eu

URL="${1:-}"
[ -n "$URL" ] || { echo "Uso: sudo sh kiosco.sh http://IP-DEL-LXC:8080"; exit 1; }
[ "$(id -u)" -eq 0 ] || { echo "Córrelo como root (sudo)."; exit 1; }
USUARIO=kiosco

echo "» Paquetes (cage + chromium)"
apt-get update -qq
DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends \
  cage chromium fonts-noto-color-emoji seatd ca-certificates curl alsa-utils >/dev/null

echo "» Usuario $USUARIO con inicio automático en tty1"
id "$USUARIO" >/dev/null 2>&1 || useradd --create-home --shell /bin/bash "$USUARIO"
usermod -aG video,input,render,audio,_seatd "$USUARIO" 2>/dev/null || usermod -aG video,input,audio "$USUARIO"
systemctl enable --now seatd >/dev/null 2>&1 || true
mkdir -p /etc/systemd/system/getty@tty1.service.d
cat > /etc/systemd/system/getty@tty1.service.d/autologin.conf <<CONF
[Service]
ExecStart=
ExecStart=-/sbin/agetty --autologin $USUARIO --noclear %I \$TERM
CONF

cat > /usr/local/bin/panel-kiosco <<SH
#!/bin/sh
# Lanza el panel. Espera a que el CT responda (p. ej. tras un corte de luz la mini PC arranca antes que el CT)
# y, si Chromium se cierra, cage termina y el bucle lo vuelve a abrir.
URL="$URL"
while true; do
  until curl -fsS -m 3 -o /dev/null "\$URL/api/health"; do sleep 5; done
  cage -s -- chromium --kiosk "\$URL" \\
    --noerrdialogs --disable-infobars --no-first-run --disable-session-crashed-bubble \\
    --disable-features=Translate,TouchpadOverscrollHistoryNavigation --overscroll-history-navigation=0 \\
    --disable-pinch --touch-events=enabled --password-store=basic --check-for-update-interval=31536000 \\
    --disable-background-networking --disable-component-update --disable-sync --no-default-browser-check \\
    --ozone-platform=wayland --autoplay-policy=no-user-gesture-required
  sleep 3
done
SH
chmod 755 /usr/local/bin/panel-kiosco

cat > "/home/$USUARIO/.bash_profile" <<'PROFILE'
# Solo en la consola física 1 (no por SSH)
if [ "$(tty)" = "/dev/tty1" ]; then exec /usr/local/bin/panel-kiosco; fi
PROFILE
chown "$USUARIO:$USUARIO" "/home/$USUARIO/.bash_profile"

echo "» Sonido (voz de Yayen): salida analógica/USB al 80 %"
amixer -q sset Master 80% unmute 2>/dev/null || amixer -q sset PCM 80% unmute 2>/dev/null || echo "  (sin control de volumen: ¿hay altavoz conectado?)"

echo "» Sin apagado de pantalla en consola"
if [ -f /etc/default/grub ] && ! grep -q consoleblank=0 /etc/default/grub; then
  sed -i 's/^GRUB_CMDLINE_LINUX_DEFAULT="/&consoleblank=0 /' /etc/default/grub && update-grub >/dev/null 2>&1 || true
fi

systemctl daemon-reload
echo
echo "✓ Listo. Reinicia la mini PC (sudo reboot): arrancará directo en $URL"
echo "  Cambiar la URL: sudo sh kiosco.sh NUEVA-URL · Salir del kiosco: SSH y sudo systemctl restart getty@tty1"
