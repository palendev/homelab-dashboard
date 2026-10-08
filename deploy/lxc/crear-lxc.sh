#!/bin/bash
# Crea el contenedor LXC del panel en un nodo de Proxmox (LAB01) y lo deja funcionando.
# Córrelo como root en el shell del nodo, desde un clon de este repositorio:
#
#   git clone https://github.com/palendev/dashboard-homelab-jmts.git /root/dashboard-homelab-jmts
#   cd /root/dashboard-homelab-jmts && bash deploy/lxc/crear-lxc.sh
#
# Variables (opcionales):
#   CTID=auto  NOMBRE=homelab-panel  ALMACEN=local-lvm  PLANTILLAS=local  PUENTE=vmbr0
#   IP=dhcp  (o IP=192.168.1.30/24 GW=192.168.1.1)   CORES=1  RAM=512  DISCO=4
#   CREAR_TOKEN=1  crea panel@pve con rol PVEAuditor y deja PROXMOX_URL/PROXMOX_TOKEN en secrets.env
set -euo pipefail

REPO="$(cd "$(dirname "$0")/../.." && pwd)"
CTID="${CTID:-$(pvesh get /cluster/nextid)}"
NOMBRE="${NOMBRE:-homelab-panel}"
ALMACEN="${ALMACEN:-local-lvm}"
PLANTILLAS="${PLANTILLAS:-local}"
PUENTE="${PUENTE:-vmbr0}"
IP="${IP:-dhcp}"
GW="${GW:-}"
CORES="${CORES:-1}"
RAM="${RAM:-512}"
DISCO="${DISCO:-4}"
CREAR_TOKEN="${CREAR_TOKEN:-1}"

command -v pct >/dev/null || { echo "Esto se corre en un nodo de Proxmox (no encuentro pct)."; exit 1; }
[ "$(id -u)" -eq 0 ] || { echo "Córrelo como root."; exit 1; }
pct status "$CTID" >/dev/null 2>&1 && { echo "Ya existe el CT $CTID. Para actualizarlo: bash deploy/lxc/actualizar.sh $CTID"; exit 1; }

echo "» Plantilla Debian"
pveam update >/dev/null || true
PLANTILLA="$(pveam available --section system | awk '{print $2}' | grep -E '^debian-13-standard' | sort -V | tail -1)"
[ -n "$PLANTILLA" ] || PLANTILLA="$(pveam available --section system | awk '{print $2}' | grep -E '^debian-12-standard' | sort -V | tail -1)"
[ -n "$PLANTILLA" ] || { echo "No encuentro plantilla de Debian en pveam."; exit 1; }
pveam list "$PLANTILLAS" | grep -q "$PLANTILLA" || pveam download "$PLANTILLAS" "$PLANTILLA"
echo "  $PLANTILLA"

RED="name=eth0,bridge=$PUENTE,ip=$IP"
[ -n "$GW" ] && RED="$RED,gw=$GW"

echo "» Creando CT $CTID ($NOMBRE)"
pct create "$CTID" "$PLANTILLAS:vztmpl/$PLANTILLA" \
  --hostname "$NOMBRE" --cores "$CORES" --memory "$RAM" --swap 256 \
  --rootfs "$ALMACEN:$DISCO" --net0 "$RED" \
  --unprivileged 1 --features nesting=1 --onboot 1 \
  --tags "homelab;panel" --description "Panel HomeLab JMTS para la pantalla del rack (dashboard-homelab-jmts)"
pct start "$CTID"

echo "» Esperando red"
for _ in $(seq 1 60); do
  pct exec "$CTID" -- sh -c 'getent hosts deb.debian.org >/dev/null' && break
  sleep 2
done
pct exec "$CTID" -- sh -c 'apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq python3 ca-certificates >/dev/null'

echo "» Copiando el panel"
TMP="$(mktemp /tmp/panel-XXXX.tgz)"
tar -C "$REPO" --exclude='__pycache__' --exclude='config.json' --exclude='secrets.env' -czf "$TMP" panel deploy
pct exec "$CTID" -- mkdir -p /opt/homelab-panel/src
pct push "$CTID" "$TMP" /tmp/panel.tgz
pct exec "$CTID" -- sh -c 'rm -rf /opt/homelab-panel/src/* && tar -xzf /tmp/panel.tgz -C /opt/homelab-panel/src && rm /tmp/panel.tgz'
rm -f "$TMP"
pct exec "$CTID" -- sh /opt/homelab-panel/src/deploy/instalar.sh

if [ "$CREAR_TOKEN" = "1" ]; then
  echo "» Token de solo lectura para el panel (panel@pve!lectura)"
  pveum user list --output-format json | grep -q '"userid":"panel@pve"' || pveum user add panel@pve --comment "Panel HomeLab JMTS (solo lectura)"
  pveum acl modify / --users panel@pve --roles PVEAuditor
  if pveum user token list panel@pve --output-format json 2>/dev/null | grep -q '"tokenid":"lectura"'; then
    echo "  El token ya existía: su secreto no se puede volver a leer. Para regenerarlo:"
    echo "  pveum user token remove panel@pve lectura && CREAR_TOKEN=1 bash deploy/lxc/actualizar.sh $CTID"
  else
    SECRETO="$(pveum user token add panel@pve lectura --privsep 0 --comment 'Panel del rack' --output-format json | sed -n 's/.*"value":"\([^"]*\)".*/\1/p')"
    NODO_IP="$(hostname -I | awk '{print $1}')"
    pct exec "$CTID" -- sh -c "sed -i \
      -e 's|^PROXMOX_URL=.*|PROXMOX_URL=https://$NODO_IP:8006|' \
      -e 's|^PROXMOX_TOKEN=.*|PROXMOX_TOKEN=panel@pve!lectura=$SECRETO|' /etc/homelab-panel/secrets.env && systemctl restart homelab-panel"
    echo "  Guardado en el CT: PROXMOX_URL=https://$NODO_IP:8006"
  fi
fi

CT_IP="$(pct exec "$CTID" -- hostname -I | awk '{print $1}')"
echo
echo "✓ CT $CTID listo: http://$CT_IP:8080"
echo "  Faltan los demás secretos: pct enter $CTID → nano /etc/homelab-panel/secrets.env → systemctl restart homelab-panel"
echo "  Reserva esa IP en el router y úsala en la mini PC: sudo sh deploy/visor/kiosco.sh http://$CT_IP:8080"
