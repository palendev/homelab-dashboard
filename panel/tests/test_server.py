"""Pruebas del servidor. Ejecutar desde panel/: python3 -m unittest discover tests"""

import json
import io
import os
import shutil
import sqlite3
import sys
import tempfile
import threading
import time
import unittest
from unittest.mock import Mock, patch
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from datetime import datetime
from pathlib import Path
from urllib import error
from urllib.request import Request, urlopen

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import server  # noqa: E402


class Fake(BaseHTTPRequestHandler):
    """Servidor de pruebas: /ok 200, /secreto exige 'Bearer bueno', /roto 500, /login 401."""

    def do_GET(self):
        if self.path == "/redir":  # a un dominio que no existe: si se siguiera, fallaría
            self.send_response(302)
            self.send_header("Location", "http://no-existe.invalid/")
            self.end_headers()
            return
        if self.path == "/rss.xml":
            body = (b'<?xml version="1.0"?><rss><channel>'
                    b'<item><title>Vieja</title><link>https://palen.dev/noticias/a/</link><pubDate>Mon, 05 Oct 2026 10:00:00 GMT</pubDate></item>'
                    b'<item><title>Nueva</title><link>https://palen.dev/noticias/b/</link><pubDate>Wed, 07 Oct 2026 10:00:00 GMT</pubDate><category>Linux</category>'
                    b'<description>&lt;p&gt;Linux 6.18 ya   est\xc3\xa1 aqu\xc3\xad. &lt;b&gt;Trae&lt;/b&gt; mejoras.&lt;/p&gt;</description></item>'
                    b'<item><title>Post</title><link>https://palen.dev/blog/c/</link><pubDate>Tue, 06 Oct 2026 10:00:00 GMT</pubDate></item>'
                    b'</channel></rss>')
            self.send_response(200 if self.headers.get("Host") == "palen.dev" else 404)
            self.end_headers()
            self.wfile.write(body)
            return
        if self.path in ("/blog", "/blog/"):
            body = b'<a href="/blog/c/">Blog C</a><a href="/blog/d/">Blog D</a>'
            self.send_response(200 if self.headers.get("Host") == "palen.dev" else 404)
            self.end_headers()
            self.wfile.write(body)
            return
        if self.path in ("/blog/c/", "/blog/d/"):
            body = b'<html><h1>Entrada C</h1></html>' if self.path.endswith("c/") else b'<html><h1>Entrada D</h1></html>'
            self.send_response(200 if self.headers.get("Host") == "palen.dev" else 404)
            self.end_headers()
            self.wfile.write(body)
            return
        if self.path == "/host":
            code = 200 if self.headers.get("Host") == "sitio.jmts.lan" else 404
        elif self.path == "/secreto":
            code = 200 if self.headers.get("Authorization") == "Bearer bueno" else 401
        else:
            code = {"/ok": 200, "/roto": 500, "/login": 401, "/nada": 404}.get(self.path, 404)
        self.send_response(code)
        self.end_headers()
        self.wfile.write(b"{}")

    def log_message(self, *args):
        pass


def start(handler):
    httpd = ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, f"http://127.0.0.1:{httpd.server_address[1]}"


class ResourceTests(unittest.TestCase):
    def test_http_error_body_is_closed(self):
        body = io.BytesIO(b"error body")
        response = error.HTTPError("http://local", 403, "Forbidden", {}, body)
        client = Mock()
        client.open.side_effect = response
        with patch.object(server, "opener", return_value=client):
            code, contents, _ = server.http("http://local")
        self.assertEqual((code, contents), (403, b"error body"))
        self.assertTrue(body.closed)

    def test_database_connection_closes_after_use(self):
        with tempfile.NamedTemporaryFile(suffix=".sqlite3") as fh:
            connection = sqlite3.connect(fh.name)
            with patch.object(server, "DATABASE_FILE", Path(fh.name)), patch.object(
                    server.sqlite3, "connect", return_value=connection):
                with server.database() as db:
                    self.assertEqual(db.execute("SELECT 1").fetchone(), (1,))
            with self.assertRaises(sqlite3.ProgrammingError):
                connection.execute("SELECT 1")


class ConfigTests(unittest.TestCase):
    def load(self, data):
        with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as fh:
            json.dump(data, fh)
        self.addCleanup(os.unlink, fh.name)
        server.CONFIG = Path(fh.name)
        return server.read_checks()

    def test_checks_are_normalized(self):
        checks = self.load({"checks": [{"name": "A", "url": "http://a"}, "basura", {"url": "http://b", "kind": "api", "group": "G"}]})
        self.assertEqual([c["name"] for c in checks], ["A", "http://b"])
        self.assertEqual([c["kind"] for c in checks], ["page", "api"])
        self.assertEqual(checks[0]["group"], "General")
        self.assertTrue(checks[0]["verify_tls"])

    def test_legacy_services_list(self):
        checks = self.load([{"name": "Viejo", "url": "http://v"}])
        self.assertEqual(checks[0]["kind"], "page")

    def test_lab_config_is_valid(self):
        server.CONFIG = Path(__file__).resolve().parents[1] / "config.lab.json"
        config = server.read_config()
        checks = server.read_checks(config)
        self.assertTrue(any(c["kind"] == "api" for c in checks))
        self.assertEqual(len({c["id"] for c in checks}), len(checks), "ids repetidos")
        for key in ("proxmox", "github", "youtube"):
            self.assertIn(key, config)
        # Cada check real se consulta por la LAN; la pestaña Red no prueba endpoints externos.
        for c in checks:
            self.assertRegex(c["url"], r"^(https?://192\.168\.1\.|tcp://192\.168\.|\$\{)", c["id"])
        # Las de infraestructura de las APIs van en la pestaña «Ocultas».
        self.assertTrue(all(c["hidden"] for c in checks if c["kind"] == "api" and c["group"] == "Infraestructura"))
        self.assertFalse(any("directo" in c["name"].lower() for c in checks), "sin duplicados «directo»")
        raspberry = next(c for c in checks if c["id"] == "raspi-adguard")
        self.assertEqual(raspberry["metrics_url"], "http://192.168.1.45:9123/metrics")

    def test_hidden_ip_and_server_kind(self):
        checks = self.load({"checks": [{"url": "tcp://192.168.1.60:22", "kind": "server", "os": "Debian 12", "ip": "192.168.1.60"},
                                       {"url": "http://a", "hidden": True}]})
        self.assertEqual([c["kind"] for c in checks], ["server", "page"])
        self.assertEqual(self.load({"checks": [{"url": "tcp://192.168.1.1:443", "kind": "net"}]})[0]["kind"], "net")
        self.assertEqual((checks[0]["os"], checks[0]["ip"]), ("Debian 12", "192.168.1.60"))
        self.assertEqual([c["hidden"] for c in checks], [False, True])

    def test_server_metrics_are_lan_only_and_validated(self):
        payload = {"cpu_percent": 37.2, "memory_total": 1024, "memory_used": 512, "sampled_at": 123,
                   "network": {"iface": "eth0", "rx_rate": 1200, "tx_rate": 450}}
        with patch.object(server, "http_json", return_value=(200, payload, 5)) as request:
            result = server.read_server_metrics({"kind": "server", "metrics_url": "http://192.168.1.45:9123/metrics"})
        self.assertEqual(result, {"cpu_percent": 37.2, "memory_total": 1024, "memory_used": 512,
                                  "memory_percent": 50.0, "sampled_at": 123,
                                  "network": {"iface": "eth0", "rx_rate": 1200.0, "tx_rate": 450.0,
                                              "source": "Contadores de interfaz del equipo"}})
        request.assert_called_once()
        with patch.object(server, "http_json") as request:
            self.assertIsNone(server.read_server_metrics({"kind": "server", "metrics_url": "http://example.com/metrics"}))
        request.assert_not_called()


class YouTubeErrorTests(unittest.TestCase):
    def test_upstream_google_error_is_actionable_and_does_not_echo_key(self):
        key = "private-api-key"
        body = {"error": {"message": "API key not valid. Please pass a valid API key.",
                           "errors": [{"reason": "keyInvalid"}]}}
        with patch.object(server, "http_json", return_value=(400, body, 1)):
            with self.assertRaises(server.IntegrationError) as caught:
                server.YouTube().fetch({"api_key": key, "channel": "@JordanTechRD"})
        self.assertIn("keyInvalid", str(caught.exception))
        self.assertNotIn(key, str(caught.exception))

    def test_expand_reports_missing(self):
        os.environ["PANEL_TEST_OK"] = "x"
        self.assertEqual(server.expand("a${PANEL_TEST_OK}b"), ("axb", []))
        self.assertEqual(server.expand("${PANEL_TEST_NO}")[1], ["PANEL_TEST_NO"])


class CheckTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.httpd, cls.base = start(Fake)
        os.environ["PANEL_TEST_TOKEN"] = "bueno"
        os.environ["PANEL_TEST_MALO"] = "malo"

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()

    def run_check(self, **item):
        return server.run_check(server.read_checks({"checks": [item]})[0])

    def test_page_states(self):
        self.assertEqual(self.run_check(url=self.base + "/ok")[0], "up")
        self.assertEqual(self.run_check(url=self.base + "/login")[0], "up")   # login = página viva
        self.assertEqual(self.run_check(url=self.base + "/roto")[0], "down")

    def test_api_permissions(self):
        ok = self.run_check(kind="api", url=self.base + "/secreto", headers={"Authorization": "Bearer ${PANEL_TEST_TOKEN}"}, expect=200)
        bad = self.run_check(kind="api", url=self.base + "/secreto", headers={"Authorization": "Bearer ${PANEL_TEST_MALO}"}, expect=200)
        missing = self.run_check(kind="api", url=self.base + "/secreto", headers={"Authorization": "Bearer ${PANEL_TEST_FALTA}"})
        self.assertEqual(ok[0], "up")
        self.assertEqual((bad[0], bad[2]), ("auth", 401))
        self.assertEqual(missing[0], "config")
        self.assertIn("PANEL_TEST_FALTA", missing[3])

    def test_local_only_no_redirects_and_host_header(self):
        redir = self.run_check(url=self.base + "/redir")
        self.assertEqual((redir[0], redir[2]), ("up", 302))  # respondió el servicio local; no salimos a Internet
        via_npm = self.run_check(kind="api", url=self.base + "/host", headers={"Host": "sitio.jmts.lan"}, expect=200)
        self.assertEqual(via_npm[0], "up")

    def test_tcp_server_check(self):
        port = self.httpd.server_address[1]
        up = self.run_check(kind="server", url=f"tcp://127.0.0.1:{port}")
        self.assertEqual(up[0], "up")
        self.assertIsNotNone(up[1])
        self.assertEqual(self.run_check(kind="server", url="tcp://127.0.0.1:1")[0], "down")

    def test_slow_only_alerts_after_three_in_a_row(self):
        checks = server.read_checks({"checks": [{"id": "web", "url": "http://x/"}]})
        slow = (("degraded", 900, 200, "Latencia alta · 900 ms (umbral 500 ms)"), None)
        fast = (("up", 20, 200, ""), None)
        with patch.object(server, "STORE") as store, patch.object(server, "read_checks", return_value=checks), \
                patch.object(server, "record_event"):
            store.check_history.return_value = {}
            monitor = server.CheckMonitor()
            seen = []
            for result in (slow, slow, fast, slow, slow, slow):
                with patch.object(server, "run_check_bundle", return_value=result):
                    monitor.run_checks()
                seen.append(monitor.state["web"]["status"])
        self.assertEqual(seen, ["up", "up", "up", "up", "up", "degraded"])

    def test_api_unexpected_and_invalid(self):
        self.assertEqual(self.run_check(kind="api", url=self.base + "/nada", expect=200)[0], "degraded")
        self.assertEqual(self.run_check(url="ftp://x")[0], "invalid")
        self.assertEqual(self.run_check(url="http://127.0.0.1:1/")[0], "down")


class FakeMeta(BaseHTTPRequestHandler):
    """Graph API mínima: /me (IG), /me/accounts (FB), media, comentarios y conversaciones."""
    NOW = 1_800_000_000

    def do_GET(self):
        path, _, query = self.path.partition("?")
        stamp = lambda ago: time.strftime("%Y-%m-%dT%H:%M:%S+0000", time.gmtime(self.NOW - ago))
        routes = {
            "/me": {"username": "palen.dev", "followers_count": 1240, "media_count": 31},
            "/17841/": {"username": "jmts.rd", "followers_count": 3870, "media_count": 80},
            "/me/accounts": {"data": [{"id": "page1", "access_token": "PAGE", "instagram_business_account": {"id": "17841", "username": "jmts.rd"}}]},
            "/me/media": {"data": [{"id": "m1", "comments_count": 3}, {"id": "m2", "comments_count": 0}]},
            "/17841/media": {"data": [{"id": "m1", "comments_count": 3}]},
            "/m1/comments": {"data": [{"timestamp": stamp(600)}, {"timestamp": stamp(3600)}, {"timestamp": stamp(3 * 86400)}]},
            "/me/conversations": {"data": [{"updated_time": stamp(120)}, {"updated_time": stamp(5 * 86400)}]},
        }
        key = path if path in routes else path.rstrip("/") + "/"
        body = routes.get(path) or routes.get(key)
        if "MALO" in query:
            code, body = 400, {"error": {"code": 190, "message": "Invalid OAuth access token"}}
        elif path == "/page1/conversations":
            code, body = 403, {"error": {"code": 200, "message": "Requires instagram_manage_messages"}}
        else:
            code = 200 if body is not None else 404
        payload = json.dumps(body or {}).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(payload)

    def log_message(self, *args):
        pass


class SocialTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.httpd, cls.base = start(FakeMeta)

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()

    def test_instagram_login_token(self):
        stats = server.instagram_stats("IGQ-bueno", "@palen.dev", api=self.base, now=FakeMeta.NOW)
        self.assertEqual((stats["followers"], stats["new_comments"], stats["new_messages"]), (1240, 2, 1))
        self.assertEqual(stats["note"], "")

    def test_facebook_token_finds_linked_page_and_reports_missing_permission(self):
        stats = server.instagram_stats("EAA-bueno", "@jmts.rd", api=self.base, now=FakeMeta.NOW)
        self.assertEqual((stats["handle"], stats["followers"], stats["new_comments"]), ("@jmts.rd", 3870, 2))
        self.assertIsNone(stats["new_messages"])            # sin permiso de mensajes: nada inventado
        self.assertIn("mensajes", stats["note"])
        with self.assertRaises(server.IntegrationError):
            server.instagram_stats("EAA-bueno", "@otra.cuenta", api=self.base)

    def test_expired_token_is_explained(self):
        with self.assertRaisesRegex(server.IntegrationError, "caducado"):
            server.instagram_stats("IGQ-MALO", api=self.base)

    def test_tiktok_without_authorization(self):
        with tempfile.TemporaryDirectory() as tmp:
            old, server.DATA_DIR = server.DATA_DIR, Path(tmp)
            self.addCleanup(setattr, server, "DATA_DIR", old)
            with self.assertRaisesRegex(server.IntegrationError, "autorizar TikTok"):
                server.tiktok_stats("tt-palendev", "k", "s")


