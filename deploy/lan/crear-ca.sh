#!/usr/bin/env bash
# Crea la autoridad certificadora del homelab y un certificado comodín para *.lan.
#
#   bash deploy/lan/crear-ca.sh
#
# Por qué una CA propia: «.lan» no es un dominio público, así que Let's Encrypt no lo firma. Con esta
# CA, los nombres internos (panel.lan, hermes.lan, lo que venga) salen con candado y sin avisos en
# cuanto se confíe la CA una vez en cada equipo: deploy/lan/confiar-ca.sh.
#
# Nada de esto entra en git: la clave de la CA es lo único que hay que guardar bien. Vive en
# ~/.local/share/jmts-lan-ca con permisos 600.
set -euo pipefail

CASA="${CASA:-$HOME/.local/share/jmts-lan-ca}"
DOMINIO="${DOMINIO:-lan}"
ANOS_CA="${ANOS_CA:-10}"
ANOS_CERT="${ANOS_CERT:-5}"           # es una CA privada: no aplican los 398 días de los públicos
NOMBRE_CA="${NOMBRE_CA:-JMTS HomeLab CA}"

mkdir -p "$CASA"
chmod 700 "$CASA"

if [ -s "$CASA/ca.key" ] && [ -s "$CASA/ca.crt" ]; then
  echo "» La CA ya existe en $CASA (no la toco)"
else
  echo "» Creando la CA «$NOMBRE_CA» (una sola vez en la vida)"
  openssl genrsa -out "$CASA/ca.key" 4096 2>/dev/null
  chmod 600 "$CASA/ca.key"
  openssl req -x509 -new -nodes -key "$CASA/ca.key" -sha256 -days $((ANOS_CA * 365)) \
    -out "$CASA/ca.crt" -subj "/O=JMTS HomeLab/CN=$NOMBRE_CA" \
    -addext "basicConstraints=critical,CA:TRUE,pathlen:0" \
    -addext "keyUsage=critical,keyCertSign,cRLSign"
fi

# Los nombres que llevará el certificado. Un comodín «*.lan» NO sirve: las bibliotecas TLS rechazan
# comodines que cubran un dominio de primer nivel entero (como «*.com»), así que cada nombre va
# explícito. Para añadir uno nuevo: NOMBRES="panel.lan hermes.lan" bash deploy/lan/crear-ca.sh
NOMBRES="${NOMBRES:-panel.lan}"
PRIMERO="${NOMBRES%% *}"

echo "» Certificado para: $NOMBRES"
openssl req -new -nodes -newkey rsa:2048 -keyout "$CASA/$DOMINIO.key" -out "$CASA/$DOMINIO.csr" \
  -subj "/O=JMTS HomeLab/CN=$PRIMERO" 2>/dev/null
chmod 600 "$CASA/$DOMINIO.key"
cat > "$CASA/$DOMINIO.ext" <<EXT
basicConstraints=CA:FALSE
keyUsage=critical,digitalSignature,keyEncipherment
extendedKeyUsage=serverAuth
subjectAltName=$(SAN=""; for N in $NOMBRES; do SAN="$SAN,DNS:$N"; done; echo "${SAN#,}")
EXT
openssl x509 -req -in "$CASA/$DOMINIO.csr" -CA "$CASA/ca.crt" -CAkey "$CASA/ca.key" -CAcreateserial \
  -out "$CASA/$DOMINIO.crt" -days $((ANOS_CERT * 365)) -sha256 -extfile "$CASA/$DOMINIO.ext" 2>/dev/null
rm -f "$CASA/$DOMINIO.csr" "$CASA/$DOMINIO.ext"

echo
echo "✓ Listo, en $CASA"
echo "   ca.crt        la CA, que hay que confiar en cada equipo (deploy/lan/confiar-ca.sh)"
echo "   $DOMINIO.crt       el certificado de $NOMBRES, que se sube a NPM"
echo "   $DOMINIO.key       su clave privada (600, no sale de aquí ni entra en git)"
echo
openssl x509 -in "$CASA/$DOMINIO.crt" -noout -subject -issuer -dates -ext subjectAltName | sed 's/^/   /'
