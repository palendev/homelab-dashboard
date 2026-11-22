#!/bin/sh
# T-102 / T-109: la pantalla del nodo muestra el panel y vuelve sola tras un reinicio.
#
#   sh deploy/lxc/kiosco-lab01.sh            # instalar
#   sh deploy/lxc/kiosco-lab01.sh --quitar   # devolver tty1 a la consola de login
#
# cage = compositor Wayland de kiosco (una sola app a pantalla completa); cog = navegador WebKit de kiosco.
# El arranque lo lleva una unit de systemd, no el autologin de tty1: se ve y se para con systemctl, y no deja
# ningún usuario entrando solo en la consola física.
#
# No toca /etc/hosts, ni el arranque, ni la red, ni el sonido. La web de Proxmox sigue en :8006.
# Vías de entrada que quedan (y que sobreviven a un reinicio): SSH, y Ctrl+Alt+F2 para una consola de rescate.
set -eu
[ "$(id -u)" -eq 0 ] || { echo "Córrelo como root en el nodo." >&2; exit 1; }
URL="${URL:-http://192.168.1.30:8080}"
USUARIO="${USUARIO:-kiosco}"
UNIT=/etc/systemd/system/panel-kiosco.service
LANZADOR=/usr/local/bin/panel-kiosco.sh
PAQUETES=/var/lib/kiosco-lab01/paquetes   # solo lo que instaló este script, para quitar nada más que eso

if [ "${1:-}" = "--quitar" ]; then
  echo "» Quitando el kiosco"
  systemctl disable --now panel-kiosco.service >/dev/null 2>&1 || true
  rm -f "$UNIT" "$LANZADOR"
  systemctl daemon-reload
  systemctl start getty@tty1            # vuelve la consola de login normal
  id "$USUARIO" >/dev/null 2>&1 && { pkill -u "$USUARIO" 2>/dev/null || true; sleep 1; userdel -r "$USUARIO" 2>/dev/null || true; }
  # Nada de «apt autoremove»: en un nodo podría llevarse kernels.
  if [ -s "$PAQUETES" ]; then
    # shellcheck disable=SC2046
    DEBIAN_FRONTEND=noninteractive apt-get purge -y -qq $(cat "$PAQUETES") >/dev/null 2>&1 \
      && echo "  quitados $(wc -l < "$PAQUETES") paquetes que había instalado" \
      || echo "  AVISO: no pude quitar todos; mira $PAQUETES"
  fi
  rm -rf /var/lib/kiosco-lab01
  echo "✓ El nodo vuelve a ser solo un nodo: consola normal en tty1."
  exit 0
fi

[ -e /etc/pve ] || echo "AVISO: no parece un nodo de Proxmox; sigo igual."
curl -fs -m 5 -o /dev/null "$URL/api/health" && echo "» El panel responde en $URL" \
  || echo "AVISO: el panel no responde ahora en $URL; el kiosco esperará a que lo haga."

echo "» Paquetes (cage + cog + seatd, sin extras)"
mkdir -p "$(dirname "$PAQUETES")"
[ -s "$PAQUETES" ] || dpkg-query -W -f '${Package}\n' | sort > "$PAQUETES.antes"
apt-get update -qq
DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends \
  cage cog wlr-randr seatd curl >/dev/null
if [ -f "$PAQUETES.antes" ]; then
  dpkg-query -W -f '${Package}\n' | sort | comm -13 "$PAQUETES.antes" - > "$PAQUETES"
  rm -f "$PAQUETES.antes"
  echo "  $(wc -l < "$PAQUETES") paquetes nuevos (anotados para quitarlos luego)"
fi
systemctl enable --now seatd >/dev/null 2>&1 || true

echo "» Usuario $USUARIO, sin contraseña ni sudo (el navegador no corre como root)"
id "$USUARIO" >/dev/null 2>&1 || useradd --system --create-home --shell /usr/sbin/nologin "$USUARIO"
passwd -l "$USUARIO" >/dev/null 2>&1 || true
# Los grupos se le dan a la unit, no con usermod: así un grupo que no exista no tumba a los demás
# (en Debian 13 no existe «_seatd», y un usermod -aG con la lista entera fallaría del todo).
GRUPOS=""
for G in video input render seat _seatd; do
  getent group "$G" >/dev/null 2>&1 && GRUPOS="${GRUPOS:+$GRUPOS }$G"
done
echo "  grupos: ${GRUPOS:-(ninguno)}"
case " $GRUPOS " in *" render "*) : ;; *) echo "  AVISO: sin el grupo render el navegador pintará por CPU." ;; esac

cat > "$LANZADOR" <<SH
#!/bin/sh
# Muestra el panel del homelab en la pantalla de este nodo.
# -s deja cambiar de consola con Ctrl+Alt+F2 para rescatar el tty.
exec cage -s -- cog --platform=wl "\${1:-$URL}"
SH
chmod 755 "$LANZADOR"

cat > "$UNIT" <<UNITF
[Unit]
Description=Panel del homelab a pantalla completa en la consola física de este nodo (T-102)
Documentation=https://github.com/palendev/dashboard-homelab-jmts/blob/main/docs/DESPLIEGUE.md
After=network-online.target systemd-user-sessions.service seatd.service getty@tty1.service
Wants=network-online.target
Conflicts=getty@tty1.service

[Service]
Type=simple
User=$USUARIO
SupplementaryGroups=$GRUPOS
RuntimeDirectory=kiosco
RuntimeDirectoryMode=0700
Environment=XDG_RUNTIME_DIR=/run/kiosco
# Espera a que el panel conteste, para no pintar una página de error al arrancar.
ExecStartPre=/bin/sh -c 'for i in \$(seq 60); do curl -fs -m 3 -o /dev/null $URL/api/health && exit 0; sleep 2; done; exit 0'
# cage solo toma la pantalla si su consola es la activa; sin esto falla con
# «Atomic commit failed: Device or resource busy» y no se ve nada. El «+» lo corre como root.
ExecStartPre=+/usr/bin/chvt 1
ExecStart=$LANZADOR $URL
Restart=always
RestartSec=5
TTYPath=/dev/tty1
TTYReset=yes
TTYVHangup=yes
StandardInput=tty-force
StandardOutput=journal
StandardError=journal

[Install]
WantedBy=multi-user.target
UNITF

systemctl daemon-reload
systemctl enable panel-kiosco.service >/dev/null
systemctl restart panel-kiosco.service
echo
echo "✓ La pantalla del nodo muestra el panel ($URL) y volverá sola tras un reinicio."
echo "  Ver: systemctl status panel-kiosco · Parar: systemctl stop panel-kiosco"
echo "  Salida de vídeo: XDG_RUNTIME_DIR=/run/kiosco WAYLAND_DISPLAY=wayland-0 wlr-randr"
echo "  Rescate: Ctrl+Alt+F2 y SSH. Quitarlo: sh deploy/lxc/kiosco-lab01.sh --quitar"
