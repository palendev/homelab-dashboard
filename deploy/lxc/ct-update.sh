#!/bin/sh
# Root handler invoked by systemd.path after jordan atomically uploads a panel bundle.
set -eu
ARCHIVE=/home/usuario/panel-update.tar.gz
STAGE="$(mktemp -d /tmp/homelab-panel-update.XXXXXX)"
trap 'rm -rf "$STAGE"' EXIT HUP INT TERM

[ -f "$ARCHIVE" ] || { echo "Bundle de actualización ausente"; exit 1; }
SIZE="$(wc -c < "$ARCHIVE")"
[ "$SIZE" -le 52428800 ] || { rm -f "$ARCHIVE"; echo "Bundle mayor de 50 MiB"; exit 1; }
mv "$ARCHIVE" "$STAGE/panel-update.tar.gz"

python3 - "$STAGE/panel-update.tar.gz" "$STAGE/repo" <<'PY'
import pathlib, shutil, sys, tarfile

archive, destination = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2])
destination.mkdir(mode=0o700)
with tarfile.open(archive, "r:gz") as bundle:
    members = bundle.getmembers()
    if not members:
        raise SystemExit("Bundle vacío")
    for member in members:
        path = pathlib.PurePosixPath(member.name)
        if path.is_absolute() or ".." in path.parts or not path.parts or path.parts[0] not in {"panel", "deploy"}:
            raise SystemExit(f"Ruta no permitida en bundle: {member.name}")
        if not (member.isdir() or member.isfile()):
            raise SystemExit(f"Tipo de archivo no permitido: {member.name}")
        if member.name in {"panel/config.json", "panel/secrets.env"} or member.name.startswith("panel/data/"):
            raise SystemExit(f"Archivo local excluido del despliegue: {member.name}")
    for member in members:
        relative = pathlib.PurePosixPath(member.name)
        target = destination.joinpath(*relative.parts)
        if member.isdir():
            target.mkdir(parents=True, exist_ok=True, mode=0o755)
            continue
        target.parent.mkdir(parents=True, exist_ok=True, mode=0o755)
        source = bundle.extractfile(member)
        if source is None:
            raise SystemExit(f"No se pudo leer: {member.name}")
        with source, target.open("wb") as output:
            shutil.copyfileobj(source, output)
        target.chmod(member.mode & 0o755)
PY

[ -f "$STAGE/repo/panel/server.py" ] || { echo "Bundle no contiene el panel"; exit 1; }
[ -f "$STAGE/repo/deploy/instalar.sh" ] || { echo "Bundle no contiene el instalador"; exit 1; }
rm -f "$STAGE/panel-update.tar.gz"
sh "$STAGE/repo/deploy/instalar.sh"
echo "Actualización remota completada desde SSH."
