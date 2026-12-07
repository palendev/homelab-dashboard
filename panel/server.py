#!/usr/bin/env python3
"""Panel HomeLab JMTS: servidor sin dependencias (solo biblioteca estándar).

Corre en un LXC de Proxmox (LAB01) y lo muestra la mini PC en la pantalla táctil del rack
(Wisecoco 7,84″ 1280×400). Todo se recoge en hilos de fondo para que /api/status
responda al instante:

- SystemSampler    CPU, memoria y red del propio contenedor (cada 2 s).
- CheckMonitor     páginas y APIs de config.json → "checks" (cada 30 s, en paralelo).
- Integraciones    Proxmox (15 s), GitHub Actions (2 min), YouTube (30 min).

Los secretos (tokens) nunca van en config.json: se referencian como ${VARIABLE} y se leen
del entorno o de secrets.env. El contrato de la API está en WORKSHEET.md §4.
"""

from __future__ import annotations

import json
import base64
import errno
import hashlib
import hmac
import html
import ipaddress
import os
import re
import secrets
import select
import sqlite3
import shutil
import socket
import subprocess
import ssl
import threading
import time
from collections import deque
from contextlib import contextmanager
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from html.parser import HTMLParser
from http.cookiejar import CookieJar
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, quote, unquote, urlencode, urlsplit
from urllib.request import (HTTPBasicAuthHandler, HTTPCookieProcessor, HTTPDigestAuthHandler, HTTPPasswordMgrWithDefaultRealm,
                            HTTPRedirectHandler, HTTPSHandler, Request, build_opener, urlopen)

VERSION = "3.3.0"
ROOT = Path(__file__).resolve().parent
STATIC = ROOT / "static"


def env(name, default=None):
    """PANEL_X, con PANEL_X como nombre antiguo aceptado."""
    return os.environ.get(f"PANEL_{name}", os.environ.get(f"PANEL_{name}", default))


CONFIG = Path(env("CONFIG", ROOT / "config.json"))
SECRETS = Path(env("SECRETS", CONFIG.parent / "secrets.env"))
CHECK_INTERVAL = max(5, int(env("CHECK_INTERVAL", "30")))
CHECK_TIMEOUT = float(env("CHECK_TIMEOUT", "6"))
PROXMOX_RRD_INTERVAL = max(60, int(env("PROXMOX_RRD_INTERVAL", "60")))
DISKS = [p.strip() for p in env("DISKS", "/").split(",") if p.strip()]
SAMPLE_INTERVAL = 2
HISTORY_POINTS = 150   # 5 min de muestras de sistema
CHECK_POINTS = 120     # 1 h de comprobaciones a 30 s
MAX_EVENTS = 80
DATA_DIR = Path(env("DATA", ROOT / "data"))
SETTINGS_FILE = DATA_DIR / "settings.json"
DATABASE_FILE = DATA_DIR / "panel.sqlite3"
USER_AGENT = f"HomelabPanelJMTS/{VERSION}"
VAR = re.compile(r"\$\{([A-Z0-9_]+)\}")


def deployed_revision():
    """Commit desplegado (instalar.sh lo deja en REVISION junto al código)."""
    try:
        return (ROOT / "REVISION").read_text(encoding="utf-8").strip()[:12] or None
    except OSError:
        return None


def now_iso():
    return datetime.now(timezone.utc).isoformat()


# ---------------------------------------------------------- configuración ----

def load_secrets():
    """Lee secrets.env (KEY=valor) sin pisar variables ya definidas en el entorno."""
    try:
        lines = SECRETS.read_text(encoding="utf-8").splitlines()
    except OSError:
        return
    for line in lines:
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


def expand(value):
    """Sustituye ${VAR}. Devuelve (texto, variables_que_faltan).
    T-107: lo escrito en Configuración del panel (secretos.json) manda sobre secrets.env."""
    missing = []
    panel = secretos_panel()

    def repl(match):
        found = panel.get(match.group(1)) or os.environ.get(match.group(1))
        if not found:
            missing.append(match.group(1))
            return ""
        return found

    return VAR.sub(repl, str(value)), missing


_JSON_CACHE = {}


def leer_json_cacheado(path):
    """JSON de un archivo pequeño, releído solo si cambió (se consulta en cada comprobación)."""
    try:
        st = path.stat()
    except OSError:
        return None
    clave = (st.st_mtime_ns, st.st_size)
    cached = _JSON_CACHE.get(path)
    if cached and cached[0] == clave:
        return cached[1]
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        data = None
    _JSON_CACHE[path] = (clave, data)
    return data


def secretos_panel():
    data = leer_json_cacheado(DATA_DIR / "secretos.json")
    return {k: v for k, v in data.items() if isinstance(v, str) and v} if isinstance(data, dict) else {}


def config_local():
    data = leer_json_cacheado(DATA_DIR / "config.local.json")
    return data if isinstance(data, dict) else {}


def aplicar_local(base):
    """Los cambios hechos en Configuración (T-107) encima de config.json, que se reinstala en cada despliegue."""
    local = config_local()
    if not local:
        return base
    data = json.loads(json.dumps(base))
    for ruta, valor in (local.get("campos") or {}).items():
        partes, nodo = ruta.split("."), data
        for clave in partes[:-1]:
            nodo = nodo.get(clave) if isinstance(nodo, dict) else None
        if isinstance(nodo, dict):
            nodo[partes[-1]] = valor
    if isinstance(local.get("checks"), list):
        data["checks"] = local["checks"]
    return data


def read_config():
    """config.json (+ lo cambiado desde el panel) → dict. Acepta también el services.json antiguo."""
    return aplicar_local(read_config_base())


def read_config_base():
    """config.json tal cual viene del repositorio."""
    for path in (CONFIG, ROOT / "services.json"):
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            continue
        if isinstance(data, list):
            data = {"checks": data}
        if isinstance(data, dict):
            if "services" in data and "checks" not in data:
                data["checks"] = data.pop("services")
            return data
    return {}


DEFAULT_SETTINGS = {
    "checkInterval": 15, "manualRefreshSeconds": 5, "requestPin": True,
    "brightness": 78, "nightMode": True, "theme": "dark", "hideIPs": False, "recording": False,
    "retentionDays": 30, "alertSound": False, "notificationChannel": "screen", "autoHome": True,
    "autoHomeMinutes": 5, "nightDim": True, "nightFrom": 22, "nightTo": 7, "pollSeconds": 5,
    "confirmRestart": True, "confirmShutdown": True,
    # Pestañas ocultas (Ajustes → Pestañas). Negocio no se mezcla con el homelab salvo que Jordan la active.
    "hiddenTabs": ["negocio"],
    # Equipos de Home Assistant que se ven y se controlan desde la pestaña Casa (se eligen en la pantalla).
    "haEntities": [],
    # Avisos omitidos (T-86): clave del aviso → {"nombre", "hasta": epoch o null = hasta que vuelva a estar bien}.
    "silenced": {},
    # T-103: Yayen caminando por toda la pantalla (T-101). Apagado: se queda en su hueco de Inicio y en Workflows.
    "yayenPasea": False,
}
SILENCE_KEY = re.compile(r"^[\w:./#@ -]{1,120}$")
TAB_ID = re.compile(r"^[a-z0-9-]{1,24}$")
HA_ENTITY = re.compile(r"^(climate|light|switch|scene|script|fan|input_boolean|camera)\.[a-z0-9_]{1,64}$")


def read_settings():
    try:
        value = json.loads(SETTINGS_FILE.read_text(encoding="utf-8"))
        return {**DEFAULT_SETTINGS, **value} if isinstance(value, dict) else dict(DEFAULT_SETTINGS)
    except (OSError, json.JSONDecodeError):
        return dict(DEFAULT_SETTINGS)


def verify_pin(candidate):
    candidate = str(candidate or "")
    settings = read_settings()
    configured = os.environ.get("PANEL_PIN", "")
    salt, digest = settings.get("_pin_salt"), settings.get("_pin_hash")
    if settings.get("_pin_managed") and salt and digest:
        actual = __import__("hashlib").pbkdf2_hmac("sha256", candidate.encode(), bytes.fromhex(salt), 180_000).hex()
        return hmac.compare_digest(actual, digest)
    if configured and hmac.compare_digest(candidate, configured):
        return True
    if not salt or not digest:
        return False
    actual = __import__("hashlib").pbkdf2_hmac("sha256", candidate.encode(), bytes.fromhex(salt), 180_000).hex()
    return hmac.compare_digest(actual, digest)


def write_settings(value):
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    temp = SETTINGS_FILE.with_suffix(".tmp")
    temp.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    os.chmod(temp, 0o600)
    temp.replace(SETTINGS_FILE)


def read_checks(config=None):
    config = read_config() if config is None else config
    checks = []
    for index, item in enumerate(config.get("checks") or []):
        if not isinstance(item, dict):
            continue
        kind = item.get("kind") if item.get("kind") in ("api", "server", "net") else "page"   # net: pestaña Red
        checks.append({
            "id": str(item.get("id") or f"{kind}-{index}"),
            "kind": kind,
            "name": str(item.get("name") or item.get("url") or "Servicio"),
            "url": str(item.get("url", "")).strip(),
            "method": str(item.get("method") or "GET").upper(),
            "headers": item.get("headers") if isinstance(item.get("headers"), dict) else {},
            "expect": item.get("expect"),
            "group": str(item.get("group") or "General"),
            "description": str(item.get("description") or ""),
            "critical": bool(item.get("critical", False)),
            "slow_ms": max(1, int(item.get("slow_ms", 500))),
            "icon": str((config.get("groups") or {}).get(str(item.get("group") or "General"), {}).get("icon", "")),
            "verify_tls": item.get("verify_tls", True) is not False,
            "hidden": bool(item.get("hidden", False)),
            "os": str(item.get("os") or ""),
            "ip": str(item.get("ip") or ""),   # IP:puerto del servicio real (se muestra; la URL puede ir por NPM)
            "metrics_url": str(item.get("metrics_url") or "").strip(),
            "mac": str(item.get("mac") or "").strip().lower(),   # servidores: si el puerto no contesta, ¿está encendido en la red?
        })
    return checks


# ---------------------------------------------------------------- HTTP ----

class NoRedirect(HTTPRedirectHandler):
    """No seguir redirecciones: un 301/302 hacia el dominio público saldría a Internet.
    Lo que importa es que el servicio local respondió."""

    def redirect_request(self, *args, **kwargs):
        return None


def opener(verify_tls, ca_file=None):
    # Proxmox, TrueNAS, NPM… suelen usar certificados autofirmados en la LAN.
    context = (ssl.create_default_context(cafile=ca_file) if ca_file else ssl.create_default_context()) if verify_tls else ssl._create_unverified_context()
    return build_opener(NoRedirect(), HTTPSHandler(context=context))


def http(url, headers=None, verify_tls=True, timeout=CHECK_TIMEOUT, method="GET", ca_file=None, data=None, limit=512 * 1024):
    """Devuelve (código, cuerpo_bytes, ms). Lanza URLError/OSError si no hay respuesta.

    Una cabecera "Host" permite probar un dominio por la IP local de NPM sin DNS ni Internet.
    `data` (bytes) es el cuerpo de un POST; `limit`, cuánto se lee como mucho de la respuesta."""
    req = Request(url, data=data, headers={"User-Agent": USER_AGENT, **(headers or {})}, method=method)
    start = time.monotonic()
    try:
        with opener(verify_tls, ca_file).open(req, timeout=timeout) as response:
            body = response.read(limit)
            code = response.status
    except HTTPError as error:
        code = error.code
        try:
            body = error.read(64 * 1024) if error.fp else b""
        finally:
            error.close()
    return code, body, round((time.monotonic() - start) * 1000)


def http_json(url, headers=None, verify_tls=True, timeout=10, ca_file=None):
    code, body, ms = http(url, headers, verify_tls, timeout, ca_file=ca_file)
    try:
        data = json.loads(body or b"null")
    except ValueError:
        data = None
    return code, data, ms


def auth_message(code):
    return {401: "Token rechazado (401)", 403: "Sin permiso (403)", 404: "No existe o sin acceso (404)"}.get(code, f"HTTP {code}")


# ---------------------------------------------------------------- eventos ----

EVENTS = deque(maxlen=MAX_EVENTS)
EVENTS_LOCK = threading.Lock()


@contextmanager
def database():
    """Abre una conexión local y la cierra siempre al terminar la operación."""
    connection = sqlite3.connect(DATABASE_FILE)
    try:
        with connection:
            yield connection
    finally:
        connection.close()


