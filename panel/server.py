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
import os
import re
import shutil
import socket
import ssl
import threading
import time
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import HTTPRedirectHandler, HTTPSHandler, Request, build_opener

VERSION = "3.0.0"
ROOT = Path(__file__).resolve().parent
STATIC = ROOT / "static"


def env(name, default=None):
    """PANEL_X, con PANEL_X como nombre antiguo aceptado."""
    return os.environ.get(f"PANEL_{name}", os.environ.get(f"PANEL_{name}", default))


CONFIG = Path(env("CONFIG", ROOT / "config.json"))
SECRETS = Path(env("SECRETS", CONFIG.parent / "secrets.env"))
CHECK_INTERVAL = max(5, int(env("CHECK_INTERVAL", "30")))
CHECK_TIMEOUT = float(env("CHECK_TIMEOUT", "6"))
DISKS = [p.strip() for p in env("DISKS", "/").split(",") if p.strip()]
SAMPLE_INTERVAL = 2
HISTORY_POINTS = 150   # 5 min de muestras de sistema
CHECK_POINTS = 120     # 1 h de comprobaciones a 30 s
MAX_EVENTS = 80
USER_AGENT = f"HomelabPanelJMTS/{VERSION}"
VAR = re.compile(r"\$\{([A-Z0-9_]+)\}")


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
    """Sustituye ${VAR}. Devuelve (texto, variables_que_faltan)."""
    missing = []

    def repl(match):
        found = os.environ.get(match.group(1))
        if not found:
            missing.append(match.group(1))
            return ""
        return found

    return VAR.sub(repl, str(value)), missing


def read_config():
    """config.json → dict. Acepta también el services.json antiguo (lista de páginas)."""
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


def read_checks(config=None):
    config = read_config() if config is None else config
    checks = []
    for index, item in enumerate(config.get("checks") or []):
        if not isinstance(item, dict):
            continue
        kind = "api" if item.get("kind") == "api" else "page"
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
            "verify_tls": item.get("verify_tls", True) is not False,
        })
    return checks


# ---------------------------------------------------------------- HTTP ----

class NoRedirect(HTTPRedirectHandler):
    """No seguir redirecciones: un 301/302 hacia el dominio público saldría a Internet.
    Lo que importa es que el servicio local respondió."""

    def redirect_request(self, *args, **kwargs):
        return None


def opener(verify_tls):
    # Proxmox, TrueNAS, NPM… suelen usar certificados autofirmados en la LAN.
    context = None if verify_tls else ssl._create_unverified_context()
    return build_opener(NoRedirect(), HTTPSHandler(context=context))


def http(url, headers=None, verify_tls=True, timeout=CHECK_TIMEOUT, method="GET"):
    """Devuelve (código, cuerpo_bytes, ms). Lanza URLError/OSError si no hay respuesta.

    Una cabecera "Host" permite probar un dominio por la IP local de NPM sin DNS ni Internet."""
    req = Request(url, headers={"User-Agent": USER_AGENT, **(headers or {})}, method=method)
    start = time.monotonic()
    try:
        with opener(verify_tls).open(req, timeout=timeout) as response:
            body = response.read(512 * 1024)
            code = response.status
    except HTTPError as error:
        code, body = error.code, error.read(64 * 1024) if error.fp else b""
    return code, body, round((time.monotonic() - start) * 1000)


def http_json(url, headers=None, verify_tls=True, timeout=10):
    code, body, ms = http(url, headers, verify_tls, timeout)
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


def record_event(source, ref, name, before, after, level, detail=""):
    with EVENTS_LOCK:
        EVENTS.appendleft({"ts": time.time(), "source": source, "id": ref, "service": name,
                           "from": before, "to": after, "level": level, "detail": detail})


def events():
    with EVENTS_LOCK:
        return list(EVENTS)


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
    if not url.startswith(("http://", "https://")):
        return "invalid", None, None, "La URL debe empezar por http:// o https://"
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
            return "up", ms, code, ""
        if code in (401, 403):
            return "auth", ms, code, auth_message(code)
        return ("down" if code >= 500 else "degraded"), ms, code, f"Esperaba {expect}, respondió {code}"
    if check["kind"] == "api":
        if code in (401, 403):
            return "auth", ms, code, auth_message(code)
        if code < 400:
            return "up", ms, code, ""
        return ("down" if code >= 500 else "degraded"), ms, code, f"HTTP {code}"
    # Páginas: un login (401/403) también es una página viva.
    return ("up" if code < 500 else "down"), ms, code, "" if code < 500 else f"HTTP {code}"


