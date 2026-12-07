#!/usr/bin/env python3
"""Deja las credenciales de Hermes en secrets.env del CT. Lo lanza deploy/lxc/configurar-hermes.sh.

Lee cuatro líneas por stdin (url, ruta de chat, usuario, contraseña), reescribe solo las claves
HERMES_* del archivo conservando permisos y dueño, y reinicia el panel. Nunca imprime los valores.
"""

from __future__ import annotations

import io
import subprocess
import sys

ARCHIVO = "/etc/homelab-panel/secrets.env"


def main():
    datos = [linea.rstrip("\n") for linea in sys.stdin.read().split("\n")]
    if len(datos) < 4:
        raise SystemExit("Esperaba cuatro líneas: url, ruta, usuario y contraseña.")
    nuevos = {"HERMES_URL": datos[0], "HERMES_CHAT_PATH": datos[1],
              "HERMES_USER": datos[2], "HERMES_PASSWORD": datos[3]}
    if not nuevos["HERMES_USER"] or not nuevos["HERMES_PASSWORD"]:
        raise SystemExit("El usuario y la contraseña son obligatorios.")

    lineas = io.open(ARCHIVO, encoding="utf-8").read().splitlines(True)
    pendientes = dict(nuevos)
    for i, linea in enumerate(lineas):
        clave = linea.split("=", 1)[0]
        if clave in pendientes:
            lineas[i] = f"{clave}={pendientes.pop(clave)}\n"
    if pendientes:  # claves que aún no estaban en el archivo
        if lineas and not lineas[-1].endswith("\n"):
            lineas.append("\n")
        lineas += [f"{clave}={valor}\n" for clave, valor in pendientes.items()]

    with io.open(ARCHIVO, "w", encoding="utf-8") as destino:  # mismo inodo: conserva modo y dueño
        destino.writelines(lineas)
    print("Credenciales de Hermes guardadas en", ARCHIVO)

    subprocess.run(["systemctl", "restart", "homelab-panel"], check=True)
    print("Panel reiniciado.")


if __name__ == "__main__":
    main()
