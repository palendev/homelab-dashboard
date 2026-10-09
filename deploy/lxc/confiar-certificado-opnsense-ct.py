#!/usr/bin/env python3
"""Instala el certificado verificado, resuelve el nombre y reinicia el panel."""
import os
import pathlib
import subprocess
import sys

source = pathlib.Path(sys.argv[1])
certificate = source.read_bytes()
if b"-----BEGIN CERTIFICATE-----" not in certificate:
    raise SystemExit("El archivo no contiene un certificado PEM")
subprocess.run(["openssl", "x509", "-in", str(source), "-noout", "-checkhost", "opnsense.internal"], check=True)
trusted = pathlib.Path("/etc/homelab-panel/opnsense-ca.pem")
trusted.parent.mkdir(parents=True, exist_ok=True)
trusted.write_bytes(certificate)
os.chmod(trusted, 0o644)

hosts = pathlib.Path("/etc/hosts")
lines = [line for line in hosts.read_text().splitlines()
         if "opnsense.internal" not in line.split("#", 1)[0].split()]
lines.append("192.168.1.1 opnsense.internal")
hosts.write_text("\n".join(lines) + "\n")
subprocess.run(["systemctl", "restart", "homelab-panel"], check=True)
print("Certificado validado e instalado; opnsense.internal apunta a 192.168.1.1. Las credenciales se conservaron.")
