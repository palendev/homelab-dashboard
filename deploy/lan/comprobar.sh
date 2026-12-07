#!/usr/bin/env bash
# Dice qué está listo y qué falta para tener https://panel.lan con micrófono.
#
#   bash deploy/lan/comprobar.sh [nombre]
set -uo pipefail

NOMBRE="${1:-panel.lan}"
CASA="${CASA:-$HOME/.local/share/jmts-lan-ca}"
NPM="${NPM_URL:-http://192.168.1.221:81}"
PANEL="${PANEL_URL:-http://192.168.1.30:8080}"
VISOR="${VISOR_HOST:-192.168.1.113}"

ok()   { printf '  \033[32m✓\033[0m %s\n' "$1"; }
no()   { printf '  \033[31m✗\033[0m %s\n' "$1"; }
duda() { printf '  \033[33m•\033[0m %s\n' "$1"; }

echo "Estado de https://$NOMBRE"
echo

[ -s "$CASA/ca.crt" ] && ok "CA creada ($CASA/ca.crt)" || no "falta la CA: bash deploy/lan/crear-ca.sh"
[ -s "$CASA/${NOMBRE##*.}.crt" ] && ok "certificado comodín de *.${NOMBRE##*.}" || no "falta el certificado comodín"

if command -v certutil >/dev/null 2>&1; then
  certutil -d "sql:$HOME/.pki/nssdb" -L 2>/dev/null | grep -q "JMTS HomeLab CA" \
    && ok "CA confiada en el Chromium de este usuario" || no "CA no confiada aquí: bash deploy/lan/confiar-ca.sh"
else
  duda "sin certutil en este equipo: no puedo mirar la base de Chromium"
fi
trust list 2>/dev/null | grep -q "JMTS HomeLab CA" || grep -qs "JMTS HomeLab" /etc/ssl/certs/ca-certificates.crt \
  && ok "CA en el almacén del sistema" || duda "CA no está en el almacén del sistema (sudo bash deploy/lan/confiar-ca.sh)"

curl -s -m 5 -o /dev/null "$NPM" && ok "Nginx Proxy Manager responde ($NPM)" || no "no llego a NPM en $NPM"
curl -s -m 5 "$PANEL/api/health" | grep -q '"ok": *true' && ok "el panel responde ($PANEL)" || no "el panel no responde en $PANEL"

if getent hosts "$NOMBRE" >/dev/null 2>&1; then
  ok "$NOMBRE resuelve a $(getent hosts "$NOMBRE" | awk '{print $1}' | head -1)"
else
  no "$NOMBRE no resuelve todavía: falta python3 deploy/lan/publicar-en-lan.py $NOMBRE"
fi

if curl -s -m 8 -o /dev/null -w "" "https://$NOMBRE/api/health" 2>/dev/null; then
  ok "https://$NOMBRE responde y el certificado es de fiar"
elif curl -sk -m 8 -o /dev/null "https://$NOMBRE/api/health" 2>/dev/null; then
  no "https://$NOMBRE responde pero el certificado no es de fiar aquí (falta confiar la CA)"
else
  duda "https://$NOMBRE todavía no responde"
fi

if ssh -o BatchMode=yes -o ConnectTimeout=5 -i "$HOME/.ssh/visor-ed25519" "jordan@$VISOR" true 2>/dev/null; then
  ok "la mini PC responde por SSH"
  ssh -o BatchMode=yes -i "$HOME/.ssh/visor-ed25519" "jordan@$VISOR" \
    'id -nG kiosco 2>/dev/null | grep -qw render' && ok "la mini PC usa la GPU (kiosco en «render»)" \
    || no "la mini PC pinta por software: falta volver a correr kiosco.sh con sudo"
  ssh -o BatchMode=yes -i "$HOME/.ssh/visor-ed25519" "jordan@$VISOR" \
    'arecord -l 2>/dev/null | grep -q "^card"' && duda "la mini PC ve alguna entrada de audio (comprueba que grabe)" \
    || no "la mini PC no tiene micrófono: hace falta uno USB"
else
  duda "no llego a la mini PC por SSH"
fi
echo