class PanelStore:
    """Historial local durable de eventos y checks. SQLite forma parte de Python."""
    def __init__(self):
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        with database() as db:
            db.execute("CREATE TABLE IF NOT EXISTS events (ts REAL NOT NULL, source TEXT, ref TEXT, service TEXT, before TEXT, after TEXT, level TEXT, detail TEXT)")
            db.execute("CREATE INDEX IF NOT EXISTS events_ts ON events(ts DESC)")
            db.execute("CREATE TABLE IF NOT EXISTS check_samples (ts REAL NOT NULL, id TEXT NOT NULL, status TEXT NOT NULL, latency INTEGER)")
            db.execute("CREATE INDEX IF NOT EXISTS samples_id_ts ON check_samples(id, ts DESC)")
            # Pendientes del homelab (T-82): lista de tareas; «hecho» guarda cuándo se completó.
            db.execute("CREATE TABLE IF NOT EXISTS pendientes (id INTEGER PRIMARY KEY AUTOINCREMENT, texto TEXT NOT NULL, "
                       "prioridad TEXT NOT NULL DEFAULT 'normal', creado REAL NOT NULL, hecho REAL)")
            cutoff = time.time() - int(read_settings().get("retentionDays", 30)) * 86400
            db.execute("DELETE FROM events WHERE ts < ?", (cutoff,))
            db.execute("DELETE FROM check_samples WHERE ts < ?", (cutoff,))

    def load_events(self):
        with database() as db:
            return [{"ts": ts, "source": source, "id": ref, "service": service,
                     "from": before, "to": after, "level": level, "detail": detail}
                    for ts, source, ref, service, before, after, level, detail in
                    db.execute("SELECT ts, source, ref, service, before, after, level, detail FROM events WHERE ts>=? ORDER BY ts DESC LIMIT ?", (time.time()-int(read_settings().get("retentionDays",30))*86400, MAX_EVENTS))]

    def event(self, item):
        with database() as db:
            db.execute("INSERT INTO events VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                       (item["ts"], item["source"], item["id"], item["service"], item["from"], item["to"], item["level"], item["detail"]))
            cutoff = time.time() - int(read_settings().get("retentionDays", 30)) * 86400
            db.execute("DELETE FROM events WHERE ts < ?", (cutoff,))
            db.execute("DELETE FROM check_samples WHERE ts < ?", (cutoff,))

    def sample(self, ts, cid, status, latency):
        with database() as db:
            db.execute("INSERT INTO check_samples VALUES (?, ?, ?, ?)", (ts, cid, status, latency))

    def check_history(self):
        cutoff = time.time() - int(read_settings().get("retentionDays", 30)) * 86400
        with database() as db:
            rows = db.execute("SELECT id, status, latency FROM (SELECT id, status, latency, ts FROM check_samples WHERE ts >= ? ORDER BY ts DESC LIMIT ?) ORDER BY ts", (cutoff, CHECK_POINTS)).fetchall()
        history = {}
        for cid, status, latency in reversed(rows):
            history.setdefault(cid, deque(maxlen=CHECK_POINTS)).append((status, latency))
        return history

    def uptime(self, cid, seconds):
        cutoff = time.time() - seconds
        with database() as db:
            total, up = db.execute("SELECT COUNT(*), SUM(CASE WHEN status='up' THEN 1 ELSE 0 END) FROM check_samples WHERE id=? AND ts>=?", (cid, cutoff)).fetchone()
        return round(up / total * 100, 1) if total else None

    def activity(self):
        today = datetime.now().astimezone().replace(hour=0, minute=0, second=0, microsecond=0).timestamp()
        retained = time.time() - int(read_settings().get("retentionDays", 30)) * 86400
        with database() as db:
            rows = db.execute("SELECT source, level, COUNT(*) FROM events WHERE ts>=? GROUP BY source, level", (today,)).fetchall()
            hours = db.execute("SELECT CAST(strftime('%H', ts, 'unixepoch', 'localtime') AS INTEGER), COUNT(*) FROM events WHERE ts>=? GROUP BY 1", (today,)).fetchall()
            recent = db.execute("SELECT ts, source, ref, service, before, after, level, detail FROM events WHERE ts>=? ORDER BY ts DESC LIMIT ?", (retained, MAX_EVENTS)).fetchall()
        return {"today": sum(n for _, _, n in rows), "by_source": {s: sum(n for source, _, n in rows if source == s) for s, _, _ in rows},
                "hours": [next((n for h, n in hours if h == i), 0) for i in range(24)],
                "restarts": sum(n for s, _, n in rows if s == "accion"),
                "failures": sum(n for _, level, n in rows if level == "error"),
                "events": [{"ts": ts, "source": source, "id": ref, "service": service, "from": before, "to": after, "level": level, "detail": detail}
                           for ts, source, ref, service, before, after, level, detail in recent]}


PENDIENTES_MAX_TEXTO = 200
PENDIENTES_HECHOS_DIAS = 7


def pendientes(now=None):
    """Abiertos (alta primero, luego los más viejos) y los hechos de la última semana (más recientes primero)."""
    since = (now or time.time()) - PENDIENTES_HECHOS_DIAS * 86400
    with database() as db:
        rows = db.execute("SELECT id, texto, prioridad, creado, hecho FROM pendientes WHERE hecho IS NULL OR hecho >= ? "
                          "ORDER BY hecho IS NOT NULL, CASE WHEN hecho IS NULL THEN (prioridad = 'alta') END DESC, "
                          "CASE WHEN hecho IS NULL THEN creado END ASC, hecho DESC LIMIT 200", (since,)).fetchall()
    return [{"id": i, "texto": t, "prioridad": p, "creado": c, "hecho": h} for i, t, p, c, h in rows]


# ---------------- Pendientes desde Obsidian (T-87) ----------------
# El vault vive en la PC de Jordan; Syncthing deja una copia en el CT (deploy/lxc/obsidian-syncthing.sh), así
# que el panel no depende de que la PC esté encendida. Se leen las tareas Markdown («- [ ] …», formato de
# Obsidian y del plugin Tasks: ⏫/🔺 = importante, ✅ AAAA-MM-DD = hecha, 📅 = vence). Al marcar o añadir
# solo se cambia esa línea del archivo (escritura atómica); Syncthing lo lleva de vuelta a la PC.
TASK_LINE = re.compile(r"^(\s*[-*+] \[)([ xX])(\] )(.*?)\s*$")
TASK_META = re.compile(r"\s*(?:⏫|🔺|🔼|🔽|⏬|(?:✅|📅|➕|⏳|🛫)\s*\d{4}-\d{2}-\d{2})")
DONE_MARK = re.compile(r"\s*✅\s*\d{4}-\d{2}-\d{2}")
PRIO_MARK = re.compile(r"\s*(?:⏫|🔺)")
VAULT_SKIP = {".obsidian", ".trash", ".stfolder", ".stversions", ".git"}
VAULT_LOCK = threading.Lock()
VAULT_CACHE = {"at": 0.0, "key": None, "items": [], "files": 0}


def vault_settings():
    """→ dict con la carpeta del vault, la nota donde se añaden y los filtros, o None si no está activo."""
    cfg = read_config().get("pendientes")
    if not isinstance(cfg, dict) or not cfg.get("obsidian"):
        return None
    root = Path(str(cfg["obsidian"]))
    nota = str(cfg.get("nota") or "Homelab/Pendientes.md").strip("/")
    if not nota.endswith(".md") or ".." in Path(nota).parts:
        nota = "Homelab/Pendientes.md"
    folders = [str(f).strip("/") for f in cfg.get("carpetas") or [] if str(f).strip("/")]
    return {"root": root, "nota": nota, "carpetas": folders, "etiqueta": str(cfg.get("etiqueta") or "").strip()}


def vault_files(root):
    files = []
    for folder, dirs, names in os.walk(root):
        dirs[:] = sorted(d for d in dirs if d not in VAULT_SKIP and not d.startswith("."))
        for name in sorted(names):
            # «.sync-conflict-…» son copias de Syncthing cuando PC y panel cambian la misma nota a la vez.
            if name.endswith(".md") and not name.startswith(".") and ".sync-conflict-" not in name:
                files.append(Path(folder) / name)
                if len(files) >= 3000:
                    return files
    return files


def task_id(rel, raw):
    return hashlib.sha1(f"{rel}\0{raw.strip()}".encode("utf-8", "surrogateescape")).hexdigest()[:12]


def parse_task(rel, raw, cfg):
    m = TASK_LINE.match(raw)
    if not m:
        return None
    body = m.group(4)
    done = re.search(r"✅\s*(\d{4}-\d{2}-\d{2})", body)
    due = re.search(r"📅\s*(\d{4}-\d{2}-\d{2})", body)
    text = TASK_META.sub("", body).strip()
    if not text:
        return None
    hecho = None
    if m.group(2) != " ":
        try:
            hecho = datetime.strptime(done.group(1), "%Y-%m-%d").replace(hour=12).timestamp() if done else 0.0
        except ValueError:
            hecho = 0.0
    return {"id": task_id(rel, raw), "texto": text[:300], "prioridad": "alta" if ("⏫" in body or "🔺" in body) else "normal",
            "creado": None, "hecho": hecho, "vence": due.group(1) if due else None, "nota": rel[:-3]}


def vault_pendientes(cfg, force=False):
    """Tareas abiertas del vault y las hechas de la última semana. Caché de 10 s (o hasta que cambie un archivo)."""
    root = cfg["root"]
    with VAULT_LOCK:
        if not force and time.time() - VAULT_CACHE["at"] < 10 and VAULT_CACHE["key"] == repr(cfg):
            return VAULT_CACHE["items"], VAULT_CACHE["files"]
        files = vault_files(root)
        since = time.time() - PENDIENTES_HECHOS_DIAS * 86400
        items = []
        for path in files:
            rel = path.relative_to(root).as_posix()
            # Sin filtros sale todo el vault; con «carpetas» o «etiqueta», solo esas carpetas, las tareas con la
            # etiqueta (p. ej. #homelab) en cualquier nota, y siempre la nota de pendientes.
            filtered = bool(cfg["carpetas"] or cfg["etiqueta"])
            whole = not filtered or rel == cfg["nota"] or any(rel.startswith(f + "/") for f in cfg["carpetas"])
            try:
                if path.stat().st_size > 1024 * 1024:
                    continue
                lines = path.read_text(encoding="utf-8", errors="surrogateescape").splitlines()
            except OSError:
                continue
            for raw in lines:
                if not whole and not (cfg["etiqueta"] and cfg["etiqueta"] in raw):
                    continue
                task = parse_task(rel, raw, cfg)
                # Las hechas sin fecha ✅ (hecho = 0) son viejas: no se muestran.
                if task and (task["hecho"] is None or task["hecho"] >= since):
                    items.append(task)
        opened = sorted((t for t in items if t["hecho"] is None),
                        key=lambda t: (t["prioridad"] != "alta", t["vence"] or "9999", t["nota"] != cfg["nota"][:-3]))
        done = sorted((t for t in items if t["hecho"] is not None), key=lambda t: -t["hecho"])
        VAULT_CACHE.update(at=time.time(), key=repr(cfg), items=(opened + done)[:300], files=len(files))
        return VAULT_CACHE["items"], VAULT_CACHE["files"]


def read_raw(path):
    """Lee sin traducir los saltos de línea (las notas de Windows llevan CRLF y deben conservarlo)."""
    with open(path, encoding="utf-8", errors="surrogateescape", newline="") as fh:
        return fh.read()


def write_atomic(path, text):
    tmp = path.with_name(f".{path.name}.panel-{secrets.token_hex(4)}")
    with open(tmp, "w", encoding="utf-8", errors="surrogateescape", newline="") as fh:
        fh.write(text)
    os.replace(tmp, path)


def vault_change(cfg, body):
    """Las mismas acciones que los pendientes del panel, sobre el vault. → (error, código)."""
    with VAULT_LOCK:
        return _vault_change(cfg, body)


def _vault_change(cfg, body):
    root, accion = cfg["root"], body.get("accion")
    today = datetime.now(timezone(timedelta(hours=-4))).date().isoformat()
    if accion == "crear":
        texto = re.sub(r"\s+", " ", str(body.get("texto") or "")).strip()
        if not texto or len(texto) > PENDIENTES_MAX_TEXTO:
            return f"El texto debe tener entre 1 y {PENDIENTES_MAX_TEXTO} caracteres", 400
        if body.get("prioridad", "normal") not in ("normal", "alta"):
            return "Prioridad no válida", 400
        path = root / cfg["nota"]
        path.parent.mkdir(parents=True, exist_ok=True)
        old = read_raw(path) if path.exists() else "# Pendientes del homelab\n\n"
        nl = "\r\n" if "\r\n" in old else "\n"
        line = f"- [ ] {texto}{' ⏫' if body.get('prioridad') == 'alta' else ''} ➕ {today}"
        write_atomic(path, old + ("" if old.endswith(("\n", "\r\n")) or not old else nl) + line + nl)
        VAULT_CACHE["at"] = 0
        return None, 201
    item = str(body.get("id") or "")
    if not re.fullmatch(r"[0-9a-f]{12}", item):
        return "Falta el id", 400
    for path in vault_files(root):
        rel = path.relative_to(root).as_posix()
        try:
            text = read_raw(path)
        except OSError:
            continue
        nl = "\r\n" if "\r\n" in text else "\n"
        lines = text.split(nl)
        for i, raw in enumerate(lines):
            if not TASK_LINE.match(raw) or task_id(rel, raw) != item:
                continue
            m = TASK_LINE.match(raw)
            head, mark, mid, rest = m.group(1), m.group(2), m.group(3), m.group(4)
            if accion == "hecho":
                if mark != " ":
                    return "Ese pendiente ya estaba hecho", 404
                lines[i] = f"{head}x{mid}{rest} ✅ {today}"
            elif accion == "reabrir":
                lines[i] = head + " " + mid + DONE_MARK.sub("", rest)
            elif accion == "prioridad" and body.get("prioridad") in ("normal", "alta"):
                plain = PRIO_MARK.sub("", rest)
                lines[i] = f"{head}{mark}{mid}{plain}{' ⏫' if body['prioridad'] == 'alta' else ''}"
            elif accion == "borrar":
                if rel != cfg["nota"]:
                    return f"Desde el panel solo se borran las tareas de «{cfg['nota'][:-3]}»; las demás, en Obsidian", 403
                del lines[i]
            else:
                return "Acción no permitida", 400
            write_atomic(path, nl.join(lines))
            VAULT_CACHE["at"] = 0
            return None, 200
    return "Ese pendiente ya no existe (¿cambió en Obsidian?)", 404


def pendientes_estado():
    """→ (lista, origen) para /api/status: del vault si está activo y sincronizado; si no, los del panel."""
    cfg = vault_settings()
    if cfg and cfg["root"].is_dir():
        items, files = vault_pendientes(cfg)
        return items, {"tipo": "obsidian", "nota": cfg["nota"][:-3], "archivos": files}
    origin = {"tipo": "panel"}
    if cfg:
        origin["aviso"] = "Obsidian está activado pero su carpeta todavía no existe: falta sincronizar el vault (docs/OBSIDIAN.md)."
    return pendientes(), origin


def cambiar_pendiente(body):
    """crear {texto, prioridad?} · hecho/reabrir/borrar {id} · prioridad {id, prioridad}. Devuelve (error, código)."""
    cfg = vault_settings()
    if cfg and cfg["root"].is_dir():
        return vault_change(cfg, body)
    accion = body.get("accion")
    if accion == "crear":
        texto = re.sub(r"\s+", " ", str(body.get("texto") or "")).strip()
        prioridad = body.get("prioridad", "normal")
        if not texto or len(texto) > PENDIENTES_MAX_TEXTO:
            return f"El texto debe tener entre 1 y {PENDIENTES_MAX_TEXTO} caracteres", 400
        if prioridad not in ("normal", "alta"):
            return "Prioridad no válida", 400
        with database() as db:
            db.execute("INSERT INTO pendientes (texto, prioridad, creado) VALUES (?, ?, ?)", (texto, prioridad, time.time()))
        return None, 201
    try:
        item = int(body.get("id"))
    except (TypeError, ValueError):
        return "Falta el id", 400
    with database() as db:
        if accion == "hecho":
            changed = db.execute("UPDATE pendientes SET hecho = ? WHERE id = ? AND hecho IS NULL", (time.time(), item)).rowcount
        elif accion == "reabrir":
            changed = db.execute("UPDATE pendientes SET hecho = NULL WHERE id = ?", (item,)).rowcount
        elif accion == "borrar":
            changed = db.execute("DELETE FROM pendientes WHERE id = ?", (item,)).rowcount
        elif accion == "prioridad" and body.get("prioridad") in ("normal", "alta"):
            changed = db.execute("UPDATE pendientes SET prioridad = ? WHERE id = ?", (body["prioridad"], item)).rowcount
        else:
            return "Acción no permitida", 400
    return (None, 200) if changed else ("Ese pendiente ya no existe", 404)


STORE = PanelStore()
EVENTS.extend(STORE.load_events())


def record_event(source, ref, name, before, after, level, detail="", ts=None):
    item = {"ts": ts or time.time(), "source": source, "id": ref, "service": name,
            "from": before, "to": after, "level": level, "detail": detail}
    with EVENTS_LOCK:
        EVENTS.appendleft(item)
    try:
        STORE.event(item)
    except (OSError, sqlite3.Error) as error:
        print(f"persistencia eventos: {error}")


def events():
    with EVENTS_LOCK:
        return list(EVENTS)


# Filtros de la pestaña Actividad (mismos grupos que sus chips) para borrar registros.
EVENT_GROUPS = {"paginas": ("page",), "apis": ("api",), "red": ("net",), "proxmox": ("proxmox", "server", "accion"),
                "infra": ("accion", "backup", "proxmox", "workflow")}
FAILED_STATES = ("down", "failure", "failed")


def event_matches(item, filtro, one=None):
    if one is not None:
        return abs(float(item.get("ts") or 0) - one["ts"]) < 1e-6 and item.get("source") == one["source"] and (item.get("id") or "") == one["id"]
    if filtro == "all":
        return True
    if filtro == "failures":
        return item.get("level") == "error" or str(item.get("to") or "").lower() in FAILED_STATES
    return item.get("source") in EVENT_GROUPS.get(filtro, ())


def delete_events(filtro, one=None):
    """Borra registros de Actividad de la memoria y de SQLite. Devuelve cuántos quitó del historial."""
    if one is not None:
        where, args = "abs(ts - ?) < 0.000001 AND source = ? AND coalesce(ref, '') = ?", (one["ts"], one["source"], one["id"])
    elif filtro == "all":
        where, args = "1", ()
    elif filtro == "failures":
        where, args = f"level = 'error' OR lower(coalesce(after, '')) IN ({','.join('?' * len(FAILED_STATES))})", FAILED_STATES
    else:
        sources = EVENT_GROUPS[filtro]
        where, args = f"source IN ({','.join('?' * len(sources))})", sources
    with EVENTS_LOCK:
        kept = [e for e in EVENTS if not event_matches(e, filtro, one)]
        removed_memory = len(EVENTS) - len(kept)
        EVENTS.clear()
        EVENTS.extend(kept)
        try:
            with database() as db:
                removed = db.execute(f"DELETE FROM events WHERE {where}", args).rowcount
        except (OSError, sqlite3.Error) as error:
            print(f"persistencia eventos: {error}")
            removed = removed_memory
    return max(removed, removed_memory)


# ---------------------------------------------------------------- sistema ----

def read_file(path):
    try:
        return Path(path).read_text()
    except OSError:
        return ""


def cpu_times():
    try:
        fields = [int(x) for x in read_file("/proc/stat").splitlines()[0].split()[1:]]
        return sum(fields), fields[3] + (fields[4] if len(fields) > 4 else 0)
    except (ValueError, IndexError):
        return None


def memory_stats():
    values = {}
    for line in read_file("/proc/meminfo").splitlines():
        try:
            key, value = line.split(":", 1)
            values[key] = int(value.strip().split()[0]) * 1024
        except ValueError:
            continue
    total, available = values.get("MemTotal", 0), values.get("MemAvailable", 0)
    used = total - available
    return {"total": total, "used": used, "percent": round(used / total * 100) if total else 0}


def disk_stats():
    disks = []
    for mount in DISKS:
        try:
            usage = shutil.disk_usage(mount)
        except OSError:
            continue
        disks.append({"mount": mount, "total": usage.total, "used": usage.used,
                      "percent": round(usage.used / usage.total * 100) if usage.total else 0})
    return disks


def net_counters():
    best = None
    for line in read_file("/proc/net/dev").splitlines()[2:]:
        try:
            name, data = line.split(":", 1)
            fields = data.split()
            rx, tx = int(fields[0]), int(fields[8])
        except (ValueError, IndexError):
            continue
        name = name.strip()
        if name == "lo" or name.startswith(("veth", "docker", "br-", "virbr")):
            continue
        if best is None or rx + tx > best[1] + best[2]:
            best = (name, rx, tx)
    return best


def local_ip():
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
            sock.connect(("10.255.255.255", 1))
            return sock.getsockname()[0]
    except OSError:
        return None


LAN_IP = re.compile(r"(?:10\.\d{1,3}|192\.168)\.\d{1,3}\.\d{1,3}")   # 172.x se ignora: suelen ser redes de Docker
ARP_SWEEP = {"at": 0.0}


def arp_table():
    """MAC → IP según la tabla ARP del propio CT (/proc/net/arp)."""
    table = {}
    for line in read_file("/proc/net/arp").splitlines()[1:]:
        parts = line.split()
        if len(parts) >= 4 and parts[2] != "0x0" and parts[3] != "00:00:00:00:00:00":
            table[parts[3].lower()] = parts[0]
    return table


def arp_lookup(macs):
    """IP de VMs sin agente QEMU (p. ej. ubuntu-docker): se busca su MAC en la tabla ARP del CT.
    Si no está, se manda un datagrama UDP a cada IP de la /24 del panel (solo LAN, como mucho
    cada 5 min) para que el kernel resuelva por ARP a los equipos encendidos, y se vuelve a mirar."""
    macs = {m.lower() for m in macs}
    found = {m: ip for m, ip in arp_table().items() if m in macs}
    mine = local_ip()
    if len(found) < len(macs) and mine and time.time() - ARP_SWEEP["at"] >= 300:
        ARP_SWEEP["at"] = time.time()
        prefix = mine.rsplit(".", 1)[0]
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
            for i in range(1, 255):
                try:
                    sock.sendto(b"", (f"{prefix}.{i}", 9))   # puerto discard: nadie responde, solo provoca ARP
                except OSError:
                    pass
        time.sleep(1.5)
        found = {m: ip for m, ip in arp_table().items() if m in macs}
    return found


def counter_rates(rx, tx, previous, now=None, max_age=45):
    """Deriva B/s desde contadores acumulados. Sin muestra previa/fresca o tras un reset: sin dato."""
    now = time.monotonic() if now is None else now
    try:
        rx, tx = int(rx), int(tx)
    except (TypeError, ValueError, OverflowError):
        return None
    if rx < 0 or tx < 0 or not previous:
        return None
    at, old_rx, old_tx = previous
    elapsed = now - at
    if elapsed <= 0 or elapsed > max_age or rx < old_rx or tx < old_tx:
        return None
    return {"rx_rate": round((rx - old_rx) / elapsed), "tx_rate": round((tx - old_tx) / elapsed),
            "sampled_at": time.time(), "source": "Proxmox · contadores del guest"}


def boot_time():
    try:
        return time.time() - float(read_file("/proc/uptime").split()[0])
    except (ValueError, IndexError):
        return time.time()


class SystemSampler(threading.Thread):
    def __init__(self):
        super().__init__(daemon=True, name="system")
        self.lock = threading.Lock()
        self.cpu_history = deque(maxlen=HISTORY_POINTS)
        self.state = {"cpu": 0, "net": None}
        self._cpu, self._net, self._net_at = cpu_times(), net_counters(), time.monotonic()

    def sample(self):
        cpu, current = 0, cpu_times()
        if current and self._cpu:
            total, idle = current[0] - self._cpu[0], current[1] - self._cpu[1]
            cpu = round((total - idle) / total * 100) if total > 0 else 0
        self._cpu = current
        net, counters, at = None, net_counters(), time.monotonic()
        if counters and self._net and counters[0] == self._net[0]:
            elapsed = max(at - self._net_at, 0.001)
            net = {"iface": counters[0],
                   "rx_rate": max(0, round((counters[1] - self._net[1]) / elapsed)),
                   "tx_rate": max(0, round((counters[2] - self._net[2]) / elapsed))}
        self._net, self._net_at = counters, at
        with self.lock:
            self.state = {"cpu": cpu, "net": net}
            self.cpu_history.append(cpu)

    def run(self):
        while True:
            time.sleep(SAMPLE_INTERVAL)
            self.sample()

    def snapshot(self):
        with self.lock:
            return dict(self.state), list(self.cpu_history)


# ---------------------------------------------------- páginas y APIs ----

SLOW_REPEAT = 3  # comprobaciones lentas seguidas antes de marcar «Latencia alta»


def run_check(check):
    """→ (status, latency_ms, http_code, detail).

    status: up · down · auth (token/permiso rechazado) · degraded (respuesta inesperada)
            · invalid (URL mal escrita) · config (falta un secreto en secrets.env)
    """
    url, missing = expand(check["url"])
    headers = {}
    for key, value in check["headers"].items():
        headers[key], more = expand(value)
        missing += more
    if missing:
        return "config", None, None, "Falta " + ", ".join(sorted(set(missing))) + " en secrets.env"
    if url.startswith("tcp://"):
        # Servidores sin Proxmox (p. ej. un Debian): basta con que acepte conexión en el puerto (22 por defecto).
        host, _, port = url[6:].rstrip("/").partition(":")
        start = time.monotonic()
        try:
            with socket.create_connection((host, int(port or 22)), timeout=CHECK_TIMEOUT):
                return "up", round((time.monotonic() - start) * 1000), None, ""
        except (OSError, ValueError) as error:
            return "down", None, None, "Sin respuesta (tiempo agotado)" if isinstance(error, TimeoutError) else f"Sin conexión: {error}"
    if not url.startswith(("http://", "https://")):
        return "invalid", None, None, "La URL debe empezar por http://, https:// o tcp://"
    try:
        code, _, ms = http(url, headers, check["verify_tls"], method=check["method"])
    except (URLError, TimeoutError, OSError) as error:
        reason = getattr(error, "reason", error)
        if isinstance(reason, ssl.SSLError):
            return "down", None, None, "Certificado TLS no válido. Si es autofirmado usa \"verify_tls\": false"
        if isinstance(reason, TimeoutError) or "timed out" in str(reason):
            return "down", None, None, "Sin respuesta (tiempo agotado)"
        return "down", None, None, f"Sin conexión: {reason}"
    expect = check["expect"]
    if expect is not None:
        allowed = expect if isinstance(expect, list) else [expect]
        if code in allowed:
            if ms >= check.get("slow_ms", 500):
                return "degraded", ms, code, f"Latencia alta · {ms} ms (umbral {check.get('slow_ms', 500)} ms)"
            return "up", ms, code, ""
        if code in (401, 403):
            return "auth", ms, code, auth_message(code)
        return ("down" if code >= 500 else "degraded"), ms, code, f"Esperaba {expect}, respondió {code}"
    if check["kind"] == "api":
        if code in (401, 403):
            return "auth", ms, code, auth_message(code)
        if code < 400:
            return ("degraded", ms, code, f"Latencia alta · {ms} ms (umbral {check.get('slow_ms', 500)} ms)") if ms >= check.get("slow_ms", 500) else ("up", ms, code, "")
        return ("down" if code >= 500 else "degraded"), ms, code, f"HTTP {code}"
    # Páginas: un login (401/403) también es una página viva.
    if code < 500 and ms >= check.get("slow_ms", 500):
        return "degraded", ms, code, f"Latencia alta · {ms} ms (umbral {check.get('slow_ms', 500)} ms)"
    return ("up" if code < 500 else "down"), ms, code, "" if code < 500 else f"HTTP {code}"


def read_server_metrics(check):
    """Lee métricas opcionales solo de un endpoint HTTP dentro de la LAN 192.168.1.0/24."""
    url = check.get("metrics_url")
    if not url or check.get("kind") != "server":
        return None
    try:
        parts = urlsplit(url)
        address = ipaddress.ip_address(parts.hostname or "")
        if (parts.scheme != "http" or address not in ipaddress.ip_network("192.168.1.0/24")
                or parts.username or parts.password):
            return None
        code, data, _ = http_json(url, timeout=2)
        if code != 200 or not isinstance(data, dict):
            return None
        cpu = float(data["cpu_percent"])
        total = int(data["memory_total"])
        used = int(data["memory_used"])
        if not (0 <= cpu <= 100 and total > 0 and 0 <= used <= total):
            return None
        result = {"cpu_percent": round(cpu, 1), "memory_total": total, "memory_used": used,
                  "memory_percent": round(used / total * 100, 1), "sampled_at": int(data.get("sampled_at", time.time()))}
        network = data.get("network")
        if isinstance(network, dict):
            try:
                rx, tx = float(network["rx_rate"]), float(network["tx_rate"])
                if 0 <= rx <= 1e12 and 0 <= tx <= 1e12:
                    result["network"] = {"iface": str(network.get("iface") or ""),
                                         "rx_rate": rx, "tx_rate": tx,
                                         "source": "Contadores de interfaz del equipo"}
            except (KeyError, TypeError, ValueError):
                pass
        return result
    except (KeyError, TypeError, ValueError, OSError, URLError, TimeoutError):
        return None


def seen_on_lan(ip, mac):
    """¿Está encendido aunque no conteste en el puerto? Un datagrama UDP hace que el kernel resuelva su
    MAC por ARP; si aparece en la tabla con la MAC esperada, el equipo está en la red."""
    if not mac or not ip:
        return False
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
            sock.sendto(b"", (ip, 9))   # puerto discard: no hace nada en el equipo
    except OSError:
        pass
    time.sleep(0.4)
    return arp_table().get(mac) == ip


def run_check_bundle(check):
    """Comprueba disponibilidad y, opcionalmente, recoge telemetría de un servidor LAN.
    Un servidor (p. ej. la PC de Jordan) que no contesta en su puerto no se da por caído si su agente de
    métricas responde o si su MAC está en la red: una PC con el SSH cerrado sigue encendida."""
    result, metrics = run_check(check), read_server_metrics(check)
    if check.get("kind") == "server" and result[0] == "down":
        port = check["url"].rsplit(":", 1)[-1].strip("/") if check["url"].startswith("tcp://") else ""
        closed = f"puerto {port} cerrado" if port else "sin respuesta en su puerto"
        if metrics:
            return ("up", None, None, f"Encendido · responde su agente de métricas ({closed})"), metrics
        host = check["url"][6:].split(":")[0] if check["url"].startswith("tcp://") else ""
        if seen_on_lan(check.get("ip", "").split(":")[0] or host, check.get("mac", "")):
            return ("up", None, None, f"Encendido · visto en la red ({closed})"), metrics
    return result, metrics


class CheckMonitor(threading.Thread):
    def __init__(self):
        super().__init__(daemon=True, name="checks")
        self.lock = threading.Lock()
        self.wake = threading.Event()
        self.state, self.history = {}, STORE.check_history()
        self.slow = {}  # comprobaciones lentas seguidas por id
        self.last_run, self.running = None, False

    def run_checks(self):
        checks = read_checks()
        with self.lock:
            self.running = True
        with ThreadPoolExecutor(max_workers=max(1, min(16, len(checks)))) as pool:
            results = list(pool.map(run_check_bundle, checks)) if checks else []
        ts = time.time()
        with self.lock:
            known = set()
            for check, ((status, latency, code, detail), metrics) in zip(checks, results):
                cid = check["id"]
                known.add(cid)
                # Un pico de latencia suelto no es una alerta: solo cuenta si se repite SLOW_REPEAT veces seguidas.
                if status == "degraded" and detail.startswith("Latencia alta"):
                    self.slow[cid] = self.slow.get(cid, 0) + 1
                    if self.slow[cid] < SLOW_REPEAT:
                        status, detail = "up", ""
                else:
                    self.slow.pop(cid, None)
                previous = self.state.get(cid, {})
                changed_at = previous.get("changed_at", ts)
                if previous.get("status") and previous["status"] != status:
                    changed_at = ts
                    level = "ok" if status == "up" else "error" if status == "down" else "warn"
                    record_event(check["kind"], cid, check["name"], previous["status"], status, level, detail)
                history = self.history.setdefault(cid, deque(maxlen=CHECK_POINTS))
                history.append((status, latency))
                try:
                    STORE.sample(ts, cid, status, latency)
                except (OSError, sqlite3.Error) as error:
                    print(f"persistencia checks: {error}")
                public = {k: v for k, v in check.items() if k not in ("headers", "method", "metrics_url", "mac")}
                public["host"] = str(check["headers"].get("Host", ""))  # el dominio no es secreto; los tokens sí
                self.state[cid] = {**public, "status": status, "latency": latency, "code": code, "detail": detail,
                                   "metrics": metrics, "authenticated": bool(check["headers"]), "checked_at": ts, "changed_at": changed_at}
            for cid in list(self.state):
                if cid not in known:
                    self.state.pop(cid)
                    self.history.pop(cid, None)
                    self.slow.pop(cid, None)
            self.last_run, self.running = ts, False

    def run(self):
        while True:
            try:
                self.run_checks()
            except Exception as error:  # el monitor no puede morir
                print(f"checks: {error}")
                with self.lock:
                    self.running = False
            self.wake.wait(int(read_settings().get("checkInterval", CHECK_INTERVAL)))
            self.wake.clear()

    def snapshot(self):
        with self.lock:
            items = []
            for cid, item in self.state.items():
                history = list(self.history.get(cid, []))
                counted = [h for h in history if h[0] not in ("invalid", "config")]
                up = sum(1 for h in counted if h[0] == "up")
                items.append({**item, "uptime": round(up / len(counted) * 100, 1) if counted else None,
                              "history": [{"status": s, "latency": l} for s, l in history[-40:]]})
            for item in items:
                item["uptime_24h"] = STORE.uptime(item["id"], 86400)
                item["uptime_7d"] = STORE.uptime(item["id"], 7 * 86400)
            return items, self.last_run, self.running


# ------------------------------------------------------------- Internet ----
# La salida a Internet se mira aparte de los checks (que van cada 30 s): cada 5 s se intenta abrir una conexión
# TCP a varios destinos públicos que no dependen de ningún servicio nuestro (DNS anycast de Cloudflare, Google y
# Quad9). Basta con que conteste uno. Si fallan TODOS en 2 rondas seguidas (~10 s) hay corte: se registra en
# Actividad con la hora en que empezó, y al volver se registra cuánto duró. Así un corte de 15 s también queda.
INTERNET_TARGETS = (("1.1.1.1", 443), ("8.8.8.8", 443), ("9.9.9.9", 443))
INTERNET_INTERVAL = 5
INTERNET_FAILS = 2
INTERNET_TIMEOUT = 2.0


def duracion_texto(segundos):
    s = max(0, int(round(segundos)))
    if s < 60:
        return f"{s} s"
    if s < 3600:
        return f"{s // 60} min {s % 60:02d} s" if s % 60 else f"{s // 60} min"
    h, m = divmod(s // 60, 60)
    return f"{h} h {m:02d} min" if m else f"{h} h"


def hora_texto(ts):
    return datetime.fromtimestamp(ts).astimezone().strftime("%H:%M:%S")


class InternetMonitor(threading.Thread):
    def __init__(self):
        super().__init__(daemon=True, name="internet")
        self.lock = threading.Lock()
        self.status, self.since, self.latency, self.target, self.checked_at = "unknown", time.time(), None, None, None
        self.fails, self.first_fail = 0, None
        self.latencies = deque(maxlen=72)   # 6 min de muestras para la mini gráfica
        self.started = time.time()

    @staticmethod
    def probe():
        """→ (ms, destino) del primer destino que acepta conexión; (None, None) si ninguno.
        Los tres a la vez (connect no bloqueante + select): un corte se nota en INTERNET_TIMEOUT, no en 3 veces eso."""
        start, pending = time.monotonic(), {}
        try:
            for host, port in INTERNET_TARGETS:
                sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
                sock.setblocking(False)
                if sock.connect_ex((host, port)) in (0, errno.EINPROGRESS, errno.EAGAIN):   # 0 = ya conectado; si no, en marcha
                    pending[sock] = host
                else:
                    sock.close()
            while pending:
                left = INTERNET_TIMEOUT - (time.monotonic() - start)
                if left <= 0:
                    break
                _, ready, _ = select.select([], list(pending), [], left)
                for sock in ready:
                    host = pending.pop(sock)
                    ok = sock.getsockopt(socket.SOL_SOCKET, socket.SO_ERROR) == 0
                    sock.close()
                    if ok:
                        return max(1, round((time.monotonic() - start) * 1000)), host
        finally:
            for sock in pending:
                sock.close()
        return None, None

    def last_event(self):
        with database() as db:
            row = db.execute("SELECT ts, after FROM events WHERE ref='internet' ORDER BY ts DESC LIMIT 1").fetchone()
        return row

    def tick(self):
        began = time.time()   # si esta sonda falla, el corte empezó como tarde aquí
        ms, host = self.probe()
        now = time.time()
        with self.lock:
            self.checked_at = now
            self.latencies.append(ms)
            if ms is not None:
                self.fails, first_fail = 0, self.first_fail
                self.first_fail = None
                self.latency, self.target = ms, host
                if self.status == "down":
                    lasted = now - self.since
                    record_event("net", "internet", "Internet", "down", "up", "ok",
                                 f"Volvió a las {hora_texto(now)} · estuvo caído {duracion_texto(lasted)} (desde las {hora_texto(self.since)})")
                    self.status, self.since = "up", now
                elif self.status == "unknown":
                    self.status, self.since = "up", now
                    try:   # el panel se reinició en mitad de un corte: se cierra con la hora de arranque
                        last = self.last_event()
                        if last and last[1] == "down":
                            record_event("net", "internet", "Internet", "down", "up", "ok",
                                         f"Volvió · estuvo caído al menos {duracion_texto(self.started - last[0])} (desde las {hora_texto(last[0])}; "
                                         "el panel se reinició durante el corte)")
                    except sqlite3.Error:
                        pass
                return
            self.latency, self.target = None, None
            self.fails += 1
            if self.first_fail is None:
                self.first_fail = began
            if self.fails >= INTERNET_FAILS and self.status != "down":
                self.status, self.since = "down", self.first_fail
                record_event("net", "internet", "Internet", "up", "down", "error",
                             "Sin salida a Internet: ni Cloudflare (1.1.1.1), ni Google (8.8.8.8), ni Quad9 (9.9.9.9) responden",
                             ts=self.first_fail)

    def run(self):
        while True:
            began = time.monotonic()
            try:
                self.tick()
            except Exception as error:   # el monitor no puede morir
                print(f"internet: {error}")
            time.sleep(max(0.5, INTERNET_INTERVAL - (time.monotonic() - began)))

    def outages(self, days=30, limit=40):
        """Cortes de los últimos días, del más reciente al más viejo: {start, end (None = sigue), duration}."""
        cutoff = time.time() - days * 86400
        try:
            with database() as db:
                rows = db.execute("SELECT ts, after FROM events WHERE ref='internet' AND ts>=? ORDER BY ts", (cutoff,)).fetchall()
        except sqlite3.Error:
            return []
        cuts, open_cut = [], None
        for ts, after in rows:
            if after == "down" and open_cut is None:
                open_cut = ts
            elif after == "up" and open_cut is not None:
                cuts.append({"start": open_cut, "end": ts, "duration": round(ts - open_cut)})
                open_cut = None
        if open_cut is not None:
            cuts.append({"start": open_cut, "end": None, "duration": round(time.time() - open_cut)})
        return cuts[::-1][:limit]

    def snapshot(self):
        with self.lock:
            state = {"status": self.status, "since": self.since, "latency": self.latency, "target": self.target,
                     "checked_at": self.checked_at, "interval": INTERNET_INTERVAL, "latencies": list(self.latencies),
                     "monitor_since": self.started, "targets": [h for h, _ in INTERNET_TARGETS]}
        cuts = self.outages()
        day = time.time() - 86400
        down_24h = sum(min(c["end"] or time.time(), time.time()) - max(c["start"], day) for c in cuts if (c["end"] or time.time()) > day)
        today = datetime.now().astimezone().replace(hour=0, minute=0, second=0, microsecond=0).timestamp()
        state.update({"outages": cuts, "cuts_today": sum(1 for c in cuts if c["start"] >= today),
                      "down_24h": round(max(0, down_24h)),
                      "uptime_24h": round(100 - max(0, down_24h) / 864, 2)})
        return state


# ---------------------------------------------------------- integraciones ----

class IntegrationError(Exception):
    def __init__(self, message, hint=None):
        super().__init__(message)
        self.hint = hint


def require(cfg, *names):
    """Expande los campos pedidos; si falta un secreto lanza IntegrationError."""
    values = []
    for name in names:
        value, missing = expand(cfg.get(name, ""))
        if missing:
            raise IntegrationError(f"Falta {', '.join(missing)} en secrets.env",
                                   "Añádelo en /etc/homelab-panel/secrets.env y reinicia: systemctl restart homelab-panel")
        if not value:
            raise IntegrationError(f"Falta «{name}» en config.json")
        values.append(value)
    return values


class Integration(threading.Thread):
    """Base: consulta una API externa cada `interval` s y guarda el último resultado."""
    key = "base"
    interval = 60

    def __init__(self):
        super().__init__(daemon=True, name=self.key)
        self.lock = threading.Lock()
        self.wake = threading.Event()
        self.result = {"configured": False, "enabled": False, "ok": None, "error": None, "hint": None, "updated_at": None, "data": None}

    def settings(self):
        value = read_config().get(self.key)
        return value if isinstance(value, dict) and value.get("enabled", True) else None

    def fetch(self, cfg):  # lo implementa cada integración
        raise NotImplementedError

    def poll(self):
        cfg = self.settings()
        if not cfg:
            with self.lock:
                self.result = {"configured": False, "enabled": False, "ok": None, "error": None, "hint": None, "updated_at": time.time(), "data": None}
            return
        try:
            update = {"ok": True, "error": None, "hint": None, "data": self.fetch(cfg)}
        except IntegrationError as error:
            update = {"ok": False, "error": str(error), "hint": error.hint}
        except (URLError, TimeoutError, OSError) as error:
            update = {"ok": False, "error": f"Sin conexión: {getattr(error, 'reason', error)}", "hint": None}
        with self.lock:
            self.result = {**self.result, **update, "configured": True, "enabled": True, "updated_at": time.time()}

    def run(self):
        while True:
            try:
                self.poll()
            except Exception as error:
                print(f"{self.key}: {error}")
                with self.lock:
                    self.result = {**self.result, "ok": False, "error": f"Error interno: {error}", "updated_at": time.time()}
            self.wake.wait(self.interval)
            self.wake.clear()

    def snapshot(self):
        with self.lock:
            return dict(self.result)


class Proxmox(Integration):
    key, interval = "proxmox", 15

    def __init__(self):
        super().__init__()
        self.guest_status = {}
        self.guest_ips = {}
        self.guest_ip_attempts = {}
        self.net_counters = {}
        self.rrd_network_cache = {}
        self.rrd_network_refreshed_at = 0.0
        self.ips_refreshed_at = 0
        self.last_backup_id = None

    def _resource_network(self, key, row, running=True):
        if not running:
            self.net_counters.pop(key, None)
            return None
        rx, tx = row.get("netin"), row.get("netout")
        if rx is None or tx is None:
            return None
        now = time.monotonic()
        previous = self.net_counters.get(key)
        try:
            self.net_counters[key] = (now, int(rx), int(tx))
        except (TypeError, ValueError, OverflowError):
            self.net_counters.pop(key, None)
            return None
        return counter_rates(rx, tx, previous, now)

    @staticmethod
    def _rrd_network(base, token, path, verify_tls):
        """RRD de Proxmox entrega promedio real por minuto; muestra solo una muestra reciente."""
        query = urlencode({"timeframe": "hour", "cf": "AVERAGE"})
        url = f"{base.rstrip('/')}/api2/json/{path}/rrddata?{query}"
        try:
            code, data, _ = http_json(url, {"Authorization": f"PVEAPIToken={token}"}, verify_tls, timeout=4)
            rows = (data or {}).get("data") or []
            samples = [r for r in rows if isinstance(r, dict) and r.get("netin") is not None and r.get("netout") is not None]
            if code != 200 or not samples:
                return None
            sample = max(samples, key=lambda r: r.get("time") or 0)
            sampled_at = float(sample.get("time") or 0)
            if sampled_at <= 0 or time.time() - sampled_at > 150:
                return None
            return {"rx_rate": max(0, round(float(sample["netin"]))), "tx_rate": max(0, round(float(sample["netout"]))),
                    "sampled_at": sampled_at, "source": "Proxmox RRD · promedio de 1 min"}
        except (URLError, OSError, TimeoutError, TypeError, ValueError):
            return None

    @staticmethod
    def unique_storage(storage):
        """Un almacén compartido (NFS de TrueNAS…) aparece una vez por nodo: se cuenta una sola vez."""
        unique = {}
        for st in storage:
            unique.setdefault(st["storage"] if st.get("shared") else f"{st['node']}/{st['storage']}", st)
        return list(unique.values())

    @staticmethod
    def _ip_values(data):
        found = set()
        def visit(value):
            if isinstance(value, dict):
                for key, child in value.items():
                    if key == "ip-address" and isinstance(child, str):
                        candidate = child.split("/", 1)[0]
                        if LAN_IP.fullmatch(candidate):
                            found.add(candidate)
                    visit(child)
            elif isinstance(value, list):
                for child in value:
                    visit(child)
        visit(data)
        return sorted(found)

    def _guest_ips(self, base, token, guest):
        headers = {"Authorization": f"PVEAPIToken={token}"}
        root = f"{base.rstrip('/')}/api2/json/nodes/{guest['node']}/{guest['type']}/{guest['vmid']}"
        routes = [f"{root}/interfaces"] if guest["type"] == "lxc" else [f"{root}/agent/network-get-interfaces"]
        for route in routes:
            try:
                code, data, _ = http_json(route, headers, False, timeout=3)
                if code == 200:
                    ips = self._ip_values(data)
                    if ips:
                        return ips
            except (URLError, OSError, TimeoutError):
                pass
        try:
            code, data, _ = http_json(f"{root}/config", headers, False, timeout=3)
            if code == 200:
                config = (data or {}).get("data") or {}
                values = []
                if guest["type"] == "lxc" and config.get("ip"):
                    values.extend(re.findall(r"\d{1,3}(?:\.\d{1,3}){3}", config["ip"]))
                for key, value in config.items():
                    if key.startswith("ipconfig") and isinstance(value, str):
                        values.extend(re.findall(r"(?:^|,)ip=([^,/]+)", value))
                values = sorted({v for v in values if LAN_IP.fullmatch(v)})
                if values or guest.get("status") != "running":
                    return values
                # Sin agente ni IP fija: por la MAC de su tarjeta de red en la tabla ARP.
                macs = [m for key, value in config.items() if re.fullmatch(r"net\d+", key) and isinstance(value, str)
                        for m in re.findall(r"([0-9A-Fa-f]{2}(?::[0-9A-Fa-f]{2}){5})", value)]
                return sorted(set(arp_lookup(macs).values())) if macs else []
        except (URLError, OSError, TimeoutError):
            pass
        return []

    def fetch(self, cfg):
        base, token = require(cfg, "url", "token")
        code, data, ms = http_json(f"{base.rstrip('/')}/api2/json/cluster/resources",
                                   {"Authorization": f"PVEAPIToken={token}"}, cfg.get("verify_tls", True) is not False)
        if code != 200 or not isinstance(data, dict):
            raise IntegrationError(auth_message(code), "El token va como usuario@realm!nombre=secreto, con rol PVEAuditor en /.")
        rows = data.get("data") or []
        if not rows:
            raise IntegrationError("El token no ve ningún recurso",
                                   "Con privsep el token necesita su propio permiso: pveum acl modify / --tokens 'panel@pve!lectura' --roles PVEAuditor")
        nodes, guests, storage = [], [], []
        node_ips = cfg.get("nodes") if isinstance(cfg.get("nodes"), dict) else {}
        for r in rows:
            t = r.get("type")
            if t == "node":
                nodes.append({k: r.get(k) for k in ("node", "status", "cpu", "maxcpu", "mem", "maxmem", "disk", "maxdisk", "uptime")} | {
                    "ip": node_ips.get(r.get("node")), "network": self._resource_network(f"node/{r.get('node')}", r, r.get("status") == "online")})
            elif t in ("qemu", "lxc") and not r.get("template"):
                guests.append({k: r.get(k) for k in ("vmid", "name", "node", "status", "cpu", "maxcpu", "mem", "maxmem", "uptime", "tags")} | {
                    "type": t, "network": self._resource_network(f"guest/{r.get('node')}/{r.get('vmid')}", r, r.get("status") == "running")})
            elif t == "storage" and r.get("status") == "available":
                storage.append({k: r.get(k) for k in ("storage", "node", "disk", "maxdisk", "shared", "plugintype")})
        # Proxmox RRD entrega promedios por minuto; consultarlo en cada sondeo (15 s)
        # repetía las mismas respuestas cuatro veces y abría decenas de conexiones.
        rrd_targets = {}
        for node in nodes:
            if node.get("status") == "online" and not node.get("network"):
                rrd_targets[f"nodes/{node['node']}"] = node
        for guest in guests:
            if guest.get("status") == "running" and not guest.get("network"):
                rrd_targets[f"nodes/{guest['node']}/{guest['type']}/{guest['vmid']}"] = guest
        active_rrd = set(rrd_targets)
        self.rrd_network_cache = {key: value for key, value in self.rrd_network_cache.items() if key in active_rrd}
        now_mono = time.monotonic()
        if rrd_targets and now_mono - self.rrd_network_refreshed_at >= PROXMOX_RRD_INTERVAL:
            targets = list(rrd_targets)
            with ThreadPoolExecutor(max_workers=min(4, len(targets))) as pool:
                readings = pool.map(lambda path: (path, self._rrd_network(base, token, path,
                    cfg.get("verify_tls", True) is not False)), targets)
                self.rrd_network_cache.update(readings)
            self.rrd_network_refreshed_at = now_mono
        for path, item in rrd_targets.items():
            item["network"] = self.rrd_network_cache.get(path)
        storage = self.unique_storage(storage)
        guests.sort(key=lambda g: (g["status"] != "running", g.get("vmid") or 0))
        nodes.sort(key=lambda n: n.get("node") or "")
        # Todas cada 2 min; las encendidas sin IP, las recién arrancadas (< 5 min) y las que
        # cambiaron de estado, en cada vuelta (15 s): tras reiniciar una VM su IP vuelve enseguida.
        full = time.time() - self.ips_refreshed_at >= 120
        ref = lambda g: f"{g['node']}/{g['vmid']}"
        now_wall = time.time()
        active_guests = {ref(g) for g in guests}
        self.guest_ips = {key: value for key, value in self.guest_ips.items() if key in active_guests}
        self.guest_status = {key: value for key, value in self.guest_status.items() if key in active_guests}
        self.guest_ip_attempts = {key: value for key, value in self.guest_ip_attempts.items() if key in active_guests}
        active_counters = {f"node/{node.get('node')}" for node in nodes}
        active_counters.update(f"guest/{guest.get('node')}/{guest.get('vmid')}" for guest in guests)
        self.net_counters = {key: value for key, value in self.net_counters.items() if key in active_counters}
        pending = []
        for guest in guests:
            key = ref(guest)
            if full:
                pending.append(guest)
                continue
            if guest["status"] != "running":
                continue
            quick_retry = (guest.get("uptime") or 0) < 300 or self.guest_status.get(key) != "running"
            min_interval = 15 if quick_retry else 120
            if now_wall - self.guest_ip_attempts.get(key, 0) >= min_interval:
                if quick_retry or not self.guest_ips.get(key):
                    pending.append(guest)
        if pending:
            for guest in pending:
                self.guest_ip_attempts[ref(guest)] = now_wall
            with ThreadPoolExecutor(max_workers=min(4, len(pending))) as pool:
                values = list(pool.map(lambda g: (ref(g), self._guest_ips(base, token, g)), pending))
            for key, ips in values:
                if ips:   # sin respuesta (VM apagada, agente arrancando): se conserva la última conocida
                    self.guest_ips[key] = ips
            if full:
                self.ips_refreshed_at = time.time()
        for guest in guests:
            guest["ips"] = self.guest_ips.get(ref(guest), [])
        for g in guests:  # eventos de arranque / parada
            ref = f"{g['node']}/{g['vmid']}"
            before = self.guest_status.get(ref)
            if before and before != g["status"]:
                record_event("proxmox", ref, f"{g['vmid']} · {g.get('name') or ''}", before, g["status"],
                             "ok" if g["status"] == "running" else "warn")
            self.guest_status[ref] = g["status"]
        backups = []
        for node in nodes:  # el endpoint de tareas es por nodo; el clúster puede incluir lab01 y sunny
            try:
                q = urlencode({"typefilter": "vzdump", "limit": 50})
                task_code, task_data, _ = http_json(f"{base.rstrip('/')}/api2/json/nodes/{node['node']}/tasks?{q}",
                    {"Authorization": f"PVEAPIToken={token}"}, cfg.get("verify_tls", True) is not False)
                if task_code == 200 and isinstance(task_data, dict):
                    for task in (task_data.get("data") or []):
                        backups.append({"node": node["node"], "upid": task.get("upid"), "type": task.get("type"),
                            "status": task.get("status") or ("running" if task.get("starttime") and not task.get("endtime") else "unknown"),
                            "starttime": task.get("starttime"), "endtime": task.get("endtime"), "user": task.get("user")})
            except (URLError, OSError, TimeoutError):
                continue
        backups.sort(key=lambda item: item.get("starttime") or 0, reverse=True)
        latest_backup = backups[0] if backups else None
        if latest_backup and latest_backup.get("upid") != self.last_backup_id:
            self.last_backup_id = latest_backup.get("upid")
            if latest_backup.get("status") != "running":
                level = "ok" if latest_backup.get("status") == "OK" else "error"
                record_event("backup", latest_backup["upid"], "Copia Proxmox", "en curso", latest_backup.get("status"), level,
                             f"Nodo {latest_backup['node']}")
        protected = sorted({int(v) for v in (cfg.get("protected") or []) if str(v).isdigit()})
        return {"latency": ms, "nodes": nodes, "guests": guests, "storage": storage,
                "protected": protected, "backups": backups, "latest_backup": latest_backup}

    def task_log(self, node, upid):
        """Lee el registro de una tarea vzdump que ya aparece en el sondeo del clúster."""
        data = self.snapshot().get("data") or {}
        task = next((x for x in data.get("backups", []) if x.get("node") == node and x.get("upid") == upid), None)
        if not task or task.get("type") != "vzdump":
            raise IntegrationError("La tarea de copia no aparece en el sondeo actual", "Actualiza Proxmox y vuelve a abrir el detalle.")
        cfg = read_config().get("proxmox", {})
        base, token = require(cfg, "url", "token")
        path = f"{base.rstrip('/')}/api2/json/nodes/{quote(node, safe='')}/tasks/{quote(upid, safe='')}/log?{urlencode({'start': 0, 'limit': 100})}"
        try:
            code, response, _ = http_json(path, {"Authorization": f"PVEAPIToken={token}"}, cfg.get("verify_tls", True) is not False, timeout=5)
        except (URLError, OSError, TimeoutError) as error:
            raise IntegrationError(f"No se pudo leer el registro de la copia: {error}") from error
        if code != 200 or not isinstance(response, dict):
            raise IntegrationError(f"Proxmox devolvió HTTP {code} al leer el registro")
        rows = response.get("data") or []
        return [str(row.get("t", "")) for row in rows if isinstance(row, dict) and row.get("t") is not None][-100:]


class OPNsense(Integration):
    key, interval = "opnsense", 5

    def __init__(self):
        super().__init__()
        self.previous = {}

    def settings(self):
        cfg = super().settings()
        if not cfg:
            return None
        key, missing_key = expand(cfg.get("key", ""))
        secret, missing_secret = expand(cfg.get("secret", ""))
        return cfg if key and secret and not missing_key and not missing_secret else None

    def fetch(self, cfg):
        key, secret = require(cfg, "key", "secret")
        base = str(cfg.get("url") or "https://192.168.1.1").rstrip("/")
        ca_file = str(cfg.get("ca_file") or "").strip() or None
        verify_tls = cfg.get("verify_tls", True) is not False
        auth = base64.b64encode(f"{key}:{secret}".encode()).decode()
        try:
            code, response, _ = http_json(f"{base}/api/diagnostics/traffic/interface",
                {"Authorization": f"Basic {auth}"}, verify_tls, timeout=5, ca_file=ca_file)
        except (URLError, OSError, TimeoutError, ssl.SSLError) as error:
            raise IntegrationError(f"No se pudo consultar OPNsense: {getattr(error, 'reason', error)}",
                "Compara la huella del certificado local y ejecuta deploy/lxc/confiar-certificado-opnsense.sh; no se omite la validación TLS.") from error
        if code in (401, 403):
            raise IntegrationError(f"OPNsense rechazó la API (HTTP {code})", "Comprueba que el usuario de la llave tenga permiso de solo lectura para Diagnostics → Traffic.")
        if code != 200 or not isinstance(response, dict):
            raise IntegrationError(f"OPNsense devolvió HTTP {code} o una respuesta no válida")
        now = time.monotonic()
        interfaces = response.get("interfaces") if isinstance(response.get("interfaces"), dict) else {}
        measured = []
        next_previous = {}
        for interface_id, item in interfaces.items():
            if not isinstance(item, dict):
                continue
            try:
                # El endpoint de sondeo normal devuelve contadores acumulados con
                # nombres descriptivos; el modo SSE usa inbytes/outbytes.
                rx = int(item.get("inbytes", item.get("bytes received")))
                tx = int(item.get("outbytes", item.get("bytes transmitted")))
            except (KeyError, TypeError, ValueError, OverflowError):
                continue
            previous = self.previous.get(interface_id)
            metric = {"id": str(interface_id), "name": str(item.get("name") or interface_id), "rx_rate": None, "tx_rate": None,
                      "source": "OPNsense API · contadores de interfaz"}
            if previous:
                elapsed = now - previous[0]
                if elapsed > 0 and rx >= previous[1] and tx >= previous[2]:
                    metric["rx_rate"] = round((rx - previous[1]) / elapsed)
                    metric["tx_rate"] = round((tx - previous[2]) / elapsed)
            next_previous[interface_id] = (now, rx, tx)
            measured.append(metric)
        self.previous = next_previous
        if not measured:
            raise IntegrationError("OPNsense no devolvió contadores de interfaces activas")
        return {"interfaces": measured, "sampled_at": response.get("time")}


class GitHub(Integration):
    key, interval = "github", 120

    def __init__(self):
        super().__init__()
        self.last_conclusion = {}

    def fetch(self, cfg):
        (token,) = require(cfg, "token")
        repos = [r for r in cfg.get("repos") or [] if isinstance(r, str) and "/" in r]
        if not repos:
            raise IntegrationError("No hay repositorios en config.json → github.repos")
        headers = {"Authorization": f"Bearer {token}", "Accept": "application/vnd.github+json",
                   "X-GitHub-Api-Version": "2022-11-28"}

        def one(repo):
            code, data, _ = http_json(f"https://api.github.com/repos/{repo}/actions/runs?per_page=30", headers)
            if code != 200 or not isinstance(data, dict):
                return {"repo": repo, "access": False, "error": auth_message(code), "workflows": []}
            latest = {}
            for run in data.get("workflow_runs") or []:
                latest.setdefault(run.get("workflow_id"), run)  # vienen del más reciente al más antiguo
            workflows = [{
                "id": run.get("workflow_id"), "name": run.get("name") or run.get("display_title"),
                "status": run.get("status"), "conclusion": run.get("conclusion"),
                "branch": run.get("head_branch"), "event": run.get("event"), "number": run.get("run_number"),
                "title": run.get("display_title"), "actor": (run.get("actor") or {}).get("login"),
                "started_at": run.get("run_started_at") or run.get("created_at"), "updated_at": run.get("updated_at"),
            } for run in latest.values()]
            return {"repo": repo, "access": True, "error": None, "workflows": workflows}

        with ThreadPoolExecutor(max_workers=min(8, len(repos))) as pool:
            result = list(pool.map(one, repos))
        for repo in result:  # eventos cuando un workflow cambia de resultado
            for wf in repo["workflows"]:
                if wf["status"] != "completed":
                    continue
                ref = f"{repo['repo']}#{wf['id']}"
                before = self.last_conclusion.get(ref)
                if before and before != wf["conclusion"]:
                    record_event("workflow", ref, f"{repo['repo'].split('/')[-1]} · {wf['name']}", before, wf["conclusion"],
                                 "ok" if wf["conclusion"] == "success" else "error" if wf["conclusion"] == "failure" else "warn")
                self.last_conclusion[ref] = wf["conclusion"]
        if not any(r["access"] for r in result):
            raise IntegrationError("El token no puede leer ningún repositorio",
                                   "Token de grano fino con acceso a esos repos: Actions (lectura) y Metadata (lectura).")
        return {"repos": result}


YOUTUBE_AVATAR = DATA_DIR / "youtube-avatar"


def image_type(data):
    """Tipo MIME por la firma del archivo (no por la extensión ni por lo que diga el servidor remoto)."""
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return None


class YouTube(Integration):
    # Mantén las métricas del canal frescas sin sondear en cada petición del navegador.
    # channels.list + playlistItems.list + videos.list son tres lecturas por ciclo.
    key, interval = "youtube", 60

    def __init__(self):
        super().__init__()
        self.avatar_url = None

    def cache_avatar(self, url):
        """Descarga el logo del canal una vez (y cuando cambie) a DATA_DIR. La pantalla lo pide a
        /api/youtube/avatar: el visor nunca carga imágenes de Internet."""
        host = urlsplit(url).hostname or ""
        if not url.startswith("https://") or not (host.endswith(".ggpht.com") or host.endswith(".googleusercontent.com")):
            return None
        if url != self.avatar_url or not YOUTUBE_AVATAR.exists():
            try:
                code, body, _ = http(url, timeout=8)
            except (URLError, OSError, TimeoutError):
                return None
            if code != 200 or not image_type(body) or len(body) > 500_000:
                return None
            DATA_DIR.mkdir(parents=True, exist_ok=True)
            YOUTUBE_AVATAR.write_bytes(body)
            self.avatar_url = url
        return "/api/youtube/avatar?v=" + hashlib.sha256(url.encode()).hexdigest()[:10]

    def fetch(self, cfg):
        (key,) = require(cfg, "api_key")
        channel = str(cfg.get("channel") or "").strip()
        if not channel:
            raise IntegrationError("Falta «channel» en config.json (ID UC… o @usuario)")
        api = "https://www.googleapis.com/youtube/v3"
        selector = {"forHandle": channel} if channel.startswith("@") else {"id": channel}
        code, data, _ = http_json(f"{api}/channels?{urlencode({'part': 'snippet,statistics,contentDetails', 'key': key, **selector})}")
        if code != 200:
            upstream = (data or {}).get("error", {}) if isinstance(data, dict) else {}
            reasons = [str(item.get("reason")) for item in upstream.get("errors", [])
                       if isinstance(item, dict) and item.get("reason")]
            message = str(upstream.get("message") or auth_message(code))
            reason = ", ".join(reasons)
            summary = f"Google API {code}" + (f" · {reason}" if reason else "") + f": {message}"
            raise IntegrationError(summary, "Revisa que YouTube Data API v3 esté habilitada y que las restricciones de la clave permitan llamadas desde este LXC.")
        items = (data or {}).get("items") or []
        if not items:
            raise IntegrationError(f"No se encontró el canal {channel}")
        ch = items[0]
        stats = ch.get("statistics", {})
        uploads = ch.get("contentDetails", {}).get("relatedPlaylists", {}).get("uploads")
        videos = []
        if uploads:
            _, pl, _ = http_json(f"{api}/playlistItems?{urlencode({'part': 'contentDetails', 'maxResults': 6, 'playlistId': uploads, 'key': key})}")
            ids = [i["contentDetails"]["videoId"] for i in (pl or {}).get("items", []) if i.get("contentDetails")]
            if ids:
                _, vd, _ = http_json(f"{api}/videos?{urlencode({'part': 'snippet,statistics', 'id': ','.join(ids), 'key': key})}")
                for v in (vd or {}).get("items", []):
                    s = v.get("statistics", {})
                    videos.append({"id": v["id"], "title": v["snippet"].get("title"), "published_at": v["snippet"].get("publishedAt"),
                                   "views": int(s.get("viewCount", 0)), "likes": int(s.get("likeCount", 0)),
                                   "comments": int(s.get("commentCount", 0))})
                videos.sort(key=lambda v: v["published_at"] or "", reverse=True)
        # Comentarios de todo el canal, más recientes primero (1 unidad de cuota). «Nuevos» = últimas 24 h.
        comments = []
        try:
            ccode, cd, _ = http_json(f"{api}/commentThreads?{urlencode({'part': 'snippet', 'allThreadsRelatedToChannelId': ch.get('id', ''), 'order': 'time', 'maxResults': 20, 'textFormat': 'plainText', 'key': key})}")
            for item in (cd or {}).get("items", []) if ccode == 200 else []:
                top = item.get("snippet", {}).get("topLevelComment", {}).get("snippet", {})
                titles = {v["id"]: v["title"] for v in videos}
                comments.append({"author": top.get("authorDisplayName"), "text": (top.get("textDisplay") or "")[:280],
                                 "published_at": top.get("publishedAt"), "video": titles.get(item.get("snippet", {}).get("videoId"), "")})
        except (URLError, OSError, TimeoutError):
            pass
        day_ago = datetime.now(timezone.utc).timestamp() - 86400
        fresh = sum(1 for c in comments if c["published_at"] and datetime.fromisoformat(c["published_at"].replace("Z", "+00:00")).timestamp() >= day_ago)
        thumbs = ch.get("snippet", {}).get("thumbnails", {})
        thumb = next((thumbs[k]["url"] for k in ("high", "medium", "default") if isinstance(thumbs.get(k), dict) and thumbs[k].get("url")), "")
        return {"title": ch.get("snippet", {}).get("title"), "handle": ch.get("snippet", {}).get("customUrl"),
                "avatar": self.cache_avatar(thumb) if thumb else None, "comments": comments[:8], "new_comments": fresh,
                "subscribers": int(stats.get("subscriberCount", 0)), "views": int(stats.get("viewCount", 0)),
                "videos": int(stats.get("videoCount", 0)), "latest": videos}


SAMPLER = SystemSampler()
CHECKS = CheckMonitor()
INTERNET = InternetMonitor()
class BlogIndexParser(HTMLParser):
    """Recoge rutas de artículos del blog desde el HTML local de palen.dev."""
    def __init__(self):
        super().__init__()
        self.paths = []

    def handle_starttag(self, tag, attrs):
        if tag != "a":
            return
        href = dict(attrs).get("href", "")
        if href.startswith("/blog/") and href.rstrip("/") != "/blog":
            path = href.split("?", 1)[0].split("#", 1)[0]
            if path not in self.paths:
                self.paths.append(path)


class BlogTitleParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.in_h1 = False
        self.parts = []

    def handle_starttag(self, tag, attrs):
        if tag == "h1":
            self.in_h1 = True

    def handle_endtag(self, tag):
        if tag == "h1":
            self.in_h1 = False

    def handle_data(self, data):
        if self.in_h1:
            self.parts.append(data.strip())


def rss_summary(item, limit=420):
    """Entradilla de un <item> del RSS en texto plano: description o, si falta, content:encoded.
    Sin HTML, sin espacios de más y cortada en una frase completa si es larga (Yayen la lee en voz alta)."""
    raw = item.findtext("description") or item.findtext("{http://purl.org/rss/1.0/modules/content/}encoded") or ""
    text = re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", raw))).strip()
    if len(text) <= limit:
        return text
    cut = text[:limit]
    end = max(cut.rfind(". "), cut.rfind("? "), cut.rfind("! "))
    return cut[:end + 1] if end > limit * 0.4 else cut.rsplit(" ", 1)[0] + "…"


class PalenDev(Integration):
    """palen.dev: noticias del RSS (público, por la IP local de la VM) y, con token, el estado del CMS
    (borradores, newsletter, cola de correo) en /api/panel/estado."""
    key, interval = "palendev", 120

    def fetch(self, cfg):
        import xml.etree.ElementTree as ET
        from email.utils import parsedate_to_datetime
        (base,) = require(cfg, "url")
        base, host = base.rstrip("/"), str(cfg.get("host") or "palen.dev")
        code, body, ms = http(f"{base}/rss.xml", {"Host": host}, cfg.get("verify_tls", True) is not False, timeout=8)
        if code != 200:
            raise IntegrationError(f"rss.xml respondió {auth_message(code)}", "Revisa que la VM palen sirva /rss.xml (se genera al compilar la web).")
        posts = []
        try:
            for item in ET.fromstring(body).iter("item"):
                try:
                    ts = parsedate_to_datetime(item.findtext("pubDate") or "").timestamp()
                except (TypeError, ValueError):
                    ts = None
                link = item.findtext("link") or ""
                posts.append({"title": (item.findtext("title") or "").strip(), "ts": ts, "category": item.findtext("category") or "",
                              "type": "blog" if "/blog/" in link else "news", "path": urlsplit(link).path or None,
                              "summary": rss_summary(item)})
        except ET.ParseError as error:
            raise IntegrationError(f"rss.xml no es XML válido: {error}")
        posts.sort(key=lambda p: p["ts"] or 0, reverse=True)
        blog_posts = []
        try:
            bcode, blog_html, _ = http(f"{base}/blog/", {"Host": host}, cfg.get("verify_tls", True) is not False, timeout=8)
            if bcode == 200:
                listing = BlogIndexParser()
                listing.feed(blog_html.decode("utf-8", "replace"))
                for path in listing.paths[:2]:
                    pcode, article_html, _ = http(f"{base}{path}", {"Host": host}, cfg.get("verify_tls", True) is not False, timeout=8)
                    if pcode != 200:
                        continue
                    title = BlogTitleParser()
                    title.feed(article_html.decode("utf-8", "replace"))
                    label = " ".join(part for part in title.parts if part).strip()
                    if label:
                        blog_posts.append({"title": label, "ts": None, "category": "Blog", "type": "blog", "path": path})
        except (URLError, OSError, TimeoutError):
            blog_posts = []
        cms, cms_error = None, None
        token, missing = expand(cfg.get("token", ""))
        if missing or not token:
            cms_error = "Falta PALENDEV_PANEL_TOKEN en secrets.env" if missing else "Sin token del CMS"
        else:
            try:
                ccode, data, _ = http_json(f"{base}/api/panel/estado", {"Host": host, "X-Panel-Token": token},
                                           cfg.get("verify_tls", True) is not False, timeout=8)
                if ccode == 200 and isinstance(data, dict):
                    cms, cms_error = data, None
                elif ccode == 404:
                    cms, cms_error = None, "CMS: endpoint apagado; configura PANEL_TOKEN en el CMS"
                else:
                    cms, cms_error = None, f"CMS: {auth_message(ccode)}"
            except (URLError, OSError, TimeoutError) as error:
                cms_error = f"CMS sin conexión: {getattr(error, 'reason', error)}"
        last = lambda kind: next((p["ts"] for p in posts if p["type"] == kind and p["ts"]), None)
        # Noticias publicadas por día en la última semana (hora de RD), de todo el RSS: llena la tarjeta «Al día».
        rd = timezone(timedelta(hours=-4))
        today = datetime.now(rd).date()
        days = [today - timedelta(days=i) for i in range(6, -1, -1)]
        per_day = {d: 0 for d in days}
        for p in posts:
            if p["type"] != "blog" and p["ts"]:
                d = datetime.fromtimestamp(p["ts"], rd).date()
                if d in per_day:
                    per_day[d] += 1
        news_posts = [p for p in posts if p["type"] != "blog"]
        visible_posts = news_posts[:4] + blog_posts
        visible_posts.sort(key=lambda p: p["ts"] or 0, reverse=True)
        return {"latency": ms, "posts": visible_posts[:8], "blog_posts": blog_posts, "count": len(posts), "last_news": last("news"), "last_blog": last("blog"),
                "por_dia": [{"fecha": d.isoformat(), "n": per_day[d]} for d in days],
                "stale_hours": int(cfg.get("stale_hours", 24)), "cms": cms, "cms_error": cms_error}


DAY = 86400


def meta_time(value):
    """Fecha de la Graph API de Meta («2026-10-10T01:10:00+0000») → epoch; None si no se entiende."""
    try:
        return datetime.strptime(str(value), "%Y-%m-%dT%H:%M:%S%z").timestamp()
    except ValueError:
        return None


def meta_error(data, code):
    err = (data or {}).get("error", {}) if isinstance(data, dict) else {}
    if err.get("code") == 190:
        return "Token de Instagram caducado o inválido (código 190)"
    if err.get("code") in (10, 200) or code == 403:
        return f"Al token le falta un permiso: {err.get('message') or 'sin detalle'}"
    return f"Meta API {code}: {err.get('message') or auth_message(code)}"


def instagram_stats(token, handle="", user_id="", api=None, now=None):
    """Seguidores, comentarios de las últimas 24 h (en las 5 publicaciones más recientes) y
    conversaciones de DM con actividad en las últimas 24 h. Acepta los dos tipos de token de Meta:
    · «Instagram con inicio de sesión de Instagram» (empieza por IG…) → graph.instagram.com
    · «Instagram con inicio de sesión de Facebook» (EAA…) → graph.facebook.com, vía la página ligada.
    Devuelve también los permisos que faltan, para explicarlo en la tarjeta."""
    now = now or time.time()
    ig_login = token.startswith("IG")
    api = (api or ("https://graph.instagram.com/v21.0" if ig_login else "https://graph.facebook.com/v21.0")).rstrip("/")
    def q(path, tok=token, **params):
        return http_json(f"{api}/{path}?{urlencode({**params, 'access_token': tok})}", timeout=10)
    page_id, page_token, target = None, token, "me"
    if not ig_login:
        # El token de Facebook ve las páginas; cada página puede tener una cuenta de Instagram ligada.
        code, pages, _ = q("me/accounts", fields="id,access_token,instagram_business_account{id,username}", limit=50)
        if code != 200:
            raise IntegrationError(meta_error(pages, code))
        wanted = handle.lstrip("@").lower()
        for page in (pages or {}).get("data", []):
            ig = page.get("instagram_business_account") or {}
            if (user_id and ig.get("id") == str(user_id)) or (wanted and str(ig.get("username", "")).lower() == wanted):
                page_id, page_token, target = page.get("id"), page.get("access_token") or token, ig["id"]
                break
        else:
            raise IntegrationError(f"El token no ve {handle or user_id}: la cuenta debe ser profesional y estar ligada a una página de Facebook")
    code, me, _ = q(target, page_token, fields="username,followers_count,media_count")
    if code != 200:
        raise IntegrationError(meta_error(me, code))
    new_comments, comments_ok = 0, True
    code, media, _ = q(f"{target}/media", page_token, fields="id,timestamp,comments_count", limit=5)
    if code == 200:
        for m in (media or {}).get("data", []):
            if not m.get("comments_count"):
                continue
            ccode, cm, _ = q(f"{m['id']}/comments", page_token, fields="timestamp", limit=50)
            if ccode != 200:
                comments_ok = False
                break
            new_comments += sum(1 for c in (cm or {}).get("data", []) if (meta_time(c.get("timestamp")) or 0) >= now - DAY)
    else:
        comments_ok = False
    new_messages = None
    conv_path = "me/conversations" if ig_login else (f"{page_id}/conversations" if page_id else None)
    if conv_path:
        dcode, conv, _ = q(conv_path, page_token, platform="instagram", fields="updated_time", limit=25)
        if dcode == 200:
            new_messages = sum(1 for c in (conv or {}).get("data", []) if (meta_time(c.get("updated_time")) or 0) >= now - DAY)
    missing = ([] if comments_ok else ["comentarios"]) + ([] if new_messages is not None else ["mensajes"])
    return {"followers": me.get("followers_count"), "handle": "@" + me["username"] if me.get("username") else handle,
            "new_comments": new_comments if comments_ok else None, "new_messages": new_messages,
            "posts": me.get("media_count"), "note": f"El token no da acceso a {' ni '.join(missing)}" if missing else ""}


TIKTOK_API = "https://open.tiktokapis.com/v2"


def tiktok_token_file(acc_id):
    return DATA_DIR / f"tiktok-{re.sub(r'[^a-z0-9_-]', '', acc_id.lower())}.json"


def http_form(url, form, headers=None, timeout=10):
    """POST application/x-www-form-urlencoded → (código, json)."""
    req = Request(url, data=urlencode(form).encode(), headers={"User-Agent": USER_AGENT,
                  "Content-Type": "application/x-www-form-urlencoded", **(headers or {})}, method="POST")
    try:
        with opener(True).open(req, timeout=timeout) as response:
            code, body = response.status, response.read(256 * 1024)
    except HTTPError as error:
        code, body = error.code, error.read(64 * 1024) if error.fp else b""
    try:
        return code, json.loads(body or b"null")
    except ValueError:
        return code, None


def save_private(path, data):
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data))
    os.chmod(tmp, 0o600)
    tmp.replace(path)


