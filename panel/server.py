#!/usr/bin/env python3
"""Small, dependency-free dashboard server for a mini PC / Linux host.

Two background threads keep the data warm so the touch screen never waits:
- the system sampler reads /proc and /sys every SAMPLE_INTERVAL seconds;
- the service monitor checks every URL in services.json every CHECK_INTERVAL
  seconds (in parallel) and records state changes as events.

The API contract is documented in WORKSHEET.md at the repository root.
"""

from __future__ import annotations

import json
import os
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
from urllib.request import Request, urlopen

VERSION = "2.0.0"
ROOT = Path(__file__).resolve().parent
STATIC = ROOT / "static"
CONFIG = Path(os.environ.get("PANEL_CONFIG", ROOT / "services.json"))
CHECK_INTERVAL = max(5, int(os.environ.get("PANEL_CHECK_INTERVAL", "30")))
SAMPLE_INTERVAL = 2
CHECK_TIMEOUT = float(os.environ.get("PANEL_CHECK_TIMEOUT", "4"))
DISKS = [p for p in os.environ.get("PANEL_DISKS", "/").split(",") if p.strip()]
HISTORY_POINTS = 150   # 5 min of system samples at 2 s
SERVICE_POINTS = 120   # 1 h of checks at 30 s
MAX_EVENTS = 60


def now_iso():
    return datetime.now(timezone.utc).isoformat()


# ---------------------------------------------------------------- config ----

