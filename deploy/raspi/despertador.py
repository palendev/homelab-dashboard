#!/usr/bin/env python3
"""Despertador del homelab (T-93): enciende equipos por Wake-on-LAN. Sin dependencias.

Corre en la Raspberry, que nunca se apaga. Dos públicos:

- El panel (solo desde PANEL_IP y con el token):
  - POST /despertar {"mac"} → paquete mágico a la LAN.
  - POST /equipos {"equipos": [...], "panel": url} → guarda la lista para la página de emergencia.
- Cualquier equipo de la LAN (la mini PC o el iPad cuando el panel está apagado):
  - GET / → página de emergencia para encender.
  - GET /estado → la lista y si cada equipo responde.
  - POST /encender {"id"} → enciende un equipo de la lista.
  Encender no rompe nada, por eso aquí no hay PIN. Esta página nunca apaga: eso solo se hace desde el panel.

En la PC el mismo programa hace de «apagador» (DESPERTADOR_APAGAR=1):
POST /apagar {"op": "shutdown"|"reboot"} desde PANEL_IP y con su token.
"""
import ipaddress
import json
import os
import socket
import subprocess
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

BIND = os.environ.get("DESPERTADOR_BIND", "0.0.0.0")
PORT = int(os.environ.get("DESPERTADOR_PORT", "9124"))
PANEL_IP = os.environ.get("DESPERTADOR_PANEL_IP", "192.168.1.30")
TOKEN_FILE = Path(os.environ.get("DESPERTADOR_TOKEN_FILE", "/etc/despertador/token"))
STATE = Path(os.environ.get("STATE_DIRECTORY", "/var/lib/despertador")) / "equipos.json"
APAGAR = os.environ.get("DESPERTADOR_APAGAR") == "1"
LOCK = threading.Lock()
ULTIMO = {}   # id → instante del último encendido pedido desde la página (uno cada 10 s)


def token():
    try:
        return TOKEN_FILE.read_text().strip()
    except OSError:
        return ""


def lista():
    try:
        data = json.loads(STATE.read_text())
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def mac_valida(mac):
    partes = str(mac or "").lower().split(":")
    return len(partes) == 6 and all(len(p) == 2 and all(c in "0123456789abcdef" for c in p) for p in partes)


def wol(mac):
    datos = b"\xff" * 6 + bytes.fromhex(mac.replace(":", "")) * 16
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
        destinos = {"255.255.255.255"}
        try:
            with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
                s.connect(("10.255.255.255", 1))
                destinos.add(s.getsockname()[0].rsplit(".", 1)[0] + ".255")
        except OSError:
            pass
        for _ in range(3):
            for destino in destinos:
                for puerto in (9, 7):
                    try:
                        sock.sendto(datos, (destino, puerto))
                    except OSError:
                        pass
            time.sleep(0.1)


def responde(eq):
    """Un vistazo rápido: algún puerto típico abierto o cerrado (pero que conteste)."""
    ip = eq.get("ip")
    if not ip:
        return None
    for puerto in (8006, 22, 80, 443, 445, 3389, 9123):
        try:
            with socket.create_connection((ip, puerto), timeout=0.4):
                return True
        except ConnectionRefusedError:
            return True
        except OSError:
            continue
    return False


