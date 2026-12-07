#!/bin/bash
# Prepara un nodo de Proxmox para encenderse y apagarse desde el panel (T-93). En cada nodo (LAB01, sunny…):
#
#   bash deploy/lxc/wol-nodo.sh
#
# 1. Deja el Wake-on-LAN fijo en la tarjeta física del puente vmbr0 (Debian lo puede desactivar al apagar).
# 2. Da al usuario del panel (panel@pve) permiso para apagar/reiniciar nodos (Sys.PowerMgmt). Es de todo el
#    clúster: basta con que se aplique en un nodo, repetirlo no hace daño.
set -euo pipefail
[ "$(id -u)" -eq 0 ] || { echo "Ejecuta como root en el nodo." >&2; exit 1; }
PUENTE="${PUENTE:-vmbr0}"

command -v ethtool >/dev/null || { apt-get update -qq; DEBIAN_FRONTEND=noninteractive apt-get install -y -qq ethtool >/dev/null; }
TARJETAS=$(ls "/sys/class/net/$PUENTE/brif" 2>/dev/null | grep -Ev '^(tap|veth|fwpr|fwln)' || true)
[ -n "$TARJETAS" ] || { echo "No encuentro la tarjeta física de $PUENTE; pásala con PUENTE=… o revisa ip link" >&2; exit 1; }

cat > /etc/systemd/system/wol@.service <<'UNIT'
[Unit]
Description=Wake-on-LAN en %i (panel del homelab)
After=network.target

[Service]
Type=oneshot
ExecStart=/usr/sbin/ethtool -s %i wol g

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
for IF in $TARJETAS; do
  SOPORTA=$(ethtool "$IF" | sed -n 's/^\s*Supports Wake-on: //p')
  case "$SOPORTA" in
    *g*) systemctl enable --now "wol@$IF.service" >/dev/null
         echo "✓ $IF ($(cat /sys/class/net/$IF/address)): Wake-on-LAN $(ethtool "$IF" | sed -n 's/^\s*Wake-on: //p') (g = activado)";;
    *)   echo "✗ $IF no admite Wake-on-LAN por paquete mágico (Supports Wake-on: ${SOPORTA:-nada})";;
  esac
done

if pveum role list --output-format json | grep -q '"roleid":"PanelOperador"'; then
  pveum role modify PanelOperador --privs 'VM.Audit VM.PowerMgmt VM.GuestAgent.Audit Sys.PowerMgmt'
  echo "✓ panel@pve puede apagar y reiniciar nodos (Sys.PowerMgmt)"
else
  echo "AVISO: no existe el rol PanelOperador; créalo con deploy/lxc/crear-lxc.sh o añade Sys.PowerMgmt a mano"
fi
echo
echo "En la BIOS de este nodo: Wake-on-LAN (o «Power On by PCI-E») activado y ErP/EuP desactivado."
echo "Recomendado: «Restore on AC power loss» → Power On, para que arranque solo tras un apagón."