class IntegrationTests(unittest.TestCase):
    def test_social_accounts_listed_until_connected(self):
        data = server.Social().fetch({"accounts": [{"id": "ig", "network": "instagram", "name": "palen.dev", "handle": "@palen.dev",
                                                    "token": "${IG_PALENDEV_TOKEN}"},
                                                   {"network": "x"}, {"network": "myspace"}, "basura"]})
        self.assertEqual([a["id"] for a in data["accounts"]], ["ig"])
        acc = data["accounts"][0]
        self.assertFalse(acc["connected"])
        self.assertIsNone(acc["followers"])        # nunca se inventan cifras
        self.assertIn("IG_PALENDEV_TOKEN", acc["error"])
        pending = server.Social().fetch({"accounts": [{"id": "jmf", "network": "instagram", "pending": True}]})["accounts"][0]
        self.assertEqual((pending["pending"], pending["error"]), (True, "Cuenta por crear"))

    def test_youtube_avatar_only_from_google_and_real_images(self):
        self.assertEqual(server.image_type(b"\xff\xd8\xff\xe0rest"), "image/jpeg")
        self.assertEqual(server.image_type(b"\x89PNG\r\n\x1a\nrest"), "image/png")
        self.assertIsNone(server.image_type(b"<html>no</html>"))
        yt = server.YouTube()
        # Solo se descarga de los servidores de imágenes de Google y por https.
        self.assertIsNone(yt.cache_avatar("http://yt3.ggpht.com/a.jpg"))
        self.assertIsNone(yt.cache_avatar("https://evil.example/a.jpg"))

    def test_opnsense_interface_counters_become_real_rates(self):
        integration = server.OPNsense()
        payloads = [
            {"interfaces": {"wan": {"bytes received": "1000", "bytes transmitted": "500", "name": "WAN"}}},
            {"interfaces": {"wan": {"bytes received": "6000", "bytes transmitted": "1500", "name": "WAN"}}},
        ]
        with patch.object(server, "http_json", side_effect=[(200, payloads[0], 2), (200, payloads[1], 2)]) as request, \
             patch.object(server.time, "monotonic", side_effect=[10.0, 15.0]):
            first = integration.fetch({"url": "https://192.168.1.1", "key": "read-key", "secret": "read-secret"})
            second = integration.fetch({"url": "https://192.168.1.1", "key": "read-key", "secret": "read-secret"})
        self.assertIsNone(first["interfaces"][0]["rx_rate"])
        self.assertEqual((second["interfaces"][0]["rx_rate"], second["interfaces"][0]["tx_rate"]), (1000, 200))
        self.assertEqual(request.call_args.args[0], "https://192.168.1.1/api/diagnostics/traffic/interface")
        self.assertEqual(request.call_args.args[1]["Authorization"], "Basic cmVhZC1rZXk6cmVhZC1zZWNyZXQ=")

    def test_opnsense_sse_counter_names_remain_supported(self):
        integration = server.OPNsense()
        with patch.object(server, "http_json", return_value=(200, {
            "interfaces": {"lan": {"inbytes": 1234, "outbytes": 567, "name": "LAN"}}
        }, 2)), patch.object(server.time, "monotonic", return_value=10.0):
            result = integration.fetch({"url": "https://192.168.1.1", "key": "read-key", "secret": "read-secret"})
        self.assertEqual(result["interfaces"][0]["id"], "lan")
        self.assertEqual(result["interfaces"][0]["name"], "LAN")

    def test_proxmox_rrd_and_missing_ip_queries_are_rate_limited(self):
        pve = server.Proxmox()
        resources = [
            {"type": "node", "node": "lab01", "status": "online"},
            {"type": "node", "node": "sunny", "status": "online"},
            {"type": "qemu", "vmid": 110, "node": "lab01", "status": "running", "uptime": 900},
        ]
        calls = {"rrd": 0, "ip": 0}

        def fake_http_json(url, *args, **kwargs):
            if url.endswith("/cluster/resources"):
                return 200, {"data": resources}, 1
            if "rrddata?" in url:
                calls["rrd"] += 1
                return 200, {"data": []}, 1
            if "/agent/network-get-interfaces" in url or url.endswith("/config"):
                calls["ip"] += 1
                return 200, {"data": {}}, 1
            return 200, {"data": []}, 1

        pve.ips_refreshed_at = time.time()
        pve.guest_status["lab01/110"] = "running"
        pve.guest_ip_attempts["lab01/110"] = time.time()
        with patch.object(server, "http_json", side_effect=fake_http_json):
            pve.fetch({"url": "https://pve.local:8006", "token": "panel@pve!read=secret"})
            first_rrd_count = calls["rrd"]
            self.assertEqual(first_rrd_count, 3)  # 2 nodos y 1 VM
            pve.fetch({"url": "https://pve.local:8006", "token": "panel@pve!read=secret"})

        self.assertEqual(calls["rrd"], first_rrd_count)
        self.assertEqual(calls["ip"], 0)

    def test_network_counter_delta_is_rate_and_ignores_reset(self):
        rates = server.counter_rates(1800, 900, (10.0, 1000, 600), now=12.0)
        self.assertEqual(rates["rx_rate"], 400)
        self.assertEqual(rates["tx_rate"], 150)
        self.assertIsNone(server.counter_rates(100, 900, (10.0, 1000, 600), now=12.0))
        self.assertIsNone(server.counter_rates(1800, 900, (0.0, 1000, 600), now=60.0))

    def test_network_map_resolves_named_devices_from_arp(self):
        with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as fh:
            json.dump({"network": {"isp": {"name": "Internet"}, "devices": [
                {"id": "pi", "name": "Raspberry Pi", "mac": "aa:bb:cc:dd:ee:ff"}] }}, fh)
        self.addCleanup(os.unlink, fh.name)
        old_config = server.CONFIG
        self.addCleanup(setattr, server, "CONFIG", old_config)
        server.CONFIG = Path(fh.name)
        with patch.object(server, "arp_table", return_value={"aa:bb:cc:dd:ee:ff": "192.168.1.45"}):
            data = server.network_map()
        self.assertEqual(data["devices"][0]["ip"], "192.168.1.45")
        self.assertTrue(data["devices"][0]["observed"])
        self.assertIsNone(data["devices"][0]["network"])

    def test_proxmox_exposes_guest_counter_rates(self):
        pve = server.Proxmox()
        self.assertIsNone(pve._resource_network("lab01/110", {"netin": 1000, "netout": 500}))
        pve.net_counters["lab01/110"] = (100.0, 1000, 500)
        with patch.object(server.time, "monotonic", return_value=102.0):
            value = pve._resource_network("lab01/110", {"netin": 3000, "netout": 1500})
        self.assertEqual(value["rx_rate"], 1000)
        self.assertEqual(value["tx_rate"], 500)

    def test_proxmox_task_log_is_limited_to_known_vzdump(self):
        pve = server.Proxmox()
        pve.result = {"data": {"backups": [{"node": "sunny", "type": "vzdump", "upid": "UPID:sunny:123"}]}}
        with patch.object(server, "read_config", return_value={"proxmox": {"url": "https://pve", "token": "test-token", "verify_tls": False}}), \
             patch.object(server, "http_json", return_value=(200, {"data": [{"t": "INFO: starting backup"}, {"t": "TASK OK"}]}, 1)) as request:
            self.assertEqual(pve.task_log("sunny", "UPID:sunny:123"), ["INFO: starting backup", "TASK OK"])
            self.assertIn("tasks/UPID%3Asunny%3A123/log", request.call_args.args[0])
        with self.assertRaises(server.IntegrationError):
            pve.task_log("lab01", "UPID:sunny:123")

    def test_proxmox_ips_exclude_loopback_and_link_local(self):
        self.assertEqual(server.Proxmox._ip_values({"data": [
            {"ip-addresses": [{"ip-address": "192.168.1.30"}, {"ip-address": "127.0.0.1"}, {"ip-address": "169.254.2.1"}]}
        ]}), ["192.168.1.30"])

    def test_palendev_rss_without_cms_token(self):
        httpd, base = start(Fake)
        self.addCleanup(httpd.server_close)
        self.addCleanup(httpd.shutdown)
        data = server.PalenDev().fetch({"url": base, "host": "palen.dev", "token": "${PANEL_TEST_SIN_TOKEN}"})
        self.assertEqual([p["title"] for p in data["posts"]], ["Nueva", "Vieja", "Entrada C", "Entrada D"])
        self.assertEqual([p["title"] for p in data["blog_posts"]], ["Entrada C", "Entrada D"])
        self.assertGreater(data["last_news"], data["last_blog"])
        nueva = data["posts"][0]
        self.assertEqual((nueva["path"], nueva["summary"]), ("/noticias/b/", "Linux 6.18 ya está aquí. Trae mejoras."))
        self.assertEqual(data["posts"][1]["summary"], "")   # sin description: vacío, nunca inventado
        self.assertEqual(len(data["por_dia"]), 7)   # una semana, aunque las noticias de prueba sean más viejas
        self.assertTrue(all(set(x) == {"fecha", "n"} for x in data["por_dia"]))
        self.assertIsNone(data["cms"])
        self.assertIn("PALENDEV_PANEL_TOKEN", data["cms_error"])

    def test_palendev_reports_cms_token_not_configured(self):
        httpd, base = start(Fake)
        self.addCleanup(httpd.server_close)
        self.addCleanup(httpd.shutdown)
        os.environ["PANEL_TEST_TOKEN"] = "token-de-prueba"
        self.addCleanup(os.environ.pop, "PANEL_TEST_TOKEN", None)
        with patch.object(server, "http_json", return_value=(404, {}, 1)):
            data = server.PalenDev().fetch({"url": base, "host": "palen.dev", "token": "${PANEL_TEST_TOKEN}"})
        self.assertIsNone(data["cms"])
        self.assertIn("configura PANEL_TOKEN en el CMS", data["cms_error"])

    def test_palendev_preserves_total_and_newsletter_subscriber_counts(self):
        os.environ["PANEL_TEST_TOKEN"] = "token-de-prueba"
        self.addCleanup(os.environ.pop, "PANEL_TEST_TOKEN", None)
        rss = b'<rss><channel><item><title>Noticia</title><pubDate>Fri, 09 Oct 2026 12:00:00 GMT</pubDate></item></channel></rss>'
        cms = {"suscriptores": {"confirmado": 1, "pendiente": 1, "baja": 0},
               "listas": {"newsletter": {"confirmado": 0, "pendiente": 1, "baja": 0}}}
        with patch.object(server, "http", side_effect=[(200, rss, 1), (404, b"", 1)]), \
             patch.object(server, "http_json", return_value=(200, cms, 1)):
            data = server.PalenDev().fetch({"url": "http://palen", "host": "palen.dev", "token": "${PANEL_TEST_TOKEN}"})
        self.assertEqual(data["cms"]["suscriptores"]["confirmado"], 1)
        self.assertEqual(data["cms"]["listas"]["newsletter"]["confirmado"], 0)
        self.assertEqual(data["cms"]["listas"]["newsletter"]["pendiente"], 1)

    def test_shared_storage_counted_once(self):
        storage = [{"storage": "truenas", "node": "lab01", "shared": 1, "disk": 1, "maxdisk": 10},
                   {"storage": "truenas", "node": "sunny", "shared": 1, "disk": 1, "maxdisk": 10},
                   {"storage": "local-lvm", "node": "lab01", "shared": 0, "disk": 1, "maxdisk": 5},
                   {"storage": "local-lvm", "node": "sunny", "shared": 0, "disk": 1, "maxdisk": 5}]
        self.assertEqual(sum(s["maxdisk"] for s in server.Proxmox.unique_storage(storage)), 20)

    def test_unconfigured_integration(self):
        with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as fh:
            json.dump({"checks": []}, fh)
        self.addCleanup(os.unlink, fh.name)
        server.CONFIG = Path(fh.name)
        gh = server.GitHub()
        gh.poll()
        self.assertFalse(gh.snapshot()["configured"])
        self.assertFalse(gh.snapshot()["enabled"])

    def test_missing_secret_is_reported(self):
        with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as fh:
            json.dump({"proxmox": {"url": "https://x:8006", "token": "${PANEL_TEST_SIN_TOKEN}"}}, fh)
        self.addCleanup(os.unlink, fh.name)
        server.CONFIG = Path(fh.name)
        pve = server.Proxmox()
        pve.poll()
        snap = pve.snapshot()
        self.assertTrue(snap["configured"])
        self.assertTrue(snap["enabled"])
        self.assertFalse(snap["ok"])
        self.assertIn("PANEL_TEST_SIN_TOKEN", snap["error"])


class ActionEndpointTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.httpd = ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
        threading.Thread(target=cls.httpd.serve_forever, daemon=True).start()
        cls.base = f"http://127.0.0.1:{cls.httpd.server_address[1]}"

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()

    def post(self, payload, header=True):
        req = Request(self.base + "/api/unlock", data=json.dumps(payload).encode(), method="POST",
                                     headers={"Content-Type": "application/json", **({"X-Panel": "1"} if header else {})})
        try:
            response = urlopen(req, timeout=2)
        except error.HTTPError as err:
            response = err
        self.addCleanup(response.close)
        return response

    def test_unlock_requires_same_origin_header_and_pin(self):
        old = os.environ.get("PANEL_PIN")
        os.environ["PANEL_PIN"] = "246810"
        self.addCleanup(lambda: os.environ.pop("PANEL_PIN", None) if old is None else os.environ.__setitem__("PANEL_PIN", old))
        self.assertEqual(self.post({"pin": "246810"}, header=False).code, 403)
        self.assertEqual(self.post({"pin": "000000"}).code, 401)
        response = self.post({"pin": "246810"})
        self.assertEqual(response.code, 200)
        self.assertEqual(json.load(response)["expires_in"], 300)