class CheckMonitor(threading.Thread):
    def __init__(self):
        super().__init__(daemon=True, name="checks")
        self.lock = threading.Lock()
        self.wake = threading.Event()
        self.state, self.history = {}, {}
        self.last_run, self.running = None, False

    def run_checks(self):
        checks = read_checks()
        with self.lock:
            self.running = True
        with ThreadPoolExecutor(max_workers=max(1, min(16, len(checks)))) as pool:
            results = list(pool.map(run_check, checks)) if checks else []
        ts = time.time()
        with self.lock:
            known = set()
            for check, (status, latency, code, detail) in zip(checks, results):
                cid = check["id"]
                known.add(cid)
                previous = self.state.get(cid, {})
                changed_at = previous.get("changed_at", ts)
                if previous.get("status") and previous["status"] != status:
                    changed_at = ts
                    level = "ok" if status == "up" else "error" if status == "down" else "warn"
                    record_event(check["kind"], cid, check["name"], previous["status"], status, level, detail)
                history = self.history.setdefault(cid, deque(maxlen=CHECK_POINTS))
                history.append((status, latency))
                public = {k: v for k, v in check.items() if k not in ("headers", "method")}
                self.state[cid] = {**public, "status": status, "latency": latency, "code": code, "detail": detail,
                                   "authenticated": bool(check["headers"]), "checked_at": ts, "changed_at": changed_at}
            for cid in list(self.state):
                if cid not in known:
                    self.state.pop(cid)
                    self.history.pop(cid, None)
            self.last_run, self.running = ts, False

    def run(self):
        while True:
            try:
                self.run_checks()
            except Exception as error:  # el monitor no puede morir
                print(f"checks: {error}")
                with self.lock:
                    self.running = False
            self.wake.wait(CHECK_INTERVAL)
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
            return items, self.last_run, self.running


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
        self.result = {"configured": False, "ok": None, "error": None, "hint": None, "updated_at": None, "data": None}

    def settings(self):
        value = read_config().get(self.key)
        return value if isinstance(value, dict) and value.get("enabled", True) else None

    def fetch(self, cfg):  # lo implementa cada integración
        raise NotImplementedError

    def poll(self):
        cfg = self.settings()
        if not cfg:
            with self.lock:
                self.result = {"configured": False, "ok": None, "error": None, "hint": None, "updated_at": time.time(), "data": None}
            return
        try:
            update = {"ok": True, "error": None, "hint": None, "data": self.fetch(cfg)}
        except IntegrationError as error:
            update = {"ok": False, "error": str(error), "hint": error.hint}
        except (URLError, TimeoutError, OSError) as error:
            update = {"ok": False, "error": f"Sin conexión: {getattr(error, 'reason', error)}", "hint": None}
        with self.lock:
            self.result = {**self.result, **update, "configured": True, "updated_at": time.time()}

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
        for r in rows:
            t = r.get("type")
            if t == "node":
                nodes.append({k: r.get(k) for k in ("node", "status", "cpu", "maxcpu", "mem", "maxmem", "disk", "maxdisk", "uptime")})
            elif t in ("qemu", "lxc") and not r.get("template"):
                guests.append({k: r.get(k) for k in ("vmid", "name", "node", "status", "cpu", "maxcpu", "mem", "maxmem", "uptime", "tags")} | {"type": t})
            elif t == "storage" and r.get("status") == "available":
                storage.append({k: r.get(k) for k in ("storage", "node", "disk", "maxdisk", "shared", "plugintype")})
        guests.sort(key=lambda g: (g["status"] != "running", g.get("vmid") or 0))
        nodes.sort(key=lambda n: n.get("node") or "")
        for g in guests:  # eventos de arranque / parada
            ref = f"{g['node']}/{g['vmid']}"
            before = self.guest_status.get(ref)
            if before and before != g["status"]:
                record_event("proxmox", ref, f"{g['vmid']} · {g.get('name') or ''}", before, g["status"],
                             "ok" if g["status"] == "running" else "warn")
            self.guest_status[ref] = g["status"]
        return {"latency": ms, "nodes": nodes, "guests": guests, "storage": storage}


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


class YouTube(Integration):
    key, interval = "youtube", 1800

    def fetch(self, cfg):
        (key,) = require(cfg, "api_key")
        channel = str(cfg.get("channel") or "").strip()
        if not channel:
            raise IntegrationError("Falta «channel» en config.json (ID UC… o @usuario)")
        api = "https://www.googleapis.com/youtube/v3"
        selector = {"forHandle": channel} if channel.startswith("@") else {"id": channel}
        code, data, _ = http_json(f"{api}/channels?{urlencode({'part': 'snippet,statistics,contentDetails', 'key': key, **selector})}")
        if code != 200:
            raise IntegrationError(auth_message(code), "API key de Google Cloud con YouTube Data API v3 habilitada.")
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
        return {"title": ch.get("snippet", {}).get("title"), "handle": ch.get("snippet", {}).get("customUrl"),
                "subscribers": int(stats.get("subscriberCount", 0)), "views": int(stats.get("viewCount", 0)),
                "videos": int(stats.get("videoCount", 0)), "latest": videos}


SAMPLER = SystemSampler()
CHECKS = CheckMonitor()
INTEGRATIONS = [Proxmox(), GitHub(), YouTube()]
BOOT_TIME = boot_time()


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


def snapshot():
    system, cpu_history = SAMPLER.snapshot()
    checks, last_run, running = CHECKS.snapshot()
    return {
        "version": VERSION,
        "host": os.uname().nodename,
        "ip": local_ip(),
        "timestamp": now_iso(),
        "panel": {"uptime": max(0, int(time.time() - BOOT_TIME)), "cpu": system["cpu"], "cores": os.cpu_count() or 1,
                  "load": [round(x, 2) for x in os.getloadavg()] if hasattr(os, "getloadavg") else [],
                  "memory": memory_stats(), "disks": disk_stats(), "net": system["net"], "cpu_history": cpu_history},
        "checks": checks,
        "summary": {"page": summarize(checks, "page"), "api": summarize(checks, "api"),
                    "last_check": last_run, "checking": running, "interval": CHECK_INTERVAL},
        "integrations": {i.key: i.snapshot() for i in INTEGRATIONS},
        "events": events(),
    }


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
            return self.send_json({"ok": True, "version": VERSION})
        if path == "/":
            self.path = "/index.html"
        super().do_GET()

    def do_POST(self):
        if self.path.split("?", 1)[0] == "/api/check":
            trigger_all()
            return self.send_json({"ok": True}, 202)
        self.send_error(404)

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
