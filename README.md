# Dashboard HomeLab JMTS

Panel de operaciones táctil del homelab de **JMTS** y **JordanTechRD**, para la pantalla **Wisecoco 7,84″ 1280×400** del rack de 10″ (2U). El servidor corre en un **LXC de Proxmox (LAB01)** y una **mini PC** lo muestra a pantalla completa.

![Inicio a 1280×400](docs/capturas/inicio-alerta.png)

| Pestaña | Qué responde |
|---|---|
| **Inicio** | ¿Está todo bien? Problemas de todas las fuentes, en un vistazo. |
| **Páginas** | ¿Responden las webs y paneles? (JMTS, tienda, Sistema, NPM, Proxmox, palen.dev…) |
| **APIs** | ¿Funcionan las APIs **y sus tokens/permisos**? (401/403 → "Sin permiso") |
| **Workflows** | ¿Pasó el último run de cada GitHub Action? |
| **Proxmox** | Nodos, VMs y LXC encendidos/apagados, CPU, RAM y almacenamiento. |
| **Canal** | JordanTechRD: suscriptores, vistas y últimos vídeos. |
| **Actividad** | Qué cambió de estado y cuándo. |
| ⚙ **Ajustes** | Pantalla, estado de cada conexión y del propio LXC. |

## Empezar

- **Desplegar** (LXC en LAB01 + mini PC): [`docs/DESPLIEGUE.md`](docs/DESPLIEGUE.md).
- **Probar en local**: `cd panel && python3 server.py` y abre `http://localhost:8080/?demo`.
- **Configurar**: [`panel/README.md`](panel/README.md).
- **Trabajar en el código**: [`WORKSHEET.md`](WORKSHEET.md).

Sin dependencias: Python 3 (biblioteca estándar) y HTML/CSS/JS sin build. Fuentes Geist incluidas (funciona sin Internet).

`dashboard-homelab-concepto.html` y `mockups/` son el concepto visual original (v1).

## Aportar

Las propuestas son bienvenidas: abre un *pull request* siguiendo [`CONTRIBUTING.md`](CONTRIBUTING.md).

## Licencia

[MIT](LICENSE) © 2026 Jordan Palen.
