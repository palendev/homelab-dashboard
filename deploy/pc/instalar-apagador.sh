#!/bin/sh
# Prepara la PC para el panel (T-93): Wake-on-LAN que no se pierde al apagar y el «apagador» para que el
# panel (solo el CT 111, con token y tras tu PIN) pueda apagarla o reiniciarla. Desde el repo, en la PC:
#
#   sudo sh deploy/pc/instalar-apagador.sh
set -eu
[ "$(id -u)" -eq 0 ] || { echo "Ejecuta con sudo." >&2; exit 1; }
DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
PANEL_IP="${PANEL_IP:-192.168.1.30}"
IP="${APAGADOR_BIND:-$(ip -4 route get 192.168.1.30 2>/dev/null | sed -n 's/.* src \([0-9.]*\).*/\1/p')}"
[ -n "$IP" ] || { echo "No encuentro la IP de esta PC en la LAN; pásala con APAGADOR_BIND=192.168.1.X" >&2; exit 1; }

echo "» Wake-on-LAN"
if command -v nmcli >/dev/null; then
  CON=$(nmcli -t -f NAME,TYPE connection show --active | awk -F: '$2 ~ /ethernet/ {print $1; exit}')
  if [ -n "$CON" ]; then
    nmcli connection modify "$CON" 802-3-ethernet.wake-on-lan magic && echo "  activado en «$CON» (NetworkManager lo mantiene)"
  else
    echo "  AVISO: no veo una conexión por cable activa; el Wake-on-LAN necesita cable"
  fi
elif command -v ethtool >/dev/null; then
  IFACE=$(ip -4 route get "$PANEL_IP" | sed -n 's/.* dev \([^ ]*\).*/\1/p')
  ethtool -s "$IFACE" wol g && echo "  activado en $IFACE (sin NetworkManager: puede perderse al reiniciar)"
else
  echo "  AVISO: ni nmcli ni ethtool; actívalo a mano"
fi

echo "» Apagador"
install -d -m 755 /opt/homelab-apagador /etc/homelab-apagador
install -m 644 "$DIR/../raspi/despertador.py" /opt/homelab-apagador/despertador.py
install -m 644 "$DIR/homelab-apagador.service" /etc/systemd/system/homelab-apagador.service
[ -s /etc/homelab-apagador/token ] || { python3 -c 'import secrets; print(secrets.token_hex(24))' > /etc/homelab-apagador/token; echo "  token nuevo creado"; }
chmod 600 /etc/homelab-apagador/token
printf 'DESPERTADOR_BIND=%s\nDESPERTADOR_PORT=9124\nDESPERTADOR_PANEL_IP=%s\n' "$IP" "$PANEL_IP" > /etc/homelab-apagador/apagador.env
systemctl daemon-reload
systemctl enable --now homelab-apagador.service
systemctl restart homelab-apagador.service

# Cortafuegos: abre el 9124 solo para el panel.
if command -v ufw >/dev/null && ufw status | grep -q "Status: active"; then
  ufw allow from "$PANEL_IP" to any port 9124 proto tcp >/dev/null && echo "  ufw: 9124 abierto solo para $PANEL_IP"
elif command -v firewall-cmd >/dev/null && firewall-cmd --state >/dev/null 2>&1; then
  firewall-cmd --permanent --add-rich-rule="rule family=ipv4 source address=$PANEL_IP port port=9124 protocol=tcp accept" >/dev/null
  firewall-cmd --reload >/dev/null && echo "  firewalld: 9124 abierto solo para $PANEL_IP"
fi
echo "✓ Apagador en http://$IP:9124 (solo atiende al panel)"
echo
echo "Falta un paso, en el CT 111:"
echo "  1. Mira el token aquí:            sudo cat /etc/homelab-apagador/token"
echo "  2. Ponlo en /etc/homelab-panel/secrets.env como  APAGADOR_PC_TOKEN=<ese valor>"
echo "  3. systemctl restart homelab-panel"
echo "Y en la BIOS de la PC: Wake-on-LAN activado y ErP/EuP desactivado."