class FakeSistema(BaseHTTPRequestHandler):
    """sistema-jmts simulado: /api/panel/estado exige x-panel-token correcto."""
    TOKEN = "t" * 48
    BODY = {"version": 1, "hora": "2026-10-27T19:00:00Z", "ventas": {"hoy": {"facturas": 3, "total": 1250000, "sinItbis": 1059322}},
            "caja": {"abierta": True, "desde": "2026-10-27T12:00:00Z", "fondoInicial": 200000, "efectivoEsperado": 650000},
            "reparaciones": {"enTaller": 4, "porEstado": {"LISTO": 2}, "listas": 2, "atrasadas": 1}, "devolucionesPorAprobar": 1,
            "secuencias": [{"tipo": "B01", "vencimiento": "2026-11-01T03:59:00.000Z", "restantes": 40, "alertaRestantes": 50},
                           {"tipo": "B02", "vencimiento": None, "restantes": None, "alertaRestantes": 50}]}

    def do_GET(self):
        ok = self.path == "/api/panel/estado" and self.headers.get("x-panel-token") == self.TOKEN
        self.send_response(200 if ok else 401)
        self.end_headers()
        self.wfile.write(json.dumps(self.BODY if ok else {"error": "No autorizado"}).encode())

    def log_message(self, *args):
        pass


class NegocioYFechasTests(unittest.TestCase):
    """T-60: resumen del negocio (apagado por defecto; se activa en config y Ajustes)."""
    def setUp(self):
        self.httpd, self.base = start(FakeSistema)
        self.addCleanup(self.httpd.server_close)
        self.addCleanup(self.httpd.shutdown)
        os.environ["PANEL_TEST_SISTEMA"] = FakeSistema.TOKEN
        self.addCleanup(os.environ.pop, "PANEL_TEST_SISTEMA", None)

    def test_lee_el_resumen_con_su_token(self):
        data = server.Negocio().fetch({"url": self.base, "token": "${PANEL_TEST_SISTEMA}"})
        self.assertEqual((data["ventas"]["hoy"]["facturas"], data["reparaciones"]["listas"]), (3, 2))
        with self.assertRaises(server.IntegrationError) as caught:
            server.Negocio().fetch({"url": self.base, "token": "malo"})
        self.assertIn("401", str(caught.exception))


class PestanasYCasaAjustesTests(unittest.TestCase):
    """T-83/T-77: pestañas ocultas y equipos de Home Assistant se guardan en los ajustes del servidor."""
    @classmethod
    def setUpClass(cls):
        cls.httpd = ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
        threading.Thread(target=cls.httpd.serve_forever, daemon=True).start()
        cls.base = f"http://127.0.0.1:{cls.httpd.server_address[1]}"

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        p = patch.object(server, "SETTINGS_FILE", Path(tmp.name) / "settings.json")
        p.start()
        self.addCleanup(p.stop)

    def save(self, settings):
        req = Request(self.base + "/api/settings", data=json.dumps({"settings": settings}).encode(), method="POST",
                      headers={"Content-Type": "application/json", "X-Panel": "1"})
        try:
            response = urlopen(req, timeout=2)
        except error.HTTPError as err:
            response = err
        self.addCleanup(response.close)
        return response.code, json.load(response)

    def test_negocio_oculto_por_defecto(self):
        self.assertEqual(server.read_settings()["hiddenTabs"], ["negocio"])

    def test_ocultar_y_mostrar_pestanas(self):
        code, body = self.save({"hiddenTabs": ["canal", "red", "canal"]})
        self.assertEqual((code, body["settings"]["hiddenTabs"]), (200, ["canal", "red"]))
        self.assertEqual(self.save({"hiddenTabs": ["inicio"]})[0], 400)    # sin Inicio no hay cómo volver
        self.assertEqual(self.save({"hiddenTabs": ["<script>"]})[0], 400)
        self.assertEqual(self.save({"hiddenTabs": []})[1]["settings"]["hiddenTabs"], [])

    def test_omitir_avisos(self):
        code, body = self.save({"silenced": {"check:jordan-pc": {"nombre": "PC de Jordan", "hasta": None},
                                             "Fecha clave:x": {"nombre": "x", "hasta": 1793200000}}})
        self.assertEqual(code, 200)
        self.assertEqual(body["settings"]["silenced"]["check:jordan-pc"]["hasta"], None)
        self.assertEqual(self.save({"silenced": {"<script>": {"hasta": None}}})[0], 400)
        self.assertEqual(self.save({"silenced": {"check:a": {"hasta": "mañana"}}})[0], 400)
        self.assertEqual(self.save({"silenced": {}})[1]["settings"]["silenced"], {})

    def test_yayen_no_pasea_salvo_que_se_active(self):
        """T-103: Yayen se queda en su sitio por defecto; el paseo se activa en Ajustes."""
        self.assertIs(server.DEFAULT_SETTINGS["yayenPasea"], False)
        code, body = self.save({"yayenPasea": True})
        self.assertEqual((code, body["settings"]["yayenPasea"]), (200, True))
        self.assertIs(self.save({"yayenPasea": False})[1]["settings"]["yayenPasea"], False)

    def test_apagado_intencional_y_lista_de_equipos(self):
        """T-93: tras apagar desde el panel se omiten solos los avisos nuevos; la lista de equipos se valida."""
        code, body = self.save({"apagadoIntencional": {"hasta": time.time() + 600, "motivo": "Apagar sunny", "antes": ["check:web"]}})
        self.assertEqual((code, body["settings"]["apagadoIntencional"]["antes"]), (200, ["check:web"]))
        self.assertEqual(self.save({"apagadoIntencional": {"hasta": "luego"}})[0], 400)
        self.assertNotIn("apagadoIntencional", self.save({"apagadoIntencional": None})[1]["settings"])
        body = self.save({"silenced": {"Servidor:Nodo sunny": {"nombre": "Nodo sunny", "hasta": None, "apagado": True}}})[1]
        desde = body["settings"]["silenced"]["Servidor:Nodo sunny"]["desde"]
        self.assertTrue(body["settings"]["silenced"]["Servidor:Nodo sunny"]["apagado"])
        time.sleep(0.05)
        again = self.save({"silenced": {"Servidor:Nodo sunny": {"nombre": "Nodo sunny", "hasta": None, "apagado": True}}})[1]
        self.assertEqual(again["settings"]["silenced"]["Servidor:Nodo sunny"]["desde"], desde)   # no se reinicia al guardar
        ok = self.save({"equipos": [{"nombre": "NAS", "mac": "aa-bb-cc-dd-ee-01", "ip": "192.168.1.77"}]})
        self.assertEqual((ok[0], ok[1]["settings"]["equipos"][0]["mac"]), (200, "aa:bb:cc:dd:ee:01"))
        self.assertEqual(self.save({"equipos": [{"nombre": "NAS", "mac": "zz"}]})[0], 400)
        self.assertEqual(self.save({"equipos": [{"nombre": "A", "mac": "aa:bb:cc:dd:ee:01"}, {"nombre": "B", "mac": "aa:bb:cc:dd:ee:01"}]})[0], 400)

    def test_solo_equipos_controlables(self):
        code, body = self.save({"haEntities": ["light.rack_19", "switch.ventilador"]})
        self.assertEqual((code, body["settings"]["haEntities"]), (200, ["light.rack_19", "switch.ventilador"]))
        self.assertEqual(self.save({"haEntities": ["lock.puerta"]})[0], 400)   # cerraduras no
        self.assertEqual(self.save({"haEntities": "light.x"})[0], 400)


class PendientesTests(unittest.TestCase):
    """T-82: pendientes del homelab."""
    @classmethod
    def setUpClass(cls):
        cls.httpd = ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
        threading.Thread(target=cls.httpd.serve_forever, daemon=True).start()
        cls.base = f"http://127.0.0.1:{cls.httpd.server_address[1]}"

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        db = patch.object(server, "DATABASE_FILE", Path(tmp.name) / "panel.sqlite3")
        db.start()
        self.addCleanup(db.stop)
        server.PanelStore()

    def send(self, payload, header=True):
        req = Request(self.base + "/api/pendientes", data=json.dumps(payload).encode(), method="POST",
                      headers={"Content-Type": "application/json", **({"X-Panel": "1"} if header else {})})
        try:
            response = urlopen(req, timeout=2)
        except error.HTTPError as err:
            response = err
        self.addCleanup(response.close)
        return response.code, json.load(response)

    def test_crear_completar_reabrir_y_borrar(self):
        self.assertEqual(self.send({"accion": "crear", "texto": "Poner luces al rack"}, header=False)[0], 403)
        self.send({"accion": "crear", "texto": "  Cambiar   disco de sunny "})
        code, body = self.send({"accion": "crear", "texto": "Renovar UPS", "prioridad": "alta"})
        self.assertEqual(code, 201)
        lista = body["pendientes"]
        self.assertEqual([x["texto"] for x in lista], ["Renovar UPS", "Cambiar disco de sunny"])   # alta primero
        disco = lista[1]["id"]
        self.assertEqual(self.send({"accion": "hecho", "id": disco})[1]["pendientes"][-1]["hecho"] is not None, True)
        self.assertEqual(self.send({"accion": "hecho", "id": disco})[0], 404)   # ya estaba hecho
        self.assertIsNone(self.send({"accion": "reabrir", "id": disco})[1]["pendientes"][1]["hecho"])
        self.assertEqual(len(self.send({"accion": "borrar", "id": disco})[1]["pendientes"]), 1)

    def test_valida_texto_y_accion(self):
        self.assertEqual(self.send({"accion": "crear", "texto": "   "})[0], 400)
        self.assertEqual(self.send({"accion": "crear", "texto": "x" * 201})[0], 400)
        self.assertEqual(self.send({"accion": "crear", "texto": "ok", "prioridad": "urgente!"})[0], 400)
        self.assertEqual(self.send({"accion": "DROP", "id": 1})[0], 400)

    def test_hechos_viejos_no_salen(self):
        self.send({"accion": "crear", "texto": "viejo"})
        with server.database() as db:
            db.execute("UPDATE pendientes SET hecho = ?", (time.time() - 8 * 86400,))
        self.assertEqual(server.pendientes(), [])


class ObsidianPendientesTests(PendientesTests):
    """T-87: los pendientes salen del vault de Obsidian sincronizado en el CT."""
    def setUp(self):
        super().setUp()
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.vault = Path(tmp.name) / "vault"
        cfg = patch.object(server, "read_config", lambda: {"pendientes": {"obsidian": str(self.vault), "nota": "Homelab/Pendientes.md"}})
        cfg.start()
        self.addCleanup(cfg.stop)
        server.VAULT_CACHE["at"] = 0
        (self.vault / "Homelab").mkdir(parents=True)
        (self.vault / ".obsidian").mkdir()
        (self.vault / ".obsidian" / "x.md").write_text("- [ ] no debe salir\n")
        hoy = datetime.now().date().isoformat()
        (self.vault / "Proyectos.md").write_text(
            "# Proyectos\r\n- [ ] Montar NAS 📅 2026-12-01\r\n- [x] Hecho viejo\r\n- [x] Cambiar pasta ✅ " + hoy + "\r\ntexto\r\n")
        (self.vault / "Homelab" / "Pendientes.md").write_text("# Pendientes\n\n- [ ] Renovar UPS ⏫ ➕ 2026-10-01\n")

    def lista(self):
        server.VAULT_CACHE["at"] = 0
        items, origen = server.pendientes_estado()
        return items, origen

    def test_lee_solo_tareas_del_vault(self):
        items, origen = self.lista()
        self.assertEqual(origen["tipo"], "obsidian")
        self.assertEqual([x["texto"] for x in items if not x["hecho"]], ["Renovar UPS", "Montar NAS"])
        self.assertEqual(items[0]["prioridad"], "alta")
        self.assertEqual(items[1]["vence"], "2026-12-01")
        self.assertEqual(items[1]["nota"], "Proyectos")
        self.assertEqual([x["texto"] for x in items if x["hecho"]], ["Cambiar pasta"])   # sin ✅ no sale

    def test_marcar_en_otra_nota_conserva_crlf(self):
        items, _ = self.lista()
        nas = next(x for x in items if x["texto"] == "Montar NAS")
        self.assertEqual(self.send({"accion": "hecho", "id": nas["id"]})[0], 200)
        texto = (self.vault / "Proyectos.md").read_bytes().decode()
        self.assertIn("- [x] Montar NAS 📅 2026-12-01 ✅ ", texto)
        self.assertNotIn("\n", texto.replace("\r\n", ""))   # sin saltos sueltos
        self.assertEqual(texto.count("\r\n"), 5)
        nas = next(x for x in self.lista()[0] if x["texto"] == "Montar NAS")
        self.assertEqual(self.send({"accion": "reabrir", "id": nas["id"]})[0], 200)
        self.assertIn("- [ ] Montar NAS 📅 2026-12-01\r\n", (self.vault / "Proyectos.md").read_bytes().decode())
        self.assertEqual(self.send({"accion": "borrar", "id": nas["id"]})[0], 404)   # la línea cambió: id viejo
        nas = next(x for x in self.lista()[0] if x["texto"] == "Montar NAS")
        self.assertEqual(self.send({"accion": "borrar", "id": nas["id"]})[0], 403)   # solo se borra en su nota

    def test_crear_prioridad_y_borrar_en_la_nota(self):
        code, body = self.send({"accion": "crear", "texto": "Luces del rack", "prioridad": "alta"})
        self.assertEqual(code, 201)
        self.assertEqual(body["pendientes_origen"]["tipo"], "obsidian")
        nota = (self.vault / "Homelab" / "Pendientes.md").read_text()
        self.assertRegex(nota, r"- \[ \] Luces del rack ⏫ ➕ \d{4}-\d{2}-\d{2}\n$")
        luces = next(x for x in self.lista()[0] if x["texto"] == "Luces del rack")
        self.assertEqual(self.send({"accion": "prioridad", "id": luces["id"], "prioridad": "normal"})[0], 200)
        luces = next(x for x in self.lista()[0] if x["texto"] == "Luces del rack")
        self.assertEqual(luces["prioridad"], "normal")
        self.assertEqual(self.send({"accion": "borrar", "id": luces["id"]})[0], 200)
        self.assertNotIn("Luces", (self.vault / "Homelab" / "Pendientes.md").read_text())
        self.assertEqual(self.send({"accion": "borrar", "id": "0" * 12})[0], 404)

    def test_filtra_por_carpeta_y_etiqueta(self):
        (self.vault / "Diario.md").write_text("- [ ] Llamar al cliente\n- [ ] Comprar cable #homelab\n")
        conf = {"pendientes": {"obsidian": str(self.vault), "carpetas": ["Homelab"], "etiqueta": "#homelab"}}
        with patch.object(server, "read_config", lambda: conf):
            textos = [x["texto"] for x in self.lista()[0]]
        self.assertEqual(textos, ["Renovar UPS", "Comprar cable #homelab"])

    def test_sin_carpeta_usa_los_del_panel(self):
        shutil.rmtree(self.vault)
        items, origen = self.lista()
        self.assertEqual(origen["tipo"], "panel")
        self.assertIn("aviso", origen)

    # Las pruebas heredadas son del modo SQLite: aquí no aplican.
    test_crear_completar_reabrir_y_borrar = test_valida_texto_y_accion = test_hechos_viejos_no_salen = None


