#!/usr/bin/env bash
# Empaqueta el árbol actual (sin secretos ni datos locales), lo envía por SSH y espera /api/health.
set -euo pipefail

REPO="$(cd "$(dirname "$0")/../.." && pwd)"
HOST="${PANEL_HOST:-192.168.1.30}"
USER="${PANEL_USER:-jordan}"
KEY="${PANEL_SSH_KEY:-$HOME/.ssh/codex_homelab_panel_ct111}"
REV="$(git -C "$REPO" rev-parse --short HEAD)"
REMOTE="$USER@$HOST"

[ -f "$KEY" ] || { echo "No encuentro la llave privada: $KEY" >&2; exit 1; }
git -C "$REPO" diff --quiet && git -C "$REPO" diff --cached --quiet || {
  echo "Hay cambios sin commit; confirma un commit antes de desplegar." >&2; exit 1;
}

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT HUP INT TERM
mkdir -p "$TMP/repo"
tar -C "$REPO" --exclude='panel/config.json' --exclude='panel/secrets.env' \
  --exclude='panel/data' --exclude='__pycache__' --exclude='*.pyc' \
  -cf - panel deploy | tar -C "$TMP/repo" -xf -
printf '%s\n' "$REV" > "$TMP/repo/panel/REVISION"
tar -C "$TMP/repo" -czf "$TMP/panel-update.tar.gz" panel deploy

SSH=(ssh -i "$KEY" -o BatchMode=yes -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=8)
SCP=(scp -i "$KEY" -o BatchMode=yes -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=8)
UPLOAD="/home/$USER/panel-update.tar.gz.upload"
"${SSH[@]}" "$REMOTE" "rm -f /home/$USER/panel-update.tar.gz /home/$USER/panel-update.tar.gz.upload"
"${SCP[@]}" "$TMP/panel-update.tar.gz" "$REMOTE:$UPLOAD"
"${SSH[@]}" "$REMOTE" "mv -f '$UPLOAD' /home/$USER/panel-update.tar.gz"

python3 - "$HOST" "$REV" <<'PY'
import json, sys, time, urllib.request
host, revision = sys.argv[1:]
url = f"http://{host}:8080/api/health"
deadline = time.monotonic() + 75
last = "todavía no responde"
while time.monotonic() < deadline:
    try:
        with urllib.request.urlopen(url, timeout=3) as response:
            data = json.load(response)
        last = f"{data.get('version')} / {data.get('revision')}"
        if data.get("revision") == revision:
            print(f"Panel actualizado: v{data['version']} · {revision}")
            break
    except Exception as error:
        last = str(error)
    time.sleep(2)
else:
    raise SystemExit(f"No confirmé revision {revision}; estado: {last}")
PY
