#!/usr/bin/env python3
"""Privileged receiver: reads credentials from stdin and never prints them."""
import base64
import os
import pathlib
import subprocess
import sys
import tempfile

key, secret, ca64 = [sys.stdin.readline().rstrip("\n") for _ in range(3)]
if not key or not secret or any("\n" in value or "\r" in value for value in (key, secret)):
    raise SystemExit("Credenciales vacías o inválidas")

env = pathlib.Path("/etc/homelab-panel/secrets.env")
lines = env.read_text().splitlines() if env.exists() else []
updates = {"OPNSENSE_API_KEY": key, "OPNSENSE_API_SECRET": secret}
out, found = [], set()
for line in lines:
    name = line.split("=", 1)[0].strip() if "=" in line else ""
    if name in updates:
        if name not in found:
            out.append(name + "=" + updates[name])
            found.add(name)
    else:
        out.append(line)
for name, value in updates.items():
    if name not in found:
        out.append(name + "=" + value)
env.parent.mkdir(parents=True, exist_ok=True)
fd, temporary = tempfile.mkstemp(prefix=".secrets.", dir=str(env.parent), text=True)
with os.fdopen(fd, "w") as stream:
    stream.write("\n".join(out) + "\n")
os.chmod(temporary, 0o600)
os.replace(temporary, env)

if ca64:
    certificate = base64.b64decode(ca64, validate=True)
    if b"-----BEGIN CERTIFICATE-----" not in certificate:
        raise SystemExit("El archivo indicado no parece un certificado PEM")
    trusted = pathlib.Path("/etc/homelab-panel/opnsense-ca.pem")
    trusted.parent.mkdir(parents=True, exist_ok=True)
    trusted.write_bytes(certificate)
    os.chmod(trusted, 0o644)

hosts = pathlib.Path("/etc/hosts")
host_lines = [line for line in hosts.read_text().splitlines()
              if "opnsense.internal" not in line.split("#", 1)[0].split()]
host_lines.append("192.168.1.1 opnsense.internal")
hosts.write_text("\n".join(host_lines) + "\n")

subprocess.run(["systemctl", "restart", "homelab-panel"], check=True)
print("Credenciales guardadas localmente y servicio reiniciado; los valores no se muestran.")