def tiktok_stats(acc_id, client_key, client_secret, now=None):
    """Seguidores y comentarios de TikTok (Display API). La API no da los comentarios uno a uno ni los DM:
    «comentarios» = la suma de comentarios de los 10 últimos vídeos (acumulado, lo único que da TikTok).
    El token dura 24 h y se renueva solo con el refresh token (365 días),
    guardado en DATA_DIR/tiktok-<cuenta>.json por tools/redes.py."""
    now = now or time.time()
    path = tiktok_token_file(acc_id)
    try:
        saved = json.loads(path.read_text())
    except (OSError, ValueError):
        raise IntegrationError("Falta autorizar TikTok: corre tools/redes.py tiktok-url en el CT (docs/REDES.md)")
    if now >= saved.get("expires_at", 0) - 300:
        code, tok = http_form(f"{TIKTOK_API}/oauth/token/", {"client_key": client_key, "client_secret": client_secret,
                              "grant_type": "refresh_token", "refresh_token": saved.get("refresh_token", "")})
        if code != 200 or not (tok or {}).get("access_token"):
            raise IntegrationError(f"TikTok no renovó el token ({(tok or {}).get('error_description') or auth_message(code)}): vuelve a autorizar")
        saved.update(access_token=tok["access_token"], refresh_token=tok.get("refresh_token", saved.get("refresh_token")),
                     expires_at=now + int(tok.get("expires_in", 86400)))
        save_private(path, saved)
    auth = {"Authorization": f"Bearer {saved['access_token']}"}
    code, info, _ = http_json(f"{TIKTOK_API}/user/info/?fields=display_name,username,follower_count,likes_count,video_count", auth)
    if code != 200:
        raise IntegrationError(f"TikTok {code}: {((info or {}).get('error') or {}).get('message') or auth_message(code)}")
    user = (info or {}).get("data", {}).get("user", {})
    comments = None
    req = Request(f"{TIKTOK_API}/video/list/?fields=id,comment_count", data=json.dumps({"max_count": 10}).encode(),
                  headers={"User-Agent": USER_AGENT, "Content-Type": "application/json", **auth}, method="POST")
    try:
        with opener(True).open(req, timeout=10) as response:
            videos = json.loads(response.read(256 * 1024) or b"null") or {}
        comments = sum(int(v.get("comment_count") or 0) for v in videos.get("data", {}).get("videos", []))
    except (HTTPError, URLError, OSError, TimeoutError, ValueError):
        pass
    return {"followers": user.get("follower_count"), "handle": "@" + user["username"] if user.get("username") else None,
            "new_comments": comments, "new_messages": None, "likes": user.get("likes_count"),
            "note": "" if comments is not None else "No se pudieron leer los comentarios esta vez"}


