#!/usr/bin/env python3
"""Ayudante de la pestaña Redes. Se corre DENTRO del CT del panel; nunca imprime tokens.

  python3 tools/redes.py instagram            # ¿sirven los tokens IG_* de secrets.env? qué ve cada uno
  python3 tools/redes.py tiktok-url           # enlace para autorizar la app de TikTok (una vez)
  python3 tools/redes.py tiktok-codigo URL    # pega la URL a la que te mandó TikTok (o solo el code=…)

Por defecto usa /etc/homelab-panel/{config.json,secrets.env} y /var/lib/homelab-panel, como el servicio.
Guía completa: docs/REDES.md
"""
import json
import os
import secrets
import sys
from pathlib import Path
from urllib.parse import parse_qs, urlencode, urlsplit

# Como root crearía archivos que el servicio no puede leer: se vuelve a lanzar como su usuario.
if os.geteuid() == 0 and Path("/etc/homelab-panel/config.json").exists():
    os.execvp("runuser", ["runuser", "-u", "homelab-panel", "--", sys.executable, *sys.argv])

if Path("/etc/homelab-panel/config.json").exists():
    os.environ.setdefault("PANEL_CONFIG", "/etc/homelab-panel/config.json")
    os.environ.setdefault("PANEL_SECRETS", "/etc/homelab-panel/secrets.env")
    os.environ.setdefault("PANEL_DATA", "/var/lib/homelab-panel")
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import server  # noqa: E402

server.load_secrets()


def accounts(network):
    return [a for a in (server.read_config().get("social") or {}).get("accounts", [])
            if isinstance(a, dict) and a.get("network") == network]


def cmd_instagram():
    found = False
    for acc in accounts("instagram"):
        found = True
        name = f"{acc.get('name')} ({acc.get('handle')})"
        if acc.get("pending"):
            print(f"· {name}: cuenta marcada «por crear», se salta")
            continue
        token, missing = server.expand(acc.get("token", ""))
        if missing or not token:
            print(f"✗ {name}: falta {', '.join(missing) or 'token'} en secrets.env")
            continue
        kind = "Instagram (inicio de sesión de Instagram, IG…)" if token.startswith("IG") else "Facebook (EAA…, vía página)"
        try:
            stats = server.instagram_stats(token, acc.get("handle", ""), str(acc.get("ig_user_id") or ""))
        except server.IntegrationError as error:
            print(f"✗ {name}: token de {kind} → {error}")
            continue
        except OSError as error:
            print(f"✗ {name}: sin conexión con Meta ({error})")
            continue
        print(f"✓ {name}: token de {kind}")
        print(f"    cuenta {stats['handle']} · {stats['followers']} seguidores · {stats.get('posts')} publicaciones")
        print(f"    comentarios: {'sí' if stats['new_comments'] is not None else 'NO (falta permiso de comentarios)'}"
              f" · mensajes directos: {'sí' if stats['new_messages'] is not None else 'NO (falta permiso de mensajes)'}")
    if not found:
        print("No hay cuentas de Instagram en config.json → social.accounts")


def tiktok_account():
    accs = accounts("tiktok")
    if not accs:
        sys.exit("No hay cuenta de TikTok en config.json → social.accounts")
    acc = accs[0]
    key, m1 = server.expand(acc.get("client_key", ""))
    secret, m2 = server.expand(acc.get("client_secret", ""))
    if m1 or m2 or not key or not secret:
        sys.exit(f"Falta {', '.join(m1 + m2) or 'TIKTOK_CLIENT_KEY/TIKTOK_CLIENT_SECRET'} en secrets.env")
    return acc, key, secret


def cmd_tiktok_url():
    acc, key, _ = tiktok_account()
    state = secrets.token_urlsafe(12)
    print("1) Abre este enlace con la sesión de @palen.dev en TikTok y acepta:\n")
    print("https://www.tiktok.com/v2/auth/authorize/?" + urlencode({
        "client_key": key, "scope": "user.info.basic,user.info.profile,user.info.stats,video.list",
        "response_type": "code", "redirect_uri": acc["redirect_uri"], "state": state}))
    print(f"\n2) TikTok te manda a {acc['redirect_uri']}?code=… (aunque la página no exista, no pasa nada).")
    print("3) Copia esa URL completa y corre:  python3 tools/redes.py tiktok-codigo 'URL'")


def cmd_tiktok_code(arg):
    acc, key, secret = tiktok_account()
    code = parse_qs(urlsplit(arg).query).get("code", [arg])[0] if "code=" in arg else arg
    status, tok = server.http_form(f"{server.TIKTOK_API}/oauth/token/", {
        "client_key": key, "client_secret": secret, "code": code, "grant_type": "authorization_code",
        "redirect_uri": acc["redirect_uri"]})
    if status != 200 or not (tok or {}).get("access_token"):
        sys.exit(f"✗ TikTok rechazó el código: {(tok or {}).get('error_description') or status}. Pide uno nuevo con tiktok-url.")
    path = server.tiktok_token_file(str(acc.get("id")))
    server.save_private(path, {"access_token": tok["access_token"], "refresh_token": tok.get("refresh_token"),
                               "expires_at": server.time.time() + int(tok.get("expires_in", 86400)), "scope": tok.get("scope")})
    print(f"✓ TikTok autorizado (permisos: {tok.get('scope')}). Guardado en {path} (solo lectura para el servicio).")
    try:
        stats = server.tiktok_stats(str(acc.get("id")), key, secret)
        print(f"  {stats.get('handle') or acc.get('handle')}: {stats['followers']} seguidores")
    except server.IntegrationError as error:
        print(f"  Aviso al leer la cuenta: {error}")
    print("  La pestaña Redes lo mostrará en el próximo sondeo (≤ 5 min).")


if __name__ == "__main__":
    args = sys.argv[1:]
    if args[:1] == ["instagram"]:
        cmd_instagram()
    elif args[:1] == ["tiktok-url"]:
        cmd_tiktok_url()
    elif args[:1] == ["tiktok-codigo"] and len(args) == 2:
        cmd_tiktok_code(args[1])
    else:
        print(__doc__)
