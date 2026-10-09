#!/usr/bin/env bash
# Ejecutar desde el equipo local. Lee el token existente del CT con sudo interactivo,
# lo transmite por stdin a la VM palen y espera a que la pestaña reciba datos del CMS.
set -euo pipefail

CT_HOST="${PANEL_HOST:-192.168.1.30}"
CT_USER="${PANEL_USER:-jordan}"
CT_KEY="${PANEL_SSH_KEY:-$HOME/.ssh/codex_homelab_panel_ct111}"
CMS_HOST="${PALEN_HOST:-192.168.1.240}"
CMS_USER="${PALEN_USER:-jordan}"
CMS_KEY="${PALEN_SSH_KEY:-$HOME/.ssh/palen_news_ed25519}"

[[ -r "$CT_KEY" ]] || { echo "No encuentro la llave del CT: $CT_KEY" >&2; exit 1; }
[[ -r "$CMS_KEY" ]] || { echo "No encuentro la llave de palen: $CMS_KEY" >&2; exit 1; }

printf 'Contraseña sudo de jordan en CT 111 (no se mostrará): ' >/dev/tty
IFS= read -r -s SUDOPASS </dev/tty
printf '\n' >/dev/tty
TOKEN="$(printf '%s\n' "$SUDOPASS" | ssh -T -i "$CT_KEY" -o IdentitiesOnly=yes \
  -o StrictHostKeyChecking=yes -o ConnectTimeout=8 "$CT_USER@$CT_HOST" \
  'sudo -S -p "" awk -F= '\''$1 == "PALENDEV_PANEL_TOKEN" { sub(/^[^=]*=/, ""); print; exit }'\'' /etc/homelab-panel/secrets.env' | tr -d '\r')"
unset SUDOPASS
[[ -n "$TOKEN" && "$TOKEN" != *$'\n'* ]] || { echo "No pude leer PALENDEV_PANEL_TOKEN del CT." >&2; exit 1; }

printf '%s' "$TOKEN" | ssh -i "$CMS_KEY" -o BatchMode=yes -o IdentitiesOnly=yes \
  -o StrictHostKeyChecking=yes -o ConnectTimeout=8 "$CMS_USER@$CMS_HOST" \
  'python3 -c '\''import os, pathlib, sys, tempfile
p = pathlib.Path("/opt/palen-dev/.env")
value = sys.stdin.read()
if not value or "\n" in value or "\r" in value:
    raise SystemExit("Token vacío o inválido")
lines = p.read_text().splitlines()
out, found = [], False
for line in lines:
    if line.split("=", 1)[0].strip() == "PANEL_TOKEN":
        if not found:
            out.append("PANEL_TOKEN=" + value)
            found = True
    else:
        out.append(line)
if not found:
    out.append("PANEL_TOKEN=" + value)
fd, tmp = tempfile.mkstemp(prefix=".env.panel.", dir=str(p.parent))
with os.fdopen(fd, "w") as f:
    f.write("\n".join(out) + "\n")
os.chmod(tmp, p.stat().st_mode & 0o777)
os.replace(tmp, p)
'\'' && cd /opt/palen-dev && docker compose up -d --no-build --no-deps --force-recreate news-cms'
unset TOKEN

python3 - "$CT_HOST" <<'PY'
import json, sys, time, urllib.request
url = f"http://{sys.argv[1]}:8080/api/status"
try:
    request = urllib.request.Request(f"http://{sys.argv[1]}:8080/api/check", data=b"{}", method="POST")
    urllib.request.urlopen(request, timeout=5).close()
except Exception:
    pass
deadline = time.monotonic() + 150
while time.monotonic() < deadline:
    try:
        with urllib.request.urlopen(url, timeout=5) as response:
            data = json.load(response)
        cms = data["integrations"]["palendev"]["data"].get("cms")
        if cms:
            news = cms.get("noticias", {})
            subs = cms.get("suscriptores", {})
            print("CMS conectado:", news.get("publicadas", 0), "noticias ·",
                  subs.get("confirmado", 0), "suscriptores confirmados")
            break
    except Exception:
        pass
    time.sleep(3)
else:
    raise SystemExit("El servicio se reinició, pero el panel aún no recibe datos del CMS. Revisa /api/status.")
PY