PAGINA = """<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Encender el homelab</title><style>
:root{--bg:#07060b;--card:#121019;--line:#2a2540;--text:#f5f5f7;--dim:#9a94ad;--ok:#34c759;--warn:#ffb020;--accent:#8a2be2}
*{box-sizing:border-box}html,body{margin:0;height:100%;background:var(--bg);color:var(--text);font:16px system-ui,-apple-system,"Segoe UI",sans-serif}
main{height:100%;display:flex;flex-direction:column;gap:14px;padding:18px 22px;max-width:1280px;margin:0 auto}
header{display:flex;align-items:center;gap:14px}h1{margin:0;font-size:26px}header p{margin:0;color:var(--dim);font-size:15px;flex:1}
#panel{padding:8px 14px;border-radius:999px;border:1px solid var(--line);color:var(--dim);font-size:14px;white-space:nowrap}
#panel.vuelve{color:var(--ok);border-color:var(--ok)}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:14px;flex:1;min-height:0;overflow:auto;align-content:start}
.eq{background:var(--card);border:1px solid var(--line);border-radius:22px;padding:16px 18px;display:flex;flex-direction:column;gap:12px}
.eq b{font-size:21px}.eq small{color:var(--dim);font-size:14px}
.estado{display:flex;align-items:center;gap:8px;font-size:15px;color:var(--dim)}.estado i{width:11px;height:11px;border-radius:50%;background:#555}
.on .estado i{background:var(--ok)}.on .estado{color:var(--ok)}.wait .estado i{background:var(--warn)}.wait .estado{color:var(--warn)}
button{height:64px;border-radius:18px;border:0;font:600 19px system-ui,sans-serif;color:#fff;background:linear-gradient(135deg,#2f7bff,#8a2be2);cursor:pointer}
button:disabled{opacity:.35}button:active{filter:brightness(1.2)}
.vacio{color:var(--dim);font-size:18px;padding:40px;text-align:center}
</style></head><body><main>
<header><h1>Encender el homelab</h1><p>El panel no responde. Desde aquí puedes encender los equipos; el panel vuelve solo cuando arranque LAB01.</p><span id="panel">Buscando el panel…</span></header>
<section class="grid" id="lista"><div class="vacio">Cargando…</div></section>
</main><script>
const volver = new URLSearchParams(location.search).get('volver');
const esc = t => String(t).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
let datos = {equipos: []}, pedidos = {};
async function estado() {
  try { datos = await (await fetch('estado', {cache: 'no-store'})).json(); } catch (_) {}
  const l = document.getElementById('lista');
  if (!datos.equipos.length) { l.innerHTML = '<div class="vacio">Todavía no tengo la lista de equipos: el panel me la manda cuando está encendido.</div>'; return; }
  l.innerHTML = datos.equipos.map(e => {
    const espera = !e.encendido && pedidos[e.id] && Date.now() - pedidos[e.id] < 180000;
    return `<div class="eq ${e.encendido ? 'on' : espera ? 'wait' : ''}"><div><b>${esc(e.nombre)}</b><br><small>${e.tipo === 'proxmox' ? 'Nodo de Proxmox' : e.tipo === 'pc' ? 'PC' : 'Equipo'}</small></div>
      <span class="estado"><i></i>${e.encendido ? 'Encendido' : espera ? 'Encendiendo…' : e.encendido === false ? 'Apagado' : 'Sin datos'}</span>
      <button data-id="${esc(e.id)}" ${e.encendido ? 'disabled' : ''}>${e.encendido ? 'Ya está encendido' : 'Encender'}</button></div>`;
  }).join('');
}
document.addEventListener('click', async ev => {
  const b = ev.target.closest('button[data-id]'); if (!b) return;
  b.disabled = true; b.textContent = 'Enviando…';
  try { await fetch('encender', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({id: b.dataset.id})}); pedidos[b.dataset.id] = Date.now(); } catch (_) {}
  estado();
});
async function panel() {
  const url = volver || datos.panel;
  if (!url) return;
  try {
    await fetch(new URL('api/health', url.replace(/[?#].*$/, '').replace(/[^/]*$/, '')), {mode: 'no-cors', cache: 'no-store'});
    const p = document.getElementById('panel'); p.textContent = 'El panel volvió · abriendo…'; p.className = 'vuelve';
    setTimeout(() => { location.href = url; }, 2500);
  } catch (_) { document.getElementById('panel').textContent = 'Panel apagado'; }
}
estado(); panel();
setInterval(estado, 5000); setInterval(panel, 6000);
</script></body></html>"""


