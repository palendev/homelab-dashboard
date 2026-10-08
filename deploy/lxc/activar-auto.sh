#!/bin/bash
# Despliegue automático del panel: LAB01 consulta GitHub cada 2 minutos y, si la rama tiene
# commits nuevos, actualiza el CT del panel. Así quien trabaja en el repo despliega con un push,
# sin abrir puertos ni dar acceso a la red de la casa. Usa una deploy key de SOLO LECTURA.
#
#   bash activar-auto.sh            # 1.ª vez: crea la llave y la muestra → añádela en GitHub
#   bash activar-auto.sh            # 2.ª vez: clona con la llave y activa el temporizador
#
# Variables: RAMA (rama/eloquent-hawking-9n1dfi)  CTID (111)  DESTINO (/root/panel-auto)
set -euo pipefail
RAMA="${RAMA:-rama/eloquent-hawking-9n1dfi}"
CTID="${CTID:-111}"
DESTINO="${DESTINO:-/root/panel-auto}"
LLAVE=/root/.ssh/panel_deploy
REPO_SSH="git@github.com:palendev/dashboard-homelab-jmts.git"

[ "$(id -u)" -eq 0 ] || { echo "Córrelo como root en LAB01."; exit 1; }
command -v pct >/dev/null || { echo "Esto va en el nodo de Proxmox (LAB01)."; exit 1; }
mkdir -p /root/.ssh && chmod 700 /root/.ssh

if [ ! -f "$LLAVE" ]; then
  ssh-keygen -q -t ed25519 -N "" -C "lab01-panel-deploy" -f "$LLAVE"
  echo
  echo "1) Copia esta llave pública:"
  echo
  cat "$LLAVE.pub"
  echo
  echo "2) GitHub → palendev/dashboard-homelab-jmts → Settings → Deploy keys → Add deploy key"
  echo "   Título: lab01-panel · NO marques «Allow write access» · Add key"
  echo "3) Vuelve a ejecutar: bash $0"
  exit 0
fi

grep -q "panel_deploy" /root/.ssh/config 2>/dev/null || cat >> /root/.ssh/config <<CFG
Host github-panel
  HostName github.com
  User git
  IdentityFile $LLAVE
  IdentitiesOnly yes
CFG
ssh-keygen -F github.com >/dev/null 2>&1 || ssh-keyscan -t ed25519 github.com >> /root/.ssh/known_hosts 2>/dev/null
URL="${REPO_SSH/git@github.com/git@github-panel}"

if [ -d "$DESTINO/.git" ]; then
  git -C "$DESTINO" remote set-url origin "$URL"
else
  git clone --branch "$RAMA" "$URL" "$DESTINO" || { echo "No pude clonar: ¿añadiste la deploy key en GitHub?"; exit 1; }
fi

cat > /etc/systemd/system/panel-auto.service <<UNIT
[Unit]
Description=Despliegue automático del Panel HomeLab JMTS (rama $RAMA → CT $CTID)
After=network-online.target

[Service]
Type=oneshot
Environment=RAMA=$RAMA CTID=$CTID
ExecStart=/bin/bash $DESTINO/deploy/lxc/auto-actualizar.sh $DESTINO
UNIT
cat > /etc/systemd/system/panel-auto.timer <<UNIT
[Unit]
Description=Revisa cada 2 minutos si hay cambios del panel

[Timer]
OnBootSec=1min
OnUnitActiveSec=2min

[Install]
WantedBy=timers.target
UNIT
systemctl daemon-reload
systemctl enable --now panel-auto.timer >/dev/null
# Primer despliegue ya, aunque la copia esté al día con GitHub.
RAMA="$RAMA" CTID="$CTID" FORZAR=1 bash "$DESTINO/deploy/lxc/auto-actualizar.sh" "$DESTINO"
echo "✓ Despliegue automático activo: rama $RAMA → CT $CTID cada 2 min."
echo "  Registro: journalctl -u panel-auto -n 30 · Pausar: systemctl disable --now panel-auto.timer"
