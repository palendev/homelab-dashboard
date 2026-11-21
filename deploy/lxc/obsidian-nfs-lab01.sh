#!/bin/bash
# El vault de Obsidian vive en TrueNAS (VM 100). Este guion deja al NODO leyéndolo por NFS en solo lectura y
# sirviéndoselo por Syncthing al CT del panel, que así tiene una copia local y sigue mostrando los pendientes
# aunque se apaguen el NAS o el propio nodo. Córrelo en el nodo de Proxmox, como root:
#
#   bash deploy/lxc/obsidian-nfs-lab01.sh [CTID]
#
# Antes hay que haber corrido obsidian-syncthing.sh en el CT: este guion empareja los dos lados solo.
# Guía: docs/OBSIDIAN.md. No toca config.json ni secrets.env. El vault solo recibe una carpeta oculta vacía
# («.stfolder», el marcador que Syncthing exige); ningún otro archivo del vault se modifica.
set -euo pipefail

CTID="${1:-${CTID:-$(pct list | awk '$3=="homelab-panel"{print $1; exit}')}}"
NAS="${NAS:-192.168.1.210}"
EXPORT="${EXPORT:-/mnt/tank/data}"
PUNTO="${PUNTO:-/mnt/truenas-data}"
VAULT="${VAULT:-$PUNTO/Hermes/Obsidian/JMTS-Homelab}"
HOGAR=/var/lib/syncthing-obsidian
[ -n "$CTID" ] || { echo "No encuentro el CT homelab-panel. Uso: bash deploy/lxc/obsidian-nfs-lab01.sh CTID"; exit 1; }

export HOME="$HOGAR"
ST() { syncthing cli --home="$HOGAR" "$@"; }
CT() { pct exec "$CTID" -- runuser -u homelab-panel -- syncthing cli --home=/var/lib/homelab-panel/syncthing "$@"; }

echo "» 1/4 · El vault de TrueNAS en el nodo, de solo lectura y a prueba de reinicio"
mkdir -p "$PUNTO"
LINEA="$NAS:$EXPORT $PUNTO nfs4 ro,_netdev,x-systemd.automount,x-systemd.mount-timeout=120s,soft,timeo=100,retrans=3 0 0"
grep -q " $PUNTO " /etc/fstab || { cp -n /etc/fstab "/etc/fstab.antes-obsidian-$(date +%Y%m%d)"; printf '%s\n' "$LINEA" >> /etc/fstab; }
systemctl daemon-reload
# «soft» para que un NAS caído no cuelgue a Syncthing, y automount para que vuelva solo tras un corte.
ls "$VAULT" >/dev/null 2>&1 || { mount "$PUNTO" 2>/dev/null || true; }
ls "$VAULT" >/dev/null 2>&1 || { echo "No veo el vault en $VAULT. ¿Exporta $NAS:$EXPORT a este nodo?"; exit 1; }

echo "» 2/4 · Syncthing en el nodo"
command -v syncthing >/dev/null || { apt-get update -qq >/dev/null; DEBIAN_FRONTEND=noninteractive apt-get install -y -qq syncthing >/dev/null; }
mkdir -p "$HOGAR"
cat > /etc/systemd/system/obsidian-vault-syncthing.service <<UNIT
[Unit]
Description=Syncthing del vault de Obsidian (origen: TrueNAS por NFS, solo lectura) hacia el panel del homelab
Documentation=https://github.com/palendev/dashboard-homelab-jmts/blob/main/docs/OBSIDIAN.md
After=network-online.target
Wants=network-online.target

[Service]
Environment=HOME=$HOGAR
Environment=STNODEFAULTFOLDER=1
ExecStart=/usr/bin/syncthing serve --no-browser --no-restart --home=$HOGAR --gui-address=127.0.0.1:8385
Restart=on-failure
RestartSec=10
ProtectSystem=strict
ReadWritePaths=$HOGAR
PrivateTmp=true

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable --now obsidian-vault-syncthing.service >/dev/null
for _ in $(seq 40); do ST show system >/dev/null 2>&1 && break; sleep 1; done

echo "» 3/4 · La carpeta, en solo envío"
# Syncthing exige su marcador dentro de la carpeta y el montaje es ro: se crea una vez, remontando rw un instante.
[ -d "$VAULT/.stfolder" ] || { mount -o remount,rw "$PUNTO"; mkdir -p "$VAULT/.stfolder"; mount -o remount,ro "$PUNTO"; }
ST config folders list | grep -qx default && ST config folders default delete || true
ST config folders list | grep -qx obsidian-vault || ST config folders add --id obsidian-vault --label "Obsidian (vault de TrueNAS)" --path "$VAULT"
ST config folders obsidian-vault type set sendonly          # el nodo nunca escribe en el vault
ST config folders obsidian-vault fswatcher-enabled set false # en NFS el aviso por inotify no es fiable
ST config folders obsidian-vault rescan-intervals set 120

echo "» 4/4 · Emparejar con el CT $CTID"
ID_NODO="$(ST show system | python3 -c 'import json,sys; print(json.load(sys.stdin)["myID"])')"
ID_CT="$(CT show system | python3 -c 'import json,sys; print(json.load(sys.stdin)["myID"])')"
ST config devices list | grep -qx "$ID_CT" || ST config devices add --device-id "$ID_CT" --name "Panel HomeLab (CT $CTID)"
ST config folders obsidian-vault devices list | grep -qx "$ID_CT" || ST config folders obsidian-vault devices add --device-id "$ID_CT"
CT config devices list | grep -qx "$ID_NODO" || CT config devices add --device-id "$ID_NODO" --name "$(hostname) (vault de TrueNAS)"
CT config folders obsidian-vault devices list | grep -qx "$ID_NODO" || CT config folders obsidian-vault devices add --device-id "$ID_NODO"
CT config folders obsidian-vault type set receiveonly        # la copia del panel es una réplica de lectura

echo
echo "Listo. El vault baja al CT en un par de minutos. Comprobar:"
echo "  curl -s http://\$(pct exec $CTID -- hostname -I | awk '{print \$1}'):8080/api/status | python3 -c 'import json,sys; print(json.load(sys.stdin)[\"pendientes_origen\"])'"