class FakeHA(BaseHTTPRequestHandler):
    """Home Assistant simulado: /api/states y /api/services/<dominio>/<servicio> con Bearer."""
    TOKEN = "ha-" + "x" * 40
    llamadas = []
    camaras, cam_lenta, cam_falla = 0, 0, False
    STATES = [{"entity_id": "light.rack_19", "state": "off", "attributes": {"friendly_name": "Luces rack 19″", "brightness": None}},
              {"entity_id": "switch.ventilador_rack", "state": "on", "attributes": {"friendly_name": "Ventilador del rack"}},
              {"entity_id": "scene.grabar", "state": "unknown", "attributes": {"friendly_name": "Grabar"}},
              {"entity_id": "lock.puerta", "state": "locked", "attributes": {"friendly_name": "Puerta"}},
              {"entity_id": "climate.aire_rack", "state": "off", "attributes": {"friendly_name": "Aire del rack", "hvac_modes": ["off", "dry", "cool"],
                                                                                "current_temperature": 27.5, "temperature": 24, "min_temp": 17, "max_temp": 24, "target_temp_step": 1}},
              {"entity_id": "camera.rack", "state": "idle", "attributes": {"friendly_name": "Cámara del rack"}},
              {"entity_id": "sensor.temperatura", "state": "24", "attributes": {}}]

    def _auth(self):
        if self.headers.get("Authorization") != f"Bearer {self.TOKEN}":
            self.send_response(401); self.end_headers(); return False
        return True

    def do_GET(self):
        if not self._auth():
            return
        if self.path.startswith("/api/camera_proxy/"):
            FakeHA.camaras += 1
            time.sleep(FakeHA.cam_lenta)
            if FakeHA.cam_falla:
                self.send_response(500); self.end_headers(); return
            self.send_response(200); self.send_header("Content-Type", "image/jpeg"); self.end_headers(); self.wfile.write(b"\xff\xd8jpeg")
            return
        self.send_response(200); self.end_headers(); self.wfile.write(json.dumps(self.STATES).encode())

    def do_POST(self):
        if not self._auth():
            return
        length = int(self.headers.get("Content-Length", "0"))
        FakeHA.llamadas.append((self.path, json.loads(self.rfile.read(length) or b"{}")))
        self.send_response(200); self.end_headers(); self.wfile.write(b"[]")

    def log_message(self, *args):
        pass


class HomeAssistantTests(unittest.TestCase):
    """T-77: pestaña Casa."""
    def setUp(self):
        self.httpd, self.base = start(FakeHA)
        self.addCleanup(self.httpd.server_close)
        self.addCleanup(self.httpd.shutdown)
        os.environ["PANEL_TEST_HA"] = FakeHA.TOKEN
        self.addCleanup(os.environ.pop, "PANEL_TEST_HA", None)
        FakeHA.llamadas = []
        self.cfg = {"url": self.base, "token": "${PANEL_TEST_HA}"}
        self.ha = next(i for i in server.INTEGRATIONS if i.key == "homeassistant")

    def test_solo_equipos_controlables(self):
        data = server.HomeAssistant().fetch(self.cfg)
        self.assertEqual([e["id"] for e in data["entidades"]], ["climate.aire_rack", "light.rack_19", "switch.ventilador_rack", "scene.grabar", "camera.rack"])
        aire = data["entidades"][0]
        self.assertEqual((aire["actual"], aire["objetivo"], aire["modos"]), (27.5, 24.0, ["off", "dry", "cool"]))
        with self.assertRaises(server.IntegrationError):
            server.HomeAssistant().fetch({"url": self.base, "token": "malo"})

    def test_accion_solo_en_equipos_elegidos(self):
        snap = {"data": server.HomeAssistant().fetch(self.cfg)}
        with patch.object(self.ha, "settings", return_value=self.cfg), patch.object(self.ha, "snapshot", return_value=snap), \
                patch.object(server, "read_settings", return_value={"haEntities": ["light.rack_19", "scene.grabar"]}), \
                patch.object(server, "record_event") as evento:
            self.assertEqual(server.ha_action("switch.ventilador_rack", "toggle")[1], 403)   # no elegido
            self.assertEqual(server.ha_action("light.rack_19", "borrar")[1], 400)
            self.assertEqual(server.ha_action("scene.grabar", "toggle")[1], 400)            # escena: solo activar
            self.assertEqual(server.ha_action("light.rack_19", "toggle")[1], 200)
            self.assertEqual(server.ha_action("scene.grabar", "activar")[1], 200)
        self.assertEqual(FakeHA.llamadas, [("/api/services/light/toggle", {"entity_id": "light.rack_19"}),
                                           ("/api/services/scene/turn_on", {"entity_id": "scene.grabar"})])
        self.assertEqual(evento.call_count, 2)


class PcEncendidaTests(unittest.TestCase):
    """La PC de Jordan no se da por caída solo porque el SSH (22) esté cerrado."""
    CHECK = {"kind": "server", "url": "tcp://192.168.1.188:22", "ip": "192.168.1.188", "mac": "aa:bb:cc:00:00:03"}
    DOWN = ("down", None, None, "Sin conexión: refused")

    def test_agente_de_metricas_la_da_por_encendida(self):
        with patch.object(server, "run_check", return_value=self.DOWN), patch.object(server, "read_server_metrics", return_value={"cpu_percent": 3}):
            (status, _, _, detail), _ = server.run_check_bundle(self.CHECK)
        self.assertEqual(status, "up")
        self.assertIn("puerto 22 cerrado", detail)

    def test_vista_en_la_red_por_su_mac(self):
        with patch.object(server, "run_check", return_value=self.DOWN), patch.object(server, "read_server_metrics", return_value=None), \
                patch.object(server, "arp_table", return_value={"aa:bb:cc:00:00:03": "192.168.1.188"}), patch.object(server.time, "sleep"):
            (status, _, _, detail), _ = server.run_check_bundle(self.CHECK)
        self.assertEqual((status, detail), ("up", "Encendido · visto en la red (puerto 22 cerrado)"))

    def test_apagada_de_verdad(self):
        with patch.object(server, "run_check", return_value=self.DOWN), patch.object(server, "read_server_metrics", return_value=None), \
                patch.object(server, "arp_table", return_value={}), patch.object(server.time, "sleep"):
            self.assertEqual(server.run_check_bundle(self.CHECK)[0][0], "down")


class AireYCamarasTests(HomeAssistantTests):
    """El aire (clima) se enciende cambiando de modo y la temperatura respeta su máximo; las cámaras solo se miran."""
    def test_solo_equipos_controlables(self):   # ya cubierto en la clase base
        pass

    def test_accion_solo_en_equipos_elegidos(self):
        pass

    def run_with(self, chosen, fn):
        snap = {"data": server.HomeAssistant().fetch(self.cfg)}
        with patch.object(self.ha, "settings", return_value=self.cfg), patch.object(self.ha, "snapshot", return_value=snap), \
                patch.object(server, "read_settings", return_value={"haEntities": chosen}), patch.object(server, "record_event"):
            return fn()

    def test_aire_encender_apagar_y_temperatura(self):
        r = self.run_with(["climate.aire_rack"], lambda: [server.ha_action("climate.aire_rack", a)[1] for a in ("toggle", "temp_mas", "temp_menos", "off")])
        self.assertEqual(r, [200, 200, 200, 200])
        self.assertEqual(FakeHA.llamadas, [
            ("/api/services/climate/set_hvac_mode", {"entity_id": "climate.aire_rack", "hvac_mode": "cool"}),   # «frío» antes que «seco»
            ("/api/services/climate/set_temperature", {"entity_id": "climate.aire_rack", "temperature": 24}),  # no pasa del máximo
            ("/api/services/climate/set_temperature", {"entity_id": "climate.aire_rack", "temperature": 23}),
            ("/api/services/climate/set_hvac_mode", {"entity_id": "climate.aire_rack", "hvac_mode": "off"})])

    def test_camara_solo_si_esta_elegida(self):
        data, kind, _, code, _ = self.run_with(["camera.rack"], lambda: server.ha_camera("camera.rack"))
        self.assertEqual((code, kind, data[:2]), (200, "image/jpeg", b"\xff\xd8"))
        self.assertEqual(self.run_with([], lambda: server.ha_camera("camera.rack"))[3], 403)
        self.assertEqual(self.run_with(["camera.rack"], lambda: server.ha_action("camera.rack", "toggle"))[1], 400)   # no se controla


    def test_camara_una_peticion_y_ultima_imagen_si_falla(self):
        """T-89: varias pantallas a la vez → una sola petición a HA; si HA falla, la última imagen buena."""
        server.CAMARA_CACHE.clear()
        FakeHA.camaras, FakeHA.cam_lenta = 0, 0.3
        self.addCleanup(setattr, FakeHA, "cam_lenta", 0)
        self.addCleanup(setattr, FakeHA, "cam_falla", False)
        resultados = []
        def todos():   # los parches van por fuera: patch no es seguro entre hilos
            hilos = [threading.Thread(target=lambda: resultados.append(server.ha_camera("camera.rack")[3])) for _ in range(4)]
            [h.start() for h in hilos]; [h.join() for h in hilos]
        self.run_with(["camera.rack"], todos)
        self.assertEqual((resultados, FakeHA.camaras), ([200] * 4, 1))
        FakeHA.cam_lenta, FakeHA.cam_falla = 0, True
        server.CAMARA_CACHE["camera.rack"] = (time.monotonic() - 5, "image/jpeg", b"\xff\xd8vieja")
        data, _, problema, code, edad = self.run_with(["camera.rack"], lambda: server.ha_camera("camera.rack"))
        self.assertEqual((code, data, problema, edad), (200, b"\xff\xd8vieja", None, 5))
        server.CAMARA_CACHE["camera.rack"] = (time.monotonic() - 120, "image/jpeg", b"\xff\xd8vieja")
        self.assertEqual(self.run_with(["camera.rack"], lambda: server.ha_camera("camera.rack"))[3], 502)   # demasiado vieja
        server.CAMARA_CACHE.clear()


class FakeGemini(BaseHTTPRequestHandler):
    """Gemini simulado: generateContent con x-goog-api-key; contesta con un gesto delante."""
    KEY = "AIza-" + "g" * 30
    peticiones, modo = [], "ok"

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", "0"))))
        FakeGemini.peticiones.append((self.path, body))
        def responder(code, data):
            self.send_response(code); self.end_headers(); self.wfile.write(json.dumps(data).encode())
        if self.headers.get("x-goog-api-key") != self.KEY:
            return responder(403, {"error": {"message": "API key not valid"}})
        if FakeGemini.modo == "cuota":
            return responder(429, {"error": {"message": "quota"}})
        if FakeGemini.modo == "sin-tools" and "tools" in body:
            return responder(400, {"error": {"message": "tools not supported"}})
        partes = body["contents"][-1]["parts"]
        if "inline_data" in partes[0]:
            return responder(200, {"candidates": [{"content": {"parts": [{"text": "¿Cómo está el rack?"}]}}]})
        texto = partes[0]["text"]
        if "modo charla" in body.get("systemInstruction", {}).get("parts", [{}])[0].get("text", ""):
            return responder(200, {"candidates": [{"content": {"parts": [{"text": f"[risa] Soy Gemini y te cuento: {texto}\nIDEAS: Otro chiste | Dato curioso | **¿Qué tiempo hace?**"}]}}]})
        responder(200, {"candidates": [{"content": {"parts": [{"text": f"[alegre] **Todo bien**, me dijiste: {texto}"}]}}]})

    def log_message(self, *args):
        pass


