#!/usr/bin/env bash
# Ejecutar en la PC local desde cualquier carpeta: bash .../confiar-certificado-opnsense.sh CERT.pem
set -euo pipefail

CERT="${1:-}"
[[ -r "$CERT" ]] || { echo 'Indica la ruta local a un certificado PEM legible.' >&2; exit 1; }
command -v openssl >/dev/null || { echo 'Falta openssl en la PC.' >&2; exit 1; }
openssl x509 -in "$CERT" -noout -checkhost opnsense.internal >/dev/null || {
  echo 'El certificado no corresponde a opnsense.internal.' >&2; exit 1;
}
echo 'Certificado que se instalará:'
openssl x509 -in "$CERT" -noout -subject -issuer -fingerprint -sha256
printf 'Compara esa huella con el certificado de OPNsense. ¿Coincide? Escribe CONFIRMO: ' >/dev/tty
IFS= read -r CONFIRM </dev/tty
[[ "$CONFIRM" == CONFIRMO ]] || { echo 'No se instaló ningún certificado.' >&2; exit 1; }

CT_HOST="${PANEL_HOST:-192.168.1.30}"
CT_USER="${PANEL_USER:-jordan}"
CT_KEY="${PANEL_SSH_KEY:-$HOME/.ssh/codex_homelab_panel_ct111}"
[[ -r "$CT_KEY" ]] || { echo "No encuentro la llave SSH del CT: $CT_KEY" >&2; exit 1; }
LOCAL_DIR="$(cd "$(dirname "$0")" && pwd)"
REMOTE_CERT="/home/$CT_USER/opnsense-internal.crt"
REMOTE_HELPER="/home/$CT_USER/confiar-certificado-opnsense-ct.py"
SSH=(ssh -T -i "$CT_KEY" -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=8)
SCP=(scp -i "$CT_KEY" -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=8)
"${SCP[@]}" "$CERT" "$CT_USER@$CT_HOST:$REMOTE_CERT"
"${SCP[@]}" "$LOCAL_DIR/confiar-certificado-opnsense-ct.py" "$CT_USER@$CT_HOST:$REMOTE_HELPER"
printf 'Contraseña sudo de jordan en el CT (no se mostrará): ' >/dev/tty
IFS= read -r -s SUDO_PASS </dev/tty
printf '\n' >/dev/tty
if ! printf '%s\n' "$SUDO_PASS" | "${SSH[@]}" "$CT_USER@$CT_HOST" \
  "sudo -S -p '' python3 '$REMOTE_HELPER' '$REMOTE_CERT' && rm -f '$REMOTE_HELPER' '$REMOTE_CERT'"; then
  unset SUDO_PASS
  exit 1
fi
unset SUDO_PASS

python3 - "$CT_HOST" <<'PY'
import json, sys, time, urllib.request
host = sys.argv[1]
deadline = time.monotonic() + 40
last = None
while time.monotonic() < deadline:
    try:
        with urllib.request.urlopen(f"http://{host}:8080/api/status", timeout=4) as response:
            data = json.load(response)
        last = data.get("integrations", {}).get("opnsense", {})
        if last.get("ok") and last.get("data", {}).get("interfaces"):
            print(f"OPNsense responde con {len(last['data']['interfaces'])} interfaces. Espera 5 s para obtener tasas RX/TX.")
            break
        if last.get("error"):
            message = last["error"]
            print("El panel informa:", message)
            if "HTTP 401" in message:
                raise SystemExit("Certificado TLS instalado correctamente, pero OPNsense rechaza las credenciales (401). Reemplázalas con bash deploy/lxc/configurar-opnsense.sh.")
            if "HTTP 403" in message:
                raise SystemExit("Certificado TLS instalado correctamente, pero falta el privilegio OPNsense Reporting: Traffic (403).")
    except Exception as error:
        print("Esperando al panel:", error)
    time.sleep(4)
else:
    raise SystemExit("No pude confirmar la API. Las credenciales existentes no se cambiaron; revisa el error anterior.")
PY
