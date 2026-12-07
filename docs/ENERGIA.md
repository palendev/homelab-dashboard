# Encender y apagar los equipos (T-93)

La pestaña **Servidores** del panel enciende, apaga y reinicia los nodos de Proxmox, la PC y lo que añadas después, junto a los controles de cada VM y LXC (T-94). Arriba de la columna izquierda está la tarjeta **Energía**, con «Encender todo», «Apagar todo» y «Equipos».

| Pieza | Dónde | Qué hace |
|---|---|---|
| Panel (CT 111) | LAB01 | Botones, PIN, apaga los nodos con la API de Proxmox, manda el Wake-on-LAN. |
| Despertador | Raspberry (siempre encendida) | También manda el Wake-on-LAN y sirve la **página de emergencia** cuando LAB01 está apagado. |
| Apagador | PC | Deja que el panel apague o reinicie la PC. |

Cómo funciona el día a día:

- **En el panel** todo pide el PIN, como con las VMs; apagar y reiniciar, además, mantener pulsado 2 s.
- **En la página de emergencia** encender no pide PIN, porque encender no rompe nada. Esa página nunca apaga.
- **Si apagas o reinicias desde el panel**, los avisos que aparezcan en los minutos siguientes (el nodo, la PC, los servicios que vivían ahí) se omiten solos «hasta que vuelva»: la pantalla no se pone roja por algo que apagaste tú. Siguen en «avisos omitidos».
- **«Apagar todo»** apaga primero sunny y la PC, y LAB01 el último, porque ahí vive el panel.
- **Cuando LAB01 se apaga**, a los 45 s sin respuesta la mini PC salta sola a la página de la Raspberry
  (`http://192.168.1.45:9124/`), con un botón «Encender» por equipo. Cuando el panel vuelve a responder, la
  pantalla regresa sola al panel.

## Puesta en marcha (una vez)

### 1. BIOS de cada equipo (LAB01, sunny, PC)

- **Wake-on-LAN** activado. A veces se llama «Power On by PCI-E/PCI» o «Resume by LAN».
- **ErP / EuP / Deep Sleep** desactivado. Si está activado, corta la corriente a la tarjeta de red y no hay manera de despertarla.
- Recomendado: **Restore on AC power loss → Power On**, para que arranquen solos tras un apagón.

### 2. En cada nodo de Proxmox (root)

```sh
cd /root/dashboard-homelab-jmts && git pull
bash deploy/lxc/wol-nodo.sh
```

El script:

- deja el Wake-on-LAN fijo en la tarjeta del puente `vmbr0`: `enp0s31f6` en sunny y `nic0` en LAB01;
- le da a `panel@pve` permiso para apagar y reiniciar nodos (`Sys.PowerMgmt`).

Debe decir `Wake-on: g`.

### 3. En la Raspberry

```sh
cd ~/dashboard-homelab-jmts && git pull
sudo sh deploy/raspi/instalar-despertador.sh
```

El script crea su propio token. Pásalo tú al CT 111, sin escribirlo en ningún chat:

```sh
sudo cat /etc/despertador/token          # en la Raspberry
# en el CT 111, en /etc/homelab-panel/secrets.env:
DESPERTADOR_TOKEN=<ese valor>
```

### 4. En la PC

```sh
cd ~/dashboard-homelab-jmts && git pull
sudo sh deploy/pc/instalar-apagador.sh
```

El script:

- deja el Wake-on-LAN fijo con NetworkManager;
- instala el apagador, que solo atiende al panel y pide token;
- abre el puerto 9124 solo para `192.168.1.30` si tienes ufw o firewalld.

Igual que con la Raspberry, copia el token al CT:

```sh
sudo cat /etc/homelab-apagador/token     # en la PC
# en el CT 111, en /etc/homelab-panel/secrets.env:
APAGADOR_PC_TOKEN=<ese valor>
```

### 5. En la mini PC (para que arranque bien aunque LAB01 esté apagado)

```sh
sudo sh deploy/visor/kiosco.sh https://panel.lan
```

Así, si la mini PC se enciende y el panel no responde en 60 s, abre directamente la página de la Raspberry.

### 6. Reinicia el panel

```sh
systemctl restart homelab-panel          # en el CT 111
```

## Añadir equipos más adelante

En el panel: **Servidores → Energía → Equipos**.

- **Buscar en la red**: con el equipo encendido, aparece en la lista con su IP y su MAC; tócalo y se añade. Si es un nodo de Proxmox ya unido al clúster, se reconoce solo.
- **Escribir a mano** (desde el iPad o la PC, que tienen teclado): nombre, MAC (vale `AA:BB:…`, `aa-bb-…` o `aabb…`), IP opcional y tipo.
- Para quitar uno, toca la papelera dos veces.

Lo que hace cada tipo:

| Tipo | Encender | Apagar y reiniciar |
|---|---|---|
| Nodo de Proxmox | Sí | Sí, a través de Proxmox. Hace falta escribir el nombre del nodo. |
| PC u otro equipo | Sí | Solo si tiene apagador. Se instala con el mismo script de la PC y se añade su URL y su token en `config.json` → `encendido.apagadores`. |

La lista se guarda en el panel (Ajustes) y se le pasa sola a la Raspberry. La de `config.json` →
`encendido.equipos` solo se usa mientras no la hayas tocado en la pantalla.

## Si algo no enciende

- Mira que el equipo esté **conectado por cable**. El Wake-on-LAN casi nunca funciona por Wi-Fi.
- En el nodo, `ethtool <tarjeta> | grep Wake-on` debe decir `g` justo antes de apagar.
- El paquete de encendido no cruza de una red a otra: la Raspberry y el equipo deben estar en la misma LAN (192.168.1.x).
- `journalctl -u despertador` en la Raspberry y `journalctl -u homelab-panel | grep energía` en el CT.
