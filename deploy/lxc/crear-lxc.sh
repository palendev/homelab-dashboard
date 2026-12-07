#!/bin/bash
# Crea el contenedor LXC del panel en un nodo de Proxmox (LAB01) y lo deja funcionando.
# Córrelo como root en el shell del nodo. Copia previamente esta carpeta al nodo por la LAN:
#
#   scp -r ./dashboard-homelab-jmts root@192.168.1.250:/root/
#   cd /root/dashboard-homelab-jmts && bash deploy/lxc/crear-lxc.sh
#
# Variables (opcionales):
#   CTID=auto  NOMBRE=homelab-panel  ALMACEN=local-lvm  PLANTILLAS=local  PUENTE=vmbr0
#   IP=dhcp  (o IP=192.168.1.30/24 GW=192.168.1.1)   CORES=1  RAM=512  DISCO=4
#   CREAR_TOKEN=1  crea panel@pve con rol PVEAuditor y deja PROXMOX_URL/PROXMOX_TOKEN en secrets.env
#   El despliegue no usa Internet: requiere una plantilla Debian local con Python 3.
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

echo "» Plantilla Debian ya almacenada (sin acceso a Internet)"
PLANTILLA_VOLID="$(pveam list "$PLANTILLAS" | awk '$1 ~ /debian-(13|12)-standard.*amd64/ {print $1}' | sort -V | tail -1)"
[ -n "$PLANTILLA_VOLID" ] || { echo "No hay plantilla Debian 13/12 guardada en $PLANTILLAS. Cárgala localmente y vuelve a ejecutar."; exit 1; }
PLANTILLA_PATH="$(pvesm path "$PLANTILLA_VOLID")"
[ -f "$PLANTILLA_PATH" ] || { echo "No encuentro el archivo local $PLANTILLA_PATH."; exit 1; }
tar --zstd -tf "$PLANTILLA_PATH" | grep -E '(^|/)usr/bin/python3$' >/dev/null || { echo "La plantilla local no contiene Python 3; no crearé un CT que requiera descargas."; exit 1; }
echo "  $PLANTILLA_VOLID"

RED="name=eth0,bridge=$PUENTE,ip=$IP"
[ -n "$GW" ] && RED="$RED,gw=$GW"

echo "» Creando CT $CTID ($NOMBRE)"
pct create "$CTID" "$PLANTILLA_VOLID" \
  --hostname "$NOMBRE" --cores "$CORES" --memory "$RAM" --swap 256 \
  --rootfs "$ALMACEN:$DISCO" --net0 "$RED" \
  --unprivileged 1 --features nesting=1 --onboot 1 \
  --tags "homelab;panel" --description "Panel HomeLab JMTS para la pantalla del rack (dashboard-homelab-jmts)"
pct start "$CTID"

echo "» Esperando a Python 3 de la plantilla local"
for _ in $(seq 1 30); do
  pct exec "$CTID" -- python3 --version >/dev/null 2>&1 && break
  sleep 1
done
pct exec "$CTID" -- python3 --version >/dev/null || { echo "Python 3 no está disponible en el CT; no intentaré instalar paquetes desde Internet."; exit 1; }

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
  pveum role list --output-format json | grep -q '"roleid":"PanelOperador"' \
    || pveum role add PanelOperador --privs 'VM.Audit VM.PowerMgmt VM.GuestAgent.Audit Sys.PowerMgmt'
  pveum acl modify / --users panel@pve --roles 'PVEAuditor,PanelOperador'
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
