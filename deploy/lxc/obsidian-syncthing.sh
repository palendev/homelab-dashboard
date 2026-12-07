#!/bin/bash
# Deja el vault de Obsidian copiado dentro del CT del panel con Syncthing (T-87), para que la pestaña
# Pendientes no dependa de que la PC esté encendida. Córrelo en el nodo de Proxmox:
#
#   cd /root/dashboard-homelab-jmts && bash deploy/lxc/obsidian-syncthing.sh [CTID] [ID-DE-LA-PC]
#
# 1.ª vez sin ID: instala Syncthing en el CT y te dice el ID del CT para añadirlo en la PC.
# 2.ª vez con el ID de la PC: añade la PC y la carpeta «obsidian-vault» → /var/lib/homelab-panel/obsidian.
# Guía completa (lado PC incluido): docs/OBSIDIAN.md. No toca config.json ni secrets.env.
set -euo pipefail

CTID="${1:-${CTID:-$(pct list | awk '$3=="homelab-panel"{print $1; exit}')}}"
PC_ID="${2:-${PC_ID:-}}"
[ -n "$CTID" ] || { echo "No encuentro el CT homelab-panel. Uso: bash deploy/lxc/obsidian-syncthing.sh CTID [ID-DE-LA-PC]"; exit 1; }
if [ -n "$PC_ID" ] && ! [[ "$PC_ID" =~ ^[A-Z2-7]{7}(-[A-Z2-7]{7}){7}$ ]]; then
  echo "Ese no parece un ID de Syncthing (8 grupos de 7 letras/números separados por guiones)."; exit 1
fi

echo "» Syncthing en el CT $CTID"
pct exec "$CTID" -- env PC_ID="$PC_ID" bash -s <<'CT'
set -euo pipefail
USUARIO=homelab-panel
ESTADO=/var/lib/homelab-panel
HOGAR=$ESTADO/syncthing
VAULT=$ESTADO/obsidian
ST() { runuser -u "$USUARIO" -- syncthing cli --home="$HOGAR" "$@"; }

command -v syncthing >/dev/null || { apt-get update -qq; DEBIAN_FRONTEND=noninteractive apt-get install -y -qq syncthing >/dev/null; }
id "$USUARIO" >/dev/null 2>&1 || { echo "Falta el usuario $USUARIO: instala el panel primero (deploy/instalar.sh)"; exit 1; }
install -d -o "$USUARIO" -g "$USUARIO" -m 0750 "$ESTADO" "$HOGAR" "$VAULT"
# En el CT no hace falta la configuración de Obsidian ni la papelera: solo las notas.
[ -f "$VAULT/.stignore" ] || { printf '.obsidian\n.trash\n' > "$VAULT/.stignore"; chown "$USUARIO:$USUARIO" "$VAULT/.stignore"; }

cat > /etc/systemd/system/homelab-panel-syncthing.service <<UNIT
[Unit]
Description=Syncthing del Panel HomeLab (vault de Obsidian)
After=network-online.target
Wants=network-online.target

[Service]
User=$USUARIO
Group=$USUARIO
Environment=STNODEFAULTFOLDER=1
ExecStart=/usr/bin/syncthing serve --no-browser --no-restart --home=$HOGAR --gui-address=127.0.0.1:8384
Restart=on-failure
RestartSec=10
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
ReadWritePaths=$ESTADO

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable --now homelab-panel-syncthing.service >/dev/null
for _ in $(seq 30); do ST show system >/dev/null 2>&1 && break; sleep 1; done
ID_CT=$(ST show system | python3 -c 'import json,sys; print(json.load(sys.stdin)["myID"])')

# Sin la carpeta «Sync» de ejemplo (su ruta no es escribible en el CT).
ST config folders list | grep -qx default && ST config folders default delete
# Carpeta con ID fijo: en la PC se comparte el vault con ese mismo ID y entra sola, sin aceptar nada aquí.
ST config folders list | grep -qx obsidian-vault || \
  ST config folders add --id obsidian-vault --label "Obsidian" --path "$VAULT"
if [ -n "$PC_ID" ]; then
  ST config devices list | grep -qx "$PC_ID" || ST config devices add --device-id "$PC_ID" --name "PC de Jordan"
  ST config folders obsidian-vault devices list | grep -qx "$PC_ID" || \
    ST config folders obsidian-vault devices add --device-id "$PC_ID"
  echo "✓ PC añadida. Cuando la PC esté encendida, el vault baja a $VAULT y desde ahí el panel ya no la necesita."
fi
IP=$(hostname -I | awk '{print $1}')
echo
echo "ID de Syncthing del CT (añádelo en la PC):"
echo "   $ID_CT"
echo "Dirección del CT para la PC: tcp://$IP:22000"
echo "Carpeta: ID «obsidian-vault» → $VAULT"
CT
echo "Siguiente paso: docs/OBSIDIAN.md (lado PC). Luego, en config.json, el bloque «pendientes» ya apunta a esa carpeta."