class Social(Integration):
    """Cuentas de la pestaña Redes (config "social.accounts"): Instagram (Graph API de Meta) y TikTok
    (Display API). Sin token sale «Sin conectar» con lo que falta; nunca se inventan cifras."""
    key, interval = "social", 300
    NETWORKS = {"instagram": "Instagram", "tiktok": "TikTok"}
    NEEDS = {"instagram": "token de Instagram en secrets.env (docs/REDES.md)",
             "tiktok": "app de TikTok for Developers autorizada (docs/REDES.md)"}

    @staticmethod
    def instagram_token(acc_id, token):
        """Los tokens IG… de larga duración caducan a los 60 días: cada 7 se renuevan solos y el nuevo se
        guarda en DATA_DIR (secrets.env no se toca). Si cambias el token en secrets.env, manda el nuevo."""
        if not token.startswith("IG"):
            return token   # token de Facebook: el de página que da me/accounts no caduca
        path = DATA_DIR / f"instagram-{re.sub(r'[^a-z0-9_-]', '', acc_id.lower())}.json"
        source = hashlib.sha256(token.encode()).hexdigest()
        try:
            saved = json.loads(path.read_text())
        except (OSError, ValueError):
            saved = {}
        if saved.get("source") != source:
            saved = {"source": source, "token": token, "refreshed_at": 0}
        if time.time() - saved.get("refreshed_at", 0) > 7 * DAY:
            try:
                code, data, _ = http_json("https://graph.instagram.com/refresh_access_token?" + urlencode(
                    {"grant_type": "ig_refresh_token", "access_token": saved["token"]}), timeout=10)
                if code == 200 and (data or {}).get("access_token"):
                    saved.update(token=data["access_token"], refreshed_at=time.time())
                    save_private(path, saved)
            except (URLError, OSError, TimeoutError):
                pass
        return saved["token"]

    def read(self, acc):
        net = acc["network"]
        if net == "instagram":
            token, missing = expand(acc.get("token", ""))
            if missing or not token:
                raise IntegrationError(f"Sin conectar · falta {', '.join(missing) or 'token'} en secrets.env")
            return instagram_stats(self.instagram_token(acc["id"], token), acc.get("handle", ""), str(acc.get("ig_user_id") or ""))
        key, missing = expand(acc.get("client_key", ""))
        secret, missing2 = expand(acc.get("client_secret", ""))
        if missing + missing2 or not key or not secret:
            raise IntegrationError(f"Sin conectar · falta {', '.join(missing + missing2) or 'client_key/client_secret'} en secrets.env")
        return tiktok_stats(str(acc.get("id")), key, secret)

    def fetch(self, cfg):
        accounts = []
        for i, acc in enumerate(cfg.get("accounts") or []):
            if not isinstance(acc, dict) or acc.get("network") not in self.NETWORKS:
                continue
            net = acc["network"]
            pending = bool(acc.get("pending"))   # la cuenta aún no existe: se muestra «Por crear»
            item = {"id": str(acc.get("id") or f"{net}-{i}"), "network": net, "network_name": self.NETWORKS[net],
                    "name": str(acc.get("name") or ""), "handle": str(acc.get("handle") or ""),
                    "connected": False, "followers": None, "new_comments": None, "new_messages": None,
                    "pending": pending, "error": "Cuenta por crear" if pending else None, "note": ""}
            if not pending:
                try:
                    stats = self.read({**acc, "id": item["id"]})
                    item.update({k: v for k, v in stats.items() if v is not None or k in ("new_comments", "new_messages")},
                                connected=True, updated_at=time.time())
                except IntegrationError as error:
                    item["error"] = str(error)
                except (URLError, OSError, TimeoutError) as error:
                    item["error"] = f"Sin conexión con {self.NETWORKS[net]}: {getattr(error, 'reason', error)}"
            accounts.append(item)
        return {"accounts": accounts}


HA_DOMINIOS = ("climate", "light", "switch", "fan", "input_boolean", "scene", "script", "camera")
HA_SERVICIOS = {   # qué se puede pedir a cada tipo de equipo; nada de cerraduras, alarmas ni persianas
    "light": {"on": "turn_on", "off": "turn_off", "toggle": "toggle"},
    "switch": {"on": "turn_on", "off": "turn_off", "toggle": "toggle"},
    "fan": {"on": "turn_on", "off": "turn_off", "toggle": "toggle"},
    "input_boolean": {"on": "turn_on", "off": "turn_off", "toggle": "toggle"},
    "scene": {"activar": "turn_on"},
    "script": {"activar": "turn_on"},
    # El aire (clima): encender/apagar es cambiar el modo (más fiable que climate.turn_on, que no todos
    # soportan) y la temperatura sube o baja de paso en paso, siempre dentro de su mínimo y máximo.
    "climate": {"on": "set_hvac_mode", "off": "set_hvac_mode", "toggle": "set_hvac_mode",
                "temp_mas": "set_temperature", "temp_menos": "set_temperature"},
    # Cámaras: solo se miran (GET /api/casa/camara), no se controlan.
}
CLIMA_PREFERIDOS = ("cool", "heat_cool", "auto", "dry", "fan_only", "heat")


def _num(value):
    return round(float(value), 1) if isinstance(value, (int, float)) and not isinstance(value, bool) else None


class HomeAssistant(Integration):
    """Home Assistant (T-77): estado de aires, luces, enchufes, ventiladores, escenas, scripts y cámaras por su
    API REST (GET /api/states con un token de larga duración). Solo esos tipos; lo que se ve y se controla en
    la pestaña Casa lo elige Jordan en la pantalla (ajuste haEntities)."""
    key, interval = "homeassistant", 10

    def fetch(self, cfg):
        base, token = require(cfg, "url", "token")
        code, body, ms = http(f"{base.rstrip('/')}/api/states", {"Authorization": f"Bearer {token}"},
                              cfg.get("verify_tls", True) is not False, timeout=10, limit=8 * 1024 * 1024)
        if code in (401, 403):
            raise IntegrationError(f"Home Assistant rechazó el token ({code})",
                                   "Crea un token de larga duración en HA → tu perfil → Seguridad y ponlo en HOMEASSISTANT_TOKEN.")
        try:
            states = json.loads(body or b"null")
        except ValueError:
            states = None
        if code != 200 or not isinstance(states, list):
            raise IntegrationError(f"Respuesta inesperada de Home Assistant ({auth_message(code)})")
        entities = []
        for st in states:
            entity = str(st.get("entity_id") or "") if isinstance(st, dict) else ""
            domain = entity.split(".", 1)[0]
            if domain not in HA_DOMINIOS or not HA_ENTITY.match(entity):
                continue
            attrs = st.get("attributes") or {}
            brightness = attrs.get("brightness")
            item = {"id": entity, "dominio": domain, "nombre": str(attrs.get("friendly_name") or entity)[:60],
                    "estado": str(st.get("state") or "unknown"),
                    "brillo": round(brightness / 255 * 100) if isinstance(brightness, (int, float)) else None}
            if domain == "climate":
                modes = [str(m) for m in attrs.get("hvac_modes") or [] if isinstance(m, str)][:10]
                item.update({"actual": _num(attrs.get("current_temperature")), "objetivo": _num(attrs.get("temperature")),
                             "min": _num(attrs.get("min_temp")) or 16, "max": _num(attrs.get("max_temp")) or 30,
                             "paso": _num(attrs.get("target_temp_step")) or 1, "modos": modes,
                             "accion": str(attrs.get("hvac_action") or "") or None})
            entities.append(item)
        entities.sort(key=lambda e: (HA_DOMINIOS.index(e["dominio"]), e["nombre"].lower()))
        return {"latency": ms, "entidades": entities[:400], "total": len(entities)}


def _ha_ready(entity, domains=None):
    """→ (cfg, entidad conocida, error, código). Solo equipos elegidos en la pestaña y presentes en el último sondeo."""
    ha = next((i for i in INTEGRATIONS if i.key == "homeassistant"), None)
    cfg = ha.settings() if ha else None
    if not cfg:
        return None, None, "Home Assistant está apagado en config.json", 409
    if entity not in (read_settings().get("haEntities") or []):
        return None, None, "Ese equipo no está elegido en la pestaña Casa", 403
    known = next((e for e in ((ha.snapshot().get("data") or {}).get("entidades") or []) if e["id"] == entity), None)
    if not known and domains == ("camera",) and entity.startswith("camera."):
        # Un sondeo fallido de HA no debe apagar las cámaras: basta con que esté elegida.
        known = {"id": entity, "dominio": "camera", "nombre": entity, "estado": "unknown"}
    if not known:
        return None, None, "Home Assistant no informa de ese equipo ahora mismo", 409
    if domains and known["dominio"] not in domains:
        return None, None, "Ese equipo no es de este tipo", 400
    return cfg, known, None, 200


