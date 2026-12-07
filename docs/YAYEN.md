# Yayen: el asistente del Inicio

Voz elegida: **Digital**.
Código: `panel/static/js/yayen.js` (lo monta la pestaña Inicio) y el bloque «Yayen» de `static/css/app.css`.

## Personalidad, emociones y movimiento

El personaje ahora usa `YayenVivo` del repo [`palendev/yayen`](https://github.com/palendev/yayen), commits `2794974`, `61e0e79` y `8abcfb5` (MIT). Se integra como SVG local en `static/js/lib/vendor/`; no descarga recursos externos. El commit `8abcfb5` añade `encuadre: cerca`, usado por el dashboard para llenar mejor las cajas compactas de Inicio y el menú; los efectos pueden sobresalir dentro del contenedor visual. El dashboard conserva su menú, Hermes, micrófono y voz Piper.

Los estados salen de señales reales: todo en orden → contenta; aviso → preocupada; fallo → enfadada; noche/reposo → dormida; sondeo → buscando; modo grabación → gafas y REC; escucha, pensamiento y voz usan sus poses correspondientes. Cuando Hermes falla, Yayen muestra enfado durante unos segundos. Si Inicio está en orden y no hay actividad, entra de vez en cuando (cada 24–42 segundos) en una pose breve de curiosidad, guiño, timidez o majestuosidad; vuelve sola a su expresión normal. No lo hace mientras hay una alerta, grabación, descanso, diálogo, pregunta a Hermes o acción local activa. Es personalidad ambiental, no un indicador de trabajo.

Las futuras funciones locales pueden comunicar su actividad mientras ocurre, y limpiar el estado al terminar:

```js
Dash.yayen.estado('compilando', { items: ['server.py', 'yayen.js'] });
// Al terminar la compilación/despliegue/sincronización:
Dash.yayen.normal();
// Alternativa temporal (máximo 2 minutos):
Dash.yayen.estado('desplegando', { duracionMs: 30000 });
```

Estados incluidos: `revisando`, `compilando`, `desplegando`, `descargando`, `subiendo`, `sincronizando`, `analizando`, `trabajando`, `leyendo`, `esperando`, `grabando`, `hablando`, `celebrando`, `pensando` y `escuchando`. `Dash.yayen.gesto(id, duracionMs)` permite las emociones del catálogo (alegre, curioso, escéptico, sorprendido, enamorado, preocupado, triste, enfadado, furioso, dormido, entre otras); `Dash.yayen.accion(id, opciones)` permite acciones con objetos. También se puede emitir el evento local `yayen:estado` con `{estado, opciones, duracionMs}`; `yayen:normal` restaura el estado derivado del panel.

**Siempre vivo (T-55).** Respira, parpadea, mira alrededor y sigue el dedo también en la mini PC. Allí va en modo ligero: 12 fps, sin desenfoques, sin motas de luz y con menos partículas. Cada Yayen se pausa cuando su pestaña no está a la vista. Ninguna operación futura se representa hasta que el flujo local la anuncie.

**Más grande.** En Inicio y en el menú usa `encuadre: 'cerca'` de `YayenVivo`: el personaje llena su caja y los efectos (humo, «ja ja», objetos) se salen por fuera sin recortarse.

**En Workflows (T-58).** El centro del mapa es Yayen vivo (con «HomeLab» y los nodos debajo) en lugar del logo de palen.dev. Va encima del dibujo para no reiniciarse en cada sondeo y comparte el ánimo del de Inicio. Para poner otro Yayen en cualquier pestaña: `Dash.yayen.avatar(elemento, 'id-de-la-pestaña')`.

Al preguntar a Hermes, la pose de pensamiento cubre la petición real y termina al recibir su respuesta. Hermes no publica actividad general en segundo plano al panel; trabajos futuros solo se mostrarán cuando un flujo local emita explícitamente su estado, y deben volver a `normal` al terminar. Si Inicio está en orden y tranquilo, entra de vez en cuando en una pose breve (T-51 de Codex).

## Cómo se usa

| Gesto | Qué hace |
|---|---|
| Un toque sobre Yayen | Abre sus opciones en órbita. Responden **en local** y **en silencio**, con los datos de `/api/status`, dentro de una nube blanca. |
| Otro toque (Yayen, la nube o el fondo) | Cierra el panel. Si la nube lleva a una pestaña, tocarla te lleva allí. |
| Opción «Noticias» | **Noticiero (T-57)**: Yayen busca con la lupa, saca su libro y presenta cada noticia de palen.dev en una tarjeta grande (titular, entradilla del RSS, categoría y hace cuánto). La lee en voz alta y pasa sola a la siguiente. Botones: anterior, pausa, siguiente, «Abrir en palen.dev» y «Terminar». Es la única opción del menú que habla, porque leer es su función; respeta el botón «Voz» (sin voz avanza al ritmo de lectura). El audio de la siguiente se prepara mientras suena la actual. |
| Mantener pulsado (0,45 s) | Modo **Hermes**: **abre el micrófono y te escucha**. Hablas, y cuando callas (1,2 s) se envía solo; un toque lo manda ya. La respuesta sale en la nube y en voz alta. Sin micrófono (o sin permiso) Yayen lo dice en la nube y pide conectarlo al jack. |

## Voz

Ajustes en `config.json → yayen.voice` (los pone `config.lab.json`, no son secretos):

| Clave | Qué hace |
|---|---|
| `tts_voice` | Voz de Piper (`${YAYEN_TTS_VOICE}`). Las `-low` son de 16 kHz y hablan muy despacio; usa `-medium` o `-high` |
| `preset` | `natural` (0 semitonos, la que mejor se entiende), `digital` (+1) o `nino` (+4) |
| `semitones` | Afina el tono sin tocar el código; manda sobre el `preset`. Sube tono **y formante**, que es lo que hace que suene a niño y no a ardilla. Más de +6 suena a ardilla |
| `length_scale` | Ritmo. `1.0` = el propio de la voz; menos de 1 la acelera |
| `speaker` | Locutor, en las voces que traen varios (`es_ES-sharvard-medium` tiene 2). Vacío = el de siempre |

La que está puesta: **`es_ES-sharvard-medium`, locutor 1, +4 semitonos** — la que eligió Jordan buscando voz de niño.

**Nada de coro ni de eco.** El ajuste viejo encadenaba `chorus` y un `aecho` de 18 ms sobre +2 semitonos de una voz
de 16 kHz: el coro duplica la voz desafinada y un eco de 18 ms produce filtro de peine. Resultado, ininteligible en la
pantalla. Quedó fuera y hay una prueba que lo impide volver a meter.

**Cómo se pronuncia.** `pronounce()` en `server.py` cambia el texto solo para el audio (en pantalla se ve igual):
«Jordan» → «Yordan» (Piper lo leía con jota española), `palen.dev` → «palen punto dev», `88 %` → «88 por ciento»,
`GiB`/`MiB` → «gigas»/«megas». La voz del navegador, cuando hace de respaldo, aplica lo mismo.

**El retardo.** El CT sintetiza en unos 3 s (2 vCPU; Piper apenas paraleliza), así que la pantalla **pide el audio por
adelantado**: al abrir el menú calcula las respuestas de «¿Qué hay de nuevo?», «Servidores», «Redes» y «palen.dev» y pide
su audio en segundo plano, guardándolo por frase (24 frases). Al tocar la opción ya está listo y suena en el momento.
Esas peticiones llevan `{"prefetch": true}`: si el CT está sintetizando otra cosa, el servidor responde **409** y se
rinde en vez de hacer esperar a una frase de verdad. Se guarda la frase junto al audio porque las frases varían
(`pick`) y al recalcularlas saldría otra distinta. «Revisar todo» no se adelanta: vuelve a sondear antes de responder.

## Cómo funciona por dentro

**Yayen solo habla cuando contesta Hermes.** Las respuestas del menú salen de datos que ya están en la pantalla, y
sintetizarlas costaba unos segundos de espera para leer en voz alta lo que se ve de un vistazo: ahora aparecen al
instante y en silencio. `say()` habla únicamente si la respuesta viene marcada con `hermes: true`. Por eso tampoco hay
ya precarga de audio: lo que dirá Hermes no se puede adivinar.

Cada respuesta conserva su campo `voz`, escrito como hablaría una persona («sunny va cargadito de memoria, pero lo tengo
vigilado» frente al «sunny al 89 %» de la pantalla). No se usa mientras la voz esté reservada a Hermes, pero volver a
darle voz al menú es quitar la condición `r.hermes` de `say()`.

La pantalla pide el audio al servidor (`POST /api/yayen/voz`, cabecera `X-Panel: 1`, cuerpo `{"text": "…"}`) y lo reproduce
por la salida de audio de donde esté abierto el panel. El servidor usa **Piper** local con la voz de `tts_voice` y aplica el
ajuste con `ffmpeg` (recorte de silencios, tono si lo hay, volumen igualado); guarda cada frase en
`/var/lib/homelab-panel/voz` para no repetir el trabajo. Sin Piper instalado responde 503 y la pantalla usa la voz del
navegador (en Linux casi nunca trae voces en español: por eso «no sonaba»).

Instalar una vez, desde el nodo de Proxmox (`VOZ=` para otra voz; la ruta de descarga sale del nombre):

```sh
pct exec 111 -- sh /opt/homelab-panel/app/tools/instalar-voz.sh
```

**No hay ninguna voz infantil en español en el catálogo de Piper** (solo 9 voces, todas adultas). Para que Yayen suene a
niño se parte de una voz adulta de 22 kHz y se sube el tono con el formante. Clonar una voz real (la del hijo de Jordan,
que es lo que le gustaría) **Piper no lo hace**: haría falta entrenar un modelo con grabaciones suyas y una GPU.

La mini PC necesita una salida de audio (altavoz USB o el conector de 3,5 mm) para oírla.

## Oído: hablarle en vez de escribirle

La pantalla del rack es táctil y no tiene teclado, así que mantener pulsado a Yayen **abre el micrófono**:

1. `getUserMedia` + `MediaRecorder` graban en el navegador (webm/opus). Una barra en la nube se mueve con tu voz.
2. Se corta sola tras **1,2 s de silencio** (o a los 15 s, o si tocas la pantalla). Si no se oyó nada, no manda nada.
3. El audio va al panel (`POST /api/yayen/escucha`, data URL) y el panel se lo pasa al **Whisper local que Hermes ya
   tiene dentro** (`/api/audio/transcribe`). El panel no transcribe: no cabría en 512 MB.
4. Lo transcrito se muestra entre comillas y se le manda a Hermes como si lo hubieras escrito.

Mientras hablas, el panel llama a `POST /api/yayen/escucha/calienta` → `/api/audio/stt-lease` de Hermes, que **carga el
modelo por adelantado** para que la transcripción no pague el arranque. Medido: **1,8 s** por frase con el modelo caliente.

**Hace falta un origen seguro.** Chromium no abre el micrófono en una página `http://`. En el kiosco lo resuelve
`kiosco.sh` con `--unsafely-treat-insecure-origin-as-secure` y `--use-fake-ui-for-media-stream` (en modo quiosco no hay
manera de pulsar «Permitir»). En una computadora cualquiera, o se añade el origen en
`chrome://flags/#unsafely-treat-insecure-origin-as-secure`, o **se sirve el panel por HTTPS desde NPM**, que es lo limpio.
Sin eso, Yayen enseña el campo de texto y lo dice.

**El idioma lo pone Hermes** (`/root/.hermes/config.yaml`, editable por `GET`/`PUT /api/config/raw`). Venía en `en` y
**traducía al inglés** lo que dijeras en español; el 22-oct quedó en `stt.language: es`. Además se le dio a Whisper el
vocabulario de la casa en `stt.local.initial_prompt` (homelab, Hermes, Yayen, Proxmox, TrueNAS, OPNsense, palen.dev,
sunny, lab01…), porque sin eso «homelab» salía como «omelado». Con las dos cosas, de tres frases de prueba dos salieron
exactas; la que falla lleva nombres de equipo («sunny», «lab01»). Si molesta, `stt.local.model: small` reconoce bastante
mejor que `base` a cambio de ~0,5 GB de RAM y el doble de tiempo en el LXC 102.

**En la mini PC hace falta un micrófono USB**: su tarjeta integrada (`cht-bsw-rt5672`) no graba ni reproduce. `kiosco.sh`
detecta por separado qué tarjeta reproduce y cuál graba y las fija con un `asym` en `/etc/asound.conf`.

## Cerebro: Gemini (T-88)

Desde T-91, **«Charlar» usa siempre Gemini**, y al mantener pulsado contesta primero Hermes, con Gemini de respaldo (`YAYEN_CEREBRO=gemini` lo invierte). Cuando contesta Gemini (API gratis de Google AI Studio), junto a la
pregunta, el panel le manda un resumen del homelab: chequeos caídos o lentos, nodos y VMs de Proxmox, último backup,
equipos de Casa, pendientes y suscriptores. Así puede contestar «¿cómo va sunny?» con datos de verdad.

**Yayen es el agente autónomo del homelab (T-90).** En pantalla y en voz nunca aparece «Gemini», «Google» ni «Hermes»: la nube dice «Agente», el modelo tiene orden de presentarse solo como Yayen, el panel borra cualquier autorreferencia que se cuele y los errores salen en voz de Yayen (el detalle técnico queda en `journalctl -u homelab-panel`).

Cómo responde Yayen:

- Empieza cada respuesta con un gesto (`[esceptico]`, `[preocupado]`, `[risa]`…). La pantalla lo quita del texto y
  Yayen pone esa cara mientras lo dice.
- Recuerda los últimos 3 intercambios durante 10 minutos, así que «¿y la otra?» tiene sentido.
- Puede buscar en Internet (Google Search) para preguntas de fuera del homelab: clima, noticias, dudas.
- No enciende ni apaga nada: para eso están las pestañas, con PIN.

Privacidad:

- En el plan gratis, Google puede usar lo enviado para mejorar sus modelos.
- Antes de salir del CT se quitan del resumen las IPs, las MACs, las URLs y cualquier cadena con forma de token.
- La clave vive solo en `secrets.env`; la pantalla nunca la ve.

Respaldos:

- Si Gemini falla o se acaba la cuota del día, contesta Hermes (si está configurado). La etiqueta de la nube dice
  «Agente» en ambos casos.
- Para entender la voz: primero **Gemini** (~3 s); si falla, el **faster-whisper local** de `YAYEN_STT_LOCAL`
  (sin Internet, pero ~23 s en el J4105 de la mini PC, que no tiene AVX); y por último el Whisper de Hermes, si
  está configurado (T-112).

Configuración en `/etc/homelab-panel/secrets.env` (después, `systemctl restart homelab-panel`):

```sh
GEMINI_API_KEY=      # https://aistudio.google.com/apikey → Create API key
GEMINI_MODEL=        # vacío = gemini-flash-latest
YAYEN_CEREBRO=auto   # auto · gemini · hermes
```

## Charlar (T-91)

Para hablar de cualquier cosa sin teclado: toca a Yayen y luego **«Charlar»** (arriba a la izquierda).

1. Yayen saluda y se pone a escuchar. Habla y, cuando te calles, te contesta en voz alta con la cara que toque.
2. Debajo te propone 3 ideas (por ejemplo «Otro chiste», «Dato curioso», «¿Qué tiempo hace?»). Tocar una es como decirla.
3. Al terminar de hablar vuelve a escuchar solo, como en una llamada. Si no dices nada, espera a que toques «Hablar» o una idea.
4. «Terminar», o tocar fuera, cierra la charla.

Detalles:

- La charla la contesta el modelo gratis (`GEMINI_API_KEY`), con su propia memoria: recuerda 6 turnos durante 15 minutos y no se mezcla con lo del homelab.
- Puede buscar en Internet (clima, noticias, deportes).
- Para cualquier cosa del rack, mantén pulsado a Yayen: eso va al agente del homelab (Hermes), y el modelo gratis solo contesta si Hermes falla.
- En la mini PC, el micrófono necesita entrar por `https://panel.lan`. Si no hay micrófono, la charla funciona igual, solo con las ideas.

## Hermes

El panel hace de puente: `GET /api/yayen/hermes` → `{"configured": true|false}` y `POST /api/yayen/hermes` (cabecera `X-Panel: 1`,
`{"text": "…"}`) → `{"reply": "…"}`. El servidor llama a `HERMES_URL` + `HERMES_CHAT_PATH` en formato OpenAI (`messages`) y acepta
como respuesta `choices[0].message.content` o un JSON con `reply`/`response`/`output`/`text`. Las credenciales nunca llegan a la pantalla.
En la mini PC hace falta un teclado en pantalla (o USB) para escribirle hasta que llegue el micrófono.

### Qué hay al otro lado

**El agente Hermes (LXC 102, `http://192.168.1.129:9119`) no sirve para esto.** Su API tiene ~300 rutas de gestión (git, cron,
kanban, modelos, sesiones…) pero **ninguna para preguntar y recibir respuesta**: la conversación va por **WebSocket** contra un TUI
embebido (`POST /api/auth/ws-ticket` da un ticket de 30 s para el *upgrade*). `POST /api/chat` devuelve **405**.

Hay dos formas de hablarle, y `mode` elige:

**`agente` (la que está puesta)** — el Hermes de verdad, con sus herramientas, su memoria y sus skills, por el único camino que
ofrece sin WebSocket: **su cron**. El panel mantiene un trabajo en pausa (`yayen-pregunta`, lo crea solo), le cambia el `prompt` por
la pregunta, lo dispara con `/trigger`, espera a que la ejecución tenga `ended_at` y lee el último mensaje con texto de la sesión
que deja (`/api/sessions/{id}/messages`), saltándose los turnos de herramientas y el `[SILENT]` del envoltorio de cron. Tarda unos
15 s porque es una ejecución real del agente: en la prueba miró el homelab con su skill y hizo ping a los equipos antes de
contestar. Requiere `auth: session`.

**`openai`** — el cerebro que Hermes usa por dentro: su proveedor es un endpoint personalizado, `omniroute-local`
(`http://192.168.1.100:20128/v1`, modelo `hermes-full`), que habla formato OpenAI y no pide credenciales en la LAN. Responde en 1-2 s
pero **sin** herramientas ni memoria: es el mismo modelo, no el mismo agente.

`auth` decide cómo se autentica: `none` (omniroute), `token` (Bearer `HERMES_TOKEN`), `session` (entra con usuario y contraseña y
guarda la cookie en memoria, renovándola si caduca) o `auto` (usa lo que haya). El modo `session` está escrito y probado por si algún
día se habla con el agente.

## Lo que hay que rellenar (en el CT 111)

Todo va en `/etc/homelab-panel/secrets.env`, nunca en git ni por chat. `config.lab.json → yayen` ya los lee como `${VARIABLE}`.

La forma cómoda de poner las de Hermes, desde la PC y sin que los valores pasen por el chat ni por el historial del shell:

```sh
bash deploy/lxc/configurar-hermes.sh
```

Pide URL, ruta, usuario y contraseña (la contraseña no se muestra), los manda por stdin de SSH hasta el CT, reinicia el panel y
comprueba `GET /api/yayen/hermes` más una pregunta real. Necesita la llave de root del nodo (`LAB01_SSH_KEY`, por omisión
`~/.ssh/visor-ed25519`).
Al desplegar, `deploy/instalar.sh` añade al final de `secrets.env` las claves nuevas que falten (vacías); nunca cambia las que ya tienen valor.

| Clave | Qué poner |
|---|---|
| `HERMES_URL` | URL base, sin barra final. En el homelab, el router: `http://192.168.1.100:20128` |
| `HERMES_AUTH` | `none` (omniroute), `token`, `session` (agente Hermes) o `auto` |
| `HERMES_MODE` | `agente` (Hermes completo por su cron, ~15 s) u `openai` (solo el modelo, 1-2 s) |
| `HERMES_JOB` | Nombre del trabajo de cron del modo agente; se crea solo y en pausa |
| `HERMES_CHAT_PATH` | Ruta para mandarle mensajes. Con omniroute: `/v1/chat/completions` |
| `HERMES_USER` · `HERMES_PASSWORD` | Usuario y contraseña de Hermes Agent (los teclea Jordan en el CT; con ellos el panel obtiene la cookie de sesión) |
| `HERMES_LOGIN_PATH` | Ruta del formulario de entrada; vacío = `/auth/password-login` |
| `HERMES_TOKEN` | Solo si su API acepta token (se envía como `Authorization: Bearer …`). Si tiene valor, manda el token e ignora usuario y contraseña |
| `HERMES_MODEL` | Solo si su API pide un modelo o perfil; vacío = el de Hermes |
| `YAYEN_STT_URL` | Whisper local (Wyoming) para entenderte. Ej.: `tcp://192.168.1.X:10300` |
| `YAYEN_TTS_URL` | Piper local (Wyoming) para la voz de Yayen. Ej.: `tcp://192.168.1.X:10200` |
| `YAYEN_STT_LOCAL` | Whisper HTTP en la propia máquina, respaldo de Gemini para entenderte (`POST {audio, mime}` → `{text}`). En la mini PC: `http://127.0.0.1:9123/transcribe` |
| `YAYEN_TTS_VOICE` | Voz base de Piper (`es_ES-mls_10246-low`, la que instala `tools/instalar-voz.sh`) |

Después: `systemctl restart homelab-panel`.

## Pendiente

2. **Oído local:** Whisper (Wyoming) para entenderte mientras mantienes pulsado. La voz de Yayen ya es local (Piper en el CT).
3. **Micrófono en la mini PC:** Chromium solo lo permite en páginas seguras. En el kiosco hace falta
   `--unsafely-treat-insecure-origin-as-secure=http://192.168.1.30:8080` o servir el panel por HTTPS (NPM).
4. **Salida de voz:** opción «Dónde habla Yayen» (computadora, mini PC o ambas).
