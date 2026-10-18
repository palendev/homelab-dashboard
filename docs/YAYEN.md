# Yayen: el asistente del Inicio

Voz elegida: **Digital**.
Código: `panel/static/js/yayen.js` (lo monta la pestaña Inicio) y el bloque «Yayen» de `static/css/app.css`.

## Cómo se usa

| Gesto | Qué hace |
|---|---|
| Un toque sobre Yayen | Abre sus opciones en órbita. Responden **en local**, con los datos de `/api/status`, dentro de una nube blanca. |
| Otro toque (Yayen, la nube o el fondo) | Cierra el panel. Si la nube lleva a una pestaña, tocarla te lleva allí. |
| Mantener pulsado (0,45 s) | Modo **Hermes**: aparece un campo para escribirle; la respuesta sale en la nube y en voz alta. Sin `HERMES_URL` solo avisa que falta. El micrófono llegará con Whisper local. |

## Voz («Digital»)

La pantalla pide el audio al servidor (`POST /api/yayen/voz`, cabecera `X-Panel: 1`, cuerpo `{"text": "…"}`) y lo reproduce
por la salida de audio de donde esté abierto el panel. El servidor usa **Piper** local con la voz `es_ES-mls_10246-low` y el
ajuste «Digital» (+2 semitonos, coro y eco leves, pausas largas recortadas) con `ffmpeg`; guarda cada frase en
`/var/lib/homelab-panel/voz` para no repetir el trabajo. Sin Piper instalado responde 503 y la pantalla usa la voz del
navegador (en Linux casi nunca trae voces en español: por eso «no sonaba»).

Instalar una vez, desde el nodo de Proxmox:

```sh
pct exec 111 -- sh /opt/homelab-panel/app/tools/instalar-voz.sh
```

La mini PC necesita una salida de audio (altavoz USB o el conector de 3,5 mm) para oírla.

## Hermes

El panel hace de puente: `GET /api/yayen/hermes` → `{"configured": true|false}` y `POST /api/yayen/hermes` (cabecera `X-Panel: 1`,
`{"text": "…"}`) → `{"reply": "…"}`. El servidor llama a `HERMES_URL` + `HERMES_CHAT_PATH` con `Authorization: Bearer HERMES_TOKEN`
en formato OpenAI (`messages`) y acepta como respuesta `choices[0].message.content` o un JSON con `reply`/`response`/`output`/`text`.
El token nunca llega a la pantalla. En la mini PC hace falta un teclado en pantalla (o USB) para escribirle hasta que llegue el micrófono.

## Lo que hay que rellenar (en el CT 111)

Todo va en `/etc/homelab-panel/secrets.env`, nunca en git ni por chat. `config.lab.json → yayen` ya los lee como `${VARIABLE}`.
Al desplegar, `deploy/instalar.sh` añade al final de `secrets.env` las claves nuevas que falten (vacías); nunca cambia las que ya tienen valor.

| Clave | Qué poner |
|---|---|
| `HERMES_URL` | URL base de la API de Hermes (LXC 102) en la LAN, sin barra final. Ej.: `http://192.168.1.X:8642` |
| `HERMES_CHAT_PATH` | Ruta para mandarle mensajes. Si es compatible con OpenAI: `/v1/chat/completions` (valor por defecto) |
| `HERMES_TOKEN` | Clave o token de su API (se envía como `Authorization: Bearer …`) |
| `HERMES_MODEL` | Solo si su API pide un modelo o perfil; vacío = el de Hermes |
| `YAYEN_STT_URL` | Whisper local (Wyoming) para entenderte. Ej.: `tcp://192.168.1.X:10300` |
| `YAYEN_TTS_URL` | Piper local (Wyoming) para la voz de Yayen. Ej.: `tcp://192.168.1.X:10200` |
| `YAYEN_TTS_VOICE` | Voz base de Piper (`es_ES-mls_10246-low`, la que instala `tools/instalar-voz.sh`) |

Después: `systemctl restart homelab-panel`.

## Pendiente

2. **Oído local:** Whisper (Wyoming) para entenderte mientras mantienes pulsado. La voz de Yayen ya es local (Piper en el CT).
3. **Micrófono en la mini PC:** Chromium solo lo permite en páginas seguras. En el kiosco hace falta
   `--unsafely-treat-insecure-origin-as-secure=http://192.168.1.30:8080` o servir el panel por HTTPS (NPM).
4. **Salida de voz:** opción «Dónde habla Yayen» (computadora, mini PC o ambas).
