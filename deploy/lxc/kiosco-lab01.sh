#!/bin/sh
# T-102: LAB01 hace de visor del panel en su propia pantalla mientras llega la mini PC. Como root en LAB01:
#
#   sh deploy/lxc/kiosco-lab01.sh                 # instalar (panel en http://192.168.1.30:8080)
#   sh deploy/lxc/kiosco-lab01.sh --quitar        # deshacerlo cuando llegue la mini PC
#
# Es la versión «hipervisor» de deploy/visor/kiosco.sh: la consola física 1 (tty1) entra sola en Chromium a
# pantalla completa (cage, un compositor Wayland de una sola app) apuntando al CT 111. A propósito NO toca
# lo que Proxmox necesita: ni /etc/hosts, ni el arranque (GRUB o systemd-boot), ni la red, ni el sonido.
# La consola de rescate sigue en tty2 (Ctrl+Alt+F2) y la web de Proxmox en :8006 como siempre.
set -eu
[ "$(id -u)" -eq 0 ] || { echo "Córrelo como root en LAB01." >&2; exit 1; }
USUARIO=kiosco
URL="${URL:-http://192.168.1.30:8080}"
OVERRIDE=/etc/systemd/system/getty@tty1.service.d/kiosco-lab01.conf
PAQUETES=/var/lib/kiosco-lab01/paquetes   # lo que instaló este script, para quitar solo eso

if [ "${1:-}" = "--quitar" ]; then
  echo "» Quitando el kiosco de LAB01"
  rm -f "$OVERRIDE" /usr/local/bin/panel-kiosco-lab01
  rmdir /etc/systemd/system/getty@tty1.service.d 2>/dev/null || true
  systemctl daemon-reload
  systemctl restart getty@tty1          # vuelve la consola de login normal
  id "$USUARIO" >/dev/null 2>&1 && { pkill -u "$USUARIO" 2>/dev/null || true; sleep 1; userdel -r "$USUARIO" 2>/dev/null || true; }
  # Solo los paquetes que añadió este script (nada de «apt autoremove»: en un nodo podría llevarse kernels).
  if [ -s "$PAQUETES" ]; then
    # shellcheck disable=SC2046
    DEBIAN_FRONTEND=noninteractive apt-get purge -y -qq $(cat "$PAQUETES") >/dev/null 2>&1 \
      && echo "  quitados $(wc -l < "$PAQUETES") paquetes que había instalado" || echo "  AVISO: no pude quitar todos los paquetes; mira $PAQUETES"
  fi
  rm -rf /var/lib/kiosco-lab01
  echo "✓ LAB01 vuelve a ser solo un nodo: consola normal en tty1, sin Chromium."
  exit 0
fi

[ -e /etc/pve ] || echo "AVISO: no parece un nodo de Proxmox; sigo igual."
curl -fs -m 5 -o /dev/null "$URL/api/health" && echo "» El panel responde en $URL" \
  || echo "AVISO: el panel no responde ahora en $URL; el kiosco esperará a que lo haga."

echo "» Paquetes (cage + chromium, sin extras)"
mkdir -p "$(dirname "$PAQUETES")"
[ -s "$PAQUETES" ] || dpkg-query -W -f '${Package}\n' | sort > "$PAQUETES.antes"
apt-get update -qq
DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends \
  cage chromium fonts-noto-color-emoji seatd curl >/dev/null
if [ -f "$PAQUETES.antes" ]; then
  dpkg-query -W -f '${Package}\n' | sort | comm -13 "$PAQUETES.antes" - > "$PAQUETES"
  rm -f "$PAQUETES.antes"
  echo "  $(wc -l < "$PAQUETES") paquetes nuevos (anotados para quitarlos luego)"
fi

echo "» Usuario $USUARIO, sin contraseña ni sudo, con inicio automático solo en tty1"
id "$USUARIO" >/dev/null 2>&1 || useradd --create-home --shell /bin/bash "$USUARIO"
passwd -l "$USUARIO" >/dev/null 2>&1 || true
for GRUPO in video input render _seatd seat; do
  getent group "$GRUPO" >/dev/null 2>&1 && usermod -aG "$GRUPO" "$USUARIO" || true
done
case " $(id -nG "$USUARIO") " in
  *" render "*) echo "  con GPU (grupo render)";;
  *) echo "  AVISO: sin el grupo render Chromium pintará por CPU (funciona, pero gasta más).";;
esac
systemctl enable --now seatd >/dev/null 2>&1 || true

cat > /usr/local/bin/panel-kiosco-lab01 <<SH
#!/bin/sh
# Espera a que el CT del panel responda y abre Chromium a pantalla completa; si se cierra, lo reabre.
URL="$URL"
while true; do
  until curl -fs -m 3 -o /dev/null "\$URL/api/health"; do sleep 5; done
  cage -s -- chromium --kiosk "\$URL" \\
    --noerrdialogs --disable-infobars --no-first-run --disable-session-crashed-bubble \\
    --unsafely-treat-insecure-origin-as-secure="\$URL" \\
    --disable-features=Translate,TouchpadOverscrollHistoryNavigation --overscroll-history-navigation=0 \\
    --disable-pinch --touch-events=enabled --password-store=basic --check-for-update-interval=31536000 \\
    --disable-background-networking --disable-component-update --disable-sync --no-default-browser-check \\
    --ozone-platform=wayland --autoplay-policy=no-user-gesture-required
  sleep 3
done
SH
chmod 755 /usr/local/bin/panel-kiosco-lab01

cat > "/home/$USUARIO/.bash_profile" <<'PROFILE'
# Solo en la consola física 1 (nunca por SSH ni en otras consolas)
if [ "$(tty)" = "/dev/tty1" ]; then exec /usr/local/bin/panel-kiosco-lab01; fi
PROFILE
chown "$USUARIO:$USUARIO" "/home/$USUARIO/.bash_profile"

mkdir -p "$(dirname "$OVERRIDE")"
cat > "$OVERRIDE" <<CONF
# T-102: kiosco temporal del panel. Se quita con deploy/lxc/kiosco-lab01.sh --quitar
[Service]
ExecStart=
ExecStart=-/sbin/agetty --autologin $USUARIO --noclear %I \$TERM
CONF
systemctl daemon-reload
systemctl restart getty@tty1
echo
echo "✓ La pantalla de LAB01 ya muestra el panel ($URL), sin reiniciar el nodo."
echo "  Consola de rescate: Ctrl+Alt+F2. Quitarlo cuando llegue la mini PC: sh deploy/lxc/kiosco-lab01.sh --quitar"
