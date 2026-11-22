#!/bin/sh
# T-102 / T-109: hace que la pantalla del nodo muestre el panel y **vuelva sola tras un reinicio**.
#
#   sh deploy/lxc/kiosco-lab01-servicio.sh            # instalar
#   sh deploy/lxc/kiosco-lab01-servicio.sh --quitar   # devolver tty1 a la consola de login
#
# Por qué existe además de kiosco-lab01.sh: en LAB01 lo que hay instalado es **cage + cog** (no Chromium),
# y el arranque automático se hace con una unit de systemd en vez del autologin de tty1. La unit es más fácil
# de ver y de parar (`systemctl status/stop panel-kiosco`) y no deja un usuario entrando solo en la consola.
#
# Ojo (T-109): aquí el navegador corre como **root**. Para un kiosco contra un panel local es asumible, pero
# lo suyo es un usuario sin privilegios con seatd, como hace kiosco-lab01.sh. Está anotado en el tablero.
#
# No toca /etc/hosts, ni el arranque, ni la red, ni el sonido. Rescate: Ctrl+Alt+F2 y SSH.
set -eu
[ "$(id -u)" -eq 0 ] || { echo "Córrelo como root en el nodo." >&2; exit 1; }
URL="${URL:-http://192.168.1.30:8080}"
UNIT=/etc/systemd/system/panel-kiosco.service
LANZADOR=/usr/local/bin/panel-kiosco.sh

if [ "${1:-}" = "--quitar" ]; then
  systemctl disable --now panel-kiosco.service >/dev/null 2>&1 || true
  rm -f "$UNIT"
  systemctl daemon-reload
  systemctl start getty@tty1
  echo "✓ tty1 vuelve a la consola de login. El lanzador sigue en $LANZADOR por si lo quieres a mano."
  exit 0
fi

for B in cage cog; do
  command -v "$B" >/dev/null || { echo "Falta $B: apt-get install -y --no-install-recommends cage cog wlr-randr" >&2; exit 1; }
done

cat > "$LANZADOR" <<SH
#!/bin/sh
# Muestra el panel del homelab en la pantalla de este nodo.
# cage = compositor Wayland de kiosco (una sola app); cog = navegador WebKit para kiosco.
URL="\${1:-$URL}"
export XDG_RUNTIME_DIR=/run/kiosco
mkdir -p "\$XDG_RUNTIME_DIR"
chmod 700 "\$XDG_RUNTIME_DIR"
# -s deja cambiar de consola con Ctrl+Alt+F2 para rescatar el tty.
exec cage -s -- cog --platform=wl "\$URL"
SH
chmod 755 "$LANZADOR"

cat > "$UNIT" <<UNITF
[Unit]
Description=Panel del homelab a pantalla completa en la consola física de este nodo (T-102)
Documentation=https://github.com/palendev/dashboard-homelab-jmts/blob/main/docs/DESPLIEGUE.md
After=network-online.target systemd-user-sessions.service getty@tty1.service
Wants=network-online.target
Conflicts=getty@tty1.service

[Service]
Type=simple
# Espera a que el panel conteste, para no pintar una página de error al arrancar.
ExecStartPre=/bin/sh -c 'for i in \$(seq 60); do curl -fs -m 3 -o /dev/null $URL/api/health && exit 0; sleep 2; done; exit 0'
# cage necesita que la consola activa sea la suya para tomar el control de la pantalla;
# sin esto falla con «Atomic commit failed: Device or resource busy» y no se ve nada.
ExecStartPre=/usr/bin/chvt 1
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
systemctl enable --now panel-kiosco.service >/dev/null
echo "✓ La pantalla del nodo muestra el panel ($URL) y volverá sola tras un reinicio."
echo "  Ver: systemctl status panel-kiosco · Parar: systemctl stop panel-kiosco"
echo "  Rescate: Ctrl+Alt+F2 y SSH. Quitarlo: sh deploy/lxc/kiosco-lab01-servicio.sh --quitar"
