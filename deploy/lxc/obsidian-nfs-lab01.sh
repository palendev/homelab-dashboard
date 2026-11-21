#!/bin/bash
# El vault de Obsidian vive en TrueNAS (VM 100). Este guion deja al NODO montándolo por NFS y sirviéndoselo
# por Syncthing al CT del panel, que así tiene una copia local: sigue mostrando los pendientes aunque se
# apaguen el NAS o el propio nodo, y puede marcarlos y añadirlos desde la pantalla. Correr en el nodo, root:
#
#   bash deploy/lxc/obsidian-nfs-lab01.sh [CTID]
#
# Antes hay que haber corrido obsidian-syncthing.sh en el CT. Guía: docs/OBSIDIAN.md.
# No toca config.json ni secrets.env. Lo único que añade al vault es «.stfolder», el marcador de Syncthing.
set -euo pipefail

CTID="${1:-${CTID:-$(pct list | awk '$3=="homelab-panel"{print $1; exit}')}}"
NAS="${NAS:-192.168.1.210}"
EXPORT="${EXPORT:-/mnt/tank/data}"
PUNTO="${PUNTO:-/mnt/truenas-data}"
VAULT="${VAULT:-$PUNTO/Hermes/Obsidian/JMTS-Homelab}"
HOGAR=/var/lib/syncthing-obsidian
# Dueño de los archivos del vault en TrueNAS. Con sec=sys el NFS deja escribir a ese uid; a root lo degrada
# a «nobody» (root_squash) y no podría. Comprobar con: stat -c %u "$VAULT/Inicio.md"
UID_VAULT="${UID_VAULT:-100000}"
[ -n "$CTID" ] || { echo "No encuentro el CT homelab-panel. Uso: bash deploy/lxc/obsidian-nfs-lab01.sh CTID"; exit 1; }

export HOME="$HOGAR"
ST() { syncthing cli --home="$HOGAR" "$@"; }
CT() { pct exec "$CTID" -- runuser -u homelab-panel -- syncthing cli --home=/var/lib/homelab-panel/syncthing "$@"; }

echo "» 1/4 · El vault de TrueNAS en el nodo, a prueba de reinicio"
mkdir -p "$PUNTO"
LINEA="$NAS:$EXPORT $PUNTO nfs4 rw,_netdev,x-systemd.automount,x-systemd.mount-timeout=120s,soft,timeo=100,retrans=3 0 0"
grep -q " $PUNTO " /etc/fstab || { cp -n /etc/fstab "/etc/fstab.antes-obsidian-$(date +%Y%m%d)"; printf '%s\n' "$LINEA" >> /etc/fstab; }
systemctl daemon-reload
# «soft» para que un NAS caído no cuelgue a Syncthing; automount para que vuelva solo tras un corte.
ls "$VAULT" >/dev/null 2>&1 || mount "$PUNTO" 2>/dev/null || true
ls "$VAULT" >/dev/null 2>&1 || { echo "No veo el vault en $VAULT. ¿Exporta $NAS:$EXPORT a este nodo?"; exit 1; }

echo "» 2/4 · Syncthing en el nodo, corriendo como el dueño del vault (uid $UID_VAULT)"
command -v syncthing >/dev/null || { apt-get update -qq >/dev/null; DEBIAN_FRONTEND=noninteractive apt-get install -y -qq syncthing >/dev/null; }
mkdir -p "$HOGAR"; chown -R "$UID_VAULT:$UID_VAULT" "$HOGAR"
# setpriv en vez de User=: systemd exige un usuario con nombre, y no hace falta crear uno en el nodo
# para un uid que ya existe como mapeo de los CT sin privilegios.
cat > /etc/systemd/system/obsidian-vault-syncthing.service <<UNIT
[Unit]
Description=Syncthing del vault de Obsidian (TrueNAS por NFS) hacia el panel del homelab
Documentation=https://github.com/palendev/dashboard-homelab-jmts/blob/main/docs/OBSIDIAN.md
After=network-online.target
Wants=network-online.target
RequiresMountsFor=$PUNTO

[Service]
Environment=HOME=$HOGAR
Environment=STNODEFAULTFOLDER=1
ExecStart=/usr/bin/setpriv --reuid=$UID_VAULT --regid=$UID_VAULT --clear-groups /usr/bin/syncthing serve --no-browser --no-restart --home=$HOGAR --gui-address=127.0.0.1:8385
Restart=on-failure
RestartSec=10
ProtectSystem=strict
ReadWritePaths=$HOGAR $PUNTO
PrivateTmp=true

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable --now obsidian-vault-syncthing.service >/dev/null
systemctl restart obsidian-vault-syncthing.service
for _ in $(seq 40); do ST show system >/dev/null 2>&1 && break; sleep 1; done

echo "» 3/4 · La carpeta del vault"
[ -d "$VAULT/.stfolder" ] || setpriv --reuid="$UID_VAULT" --regid="$UID_VAULT" --clear-groups mkdir -p "$VAULT/.stfolder"
ST config folders list | grep -qx default && ST config folders default delete || true
ST config folders list | grep -qx obsidian-vault || ST config folders add --id obsidian-vault --label "Obsidian (vault de TrueNAS)" --path "$VAULT"
ST config folders obsidian-vault type set sendreceive
ST config folders obsidian-vault fswatcher-enabled set false  # en NFS el aviso por inotify no es fiable
ST config folders obsidian-vault rescan-intervals set 120

echo "» 4/4 · Emparejar con el CT $CTID"
ID_NODO="$(ST show system | python3 -c 'import json,sys; print(json.load(sys.stdin)["myID"])')"
ID_CT="$(CT show system | python3 -c 'import json,sys; print(json.load(sys.stdin)["myID"])')"
ST config devices list | grep -qx "$ID_CT" || ST config devices add --device-id "$ID_CT" --name "Panel HomeLab (CT $CTID)"
ST config folders obsidian-vault devices list | grep -qx "$ID_CT" || ST config folders obsidian-vault devices add --device-id "$ID_CT"
CT config devices list | grep -qx "$ID_NODO" || CT config devices add --device-id "$ID_NODO" --name "$(hostname) (vault de TrueNAS)"
CT config folders obsidian-vault devices list | grep -qx "$ID_NODO" || CT config folders obsidian-vault devices add --device-id "$ID_NODO"
CT config folders obsidian-vault type set sendreceive

echo
echo "Listo. El vault baja al CT en un par de minutos y lo que marques en el panel vuelve al vault."
