"""Pruebas rápidas del servidor. Ejecutar desde panel/: python3 -m unittest discover tests"""

import json
import os
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from urllib.request import Request, urlopen

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import server  # noqa: E402


class ConfigTests(unittest.TestCase):
    def load(self, data):
        with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as fh:
            json.dump(data, fh)
        self.addCleanup(os.unlink, fh.name)
        server.CONFIG = Path(fh.name)
        return server.read_services()

    def test_list_is_normalized(self):
        services = self.load([{"name": "A", "url": "http://a"}, "basura", {"url": "http://b", "group": "G"}])
        self.assertEqual([s["name"] for s in services], ["A", "http://b"])
        self.assertEqual(services[0]["group"], "General")
        self.assertEqual(services[1]["group"], "G")
        self.assertFalse(services[0]["critical"])
        self.assertTrue(services[0]["verify_tls"])

    def test_object_form_and_explicit_id(self):
        services = self.load({"services": [{"id": "npm", "name": "NPM", "url": "http://npm"}]})
        self.assertEqual(services[0]["id"], "npm")

    def test_invalid_url(self):
        self.assertEqual(server.check_service({"url": "ftp://x"})[0], "invalid")


class ApiTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.httpd = server.ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
        cls.base = f"http://127.0.0.1:{cls.httpd.server_address[1]}"
        threading.Thread(target=cls.httpd.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()

    def get(self, path):
        with urlopen(self.base + path, timeout=5) as r:
            return r.status, r.read()

    def test_status_contract(self):
        status, body = self.get("/api/status")
        data = json.loads(body)
        self.assertEqual(status, 200)
        for key in ("host", "cpu", "memory", "disks", "net", "history", "services", "summary", "events", "version"):
            self.assertIn(key, data)
        for key in ("total", "up", "down", "critical_down", "last_check", "interval"):
            self.assertIn(key, data["summary"])

    def test_static_and_private_files(self):
        self.assertEqual(self.get("/")[0], 200)
        with self.assertRaises(Exception):
            self.get("/server.py")

    def test_check_trigger(self):
        with urlopen(Request(self.base + "/api/check", method="POST"), timeout=5) as r:
            self.assertEqual(r.status, 202)


if __name__ == "__main__":
    unittest.main()