def read_services():
    try:
        data = json.loads(CONFIG.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return []
    if isinstance(data, dict):
        data = data.get("services", [])
    if not isinstance(data, list):
        return []
    services = []
    for index, item in enumerate(data):
        if not isinstance(item, dict):
            continue
        url = str(item.get("url", "")).strip()
        services.append({
            "id": str(item.get("id") or f"svc-{index}"),
            "name": str(item.get("name") or url or "Servicio"),
            "url": url,
            "group": str(item.get("group") or "General"),
            "description": str(item.get("description") or ""),
            "icon": str(item.get("icon") or ""),
            "critical": bool(item.get("critical", False)),
            "verify_tls": item.get("verify_tls", True) is not False,
        })
    return services


# ---------------------------------------------------------------- system ----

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
    swap_total, swap_free = values.get("SwapTotal", 0), values.get("SwapFree", 0)
    used = total - available
    return {
        "total": total, "used": used, "percent": round(used / total * 100) if total else 0,
        "swap": {"total": swap_total, "used": swap_total - swap_free,
                 "percent": round((swap_total - swap_free) / swap_total * 100) if swap_total else 0},
    }


def disk_stats():
    disks = []
    for mount in DISKS:
        try:
            usage = shutil.disk_usage(mount.strip())
        except OSError:
            continue
        disks.append({"mount": mount.strip(), "total": usage.total, "used": usage.used,
                      "percent": round(usage.used / usage.total * 100) if usage.total else 0})
    return disks


def temperature():
    """Highest reading from thermal zones / hwmon, in °C, or None."""
    readings = []
    for pattern in ("/sys/class/thermal/thermal_zone*/temp", "/sys/class/hwmon/hwmon*/temp*_input"):
        for path in Path("/").glob(pattern.lstrip("/")):
            try:
                value = int(path.read_text().strip()) / 1000
            except (OSError, ValueError):
                continue
            if 0 < value < 130:
                readings.append(value)
    return round(max(readings), 1) if readings else None


def net_counters():
    """(iface, rx_bytes, tx_bytes) for the busiest non-loopback interface."""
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
        super().__init__(daemon=True, name="system-sampler")
        self.lock = threading.Lock()
        self.cpu_history = deque(maxlen=HISTORY_POINTS)
        self.mem_history = deque(maxlen=HISTORY_POINTS)
        self.state = {"cpu": 0, "net": None}
        self._cpu = cpu_times()
        self._net = net_counters()
        self._net_at = time.monotonic()

    def sample(self):
        cpu = 0
        current = cpu_times()
        if current and self._cpu:
            total, idle = current[0] - self._cpu[0], current[1] - self._cpu[1]
            cpu = round((total - idle) / total * 100) if total > 0 else 0
        self._cpu = current

        net = None
        counters, at = net_counters(), time.monotonic()
        if counters and self._net and counters[0] == self._net[0]:
            elapsed = max(at - self._net_at, 0.001)
            net = {"iface": counters[0],
                   "rx_rate": max(0, round((counters[1] - self._net[1]) / elapsed)),
                   "tx_rate": max(0, round((counters[2] - self._net[2]) / elapsed)),
                   "rx_total": counters[1], "tx_total": counters[2]}
        self._net, self._net_at = counters, at

        mem = memory_stats()
        with self.lock:
            self.state = {"cpu": cpu, "net": net}
            self.cpu_history.append(cpu)
            self.mem_history.append(mem["percent"])

    def run(self):
        while True:
            time.sleep(SAMPLE_INTERVAL)
            self.sample()

    def snapshot(self):
        with self.lock:
            return dict(self.state), list(self.cpu_history), list(self.mem_history)


# -------------------------------------------------------------- services ----

def check_service(service):
    url = service["url"]
    if not url.startswith(("http://", "https://")):
        return "invalid", None, None
    start = time.monotonic()
    try:
        req = Request(url, headers={"User-Agent": f"HomelabPanel/{VERSION}"}, method="GET")
        # Proxmox, TrueNAS y similares suelen usar certificados autofirmados.
        context = None if service.get("verify_tls", True) else ssl._create_unverified_context()
        with urlopen(req, timeout=CHECK_TIMEOUT, context=context) as response:
            code = response.status
    except HTTPError as error:
        code = error.code
    except (URLError, TimeoutError, OSError):
        return "down", None, None
    latency = round((time.monotonic() - start) * 1000)
    # Login-protected pages answer 401/403: the service is alive.
    return ("up" if code < 500 else "down"), latency, code


class ServiceMonitor(threading.Thread):
    def __init__(self):
        super().__init__(daemon=True, name="service-monitor")
        self.lock = threading.Lock()
        self.wake = threading.Event()
        self.state = {}       # id -> dict
        self.history = {}     # id -> deque[(ts, status, latency)]
        self.events = deque(maxlen=MAX_EVENTS)
        self.last_run = None
        self.running = False

    def trigger(self):
        self.wake.set()

    def run_checks(self):
        services = read_services()
        with self.lock:
            self.running = True
        with ThreadPoolExecutor(max_workers=max(1, min(16, len(services)))) as pool:
            results = list(pool.map(check_service, services)) if services else []
        ts = time.time()
        with self.lock:
            known = set()
            for service, (status, latency, code) in zip(services, results):
                sid = service["id"]
                known.add(sid)
                previous = self.state.get(sid, {})
                changed_at = previous.get("changed_at", ts)
                if previous.get("status") and previous["status"] != status:
                    changed_at = ts
                    self.events.appendleft({
                        "ts": ts, "service": service["name"], "id": sid,
                        "from": previous["status"], "to": status,
                        "level": "ok" if status == "up" else "error" if status == "down" else "warn",
                    })
                history = self.history.setdefault(sid, deque(maxlen=SERVICE_POINTS))
                history.append((ts, status, latency))
                self.state[sid] = {**service, "status": status, "latency": latency,
                                   "code": code, "checked_at": ts, "changed_at": changed_at}
            for sid in list(self.state):
                if sid not in known:
                    self.state.pop(sid)
                    self.history.pop(sid, None)
            self.last_run = ts
            self.running = False

    def run(self):
        while True:
            try:
                self.run_checks()
            except Exception as error:  # never let the monitor die
                print(f"service monitor error: {error}")
                with self.lock:
                    self.running = False
            self.wake.wait(CHECK_INTERVAL)
            self.wake.clear()

    def snapshot(self):
        with self.lock:
            services = []
            for sid, item in self.state.items():
                history = list(self.history.get(sid, []))
                checks = [h for h in history if h[1] != "invalid"]
                up = sum(1 for h in checks if h[1] == "up")
                services.append({
                    **item,
                    "uptime": round(up / len(checks) * 100, 1) if checks else None,
                    "history": [{"status": h[1], "latency": h[2]} for h in history[-40:]],
                })
            return services, list(self.events), self.last_run, self.running


SAMPLER = SystemSampler()
MONITOR = ServiceMonitor()
BOOT_TIME = boot_time()


def snapshot():
    system, cpu_history, mem_history = SAMPLER.snapshot()
    services, events, last_run, running = MONITOR.snapshot()
    load = [round(x, 2) for x in os.getloadavg()] if hasattr(os, "getloadavg") else []
    up = sum(1 for s in services if s["status"] == "up")
    down = [s for s in services if s["status"] == "down"]
    return {
        "version": VERSION,
        "host": os.uname().nodename,
        "ip": local_ip(),
        "timestamp": now_iso(),
        "uptime": max(0, int(time.time() - BOOT_TIME)),
        "cpu": system["cpu"],
        "cores": os.cpu_count() or 1,
        "load": load,
        "memory": memory_stats(),
        "disks": disk_stats(),
        "temperature": temperature(),
        "net": system["net"],
        "history": {"cpu": cpu_history, "memory": mem_history, "interval": SAMPLE_INTERVAL},
        "services": services,
        "summary": {
            "total": len(services), "up": up, "down": len(down),
            "critical_down": sum(1 for s in down if s["critical"]),
            "last_check": last_run, "checking": running, "interval": CHECK_INTERVAL,
        },
        "events": events,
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
            MONITOR.trigger()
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
    host = os.environ.get("PANEL_HOST", "0.0.0.0")
    port = int(os.environ.get("PANEL_PORT", "8080"))
    SAMPLER.start()
    MONITOR.start()
    server = ThreadingHTTPServer((host, port), Handler)
    server.daemon_threads = True
    print(f"mini PC Dashboard {VERSION} listening on http://{host}:{port}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopping dashboard")
        server.server_close()


if __name__ == "__main__":
    main()