def ha_action(entity, action):
    """Enciende/apaga/activa un equipo elegido en la pestaña Casa. Devuelve (mensaje, código HTTP)."""
    cfg, known, problem, code = _ha_ready(entity)
    if problem:
        return problem, code
    service = HA_SERVICIOS.get(known["dominio"], {}).get(action)
    if not service:
        return "Acción no permitida para ese equipo", 400
    payload, result = {"entity_id": entity}, action
    if known["dominio"] == "climate":
        if action in ("on", "off", "toggle"):
            turn_on = action == "on" or (action == "toggle" and known["estado"] == "off")
            mode = next((m for m in CLIMA_PREFERIDOS if m in known.get("modos", [])), None) if turn_on else "off"
            if not mode:
                return "Ese aire no informa de un modo para encenderlo", 409
            payload["hvac_mode"], result = mode, "on" if turn_on else "off"
        else:
            if known.get("objetivo") is None:
                return "Ese aire no tiene temperatura objetivo", 409
            step = known.get("paso") or 1
            target = known["objetivo"] + (step if action == "temp_mas" else -step)
            payload["temperature"] = max(known.get("min") or 16, min(known.get("max") or 30, round(target, 1)))
            result = f"{payload['temperature']:g} °C"
    elif action == "toggle":
        result = "off" if known["estado"] == "on" else "on"   # en Actividad se anota el resultado, no la orden
    try:
        base, token = require(cfg, "url", "token")
        status, _, _ = http(f"{base.rstrip('/')}/api/services/{known['dominio']}/{service}",
                            {"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
                            cfg.get("verify_tls", True) is not False, timeout=10, method="POST", data=json.dumps(payload).encode())
    except IntegrationError as error:
        return str(error), 409
    except (URLError, OSError, TimeoutError) as error:
        return f"Home Assistant no responde: {getattr(error, 'reason', error)}", 502
    if status not in (200, 201):
        return f"Home Assistant respondió {auth_message(status)}", 502
    record_event("accion", entity, known["nombre"], known["estado"], result, "ok", "Home Assistant")
    next(i for i in INTEGRATIONS if i.key == "homeassistant").wake.set()   # que el estado nuevo llegue enseguida
    return f"{known['nombre']}: listo", 200


CAMARA_CACHE = {}           # entity → (instante, tipo, bytes): la última imagen buena de cada cámara
CAMARA_LOCK = threading.Lock()
CAMARA_EN_CURSO = {}        # entity → Event: una sola petición a HA por cámara aunque miren la mini PC y el iPad
CAMARA_FRESCA = 1.5         # s: dentro de este margen se reutiliza la última imagen
CAMARA_VIEJA = 60           # s: si HA falla, se sigue sirviendo la última imagen hasta este límite


def ha_camera(entity):
    """Imagen actual de una cámara elegida de Home Assistant (/api/camera_proxy). → (bytes, tipo, error, código, edad)."""
    cfg, known, problem, code = _ha_ready(entity, ("camera",))
    if problem:
        return None, None, problem, code, None

    def traer():
        base, token = require(cfg, "url", "token")
        req = Request(f"{base.rstrip('/')}/api/camera_proxy/{entity}", headers={"User-Agent": USER_AGENT, "Authorization": f"Bearer {token}"})
        with opener(cfg.get("verify_tls", True) is not False).open(req, timeout=8) as response:
            return response.headers.get("Content-Type", "image/jpeg"), response.read(4 * 1024 * 1024)
    return _camara(entity, traer, "Home Assistant")


# ---------------- Cámaras directas (T-92) ----------------
# Sin pasar por Home Assistant: el panel pide la foto a la cámara (o a go2rtc para las que solo dan RTSP).
# En config.json: "camaras": [{"id": "rack", "nombre": "Rack", "url": "http://192.168.1.x/…", "usuario": "${CAM_USER}",
# "clave": "${CAM_PASSWORD}"}]. La URL y la clave nunca salen del CT: la pantalla solo ve id y nombre.
CAMARA_ID = re.compile(r"^[a-z0-9_-]{1,32}$")


def camaras_directas():
    """→ {"camara.<id>": {nombre, url, usuario, clave, verify_tls}} de config.json (las mal escritas se ignoran)."""
    out = {}
    for c in read_config().get("camaras") or []:
        if not isinstance(c, dict) or not CAMARA_ID.match(str(c.get("id", ""))) or not c.get("url"):
            continue
        url = expand(c["url"])[0]
        if not url.startswith(("http://", "https://")):
            continue
        out[f"camara.{c['id']}"] = {"nombre": str(c.get("nombre") or c["id"])[:60], "url": url,
                                    "usuario": expand(c.get("usuario", ""))[0], "clave": expand(c.get("clave", ""))[0],
                                    "verify_tls": c.get("verify_tls", True) is not False}
    return out


def camara_directa(cid):
    cam = camaras_directas().get(cid)
    if not cam:
        return None, None, "Esa cámara no está en config.json", 404, None

    def traer():
        parts = urlsplit(cam["url"])
        usuario, clave = cam["usuario"] or unquote(parts.username or ""), cam["clave"] or unquote(parts.password or "")
        url = parts._replace(netloc=parts.hostname + (f":{parts.port}" if parts.port else "")).geturl()
        handlers = [NoRedirect(), HTTPSHandler(context=ssl.create_default_context() if cam["verify_tls"] else ssl._create_unverified_context())]
        if usuario:   # la mayoría pide Digest (Hikvision, Dahua); las sencillas, Basic
            claves = HTTPPasswordMgrWithDefaultRealm()
            claves.add_password(None, url, usuario, clave)
            handlers += [HTTPDigestAuthHandler(claves), HTTPBasicAuthHandler(claves)]
        with build_opener(*handlers).open(Request(url, headers={"User-Agent": USER_AGENT}), timeout=6) as response:
            return response.headers.get("Content-Type", ""), response.read(4 * 1024 * 1024)
    return _camara(cid, traer, "La cámara")


def _camara(key, traer, quien):
    """Una sola petición en curso por cámara aunque miren varias pantallas; si falla, la última imagen buena.

    Las cámaras (y Home Assistant con RTSP/ONVIF/nube) a veces tardan o fallan una petición suelta: así en la
    pantalla no parpadean. → (bytes, tipo, error, código, edad en s)."""
    with CAMARA_LOCK:
        cached = CAMARA_CACHE.get(key)
        if cached and time.monotonic() - cached[0] < CAMARA_FRESCA:
            return cached[2], cached[1], None, 200, 0
        waiting = CAMARA_EN_CURSO.get(key)
        leader = waiting is None
        if leader:
            waiting = CAMARA_EN_CURSO[key] = threading.Event()
    if not leader:
        done = waiting.wait(10)
        return _camara_vieja(key, "La cámara no responde" if done else "La cámara está tardando en responder", 502 if done else 504)
    try:
        problem = None
        try:
            kind, data = traer()
            kind = kind.split(";")[0].strip().lower()
            if data[:3] == b"\xff\xd8\xff":
                kind = "image/jpeg"   # hay cámaras que dicen «image/jpg» u «octet-stream»
        except IntegrationError as error:
            return None, None, str(error), 409, None
        except HTTPError as error:
            error.close()
            problem, code = f"{quien} respondió {auth_message(error.code)}", 502
        except (URLError, OSError, TimeoutError, ValueError) as error:
            problem, code = f"La cámara no responde: {getattr(error, 'reason', error)}", 502
        if not problem and kind not in ("image/jpeg", "image/png", "image/webp"):
            problem, code = "La cámara no devolvió una imagen", 502
        if problem:
            return _camara_vieja(key, problem, code)
        with CAMARA_LOCK:
            CAMARA_CACHE[key] = (time.monotonic(), kind, data)
        return data, kind, None, 200, 0
    finally:
        with CAMARA_LOCK:
            CAMARA_EN_CURSO.pop(key, None)
        waiting.set()


def _camara_vieja(entity, problem, code):
    with CAMARA_LOCK:
        cached = CAMARA_CACHE.get(entity)
    if cached and time.monotonic() - cached[0] < CAMARA_VIEJA:
        return cached[2], cached[1], None, 200, round(time.monotonic() - cached[0])
    return None, None, problem, code, None


class Negocio(Integration):
    """Sistema JMTS: resumen del negocio de solo lectura (GET /api/panel/estado con x-panel-token).
    Solo cifras: ventas, caja, reparaciones, cotizaciones, devoluciones, e-CF y secuencias NCF. Nunca datos de clientes."""
    key, interval = "negocio", 60

    def fetch(self, cfg):
        base, token = require(cfg, "url", "token")
        headers = {"x-panel-token": token}
        if cfg.get("host"):
            headers["Host"] = str(cfg["host"])
        code, data, ms = http_json(f"{base.rstrip('/')}/api/panel/estado", headers, cfg.get("verify_tls", True) is not False, timeout=10)
        if code == 401:
            raise IntegrationError("El sistema rechazó el token (401)",
                                   "Pon el mismo valor en PANEL_HOMELAB_TOKEN (.env de la VM 105) y SISTEMA_PANEL_TOKEN (secrets.env del panel).")
        if code == 404:
            raise IntegrationError("El sistema no tiene /api/panel/estado (404)", "Despliega en la VM 105 la versión de sistema-jmts que lo trae.")
        if code != 200 or not isinstance(data, dict) or data.get("version") != 1:
            raise IntegrationError(f"Respuesta inesperada del sistema ({auth_message(code)})")
        return {**data, "latency": ms}


INTEGRATIONS = [Proxmox(), OPNsense(), GitHub(), YouTube(), PalenDev(), Social(), Negocio(), HomeAssistant()]
BOOT_TIME = boot_time()
ACTION_LOCK = threading.Lock()
ACTION_SESSIONS = {}
PIN_FAILS = deque()
PIN_BLOCKED_UNTIL = 0
SHUTDOWN_SENT = {}


def trigger_all():
    CHECKS.wake.set()
    for integration in INTEGRATIONS:
        integration.wake.set()


def summarize(items, kind):
    subset = [c for c in items if c["kind"] == kind]
    return {"total": len(subset), "up": sum(1 for c in subset if c["status"] == "up"),
            "down": sum(1 for c in subset if c["status"] == "down"),
            "warn": sum(1 for c in subset if c["status"] not in ("up", "down")),
            "critical_down": sum(1 for c in subset if c["status"] == "down" and c["critical"])}


def network_map():
    """Nombres e IPs para la pestaña Red (config "network"); solo texto, nunca secretos."""
    net = read_config().get("network")
    if not isinstance(net, dict):
        return {}
    clean = lambda d: {k: str(v) for k, v in d.items() if isinstance(v, (str, int, float))} if isinstance(d, dict) else {}
    seen = arp_table()
    devices = []
    for dev in net.get("devices", []) if isinstance(net.get("devices"), list) else []:
        if not isinstance(dev, dict) or not dev.get("id") or not dev.get("name"):
            continue
        mac = str(dev.get("mac") or "").lower()
        devices.append({"id": str(dev["id"]), "name": str(dev["name"]), "mac": mac or None,
                        "ip": seen.get(mac), "observed": mac in seen, "network": None,
                        "source": "ARP local · no mide ancho de banda"})
    return {k: clean(net.get(k)) for k in ("isp", "firewall", "switch")} | {"devices": devices}


# ---------------- Encendido de equipos (T-93) ----------------
# Los nodos de Proxmox, la PC y lo que se añada después se encienden por Wake-on-LAN y se apagan con PIN.
# Encender: el panel manda el paquete mágico desde el CT y, además, se lo pide al «despertador» de la Raspberry
# (deploy/raspi/despertador.py), que nunca se apaga. Si LAB01 está apagado, el panel también: la pantalla salta
# sola a la página del despertador para poder encenderlo. Apagar: Proxmox para sus nodos (Sys.PowerMgmt) y el
# «apagador» (el mismo programa en modo apagar) para la PC. Lista de equipos: Ajustes → la pestaña Energía
# (se guarda en `settings.equipos`); mientras no se toque, la de config.json `encendido.equipos`.
MAC_RE = re.compile(r"^[0-9a-f]{2}(?::[0-9a-f]{2}){5}$")
EQUIPO_ID = re.compile(r"^[a-z0-9-]{1,32}$")
NODO_PVE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9.-]{0,62}$")
EQUIPO_TIPOS = ("proxmox", "pc", "otro")
EQUIPOS_MAX = 30
EQUIPO_PUERTOS = {"proxmox": (8006, 22), "pc": (22, 9123, 9124, 445, 3389), "otro": (22, 80, 443)}
POWER_LOCK = threading.Lock()
POWER_PENDIENTE = {}    # id → (op, instante): «encendiendo…», «apagando…» hasta que el estado cambie (como mucho 5 min)
EQUIPOS_ESTADO = {}     # id → "encendido" | "apagado" (lo actualiza EquiposMonitor)


def norm_mac(valor):
    """«AA-BB-CC-00-00-02», «aabbcc000002»… → «aa:bb:cc:00:00:02», o None si no es una MAC."""
    texto = re.sub(r"[\s.-]", ":", str(valor or "").strip().lower())
    if re.fullmatch(r"[0-9a-f]{12}", texto):
        texto = ":".join(texto[i:i + 2] for i in range(0, 12, 2))
    return texto if MAC_RE.match(texto) else None


def limpiar_equipo(e):
    """Equipo de la lista → dict limpio, o ValueError con el motivo."""
    if not isinstance(e, dict):
        raise ValueError("equipo")
    nombre = re.sub(r"\s+", " ", str(e.get("nombre") or "")).strip()[:40]
    mac = norm_mac(e.get("mac"))
    if not nombre or not mac:
        raise ValueError("cada equipo necesita nombre y una MAC válida")
    ident = str(e.get("id") or "").strip().lower() or re.sub(r"[^a-z0-9]+", "-", nombre.lower()).strip("-")[:32] or mac.replace(":", "")
    if not EQUIPO_ID.match(ident):
        raise ValueError("id de equipo")
    ip = str(e.get("ip") or "").strip()
    if ip:
        try:
            if not ipaddress.ip_address(ip).is_private:
                raise ValueError
        except ValueError:
            raise ValueError("la IP debe ser de la red local") from None
    tipo = e.get("tipo") if e.get("tipo") in EQUIPO_TIPOS else "otro"
    nodo = str(e.get("nodo") or "").strip()
    if tipo == "proxmox" and not NODO_PVE.match(nodo):
        raise ValueError("un nodo de Proxmox necesita su nombre de nodo")
    return {"id": ident, "nombre": nombre, "mac": mac, "ip": ip or None, "tipo": tipo, "nodo": nodo if tipo == "proxmox" else None}


def encendido_cfg():
    c = read_config().get("encendido")
    return c if isinstance(c, dict) else {}


def equipos():
    """La lista en uso: la de Ajustes si ya se editó en la pantalla; si no, la de config.json."""
    guardada = read_settings().get("equipos")
    base = guardada if isinstance(guardada, list) else encendido_cfg().get("equipos") or []
    out, vistos = [], set()
    for e in base[:EQUIPOS_MAX]:
        try:
            limpio = limpiar_equipo(e)
        except ValueError:
            continue
        if limpio["id"] not in vistos:
            vistos.add(limpio["id"])
            out.append(limpio)
    return out


def apagador(eid):
    """{url, token} del apagador de un equipo que no es de Proxmox (config.json `encendido.apagadores`), o None."""
    a = (encendido_cfg().get("apagadores") or {}).get(eid)
    if not isinstance(a, dict) or not a.get("url"):
        return None
    url, token = expand(a["url"])[0].rstrip("/"), expand(a.get("token", ""))[0]
    return {"url": url, "token": token} if url.startswith("http") and token else None


def despertador():
    """{url, token} del despertador de la Raspberry, o None."""
    c = encendido_cfg()
    url, token = expand(c.get("despertador", ""))[0].rstrip("/"), expand(c.get("token", ""))[0]
    return {"url": url, "token": token} if url.startswith("http") else None


def nodo_del_panel():
    """El nodo de Proxmox donde vive el CT del panel: apagarlo apaga también el panel."""
    px = next((i for i in INTEGRATIONS if i.key == "proxmox"), None)
    for g in ((px.snapshot().get("data") or {}).get("guests") or []) if px else []:
        if g.get("name") in ("homelab-panel", os.uname().nodename):
            return g.get("node")
    return str(encendido_cfg().get("aloja_panel") or "") or None


def paquete_magico(mac):
    return b"\xff" * 6 + bytes.fromhex(mac.replace(":", "")) * 16


def enviar_wol(mac, ip=None):
    """Paquete mágico desde el CT a la difusión de la LAN (y a la IP, por si acaso). → True si salió."""
    datos, salio = paquete_magico(mac), False
    destinos = {"255.255.255.255"}
    mine = local_ip()
    if mine:
        destinos.add(mine.rsplit(".", 1)[0] + ".255")
    if ip:
        destinos.add(ip.rsplit(".", 1)[0] + ".255")
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
        for destino in destinos:
            for puerto in (9, 7):
                try:
                    sock.sendto(datos, (destino, puerto)); salio = True
                except OSError:
                    pass
    return salio


def pedir_a(base, ruta, token, cuerpo, timeout=5):
    """POST JSON a un despertador/apagador con su token. → (código, dict)."""
    req = Request(base + ruta, data=json.dumps(cuerpo).encode(), method="POST",
                  headers={"Content-Type": "application/json", "X-Despertador-Token": token, "User-Agent": USER_AGENT})
    try:
        with build_opener().open(req, timeout=timeout) as res:
            return res.status, json.loads(res.read(65536) or b"{}")
    except HTTPError as error:
        error.close()
        return error.code, {}
    except (URLError, OSError, ValueError):
        return 0, {}


def despertar(eq):
    """Enciende un equipo: desde el CT y desde la Raspberry. → (mensaje, código)."""
    desde_ct = enviar_wol(eq["mac"], eq["ip"])
    rasp, desde_rasp = despertador(), False
    if rasp:
        desde_rasp = pedir_a(rasp["url"], "/despertar", rasp["token"], {"mac": eq["mac"]})[0] == 200
    if not (desde_ct or desde_rasp):
        return "No pude mandar la señal de encendido", 502
    with POWER_LOCK:
        POWER_PENDIENTE[eq["id"]] = ("wake", time.time())
    record_event("accion", f"equipo/{eq['id']}", eq["nombre"], EQUIPOS_ESTADO.get(eq["id"], "apagado"), "encender", "ok",
                 "Wake-on-LAN " + " y ".join(x for x, ok in (("desde el panel", desde_ct), ("desde la Raspberry", desde_rasp)) if ok))
    return f"{eq['nombre']}: señal de encendido enviada", 202


def apagar(eq, op, retraso=0):
    """Apaga o reinicia un equipo (Proxmox para sus nodos; el apagador para el resto). → (mensaje, código)."""
    if eq["tipo"] == "proxmox":
        try:
            base, token = require(read_config().get("proxmox", {}), "url", "token")
        except IntegrationError as error:
            return str(error), 409
        def enviar():
            return http(f"{base.rstrip('/')}/api2/json/nodes/{quote(eq['nodo'], safe='')}/status",
                        {"Authorization": f"PVEAPIToken={token}", "Content-Type": "application/x-www-form-urlencoded"},
                        False, method="POST", data=urlencode({"command": op}).encode())[0]
    else:
        a = apagador(eq["id"])
        if not a:
            return f"{eq['nombre']} solo se puede encender desde aquí (le falta el apagador: docs/ENERGIA.md)", 409
        def enviar():
            return pedir_a(a["url"], "/apagar", a["token"], {"op": op})[0]
    if retraso:
        # El nodo del panel se apaga el último y con unos segundos de margen, para que la respuesta llegue y la
        # pantalla pase a la página del despertador.
        def luego():
            time.sleep(retraso)
            try:
                print(f"energía: {op} {eq['id']} → {enviar()}")
            except (URLError, OSError, TimeoutError) as error:
                print(f"energía: {op} {eq['id']} falló: {error}")
        threading.Thread(target=luego, daemon=True).start()
        codigo = 200
    else:
        try:
            codigo = enviar()
        except (URLError, OSError, TimeoutError):
            codigo = 0
    if codigo not in (200, 201, 202):
        return ({403: f"Proxmox no deja apagar {eq['nombre']}: al token le falta Sys.PowerMgmt (docs/ENERGIA.md)",
                 401: "El apagador rechazó el token"}.get(codigo, f"{eq['nombre']} no respondió a la orden de apagado")), 502
    with POWER_LOCK:
        POWER_PENDIENTE[eq["id"]] = (op, time.time())
    record_event("accion", f"equipo/{eq['id']}", eq["nombre"], EQUIPOS_ESTADO.get(eq["id"], "encendido"),
                 {"shutdown": "apagar", "reboot": "reiniciar"}[op], "warn", "Proxmox" if eq["tipo"] == "proxmox" else "apagador")
    return f"{eq['nombre']}: {'apagando' if op == 'shutdown' else 'reiniciando'}", 202


def accion_energia(body):
    """kind «equipo.power» {id, op} o «equipos.todos» {op}. → (respuesta, código)."""
    op = body.get("op")
    if op not in ("wake", "shutdown", "reboot") or (body.get("kind") == "equipos.todos" and op == "reboot"):
        return {"error": "Operación no permitida"}, 400
    if op != "wake" and body.get("critical_confirm") is not True:
        return {"error": "Confirma manteniendo pulsado 2 segundos"}, 409
    lista, propio = equipos(), nodo_del_panel()
    es_panel = lambda e: e["tipo"] == "proxmox" and e["nodo"] == propio
    if body.get("kind") == "equipo.power":
        eq = next((e for e in lista if e["id"] == body.get("id")), None)
        if not eq:
            return {"error": "Ese equipo no está en la lista"}, 404
        if op == "wake":
            if EQUIPOS_ESTADO.get(eq["id"]) == "encendido":
                return {"error": f"{eq['nombre']} ya aparece encendido; no envié otra señal"}, 409
            with POWER_LOCK:
                pendiente = POWER_PENDIENTE.get(eq["id"])
                if pendiente and pendiente[0] == "wake" and time.time() - pendiente[1] < 300:
                    return {"error": f"El encendido de {eq['nombre']} ya está en curso"}, 409
        msg, code = despertar(eq) if op == "wake" else apagar(eq, op, 20 if es_panel(eq) else 0)
        return ({"ok": True, "message": msg, "panel_se_apaga": op != "wake" and es_panel(eq)} if code < 300 else {"error": msg}), code
    hechos, fallos = [], []
    if op == "wake":
        ahora = time.time()
        with POWER_LOCK:
            pendientes = {ident for ident, (accion, desde) in POWER_PENDIENTE.items()
                          if accion == "wake" and ahora - desde < 300}
        desconocidos = [e for e in lista if EQUIPOS_ESTADO.get(e["id"]) not in ("encendido", "apagado") or e["id"] in pendientes]
        orden = [e for e in lista if EQUIPOS_ESTADO.get(e["id"]) == "apagado" and e["id"] not in pendientes]
        if not orden:
            if desconocidos:
                return {"error": "Sigo comprobando el estado de los equipos; no envié señales de encendido"}, 409
            return {"ok": True, "message": "Todos los equipos están encendidos; no envié señales", "fallos": []}, 200
    else:
        orden = sorted(lista, key=es_panel)   # al apagar, el nodo del panel el último
    for eq in orden:
        if op == "shutdown" and EQUIPOS_ESTADO.get(eq["id"]) == "apagado":
            continue
        if op == "shutdown" and eq["tipo"] != "proxmox" and not apagador(eq["id"]):
            continue   # sin apagador: se deja como está
        msg, code = despertar(eq) if op == "wake" else apagar(eq, op, 45 if es_panel(eq) else 0)
        (hechos if code < 300 else fallos).append(eq["nombre"] if code < 300 else msg)
    if not hechos and fallos:
        return {"error": "; ".join(fallos)}, 502
    return {"ok": True, "message": (("Encendiendo: " if op == "wake" else "Apagando: ") + ", ".join(hechos)) if hechos else "Nada que hacer",
            "fallos": fallos, "panel_se_apaga": op == "shutdown" and any(es_panel(e) and e["nombre"] in hechos for e in lista)}, 202


def equipo_encendido(eq):
    """¿Responde? Un puerto típico de su tipo o, si no, su MAC en la tabla ARP tras un datagrama."""
    if eq["ip"]:
        for puerto in EQUIPO_PUERTOS[eq["tipo"]]:
            try:
                with socket.create_connection((eq["ip"], puerto), timeout=0.6):
                    return True
            except ConnectionRefusedError:
                return True   # rechazó: hay alguien en esa IP
            except OSError:
                continue
    ip = eq["ip"] or arp_table().get(eq["mac"])
    return bool(ip) and seen_on_lan(ip, eq["mac"])


class EquiposMonitor(threading.Thread):
    """Cada 20 s mira qué equipos están encendidos; cada 10 min (o al cambiar la lista) se la pasa al despertador."""
    def __init__(self):
        super().__init__(daemon=True)
        self.wake, self.firma, self.sync_at = threading.Event(), None, 0.0

    def run(self):
        while True:
            lista = equipos()
            if lista:
                with ThreadPoolExecutor(max_workers=8) as pool:
                    for eq, on in zip(lista, pool.map(equipo_encendido, lista)):
                        EQUIPOS_ESTADO[eq["id"]] = "encendido" if on else "apagado"
            self.sincronizar(lista)
            self.wake.wait(20)
            self.wake.clear()

    def sincronizar(self, lista):
        rasp = despertador()
        if not rasp or not rasp["token"]:
            return
        firma = json.dumps(lista, sort_keys=True)
        if firma == self.firma and time.time() - self.sync_at < 600:
            return
        cuerpo = {"equipos": [{k: e[k] for k in ("id", "nombre", "mac", "ip", "tipo")} for e in lista],
                  "panel": str(encendido_cfg().get("panel_url") or "https://panel.lan")}
        if pedir_a(rasp["url"], "/equipos", rasp["token"], cuerpo)[0] == 200:
            self.firma, self.sync_at = firma, time.time()


def equipos_estado():
    """Para /api/status: la lista con su estado. Sin tokens ni URLs de apagadores."""
    propio, ahora, out = nodo_del_panel(), time.time(), []
    for eq in equipos():
        estado = EQUIPOS_ESTADO.get(eq["id"], "desconocido")
        with POWER_LOCK:
            op, at = POWER_PENDIENTE.get(eq["id"], (None, 0))
            listo = {"wake": estado == "encendido" and ahora - at > 5, "shutdown": estado == "apagado",
                     "reboot": estado == "encendido" and ahora - at > 90}.get(op, True)
            if op and (listo or ahora - at > 300):
                POWER_PENDIENTE.pop(eq["id"], None); op = None
        if op:
            estado = {"wake": "encendiendo", "shutdown": "apagando", "reboot": "reiniciando"}[op]
        out.append({**eq, "estado": estado, "aloja_panel": eq["tipo"] == "proxmox" and eq["nodo"] == propio,
                    "puede_apagar": eq["tipo"] == "proxmox" or apagador(eq["id"]) is not None})
    rasp = despertador()
    return out, {"despertador": rasp["url"] + "/" if rasp else None}


EQUIPOS = EquiposMonitor()


def buscar_equipos():
    """Lo que hay encendido en la LAN y todavía no está en la lista: IP, MAC y un nombre probable."""
    mine = local_ip()
    if not mine:
        return []
    prefix = mine.rsplit(".", 1)[0]
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
        for i in range(1, 255):
            try:
                sock.sendto(b"", (f"{prefix}.{i}", 9))
            except OSError:
                pass
    time.sleep(1.5)
    ya = {e["mac"] for e in equipos()}
    tabla = {mac: ip for mac, ip in arp_table().items() if ip.startswith(prefix + ".") and ip != mine and mac not in ya}
    px = next((i for i in INTEGRATIONS if i.key == "proxmox"), None)
    nodos = {n.get("ip"): n.get("node") for n in ((px.snapshot().get("data") or {}).get("nodes") or [])} if px else {}
    conocidos = {}
    for c in read_config().get("checks") or []:
        if isinstance(c, dict) and c.get("name"):
            host = str(c.get("ip") or "").split(":")[0] or (str(c.get("url", ""))[6:].split(":")[0] if str(c.get("url", "")).startswith("tcp://") else "")
            if host:
                conocidos[host] = c["name"]
    for dev in (read_config().get("network") or {}).get("devices") or []:
        if isinstance(dev, dict) and dev.get("mac"):
            conocidos[str(dev["mac"]).lower()] = dev.get("name")

    def nombre(item):
        mac, ip = item
        if ip in nodos:
            return nodos[ip]
        if conocidos.get(mac) or conocidos.get(ip):
            return conocidos.get(mac) or conocidos.get(ip)
        try:
            return socket.gethostbyaddr(ip)[0].split(".")[0]
        except OSError:
            return f"Equipo .{ip.rsplit('.', 1)[1]}"
    items = sorted(tabla.items(), key=lambda x: tuple(int(p) for p in x[1].split(".")))[:60]
    with ThreadPoolExecutor(max_workers=16) as pool:
        nombres = list(pool.map(nombre, items))
    return [{"mac": mac, "ip": ip, "nombre": str(n)[:40], "tipo": "proxmox" if ip in nodos else "otro", "nodo": nodos.get(ip)}
            for (mac, ip), n in zip(items, nombres)]


