#!/bin/bash
# Actualiza el panel dentro de su CT con lo último del repositorio. Córrelo en el nodo de Proxmox:
#
#   cd /root/dashboard-homelab-jmts && bash deploy/lxc/actualizar.sh [CTID]
#
# Hace git pull aquí (el nodo tiene acceso al repo privado), copia y reinstala.
# config.json y secrets.env del CT no se tocan.
set -euo pipefail

REPO="$(cd "$(dirname "$0")/../.." && pwd)"
CTID="${1:-${CTID:-$(pct list | awk '$3=="homelab-panel"{print $1; exit}')}}"
[ -n "$CTID" ] || { echo "No encuentro el CT homelab-panel. Uso: bash deploy/lxc/actualizar.sh CTID"; exit 1; }

echo "» git pull"
git -C "$REPO" pull --ff-only
echo "» Copiando a CT $CTID"
TMP="$(mktemp /tmp/panel-XXXX.tgz)"
tar -C "$REPO" --exclude='__pycache__' --exclude='config.json' --exclude='secrets.env' -czf "$TMP" panel deploy
pct push "$CTID" "$TMP" /tmp/panel.tgz
pct exec "$CTID" -- sh -c 'mkdir -p /opt/homelab-panel/src && rm -rf /opt/homelab-panel/src/* && tar -xzf /tmp/panel.tgz -C /opt/homelab-panel/src && rm /tmp/panel.tgz'
rm -f "$TMP"
pct exec "$CTID" -- sh /opt/homelab-panel/src/deploy/instalar.sh
echo "✓ Actualizado. La mini PC recoge los cambios sola en la siguiente recarga (Ajustes → Recargar)."
