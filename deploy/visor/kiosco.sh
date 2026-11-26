#!/bin/sh
# Todo es local: Chromium solo habla con el LXC (sin servicios de Google en segundo plano).
# Convierte la mini PC en el visor del panel: al encender entra sola en Chromium a pantalla completa
# (cage, un compositor Wayland de una sola app) apuntando al LXC. No hace falta escritorio.
# Convive con el puente de impresoras USB (jmts-impresora@*) de sistema-jmts.
#
#   sudo sh deploy/visor/kiosco.sh http://IP-DEL-LXC:8080
#
# En la mini PC, donde el panel corre nativo, NO: allí va deploy/visor/instalar.sh.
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
  cage chromium fonts-noto-color-emoji seatd ca-certificates libnss3-tools curl alsa-utils >/dev/null

echo "» Usuario $USUARIO con inicio automático en tty1"
id "$USUARIO" >/dev/null 2>&1 || useradd --create-home --shell /bin/bash "$USUARIO"
# Uno a uno a propósito: con «usermod -aG a,b,c» basta que falte un grupo para que falle entero y se
# queden fuera todos. Así pasó con _seatd (no existe en Debian 13), que dejó al kiosco sin «render»:
# sin /dev/dri/renderD128 Chromium pinta por software y se come la CPU del Atom.
for GRUPO in video input render audio _seatd seat; do
  getent group "$GRUPO" >/dev/null 2>&1 && usermod -aG "$GRUPO" "$USUARIO" || true
done
echo "  grupos de $USUARIO: $(id -nG "$USUARIO")"
case " $(id -nG "$USUARIO") " in
  *" render "*) : ;;
  *) echo "  AVISO: sin el grupo render, Chromium no usará la GPU y el panel irá lento." ;;
esac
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
# T-93: si tras 60 s el panel sigue sin responder (LAB01 apagado) y la Raspberry sí, abre su página de
# encendido; esa página vuelve sola al panel cuando arranca.
URL="$URL"
DESPERTADOR="${DESPERTADOR_URL:-http://192.168.1.45:9124}"
while true; do
  # -k a propósito: esto solo comprueba que el panel ya responde. Si se validara el certificado,
  # un problema de confianza dejaría la pantalla en negro sin abrir Chromium nunca.
  ESPERA=0
  until curl -fsSk -m 3 -o /dev/null "\$URL/api/health"; do
    sleep 5; ESPERA=\$((ESPERA + 5))
    [ "\$ESPERA" -ge 60 ] && curl -fs -m 3 -o /dev/null "\$DESPERTADOR/" && break
  done
  ABRIR="\$URL"
  curl -fsSk -m 3 -o /dev/null "\$URL/api/health" || ABRIR="\$DESPERTADOR/?volver=\$URL"
  cage -s -- chromium --kiosk "\$ABRIR" \\
    --noerrdialogs --disable-infobars --no-first-run --disable-session-crashed-bubble \\
    --unsafely-treat-insecure-origin-as-secure="\$URL" --use-fake-ui-for-media-stream \\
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

# La mini PC pregunta al router por DNS y el router no conoce los nombres .lan, así que el kiosco se
# los apunta en /etc/hosts y deja de depender de quién resuelva. Con LAN_PROXY se cambia el destino.
LAN_PROXY="${LAN_PROXY:-192.168.1.221}"
HOST_URL="$(printf '%s' "$URL" | sed -E 's#^[a-z]+://([^/:]+).*#\1#')"
case "$HOST_URL" in
  *.lan)
    if getent hosts "$HOST_URL" >/dev/null 2>&1; then
      echo "» $HOST_URL ya resuelve por DNS"
    else
      sed -i "/# kiosco-panel$/d" /etc/hosts
      echo "$LAN_PROXY $HOST_URL # kiosco-panel" >> /etc/hosts
      echo "» $HOST_URL apuntado a $LAN_PROXY en /etc/hosts (el DNS de este equipo no lo conocía)"
    fi
    ;;
esac

# Si la URL es https con un nombre interno, el kiosco necesita confiar en la CA del homelab: Chromium
# no mira el almacén del sistema sino la base NSS del usuario. Se busca ca.crt al lado del script.
CA="${CA:-$(dirname "$0")/ca.crt}"
[ -s "$CA" ] || CA="/home/usuario/ca.crt"
if [ -s "$CA" ]; then
  echo "» CA del homelab: $(openssl x509 -in "$CA" -noout -subject 2>/dev/null | sed 's/^subject=//')"
  install -m 644 "$CA" /usr/local/share/ca-certificates/jmts-homelab-ca.crt 2>/dev/null &&
    update-ca-certificates >/dev/null 2>&1 && echo "  en el almacén del sistema"
  if command -v certutil >/dev/null 2>&1; then
    DB="/home/$USUARIO/.pki/nssdb"
    mkdir -p "$DB"
    [ -f "$DB/cert9.db" ] || certutil -N -d "sql:$DB" --empty-password >/dev/null 2>&1 || true
    certutil -d "sql:$DB" -D -n "JMTS HomeLab CA" >/dev/null 2>&1 || true
    certutil -d "sql:$DB" -A -t "C,," -n "JMTS HomeLab CA" -i "$CA" && echo "  confiada para el Chromium de $USUARIO"
    chown -R "$USUARIO:$USUARIO" "/home/$USUARIO/.pki"
  fi
