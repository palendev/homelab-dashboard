#!/usr/bin/env bash
# Ejecutar en la PC local, desde la raíz del repositorio:
#
#   bash deploy/lxc/configurar-hermes.sh
#
# Pide el usuario y la contraseña de Hermes Agent (LXC 102) y los deja en el secrets.env del CT del
# panel. Los valores solo viajan por stdin de SSH: no se muestran, no quedan en el historial del
# shell, no pasan por argumentos de proceso y nunca entran al repositorio. Al terminar comprueba
# que el panel ya habla con Hermes.
set -euo pipefail

NODO="${LAB01_HOST:-192.168.1.250}"
LLAVE="${LAB01_SSH_KEY:-$HOME/.ssh/visor-ed25519}"
CTID="${CTID:-111}"
PANEL="${PANEL_HOST:-192.168.1.30}"
URL_DEFECTO="${HERMES_URL_DEFECTO:-http://192.168.1.129:9119}"
RUTA_DEFECTO="${HERMES_CHAT_PATH_DEFECTO:-/api/chat}"
AYUDANTE="$(dirname "$0")/configurar-hermes-ct.py"

[[ -r "$LLAVE" ]] || { echo "No encuentro la llave SSH del nodo: $LLAVE" >&2; exit 1; }
[[ -r "$AYUDANTE" ]] || { echo "No encuentro $AYUDANTE" >&2; exit 1; }
SSH=(ssh -T -i "$LLAVE" -o IdentitiesOnly=yes -o ConnectTimeout=8 "root@$NODO")

leer() { # leer 'texto' VARIABLE [si]
  local texto="$1" var="$2" secreto="${3:-no}"
  printf '%s' "$texto" >/dev/tty
  if [[ "$secreto" == si ]]; then IFS= read -r -s "$var" </dev/tty; printf '\n' >/dev/tty
  else IFS= read -r "$var" </dev/tty; fi
}

leer "URL de Hermes [$URL_DEFECTO]: " URL
leer "Ruta de chat [$RUTA_DEFECTO]: " RUTA
leer 'Usuario de Hermes: ' USUARIO
leer 'Contraseña de Hermes (no se mostrará): ' CLAVE si
[[ -n "$USUARIO" && -n "$CLAVE" ]] || { echo 'El usuario y la contraseña son obligatorios.' >&2; exit 1; }

# El ayudante va primero (sin secretos); después los valores por stdin.
"${SSH[@]}" "cat > /tmp/configurar-hermes-ct.py && pct push $CTID /tmp/configurar-hermes-ct.py /tmp/configurar-hermes-ct.py --perms 700 && rm -f /tmp/configurar-hermes-ct.py" < "$AYUDANTE"

if ! printf '%s\n%s\n%s\n%s\n' "${URL:-$URL_DEFECTO}" "${RUTA:-$RUTA_DEFECTO}" "$USUARIO" "$CLAVE" |
  "${SSH[@]}" "pct exec $CTID -- python3 /tmp/configurar-hermes-ct.py; estado=\$?; pct exec $CTID -- rm -f /tmp/configurar-hermes-ct.py; exit \$estado"; then
  unset USUARIO CLAVE
  echo 'No se pudieron guardar las credenciales.' >&2
  exit 1
fi
unset USUARIO CLAVE

python3 - "$PANEL" <<'PY'
import json, sys, time, urllib.request
host = sys.argv[1]
base = f"http://{host}:8080/api/yayen/hermes"
for _ in range(10):
    try:
        with urllib.request.urlopen(base, timeout=4) as respuesta:
            if json.load(respuesta).get("configured"):
                break
    except Exception as error:
        print("Esperando al panel:", error)
    time.sleep(3)
else:
    raise SystemExit("El panel sigue diciendo que Hermes no está configurado.")
print("El panel ya tiene las credenciales de Hermes. Probando una pregunta real…")
peticion = urllib.request.Request(base, data=json.dumps({"text": "¿Cómo va todo?"}).encode(),
                                  headers={"Content-Type": "application/json", "X-Panel": "1"}, method="POST")
try:
    with urllib.request.urlopen(peticion, timeout=70) as respuesta:
        print("Hermes responde:", json.load(respuesta).get("reply"))
except urllib.error.HTTPError as error:
    detalle = json.loads(error.read() or b"{}").get("error", error)
    raise SystemExit(f"Hermes no contestó: {detalle}")
PY