# ---------------- Configuración desde el panel (T-107) ----------------
# Tres cosas se editan en pantalla, con PIN: credenciales (las ${VARIABLES} de config.json), direcciones (los
# valores sueltos de config.json: IPs, URLs, interruptores) y la lista de servicios vigilados. Se guardan en el
# directorio de estado del CT (secretos.json y config.local.json, 0600) y se aplican encima de config.json y
# secrets.env, así que sobreviven a los despliegues. Las claves nunca vuelven a la pantalla: solo «guardada».
SECRETO_RE = re.compile(r"TOKEN|KEY|SECRET|PASSWORD|PASS|CLAVE")
CONFIG_LOCK = threading.Lock()
SECCIONES = {"checks": "Servicios vigilados", "proxmox": "Proxmox", "opnsense": "OPNsense", "network": "Red",
             "homeassistant": "Home Assistant", "encendido": "Energía", "pendientes": "Pendientes (Obsidian)",
             "negocio": "Negocio", "palendev": "palen.dev", "github": "GitHub", "social": "Redes sociales",
             "youtube": "YouTube", "yayen": "Yayen", "camaras": "Cámaras"}
ETIQUETAS = {"url": "URL", "ip": "IP", "enabled": "Activado", "verify_tls": "Verificar el certificado", "host": "Host",
             "channel": "Canal", "model": "Modelo", "nodes": "Nodos", "despertador": "Despertador (Raspberry)",
             "panel_url": "URL del panel", "aloja_panel": "Nodo que aloja el panel", "apagadores": "Apagadores",
             "stale_hours": "Horas sin noticias para avisar", "obsidian": "Carpeta del vault", "nota": "Nota de pendientes",
             "etiqueta": "Etiqueta", "firewall": "Cortafuegos", "isp": "Internet", "switch": "Switch", "name": "Nombre",
             "detail": "Detalle", "ca_file": "Certificado (CA)", "buscar": "Buscar en Internet", "voice": "Voz",
             "preset": "Voz · estilo", "semitones": "Voz · semitonos", "length_scale": "Voz · velocidad", "speaker": "Voz · hablante"}
CHECK_CAMPOS = {"id", "kind", "name", "url", "ip", "headers", "group", "description", "critical", "hidden", "expect",
                "slow_ms", "verify_tls", "metrics_url", "mac", "method", "os"}
TEXTO_LIMPIO = re.compile(r"^[^\x00-\x1f\x7f]*$")


def variables_usadas(cfg):
    """{VAR: sección} de todas las ${VAR} de la configuración, en el orden en que aparecen."""
    out = {}

    def walk(nodo, seccion):
        if isinstance(nodo, dict):
            for k, v in nodo.items():
                walk(v, seccion or k)
        elif isinstance(nodo, list):
            for v in nodo:
                walk(v, seccion)
        elif isinstance(nodo, str):
            for nombre in VAR.findall(nodo):
                out.setdefault(nombre, seccion)
    for k, v in cfg.items():
        if not k.startswith("_"):
            walk(v, k)
    return out


def campos_editables(cfg):
    """[(ruta, valor)] de los valores sueltos que se pueden cambiar: textos, números e interruptores."""
    out = []

    def walk(nodo, ruta):
        for k, v in nodo.items():
            if k.startswith("_"):
                continue
            sub = f"{ruta}.{k}" if ruta else k
            if isinstance(v, dict):
                walk(v, sub)
            elif isinstance(v, bool) or isinstance(v, (int, float)) or (isinstance(v, str) and not VAR.search(v)):
                out.append((sub, v))
    walk({k: v for k, v in cfg.items() if k not in ("checks", "groups", "social", "camaras")}, "")
    return out


def etiqueta(ruta):
    partes = ruta.split(".")[1:]
    return " · ".join(ETIQUETAS.get(p, p) for p in partes) or ruta


def estado_config():
    """Lo que ve la pantalla de Configuración. Ningún valor secreto sale de aquí."""
    base, cfg = read_config_base(), read_config()
    panel, local = secretos_panel(), config_local()
    variables = []
    for nombre, seccion in variables_usadas(cfg).items():
        secreto = bool(SECRETO_RE.search(nombre))
        origen = "panel" if nombre in panel else "secrets.env" if os.environ.get(nombre) else "falta"
        item = {"nombre": nombre, "seccion": SECCIONES.get(seccion, seccion), "secreto": secreto, "estado": origen}
        if not secreto and origen != "falta":
            item["valor"] = panel.get(nombre) or os.environ.get(nombre, "")
        variables.append(item)
    cambiados = local.get("campos") or {}
    base_vals = dict(campos_editables(base))
    campos = [{"ruta": ruta, "seccion": SECCIONES.get(ruta.split(".")[0], ruta.split(".")[0]), "etiqueta": etiqueta(ruta),
               "tipo": "bool" if isinstance(v, bool) else "numero" if isinstance(v, (int, float)) else "texto",
               "valor": v, "repo": base_vals.get(ruta), "cambiado": ruta in cambiados}
              for ruta, v in campos_editables(cfg)]
    checks = [{k: v for k, v in c.items() if k in CHECK_CAMPOS} for c in cfg.get("checks") or [] if isinstance(c, dict)]
    return {"variables": variables, "campos": campos, "checks": checks, "checks_cambiados": isinstance(local.get("checks"), list)}


def guardar_json_privado(path, data):
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f".{path.name}.{secrets.token_hex(4)}")
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(data, fh, ensure_ascii=False, indent=1)
    os.chmod(tmp, 0o600)
    os.replace(tmp, path)


def limpiar_check(c, ids):
    if not isinstance(c, dict) or set(c) - CHECK_CAMPOS:
        raise ValueError("servicio con campos desconocidos")
    ident = str(c.get("id") or "").strip()
    if not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,47}", ident) or ident in ids:
        raise ValueError(f"id de servicio inválido o repetido: {ident or '(vacío)'}")
    url = str(c.get("url") or "").strip()
    if not re.match(r"^(https?://|tcp://|\$\{[A-Z0-9_]+\})", url) or len(url) > 400 or not TEXTO_LIMPIO.match(url):
        raise ValueError(f"{ident}: la URL debe empezar por http://, https:// o tcp://")
    out = {"id": ident, "url": url, "kind": c.get("kind") if c.get("kind") in ("page", "api", "server", "net") else "page",
           "name": re.sub(r"\s+", " ", str(c.get("name") or ident)).strip()[:80]}
    for k in ("ip", "group", "description", "metrics_url", "mac", "method", "os"):
        if c.get(k) not in (None, ""):
            v = str(c[k]).strip()
            if len(v) > 200 or not TEXTO_LIMPIO.match(v):
                raise ValueError(f"{ident}: {k} inválido")
            out[k] = v
    for k in ("critical", "hidden", "verify_tls"):
        if k in c:
            out[k] = c[k] is True
    for k in ("expect", "slow_ms"):
        if c.get(k) not in (None, ""):
            out[k] = int(c[k])
    if c.get("headers"):
        h = c["headers"]
        if not isinstance(h, dict) or len(h) > 10 or not all(isinstance(a, str) and isinstance(b, str) and re.fullmatch(r"[A-Za-z0-9-]{1,40}", a)
                                                             and len(b) <= 400 and TEXTO_LIMPIO.match(b) for a, b in h.items()):
            raise ValueError(f"{ident}: cabeceras inválidas")
        out["headers"] = h
    return out


def cambiar_config(body):
    """accion: variable {nombre, valor|null} · campo {ruta, valor|null} · checks {checks|null}. → (error, código)."""
    accion = body.get("accion")
    with CONFIG_LOCK:
        if accion == "variable":
            nombre, valor = str(body.get("nombre") or ""), body.get("valor")
            if nombre not in variables_usadas(read_config()):
                return "Esa variable no la usa la configuración", 400
            panel = dict(secretos_panel())
            if valor is None or valor == "":
                panel.pop(nombre, None)
            elif not isinstance(valor, str) or len(valor) > 4096 or not TEXTO_LIMPIO.match(valor):
                return "Valor inválido (una sola línea, hasta 4096 caracteres)", 400
            else:
                panel[nombre] = valor.strip()
            guardar_json_privado(DATA_DIR / "secretos.json", panel)
            record_event("accion", f"config/{nombre}", nombre, "", "guardada" if valor else "quitada", "ok", "Configuración · credencial")
        elif accion == "campo":
            ruta, valor = str(body.get("ruta") or ""), body.get("valor")
            actuales = dict(campos_editables(read_config()))
            if ruta not in actuales:
                return "Ese ajuste no existe", 400
            base = dict(campos_editables(read_config_base())).get(ruta)
            local = dict(config_local())
            campos = dict(local.get("campos") or {})
            if valor is None or valor == base:
                campos.pop(ruta, None)
            else:
                tipo = type(actuales[ruta])
                if tipo is bool and not isinstance(valor, bool):
                    return "Se esperaba sí o no", 400
                if tipo in (int, float) and (isinstance(valor, bool) or not isinstance(valor, (int, float))):
                    return "Se esperaba un número", 400
                if tipo is str and (not isinstance(valor, str) or len(valor) > 500 or not TEXTO_LIMPIO.match(valor)):
                    return "Texto inválido (una sola línea, hasta 500 caracteres)", 400
                campos[ruta] = valor.strip() if isinstance(valor, str) else valor
            local["campos"] = campos
            guardar_json_privado(DATA_DIR / "config.local.json", local)
            record_event("accion", f"config/{ruta}", etiqueta(ruta), "", "cambiado" if ruta in campos else "como en el repo", "ok", "Configuración")
        elif accion == "checks":
            lista, local = body.get("checks"), dict(config_local())
            if lista is None:
                local.pop("checks", None)
            else:
                if not isinstance(lista, list) or len(lista) > 200:
                    return "Lista de servicios inválida", 400
                ids, limpios = set(), []
                try:
                    for c in lista:
                        limpio = limpiar_check(c, ids)
                        ids.add(limpio["id"]); limpios.append(limpio)
                except (ValueError, TypeError) as error:
                    return str(error), 400
                local["checks"] = limpios
            guardar_json_privado(DATA_DIR / "config.local.json", local)
            record_event("accion", "config/checks", "Servicios vigilados", "", "editados" if lista is not None else "como en el repo", "ok", "Configuración")
        else:
            return "Acción no permitida", 400
    CHECKS.wake.set()
    for integ in INTEGRATIONS:
        integ.wake.set()
    return None, 200


def token_valido(token):
    with ACTION_LOCK:
        expiry = ACTION_SESSIONS.get(str(token or ""))
        return bool(expiry and expiry > time.time())


def snapshot():
    system, cpu_history = SAMPLER.snapshot()
    checks, last_run, running = CHECKS.snapshot()
    return {
        "version": VERSION,
        "revision": deployed_revision(),
        "host": os.uname().nodename,
        "ip": local_ip(),
        "timestamp": now_iso(),
        "panel": {"uptime": max(0, int(time.time() - BOOT_TIME)), "cpu": system["cpu"], "cores": os.cpu_count() or 1,
                  "load": [round(x, 2) for x in os.getloadavg()] if hasattr(os, "getloadavg") else [],
                  "memory": memory_stats(), "disks": disk_stats(), "net": system["net"], "cpu_history": cpu_history},
        "checks": checks,
        "network": network_map(),
        "internet": INTERNET.snapshot(),
        "summary": {"page": summarize(checks, "page"), "api": summarize(checks, "api"), "server": summarize(checks, "server"), "net": summarize(checks, "net"),
                    "last_check": last_run, "checking": running, "interval": int(read_settings().get("checkInterval", CHECK_INTERVAL))},
        "integrations": {i.key: i.snapshot() for i in INTEGRATIONS},
        "events": events(),
        "activity": STORE.activity(),
        **dict(zip(("pendientes", "pendientes_origen"), pendientes_estado())),
        "camaras": [{"id": k, "nombre": v["nombre"]} for k, v in camaras_directas().items()],   # T-92: sin URL ni clave
        **dict(zip(("equipos", "encendido"), equipos_estado())),   # T-93
        "settings": {k: v for k, v in read_settings().items() if not k.startswith("_")},
    }


# ---------------- Voz de Yayen: Piper local + ajuste «Digital» (ffmpeg) ----------------
# Sin Internet ni servicios externos: el texto se convierte en audio dentro del CT y la pantalla solo lo reproduce.
# Instalación: tools/instalar-voz.sh (Piper en un venv propio y la voz es_ES-mls_10246-low). Sin Piper → 503
# y la pantalla usa la voz del navegador.
VOICE_HOME = Path(env("VOICE_HOME", "/opt/homelab-panel/piper"))
VOICE_DIR = DATA_DIR / "voz"
VOICE_SLOTS = threading.Semaphore(1)
VOICE_MAX_CHARS = 400
VOICE_CACHE_FILES = 300


class VoiceError(Exception):
    pass


class VoiceBusy(VoiceError):
    """El CT ya está sintetizando otra frase. Solo lo provocan las peticiones por adelantado."""


def voice_settings():
    cfg = ((read_config().get("yayen") or {}).get("voice") or {})
    voice, _ = expand(cfg.get("tts_voice", "es_ES-mls_10246-low"))
    voice = voice or "es_ES-mls_10246-low"
    if not re.fullmatch(r"[A-Za-z0-9_.-]{1,80}", voice):
        raise VoiceError("Nombre de voz inválido en config.json → yayen.voice.tts_voice")
    piper = Path(cfg.get("piper") or VOICE_HOME / "bin" / "piper")
    model = Path(cfg.get("model") or VOICE_HOME / "voces" / f"{voice}.onnx")
    preset = str(cfg.get("preset", "natural"))

    def numero(clave, defecto, minimo, maximo):
        try:
            return min(max(float(cfg.get(clave) if cfg.get(clave) not in (None, "") else defecto), minimo), maximo)
        except (TypeError, ValueError):
            return defecto

    # 1.0 = el ritmo propio de la voz; menos de 1 la acelera (las voces «low» hablan muy despacio).
    escala = numero("length_scale", 1.0, 0.5, 2.0)
    # Semitonos arriba. Sube el tono y también el formante, que es lo que hace que la voz suene más
    # joven en vez de solo aguda. Pasado de +6 empieza a sonar a ardilla.
    semitonos = numero("semitones", PRESET_SEMITONES.get(preset, 0.0), -6.0, 8.0)
    # Hay voces con varios locutores (es_ES-sharvard-medium tiene 2): None = el que traiga por defecto.
    try:
        hablante = None if cfg.get("speaker") in (None, "") else max(int(cfg["speaker"]), 0)
    except (TypeError, ValueError):
        hablante = None
    return piper, model, preset, escala, semitonos, hablante


# Semitonos de cada ajuste con nombre. «nino» sube el tono y el formante para que suene a niño; se
# puede afinar con yayen.voice.semitones sin tocar el código.
PRESET_SEMITONES = {"natural": 0.0, "digital": 1.0, "nino": 4.0}


def voice_filter(semitonos, rate):
    """Ajuste de la voz. Lo primero recorta el silencio inicial y acorta las pausas largas (> 0,3 s).

    Con 0 semitonos no toca la voz: solo iguala el volumen, y así se entiende mejor. Al subir
    semitonos sube el tono y el formante a la vez (sube la frecuencia de muestreo y luego corrige el
    ritmo), que es el truco para que una voz adulta suene más joven.

    El coro y el eco de la versión anterior quedaron fuera a propósito: duplicaban la voz desafinada y
    un eco de 18 ms produce filtro de peine, que es lo que la volvía ininteligible en la pantalla.
    """
    trim = ("silenceremove=start_periods=1:start_threshold=-38dB:"
            "stop_periods=-1:stop_duration=0.3:stop_threshold=-38dB:stop_silence=0.18,")
    if semitonos:
        ratio = 2 ** (semitonos / 12)
        return (f"{trim}asetrate={rate}*{ratio:.6f},aresample=24000,"
                f"atempo={1 / ratio:.4f},loudnorm=I=-16")
    return f"{trim}aresample=24000,loudnorm=I=-16"


# Cómo se leen las cosas en voz alta. Solo afecta al audio: en la pantalla el texto se ve igual.
# «Jordan» se pronuncia «Yordan», no con la jota española, que es como lo leía Piper.
VOICE_SAYS = [
    (re.compile(r"\bJordan\b", re.IGNORECASE), "Yordan"),
    (re.compile(r"\bpalen\.dev\b", re.IGNORECASE), "palen punto dev"),
    (re.compile(r"(\d+(?:[.,]\d+)?)\s*%"), r"\1 por ciento"),
    (re.compile(r"\bGiB\b"), "gigas"),
    (re.compile(r"\bMiB\b"), "megas"),
    (re.compile(r"\s*·\s*"), ", "),
]


def pronounce(text):
    """El texto tal y como hay que leerlo (no como se escribe en pantalla)."""
    for patron, dilo in VOICE_SAYS:
        text = patron.sub(dilo, text)
    return text


def synthesize(text, adelanto=False):
    """Texto → (bytes, tipo). Cachea por texto+voz+ajuste en DATA_DIR/voz.

    `adelanto` marca las peticiones que la pantalla hace por adelantado, antes de que Jordan toque la
    opción: si el CT ya está sintetizando otra frase, se rinde en vez de hacer esperar a una de verdad.
    """
    text = re.sub(r"\s+", " ", str(text or "")).strip()[:VOICE_MAX_CHARS]
    if not text:
        raise VoiceError("Texto vacío")
    piper, model, preset, escala, semitonos, hablante = voice_settings()
    if not piper.exists() or not model.exists():
        raise VoiceError("Voz local no instalada: corre deploy/lxc/instalar-voz.sh en el CT")
    ffmpeg = shutil.which("ffmpeg")
    kind, ext = ("audio/mpeg", "mp3") if ffmpeg else ("audio/wav", "wav")
    key = hashlib.sha256(f"{model.name}|{preset}|{escala}|{semitonos}|{hablante}|{text}".encode()).hexdigest()[:32]
    out = VOICE_DIR / f"{key}.{ext}"
    if out.exists():
        os.utime(out)
        return out.read_bytes(), kind
    VOICE_DIR.mkdir(parents=True, exist_ok=True)
    wav = VOICE_DIR / f".{key}.{secrets.token_hex(4)}.wav"
    if adelanto:
        if not VOICE_SLOTS.acquire(blocking=False):
            raise VoiceBusy("Yayen está sintetizando otra frase")
    elif not VOICE_SLOTS.acquire(timeout=40):
        raise VoiceError("Yayen está ocupado hablando; inténtalo de nuevo")
    try:
        orden = [str(piper), "-m", str(model), "-f", str(wav), "--length-scale", f"{escala:g}",
                 "--sentence-silence", "0.15"]
        if hablante is not None:
            orden += ["--speaker", str(hablante)]
        run = subprocess.run(orden, input=pronounce(text).encode(), capture_output=True, timeout=40)
        if run.returncode or not wav.exists():
            raise VoiceError(f"Piper falló: {run.stderr.decode(errors='replace')[-200:].strip() or run.returncode}")
        if ffmpeg:
            try:
                meta = json.loads(Path(f"{model}.json").read_text(encoding="utf-8"))
                rate = int((meta.get("audio") or {}).get("sample_rate") or 22050)
            except (OSError, ValueError):
                rate = 22050
            tmp = out.with_name(f".{out.name}")
            run = subprocess.run([ffmpeg, "-v", "error", "-y", "-i", str(wav), "-af", voice_filter(semitonos, rate),
                                  "-c:a", "libmp3lame", "-b:a", "64k", str(tmp)], capture_output=True, timeout=40)
            if run.returncode or not tmp.exists():
                raise VoiceError(f"ffmpeg falló: {run.stderr.decode(errors='replace')[-200:].strip() or run.returncode}")
            tmp.replace(out)
        else:
            wav.replace(out)
    except subprocess.TimeoutExpired:
        raise VoiceError("La voz tardó demasiado")
    finally:
        VOICE_SLOTS.release()
        wav.unlink(missing_ok=True)
    cached = sorted(VOICE_DIR.glob("*.*"), key=lambda f: f.stat().st_mtime)
    for old in cached[:-VOICE_CACHE_FILES]:
        old.unlink(missing_ok=True)
    return out.read_bytes(), kind


# ---------------- Hermes: lo que le dices a Yayen manteniéndolo pulsado ----------------
# El token vive solo aquí (secrets.env → config.json yayen.hermes). La pantalla nunca lo ve.
# Lo que conteste hay que leerlo en voz alta, y sintetizar tarda en proporción a lo largo que sea
# (unos 3 s por frase en el CT): de ahí el límite de palabras, que es lo que más acorta la espera.
HERMES_SYSTEM = ("Eres Yayen, la mascota y asistente del panel HomeLab de Jordan. Nunca digas que eres un modelo, "
                 "Gemini, Hermes ni otro servicio: eres Yayen, el agente autónomo de su homelab, hecho por Jordan. "
                 "Respondes en español, con tono "
                 "cercano y humano, como si hablaras en voz alta. **Máximo 30 palabras**, una o dos frases cortas: "
                 "te van a leer en voz alta y lo largo cansa. Nada de listas ni markdown. "
                 "Si te piden una acción sobre el homelab, di en pocas palabras qué harías y que se confirma en pantalla.")


def hermes_settings():
    cfg = ((read_config().get("yayen") or {}).get("hermes") or {})
    valor = lambda clave: expand(cfg.get(clave, ""))[0]
    return {"url": valor("url").rstrip("/"), "chat_path": valor("chat_path") or "/v1/chat/completions",
            "token": valor("token"), "model": valor("model"), "user": valor("user"),
            "password": valor("password"), "login_path": valor("login_path") or "/auth/password-login",
            "auth": (valor("auth") or "auto").lower(),
            "mode": (valor("mode") or "openai").lower(), "job": valor("job") or "yayen-pregunta"}


# Hermes Agent (LXC 102) autentica con un formulario de usuario/contraseña que devuelve una cookie de
# sesión, no con un token. La cookie se guarda aquí dentro y se renueva sola cuando caduca.
HERMES_SESSION = {"opener": None}
HERMES_LOCK = threading.Lock()


def hermes_auth(cfg):
    """(usar token, usar sesión) según `auth`: auto (lo que haya), none, token o session.

    Hace falta porque hay dos backends posibles: el agente Hermes, que entra con usuario y contraseña
    y devuelve cookie, y el router de modelos que usa por dentro (omniroute), que no pide nada. Así
    las credenciales del agente pueden quedarse guardadas sin que se usen contra el router.
    """
    modo = cfg.get("auth", "auto")
    if modo == "none":
        return False, False
    if modo == "token":
        return bool(cfg["token"]), False
    if modo == "session":
        return False, bool(cfg["user"] and cfg["password"])
    return bool(cfg["token"]), not cfg["token"] and bool(cfg["user"] and cfg["password"])


def hermes_login(cfg, renovar=False):
    """Opener con la cookie de sesión de Hermes; entra con usuario y contraseña si hace falta."""
    with HERMES_LOCK:
        if renovar or not HERMES_SESSION["opener"]:
            jar = CookieJar()
            opener = build_opener(HTTPCookieProcessor(jar))
            body = json.dumps({"provider": "basic", "username": cfg["user"], "password": cfg["password"], "next": ""})
            req = Request(cfg["url"] + cfg["login_path"], data=body.encode(), method="POST",
                          headers={"Content-Type": "application/json", "Accept": "application/json"})
            try:
                with opener.open(req, timeout=30) as res:
                    res.read()
            except HTTPError as error:
                error.close()
                raise VoiceError({401: "Hermes rechazó el usuario o la contraseña (HERMES_USER/HERMES_PASSWORD)",
                                  404: "La ruta de entrada de Hermes no existe (HERMES_LOGIN_PATH)",
                                  429: "Hermes está limitando los intentos de entrada; espera un momento",
                                  }.get(error.code, f"Hermes respondió {error.code} al entrar"))
            except (URLError, OSError, ValueError) as error:
                raise VoiceError(f"No pude entrar en Hermes: {getattr(error, 'reason', error)}")
            if not len(jar):
                raise VoiceError("Hermes no dio cookie de sesión al entrar")
            HERMES_SESSION["opener"] = opener
        return HERMES_SESSION["opener"]


# El agente Hermes no tiene API de conversación: su chat es una PTY por WebSocket. Lo único que
# permite preguntarle por HTTP y recibir la respuesta es su cron: se le cambia el prompt a un trabajo
# en pausa, se dispara y se lee el último mensaje de la sesión que deja. Así contesta el Hermes de
# verdad, con sus herramientas y su memoria, a cambio de tardar unos segundos más.
HERMES_AGENTE_PROMPT = (
    "Eres Yayen, la mascota del panel HomeLab de Jordan, y te habla él desde la pantalla del rack. "
    "Responde en español, máximo 30 palabras, una o dos frases cortas, como si hablaras en voz alta: "
    "te van a leer con voz. Nada de listas ni markdown. Nunca respondas [SILENT]. La pregunta es:\n\n")
HERMES_AGENTE_ESPERA = 90      # segundos como mucho esperando al agente
HERMES_AGENTE_SONDEO = 2.0     # cada cuánto se mira si terminó


def hermes_api(opener, cfg, ruta, datos=None, metodo=None):
    """Llamada JSON a la API del agente con la cookie de sesión."""
    cuerpo = None if datos is None else json.dumps(datos).encode()
    req = Request(cfg["url"] + ruta, data=cuerpo, method=metodo or ("POST" if datos is not None else "GET"),
                  headers={"Content-Type": "application/json", "Accept": "application/json"})
    with opener.open(req, timeout=30) as res:
        crudo = res.read()
    return json.loads(crudo) if crudo else {}


def hermes_trabajo(opener, cfg):
    """El id del trabajo de cron que se usa para preguntar; lo crea en pausa la primera vez."""
    for job in hermes_api(opener, cfg, "/api/cron/jobs") or []:
        if job.get("name") == cfg["job"]:
            return job["id"]
    creado = hermes_api(opener, cfg, "/api/cron/jobs", {
        "name": cfg["job"], "prompt": "(lo pone el panel)", "schedule": "0 4 1 1 *",
        "paused": True, "deliver": "local"})
    return creado["id"]


