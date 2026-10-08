/* Datos simulados con la misma forma que /api/status (WORKSHEET.md §4).
   ?demo → todo bien · ?demo=alert → caídas, token rechazado y workflow fallido.
   ?demo=vacio → integraciones sin configurar (para ver las pantallas de conexión). */
(function () {
  'use strict';
  const mode = (location.search.match(/[?&]demo=(\w+)/) || [])[1] || 'ok';
  const alert = mode === 'alert', empty = mode === 'vacio', offline = mode === 'offline';
  const t0 = Date.now() / 1000;
  const iso = s => new Date((t0 - s) * 1000).toISOString();
  const GB = 2 ** 30;

  const checks = [
    ['npm-jmts', 'page', 'jmtranscendsolutions.com', 'JMTS', 'Vía NPM → VM 105 :3100', true],
    ['npm-tienda', 'page', 'Tienda', 'JMTS', 'Vía NPM → /tienda', true],
    ['npm-sistema', 'page', 'Sistema JMTS', 'JMTS', 'Vía NPM → VM 105 :3000', true],
    ['vm105-sistema', 'page', 'Sistema (directo)', 'JMTS', 'VM 105 jmts · :3000'],
    ['vm105-web', 'page', 'Web (directo)', 'JMTS', 'VM 105 jmts · :3100'],
    ['npm-jmf', 'page', 'jmfideliza.com', 'JM Fideliza', 'Vía NPM → VM 200 :3000', true],
    ['npm-jmf-app', 'page', 'app.jmfideliza.com', 'JM Fideliza', 'Panel de negocios', true],
    ['npm-jmflu', 'page', 'jmf.lu', 'JM Fideliza', 'Enlaces cortos de los QR'],
    ['vm200-web', 'page', 'Fideliza web (directo)', 'JM Fideliza', 'VM 200 JMFIDELIZA · :3000'],
    ['npm-jme', 'page', 'JM Employee · panel', 'JM Employee', 'Vía NPM → Core 192.168.1.253:8443', true],
    ['npm-palendev', 'page', 'palen.dev', 'Jordan', 'Vía NPM'],
    ['npm-filemde', 'page', 'Filem.de', 'Jordan', 'Vía NPM'],
    ['npm-admin', 'page', 'Nginx Proxy Manager', 'Infraestructura', 'LXC 108 · 192.168.1.221:81', true],
    ['lab01', 'page', 'Proxmox LAB01', 'Infraestructura', '192.168.1.250 · interfaz web', true],
    ['internet', 'page', 'Salida a Internet', 'Infraestructura', 'Solo informativo: el panel funciona sin Internet'],
    ['api-sistema-web', 'api', 'Sistema · API web', 'Sistema JMTS', 'Token de la web y la tienda', true, true],
    ['api-sistema-agente', 'api', 'Sistema · agente de impresión', 'Sistema JMTS', 'Token del agente (mini PC / impresoras)', false, true],
    ['api-jmf-ready', 'api', 'Fideliza API · ready', 'JM Fideliza', 'VM 200 :4000 · incluye base de datos', true],
    ['api-jmf-npm', 'api', 'api.jmfideliza.com', 'JM Fideliza', 'Vía NPM'],
    ['api-jme-health', 'api', 'JM Employee Core · health', 'JM Employee', 'Vía NPM (8443 solo acepta a NPM)'],
    ['api-proxmox', 'api', 'Proxmox API', 'Infraestructura', 'Token panel@pve!lectura', false, true],
    ['api-github', 'api', 'GitHub API', 'Externas (Internet)', 'Necesita Internet', false, true],
    ['api-youtube', 'api', 'YouTube Data API', 'Externas (Internet)', 'Necesita Internet', false, false],
  ];
  const broken = alert ? { 'npm-filemde': ['down', 'Sin respuesta (tiempo agotado)'], 'api-sistema-agente': ['auth', 'Token rechazado (401)'] }
    : offline ? { internet: ['down', 'Sin respuesta (tiempo agotado)'], 'api-github': ['down', 'Sin conexión: Name or service not known'],
      'api-youtube': ['down', 'Sin conexión: Name or service not known'] } : {};
  const hist = checks.map((c, i) => Array.from({ length: 40 }, (_, k) => (c[0] === 'npm-palendev' && k > 22 && k < 26) ? 'down' : 'up'));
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
      tags: name === 'jmts' ? 'produccion;docker' : '' };
  });

  const integ = (data, extra = {}) => empty ? { configured: false, enabled: false, ok: null, error: null, hint: null, updated_at: t0, data: null }
    : { configured: true, enabled: true, ok: true, error: null, hint: null, updated_at: t0 - 40, data, ...extra };

  window.DashDemo = {
    async check() {},
    async status() {
      const now = Date.now() / 1000;
      cpu.push(Math.round(3 + Math.random() * 4)); cpu.shift();
      const list = checks.map(([id, kind, name, group, description, critical = false, authenticated = false], i) => {
        const [status, detail] = broken[id] || ['up', ''];
        const h = hist[i].slice(-39).concat(status);
        return { id, kind, name, group, description, critical, authenticated, url: kind === 'api' ? `https://…/${id}` : `https://${name}`,
          verify_tls: true, expect: kind === 'api' ? 200 : null, status, detail, code: status === 'down' ? null : status === 'auth' ? 401 : 200,
          latency: status === 'down' ? null : Math.round(40 + i * 11 + Math.random() * 30), checked_at: now - 8, changed_at: status === 'up' ? t0 - 86400 * 3 : now - 420,
          uptime: Math.round(h.filter(x => x === 'up').length / h.length * 1000) / 10,
          history: h.map(s => ({ status: s, latency: s === 'up' ? Math.round(40 + i * 11 + Math.random() * 40) : null })) };
      });
      const sum = kind => { const s = list.filter(c => c.kind === kind); const down = s.filter(c => c.status === 'down');
        return { total: s.length, up: s.filter(c => c.status === 'up').length, down: down.length, warn: s.length - s.filter(c => c.status === 'up').length - down.length, critical_down: down.filter(c => c.critical).length }; };
      const events = (alert ? [
        { ts: now - 420, source: 'page', id: 'npm-filemde', service: 'Filem.de', from: 'up', to: 'down', level: 'error', detail: 'Sin respuesta (tiempo agotado)' },
        { ts: now - 900, source: 'api', id: 'api-sistema-agente', service: 'Sistema · agente de impresión', from: 'up', to: 'auth', level: 'warn', detail: 'Token rechazado (401)' },
        { ts: now - 1500, source: 'proxmox', id: 'lab01/106', service: '106 · web-publica', from: 'running', to: 'stopped', level: 'warn', detail: '' },
        { ts: now - 3600 * 5, source: 'workflow', id: `palendev/sistema-jmts#${'Desplegar a la VM'.length * 1000 + 88}`, service: 'sistema-jmts · Desplegar a la VM', from: 'success', to: 'failure', level: 'error', detail: '' },
      ] : []).concat([
        { ts: t0 - 3600 * 7, source: 'page', id: 'npm-palendev', service: 'palen.dev', from: 'down', to: 'up', level: 'ok', detail: '' },
        { ts: t0 - 3600 * 7 - 180, source: 'page', id: 'npm-palendev', service: 'palen.dev', from: 'up', to: 'down', level: 'error', detail: 'HTTP 502' },
      ]);
      return {
        version: '3.1.0', host: 'homelab-panel', ip: '192.168.1.30', timestamp: new Date().toISOString(),
        panel: { uptime: 86400 * 9 + (now - t0), cpu: cpu[cpu.length - 1], cores: 1, load: [0.04, 0.03, 0.01],
          memory: { total: 512 * 2 ** 20, used: 61 * 2 ** 20, percent: 12 }, disks: [{ mount: '/', total: 4 * GB, used: 1.1 * GB, percent: 28 }],
          net: { iface: 'eth0', rx_rate: 2400, tx_rate: 1800 }, cpu_history: cpu.slice() },
        checks: list,
        summary: { page: sum('page'), api: sum('api'), last_check: now - 8, checking: false, interval: 30 },
        integrations: {
          proxmox: integ({ latency: 38, guests,
            protected: [105, 200],
            latest_backup: { node: 'lab01', status: 'OK', starttime: now - 3600 * 17, upid: 'demo' },
            nodes: [{ node: 'lab01', ip: '192.168.1.250', status: 'online', cpu: 0.11 + Math.random() * 0.05, maxcpu: 4, mem: 12 * GB, maxmem: 16 * GB, uptime: 86400 * 13 + 3600 * 23 },
              { node: 'sunny', ip: '192.168.1.251', status: 'online', cpu: 0.2 + Math.random() * 0.05, maxcpu: 4, mem: 28 * GB, maxmem: 30 * GB, uptime: 86400 * 19 + 3600 * 7 }],
            storage: [{ storage: 'truenas-proxmox-share', node: 'lab01', disk: 330 * GB, maxdisk: 940 * GB, shared: 1 }, { storage: 'local-lvm', node: 'sunny', disk: 190 * GB, maxdisk: 350 * GB, shared: 0 },
              { storage: 'local-lvm', node: 'lab01', disk: 70 * GB, maxdisk: 349 * GB, shared: 0 }] }),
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
