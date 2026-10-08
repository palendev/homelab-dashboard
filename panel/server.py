#!/usr/bin/env python3
"""Small, dependency-free dashboard server for a mini PC / Linux host."""

from __future__ import annotations

import json
import os
import shutil
import time
from datetime import datetime, timezone
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parent
CONFIG = Path(os.environ.get("PANEL_CONFIG", ROOT / "services.json"))
BOOT_TIME = time.time() - float(Path("/proc/uptime").read_text().split()[0]) if Path("/proc/uptime").exists() else time.time()


def read_services():
    try:
        data = json.loads(CONFIG.read_text(encoding="utf-8"))
        return data if isinstance(data, list) else []
    except (OSError, json.JSONDecodeError):
        return []


def memory_stats():
    values = {}
    try:
        for line in Path("/proc/meminfo").read_text().splitlines():
            key, value = line.split(":", 1)
            values[key] = int(value.strip().split()[0]) * 1024
        total, available = values["MemTotal"], values["MemAvailable"]
        used = total - available
        return {"total": total, "used": used, "percent": round(used / total * 100) if total else 0}
    except (OSError, KeyError, ValueError):
        return {"total": 0, "used": 0, "percent": 0}


def cpu_percent():
    def sample():
        fields = [int(x) for x in Path("/proc/stat").read_text().splitlines()[0].split()[1:]]
        return sum(fields), fields[3] + (fields[4] if len(fields) > 4 else 0)

    try:
        a_total, a_idle = sample()
        time.sleep(0.12)
        b_total, b_idle = sample()
        total, idle = b_total - a_total, b_idle - a_idle
        return round((total - idle) / total * 100) if total else 0
    except (OSError, ValueError, IndexError):
        return 0


def check_service(service):
    url = str(service.get("url", ""))
    if not url.startswith(("http://", "https://")):
        return {"name": service.get("name", "Servicio"), "url": url, "status": "invalid", "latency": None}
    start = time.monotonic()
    try:
        req = Request(url, headers={"User-Agent": "HomelabPanel/1.0"}, method="GET")
        with urlopen(req, timeout=3) as response:
            code = response.status
        status = "up" if code < 400 else "down"
    except HTTPError as error:
        status = "up" if error.code < 500 else "down"
    except (URLError, TimeoutError, OSError):
        status = "down"
    return {"name": service.get("name", url), "url": url, "status": status,
            "latency": round((time.monotonic() - start) * 1000)}


def snapshot():
    disk = shutil.disk_usage(ROOT)
    mem = memory_stats()
    uptime = max(0, int(time.time() - BOOT_TIME))
    return {
        "host": os.uname().nodename,
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "uptime": uptime,
        "cpu": cpu_percent(),
        "memory": mem,
        "disk": {"total": disk.total, "used": disk.used, "percent": round(disk.used / disk.total * 100) if disk.total else 0},
        "load": [round(x, 2) for x in os.getloadavg()] if hasattr(os, "getloadavg") else [],
        "services": [check_service(item) for item in read_services()],
    }


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def do_GET(self):
        if self.path == "/api/status":
            payload = json.dumps(snapshot()).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
            return
        if self.path == "/":
            self.path = "/index.html"
        super().do_GET()

    def log_message(self, fmt, *args):
        print("%s - %s" % (self.log_date_time_string(), fmt % args))


if __name__ == "__main__":
    host = os.environ.get("PANEL_HOST", "0.0.0.0")
    port = int(os.environ.get("PANEL_PORT", "8080"))
    server = ThreadingHTTPServer((host, port), Handler)
    print(f"mini PC Dashboard listening on http://{host}:{port}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopping dashboard")
        server.server_close()