fi

echo "» Sonido (voz de Yayen)"
# En la mini PC 3040 la tarjeta analógica (cht-bsw-rt5672) no acepta reproducción, pero es la tarjeta 0 y
# por tanto la que ALSA usa por defecto: Chromium tropieza con ella antes de dar sonido. Se prueba cada
# tarjeta con medio segundo de silencio y la primera que funcione queda fijada como predeterminada.
PRUEBA=/tmp/kiosco-prueba.wav
python3 - "$PRUEBA" <<'PY' 2>/dev/null || true
import sys, wave
w = wave.open(sys.argv[1], "wb"); w.setnchannels(1); w.setsampwidth(2); w.setframerate(48000)
w.writeframes(b"\0\0" * 24000); w.close()
PY
ELEGIDA=""
if [ -s "$PRUEBA" ]; then
  # De las que reproduzcan, se prefiere una que no sea HDMI (un altavoz USB o el jack): la pantalla del
  # rack puede no llevar altavoz. Si solo funciona HDMI, se usa esa.
  for N in $(aplay -l 2>/dev/null | sed -n 's/^card \([0-9]\+\):.*/\1/p' | sort -u); do
    aplay -q -D "plughw:$N,0" "$PRUEBA" >/dev/null 2>&1 || continue
    [ -z "$ELEGIDA" ] && ELEGIDA="$N"
    if ! aplay -l 2>/dev/null | grep -i "^card $N:" | grep -qi hdmi; then ELEGIDA="$N"; break; fi
  done
  rm -f "$PRUEBA"
fi
# La entrada se busca aparte: el micrófono suele ser otra tarjeta (USB) distinta de la de salida, y
# si se fija una sola tarjeta por defecto, el micrófono apunta a la que no graba.
GRABA=""
for N in $(arecord -l 2>/dev/null | sed -n 's/^card \([0-9]\+\):.*/\1/p' | sort -u); do
  if arecord -q -D "plughw:$N,0" -d 1 -f S16_LE -r 16000 -c 1 /dev/null >/dev/null 2>&1; then GRABA="$N"; break; fi
done

if [ -n "$ELEGIDA" ] || [ -n "$GRABA" ]; then
  NOMBRE="$(aplay -l 2>/dev/null | sed -n "s/^card ${ELEGIDA:-x}: \([^ ]*\).*/\1/p" | head -1)"
  {
    echo "# Lo pone deploy/visor/kiosco.sh: salida y entrada por separado (asym), cada una a la"
    echo "# tarjeta que de verdad funciona en este equipo."
    echo "pcm.!default {"
    echo "  type asym"
    [ -n "$ELEGIDA" ] && echo "  playback.pcm \"plug:hw:$ELEGIDA,0\""
    [ -n "$GRABA" ] && echo "  capture.pcm \"plug:hw:$GRABA,0\""
    echo "}"
    [ -n "$ELEGIDA" ] && echo "defaults.pcm.card $ELEGIDA"
    [ -n "$ELEGIDA" ] && echo "defaults.ctl.card $ELEGIDA"
  } > /etc/asound.conf
  [ -n "$ELEGIDA" ] && echo "  salida: tarjeta $ELEGIDA ($NOMBRE)" || echo "  AVISO: ninguna tarjeta reproduce; Yayen no sonará aquí."
  [ -n "$GRABA" ] && echo "  micrófono: tarjeta $GRABA" || echo "  AVISO: no hay micrófono que grabe. Enchufa uno USB y vuelve a correr este script."
  [ -n "$ELEGIDA" ] && { amixer -q -c "$ELEGIDA" sset Master 80% unmute 2>/dev/null || amixer -q -c "$ELEGIDA" sset PCM 80% unmute 2>/dev/null || true; }
  [ -n "$GRABA" ] && { amixer -q -c "$GRABA" sset Mic 80% cap 2>/dev/null || amixer -q -c "$GRABA" sset Capture 80% cap 2>/dev/null || true; }
else
  echo "  AVISO: ni salida ni entrada de audio utilizables en este equipo."
fi

# Un gestor de sesión gráfica (lightdm) se queda corriendo un Xorg en otra consola y compite por CPU y
# memoria con el kiosco. Si está, se apaga; volver atrás: systemctl enable --now lightdm
if systemctl is-enabled lightdm >/dev/null 2>&1 || systemctl is-active lightdm >/dev/null 2>&1; then
  systemctl disable --now lightdm >/dev/null 2>&1 && echo "  lightdm apagado (sobraba: el kiosco usa tty1)"
fi

echo "» Sin apagado de pantalla en consola"
if [ -f /etc/default/grub ] && ! grep -q consoleblank=0 /etc/default/grub; then
  sed -i 's/^GRUB_CMDLINE_LINUX_DEFAULT="/&consoleblank=0 /' /etc/default/grub && update-grub >/dev/null 2>&1 || true
fi

systemctl daemon-reload
echo
echo "✓ Listo. Reinicia la mini PC (sudo reboot): arrancará directo en $URL"
echo "  Cambiar la URL: sudo sh kiosco.sh NUEVA-URL · Salir del kiosco: SSH y sudo systemctl restart getty@tty1"
