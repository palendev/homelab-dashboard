#!/bin/bash
# Lo ejecuta panel-auto.timer en LAB01: si la rama tiene commits nuevos, despliega en el CT.
set -euo pipefail
DESTINO="${1:-/root/panel-auto}"
RAMA="${RAMA:-rama/eloquent-hawking-9n1dfi}"
CTID="${CTID:-111}"
cd "$DESTINO"
git fetch -q origin "$RAMA"
ACTUAL="$(git rev-parse HEAD)"; NUEVO="$(git rev-parse "origin/$RAMA")"
if [ "$ACTUAL" = "$NUEVO" ] && [ "${FORZAR:-0}" != "1" ]; then exit 0; fi
echo "Nuevo commit ${NUEVO:0:7} (antes ${ACTUAL:0:7}) → desplegando en CT $CTID"
git checkout -q -B "$RAMA" "origin/$RAMA"     # copia gestionada: siempre igual al remoto
SIN_PULL=1 bash "$DESTINO/deploy/lxc/actualizar.sh" "$CTID"
