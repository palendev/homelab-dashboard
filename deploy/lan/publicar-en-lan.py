#!/usr/bin/env python3
"""Publica un servicio del homelab como https://algo.lan, solo dentro de la LAN.

    python3 deploy/lan/publicar-en-lan.py panel.lan 192.168.1.30:8080

Qué hace, en este orden:
  1. Sube a Nginx Proxy Manager el certificado comodín de *.lan que creó deploy/lan/crear-ca.sh
     (si ya está subido, lo reutiliza).
  2. Crea el proxy host del nombre que le digas, con SSL forzado, HTTP/2 y websockets.
  3. Añade en AdGuard la reescritura del nombre hacia NPM, que es lo que lo hace resolver solo dentro.

Las contraseñas se piden por la terminal, no se muestran y no se guardan en ninguna parte.
Hace falta haber confiado la CA en el equipo que vaya a abrirlo: deploy/lan/confiar-ca.sh
"""

from __future__ import annotations

import getpass
import json
import os
import sys
import urllib.error
import urllib.request
import uuid
from pathlib import Path

CASA = Path(os.environ.get("CASA", Path.home() / ".local/share/jmts-lan-ca"))
NPM = os.environ.get("NPM_URL", "http://192.168.1.221:81").rstrip("/")
# Hay dos AdGuard, pero AdGuardSync replica del principal (192.168.1.45) al segundo (192.168.1.46):
# se escribe solo en el principal y la copia llega sola. Con ADGUARD_URLS se puede forzar otra cosa.
ADGUARD = [u.rstrip("/") for u in
           os.environ.get("ADGUARD_URLS", "http://192.168.1.45").split(",") if u.strip()]
NPM_DESTINO = "192.168.1.221"          # a dónde apunta el DNS: el proxy, no el servicio


def pide(url, datos=None, token=None, metodo=None, auth=None, crudo=None, tipo="application/json"):
    cuerpo = crudo if crudo is not None else (None if datos is None else json.dumps(datos).encode())
    cab = {"Accept": "application/json"}
    if cuerpo is not None:
        cab["Content-Type"] = tipo
    if token:
        cab["Authorization"] = f"Bearer {token}"
    if auth:
        import base64
        cab["Authorization"] = "Basic " + base64.b64encode(f"{auth[0]}:{auth[1]}".encode()).decode()
    req = urllib.request.Request(url, data=cuerpo, headers=cab,
                                 method=metodo or ("POST" if cuerpo is not None else "GET"))
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            texto = r.read()
            return r.status, (json.loads(texto) if texto.strip().startswith((b"{", b"[")) else texto.decode("utf-8", "replace"))
    except urllib.error.HTTPError as e:
        texto = e.read()
        try:
            return e.code, json.loads(texto)
        except ValueError:
            return e.code, texto[:300].decode("utf-8", "replace")
    except urllib.error.URLError as e:
        return 0, str(e.reason)


def multipart(campos):
    """Cuerpo multipart/form-data: (bytes, tipo). NPM sube el certificado así."""
    borde = uuid.uuid4().hex
    partes = []
    for nombre, (fichero, contenido) in campos.items():
        partes.append(f"--{borde}\r\nContent-Disposition: form-data; name=\"{nombre}\"; "
                      f"filename=\"{fichero}\"\r\nContent-Type: application/octet-stream\r\n\r\n".encode())
        partes.append(contenido)
        partes.append(b"\r\n")
    partes.append(f"--{borde}--\r\n".encode())
    return b"".join(partes), f"multipart/form-data; boundary={borde}"


def main():
    nombre = (sys.argv[1] if len(sys.argv) > 1 else "panel.lan").strip().lower()
    destino = (sys.argv[2] if len(sys.argv) > 2 else "192.168.1.30:8080").strip()
    host, _, puerto = destino.partition(":")
    puerto = int(puerto or 80)
    dominio = nombre.split(".")[-1]

    cert = CASA / f"{dominio}.crt"
    clave = CASA / f"{dominio}.key"

    print(f"» {nombre}  →  http://{host}:{puerto}")
    print(f"  proxy: {NPM} · dns: {', '.join(ADGUARD)}")

    # --- Nginx Proxy Manager ---
    correo = input("Usuario (correo) de Nginx Proxy Manager: ").strip()
    clave_npm = getpass.getpass("Contraseña de NPM (no se mostrará): ")
    cod, res = pide(f"{NPM}/api/tokens", {"identity": correo, "secret": clave_npm})
    del clave_npm
    token = res.get("token") if isinstance(res, dict) else None
    if not token:
        pista = ("\n  NPM identifica a sus usuarios por CORREO, no por nombre de usuario: usa el mismo correo\n"
                 "  con el que entras a su interfaz web." if cod in (400, 401) else "")
        raise SystemExit(f"NPM no me dejó entrar ({cod}): {res}{pista}")
    print("  entrado en NPM")

    cod, certs = pide(f"{NPM}/api/nginx/certificates", token=token)
    lista = certs if isinstance(certs, list) else []

    def cubre(c):
        """¿Este certificado vale para el nombre pedido? Acepta el comodín de un nivel."""
        for d in (c.get("domain_names") or []):
            d = d.lower()
            if d == nombre:
                return True
            if d.startswith("*.") and nombre.endswith(d[1:]) and nombre.count(".") == d.count("."):
                return True
        return False

    ya_valido = next((c for c in lista if cubre(c)), None)
    if ya_valido:
        cert_id = ya_valido["id"]
        print(f"  reutilizo el certificado que ya tienes: «{ya_valido.get('nice_name')}»"
              f" ({', '.join(ya_valido.get('domain_names') or [])}) · id {cert_id}")
        return publicar(token, cert_id, nombre, host, puerto)

    if not cert.exists() or not clave.exists():
        raise SystemExit(f"NPM no tiene ningún certificado que cubra {nombre}, y tampoco encuentro uno\n"
                         f"  propio en {CASA}. Dos salidas:\n"
                         f"   · usa un nombre cubierto por un certificado que ya tengas, o\n"
                         f"   · crea el tuyo:  NOMBRES=\"{nombre}\" bash deploy/lan/crear-ca.sh")
    print(f"  no hay certificado que cubra {nombre}; subo el propio: {cert}")

    mio = next((c for c in lista if c.get("nice_name") == f"*.{dominio} (JMTS HomeLab CA)"), None)
    if mio:
        cert_id = mio["id"]
    else:
        cod, nuevo_cert = pide(f"{NPM}/api/nginx/certificates", token=token,
                               datos={"provider": "other", "nice_name": f"*.{dominio} (JMTS HomeLab CA)"})
        if not isinstance(nuevo_cert, dict) or "id" not in nuevo_cert:
            raise SystemExit(f"No pude crear el certificado en NPM ({cod}): {nuevo_cert}")
        cert_id = nuevo_cert["id"]
    # Siempre se vuelve a subir: el certificado cambia cada vez que se le añade un nombre nuevo.
    cuerpo, tipo = multipart({"certificate": (f"{dominio}.crt", cert.read_bytes()),
                              "certificate_key": (f"{dominio}.key", clave.read_bytes())})
    cod, sub = pide(f"{NPM}/api/nginx/certificates/{cert_id}/upload", token=token, crudo=cuerpo, tipo=tipo)
    if cod >= 400:
        raise SystemExit(f"No pude subir el certificado ({cod}): {sub}")
    import subprocess
    nombres = subprocess.run(["openssl", "x509", "-in", str(cert), "-noout", "-ext", "subjectAltName"],
                             capture_output=True, text=True).stdout.strip().splitlines()[-1].strip()
    print(f"  certificado subido (id {cert_id}) · {nombres}")

    return publicar(token, cert_id, nombre, host, puerto)