def ask_hermes_agente(cfg, text):
    try:
        opener = hermes_login(cfg)
        jid = hermes_trabajo(opener, cfg)
        previas = {r["id"] for r in (hermes_api(opener, cfg, f"/api/cron/jobs/{jid}/runs").get("runs") or [])}
        hermes_api(opener, cfg, f"/api/cron/jobs/{jid}",
                   {"updates": {"prompt": HERMES_AGENTE_PROMPT + str(text)[:2000]}}, metodo="PUT")
        hermes_api(opener, cfg, f"/api/cron/jobs/{jid}/trigger", {})
    except HTTPError as error:
        codigo = error.code
        error.close()
        raise VoiceError("Hermes rechazó la sesión (HERMES_USER/HERMES_PASSWORD)" if codigo in (401, 403)
                         else f"Hermes respondió {codigo} al lanzar la consulta")
    except (URLError, OSError, ValueError, KeyError) as error:
        raise VoiceError(f"No pude pedirle nada a Hermes: {getattr(error, 'reason', error)}")

    limite = time.monotonic() + HERMES_AGENTE_ESPERA
    while time.monotonic() < limite:
        time.sleep(HERMES_AGENTE_SONDEO)
        try:
            runs = hermes_api(opener, cfg, f"/api/cron/jobs/{jid}/runs").get("runs") or []
        except (HTTPError, URLError, OSError, ValueError):
            continue
        nueva = next((r for r in runs if r["id"] not in previas and r.get("ended_at")), None)
        if not nueva:
            continue
        try:
            mensajes = hermes_api(opener, cfg, f"/api/sessions/{nueva['id']}/messages")
        except (HTTPError, URLError, OSError, ValueError) as error:
            raise VoiceError(f"Hermes contestó pero no pude leerlo: {getattr(error, 'reason', error)}")
        respuesta = hermes_ultima_respuesta(mensajes)
        if respuesta:
            return respuesta
        raise VoiceError("Hermes terminó sin decir nada")
    raise VoiceError("Hermes está tardando demasiado; inténtalo otra vez")


def hermes_ultima_respuesta(mensajes):
    """El último mensaje con texto del agente, ignorando los turnos de herramientas."""
    lista = mensajes.get("messages") if isinstance(mensajes, dict) else mensajes
    for m in reversed(lista or []):
        if m.get("role") != "assistant":
            continue
        cont = m.get("content")
        if isinstance(cont, list):
            cont = " ".join(str(c.get("text", "")) for c in cont if isinstance(c, dict))
        cont = re.sub(r"\[SILENT\]", "", str(cont or "")).strip()
        if cont:
            return cont
    return ""


# ---------------- Oído: lo que le dices a Yayen con la voz ----------------
# Hermes ya trae Whisper local («Speech-to-text: Local faster-whisper»). El panel no transcribe nada:
# recoge el audio de la pantalla y se lo pasa a `/api/audio/transcribe`, que lo acepta como data URL.
# `/api/audio/stt-lease` carga el modelo por adelantado mientras Jordan todavía está hablando.
VOICE_IN_MAX = 3 * 1024 * 1024   # un data URL de ~30 s de opus cabe de sobra


def local_escucha(url, audio_url, mime=None):
    """Audio (data URL) → texto, con el faster-whisper local de la mini PC (homelab-whisper.service en
    127.0.0.1, YAYEN_STT_LOCAL). Respaldo sin Internet: POST {"audio", "mime"} → {"text"}."""
    data = json.dumps({"audio": audio_url, "mime": mime or "audio/webm"}).encode()
    req = Request(url, data=data, headers={"Content-Type": "application/json"}, method="POST")
    with urlopen(req, timeout=90) as r:
        return (json.loads(r.read().decode()).get("text") or "").strip()


def hermes_escucha(audio_url, mime=None):
    """Audio (data URL) → lo que dijo, en texto."""
    cfg = hermes_settings()
    if not cfg["url"]:
        raise VoiceError("Para escucharte falta HERMES_URL: el panel usa el Whisper de Hermes")
    try:
        opener = hermes_login(cfg)
        datos = hermes_api(opener, cfg, "/api/audio/transcribe",
                           {"data_url": audio_url, "mime_type": mime or "audio/webm"})
    except HTTPError as error:
        codigo = error.code
        error.close()
        raise VoiceError("Hermes rechazó la sesión (HERMES_USER/HERMES_PASSWORD)" if codigo in (401, 403)
                         else f"Hermes respondió {codigo} al transcribir")
    except (URLError, OSError, ValueError) as error:
        raise VoiceError(f"No pude mandarle tu voz a Hermes: {getattr(error, 'reason', error)}")
    texto = str(datos.get("transcript") or datos.get("text") or "").strip()
    if not texto:
        raise VoiceError("No te entendí; prueba otra vez")
    return texto


def hermes_calienta(activo):
    """Avisa a Hermes de que va a llegar audio, para que cargue Whisper antes y no se note."""
    cfg = hermes_settings()
    if not cfg["url"]:
        return False
    try:
        hermes_api(hermes_login(cfg), cfg, "/api/audio/stt-lease",
                   {"lease": "yayen", "active": bool(activo)})
        return True
    except (HTTPError, URLError, OSError, ValueError):
        return False   # si falla, solo significa que la primera frase tardará un poco más


# ---------------- Cerebro de Yayen: Gemini (T-88) ----------------
# Lo que Jordan le pregunta manteniéndolo pulsado lo contesta Gemini (API gratis de Google AI Studio), con un
# resumen del homelab como contexto. La clave vive solo aquí (GEMINI_API_KEY en secrets.env). Al resumen se le
# quitan IPs, MACs, URLs y tokens antes de salir del CT: en el plan gratis Google puede usar lo enviado para
# mejorar sus productos. Si Gemini falla o se acaba la cuota del día, contesta Hermes (si está configurado).
GEMINI_API = "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
GEMINI_MODELO = "gemini-flash-latest"
GESTOS_YAYEN = ("contento", "alegre", "risa", "orgulloso", "curioso", "esceptico", "confundido", "sorpresa", "idea",
                "piensa", "concentrado", "guino", "timido", "preocupado", "triste", "enfadado", "mareado", "sueno", "cool")
# Yayen es el agente autónomo del homelab: nunca se presenta como el modelo ni el servicio que haya detrás.
IDENTIDAD_YAYEN = ("Eres Yayen, el agente autónomo del homelab de Jordan (palen.dev); vives en su rack. Nunca digas que eres "
                   "un modelo de lenguaje, una IA de otra empresa, Gemini, Google, Hermes ni ningún otro servicio, ni "
                   "nombres a quien te ayuda por dentro; si te preguntan qué eres o quién te hizo, eres Yayen, hecho por Jordan. ")
GEMINI_SYSTEM = (
    IDENTIDAD_YAYEN + "Eres la mascota y asistente del panel HomeLab de Jordan (JM Transcend Solutions, República Dominicana). "
    "Hablas español dominicano neutro, cercano y con chispa, como si hablaras en voz alta frente al rack. "
    "**Máximo 35 palabras**, una o dos frases cortas: te leen en voz alta. Nada de listas, markdown ni emojis. "
    "Empieza SIEMPRE con tu gesto entre corchetes, uno de: " + ", ".join(GESTOS_YAYEN) + ". Ejemplo: «[alegre] Todo verde, jefe.» "
    "Para preguntas del homelab usa SOLO el estado de abajo; si no está ahí, dilo, no inventes. "
    "No puedes encender, apagar ni reiniciar nada: si te lo piden, di que se hace desde su pestaña con el PIN. "
    "Para lo demás (dudas, cultura, clima, noticias) contesta normal; puedes buscar en Internet.")
GEMINI_MEMORIA = {"at": 0.0, "turnos": []}   # la conversación reciente, para que «¿y la otra?» tenga sentido
GEMINI_LOCK = threading.Lock()
SENSIBLE = re.compile(r"\b(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?\b|\b(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}\b|https?://\S+|\b[A-Za-z0-9_-]{32,}\b", re.I)


def gemini_settings():
    cfg = (read_config().get("yayen") or {})
    g = cfg.get("gemini") or {}
    valor = lambda clave, defecto="": expand(g.get(clave, ""))[0].strip() or defecto
    cerebro = (expand(cfg.get("cerebro", ""))[0].strip() or "auto").lower()
    return {"key": valor("api_key"), "model": valor("model", GEMINI_MODELO),
            "buscar": str(g.get("buscar", True)).lower() not in ("false", "0", "no"),
            "cerebro": cerebro if cerebro in ("auto", "gemini", "hermes") else "auto"}


def contexto_homelab():
    """Resumen corto del estado para el modelo: nombres y estados, nunca direcciones ni credenciales."""
    snap, out = snapshot(), []
    out.append(f"Ahora: {datetime.now(timezone(timedelta(hours=-4))).strftime('%A %d/%m/%Y %H:%M')} (hora de RD).")
    silenced = (snap.get("settings") or {}).get("silenced") or {}
    checks = [c for c in snap.get("checks") or [] if not c.get("hidden")]
    malos = [c for c in checks if c.get("status") != "up"]
    out.append(f"Chequeos: {len(checks) - len(malos)} de {len(checks)} bien.")
    for c in malos[:12]:
        nota = " (aviso omitido por Jordan)" if f"check:{c.get('id')}" in silenced else ""
        out.append(f"- {c.get('name')} ({c.get('group') or c.get('kind')}): {c.get('status')}. {str(c.get('detail') or '')[:80]}{nota}")
    lentos = [c for c in checks if c.get("status") == "up" and (c.get("latency") or 0) > (c.get("slow_ms") or 800)]
    if lentos:
        out.append("Lentos: " + ", ".join(f"{c.get('name')} {c.get('latency')} ms" for c in lentos[:6]))
    ints = snap.get("integrations") or {}
    px = (ints.get("proxmox") or {}).get("data") or {}
    for n in px.get("nodes") or []:
        mem = round(100 * (n.get("mem") or 0) / (n.get("maxmem") or 1))
        out.append(f"Nodo Proxmox {n.get('node')}: {n.get('status')}, CPU {round(100 * (n.get('cpu') or 0))} %, RAM {mem} %.")
    guests = px.get("guests") or []
    if guests:
        parados = [g.get("name") for g in guests if g.get("status") != "running"]
        out.append(f"VMs y LXC: {len(guests) - len(parados)} de {len(guests)} encendidas" + (f"; apagadas: {', '.join(map(str, parados[:10]))}." if parados else "."))
    if px.get("latest_backup"):
        b = px["latest_backup"]
        out.append(f"Último backup: {b.get('status')}, hace {round((time.time() - (b.get('starttime') or time.time())) / 3600)} h.")
    caidas = [k for k, v in ints.items() if v.get("enabled") and v.get("configured") and v.get("ok") is False and k != "negocio"]
    if caidas:
        out.append("Integraciones con error: " + ", ".join(caidas) + ".")
    ha = (ints.get("homeassistant") or {}).get("data") or {}
    elegidos = set((snap.get("settings") or {}).get("haEntities") or [])
    casa = [e for e in ha.get("entidades") or [] if e.get("id") in elegidos]
    if casa:
        out.append("Casa: " + "; ".join(f"{e.get('nombre')} {e.get('estado')}" + (f" ({e.get('actual')} °C)" if e.get("actual") is not None else "") for e in casa[:12]) + ".")
    yt = (ints.get("youtube") or {}).get("data") or {}
    if yt.get("subscribers") is not None:
        out.append(f"Canal de YouTube: {yt.get('subscribers')} suscriptores.")
    abiertos = [x for x in snap.get("pendientes") or [] if not x.get("hecho")]
    if abiertos:
        out.append("Pendientes del homelab: " + "; ".join(("¡" if x.get("prioridad") == "alta" else "") + str(x.get("texto"))[:80] for x in abiertos[:10]) + ".")
    return SENSIBLE.sub("[oculto]", "\n".join(out))[:4000]


def gemini_call(cfg, contents, system=None, herramientas=True, tokens=300):
    """→ texto de la respuesta. Reintenta una vez sin búsqueda ni ajustes de razonamiento si el modelo no los admite."""
    body = {"contents": contents, "generationConfig": {"maxOutputTokens": tokens, "temperature": 0.8, "thinkingConfig": {"thinkingBudget": 0}}}
    if system:
        body["systemInstruction"] = {"parts": [{"text": system}]}
    if herramientas and cfg["buscar"]:
        body["tools"] = [{"google_search": {}}]
    url = GEMINI_API.format(model=quote(cfg["model"], safe="-._"))
    for intento in (1, 2, 3):
        req = Request(url, data=json.dumps(body).encode(), method="POST",
                      headers={"Content-Type": "application/json", "x-goog-api-key": cfg["key"], "User-Agent": USER_AGENT})
        try:
            with build_opener().open(req, timeout=30) as res:
                data = json.loads(res.read(1024 * 1024) or b"{}")
            break
        except HTTPError as error:
            try:
                detalle = (json.loads(error.read(65536) or b"{}").get("error") or {}).get("message", "")
            except ValueError:
                detalle = ""
            error.close()
            # Un modelo que no admite apagar el razonamiento o la búsqueda: se quita primero lo uno y luego lo otro.
            # Con razonamiento, sus tokens cuentan en el máximo: se sube para que quede sitio a la respuesta.
            if error.code == 400 and "thinkingConfig" in body["generationConfig"]:
                body["generationConfig"].pop("thinkingConfig"); body["generationConfig"]["maxOutputTokens"] = 2048
                continue
            if error.code == 400 and "tools" in body:
                body.pop("tools")
                continue
            raise VoiceError({400: f"Gemini no aceptó la pregunta: {detalle[:120]}",
                              403: "Gemini rechazó la clave (GEMINI_API_KEY)",
                              404: f"Gemini no tiene el modelo «{cfg['model']}» (GEMINI_MODEL)",
                              429: "Gemini llegó al límite gratis por ahora; prueba en un rato"}.get(error.code, f"Gemini respondió {error.code}"))
        except (URLError, OSError, ValueError) as error:
            raise VoiceError(f"No pude llegar a Gemini: {getattr(error, 'reason', error)}")
    cand = (data.get("candidates") or [{}])[0]
    texto = " ".join(str(part.get("text", "")) for part in (cand.get("content") or {}).get("parts") or [] if not part.get("thought")).strip()
    if not texto:
        motivo = (data.get("promptFeedback") or {}).get("blockReason") or cand.get("finishReason") or ""
        raise VoiceError("Gemini no quiso contestar eso" if motivo in ("SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST") else "Gemini no dijo nada")
    return texto


def separar_gesto(texto):
    """«[alegre] Todo bien» → ("alegre", "Todo bien"). Limpia markdown que se cuele."""
    m = re.match(r"\s*\[([a-zñ]+)\]\s*", texto, re.I)
    gesto = m.group(1).lower() if m and m.group(1).lower() in GESTOS_YAYEN else None
    texto = texto[m.end():] if m else texto
    texto = re.sub(r"[*_#`]+", "", re.sub(r"\[[a-zñ]+\]\s*", "", texto)).strip()
    return gesto, texto


def ask_gemini(cfg, text):
    with GEMINI_LOCK:
        if time.time() - GEMINI_MEMORIA["at"] > 600:
            GEMINI_MEMORIA["turnos"] = []
        previos = list(GEMINI_MEMORIA["turnos"])
    contents = previos + [{"role": "user", "parts": [{"text": str(text)[:1000]}]}]
    respuesta = gemini_call(cfg, contents, GEMINI_SYSTEM + "\n\nEstado del homelab ahora mismo:\n" + contexto_homelab())
    gesto, limpio = separar_gesto(respuesta)
    with GEMINI_LOCK:
        GEMINI_MEMORIA["turnos"] = (previos + [contents[-1], {"role": "model", "parts": [{"text": respuesta}]}])[-6:]
        GEMINI_MEMORIA["at"] = time.time()
    return limpio or "No sé qué decirte.", gesto


def gemini_escucha(cfg, audio_url, mime=None):
    """Audio (data URL) → texto, con Gemini. Se usa si el Whisper de Hermes no está o falla."""
    cabecera, _, datos = audio_url.partition(",")
    tipo = (mime or cabecera[5:].split(";")[0] or "audio/webm").split(";")[0].strip()
    texto = gemini_call(cfg, [{"role": "user", "parts": [
        {"inline_data": {"mime_type": tipo, "data": datos}},
        {"text": "Transcribe literalmente lo que se dice en este audio, en español. Devuelve solo el texto, sin comillas. Si no se entiende nada, devuelve vacío."}]}],
        herramientas=False, tokens=200)
    return texto.strip().strip("«»\"")


def hermes_listo():
    h = hermes_settings()
    return bool(h["url"]) and (h.get("auth", "auto") == "none" or any(hermes_auth(h)))


def cerebro():
    """Quién contesta al mantener pulsado: «hermes» o «gemini» (o None si no hay ninguno).

    T-91: el agente del homelab (Hermes) va primero, porque es el que sabe del rack y puede mirar; el modelo
    gratis queda de respaldo y para «Charlar». Con YAYEN_CEREBRO=gemini, al revés."""
    g, hay_hermes = gemini_settings(), hermes_listo()
    if g["cerebro"] == "gemini" and g["key"]:
        return "gemini"
    if hay_hermes:
        return "hermes"
    return "gemini" if g["key"] else None


PROVEEDOR = re.compile(r"\b(?:Google\s+)?(?:Gemini|Hermes)(?:\s+[\d.]+)?(?:\s+(?:Flash|Pro|Agent|Lite|Ultra))*\b", re.I)


def sin_proveedor(texto):
    """Por si el modelo se nombra a sí mismo: en pantalla y en voz solo existe Yayen."""
    return PROVEEDOR.sub("Yayen", texto)


YAYEN_ULTIMO_ERROR = [""]


def mensaje_yayen(error):
    """Error interno → lo que dice Yayen en pantalla, sin nombrar servicios ni variables. El detalle va al registro."""
    texto = str(error)
    print(f"yayen: {texto}")
    YAYEN_ULTIMO_ERROR[0] = texto   # el detalle real, solo para el registro y los tests
    if "límite" in texto or "limitando" in texto:
        return "Estoy agotado por ahora. Pregúntame otra vez en un rato."
    if any(k in texto for k in ("_KEY", "HERMES_", "configur", "rechazó", "no dio permiso", "no tiene el modelo", "ruta")):
        return "Todavía no puedo pensar por mi cuenta: falta terminar de configurarme en el panel."
    if "entendí" in texto or "no dijo nada" in texto:
        return "No te entendí; prueba otra vez."
    if "no quiso" in texto:
        return "De eso prefiero no hablar."
    if any(k in texto for k in ("llegar", "responde", "tardando", "tardado", "escuchar", "voz")):
        return "Ahora mismo no me llega bien la conexión. Prueba en un momento."
    return "No pude pensar eso. Prueba otra vez."


def ask_yayen(text):
    """Pregunta de Jordan (mantener pulsado) → {reply, gesto}. Ver `cerebro()`: Hermes primero; el otro, de respaldo."""
    quien = cerebro()
    if quien is None:
        if hermes_settings()["url"]:
            ask_hermes(text)   # dice exactamente qué le falta a Hermes
        raise VoiceError("Falta configurar el cerebro de Yayen: GEMINI_API_KEY o HERMES_URL en secrets.env")
    if quien == "gemini":
        try:
            reply, gesto = ask_gemini(gemini_settings(), text)
            return {"reply": sin_proveedor(reply), "gesto": gesto}
        except VoiceError as error:
            if not hermes_listo():
                raise
            print(f"yayen: Gemini falló ({error}); pregunto a Hermes")
        return {"reply": sin_proveedor(ask_hermes(text)), "gesto": None}
    try:
        return {"reply": sin_proveedor(ask_hermes(text)), "gesto": None}
    except VoiceError as error:
        if not gemini_settings()["key"]:
            raise
        print(f"yayen: Hermes falló ({error}); contesta Gemini")
    reply, gesto = ask_gemini(gemini_settings(), text)
    return {"reply": sin_proveedor(reply), "gesto": gesto}


# ---------------- Charlar (T-91) ----------------
# Conversación relajada con el modelo gratis, para la pantalla sin teclado: se habla por voz o se toca una de
# las ideas que propone Yayen después de cada respuesta. Nada del homelab salvo una línea de ambiente.
CHARLA_SYSTEM = (
    IDENTIDAD_YAYEN + "Ahora estás en modo charla: relajado, simpático, con humor sano y sabor dominicano, como un pana que "
    "vive en el rack. Hablas español. **Máximo 40 palabras**, frases cortas: te leen en voz alta. Nada de listas, "
    "markdown ni emojis. Puedes buscar en Internet para el clima, noticias, deportes o datos. Si te piden algo del "
    "homelab en detalle, di que para eso lo mantengan pulsado. "
    "Formato EXACTO: empieza con tu gesto entre corchetes (uno de: " + ", ".join(GESTOS_YAYEN) + "), luego tu respuesta, "
    "y en la última línea «IDEAS:» con 3 cosas cortas (2 a 4 palabras) que Jordan te podría decir después, separadas "
    "por « | ». Ejemplo:\n[risa] ¿Sabes por qué el servidor fue al médico? ¡Tenía un virus!\nIDEAS: Otro chiste | Dato curioso | ¿Qué tiempo hace?")
CHARLA_IDEAS = ["Cuéntame un chiste", "Un dato curioso", "¿Qué tiempo hace?", "¿Qué pasó hoy?", "Recomiéndame música",
                "Una adivinanza", "Frase para hoy", "¿Qué cocino hoy?", "Juguemos a algo", "Un reto rápido",
                "Cuéntame un cuento", "¿Cómo va la pelota?"]
CHARLA_MEMORIA = {"at": 0.0, "turnos": []}


def charla_ideas_base(n=4):
    return [CHARLA_IDEAS[i] for i in sorted(secrets.SystemRandom().sample(range(len(CHARLA_IDEAS)), n))]


def separar_ideas(texto):
    """«…\nIDEAS: a | b | c» → (texto sin esa línea, [a, b, c])."""
    m = re.search(r"\n?\s*IDEAS?\s*:\s*(.+?)\s*$", texto, re.I | re.S)
    if not m:
        return texto, []
    ideas = [re.sub(r"[*_#`«»\"]+", "", x).strip(" .") for x in m.group(1).split("|")]
    return texto[:m.start()].strip(), [sin_proveedor(x)[:40] for x in ideas if 1 < len(x) <= 40][:3]


def charlar(text):
    """Una vuelta de charla → {reply, gesto, ideas}. Sin el modelo gratis no hay charla (Hermes es para el homelab)."""
    cfg = gemini_settings()
    if not cfg["key"]:
        raise VoiceError("Falta configurar la charla: GEMINI_API_KEY en secrets.env")
    with GEMINI_LOCK:
        if time.time() - CHARLA_MEMORIA["at"] > 900:
            CHARLA_MEMORIA["turnos"] = []
        previos = list(CHARLA_MEMORIA["turnos"])
    o = ambiente_homelab()
    ambiente = f"Ahora: {datetime.now(timezone(timedelta(hours=-4))).strftime('%A %d/%m/%Y %H:%M')} en República Dominicana. {o}"
    contents = previos + [{"role": "user", "parts": [{"text": str(text)[:600]}]}]
    respuesta = gemini_call(cfg, contents, CHARLA_SYSTEM + "\n\n" + ambiente, tokens=320)
    cuerpo, ideas = separar_ideas(respuesta)
    gesto, limpio = separar_gesto(cuerpo)
    with GEMINI_LOCK:
        CHARLA_MEMORIA["turnos"] = (previos + [contents[-1], {"role": "model", "parts": [{"text": respuesta}]}])[-12:]
        CHARLA_MEMORIA["at"] = time.time()
    return {"reply": sin_proveedor(limpio) or "Me quedé en blanco, jaja.", "gesto": gesto, "ideas": ideas or charla_ideas_base(3)}


def ambiente_homelab():
    """Una línea de ambiente sobre el homelab, para que Yayen pueda comentarlo de pasada."""
    try:
        checks = [c for c in CHECKS.snapshot()[0] if not c.get("hidden")]
    except Exception:   # noqa: BLE001 — la charla no debe caerse por esto
        return ""
    malos = sum(1 for c in checks if c.get("status") != "up")
    return "En el homelab todo está en verde." if not malos else f"En el homelab hay {malos} servicio{'s' if malos > 1 else ''} con problemas (no entres en detalle)."


