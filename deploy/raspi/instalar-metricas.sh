#!/bin/sh
# Instala un endpoint de solo lectura, sin dependencias, limitado al LXC del panel.
set -eu
[ "$(id -u)" -eq 0 ] || { echo "Ejecuta con sudo." >&2; exit 1; }
SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
install -d -o root -g root -m 755 /opt/raspi-metrics
install -o root -g root -m 644 "$SCRIPT_DIR/metrics-agent.py" /opt/raspi-metrics/metrics-agent.py
install -o root -g root -m 644 "$SCRIPT_DIR/raspi-metrics.service" /etc/systemd/system/raspi-metrics.service
systemctl daemon-reload
systemctl enable --now raspi-metrics.service
systemctl --no-pager --full status raspi-metrics.service
