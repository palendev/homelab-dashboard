#!/usr/bin/env bash
# Confía la CA del homelab en este equipo, para que https://algo.lan salga sin avisos.
#
#   sudo bash deploy/lan/confiar-ca.sh                      # en esta computadora
#   CA=/ruta/ca.crt sudo bash deploy/lan/confiar-ca.sh       # con la CA en otro sitio
#
# Hacen falta dos sitios distintos: el almacén del sistema (curl, Python, el resto) y la base NSS de
# cada usuario, que es la que mira Chromium en Linux y no usa la del sistema.
set -euo pipefail

CA="${CA:-$HOME/.local/share/jmts-lan-ca/ca.crt}"
[ -s "$CA" ] || { echo "No encuentro la CA en $CA. Créala con deploy/lan/crear-ca.sh" >&2; exit 1; }
openssl x509 -in "$CA" -noout -subject >/dev/null 2>&1 || { echo "$CA no parece un certificado." >&2; exit 1; }

echo "» CA: $(openssl x509 -in "$CA" -noout -subject | sed 's/^subject=//')"
echo "  huella SHA-256: $(openssl x509 -in "$CA" -noout -fingerprint -sha256 | cut -d= -f2)"

if [ "$(id -u)" -eq 0 ]; then
  echo "» Almacén del sistema"
  if [ -d /usr/local/share/ca-certificates ]; then           # Debian, Ubuntu
    install -m 644 "$CA" /usr/local/share/ca-certificates/jmts-homelab-ca.crt
    update-ca-certificates >/dev/null && echo "  instalada (update-ca-certificates)"
  elif [ -d /etc/ca-certificates/trust-source/anchors ]; then  # Arch, CachyOS
    install -m 644 "$CA" /etc/ca-certificates/trust-source/anchors/jmts-homelab-ca.crt
    trust extract-compat >/dev/null && echo "  instalada (trust extract-compat)"
  else
    echo "  AVISO: no reconozco el almacén de este sistema; instálala a mano."
  fi
else
  echo "» Sin root: me salto el almacén del sistema (vuelve a correrlo con sudo si lo quieres)"
fi

# Chromium y Firefox no miran el almacén del sistema, sino la base NSS del usuario.
USUARIOS="${USUARIOS:-$(logname 2>/dev/null || echo "${SUDO_USER:-$USER}")}"
for U in $USUARIOS; do
  CASA_U="$(getent passwd "$U" | cut -d: -f6)"
  [ -d "$CASA_U" ] || continue
  if ! command -v certutil >/dev/null 2>&1; then
    echo "» Falta «certutil» para la base de Chromium. Instálalo y repite:"
    echo "    Debian/Ubuntu: apt install libnss3-tools   ·   Arch: pacman -S nss"
    break
  fi
  DB="$CASA_U/.pki/nssdb"
  mkdir -p "$DB"
  [ -f "$DB/cert9.db" ] || certutil -N -d "sql:$DB" --empty-password >/dev/null 2>&1 || true
  certutil -d "sql:$DB" -D -n "JMTS HomeLab CA" >/dev/null 2>&1 || true
  certutil -d "sql:$DB" -A -t "C,," -n "JMTS HomeLab CA" -i "$CA"
  chown -R "$U" "$CASA_U/.pki" 2>/dev/null || true
  echo "» Confiada para Chromium del usuario $U ($DB)"
done

echo
echo "✓ Listo. Cierra y vuelve a abrir el navegador."
