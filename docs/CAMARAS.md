# Cámaras en la pestaña Casa (T-92)

Hay dos maneras de ver las cámaras en Casa. Pueden convivir.

| Camino | Cómo va | Cuándo conviene |
|---|---|---|
| **Directa** (recomendada) | El panel le pide la foto a la cámara, sin intermediarios. | Siempre que la cámara dé una foto por HTTP, o a través de go2rtc si solo da RTSP. |
| Por Home Assistant | El panel pide `/api/camera_proxy` y HA consigue la foto. | Cámaras de nube que solo entiende HA. |

Por qué HA a veces falla: con cámaras RTSP/ONVIF («Generic camera»), cada foto obliga a HA a abrir el vídeo con
ffmpeg, sacar un fotograma y cerrarlo. Tarda 1–5 s, y si la mini PC y el iPad piden a la vez, se le acumulan. Con
las de nube (Tapo, Imou, Ezviz…) además hay límite de peticiones. El panel ya aguanta los fallos sueltos
(T-89: guarda la última imagen buena), pero si HA tarda siempre, la cámara se ve a saltos.

## Configurar una cámara directa

1. En `config.json` (en el repo, `config.lab.json`), añade la cámara al bloque `camaras`:

   ```json
   "camaras": [
     {"id": "rack", "nombre": "Rack 19″", "url": "http://192.168.1.X/ISAPI/Streaming/channels/101/picture",
      "usuario": "${CAM_RACK_USER}", "clave": "${CAM_RACK_PASSWORD}"}
   ]
   ```

   - `id`: minúsculas, números, `-` o `_`.
   - `nombre`: el que se ve en la pantalla.
   - `url`: la foto de la cámara (tabla de abajo).
   - `usuario` y `clave`: siempre como `${VARIABLE}`.
   - Si la cámara usa HTTPS con certificado propio, añade `"verify_tls": false`.

2. En `/etc/homelab-panel/secrets.env` escribe tú los valores de esas variables:

   ```sh
   CAM_RACK_USER=…
   CAM_RACK_PASSWORD=…
   ```

3. Ejecuta `systemctl restart homelab-panel`. La cámara aparece sola en Casa, sin «Elegir equipos».

Seguridad:

- La pantalla solo recibe el `id` y el `nombre`.
- La URL y la clave se quedan en el CT.
- El panel prueba Digest y Basic, así que sirve para la mayoría de cámaras.

## URL de la foto según la marca

| Marca | URL de la foto | Notas |
|---|---|---|
| Hikvision / Annke / HiLook | `http://IP/ISAPI/Streaming/channels/101/picture` | Digest. `102` = calidad baja, más ligera. |
| Dahua / Amcrest / Lorex | `http://IP/cgi-bin/snapshot.cgi?channel=1` | Digest. |
| Reolink | `http://IP/cgi-bin/api.cgi?cmd=Snap&channel=0&rs=panel&user=${CAM_USER}&password=${CAM_PASSWORD}` | Usuario y clave en la URL; deja vacíos `usuario` y `clave`. |
| Axis | `http://IP/axis-cgi/jpg/image.cgi` | Digest. |
| Foscam | `http://IP:88/cgi-bin/CGIProxy.fcgi?cmd=snapPicture2&usr=${CAM_USER}&pwd=${CAM_PASSWORD}` | Usuario y clave en la URL. |
| ESP32-CAM / ESPHome | `http://IP/capture` · `http://IP:8080/snapshot` | Normalmente sin clave. |
| Frigate | `http://IP:5000/api/NOMBRE/latest.jpg?h=720` | Si ya usas Frigate. |
| Tapo / Imou / Ezviz / Xiaomi, u otra que solo da RTSP | Pasa por go2rtc (abajo). | No sirven fotos por HTTP. |

## Cámaras que solo dan RTSP: go2rtc

go2rtc es un programa pequeño (un solo binario) que mantiene abierto el vídeo RTSP y entrega una foto al instante
en `http://127.0.0.1:1984/api/frame.jpeg?src=NOMBRE`. Esa URL se pone en `camaras` como cualquier otra. Es lo que
usa Home Assistant por dentro desde 2024, pero aquí sin el paso por HA.

Si tus cámaras son de este tipo, dime la marca y el modelo y te dejo un script que lo instale en el CT 111,
como el de Syncthing.