class Handler(BaseHTTPRequestHandler):
    server_version = "Despertador/1.0"
    sys_version = ""

    def responder(self, code, data, tipo="application/json"):
        body = data if isinstance(data, bytes) else json.dumps(data, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", tipo + ("; charset=utf-8" if tipo.startswith(("text/", "application/json")) else ""))
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def lan(self):
        try:
            return ipaddress.ip_address(self.client_address[0]).is_private
        except ValueError:
            return False

    def del_panel(self):
        t = token()
        return self.client_address[0] == PANEL_IP and t and self.headers.get("X-Despertador-Token") == t

    def cuerpo(self):
        try:
            n = int(self.headers.get("Content-Length", "0"))
            data = json.loads(self.rfile.read(n)) if 0 < n <= 32768 else None
        except (ValueError, UnicodeDecodeError):
            data = None
        return data if isinstance(data, dict) else None

    def do_GET(self):
        if not self.lan() or APAGAR:
            return self.send_error(404)
        ruta = self.path.split("?", 1)[0]
        if ruta == "/":
            return self.responder(200, PAGINA.encode(), "text/html")
        if ruta == "/estado":
            data = lista()
            eqs = data.get("equipos") or []
            with ThreadPoolExecutor(max_workers=8) as pool:
                vivos = list(pool.map(responde, eqs))
            return self.responder(200, {"panel": data.get("panel"), "equipos": [
                {"id": e.get("id"), "nombre": e.get("nombre"), "tipo": e.get("tipo"), "encendido": v} for e, v in zip(eqs, vivos)]})
        self.send_error(404)

    def do_POST(self):
        ruta, data = self.path.split("?", 1)[0], self.cuerpo()
        if data is None:
            return self.responder(400, {"error": "JSON inválido"})
        if ruta == "/apagar" and APAGAR:
            if not self.del_panel():
                return self.responder(401, {"error": "No autorizado"})
            op = {"shutdown": "poweroff", "reboot": "reboot"}.get(data.get("op"))
            if not op:
                return self.responder(400, {"error": "Operación no permitida"})
            self.responder(200, {"ok": True})
            threading.Timer(2, lambda: subprocess.run(["systemctl", op], check=False)).start()
            return None
        if APAGAR:
            return self.send_error(404)
        if ruta == "/despertar":
            if not self.del_panel():
                return self.responder(401, {"error": "No autorizado"})
            mac = str(data.get("mac", "")).lower()
            if not mac_valida(mac):
                return self.responder(400, {"error": "MAC inválida"})
            wol(mac)
            return self.responder(200, {"ok": True})
        if ruta == "/equipos":
            if not self.del_panel():
                return self.responder(401, {"error": "No autorizado"})
            eqs = [e for e in data.get("equipos") or [] if isinstance(e, dict) and mac_valida(e.get("mac")) and e.get("id")][:30]
            limpio = {"panel": str(data.get("panel") or "")[:200], "equipos": [
                {k: str(e.get(k) or "")[:60] or None for k in ("id", "nombre", "mac", "ip", "tipo")} for e in eqs]}
            STATE.parent.mkdir(parents=True, exist_ok=True)
            tmp = STATE.with_suffix(".tmp")
            tmp.write_text(json.dumps(limpio, ensure_ascii=False))
            os.replace(tmp, STATE)
            return self.responder(200, {"ok": True, "equipos": len(limpio["equipos"])})
        if ruta == "/encender":
            if not self.lan():
                return self.send_error(404)
            eq = next((e for e in lista().get("equipos") or [] if e.get("id") == data.get("id")), None)
            if not eq or not mac_valida(eq.get("mac")):
                return self.responder(404, {"error": "Ese equipo no está en la lista"})
            with LOCK:
                if time.time() - ULTIMO.get(eq["id"], 0) < 10:
                    return self.responder(429, {"error": "Espera unos segundos"})
                ULTIMO[eq["id"]] = time.time()
            wol(eq["mac"])
            return self.responder(200, {"ok": True})
        self.send_error(404)

    def log_message(self, *_args):
        pass


if __name__ == "__main__":
    ThreadingHTTPServer((BIND, PORT), Handler).serve_forever()
