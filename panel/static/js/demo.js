/* Datos simulados con la misma forma que /api/status (WORKSHEET.md §4).
   ?demo → todo bien · ?demo=alert → caídas, token rechazado, workflow fallido y presión de nodo.
   ?demo=vacio → integraciones sin configurar (para ver las pantallas de conexión). */
(function () {
  'use strict';
  const mode = (location.search.match(/[?&]demo=(\w+)/) || [])[1] || 'ok';
  const alert = mode === 'alert', empty = mode === 'vacio', offline = mode === 'offline';
  const t0 = Date.now() / 1000;
  const iso = s => new Date((t0 - s) * 1000).toISOString();
  const GB = 2 ** 30;

  // Igual que config.lab.json: [id, kind, nombre, grupo, descripción, crítico, con token, IP real, Host, oculta, SO]
  const checks = [
    ['jmts-web', 'page', 'jmtranscendsolutions.com', 'JMTS', 'Página principal · VM 105', true, false, '192.168.1.242:3100', 'jmtranscendsolutions.com'],
    ['jmts-tienda', 'page', 'Tienda', 'JMTS', 'Tienda en línea · VM 105', true, false, '192.168.1.242:3100', 'jmtranscendsolutions.com'],
    ['jmts-sistema', 'page', 'Sistema JMTS', 'JMTS', 'Panel interno · VM 105', true, false, '192.168.1.242:3000', 'sistema.jmtranscendsolutions.com'],
    ['jmf-web', 'page', 'jmfideliza.com', 'JM Fideliza', 'Página principal · VM 200', true, false, '192.168.1.251:3000', 'jmfideliza.com'],
    ['jmf-app', 'page', 'app.jmfideliza.com', 'JM Fideliza', 'Panel de negocios · VM 200', true, false, '192.168.1.251:3000', 'app.jmfideliza.com'],
    ['jmf-lu', 'page', 'jmf.lu', 'JM Fideliza', 'Enlaces cortos de los QR · VM 200', false, false, '192.168.1.251:3000', 'jmf.lu'],
    ['jme-panel', 'page', 'JM Employee · panel', 'palen.dev', 'JM Employee · panel de control · Core', true, false, '192.168.1.253:8443', 'jmemployee-control.palen.dev'],
    ['jordan-web', 'page', 'jordanpalen.com', 'Jordan', 'Página personal', false, false, '', 'jordanpalen.com'],
    ['jordan-link', 'page', 'link.jordanpalen.com', 'Jordan', 'Enlaces', false, false, '', 'link.jordanpalen.com'],
    ['palendev-web', 'page', 'palen.dev', 'palen.dev', 'Web · VM palen', true, false, '192.168.1.240', 'palen.dev'],
    ['palendev-admin', 'page', 'palen.dev · administración', 'palen.dev', 'CMS de noticias y contenido', false, false, '192.168.1.240', 'palen.dev'],
    ['infra-npm', 'page', 'Nginx Proxy Manager', 'Infraestructura', 'LXC 108 · panel de NPM', true, false, '192.168.1.221:81'],
    ['infra-lab01', 'page', 'Proxmox lab01', 'Infraestructura', 'Interfaz web de Proxmox', true, false, '192.168.1.250:8006'],
    ['infra-sunny', 'page', 'Proxmox sunny', 'Infraestructura', 'Interfaz web de Proxmox', true, false, '192.168.1.200:8006'],
    ['net-opnsense', 'net', 'OPNsense', 'Red', 'Cortafuegos y puerta de enlace', true, false, '192.168.1.1:443'],
    ['api-sistema-web', 'api', 'Sistema · API web', 'Sistema JMTS', 'Token de la web y la tienda', true, true, '192.168.1.242:3000'],
    ['api-sistema-agente', 'api', 'Sistema · agente de impresión', 'Sistema JMTS', 'Token del agente (mini PC / impresoras)', false, true, '192.168.1.242:3000'],
    ['api-jmf-ready', 'api', 'api.jmfideliza.com', 'JM Fideliza', 'Salud con base de datos · VM 200', true, false, '192.168.1.251:4000', 'api.jmfideliza.com'],
    ['api-jme-health', 'api', 'JM Employee Core', 'palen.dev', 'JM Employee · salud del Core', false, false, '192.168.1.253:8443', 'jmemployee-control.palen.dev'],
    ['api-palendev', 'api', 'palen.dev · health', 'palen.dev', 'nginx de la VM palen', false, false, '192.168.1.240', 'palen.dev'],
    ['api-proxmox', 'api', 'Proxmox API', 'Infraestructura', 'Token panel@pve', false, true, '192.168.1.250:8006', '', true],
    ['api-npm', 'api', 'Nginx Proxy Manager API', 'Infraestructura', 'Estado de la API de NPM', false, false, '192.168.1.221:81', '', true],
    ['srv-debian', 'server', 'debian-01', 'Servidores', 'Ejemplo de servidor sin Proxmox', false, false, '192.168.1.60:22', '', false, 'Debian 12'],
  ];
  const broken = alert ? { 'jordan-link': ['down', 'Sin respuesta (tiempo agotado)'], 'srv-debian': ['down', 'Sin respuesta (tiempo agotado)'], 'api-sistema-agente': ['auth', 'Token rechazado (401)'] }
    : offline ? { 'net-opnsense': ['down', 'Sin respuesta (tiempo agotado)'] } : {};
  const hist = checks.map((c, i) => Array.from({ length: 40 }, (_, k) => (c[0] === 'palendev-web' && k > 22 && k < 26) ? 'down' : 'up'));
  const cpu = Array.from({ length: 90 }, (_, i) => Math.round(3 + 2 * Math.sin(i / 7) + Math.random() * 2));

  const wf = (name, conclusion, branch, n, ago, status = 'completed') =>
    ({ id: name.length * 1000 + n, name, status, conclusion: status === 'completed' ? conclusion : null, branch, event: 'push', number: n,
      title: `${name} en ${branch}`, actor: 'palendev', started_at: iso(ago + 140), updated_at: iso(ago) });
  const repos = [
    { repo: 'palendev/sistema-jmts', access: true, workflows: [wf('CI', 'success', 'main', 212, 3600 * 5), wf('Desplegar a la VM', alert ? 'failure' : 'success', 'main', 88, 3600 * 5 - 300)] },
    { repo: 'palendev/jmts-web', access: true, workflows: [wf('Build', 'success', 'main', 64, 86400), wf('Lighthouse', 'success', 'main', 31, 86400 * 2)] },
    { repo: 'palendev/jmfideliza-v2', access: true, workflows: [wf('Tests', 'success', 'develop', 145, 1800, alert ? 'in_progress' : 'completed'), wf('Release', 'success', 'main', 22, 86400 * 3)] },
    { repo: 'palendev/jm-employee', access: true, workflows: [wf('CI', 'success', 'main', 97, 86400 * 4)] },
    { repo: 'palendev/jm-fideliza-infra', access: !alert, error: alert ? 'No existe o sin acceso (404)' : null, workflows: alert ? [] : [wf('Terraform plan', 'success', 'main', 12, 86400 * 6)] },
  ];
  // Guests reales de lab01 y sunny (nombres e IPs del panel desplegado en el CT 111).
  const guests = [
    [100, 'TrueNas', 'qemu', 'sunny', '192.168.1.210'], [101, 'adguard2', 'lxc', 'sunny', '192.168.1.46'], [102, 'hermes', 'lxc', 'lab01', '192.168.1.129'],
    [103, 'vaultwarden', 'lxc', 'sunny', '192.168.1.241'], [104, 'jmemployee', 'lxc', 'lab01', '192.168.1.253'], [105, 'jmts', 'qemu', 'lab01', '192.168.1.242'],
    [106, 'omniroute', 'lxc', 'sunny', '192.168.1.100'], [107, 'netbox', 'lxc', 'sunny', '192.168.30.143'], [108, 'nginx-cloudflare', 'lxc', 'lab01', '192.168.1.221'],
    [109, 'jmcut', 'lxc', 'sunny', '192.168.1.222'], [110, 'ubuntu-docker', 'qemu', 'lab01', ''], [111, 'homelab-panel', 'lxc', 'lab01', '192.168.1.30'],
    [200, 'JMFIDELIZA', 'qemu', 'lab01', '192.168.1.251'], [120, 'win11-pruebas', 'qemu', 'sunny', '192.168.1.230'],
  ].map(([vmid, name, type, node, ip]) => {
    const status = vmid === 120 || (alert && vmid === 109) ? 'stopped' : 'running';
    return { vmid, name, type, node, status, ips: ip ? [ip] : [], cpu: status === 'running' ? 0.02 + Math.random() * 0.18 : 0, maxcpu: type === 'qemu' ? 2 : 1,
      mem: status === 'running' ? (0.2 + Math.random() * 0.5) * (type === 'qemu' ? 4 : 1) * GB : 0, maxmem: (type === 'qemu' ? 4 : 1) * GB, uptime: 86400 * 13,
      network: status === 'running' ? { rx_rate: (vmid * 317) % 85000, tx_rate: (vmid * 191) % 42000, sampled_at: t0, source: 'Demo de diseño' } : null,
      tags: name === 'jmts' ? 'produccion;docker' : '' };
  });

  const integ = (data, extra = {}) => empty ? { configured: false, enabled: false, ok: null, error: null, hint: null, updated_at: t0, data: null }
    : { configured: true, enabled: true, ok: true, error: null, hint: null, updated_at: t0 - 40, data, ...extra };

  window.DashDemo = {
    async check() {},
    async status() {
      const now = Date.now() / 1000;
      cpu.push(Math.round(3 + Math.random() * 4)); cpu.shift();
      const list = checks.map(([id, kind, name, group, description, critical = false, authenticated = false, ip = '', host = '', hidden = false, os = ''], i) => {
        const [status, detail] = broken[id] || ['up', ''];
        const h = hist[i].slice(-39).concat(status);
        const url = ['server', 'net'].includes(kind) ? `tcp://${ip}` : host ? 'http://192.168.1.221/' : `http://${ip}/`;
        return { id, kind, name, group, description, critical, authenticated, ip, host, hidden, os, url, icon: '', slow_ms: 500,
          verify_tls: true, expect: kind === 'api' ? 200 : null, status, detail, code: status === 'down' ? null : status === 'auth' ? 401 : 200,
          latency: status === 'down' ? null : Math.round(40 + i * 11 + Math.random() * 30), checked_at: now - 8, changed_at: status === 'up' ? t0 - 86400 * 3 : now - 420,
          uptime: Math.round(h.filter(x => x === 'up').length / h.length * 1000) / 10,
          history: h.map(s => ({ status: s, latency: s === 'up' ? Math.round(40 + i * 11 + Math.random() * 40) : null })) };
      });
      const sum = kind => { const s = list.filter(c => c.kind === kind); const down = s.filter(c => c.status === 'down');
        return { total: s.length, up: s.filter(c => c.status === 'up').length, down: down.length, warn: s.length - s.filter(c => c.status === 'up').length - down.length, critical_down: down.filter(c => c.critical).length }; };
      const events = (alert ? [
        { ts: now - 420, source: 'page', id: 'jordan-link', service: 'link.jordanpalen.com', from: 'up', to: 'down', level: 'error', detail: 'Sin respuesta (tiempo agotado)' },
        { ts: now - 900, source: 'api', id: 'api-sistema-agente', service: 'Sistema · agente de impresión', from: 'up', to: 'auth', level: 'warn', detail: 'Token rechazado (401)' },
        { ts: now - 1500, source: 'proxmox', id: 'lab01/106', service: '106 · web-publica', from: 'running', to: 'stopped', level: 'warn', detail: '' },
        { ts: now - 3600 * 5, source: 'workflow', id: `palendev/sistema-jmts#${'Desplegar a la VM'.length * 1000 + 88}`, service: 'sistema-jmts · Desplegar a la VM', from: 'success', to: 'failure', level: 'error', detail: '' },
      ] : []).concat([
        { ts: t0 - 3600 * 7, source: 'page', id: 'palendev-web', service: 'palen.dev', from: 'down', to: 'up', level: 'ok', detail: '' },
        { ts: t0 - 3600 * 7 - 180, source: 'page', id: 'palendev-web', service: 'palen.dev', from: 'up', to: 'down', level: 'error', detail: 'HTTP 502' },
      ]);
      return {
        version: '3.3.0', revision: 'demo', host: 'homelab-panel', ip: '192.168.1.30', timestamp: new Date().toISOString(),
        panel: { uptime: 86400 * 9 + (now - t0), cpu: cpu[cpu.length - 1], cores: 1, load: [0.04, 0.03, 0.01],
          memory: { total: 512 * 2 ** 20, used: 61 * 2 ** 20, percent: 12 }, disks: [{ mount: '/', total: 4 * GB, used: 1.1 * GB, percent: 28 }],
          net: { iface: 'eth0', rx_rate: 2400, tx_rate: 1800 }, cpu_history: cpu.slice() },
        checks: list,
        network: { isp: { name: 'Internet', detail: 'Proveedor de Internet' }, firewall: { name: 'OPNsense', ip: '192.168.1.1', detail: 'Cortafuegos · DHCP · DNS' },
          switch: { name: 'Switch', detail: 'LAN 192.168.1.0/24' }, devices: [
            { id: 'jordan-pc', name: 'PC de Jordan', mac: 'aa:bb:cc:00:00:03', ip: '192.168.1.188', observed: true, network: null },
            { id: 'raspberry-pi', name: 'Raspberry Pi', mac: 'aa:bb:cc:00:00:04', ip: '192.168.1.45', observed: true, network: null }] },
        summary: { page: sum('page'), api: sum('api'), server: sum('server'), net: sum('net'), last_check: now - 8, checking: false, interval: 30 },
        integrations: {
          proxmox: integ({ latency: 38, guests,
            protected: [105, 200],
            latest_backup: { node: 'lab01', status: 'OK', starttime: now - 3600 * 17, upid: 'demo' },
            nodes: [{ node: 'lab01', ip: '192.168.1.250', status: 'online', cpu: alert ? 0.94 : 0.11 + Math.random() * 0.05, maxcpu: 4, mem: 12 * GB, maxmem: 16 * GB, uptime: 86400 * 13 + 3600 * 23, network: { rx_rate: 72000, tx_rate: 33000, sampled_at: t0, source: 'Demo de diseño' } },
              { node: 'sunny', ip: '192.168.1.200', status: 'online', cpu: 0.2 + Math.random() * 0.05, maxcpu: 4, mem: 24 * GB, maxmem: 30 * GB, uptime: 86400 * 19 + 3600 * 7, network: { rx_rate: 98000, tx_rate: 51000, sampled_at: t0, source: 'Demo de diseño' } }],
            storage: [{ storage: 'truenas-proxmox-share', node: 'lab01', disk: 330 * GB, maxdisk: 940 * GB, shared: 1 }, { storage: 'local-lvm', node: 'sunny', disk: 190 * GB, maxdisk: 350 * GB, shared: 0 },
              { storage: 'local-lvm', node: 'lab01', disk: 70 * GB, maxdisk: 349 * GB, shared: 0 }] }),
          palendev: integ({ latency: 22, count: 50, stale_hours: 24, last_news: now - 3600 * (alert ? 30 : 3), last_blog: now - 86400 * 4,
            blog_posts: [{ title: 'Cómo reparé el drift de un mando de PS5', type: 'blog', ts: now - 86400 * 10 },
              { title: 'Cómo está organizado mi homelab', type: 'blog', ts: now - 86400 * 96 }],
            posts: [['Nvidia presenta su nueva generación de GPUs', 'news', 'Hardware', 3], ['Linux 6.18 ya está disponible', 'news', 'Software', 5],
              ['Cómo monté mi homelab en un rack de 10″', 'blog', '', 30], ['La RAM sube de precio otra vez', 'news', 'Mercado RAM', 9],
              ['GitHub lanza nuevas funciones de Actions', 'news', 'Desarrollo', 14], ['Bitcoin supera otro máximo', 'news', 'Cripto', 20],
              ['Valve anuncia nuevo hardware', 'news', 'Gaming', 26]].map(([title, type, category, h]) => ({ title, type, category, ts: now - 3600 * (alert ? h + 27 : h) })),
            cms: alert ? null : { noticias: { publicadas: 214, borradores: 6, hoy: 3 }, suscriptores: { confirmado: 128, pendiente: 7, baja: 4 },
              ultima_campana: { asunto: 'Lo mejor de la semana · #12', estado: 'enviada', enviada: iso(86400 * 2), destinatarios: 126 },
              cola: { pendiente: 0, enviado: 512, fallido: 0 }, correo_activo: true },
            cms_error: alert ? 'CMS: endpoint apagado; configura PANEL_TOKEN en el CMS' : null }),
          github: { ...(offline ? { configured: true, ok: false, error: 'Sin conexión: Name or service not known', hint: null, updated_at: t0, data: null } : integ({ repos })), enabled: false },
          youtube: { ...(offline ? { configured: true, ok: false, error: 'Sin conexión: Name or service not known', hint: null, updated_at: t0, data: null } : integ({ title: 'JordanTechRD', handle: '@jordantechrd', subscribers: 12840, views: 1934000, videos: 186, latest: [
            { id: 'a', title: 'Monté un homelab en un rack de 10 pulgadas', published_at: iso(86400 * 2), views: 8420, likes: 611, comments: 94 },
            { id: 'b', title: 'Proxmox para tu negocio: guía completa', published_at: iso(86400 * 9), views: 15210, likes: 1022, comments: 133 },
            { id: 'c', title: 'Mi red local con OPNsense, paso a paso', published_at: iso(86400 * 16), views: 23900, likes: 1730, comments: 201 },
            { id: 'd', title: 'mini PC 3040: el mini PC de 30 dólares', published_at: iso(86400 * 24), views: 41200, likes: 2950, comments: 388 },
            { id: 'e', title: 'Así facturo con mi propio sistema', published_at: iso(86400 * 31), views: 9800, likes: 702, comments: 77 },
          ] })), enabled: false },
        },
        events,
      };
    },
  };
})();
