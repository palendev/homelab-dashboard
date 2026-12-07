#!/bin/sh
# Instala o actualiza el Panel HomeLab JMTS en este equipo (el LXC de LAB01 o cualquier Debian).
# Idempotente. Instala config.lab.json (la configuración real, versionada en git) como config.json
# y guarda la anterior en config.json.anterior. De secrets.env nunca cambia ni borra un valor: solo añade,
# al final y con el valor de ejemplo, las claves nuevas de secrets.env.example que aún no tenga.
#
#   sudo sh deploy/instalar.sh
#
# Variables opcionales: PUERTO (8080)
set -eu

REPO="$(cd "$(dirname "$0")/.." && pwd)"
APP=/opt/homelab-panel/app
ETC=/etc/homelab-panel
USUARIO=homelab-panel
PUERTO="${PUERTO:-8080}"

[ "$(id -u)" -eq 0 ] || { echo "Córrelo como root (sudo)."; exit 1; }
[ -f "$REPO/panel/server.py" ] || { echo "No encuentro panel/ junto a este script."; exit 1; }

echo "» Paquetes"
if ! command -v python3 >/dev/null 2>&1; then
  apt-get update -qq && apt-get install -y -qq python3 ca-certificates >/dev/null
fi

echo "» Usuario de servicio"
id "$USUARIO" >/dev/null 2>&1 || useradd --system --home /opt/homelab-panel --shell /usr/sbin/nologin "$USUARIO"

echo "» Código en $APP"
mkdir -p "$APP.nuevo"
cp -a "$REPO/panel/." "$APP.nuevo/"
rm -rf "$APP.nuevo/tests" "$APP.nuevo/config.json" "$APP.nuevo/secrets.env"
find "$APP.nuevo" -name __pycache__ -prune -exec rm -rf {} +
rm -rf "$APP" && mv "$APP.nuevo" "$APP"
chown -R root:root "$APP"

echo "» Configuración en $ETC"
mkdir -p "$ETC"
[ -f "$ETC/config.json" ] && cp "$ETC/config.json" "$ETC/config.json.anterior"
cp "$APP/config.lab.json" "$ETC/config.json"; echo "  config.json ← config.lab.json ($(cat "$APP/REVISION" 2>/dev/null || echo 'sin revisión'))"
if [ ! -f "$ETC/secrets.env" ]; then
  cp "$APP/secrets.env.example" "$ETC/secrets.env"; echo "  creado secrets.env (pon los tokens)"
else
  nuevas=""
  for clave in $(sed -n 's/^\([A-Z][A-Z0-9_]*\)=.*/\1/p' "$APP/secrets.env.example"); do
    grep -q "^$clave=" "$ETC/secrets.env" || nuevas="$nuevas $clave"
  done
  if [ -n "$nuevas" ]; then
    { echo; echo "# Añadidas por instalar.sh el $(date +%F). Rellénalas; la explicación está en secrets.env.example"
      for clave in $nuevas; do grep -m1 "^$clave=" "$APP/secrets.env.example"; done; } >> "$ETC/secrets.env"
    echo "  secrets.env: claves nuevas añadidas →$nuevas"
  fi
fi
chown root:"$USUARIO" "$ETC" "$ETC/config.json" "$ETC/secrets.env"
chmod 750 "$ETC"; chmod 640 "$ETC/config.json"; chmod 640 "$ETC/secrets.env"

echo "» Servicio systemd"
cat > /etc/systemd/system/homelab-panel.service <<UNIT
[Unit]
Description=Panel HomeLab JMTS (pantalla del rack)
After=network-online.target
Wants=network-online.target
StartLimitIntervalSec=5min
StartLimitBurst=4

[Service]
Type=simple
User=$USUARIO
Group=$USUARIO
WorkingDirectory=$APP
Environment=PANEL_CONFIG=$ETC/config.json
Environment=PANEL_SECRETS=$ETC/secrets.env
Environment=PANEL_DATA=/var/lib/homelab-panel
Environment=PANEL_PORT=$PUERTO
Environment=PYTHONUNBUFFERED=1
EnvironmentFile=-$ETC/secrets.env
ExecStart=/usr/bin/python3 $APP/server.py
Restart=always
RestartSec=10
# El proceso base usa ~80 MiB. Estos límites contienen una regresión o fuga antes de
# que el CT consuma toda su RAM/swap o compita con las VMs del nodo.
MemoryHigh=320M
MemoryMax=384M
MemorySwapMax=64M
CPUQuota=70%
TasksMax=64
LimitNOFILE=256
StateDirectory=homelab-panel
StateDirectoryMode=0750
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable homelab-panel >/dev/null 2>&1
systemctl restart homelab-panel

if id jordan >/dev/null 2>&1; then
  echo "» Actualización remota por SSH (usuario jordan)"
  install -o root -g root -m 755 "$REPO/deploy/lxc/ct-update.sh" /usr/local/sbin/homelab-panel-ct-update
  install -o root -g root -m 644 "$REPO/deploy/lxc/homelab-panel-deploy.service" /etc/systemd/system/homelab-panel-deploy.service
  install -o root -g root -m 644 "$REPO/deploy/lxc/homelab-panel-deploy.path" /etc/systemd/system/homelab-panel-deploy.path
  systemctl daemon-reload
  systemctl enable --now homelab-panel-deploy.path >/dev/null
fi

echo "» Comprobando"
i=0
until python3 -c "import urllib.request,sys;urllib.request.urlopen('http://127.0.0.1:$PUERTO/api/health',timeout=2)" 2>/dev/null; do
  i=$((i + 1)); [ $i -lt 15 ] || { echo "El panel no responde. Mira: journalctl -u homelab-panel -n 50"; exit 1; }
  sleep 1
done
IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
echo
echo "✓ Panel funcionando en http://${IP:-IP-DEL-EQUIPO}:$PUERTO"
echo "  Configuración: $ETC/config.json · Secretos: $ETC/secrets.env"
echo "  Tras editar secretos: systemctl restart homelab-panel · Registro: journalctl -u homelab-panel -f"
