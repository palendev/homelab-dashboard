#!/bin/sh
# Instala el despertador del homelab en la Raspberry (T-93). Desde la carpeta del repo en la Raspberry:
#
#   sudo sh deploy/raspi/instalar-despertador.sh
#
# Crea un token propio (no sale de la Raspberry salvo que tú lo copies al CT 111) y deja el servicio en el puerto 9124.
set -eu
[ "$(id -u)" -eq 0 ] || { echo "Ejecuta con sudo." >&2; exit 1; }
DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
PANEL_IP="${PANEL_IP:-192.168.1.30}"
IP="${DESPERTADOR_BIND:-$(hostname -I | awk '{print $1}')}"

install -d -m 755 /opt/despertador /etc/despertador
install -m 644 "$DIR/despertador.py" /opt/despertador/despertador.py
install -m 644 "$DIR/despertador.service" /etc/systemd/system/despertador.service
[ -s /etc/despertador/token ] || { python3 -c 'import secrets; print(secrets.token_hex(24))' > /etc/despertador/token; echo "» Token nuevo creado"; }
chmod 600 /etc/despertador/token
printf 'DESPERTADOR_BIND=%s\nDESPERTADOR_PORT=9124\nDESPERTADOR_PANEL_IP=%s\n' "$IP" "$PANEL_IP" > /etc/despertador/despertador.env
systemctl daemon-reload
systemctl enable --now despertador.service
systemctl restart despertador.service
sleep 1
if command -v curl >/dev/null && curl -s -m 3 -o /dev/null "http://$IP:9124/"; then echo "✓ Despertador en http://$IP:9124/"; else echo "AVISO: no responde en http://$IP:9124/ (mira: journalctl -u despertador)"; fi
echo
echo "Falta un paso, en el CT 111:"
echo "  1. Mira el token aquí:            sudo cat /etc/despertador/token"
echo "  2. Ponlo en /etc/homelab-panel/secrets.env como  DESPERTADOR_TOKEN=<ese valor>"
echo "  3. systemctl restart homelab-panel"
