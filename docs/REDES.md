# Redes: conectar Instagram y TikTok

La pestaña **Redes** muestra YouTube (ya conectado) y las cuentas de `config.lab.json → social.accounts`:

| Tarjeta | Red | Secretos en `/etc/homelab-panel/secrets.env` |
|---|---|---|
| palen.dev | Instagram `@palen.dev` | `IG_PALENDEV_TOKEN` |
| JMTS | Instagram `@jmts.rd` | `IG_JMTS_TOKEN` |
| JM Fideliza | Instagram `@jmfideliza` · **por crear** (`"pending": true`) | `IG_JMFIDELIZA_TOKEN` (cuando exista) |
| palen.dev | TikTok `@palen.dev` | `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET` |

X se quitó: leer seguidores y mensajes exige un plan de pago de su API.

Los tokens **nunca** van por chat ni a git: solo en `secrets.env` del CT 111. Todo lo de abajo se corre **dentro del CT** (`pct enter 111`). La herramienta `tools/redes.py` nunca imprime tokens.

## Qué da cada red

| | Seguidores | Comentarios | Mensajes directos |
|---|---|---|---|
| Instagram | sí | últimas 24 h, en las 5 publicaciones más recientes | conversaciones con actividad en las últimas 24 h (si el token tiene el permiso) |
| TikTok | sí | cuánto subieron hoy los comentarios de los 10 últimos vídeos | no existe en la API |
| YouTube | sí (suscriptores) | últimas 24 h de todo el canal | no existen |

Si a un token le falta un permiso, la tarjeta lo dice («El token no da acceso a mensajes») en vez de inventar un número.

## Instagram: probar el token que ya tienes

1. Pon el token en `secrets.env`. Si un mismo token ve las dos cuentas, usa el mismo valor en ambas:

   ```sh
   nano /etc/homelab-panel/secrets.env      # IG_PALENDEV_TOKEN=…  IG_JMTS_TOKEN=…
   systemctl restart homelab-panel
   python3 /opt/homelab-panel/app/tools/redes.py instagram
   ```

2. La herramienta dice, por cuenta: qué tipo de token es, la cuenta que ve, sus seguidores, y si hay acceso a **comentarios** y a **mensajes**.

Hay dos tipos de token de Meta y el panel acepta los dos:

- **`IG…`** (API de Instagram con inicio de sesión de Instagram). Caduca a los 60 días; el panel lo **renueva solo** cada 7 días y guarda el nuevo en `/var/lib/homelab-panel` (no toca `secrets.env`).
- **`EAA…`** (API de Instagram con inicio de sesión de Facebook). El panel busca la página de Facebook ligada a la cuenta de Instagram y usa el token de esa página.

Un token de publicar suele traer solo el permiso de publicar. Si la herramienta dice que faltan comentarios o mensajes, genera uno nuevo en tu app de Meta (developers.facebook.com → tu app → Instagram → *Configuración de la API*) marcando:

- con inicio de sesión de Instagram: `instagram_business_basic`, `instagram_business_manage_comments`, `instagram_business_manage_messages`;
- con inicio de sesión de Facebook: `instagram_basic`, `instagram_manage_comments`, `instagram_manage_messages`, `pages_show_list`, `pages_read_engagement`.

Las dos cuentas deben ser **profesionales** (empresa o creador). Para el token `EAA…` también deben estar ligadas a una página de Facebook. Como eres el dueño de la app, no necesitas la revisión de Meta para leer tus propias cuentas.

## TikTok: registrar la app (una vez)

1. Entra en <https://developers.tiktok.com> con la cuenta de TikTok **@palen.dev** → **Manage apps** → **Connect an app**.
2. Datos de la app: nombre «Panel HomeLab», icono, categoría y descripción («panel interno que muestra seguidores y comentarios de mi propia cuenta»). Términos: `https://palen.dev/terminos/` · Privacidad: `https://palen.dev/privacidad/`. Están en `palendev/web`, rama `rama/eloquent-hawking-9n1dfi` (commit `db0c4a8`, junto con la página de retorno `/tiktok/callback/`); hay que desplegarlas con `scripts/desplegar.sh` antes de enviar la app a revisión.
3. **Products → Login Kit** (Web). En *Redirect URI* pon exactamente: `https://palen.dev/tiktok/callback/`. Esa página no necesita existir: TikTok solo pone el código en la URL.
4. **Scopes**: `user.info.basic`, `user.info.profile`, `user.info.stats` y `video.list`.
5. Mientras la revisan, usa el **Sandbox** de la app y añade @palen.dev como *target user*. Así funciona ya con tu cuenta.
6. Copia **Client key** y **Client secret** a `secrets.env` (`TIKTOK_CLIENT_KEY=…`, `TIKTOK_CLIENT_SECRET=…`) y reinicia: `systemctl restart homelab-panel`.
7. Autoriza tu cuenta:

   ```sh
   python3 /opt/homelab-panel/app/tools/redes.py tiktok-url
   # abre el enlace, acepta, copia la URL a la que te manda TikTok (…/tiktok/callback/?code=…)
   python3 /opt/homelab-panel/app/tools/redes.py tiktok-codigo 'URL-COPIADA'
   ```

El token de TikTok dura 24 h y el panel lo renueva solo con el *refresh token*, que dura un año. Si algún día la tarjeta pide volver a autorizar, repite el paso 7.

## JM Fideliza

Cuando crees la cuenta de Instagram, quita `"pending": true` de `ig-jmfideliza` en `config.lab.json`, confirma el @ y pon su token en `IG_JMFIDELIZA_TOKEN`.
