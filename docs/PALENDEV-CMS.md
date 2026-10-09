# palen.dev → panel: endpoint de estado del CMS

La pestaña **palen.dev** del panel ya funciona sin esto: lee `/rss.xml` de la VM palen (`192.168.1.240`, cabecera `Host: palen.dev`) y dice si las noticias están al día (última publicación con menos de `stale_hours`, 24 h por defecto).

Para ver también **borradores, suscriptores, última campaña y cola de correo**, el CMS (`palendev/web`, carpeta `cms/`) necesita un endpoint de **solo lectura** protegido con token. Se hace en el repo `palendev/web`, no aquí.

## Contrato

`GET /api/panel/estado` · cabecera `X-Panel-Token: <PANEL_TOKEN>` · nginx ya publica `/api/` hacia el CMS.

- Sin cabecera o token distinto → `401`. Si `PANEL_TOKEN` no está definido en el CMS → `404` (apagado).
- Comparación en tiempo constante (`hmac.compare_digest`). Nunca devuelve correos ni datos personales.

```json
{
  "noticias":       {"publicadas": 214, "borradores": 6, "hoy": 3},
  "suscriptores":   {"confirmado": 128, "pendiente": 7, "baja": 4},
  "listas": {"newsletter": {"confirmado": 128, "pendiente": 7, "baja": 4}},
  "ultima_campana": {"asunto": "Lo mejor de la semana · #12", "estado": "borrador|enviando|enviada",
                     "enviada": "2026-10-06T14:00:00Z", "destinatarios": 126},
  "cola":           {"pendiente": 0, "enviado": 512, "fallido": 0},
  "correo_activo":  true
}
```

`suscriptores` refleja el total por estado de la pantalla administrativa (`Subscriber.status`). `listas.newsletter` separa la lista de newsletter con el filtro `Subscriber.newsletter`; así no se confunden suscriptores de cursos con destinatarios de noticias. Los demás campos salen de consultas que ya hace `resumen()` en `cms/cms/app.py`: `Post.published`, la última `Campaign` por `created_at`, `correo.estado_cola(session)` y `cfg.configured` del correo. `ultima_campana` es `null` si no hay ninguna.

## Token

1. Genera uno: `openssl rand -hex 24`.
2. VM palen: `PANEL_TOKEN=…` en `/opt/palen-dev/.env` y `docker compose up -d news-cms`.
3. CT 111 del panel: el mismo valor como `PALENDEV_PANEL_TOKEN=…` en `/etc/homelab-panel/secrets.env` y `systemctl restart homelab-panel`.

En la instalación actual, el endpoint ya está activo en el CMS de VM palen y el panel ya tiene
`PALENDEV_PANEL_TOKEN`. Falta copiar el mismo valor a `PANEL_TOKEN` en `/opt/palen-dev/.env`
y recrear solo `news-cms` con `docker compose up -d --no-build --no-deps --force-recreate news-cms`.
No pegues el valor en el chat ni lo pongas en la línea de comandos; usa una transferencia por
stdin desde una sesión local autenticada.

Para completar esa sincronización desde el equipo local, ejecuta
`bash deploy/lxc/sincronizar-token-palendev.sh`. El script pide la autenticación de lectura
del secreto en el CT, lo transmite por SSH estándar al archivo protegido de la VM, recrea solo
`news-cms` y comprueba que `/api/status` ya contiene el resumen del CMS. No muestra el token.
