#!/bin/sh
# Voz local de Yayen: Piper en un venv propio + la voz que diga VOZ (por omisión es_ES-davefx-medium) + ffmpeg.
# Se corre UNA vez dentro del CT del panel (como root). Desde el nodo de Proxmox:
#
#   pct exec 111 -- sh /opt/homelab-panel/app/tools/instalar-voz.sh
#
# No necesita claves. Descarga ~70 MB (Piper y la voz) y deja todo en /opt/homelab-panel/piper.
# Otra voz: VOZ=es_ES-sharvard-medium sh instalar-voz.sh (el nombre marca la ruta en Hugging Face).
# Las voces «low» son de 16 kHz y hablan muy despacio; las «medium» se entienden mejor y tardan lo mismo.
# Después, el panel responde POST /api/yayen/voz con audio y la pantalla deja de usar la voz del navegador.
set -eu

DESTINO="${DESTINO:-/opt/homelab-panel/piper}"
VOZ="${VOZ:-es_ES-davefx-medium}"
# La ruta en Hugging Face sale del propio nombre: es_ES-davefx-medium → es/es_ES/davefx/medium
IDIOMA="${VOZ%%-*}"                 # es_ES
RESTO="${VOZ#*-}"                   # davefx-medium
LOCUTOR="${RESTO%-*}"               # davefx
CALIDAD="${RESTO##*-}"              # medium
HF="https://huggingface.co/rhasspy/piper-voices/resolve/main/${IDIOMA%%_*}/$IDIOMA/$LOCUTOR/$CALIDAD"
GITHUB="https://github.com/rhasspy/piper/releases/download/v0.0.2/voice-es-mls_10246-low.tar.gz"

[ "$(id -u)" -eq 0 ] || { echo "Córrelo como root (pct exec 111 -- sh …)."; exit 1; }

echo "» Paquetes (ffmpeg y venv de Python)"
apt-get update -qq
apt-get install -y -qq ffmpeg python3-venv >/dev/null

echo "» Piper en $DESTINO"
[ -x "$DESTINO/bin/python3" ] || python3 -m venv "$DESTINO"
"$DESTINO/bin/pip" install -q --upgrade pip piper-tts

echo "» Voz $VOZ"
mkdir -p "$DESTINO/voces"
bajar() { "$DESTINO/bin/python3" -c 'import sys, urllib.request; urllib.request.urlretrieve(sys.argv[1], sys.argv[2])' "$1" "$2"; }
if [ ! -s "$DESTINO/voces/$VOZ.onnx" ]; then
  if bajar "$HF/$VOZ.onnx" "$DESTINO/voces/$VOZ.onnx.tmp" && bajar "$HF/$VOZ.onnx.json" "$DESTINO/voces/$VOZ.onnx.json"; then
    mv "$DESTINO/voces/$VOZ.onnx.tmp" "$DESTINO/voces/$VOZ.onnx"
  elif [ "$VOZ" != es_ES-mls_10246-low ]; then
    echo "  Hugging Face no respondió y no hay copia de respaldo para $VOZ."; exit 1
  else
    echo "  Hugging Face no respondió; uso la copia de GitHub (misma locutora, formato antiguo)."
    rm -f "$DESTINO/voces/$VOZ.onnx.tmp"
    bajar "$GITHUB" /tmp/voz-yayen.tar.gz
    tar xzf /tmp/voz-yayen.tar.gz -C "$DESTINO/voces"
    mv "$DESTINO/voces/es-mls_10246-low.onnx" "$DESTINO/voces/$VOZ.onnx"
    mv "$DESTINO/voces/es-mls_10246-low.onnx.json" "$DESTINO/voces/$VOZ.onnx.json"
    rm -f /tmp/voz-yayen.tar.gz
  fi
fi
# Nombre antiguo (el que puso instalar.sh en secrets.env la primera vez), solo para esa voz
if [ "$VOZ" = es_ES-mls_10246-low ]; then
  ln -sf "$VOZ.onnx" "$DESTINO/voces/es-mls_10246-low.onnx"
  ln -sf "$VOZ.onnx.json" "$DESTINO/voces/es-mls_10246-low.onnx.json"
fi
chown -R root:root "$DESTINO"; chmod -R a+rX "$DESTINO"

echo "» Prueba"
echo "Hola Jordan, soy Yayen." | "$DESTINO/bin/piper" -m "$DESTINO/voces/$VOZ.onnx" -f /tmp/yayen-prueba.wav >/dev/null 2>&1
[ -s /tmp/yayen-prueba.wav ] && echo "  Piper habla ($(wc -c < /tmp/yayen-prueba.wav) bytes)." || { echo "  Piper no generó audio."; exit 1; }
rm -f /tmp/yayen-prueba.wav

systemctl restart homelab-panel 2>/dev/null || true
echo "Listo. Comprueba desde la LAN:"
echo "  curl -s -o /tmp/y.mp3 -w '%{http_code} %{content_type}\\n' -X POST -H 'X-Panel: 1' -d '{\"text\":\"Todo en orden\"}' http://127.0.0.1:8080/api/yayen/voz"