class GeminiTests(unittest.TestCase):
    """T-88: el cerebro de Yayen es Gemini; Hermes, de respaldo."""
    contexto_original = staticmethod(server.contexto_homelab)   # setUp lo sustituye por uno fijo
    @classmethod
    def setUpClass(cls):
        cls.fake = ThreadingHTTPServer(("127.0.0.1", 0), FakeGemini)
        threading.Thread(target=cls.fake.serve_forever, daemon=True).start()
        cls.httpd = ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
        threading.Thread(target=cls.httpd.serve_forever, daemon=True).start()
        cls.base = f"http://127.0.0.1:{cls.httpd.server_address[1]}"

    @classmethod
    def tearDownClass(cls):
        for s in (cls.fake, cls.httpd):
            s.shutdown(); s.server_close()

    def setUp(self):
        FakeGemini.peticiones, FakeGemini.modo = [], "ok"
        server.GEMINI_MEMORIA.update(at=0, turnos=[])
        api = patch.object(server, "GEMINI_API", f"http://127.0.0.1:{self.fake.server_address[1]}/v1beta/models/{{model}}:generateContent")
        api.start(); self.addCleanup(api.stop)
        self.gemini(FakeGemini.KEY)
        self.sin_hermes()
        ctx = patch.object(server, "contexto_homelab", lambda: "Chequeos: 3 de 3 bien.")
        ctx.start(); self.addCleanup(ctx.stop)

    def gemini(self, key, cerebro="auto"):
        p = patch.object(server, "gemini_settings", lambda: {"key": key, "model": "gemini-flash-latest", "buscar": True, "cerebro": cerebro})
        p.start(); self.addCleanup(p.stop)

    def sin_hermes(self):
        p = patch.object(server, "hermes_settings", lambda: {"url": "", "chat_path": "", "token": "", "model": "", "user": "", "password": "",
                                                            "login_path": "", "auth": "auto", "mode": "openai", "job": ""})
        p.start(); self.addCleanup(p.stop)

    def post(self, ruta, payload):
        req = Request(self.base + ruta, data=json.dumps(payload).encode(), method="POST",
                      headers={"Content-Type": "application/json", "X-Panel": "1"})
        try:
            response = urlopen(req, timeout=5)
        except error.HTTPError as err:
            response = err
        self.addCleanup(response.close)
        return response.code, json.load(response)

    def test_contesta_gemini_con_gesto_y_memoria(self):
        with urlopen(self.base + "/api/yayen/pregunta", timeout=2) as r:
            self.assertEqual(json.load(r), {"configured": True})
        code, data = self.post("/api/yayen/pregunta", {"text": "¿Cómo va el rack?"})
        self.assertEqual((code, data), (200, {"reply": "Todo bien, me dijiste: ¿Cómo va el rack?", "gesto": "alegre"}))
        self.assertIn("Nunca digas que eres", FakeGemini.peticiones[-1][1]["systemInstruction"]["parts"][0]["text"])
        path, body = FakeGemini.peticiones[-1]
        self.assertTrue(path.endswith("/gemini-flash-latest:generateContent"))
        self.assertIn("Chequeos: 3 de 3 bien.", body["systemInstruction"]["parts"][0]["text"])
        self.assertEqual(body["tools"], [{"google_search": {}}])
        self.post("/api/yayen/pregunta", {"text": "¿Y la RAM?"})
        roles = [c["role"] for c in FakeGemini.peticiones[-1][1]["contents"]]
        self.assertEqual(roles, ["user", "model", "user"])   # recuerda lo anterior

    def test_reintenta_sin_busqueda(self):
        FakeGemini.modo = "sin-tools"
        self.assertEqual(self.post("/api/yayen/pregunta", {"text": "Hola"})[0], 200)
        self.assertNotIn("tools", FakeGemini.peticiones[-1][1])

    def test_errores_claros(self):
        FakeGemini.modo = "cuota"
        code, data = self.post("/api/yayen/pregunta", {"text": "Hola"})
        self.assertEqual(code, 502); self.assertIn("límite gratis", server.YAYEN_ULTIMO_ERROR[0])
        self.assertEqual(data["error"], "Estoy agotado por ahora. Pregúntame otra vez en un rato.")
        FakeGemini.modo = "ok"
        self.gemini("clave-mala")
        self.assertNotIn("Gemini", self.post("/api/yayen/pregunta", {"text": "Hola"})[1]["error"])
        self.assertIn("GEMINI_API_KEY", server.YAYEN_ULTIMO_ERROR[0])

    def test_si_gemini_falla_contesta_hermes(self):
        FakeGemini.modo = "cuota"
        with patch.object(server, "hermes_listo", lambda: True), patch.object(server, "ask_hermes", lambda t: "Soy Hermes"):
            self.assertEqual(self.post("/api/yayen/pregunta", {"text": "Hola"})[1], {"reply": "Soy Yayen", "gesto": None})   # nunca se nombra
        self.assertEqual(server.sin_proveedor("Soy Gemini 2.5 Flash de Google y uso Hermes Agent"), "Soy Yayen de Google y uso Yayen")

    def test_transcribe_si_no_hay_whisper(self):
        code, data = self.post("/api/yayen/escucha", {"audio": "data:audio/webm;codecs=opus;base64,AAAA", "mime": "audio/webm;codecs=opus"})
        self.assertEqual((code, data), (200, {"text": "¿Cómo está el rack?"}))
        parte = FakeGemini.peticiones[-1][1]["contents"][0]["parts"][0]["inline_data"]
        self.assertEqual(parte, {"mime_type": "audio/webm", "data": "AAAA"})

    def test_si_gemini_falla_transcribe_el_whisper_local(self):
        """T-112: en la mini PC, sin Gemini (cuota o sin Internet) transcribe el faster-whisper local."""
        FakeGemini.modo = "cuota"
        audio = {"audio": "data:audio/webm;base64,AAAA", "mime": "audio/webm"}
        oido = []
        with patch.dict(os.environ, {"YAYEN_STT_LOCAL": "http://127.0.0.1:9/stt"}), \
                patch.object(server, "local_escucha", lambda url, a, mime=None: oido.append((url, mime)) or "¿cómo va el rack?"):
            self.assertEqual(self.post("/api/yayen/escucha", audio), (200, {"text": "¿cómo va el rack?"}))
        self.assertEqual(oido, [("http://127.0.0.1:9/stt", "audio/webm")])
        with patch.dict(os.environ, {"YAYEN_STT_LOCAL": "http://127.0.0.1:9/stt"}), \
                patch.object(server, "local_escucha", Mock(side_effect=OSError("caído"))):
            code, data = self.post("/api/yayen/escucha", audio)
        self.assertEqual((code, data["error"]), (503, "Estoy agotado por ahora. Pregúntame otra vez en un rato."))

    def test_whisper_local_por_http(self):
        class Stt(BaseHTTPRequestHandler):
            def do_POST(self):
                Stt.recibido = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                body = json.dumps({"text": "  hola Yayen  "}).encode()
                self.send_response(200); self.send_header("Content-Length", str(len(body))); self.end_headers(); self.wfile.write(body)
            def log_message(self, *a): pass
        stt = ThreadingHTTPServer(("127.0.0.1", 0), Stt)
        threading.Thread(target=stt.serve_forever, daemon=True).start()
        self.addCleanup(lambda: (stt.shutdown(), stt.server_close()))
        url = f"http://127.0.0.1:{stt.server_address[1]}/stt"
        self.assertEqual(server.local_escucha(url, "data:audio/webm;base64,AAAA"), "hola Yayen")
        self.assertEqual(Stt.recibido, {"audio": "data:audio/webm;base64,AAAA", "mime": "audio/webm"})

    def test_charla_con_ideas_y_memoria_propia(self):
        """T-91: charlar va al modelo gratis aunque haya Hermes, y propone ideas tocables."""
        code, data = self.post("/api/yayen/charla", {"text": ""})
        self.assertEqual((code, len(data["ideas"]), data["configured"]), (200, 4, True))
        with patch.object(server, "hermes_listo", lambda: True), patch.object(server, "ask_hermes", lambda t: "Hermes"):
            code, data = self.post("/api/yayen/charla", {"text": "Cuéntame un chiste"})
        self.assertEqual(code, 200)
        self.assertEqual(data, {"reply": "Soy Yayen y te cuento: Cuéntame un chiste", "gesto": "risa",
                                "ideas": ["Otro chiste", "Dato curioso", "¿Qué tiempo hace?"]})
        self.assertIn("modo charla", FakeGemini.peticiones[-1][1]["systemInstruction"]["parts"][0]["text"])
        self.post("/api/yayen/charla", {"text": "Otro chiste"})
        self.assertEqual([c["role"] for c in FakeGemini.peticiones[-1][1]["contents"]], ["user", "model", "user"])
        self.assertEqual(server.GEMINI_MEMORIA["turnos"], [])   # la charla no se mezcla con las preguntas del homelab

    def test_mantener_pulsado_prefiere_hermes(self):
        with patch.object(server, "hermes_listo", lambda: True), patch.object(server, "ask_hermes", lambda t: "Del rack"):
            self.assertEqual(self.post("/api/yayen/pregunta", {"text": "¿Cómo va sunny?"})[1], {"reply": "Del rack", "gesto": None})
        def falla(_):
            raise server.VoiceError("Hermes está tardando demasiado")
        with patch.object(server, "hermes_listo", lambda: True), patch.object(server, "ask_hermes", falla):
            self.assertEqual(self.post("/api/yayen/pregunta", {"text": "Hola"})[1]["gesto"], "alegre")   # respaldo
        self.assertEqual(FakeGemini.peticiones and len(FakeGemini.peticiones), 1)

    def test_charla_sin_clave(self):
        self.gemini("")
        code, data = self.post("/api/yayen/charla", {"text": "Hola"})
        self.assertEqual(code, 502)
        self.assertNotIn("GEMINI", data["error"])

    def test_gesto_desconocido_y_contexto_sin_ips(self):
        self.assertEqual(server.separar_gesto("[bailando] Hola"), (None, "Hola"))
        snap = {"checks": [{"id": "pc", "name": "PC de Jordan", "group": "LAN", "status": "down", "detail": "Sin conexión a 192.168.1.188:22",
                            "url": "tcp://192.168.1.188"}], "integrations": {}, "settings": {"silenced": {"check:pc": {}}},
                "pendientes": [{"texto": "Cambiar MAC aa:bb:cc:00:00:03", "prioridad": "alta", "hecho": None}]}
        with patch.object(server, "snapshot", lambda: snap):
            texto = self.contexto_original()
        self.assertIn("PC de Jordan (LAN): down", texto)
        self.assertIn("aviso omitido por Jordan", texto)
        self.assertIn("¡Cambiar MAC [oculto]", texto)
        self.assertNotIn("192.168.1", texto)
        self.assertNotIn("fc:b0", texto)


class FakeCam(BaseHTTPRequestHandler):
    """Cámara IP simulada: /snapshot.jpg con usuario y clave (Basic), y dice «image/jpg» como muchas cámaras."""
    pedidas = 0

    def do_GET(self):
        import base64
        if self.headers.get("Authorization") != "Basic " + base64.b64encode(b"admin:cl@ve").decode():
            self.send_response(401); self.send_header("WWW-Authenticate", 'Basic realm="cam"'); self.end_headers(); return
        FakeCam.pedidas += 1
        self.send_response(200); self.send_header("Content-Type", "image/jpg"); self.end_headers(); self.wfile.write(b"\xff\xd8\xff\xe0directa")

    def log_message(self, *args):
        pass


class CamarasDirectasTests(unittest.TestCase):
    """T-92: cámaras sin Home Assistant; la URL y la clave no salen del CT."""
    @classmethod
    def setUpClass(cls):
        cls.cam = ThreadingHTTPServer(("127.0.0.1", 0), FakeCam)
        threading.Thread(target=cls.cam.serve_forever, daemon=True).start()
        cls.httpd = ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
        threading.Thread(target=cls.httpd.serve_forever, daemon=True).start()
        cls.base = f"http://127.0.0.1:{cls.httpd.server_address[1]}"

    @classmethod
    def tearDownClass(cls):
        for s in (cls.cam, cls.httpd):
            s.shutdown(); s.server_close()

    def setUp(self):
        server.CAMARA_CACHE.clear()
        puerto = self.cam.server_address[1]
        os.environ["CAM_TEST_CLAVE"] = "cl@ve"
        self.addCleanup(os.environ.pop, "CAM_TEST_CLAVE", None)
        conf = {"camaras": [
            {"id": "rack", "nombre": "Rack 19″", "url": f"http://127.0.0.1:{puerto}/snapshot.jpg", "usuario": "admin", "clave": "${CAM_TEST_CLAVE}"},
            {"id": "url-con-clave", "url": f"http://admin:cl%40ve@127.0.0.1:{puerto}/snapshot.jpg"},
            {"id": "mala", "nombre": "Mala", "url": f"http://127.0.0.1:{puerto}/snapshot.jpg"},
            {"id": "MAL ID", "url": "http://x/"}, {"id": "ftp", "url": "ftp://x/"}]}
        p = patch.object(server, "read_config", lambda: conf)
        p.start(); self.addCleanup(p.stop)

    def get(self, ruta):
        try:
            r = urlopen(self.base + ruta, timeout=5)
        except error.HTTPError as err:
            r = err
        self.addCleanup(r.close)
        return r.code, r.headers.get("Content-Type"), r.read()

    def test_foto_directa_con_clave(self):
        code, kind, data = self.get("/api/casa/camara?id=camara.rack")
        self.assertEqual((code, kind, data), (200, "image/jpeg", b"\xff\xd8\xff\xe0directa"))
        self.assertEqual(self.get("/api/casa/camara?id=camara.url-con-clave")[0], 200)   # usuario:clave@ en la URL
        self.assertEqual(self.get("/api/casa/camara?id=camara.mala")[0], 502)            # sin clave → 401 de la cámara
        self.assertEqual(self.get("/api/casa/camara?id=camara.otra")[0], 404)
        self.assertEqual(self.get("/api/casa/camara?id=camara.../x")[0], 400)

    def test_status_sin_url_ni_clave(self):
        camaras = server.snapshot()["camaras"]
        self.assertEqual([c["id"] for c in camaras], ["camara.rack", "camara.url-con-clave", "camara.mala"])
        self.assertEqual(camaras[0], {"id": "camara.rack", "nombre": "Rack 19″"})
        self.assertNotIn("cl@ve", json.dumps(camaras))


class FakeDespertador(BaseHTTPRequestHandler):
    """Raspberry/PC simulada: /despertar, /equipos y /apagar con X-Despertador-Token."""
    TOKEN = "d" * 48
    recibidos = []

    def do_POST(self):
        cuerpo = json.loads(self.rfile.read(int(self.headers.get("Content-Length", "0"))) or b"{}")
        if self.headers.get("X-Despertador-Token") != self.TOKEN:
            self.send_response(401); self.end_headers(); return
        FakeDespertador.recibidos.append((self.path, cuerpo))
        self.send_response(200); self.end_headers(); self.wfile.write(b'{"ok": true}')

    def log_message(self, *args):
        pass


