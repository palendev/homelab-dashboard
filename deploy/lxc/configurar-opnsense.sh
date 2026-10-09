#!/usr/bin/env bash
# Ejecutar en la PC local desde la raíz del repositorio. Los secretos solo viajan por stdin SSH.
set -euo pipefail

CT_HOST="${PANEL_HOST:-192.168.1.30}"
CT_USER="${PANEL_USER:-jordan}"
CT_KEY="${PANEL_SSH_KEY:-$HOME/.ssh/codex_homelab_panel_ct111}"
[[ -r "$CT_KEY" ]] || { echo "No encuentro la llave SSH del CT: $CT_KEY" >&2; exit 1; }

read_tty() {
  local prompt="$1" var="$2" secret="${3:-no}"
  printf '%s' "$prompt" >/dev/tty
  if [[ "$secret" == yes ]]; then IFS= read -r -s "$var" </dev/tty; printf '\n' >/dev/tty
  else IFS= read -r "$var" </dev/tty; fi
}

read_tty 'API key de OPNsense (no se mostrará): ' API_KEY yes
read_tty 'API secret de OPNsense (no se mostrará): ' API_SECRET yes
read_tty 'Ruta local del certificado CA de OPNsense (Enter si Debian ya confía en él): ' CA_PATH
read_tty 'Contraseña sudo de jordan en el CT (no se mostrará): ' SUDO_PASS yes
[[ -n "$API_KEY" && -n "$API_SECRET" ]] || { echo 'La key y el secret son obligatorios.' >&2; exit 1; }
CA_B64=''
if [[ -n "$CA_PATH" ]]; then
  [[ -r "$CA_PATH" ]] || { echo "No puedo leer el certificado: $CA_PATH" >&2; exit 1; }
  openssl x509 -in "$CA_PATH" -noout -checkhost opnsense.internal >/dev/null || {
    echo 'El certificado no corresponde a opnsense.internal.' >&2; exit 1;
  }
  openssl x509 -in "$CA_PATH" -noout -subject -fingerprint -sha256
  read_tty 'Compara la huella con el certificado de OPNsense y escribe CONFIRMO si coincide: ' CONFIRM
  [[ "$CONFIRM" == CONFIRMO ]] || { echo 'No se instalará el certificado.' >&2; exit 1; }
  CA_B64="$(base64 -w0 < "$CA_PATH")"
fi

REMOTE_HELPER="/home/$CT_USER/configurar-opnsense-ct.py"
scp -i "$CT_KEY" -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=8 \
  "$(dirname "$0")/configurar-opnsense-ct.py" "$CT_USER@$CT_HOST:$REMOTE_HELPER"
if ! printf '%s\n%s\n%s\n%s\n' "$SUDO_PASS" "$API_KEY" "$API_SECRET" "$CA_B64" |
  ssh -T -i "$CT_KEY" -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=8 "$CT_USER@$CT_HOST" \
    "sudo -S -p '' python3 '$REMOTE_HELPER' && rm -f '$REMOTE_HELPER'"; then
  unset API_KEY API_SECRET CA_B64 SUDO_PASS
  exit 1
fi
unset API_KEY API_SECRET CA_B64 SUDO_PASS

python3 - "$CT_HOST" <<'PY'
import json, sys, time, urllib.request
host = sys.argv[1]
deadline = time.monotonic() + 45
last = None
while time.monotonic() < deadline:
    try:
        with urllib.request.urlopen(f"http://{host}:8080/api/status", timeout=4) as response:
            data = json.load(response)
        last = data.get("integrations", {}).get("opnsense", {})
        if last.get("ok") and last.get("data", {}).get("interfaces"):
            print(f"OPNsense conectada: {len(last['data']['interfaces'])} interfaces reales. Vuelve a consultar en 5 s para ver tasas.")
            break
        if last.get("error"):
            message = last["error"]
            print("El panel recibió la API, pero reporta:", message)
            if "HTTP 401" in message:
                raise SystemExit("OPNsense rechazó key/secret (401). Revisa que ingresaste ambos valores sin 'key='/'secret=' y usa la pareja descargada al generar la API key.")
            if "HTTP 403" in message:
                raise SystemExit("La pareja autenticó, pero al usuario le falta el privilegio de solo lectura Reporting: Traffic en OPNsense.")
    except Exception as error:
        print("Esperando al panel:", error)
    time.sleep(5)
else:
    raise SystemExit("No se confirmaron interfaces desde OPNsense; revisa el error anterior en /api/status.")
PY
