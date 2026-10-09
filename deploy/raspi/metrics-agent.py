#!/usr/bin/env python3
"""Read-only CPU and memory metrics endpoint for the Raspberry Pi dashboard."""
import json
import os
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

BIND = os.environ.get("RASPI_METRICS_BIND", "192.168.1.45")
PANEL_IP = os.environ.get("RASPI_METRICS_PANEL_IP", "192.168.1.30")
PORT = int(os.environ.get("RASPI_METRICS_PORT", "9123"))


def cpu_times():
    with open("/proc/stat", encoding="ascii") as src:
        fields = src.readline().split()[1:]
    values = [int(value) for value in fields]
    return sum(values), values[3] + (values[4] if len(values) > 4 else 0)


def metrics():
    before = cpu_times()
    time.sleep(0.2)
    after = cpu_times()
    total_delta = max(1, after[0] - before[0])
    idle_delta = after[1] - before[1]
    cpu = max(0.0, min(100.0, (total_delta - idle_delta) * 100 / total_delta))
    mem = {}
    with open("/proc/meminfo", encoding="ascii") as src:
        for line in src:
            key, _, value = line.partition(":")
            if key in ("MemTotal", "MemAvailable"):
                mem[key] = int(value.split()[0]) * 1024
    total = mem["MemTotal"]
    used = max(0, total - mem["MemAvailable"])
    return {"cpu_percent": round(cpu, 1), "memory_total": total, "memory_used": used,
            "sampled_at": int(time.time())}


class Handler(BaseHTTPRequestHandler):
    server_version = "RaspiMetrics/1.0"
    sys_version = ""

    def do_GET(self):
        if self.path != "/metrics" or self.client_address[0] != PANEL_IP:
            self.send_error(404)
            return
        body = json.dumps(metrics(), separators=(",", ":")).encode("ascii")
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *_args):
        pass


ThreadingHTTPServer((BIND, PORT), Handler).serve_forever()