class EnergiaTests(unittest.TestCase):
    """T-93: encender y apagar los equipos."""
    @classmethod
    def setUpClass(cls):
        cls.rasp = ThreadingHTTPServer(("127.0.0.1", 0), FakeDespertador)
        threading.Thread(target=cls.rasp.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.rasp.shutdown(); cls.rasp.server_close()

    def setUp(self):
        FakeDespertador.recibidos = []
        server.POWER_PENDIENTE.clear(); server.EQUIPOS_ESTADO.clear()
        url = f"http://127.0.0.1:{self.rasp.server_address[1]}"
        os.environ["DESP_T"] = FakeDespertador.TOKEN
        self.addCleanup(os.environ.pop, "DESP_T", None)
        self.conf = {"proxmox": {"url": "https://pve:8006", "token": "panel@pve!x=y"},
                     "encendido": {"despertador": url, "token": "${DESP_T}", "aloja_panel": "lab01", "equipos": [
                         {"id": "lab01", "nombre": "LAB01", "mac": "AA-BB-CC-00-00-01", "ip": "192.168.1.250", "tipo": "proxmox", "nodo": "lab01"},
                         {"id": "sunny", "nombre": "sunny", "mac": "aabbcc000002", "ip": "192.168.1.200", "tipo": "proxmox", "nodo": "sunny"},
                         {"id": "pc", "nombre": "PC de Jordan", "mac": "aa:bb:cc:00:00:03", "tipo": "pc"},
                         {"id": "tele", "nombre": "Tele", "mac": "no-es-mac"}],
                         "apagadores": {"pc": {"url": url, "token": "${DESP_T}"}}}}
        for obj, attr, val in ((server, "read_config", lambda: self.conf), (server, "read_settings", lambda: dict(server.DEFAULT_SETTINGS)),
                               (server, "record_event", lambda *a, **k: None), (server, "enviar_wol", lambda mac, ip=None: True)):
            p = patch.object(obj, attr, val); p.start(); self.addCleanup(p.stop)
        self.pve = []
        def http_falso(url, headers=None, verify_tls=True, method="GET", data=None, **k):
            self.pve.append((url, data)); return 200, b"{}", 5
        p = patch.object(server, "http", http_falso); p.start(); self.addCleanup(p.stop)

    def test_lista_limpia_y_mac_normalizada(self):
        lista = server.equipos()
        self.assertEqual([e["id"] for e in lista], ["lab01", "sunny", "pc"])          # la de MAC rota se ignora
        self.assertEqual(lista[1]["mac"], "aa:bb:cc:00:00:02")
        self.assertEqual(server.paquete_magico("aa:bb:cc:00:00:02")[:12], b"\xff" * 6 + bytes.fromhex("aabbcc000002"))
        with self.assertRaises(ValueError):
            server.limpiar_equipo({"nombre": "x", "mac": "aa:bb:cc:dd:ee:ff", "tipo": "proxmox"})   # nodo obligatorio
        with self.assertRaises(ValueError):
            server.limpiar_equipo({"nombre": "x", "mac": "aa:bb:cc:dd:ee:ff", "ip": "8.8.8.8"})      # solo LAN

    def test_encender_pasa_por_la_raspberry(self):
        r, code = server.accion_energia({"kind": "equipo.power", "id": "sunny", "op": "wake"})
        self.assertEqual(code, 202)
        self.assertEqual(FakeDespertador.recibidos, [("/despertar", {"mac": "aa:bb:cc:00:00:02"})])
        server.EQUIPOS_ESTADO["sunny"] = "apagado"
        estado = {e["id"]: e for e in server.equipos_estado()[0]}
        self.assertEqual(estado["sunny"]["estado"], "encendiendo")
        self.assertTrue(estado["lab01"]["aloja_panel"]); self.assertTrue(estado["pc"]["puede_apagar"])
        self.assertNotIn("token", json.dumps(server.equipos_estado()))

    def test_apagar_pide_confirmacion_y_usa_proxmox_o_apagador(self):
        self.assertEqual(server.accion_energia({"kind": "equipo.power", "id": "sunny", "op": "shutdown"})[1], 409)
        r, code = server.accion_energia({"kind": "equipo.power", "id": "sunny", "op": "shutdown", "critical_confirm": True})
        self.assertEqual((code, r["panel_se_apaga"]), (202, False))
        self.assertEqual(self.pve, [("https://pve:8006/api2/json/nodes/sunny/status", b"command=shutdown")])
        server.accion_energia({"kind": "equipo.power", "id": "pc", "op": "reboot", "critical_confirm": True})
        self.assertEqual(FakeDespertador.recibidos[-1], ("/apagar", {"op": "reboot"}))

    def test_apagar_todo_deja_el_nodo_del_panel_para_el_final(self):
        with patch.object(server, "apagar", wraps=lambda eq, op, retraso=0: (f"{eq['id']}:{retraso}", 202)) as ap:
            r, code = server.accion_energia({"kind": "equipos.todos", "op": "shutdown", "critical_confirm": True})
        self.assertEqual(code, 202)
        self.assertEqual([c.args[0]["id"] for c in ap.call_args_list], ["sunny", "pc", "lab01"])
        self.assertEqual(ap.call_args_list[-1].args[2], 45)
        self.assertTrue(r["panel_se_apaga"])
        self.assertEqual(server.accion_energia({"kind": "equipos.todos", "op": "reboot", "critical_confirm": True})[1], 400)

    def test_encender_todo_no_manda_wol_si_todos_estan_encendidos(self):
        server.EQUIPOS_ESTADO.update(lab01="encendido", sunny="encendido", pc="encendido")
        r, code = server.accion_energia({"kind": "equipos.todos", "op": "wake"})
        self.assertEqual(code, 200)
        self.assertIn("Todos los equipos están encendidos", r["message"])
        self.assertEqual(FakeDespertador.recibidos, [])

    def test_encender_todo_solo_manda_wol_a_apagados_confirmados(self):
        server.EQUIPOS_ESTADO.update(lab01="encendido", sunny="apagado", pc="apagado")
        r, code = server.accion_energia({"kind": "equipos.todos", "op": "wake"})
        self.assertEqual(code, 202)
        self.assertEqual([item[1]["mac"] for item in FakeDespertador.recibidos], [
            "aa:bb:cc:00:00:02", "aa:bb:cc:00:00:03",
        ])
        self.assertNotIn("LAB01", r["message"])

    def test_encender_todo_espera_si_todos_los_estados_son_desconocidos(self):
        r, code = server.accion_energia({"kind": "equipos.todos", "op": "wake"})
        self.assertEqual(code, 409)
        self.assertEqual(FakeDespertador.recibidos, [])

    def test_no_repite_wol_mientras_haya_encendido_pendiente(self):
        server.EQUIPOS_ESTADO.update(lab01="encendido", sunny="apagado", pc="encendido")
        server.POWER_PENDIENTE["sunny"] = ("wake", server.time.time())
        r, code = server.accion_energia({"kind": "equipos.todos", "op": "wake"})
        self.assertEqual(code, 409)
        self.assertIn("comprobando", r["error"])
        self.assertEqual(FakeDespertador.recibidos, [])

    def test_ajustes_validan_la_lista(self):
        settings = dict(server.DEFAULT_SETTINGS)
        ok = [{"nombre": "NAS nuevo", "mac": "AA-BB-CC-DD-EE-01", "ip": "192.168.1.77"}]
        self.assertEqual(server.limpiar_equipo(ok[0])["id"], "nas-nuevo")
        self.assertEqual(server.limpiar_equipo(ok[0])["tipo"], "otro")


class ConfiguracionTests(unittest.TestCase):
    """T-107: credenciales, direcciones y servicios se editan desde el panel, con PIN, y se guardan aparte."""
    @classmethod
    def setUpClass(cls):
        cls.httpd = ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
        threading.Thread(target=cls.httpd.serve_forever, daemon=True).start()
        cls.base = f"http://127.0.0.1:{cls.httpd.server_address[1]}"

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown(); cls.httpd.server_close()

    def setUp(self):
        tmp = tempfile.TemporaryDirectory(); self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        cfg = self.dir / "config.json"
        cfg.write_text(json.dumps({
            "checks": [{"id": "web", "name": "Web", "url": "http://192.168.1.221/", "headers": {"Authorization": "Bearer ${WEB_TOKEN}"}}],
            "homeassistant": {"url": "http://192.168.1.230:8123", "token": "${HA_TOKEN}"},
            "proxmox": {"url": "${PVE_URL}", "verify_tls": False, "nodes": {"lab01": "192.168.1.250"}},
            "github": {"enabled": False}}))
        for obj, attr, val in ((server, "CONFIG", cfg), (server, "DATA_DIR", self.dir), (server, "DATABASE_FILE", self.dir / "p.sqlite3"),
                               (server, "SETTINGS_FILE", self.dir / "settings.json"), (server, "record_event", lambda *a, **k: None)):
            p = patch.object(obj, attr, val); p.start(); self.addCleanup(p.stop)
        server._JSON_CACHE.clear()
        os.environ["PVE_URL"] = "https://192.168.1.250:8006"; self.addCleanup(os.environ.pop, "PVE_URL", None)
        os.environ["PANEL_PIN"] = "4321"; self.addCleanup(os.environ.pop, "PANEL_PIN", None)
        server.ACTION_SESSIONS.clear()

    def post(self, ruta, cuerpo):
        req = Request(self.base + ruta, data=json.dumps(cuerpo).encode(), method="POST", headers={"Content-Type": "application/json", "X-Panel": "1"})
        try:
            r = urlopen(req, timeout=5)
        except error.HTTPError as err:
            r = err
        self.addCleanup(r.close)
        return r.code, json.load(r)

    def token(self):
        return self.post("/api/unlock", {"pin": "4321"})[1]["token"]

    def test_sin_pin_no_se_ve_nada(self):
        self.assertEqual(self.post("/api/config", {"accion": "leer"})[0], 401)

    def test_credenciales_solo_se_escriben(self):
        t = self.token()
        code, d = self.post("/api/config", {"token": t, "accion": "leer"})
        v = {x["nombre"]: x for x in d["variables"]}
        self.assertEqual(set(v), {"WEB_TOKEN", "HA_TOKEN", "PVE_URL"})
        self.assertEqual((v["HA_TOKEN"]["estado"], v["HA_TOKEN"]["secreto"], v["HA_TOKEN"]["seccion"]), ("falta", True, "Home Assistant"))
        self.assertEqual((v["PVE_URL"]["estado"], v["PVE_URL"]["valor"]), ("secrets.env", "https://192.168.1.250:8006"))
        code, d = self.post("/api/config", {"token": t, "accion": "variable", "nombre": "HA_TOKEN", "valor": "ha-secreto-123"})
        self.assertEqual(code, 200)
        ha = next(x for x in d["variables"] if x["nombre"] == "HA_TOKEN")
        self.assertEqual(ha["estado"], "panel"); self.assertNotIn("valor", ha)
        self.assertNotIn("ha-secreto-123", json.dumps(d))
        self.assertEqual(server.expand("${HA_TOKEN}")[0], "ha-secreto-123")            # el panel ya lo usa
        self.assertEqual(oct((self.dir / "secretos.json").stat().st_mode & 0o777), "0o600")
        self.assertEqual(self.post("/api/config", {"token": t, "accion": "variable", "nombre": "OTRA", "valor": "x"})[0], 400)
        self.assertEqual(self.post("/api/config", {"token": t, "accion": "variable", "nombre": "HA_TOKEN", "valor": "a\nb"})[0], 400)
        self.post("/api/config", {"token": t, "accion": "variable", "nombre": "HA_TOKEN", "valor": None})
        self.assertEqual(server.expand("${HA_TOKEN}")[1], ["HA_TOKEN"])

    def test_direcciones_encima_del_repo(self):
        t = self.token()
        d = self.post("/api/config", {"token": t, "accion": "leer"})[1]
        rutas = {c["ruta"]: c for c in d["campos"]}
        self.assertIn("proxmox.nodes.lab01", rutas); self.assertNotIn("proxmox.url", rutas)      # ${VAR}: va en credenciales
        code, d = self.post("/api/config", {"token": t, "accion": "campo", "ruta": "homeassistant.url", "valor": "http://192.168.1.231:8123"})
        self.assertEqual(code, 200)
        c = next(x for x in d["campos"] if x["ruta"] == "homeassistant.url")
        self.assertEqual((c["valor"], c["repo"], c["cambiado"]), ("http://192.168.1.231:8123", "http://192.168.1.230:8123", True))
        self.assertEqual(server.read_config()["homeassistant"]["url"], "http://192.168.1.231:8123")
        self.assertEqual(server.read_config_base()["homeassistant"]["url"], "http://192.168.1.230:8123")   # config.json intacto
        self.assertEqual(self.post("/api/config", {"token": t, "accion": "campo", "ruta": "github.enabled", "valor": "sí"})[0], 400)
        self.assertEqual(self.post("/api/config", {"token": t, "accion": "campo", "ruta": "no.existe", "valor": 1})[0], 400)
        self.post("/api/config", {"token": t, "accion": "campo", "ruta": "homeassistant.url", "valor": None})
        self.assertEqual(server.read_config()["homeassistant"]["url"], "http://192.168.1.230:8123")

    def test_servicios_vigilados(self):
        t = self.token()
        nuevos = [{"id": "web", "name": "Web", "url": "http://192.168.1.221/"},
                  {"id": "nas", "kind": "server", "name": "NAS", "url": "tcp://192.168.1.77:22", "ip": "192.168.1.77", "critical": True}]
        code, d = self.post("/api/config", {"token": t, "accion": "checks", "checks": nuevos})
        self.assertEqual((code, d["checks_cambiados"], [c["id"] for c in server.read_checks()]), (200, True, ["web", "nas"]))
        self.assertEqual(self.post("/api/config", {"token": t, "accion": "checks", "checks": [{"id": "x", "url": "ftp://x"}]})[0], 400)
        self.assertEqual(self.post("/api/config", {"token": t, "accion": "checks", "checks": nuevos + [nuevos[0]]})[0], 400)
        self.assertEqual(self.post("/api/config", {"token": t, "accion": "checks", "checks": [{"id": "y", "url": "http://x", "rm": 1}]})[0], 400)
        self.post("/api/config", {"token": t, "accion": "checks", "checks": None})
        self.assertEqual([c["id"] for c in server.read_checks()], ["web"])


class RssSummaryTests(unittest.TestCase):
    def test_corta_en_una_frase_completa(self):
        import xml.etree.ElementTree as ET
        frase = "Proxmox VE 9.1 llega con copias incrementales mucho más rápidas."
        item = ET.fromstring(f"<item><description>{frase} {'palabra ' * 80}</description></item>")
        self.assertEqual(server.rss_summary(item, 120), frase)
        item = ET.fromstring("<item><description>" + "palabra " * 80 + "</description></item>")
        self.assertTrue(server.rss_summary(item, 120).endswith("…"))


class ClearEventsTests(unittest.TestCase):
    """T-56: borrar registros de Actividad, siempre detrás del PIN."""
    @classmethod
    def setUpClass(cls):
        cls.httpd = ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
        threading.Thread(target=cls.httpd.serve_forever, daemon=True).start()
        cls.base = f"http://127.0.0.1:{cls.httpd.server_address[1]}"

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        db = patch.object(server, "DATABASE_FILE", Path(tmp.name) / "panel.sqlite3")
        db.start()
        self.addCleanup(db.stop)
        server.PanelStore()
        saved = list(server.EVENTS)
        server.EVENTS.clear()
        self.addCleanup(lambda: (server.EVENTS.clear(), server.EVENTS.extend(saved)))
        old = os.environ.get("PANEL_PIN")
        os.environ["PANEL_PIN"] = "246810"
        self.addCleanup(lambda: os.environ.pop("PANEL_PIN", None) if old is None else os.environ.__setitem__("PANEL_PIN", old))
        server.record_event("page", "web", "Web", "up", "down", "error", "caída")
        server.record_event("api", "api-web", "API web", "up", "auth", "warn", "")
        server.record_event("backup", "UPID:x", "Copia", "running", "OK", "ok", "")

    def call(self, path, payload):
        req = Request(self.base + path, data=json.dumps(payload).encode(), method="POST",
                      headers={"Content-Type": "application/json", "X-Panel": "1"})
        try:
            response = urlopen(req, timeout=2)
        except error.HTTPError as err:
            response = err
        self.addCleanup(response.close)
        return response.code, json.load(response)

    def stored(self):
        with server.database() as db:
            return [r[0] for r in db.execute("SELECT source FROM events ORDER BY ts")]

    def test_sin_pin_no_borra(self):
        code, _ = self.call("/api/action", {"token": "inventado", "kind": "events.clear", "filter": "all"})
        self.assertEqual(code, 401)
        self.assertEqual(len(server.events()), 3)

    def test_borra_un_filtro_y_deja_constancia(self):
        token = self.call("/api/unlock", {"pin": "246810"})[1]["token"]
        code, body = self.call("/api/action", {"token": token, "kind": "events.clear", "filter": "failures"})
        self.assertEqual((code, body["removed"]), (200, 1))
        self.assertEqual(self.stored(), ["api", "backup", "accion"])
        self.assertEqual(server.events()[0]["id"], "events")
        code, body = self.call("/api/action", {"token": token, "kind": "events.clear", "filter": "all"})
        self.assertEqual((code, body["removed"]), (200, 3))
        self.assertEqual(self.stored(), ["accion"])  # solo la constancia del último borrado

    def test_borra_un_registro_sin_ruido(self):
        token = self.call("/api/unlock", {"pin": "246810"})[1]["token"]
        target = next(e for e in server.events() if e["source"] == "api")
        code, body = self.call("/api/action", {"token": token, "kind": "events.clear",
                                               "event": {"ts": target["ts"], "source": "api", "id": "api-web"}})
        self.assertEqual((code, body["removed"]), (200, 1))
        self.assertEqual(self.stored(), ["page", "backup"])
        self.assertNotIn("api", [e["source"] for e in server.events()])

    def test_filtro_desconocido(self):
        token = self.call("/api/unlock", {"pin": "246810"})[1]["token"]
        self.assertEqual(self.call("/api/action", {"token": token, "kind": "events.clear", "filter": "DROP"})[0], 400)


class InternetMonitorTests(unittest.TestCase):
    """T-112: la salida a Internet se vigila cada 5 s y cada corte queda en Actividad con su hora real."""
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        db = patch.object(server, "DATABASE_FILE", Path(tmp.name) / "panel.sqlite3")
        db.start()
        self.addCleanup(db.stop)
        server.PanelStore()
        saved = list(server.EVENTS)
        server.EVENTS.clear()
        self.addCleanup(lambda: (server.EVENTS.clear(), server.EVENTS.extend(saved)))
        self.mon = server.InternetMonitor()

    def sonda(self, *resultados):
        for r in resultados:
            with patch.object(server.InternetMonitor, "probe", staticmethod(lambda r=r: r)):
                self.mon.tick()

    def test_un_fallo_suelto_no_es_corte(self):
        self.sonda((12, "1.1.1.1"), (None, None), (15, "8.8.8.8"))
        snap = self.mon.snapshot()
        self.assertEqual((snap["status"], snap["latency"], snap["target"]), ("up", 15, "8.8.8.8"))
        self.assertEqual(snap["latencies"], [12, None, 15])
        self.assertEqual((snap["outages"], snap["cuts_today"], snap["down_24h"], snap["uptime_24h"]), ([], 0, 0, 100))
        self.assertEqual(server.events(), [])

    def test_corte_y_vuelta_quedan_en_actividad(self):
        self.sonda((12, "1.1.1.1"))
        antes = time.time()
        self.sonda((None, None), (None, None))
        snap = self.mon.snapshot()
        self.assertEqual(snap["status"], "down")
        self.assertGreaterEqual(snap["since"], antes)           # empieza en la primera sonda fallida, no en la segunda
        self.assertLessEqual(snap["since"], time.time())
        self.assertEqual((server.events()[0]["to"], server.events()[0]["level"]), ("down", "error"))
        self.assertIsNone(snap["outages"][0]["end"])            # sigue abierto
        self.sonda((20, "9.9.9.9"))
        snap = self.mon.snapshot()
        self.assertEqual(snap["status"], "up")
        ev = server.events()[0]
        self.assertEqual((ev["source"], ev["id"], ev["from"], ev["to"], ev["level"]), ("net", "internet", "down", "up", "ok"))
        self.assertIn("estuvo caído", ev["detail"])
        self.assertEqual(len(snap["outages"]), 1)
        self.assertIsNotNone(snap["outages"][0]["end"])
        self.assertEqual(snap["cuts_today"], 1)

    def test_si_el_panel_se_reinicia_en_un_corte_lo_cierra(self):
        server.record_event("net", "internet", "Internet", "up", "down", "error", "", ts=time.time() - 120)
        self.sonda((10, "1.1.1.1"))
        ev = server.events()[0]
        self.assertEqual(ev["to"], "up")
        self.assertIn("se reinició durante el corte", ev["detail"])

    def test_duracion_legible(self):
        self.assertEqual([server.duracion_texto(s) for s in (14, 60, 75, 3600, 3720)],
                         ["14 s", "1 min", "1 min 15 s", "1 h", "1 h 02 min"])


class ApiTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.httpd, cls.base = start(server.Handler)

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()

    def get(self, path):
        try:
            with urlopen(self.base + path, timeout=5) as response:
                return response.status, response.read()
        except error.HTTPError as err:
            err.close()
            raise

    def test_status_contract(self):
        status, body = self.get("/api/status")
        data = json.loads(body)
        self.assertEqual(status, 200)
        for key in ("version", "host", "panel", "checks", "summary", "integrations", "events"):
            self.assertIn(key, data)
        for key in ("page", "api", "server", "net", "last_check", "interval"):
            self.assertIn(key, data["summary"])
        self.assertEqual(set(data["integrations"]), {"proxmox", "opnsense", "github", "youtube", "palendev", "social", "negocio", "homeassistant"})
        self.assertIn("network", data)
        for key in ("status", "since", "latency", "latencies", "outages", "cuts_today", "down_24h", "uptime_24h"):
            self.assertIn(key, data["internet"])
        self.assertIsInstance(data["pendientes"], list)

    def test_static_and_private_files(self):
        self.assertEqual(self.get("/")[0], 200)
        self.assertEqual(self.get("/fonts/Geist-Variable.woff2")[0], 200)
        for private in ("/server.py", "/config.lab.json", "/../server.py"):
            with self.assertRaises(Exception):
                self.get(private)

    def test_youtube_avatar_head_returns_cached_image_headers(self):
        payload = b"\x89PNG\r\n\x1a\nmock-avatar"
        with tempfile.TemporaryDirectory() as directory:
            avatar = Path(directory) / "avatar.png"
            avatar.write_bytes(payload)
            with patch.object(server, "YOUTUBE_AVATAR", avatar):
                request = Request(self.base + "/api/youtube/avatar?v=test", method="HEAD")
                with urlopen(request, timeout=5) as response:
                    self.assertEqual(response.status, 200)
                    self.assertEqual(response.headers.get_content_type(), "image/png")
                    self.assertEqual(int(response.headers["Content-Length"]), len(payload))
                    self.assertEqual(response.read(), b"")

    def test_check_trigger(self):
        with urlopen(Request(self.base + "/api/check", method="POST"), timeout=5) as r:
            self.assertEqual(r.status, 202)


class VoiceTests(unittest.TestCase):
    """POST /api/yayen/voz: Piper local (aquí, un Piper falso que escribe un WAV) y sin ffmpeg → audio/wav."""

    @classmethod
    def setUpClass(cls):
        cls.httpd = ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
        threading.Thread(target=cls.httpd.serve_forever, daemon=True).start()
        cls.base = f"http://127.0.0.1:{cls.httpd.server_address[1]}"

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()

    def post(self, payload, header=True):
        req = Request(self.base + "/api/yayen/voz", data=json.dumps(payload).encode(), method="POST",
                      headers={"Content-Type": "application/json", **({"X-Panel": "1"} if header else {})})
        try:
            response = urlopen(req, timeout=10)
        except error.HTTPError as err:
            response = err
        self.addCleanup(response.close)
        return response

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        (root / "bin").mkdir()
        (root / "voces").mkdir()
        piper = root / "bin" / "piper"
        piper.write_text("#!" + sys.executable + "\n"
                         "import sys, wave\n"
                         "text = sys.stdin.read()\n"
                         "out = sys.argv[sys.argv.index('-f') + 1]\n"
                         "w = wave.open(out, 'wb'); w.setnchannels(1); w.setsampwidth(2); w.setframerate(16000)\n"
                         "w.writeframes(b'\\x00\\x00' * 160 * len(text)); w.close()\n", encoding="utf-8")
        piper.chmod(0o755)
        (root / "voces" / "es_ES-mls_10246-low.onnx").write_bytes(b"modelo")
        for name, value in (("VOICE_HOME", root), ("VOICE_DIR", root / "cache")):
            patcher = patch.object(server, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        patcher = patch.object(server.shutil, "which", lambda name: None)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.root = root

    def test_requires_panel_header(self):
        self.assertEqual(self.post({"text": "Hola"}, header=False).status, 403)

    def test_speaks_and_caches(self):
        response = self.post({"text": "Todo en orden, Jordan."})
        self.assertEqual(response.status, 200)
        self.assertEqual(response.headers.get_content_type(), "audio/wav")
        self.assertTrue(response.read().startswith(b"RIFF"))
        self.assertEqual(len(list((self.root / "cache").glob("*.wav"))), 1)
        self.assertEqual(self.post({"text": "Todo en orden, Jordan."}).status, 200)
        self.assertEqual(len(list((self.root / "cache").glob("*.wav"))), 1)

    def test_without_piper_reports_unavailable(self):
        (self.root / "bin" / "piper").unlink()
        response = self.post({"text": "Hola"})
        self.assertEqual(response.status, 503)
        self.assertIn("instalar-voz", json.loads(response.read())["error"])

    def test_rejects_bad_body(self):
        self.assertEqual(self.post({"texto": "Hola"}).status, 400)
        self.assertEqual(self.post({"text": "   "}).status, 503)

    def test_los_ajustes_no_deforman_la_voz(self):
        """Ni coro ni eco: duplicaban la voz y el eco de 18 ms la volvía ininteligible en la pantalla."""
        for semitonos in (0, 1, 4):
            filtro = server.voice_filter(semitonos, 22050)
            self.assertNotIn("chorus", filtro)
            self.assertNotIn("aecho", filtro)
            self.assertIn("loudnorm", filtro)
        self.assertNotIn("asetrate", server.voice_filter(0, 22050))            # no toca el tono
        self.assertIn("asetrate=22050*1.059463", server.voice_filter(1, 22050))  # +1 semitono
        self.assertIn("asetrate=22050*1.259921", server.voice_filter(4, 22050))  # +4: voz de niño

    def test_ritmo_y_tono_configurables(self):
        """length_scale y semitones salen de config.json; el preset solo da el valor por omisión."""
        with patch.object(server, "read_config", lambda: {"yayen": {"voice": {}}}):
            self.assertEqual(server.voice_settings()[3], 1.0)
            self.assertEqual(server.voice_settings()[4], 0.0)
        for valor, espera in ((0.9, 0.9), ("1.2", 1.2), (9, 2.0), (0.1, 0.5), ("ups", 1.0), (None, 1.0)):
            with patch.object(server, "read_config", lambda v=valor: {"yayen": {"voice": {"length_scale": v}}}):
                self.assertEqual(server.voice_settings()[3], espera)
        for preset, espera in (("natural", 0.0), ("digital", 1.0), ("nino", 4.0), ("raro", 0.0)):
            with patch.object(server, "read_config", lambda p=preset: {"yayen": {"voice": {"preset": p}}}):
                self.assertEqual(server.voice_settings()[4], espera)
        for valor, espera in ((5, 5.0), ("3.5", 3.5), (99, 8.0), (-99, -6.0)):
            with patch.object(server, "read_config",
                              lambda v=valor: {"yayen": {"voice": {"preset": "nino", "semitones": v}}}):
                self.assertEqual(server.voice_settings()[4], espera)

    def test_elige_hablante_en_las_voces_con_varios(self):
        """es_ES-sharvard-medium trae dos locutores; sin «speaker» se usa el que traiga por defecto."""
        for valor, espera in ((None, None), ("", None), (1, 1), ("2", 2), (-3, 0), ("ups", None)):
            with patch.object(server, "read_config", lambda v=valor: {"yayen": {"voice": {"speaker": v}}}):
                self.assertEqual(server.voice_settings()[5], espera)

    def test_lee_el_nombre_de_jordan_como_se_pronuncia(self):
        """En pantalla se escribe «Jordan»; en voz alta se dice «Yordan», no con jota española."""
        self.assertEqual(server.pronounce("Mira, Jordan: todo en orden."), "Mira, Yordan: todo en orden.")
        self.assertEqual(server.pronounce("sunny al 88 %"), "sunny al 88 por ciento")
        self.assertEqual(server.pronounce("palen.dev va al día"), "palen punto dev va al día")
        self.assertEqual(server.pronounce("26.5 GiB · 14 MiB"), "26.5 gigas, 14 megas")
        self.assertEqual(server.pronounce("Jordania"), "Jordania")  # solo la palabra entera

    def test_adelanto_no_hace_esperar_a_una_frase_de_verdad(self):
        """Con el CT ocupado, una petición por adelantado se rinde con 409 en vez de bloquear."""
        self.assertEqual(self.post({"text": "Hola", "prefetch": True}).status, 200)
        with patch.object(server.VOICE_SLOTS, "acquire", lambda *a, **k: False):
            adelanto = self.post({"text": "Otra frase distinta", "prefetch": True})
            self.assertEqual(adelanto.status, 409)
            real = self.post({"text": "Y otra más"})
            self.assertEqual(real.status, 503)  # la de verdad sí espera y luego avisa


class FakeHermes(BaseHTTPRequestHandler):
    """Hermes simulado: acepta «Bearer bueno» en /v1/chat/completions y, como Hermes Agent, usuario y
    contraseña en /auth/password-login (cookie «sesion») para /api/chat. `caducar` tira la primera cookie."""

    caducar = False
    entradas = 0

    def responder(self, codigo, datos=None, cookie=None):
        self.send_response(codigo)
        self.send_header("Content-Type", "application/json")
        if cookie:
            self.send_header("Set-Cookie", f"sesion={cookie}; Path=/")
        self.end_headers()
        self.wfile.write(json.dumps(datos or {}).encode())

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        if self.path == "/auth/password-login":
            type(self).entradas += 1
            if (body.get("username"), body.get("password")) != ("jordan", "clave"):
                return self.responder(401, {"error": "credenciales"})
            return self.responder(200, {"next": "/"}, cookie=f"s{type(self).entradas}")
        if self.path == "/api/audio/transcribe":
            if "sesion=" not in (self.headers.get("Cookie") or ""):
                return self.responder(401, {"error": "sin sesion"})
            if not str(body.get("data_url", "")).startswith("data:"):
                return self.responder(422, {"error": "eso no es audio"})
            type(self).transcritos.append(body.get("mime_type"))
            return self.responder(200, {"ok": True, "transcript": "¿cómo va el homelab?", "provider": "local"})
        if self.path == "/api/audio/stt-lease":
            type(self).leases.append(body.get("active"))
            return self.responder(200, {"ok": True, "active": body.get("active"), "warmed": True})
        if self.path == "/api/cron/jobs":
            jid = f"job{len(type(self).trabajos) + 1}"
            type(self).trabajos[jid] = {"id": jid, "name": body.get("name"), "prompt": body.get("prompt")}
            return self.responder(200, type(self).trabajos[jid])
        if self.path.endswith("/trigger"):
            jid = self.path.split("/")[4]
            if type(self).trabajos[jid]["name"] == "sin-respuesta":
                return self.responder(200, type(self).trabajos[jid])   # se dispara y no termina nunca
            sid = f"local-{len(type(self).ejecuciones.get(jid, [])) + 1}"
            pregunta = type(self).trabajos[jid]["prompt"]
            type(self).ejecuciones.setdefault(jid, []).insert(0, {"id": sid, "ended_at": 1.0})
            type(self).sesiones[sid] = [
                {"role": "user", "content": pregunta},
                {"role": "assistant", "content": ""},                       # turno de herramienta
                {"role": "tool", "content": "{}"},
                {"role": "assistant", "content": f"Miré el homelab: {pregunta.strip()[-20:]}"},
            ]
            return self.responder(200, type(self).trabajos[jid])
        if self.path == "/v1/abierto":   # como omniroute: contesta sin credenciales
            if self.headers.get("Authorization"):
                return self.responder(400, {"error": "aqui no se manda Authorization"})
            return self.responder(200, {"reply": f"Eco: {body['messages'][-1]['content']}"})
        if self.path == "/api/chat":
            cookie = (self.headers.get("Cookie") or "")
            if "sesion=" not in cookie or (type(self).caducar and cookie.endswith("s1")):
                return self.responder(401, {"error": "sin sesion"})
            return self.responder(200, {"reply": f"Eco: {body['messages'][-1]['content']}"})
        ok = self.headers.get("Authorization") == "Bearer bueno" and self.path == "/v1/chat/completions"
        self.responder(200 if ok else 401,
                       {"choices": [{"message": {"content": f"Eco: {body['messages'][-1]['content']}"}}]})

    # --- el baile del cron del agente: cambiar prompt, disparar, leer la sesión que deja ---
    trabajos = {}
    ejecuciones = {}
    sesiones = {}
    transcritos = []
    leases = []

    def sesion(self):
        return (self.headers.get("Cookie") or "")

    def do_GET(self):
        if not self.sesion():
            return self.responder(401, {"error": "sin sesion"})
        if self.path == "/api/cron/jobs":
            return self.responder(200, list(type(self).trabajos.values()))
        if self.path.endswith("/runs"):
            jid = self.path.split("/")[4]
            return self.responder(200, {"runs": type(self).ejecuciones.get(jid, [])})
        if self.path.startswith("/api/sessions/"):
            sid = self.path.split("/")[3]
            return self.responder(200, {"messages": type(self).sesiones.get(sid, [])})
        return self.responder(404, {"error": "no existe"})

    def do_PUT(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        jid = self.path.split("/")[4]
        type(self).trabajos[jid].update(body.get("updates") or {})
        return self.responder(200, type(self).trabajos[jid])

    def log_message(self, *args):
        pass


class HermesTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.hermes = ThreadingHTTPServer(("127.0.0.1", 0), FakeHermes)
        cls.httpd = ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
        for srv in (cls.hermes, cls.httpd):
            threading.Thread(target=srv.serve_forever, daemon=True).start()
        cls.base = f"http://127.0.0.1:{cls.httpd.server_address[1]}"
        cls.hermes_url = f"http://127.0.0.1:{cls.hermes.server_address[1]}"

    @classmethod
    def tearDownClass(cls):
        for srv in (cls.hermes, cls.httpd):
            srv.shutdown()
            srv.server_close()

    def call(self, payload=None, header=True):
        req = Request(self.base + "/api/yayen/pregunta", data=None if payload is None else json.dumps(payload).encode(),
                      method="GET" if payload is None else "POST",
                      headers={"Content-Type": "application/json", **({"X-Panel": "1"} if header else {})})
        try:
            response = urlopen(req, timeout=10)
        except error.HTTPError as err:
            response = err
        self.addCleanup(response.close)
        return response, json.loads(response.read() or b"{}")

    def ajustes(self, **cambios):
        """Reemplaza hermes_settings() con la URL del Hermes simulado y lo que se quiera cambiar."""
        base = {"url": self.hermes_url, "chat_path": "/v1/chat/completions", "token": "", "model": "",
                "user": "", "password": "", "login_path": "/auth/password-login", "auth": "auto",
                "mode": "openai", "job": "yayen-pregunta"}
        base.update(cambios)
        patcher = patch.object(server, "hermes_settings", lambda: dict(base))
        patcher.start()
        self.addCleanup(patcher.stop)

    def use(self, token):
        self.ajustes(token=token)

    def olvidar_sesion(self):
        """Deja la sesión de Hermes como recién arrancado el panel."""
        server.HERMES_SESSION["opener"] = None
        self.addCleanup(server.HERMES_SESSION.update, {"opener": None})

    def test_not_configured(self):
        with patch.object(server, "hermes_settings", lambda: {"url": "", "chat_path": "/v1/chat/completions",
                                                              "token": "", "model": "", "user": "", "password": "",
                                                              "login_path": "/auth/password-login", "auth": "auto",
                                                              "mode": "openai", "job": "yayen-pregunta"}):
            self.assertEqual(self.call()[1], {"configured": False})
            response, data = self.call({"text": "Hola"})
            self.assertEqual(response.status, 502)
            self.assertIn("HERMES_URL", server.YAYEN_ULTIMO_ERROR[0])   # en pantalla, sin nombres: ver el registro

    def test_url_sin_credenciales_no_esta_configurado(self):
        self.ajustes()
        self.assertEqual(self.call()[1], {"configured": False})
        response, data = self.call({"text": "Hola"})
        self.assertEqual(response.status, 502)
        self.assertIn("HERMES_USER", server.YAYEN_ULTIMO_ERROR[0])   # en pantalla, sin nombres: ver el registro

    def test_reply_through_panel(self):
        self.use("bueno")
        self.assertEqual(self.call()[1], {"configured": True})
        response, data = self.call({"text": "¿Cómo va la RAM?"})
        self.assertEqual(response.status, 200)
        self.assertEqual(data["reply"], "Eco: ¿Cómo va la RAM?")

    def test_bad_token_and_header(self):
        self.use("malo")
        response, data = self.call({"text": "Hola"})
        self.assertEqual(response.status, 502)
        self.assertIn("token", server.YAYEN_ULTIMO_ERROR[0])   # en pantalla, sin nombres: ver el registro
        self.assertEqual(self.call({"text": "Hola"}, header=False)[0].status, 403)

    def test_entra_con_usuario_y_contrasena(self):
        """Como Hermes Agent: sin token, entra por el formulario y usa la cookie en /api/chat."""
        self.olvidar_sesion()
        self.ajustes(chat_path="/api/chat", user="jordan", password="clave")
        self.assertEqual(self.call()[1], {"configured": True})
        entradas = FakeHermes.entradas
        response, data = self.call({"text": "¿Cómo va todo?"})
        self.assertEqual(response.status, 200)
        self.assertEqual(data["reply"], "Eco: ¿Cómo va todo?")
        self.assertEqual(FakeHermes.entradas, entradas + 1)

    def test_reutiliza_la_sesion_abierta(self):
        self.olvidar_sesion()
        self.ajustes(chat_path="/api/chat", user="jordan", password="clave")
        self.call({"text": "Primera"})
        entradas = FakeHermes.entradas
        self.assertEqual(self.call({"text": "Segunda"})[1]["reply"], "Eco: Segunda")
        self.assertEqual(FakeHermes.entradas, entradas)  # no vuelve a entrar

    def test_vuelve_a_entrar_si_la_cookie_caduco(self):
        self.olvidar_sesion()
        self.ajustes(chat_path="/api/chat", user="jordan", password="clave")
        FakeHermes.caducar = True
        self.addCleanup(setattr, FakeHermes, "caducar", False)
        response, data = self.call({"text": "Hola"})
        self.assertEqual(response.status, 200)
        self.assertEqual(data["reply"], "Eco: Hola")

    def test_backend_sin_credenciales(self):
        """El router de modelos que usa Hermes (omniroute) no pide nada: auth=none no manda Bearer ni entra."""
        self.olvidar_sesion()
        self.ajustes(auth="none", chat_path="/v1/abierto", user="jordan", password="clave")
        self.assertEqual(self.call()[1], {"configured": True})
        entradas = FakeHermes.entradas
        response, data = self.call({"text": "Hola"})
        self.assertEqual(response.status, 200)        # contesta, y el simulador rechaza si llega Authorization
        self.assertEqual(data["reply"], "Eco: Hola")
        self.assertEqual(FakeHermes.entradas, entradas)   # y no intenta entrar con usuario/contraseña

    def test_auth_fuerza_el_modo(self):
        self.ajustes(auth="token", token="bueno", user="jordan", password="clave")
        self.assertEqual(self.call({"text": "Hola"})[1]["reply"], "Eco: Hola")   # usa el token
        self.ajustes(auth="session", token="bueno", chat_path="/api/chat", user="jordan", password="clave")
        self.olvidar_sesion()
        self.assertEqual(self.call({"text": "Hola"})[1]["reply"], "Eco: Hola")   # ignora el token y entra

    def test_modo_agente_pregunta_por_el_cron(self):
        """El agente Hermes no tiene API de chat: se le cambia el prompt a un trabajo, se dispara y se lee."""
        self.olvidar_sesion()
        FakeHermes.trabajos.clear(); FakeHermes.ejecuciones.clear(); FakeHermes.sesiones.clear()
        self.addCleanup(FakeHermes.trabajos.clear)
        patcher = patch.object(server, "HERMES_AGENTE_SONDEO", 0.05)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.ajustes(mode="agente", auth="session", user="jordan", password="clave")
        response, data = self.call({"text": "¿Cómo va el homelab?"})
        self.assertEqual(response.status, 200)
        self.assertIn("Miré el homelab", data["reply"])
        # creó un solo trabajo y lo reutiliza en la siguiente pregunta
        self.assertEqual(len(FakeHermes.trabajos), 1)
        self.assertEqual(list(FakeHermes.trabajos.values())[0]["name"], "yayen-pregunta")
        self.call({"text": "¿Y ahora?"})
        self.assertEqual(len(FakeHermes.trabajos), 1)

    def test_el_agente_que_no_contesta_a_tiempo(self):
        self.olvidar_sesion()
        FakeHermes.trabajos.clear(); FakeHermes.ejecuciones.clear()
        self.addCleanup(FakeHermes.trabajos.clear)
        for nombre, valor in (("HERMES_AGENTE_SONDEO", 0.02), ("HERMES_AGENTE_ESPERA", 0.1)):
            patcher = patch.object(server, nombre, valor)
            patcher.start()
            self.addCleanup(patcher.stop)
        self.ajustes(mode="agente", auth="session", job="sin-respuesta", user="jordan", password="clave")
        response, data = self.call({"text": "Hola"})
        self.assertEqual(response.status, 502)
        self.assertIn("tardando", server.YAYEN_ULTIMO_ERROR[0])   # en pantalla, sin nombres: ver el registro

    def test_ignora_los_turnos_sin_texto_y_el_silencio(self):
        mensajes = {"messages": [
            {"role": "assistant", "content": "primera"},
            {"role": "tool", "content": "{}"},
            {"role": "assistant", "content": ""},
            {"role": "assistant", "content": "  la buena  "},
        ]}
        self.assertEqual(server.hermes_ultima_respuesta(mensajes), "la buena")
        self.assertEqual(server.hermes_ultima_respuesta({"messages": [{"role": "assistant", "content": "[SILENT]"}]}), "")
        self.assertEqual(server.hermes_ultima_respuesta(
            {"messages": [{"role": "assistant", "content": [{"text": "en trozos"}]}]}), "en trozos")

    def oir(self, payload, ruta="/api/yayen/escucha", header=True):
        req = Request(self.base + ruta, data=json.dumps(payload).encode(), method="POST",
                      headers={"Content-Type": "application/json", **({"X-Panel": "1"} if header else {})})
        try:
            response = urlopen(req, timeout=10)
        except error.HTTPError as err:
            response = err
        self.addCleanup(response.close)
        return response, json.loads(response.read() or b"{}")

    def test_escucha_manda_el_audio_al_whisper_de_hermes(self):
        """La pantalla graba; el panel no transcribe: se lo pasa al Whisper local que Hermes ya tiene."""
        self.olvidar_sesion()
        FakeHermes.transcritos.clear()
        self.ajustes(auth="session", user="jordan", password="clave")
        response, data = self.oir({"audio": "data:audio/webm;base64,AAAA", "mime": "audio/webm"})
        self.assertEqual(response.status, 200)
        self.assertEqual(data["text"], "¿cómo va el homelab?")
        self.assertEqual(FakeHermes.transcritos, ["audio/webm"])

    def test_escucha_rechaza_lo_que_no_es_audio(self):
        self.ajustes(auth="session", user="jordan", password="clave")
        self.assertEqual(self.oir({"audio": "hola"})[0].status, 400)
        self.assertEqual(self.oir({"texto": "hola"})[0].status, 400)
        self.assertEqual(self.oir({"audio": "data:audio/webm;base64,AA"}, header=False)[0].status, 403)

    def test_calienta_whisper_antes_de_hablar(self):
        """Mientras Jordan habla, Hermes va cargando el modelo para que la transcripción no lo pague."""
        self.olvidar_sesion()
        FakeHermes.leases.clear()
        self.ajustes(auth="session", user="jordan", password="clave")
        self.assertEqual(self.oir({"active": True}, "/api/yayen/escucha/calienta")[1], {"ready": True})
        self.assertEqual(self.oir({"active": False}, "/api/yayen/escucha/calienta")[1], {"ready": True})
        self.assertEqual(FakeHermes.leases, [True, False])

    def test_sin_hermes_no_hay_oido(self):
        with patch.object(server, "hermes_settings", lambda: {"url": "", "chat_path": "", "token": "", "model": "",
                                                              "user": "", "password": "", "login_path": "/x",
                                                              "auth": "auto", "mode": "openai", "job": "y"}):
            response, data = self.oir({"audio": "data:audio/webm;base64,AA"})
            self.assertEqual(response.status, 503)
            self.assertIn("HERMES_URL", server.YAYEN_ULTIMO_ERROR[0])   # en pantalla, sin nombres: ver el registro

    def test_contrasena_mala(self):
        self.olvidar_sesion()
        self.ajustes(chat_path="/api/chat", user="jordan", password="equivocada")
        response, data = self.call({"text": "Hola"})
        self.assertEqual(response.status, 502)
        self.assertIn("HERMES_USER", server.YAYEN_ULTIMO_ERROR[0])   # en pantalla, sin nombres: ver el registro


if __name__ == "__main__":
    unittest.main()