def publicar(token, cert_id, nombre, host, puerto):
    cod, hosts = pide(f"{NPM}/api/nginx/proxy-hosts", token=token)
    ya = next((h for h in (hosts if isinstance(hosts, list) else []) if nombre in (h.get("domain_names") or [])), None)
    ajustes = {
        "domain_names": [nombre], "forward_scheme": "http", "forward_host": host, "forward_port": puerto,
        "certificate_id": cert_id, "ssl_forced": True, "http2_support": True, "hsts_enabled": False,
        "allow_websocket_upgrade": True, "block_exploits": True, "caching_enabled": False,
        "advanced_config": "", "locations": [], "meta": {"letsencrypt_agree": False, "dns_challenge": False},
    }
    if ya:
        cod, res = pide(f"{NPM}/api/nginx/proxy-hosts/{ya['id']}", token=token, datos=ajustes, metodo="PUT")
        print(f"  proxy host actualizado (id {ya['id']}) · {cod}")
    else:
        cod, res = pide(f"{NPM}/api/nginx/proxy-hosts", token=token, datos=ajustes)
        print(f"  proxy host creado · {cod}")
    if cod >= 400:
        raise SystemExit(f"NPM rechazó el proxy host: {res}")

    # --- AdGuard: que el nombre resuelva, y solo aquí dentro ---
    print()
    import socket
    try:
        ya_resuelve = socket.gethostbyname(nombre) == NPM_DESTINO
    except OSError:
        ya_resuelve = False
    if ya_resuelve:
        print(f"  {nombre} ya resuelve a {NPM_DESTINO}: no toco el DNS")
        print(f"\n✓ Hecho. Pruébalo:  https://{nombre}/api/health")
        return
    usuario_ag = input("Usuario de AdGuard: ").strip()
    clave_ag = getpass.getpass("Contraseña de AdGuard (no se mostrará): ")
    auth = (usuario_ag, clave_ag)
    fallos = []
    for servidor in ADGUARD:
        cod, lista = pide(f"{servidor}/control/rewrite/list", auth=auth)
        if cod == 401:   # por si cada AdGuard tiene su propia contraseña
            print(f"  {servidor} rechazó esas credenciales; pide las suyas")
            otro = input(f"  Usuario de {servidor}: ").strip()
            auth_otro = (otro, getpass.getpass(f"  Contraseña de {servidor} (no se mostrará): "))
            cod, lista = pide(f"{servidor}/control/rewrite/list", auth=auth_otro)
        else:
            auth_otro = auth
        if cod >= 400:
            print(f"  AVISO: {servidor} no me dejó entrar ({cod})")
            fallos.append(servidor)
            continue
        actual = next((r for r in (lista if isinstance(lista, list) else []) if r.get("domain") == nombre), None)
        if actual and actual.get("answer") == NPM_DESTINO:
            print(f"  {servidor}: ya resolvía {nombre} → {NPM_DESTINO}")
            continue
        if actual:
            pide(f"{servidor}/control/rewrite/delete", datos=actual, auth=auth_otro)
        cod, res = pide(f"{servidor}/control/rewrite/add",
                        datos={"domain": nombre, "answer": NPM_DESTINO}, auth=auth_otro)
        print(f"  {servidor}: {nombre} → {NPM_DESTINO} · {cod}")
        if cod >= 400:
            fallos.append(servidor)
    del clave_ag
    if fallos:
        print(f"  OJO: faltaron {', '.join(fallos)}. Mientras, el nombre resolverá a ratos.")

    print(f"\n✓ Hecho. Pruébalo:  https://{nombre}/api/health")
    print("   Si el navegador avisa del certificado, falta confiar la CA en ese equipo:")
    print("   bash deploy/lan/confiar-ca.sh")


if __name__ == "__main__":
    main()