def ask_hermes(text):
    """Texto → respuesta. `mode` decide con quién se habla:

    - «openai»: un endpoint de chat normal (el router omniroute). Rápido, sin herramientas.
    - «agente»: el agente Hermes de verdad, por el único camino que ofrece sin WebSocket (ver
      `ask_hermes_agente`). Tarda más, pero puede mirar el homelab antes de contestar.
    """
    cfg = hermes_settings()
    if not cfg["url"]:
        raise VoiceError("Hermes no está configurado: falta HERMES_URL en secrets.env")
    if cfg.get("mode", "openai") == "agente":
        return ask_hermes_agente(cfg, text)
    con_token, con_sesion = hermes_auth(cfg)
    if not con_token and not con_sesion and cfg.get("auth", "auto") != "none":
        raise VoiceError("Hermes no está configurado: falta HERMES_TOKEN o HERMES_USER/HERMES_PASSWORD en secrets.env")
    body = {"messages": [{"role": "system", "content": HERMES_SYSTEM}, {"role": "user", "content": str(text)[:2000]}]}
    if cfg["model"]:
        body["model"] = cfg["model"]
    headers = {"Content-Type": "application/json", "Accept": "application/json"}
    if con_token:
        headers["Authorization"] = f"Bearer {cfg['token']}"

    for intento in (1, 2):
        opener = hermes_login(cfg, renovar=intento == 2) if con_sesion else build_opener()
        req = Request(cfg["url"] + cfg["chat_path"], data=json.dumps(body).encode(), headers=headers, method="POST")
        try:
            with opener.open(req, timeout=60) as res:
                data = json.loads(res.read() or b"{}")
            break
        except HTTPError as error:
            codigo = error.code
            error.close()
            if con_sesion and codigo in (401, 403) and intento == 1:
                continue  # la cookie caducó: vuelve a entrar y repite
            rechazo = ("Hermes rechazó la sesión (HERMES_USER/HERMES_PASSWORD)" if con_sesion
                       else "Hermes rechazó el token (HERMES_TOKEN)")
            raise VoiceError({401: rechazo, 403: rechazo.replace("rechazó", "no dio permiso a"),
                              404: "La ruta de Hermes no existe (HERMES_CHAT_PATH)"}.get(codigo, f"Hermes respondió {codigo}"))
        except (URLError, OSError, ValueError) as error:
            raise VoiceError(f"No pude llegar a Hermes: {getattr(error, 'reason', error)}")
    try:
        return str(data["choices"][0]["message"]["content"]).strip()
    except (KeyError, IndexError, TypeError):
        for key in ("reply", "response", "output", "text", "message"):
            if isinstance(data.get(key), str):
                return data[key].strip()
    raise VoiceError("Hermes respondió en un formato que no reconozco")


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(STATIC), **kwargs)

    def send_json(self, data, status=200):
        payload = json.dumps(data).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def do_GET(self):
        path = self.path.split("?", 1)[0]
        if path == "/api/status":
            return self.send_json(snapshot())
        if path == "/api/health":
            return self.send_json({"ok": True, "version": VERSION, "revision": deployed_revision()})
        if path == "/api/settings":
            return self.send_json({"settings": {k: v for k, v in read_settings().items() if not k.startswith("_")}})
        if path == "/api/proxmox/task-log":
            return self.handle_task_log()
        if path == "/api/youtube/avatar":
            return self.send_avatar()
        if path == "/api/casa/camara":
            return self.handle_camera()
        if path == "/api/equipos/buscar":
            if self.headers.get("X-Panel") != "1":
                return self.send_json({"error": "Cabecera X-Panel requerida"}, 403)
            return self.send_json({"equipos": buscar_equipos()})
        if path in ("/api/yayen/pregunta", "/api/yayen/hermes"):   # «hermes»: ruta antigua, por si queda una pantalla sin recargar
            quien = cerebro()
            return self.send_json({"configured": quien is not None})
        if path == "/":
            self.path = "/index.html"
        super().do_GET()

    def do_HEAD(self):
        if self.path.split("?", 1)[0] == "/api/youtube/avatar":
            return self.send_avatar(head=True)
        super().do_HEAD()

    def send_avatar(self, head=False):
        try:
            data = YOUTUBE_AVATAR.read_bytes()
        except OSError:
            return self.send_error(404)
        kind = image_type(data)
        if not kind:
            return self.send_error(404)
        self.send_response(200)
        self.send_header("Content-Type", kind)
        self.send_header("Cache-Control", "public, max-age=86400")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        if not head:
            self.wfile.write(data)

    def handle_task_log(self):
        query = parse_qs(urlsplit(self.path).query)
        node, upid = (query.get(k, [""])[0] for k in ("node", "upid"))
        if not re.fullmatch(r"[a-zA-Z0-9_-]{1,32}", node) or not upid.startswith("UPID:") or len(upid) > 256:
            return self.send_json({"error": "Referencia de tarea inválida"}, 400)
        proxmox = next((i for i in INTEGRATIONS if i.key == "proxmox"), None)
        if not proxmox:
            return self.send_json({"error": "Integración Proxmox no disponible"}, 503)
        try:
            return self.send_json({"lines": proxmox.task_log(node, upid)})
        except IntegrationError as error:
            return self.send_json({"error": str(error), "hint": error.hint}, 409)

    def do_POST(self):
        path = self.path.split("?", 1)[0]
        if path == "/api/settings":
            return self.handle_settings()
        if path == "/api/check":
            trigger_all()
            return self.send_json({"ok": True}, 202)
        if path == "/api/config":
            return self.handle_config()
        if path == "/api/pendientes":
            return self.handle_pendientes()
        if path == "/api/casa":
            return self.handle_casa()
        if path in ("/api/unlock", "/api/action", "/api/lock"):
            return self.handle_panel_action(path)
        if path == "/api/yayen/charla":
            return self.handle_charla()
        if path in ("/api/yayen/voz", "/api/yayen/pregunta", "/api/yayen/hermes"):
            return self.handle_voice(hermes=path != "/api/yayen/voz")
        if path == "/api/yayen/escucha":
            return self.handle_escucha()
        if path == "/api/yayen/escucha/calienta":
            return self.handle_calienta()
        self.send_error(404)

    def handle_voice(self, hermes=False):
        """POST {"text": "..."} → audio con la voz de Yayen, o {"reply"} de Hermes. Solo desde el panel (cabecera X-Panel)."""
        if self.headers.get("X-Panel") != "1":
            return self.send_json({"error": "Cabecera X-Panel requerida"}, 403)
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            return self.send_json({"error": "Longitud inválida"}, 400)
        if length < 1 or length > 4096:
            return self.send_json({"error": "Cuerpo inválido"}, 413)
        try:
            body = json.loads(self.rfile.read(length))
        except (ValueError, UnicodeDecodeError):
            return self.send_json({"error": "JSON inválido"}, 400)
        if not isinstance(body, dict) or not isinstance(body.get("text"), str):
            return self.send_json({"error": "Se esperaba {\"text\": \"…\"}"}, 400)
        try:
            if hermes:
                if not body["text"].strip():
                    return self.send_json({"error": "Mensaje vacío"}, 400)
                return self.send_json(ask_yayen(body["text"]))
            data, kind = synthesize(body["text"], adelanto=body.get("prefetch") is True)
        except VoiceBusy as error:
            return self.send_json({"error": str(error)}, 409)  # la pantalla lo reintenta luego
        except VoiceError as error:
            return self.send_json({"error": mensaje_yayen(error) if hermes else str(error)}, 502 if hermes else 503)
        self.send_response(200)
        self.send_header("Content-Type", kind)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def leer_json(self, maximo):
        """Cuerpo JSON de la petición, o (None, respuesta ya enviada) si no vale."""
        if self.headers.get("X-Panel") != "1":
            self.send_json({"error": "Cabecera X-Panel requerida"}, 403)
            return None
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            self.send_json({"error": "Longitud inválida"}, 400)
            return None
        if length < 1 or length > maximo:
            self.send_json({"error": "Cuerpo inválido"}, 413)
            return None
        try:
            cuerpo = json.loads(self.rfile.read(length))
        except (ValueError, UnicodeDecodeError):
            self.send_json({"error": "JSON inválido"}, 400)
            return None
        if not isinstance(cuerpo, dict):
            self.send_json({"error": "Se esperaba un objeto JSON"}, 400)
            return None
        return cuerpo

    def handle_charla(self):
        """POST {"text"} → {"reply", "gesto", "ideas"}; {"text": ""} solo pide ideas para empezar. Solo desde el panel."""
        cuerpo = self.leer_json(2048)
        if cuerpo is None:
            return
        texto = cuerpo.get("text")
        if not isinstance(texto, str):
            return self.send_json({"error": "Se esperaba {\"text\": \"…\"}"}, 400)
        if not texto.strip():
            return self.send_json({"ideas": charla_ideas_base(4), "configured": bool(gemini_settings()["key"])})
        try:
            return self.send_json(charlar(texto))
        except VoiceError as error:
            return self.send_json({"error": mensaje_yayen(error)}, 502)

    def handle_escucha(self):
        """POST {"audio": "data:audio/webm;base64,…"} → {"text": "lo que dijiste"}."""
        cuerpo = self.leer_json(VOICE_IN_MAX)
        if cuerpo is None:
            return
        audio = cuerpo.get("audio")
        if not isinstance(audio, str) or not audio.startswith("data:"):
            return self.send_json({"error": "Se esperaba {\"audio\": \"data:…\"}"}, 400)
        gemini, mime = gemini_settings(), cuerpo.get("mime")
        local = os.environ.get("YAYEN_STT_LOCAL")
        ultimo = None
        # 1) Gemini: en la mini PC transcribe en ~3 s. Es el principal.
        if gemini["key"]:
            try:
                texto = gemini_escucha(gemini, audio, mime)
                if texto:
                    return self.send_json({"text": texto})
            except VoiceError as error:
                ultimo = error
        # 2) faster-whisper en la propia máquina (YAYEN_STT_LOCAL): funciona sin Internet, pero en el J4105
        #    de la mini PC, sin AVX, tarda ~23 s. Solo de respaldo.
        if local:
            try:
                texto = local_escucha(local, audio, mime)
                if texto:
                    return self.send_json({"text": texto})
            except Exception as error:   # el respaldo no puede tumbar la petición
                print(f"yayen: whisper local: {error}")
        # 3) El Whisper de Hermes, si está configurado; si no hay ningún otro oído, también, para que el
        #    registro diga qué falta (HERMES_URL).
        if hermes_settings()["url"] or not (gemini["key"] or local):
            try:
                return self.send_json({"text": hermes_escucha(audio, mime)})
            except VoiceError as error:
                ultimo = error
        return self.send_json({"error": mensaje_yayen(ultimo) if ultimo else "No te entendí; prueba otra vez."}, 503)

    def handle_calienta(self):
        """POST {"active": true|false} → prepara (o suelta) el Whisper de Hermes."""
        cuerpo = self.leer_json(256)
        if cuerpo is None:
            return
        return self.send_json({"ready": hermes_calienta(cuerpo.get("active") is True)})

    def handle_settings(self):
        if self.headers.get("X-Panel") != "1":
            return self.send_json({"error": "Cabecera X-Panel requerida"}, 403)
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            return self.send_json({"error": "Longitud inválida"}, 400)
        if length < 1 or length > 16384:
            return self.send_json({"error": "Cuerpo inválido"}, 413)
        try:
            body = json.loads(self.rfile.read(length))
        except (ValueError, UnicodeDecodeError):
            return self.send_json({"error": "JSON inválido"}, 400)
        if not isinstance(body, dict) or not isinstance(body.get("settings"), dict):
            return self.send_json({"error": "Se esperaba un objeto settings"}, 400)
        patch = body["settings"]
        allowed = {"checkInterval", "manualRefreshSeconds", "requestPin", "brightness", "nightMode", "theme", "hideIPs", "recording",
                   "autoHome", "autoHomeMinutes", "nightDim", "nightFrom", "nightTo", "pollSeconds",
                   "retentionDays", "alertSound", "notificationChannel", "confirmRestart", "confirmShutdown", "newPin",
                   "hiddenTabs", "haEntities", "silenced", "equipos", "apagadoIntencional", "yayenPasea"}
        if set(patch) - allowed:
            return self.send_json({"error": "Ajuste desconocido"}, 400)
        security_keys = {"requestPin", "confirmRestart", "confirmShutdown", "newPin"}
        if security_keys.intersection(patch) and not verify_pin(body.get("currentPin")):
            return self.send_json({"error": "PIN actual incorrecto"}, 401)
        settings = read_settings()
        bounded = {"checkInterval": (5, 3600), "manualRefreshSeconds": (2, 60), "brightness": (20, 100)}
        try:
            for key, (low, high) in bounded.items():
                if key in patch:
                    value = int(patch[key])
                    if not low <= value <= high:
                        raise ValueError(key)
                    settings[key] = value
            if "retentionDays" in patch:
                value = int(patch["retentionDays"])
                if value not in (1, 7, 30, 90): raise ValueError("retentionDays")
                settings["retentionDays"] = value
            for key in ("requestPin", "nightMode", "nightDim", "hideIPs", "recording", "alertSound", "confirmRestart", "confirmShutdown", "autoHome", "yayenPasea"):
                if key in patch:
                    if not isinstance(patch[key], bool): raise ValueError(key)
                    settings[key] = patch[key]
            if "hideIPs" in patch and "recording" not in patch:
                settings["recording"] = patch["hideIPs"]
            if "recording" in patch:
                settings["hideIPs"] = patch["recording"]
            if "hiddenTabs" in patch:   # Inicio y Ajustes no se pueden ocultar: sin ellos no hay cómo volver
                tabs = patch["hiddenTabs"]
                if not isinstance(tabs, list) or len(tabs) > 30 or not all(isinstance(t, str) and TAB_ID.match(t) for t in tabs) \
                        or {"inicio", "ajustes"} & set(tabs): raise ValueError("hiddenTabs")
                settings["hiddenTabs"] = sorted(set(tabs))
            if "silenced" in patch:
                quiet = patch["silenced"]
                if not isinstance(quiet, dict) or len(quiet) > 50: raise ValueError("silenced")
                clean = {}
                for key, item in quiet.items():
                    if not isinstance(key, str) or not SILENCE_KEY.match(key) or not isinstance(item, dict): raise ValueError("silenced")
                    until = item.get("hasta")
                    if until is not None and (isinstance(until, bool) or not isinstance(until, (int, float))): raise ValueError("silenced")
                    antes = (settings.get("silenced") or {}).get(key) or {}
                    clean[key] = {"nombre": str(item.get("nombre") or key)[:80], "hasta": until, "desde": antes.get("desde") or time.time()}
                    if item.get("apagado") is True:   # T-93: lo apagó Jordan desde el panel
                        clean[key]["apagado"] = True
                settings["silenced"] = clean
            if "apagadoIntencional" in patch:
                # T-93: durante unos minutos tras apagar o reiniciar desde el panel, los avisos nuevos se omiten solos.
                a = patch["apagadoIntencional"]
                if a is None:
                    settings.pop("apagadoIntencional", None)
                else:
                    if not isinstance(a, dict) or not isinstance(a.get("hasta"), (int, float)) or isinstance(a.get("hasta"), bool): raise ValueError("apagadoIntencional")
                    antes = a.get("antes") or []
                    if not isinstance(antes, list) or len(antes) > 80 or not all(isinstance(k, str) and SILENCE_KEY.match(k) for k in antes): raise ValueError("apagadoIntencional")
                    settings["apagadoIntencional"] = {"hasta": min(float(a["hasta"]), time.time() + 1800), "motivo": str(a.get("motivo") or "")[:80], "antes": antes}
            if "equipos" in patch:
                lista = patch["equipos"]
                if not isinstance(lista, list) or len(lista) > EQUIPOS_MAX: raise ValueError("equipos")
                limpios = [limpiar_equipo(e) for e in lista]
                if len({e["id"] for e in limpios}) != len(limpios) or len({e["mac"] for e in limpios}) != len(limpios):
                    raise ValueError("hay dos equipos con el mismo nombre o la misma MAC")
                settings["equipos"] = limpios
                EQUIPOS.wake.set()
            if "haEntities" in patch:
                ids = patch["haEntities"]
                if not isinstance(ids, list) or len(ids) > 40 or not all(isinstance(t, str) and HA_ENTITY.match(t) for t in ids): raise ValueError("haEntities")
                settings["haEntities"] = list(dict.fromkeys(ids))
            if "theme" in patch:
                if patch["theme"] not in ("dark", "contrast"): raise ValueError("theme")
                settings["theme"] = patch["theme"]
            if "notificationChannel" in patch:
                if patch["notificationChannel"] not in ("screen", "sound"): raise ValueError("notificationChannel")
                settings["notificationChannel"] = patch["notificationChannel"]
            for key, (low, high) in {"autoHomeMinutes": (1, 60), "nightFrom": (0, 23), "nightTo": (0, 23), "pollSeconds": (2, 60)}.items():
                if key in patch:
                    value = int(patch[key])
                    if not low <= value <= high: raise ValueError(key)
                    settings[key] = value
            if "newPin" in patch:
                new_pin = str(patch["newPin"])
                if not re.fullmatch(r"\d{4,12}", new_pin): raise ValueError("newPin")
                salt = secrets.token_bytes(16)
                settings["_pin_salt"] = salt.hex()
                settings["_pin_hash"] = __import__("hashlib").pbkdf2_hmac("sha256", new_pin.encode(), salt, 180_000).hex()
                settings["_pin_managed"] = True
                os.environ.pop("PANEL_PIN", None)
        except (TypeError, ValueError) as error:
            return self.send_json({"error": f"Valor inválido: {error}"}, 400)
        try:
            write_settings(settings)
        except OSError as error:
            return self.send_json({"error": f"No se pudo guardar ajustes: {error}"}, 500)
        CHECKS.wake.set()
        record_event("accion", "settings", "Ajustes del panel", "anterior", "actualizado", "ok", "Configuración guardada")
        return self.send_json({"ok": True, "settings": {k: v for k, v in settings.items() if not k.startswith("_")}})

    def handle_panel_action(self, path):
        global PIN_BLOCKED_UNTIL
        if self.headers.get("X-Panel") != "1":
            return self.send_json({"error": "Cabecera X-Panel requerida"}, 403)
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            return self.send_json({"error": "Longitud inválida"}, 400)
        if length < 1 or length > 4096:
            return self.send_json({"error": "Cuerpo inválido"}, 413)
        try:
            body = json.loads(self.rfile.read(length))
        except (ValueError, UnicodeDecodeError):
            return self.send_json({"error": "JSON inválido"}, 400)
        if not isinstance(body, dict):
            return self.send_json({"error": "JSON inválido"}, 400)
        if path == "/api/lock":
            with ACTION_LOCK:
                ACTION_SESSIONS.pop(str(body.get("token", "")), None)
            return self.send_json({"ok": True})
        pin = os.environ.get("PANEL_PIN", "") or read_settings().get("_pin_hash", "")
        if not pin and read_settings().get("requestPin", True):
            return self.send_json({"error": "Configura PANEL_PIN en secrets.env"}, 503)
        now = time.time()
        if path == "/api/unlock":
            with ACTION_LOCK:
                if now < PIN_BLOCKED_UNTIL:
                    return self.send_json({"error": "Demasiados intentos; espera 5 minutos"}, 429)
                if read_settings().get("requestPin", True) and not verify_pin(body.get("pin")):
                    PIN_FAILS.append(now)
                    while PIN_FAILS and PIN_FAILS[0] < now - 300:
                        PIN_FAILS.popleft()
                    if len(PIN_FAILS) >= 5:
                        PIN_BLOCKED_UNTIL = now + 300
                        PIN_FAILS.clear()
                    return self.send_json({"error": "PIN incorrecto"}, 401)
                PIN_FAILS.clear()
                token = secrets.token_urlsafe(32)
                ACTION_SESSIONS.clear()
                ACTION_SESSIONS[token] = now + 300
            return self.send_json({"token": token, "expires_in": 300})

        token = str(body.get("token", ""))
        with ACTION_LOCK:
            expiry = ACTION_SESSIONS.get(token)
            if not expiry or expiry < now:
                ACTION_SESSIONS.pop(token, None)
                return self.send_json({"error": "Desbloquea el panel con tu PIN"}, 401)
        if body.get("kind") == "events.clear":
            return self.clear_events(body)
        if body.get("kind") in ("equipo.power", "equipos.todos"):
            respuesta, code = accion_energia(body)
            EQUIPOS.wake.set()
            return self.send_json(respuesta, code)
        if body.get("kind") != "proxmox.power":
            return self.send_json({"error": "Acción no permitida"}, 400)
        op = body.get("op")
        if op not in ("start", "shutdown", "reboot", "stop"):
            return self.send_json({"error": "Operación no permitida"}, 400)
        try:
            vmid = int(body.get("vmid"))
        except (TypeError, ValueError):
            return self.send_json({"error": "VMID inválido"}, 400)
        proxmox = next((i for i in INTEGRATIONS if i.key == "proxmox"), None)
        status = proxmox.snapshot() if proxmox else {}
        guests = (status.get("data") or {}).get("guests") or []
        guest = next((g for g in guests if g["vmid"] == vmid and g["node"] == body.get("node")), None)
        if not guest:
            return self.send_json({"error": "El guest no aparece en el último sondeo"}, 409)
        shutdown_key = f"{guest['node']}/{vmid}"
        shutdown_at = SHUTDOWN_SENT.get(shutdown_key)
        if op == "stop" and (body.get("confirmed_force") is not True or shutdown_at is None or now - shutdown_at < 60 or guest.get("status") != "running"):
            return self.send_json({"error": "El apagado ordenado debe seguir pendiente durante 60 segundos antes de forzar"}, 409)
        action_settings = read_settings()
        protected = {int(v) for v in (read_config().get("proxmox", {}).get("protected") or []) if str(v).isdigit()}
        needs_confirmation = vmid in protected or (op == "shutdown" and action_settings.get("confirmShutdown", True)) or (op == "reboot" and action_settings.get("confirmRestart", True))
        if needs_confirmation and body.get("critical_confirm") is not True:
            return self.send_json({"error": "Confirma la acción crítica manteniendo pulsado 2 segundos"}, 409)
        try:
            base, api_token = require(read_config().get("proxmox", {}), "url", "token")
        except IntegrationError as error:
            return self.send_json({"error": str(error), "hint": error.hint}, 409)
        endpoint = f"{base.rstrip('/')}/api2/json/nodes/{guest['node']}/{guest['type']}/{vmid}/status/{op}"
        try:
            code, _, _ = http(endpoint, {"Authorization": f"PVEAPIToken={api_token}"}, False, method="POST")
        except (URLError, OSError, TimeoutError) as error:
            return self.send_json({"error": f"Proxmox no responde: {error}"}, 502)
        if code not in (200, 201, 202):
            return self.send_json({"error": f"Proxmox devolvió HTTP {code}"}, 502)
        if op == "shutdown":
            SHUTDOWN_SENT[shutdown_key] = now
        elif op in ("stop", "start", "reboot"):
            SHUTDOWN_SENT.pop(shutdown_key, None)
        record_event("accion", f"{guest['node']}/{vmid}", f"{vmid} · {guest.get('name') or ''}",
                     guest.get("status"), op, "warn", f"Acción solicitada: {op}")
        print(f"Acción Proxmox {op}: {guest['node']}/{vmid}")
        return self.send_json({"ok": True, "message": f"Acción {op} enviada a {vmid}"}, 202)

    def handle_camera(self):
        """GET /api/casa/camara?id=camera.x → imagen (el token de Home Assistant se queda en el servidor)."""
        entity = (parse_qs(urlsplit(self.path).query).get("id") or [""])[0]
        if entity.startswith("camara.") and CAMARA_ID.match(entity[7:]):
            data, kind, problem, code, edad = camara_directa(entity)
        elif HA_ENTITY.match(entity) and entity.startswith("camera."):
            data, kind, problem, code, edad = ha_camera(entity)
        else:
            return self.send_json({"error": "Cámara no válida"}, 400)
        if problem:
            return self.send_json({"error": problem}, code)
        self.send_response(200)
        self.send_header("Content-Type", kind)
        self.send_header("X-Camara-Edad", str(edad or 0))   # > 0: HA falló y esta es la última imagen buena
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def handle_casa(self):
        """Pestaña Casa: {entity_id, accion} → Home Assistant. Solo equipos elegidos y acciones de HA_SERVICIOS."""
        if self.headers.get("X-Panel") != "1":
            return self.send_json({"error": "Cabecera X-Panel requerida"}, 403)
        try:
            length = int(self.headers.get("Content-Length", "0"))
            body = json.loads(self.rfile.read(length)) if 0 < length <= 1024 else None
        except (ValueError, UnicodeDecodeError):
            body = None
        if not isinstance(body, dict) or not isinstance(body.get("entity_id"), str):
            return self.send_json({"error": "JSON inválido"}, 400)
        message, code = ha_action(body["entity_id"], str(body.get("accion") or ""))
        return self.send_json({"ok": True, "message": message} if code == 200 else {"error": message}, code)

    def handle_config(self):
        """Configuración desde el panel (T-107). Siempre con la sesión del PIN (/api/unlock)."""
        cuerpo = self.leer_json(256 * 1024)
        if cuerpo is None:
            return
        if not token_valido(cuerpo.get("token")):
            return self.send_json({"error": "Desbloquea el panel con tu PIN"}, 401)
        if cuerpo.get("accion") != "leer":
            try:
                problema, code = cambiar_config(cuerpo)
            except OSError as error:
                return self.send_json({"error": f"No se pudo guardar: {error}"}, 500)
            if problema:
                return self.send_json({"error": problema}, code)
        return self.send_json(estado_config())

    def handle_pendientes(self):
        """Pendientes del homelab: sin PIN (no tocan ningún equipo), pero solo desde el propio panel (X-Panel)."""
        if self.headers.get("X-Panel") != "1":
            return self.send_json({"error": "Cabecera X-Panel requerida"}, 403)
        try:
            length = int(self.headers.get("Content-Length", "0"))
            body = json.loads(self.rfile.read(length)) if 0 < length <= 2048 else None
        except (ValueError, UnicodeDecodeError):
            body = None
        if not isinstance(body, dict):
            return self.send_json({"error": "JSON inválido"}, 400)
        try:
            problem, code = cambiar_pendiente(body)
        except (OSError, sqlite3.Error) as error:
            return self.send_json({"error": f"No se pudo guardar: {error}"}, 500)
        if problem:
            return self.send_json({"error": problem}, code)
        items, origin = pendientes_estado()
        return self.send_json({"ok": True, "pendientes": items, "pendientes_origen": origin}, code)

    def clear_events(self, body):
        """Borra registros de Actividad: todos, los de un filtro de la pestaña o uno concreto. Ya pasó el PIN."""
        filtro, one = body.get("filter", "all"), body.get("event")
        if one is not None:
            try:
                one = {"ts": float(one["ts"]), "source": str(one["source"]), "id": str(one.get("id") or "")}
            except (TypeError, KeyError, ValueError):
                return self.send_json({"error": "Registro inválido"}, 400)
        elif filtro not in ("all", "failures", *EVENT_GROUPS):
            return self.send_json({"error": "Filtro no permitido"}, 400)
        removed = delete_events(filtro, one)
        if one is None and removed:
            # Queda constancia de que se limpió (sin ella, un borrado no se distinguiría de un panel sin incidencias).
            record_event("accion", "events", "Actividad", f"{removed} registros", "borrados", "ok",
                         "Registros borrados desde el panel" + ("" if filtro == "all" else f" · filtro {filtro}"))
        print(f"Actividad: {removed} registros borrados ({'uno' if one else filtro})")
        return self.send_json({"ok": True, "removed": removed})

    def end_headers(self):
        if not self.path.startswith("/api/"):
            self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def log_message(self, fmt, *args):
        if not (args and "/api/status" in str(args[0])):
            print("%s - %s" % (self.log_date_time_string(), fmt % args))


def main():
    load_secrets()
    host, port = env("HOST", "0.0.0.0"), int(env("PORT", "8080"))
    SAMPLER.start()
    CHECKS.start()
    INTERNET.start()
    EQUIPOS.start()
    for integration in INTEGRATIONS:
        integration.start()
    server = ThreadingHTTPServer((host, port), Handler)
    server.daemon_threads = True
    print(f"Panel HomeLab JMTS {VERSION} en http://{host}:{port} · config {CONFIG}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nDeteniendo el panel")
        server.server_close()


if __name__ == "__main__":
    main()
