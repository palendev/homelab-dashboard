/* Datos simulados con la misma forma que /api/status.
   Abre el panel con ?demo para diseñar sin servidor ni red; ?demo=alert fuerza una caída. */
(function () {
  'use strict';
  const alert = /[?&]demo=alert\b/.test(location.search);
  const services = [
    ['JM Fideliza', 'https://fideliza.lan', 'Aplicaciones JM', 'API + panel', true],
    ['JM Employee', 'https://employee.lan', 'Aplicaciones JM', 'Control central', true],
    ['JM Project', 'https://project.lan', 'Aplicaciones JM', 'Aplicación', false],
    ['palen.dev', 'https://palen.dev', 'Web pública', 'Noticias', false],
    ['Filem.de', 'https://filem.de', 'Web pública', 'Web / API', false],
    ['Nginx Proxy Manager', 'http://npm.lan:81', 'Infraestructura', 'Entrada HTTPS', true],
    ['Proxmox', 'https://sunny.lan:8006', 'Infraestructura', 'Host principal', true],
    ['TrueNAS', 'http://truenas.lan', 'Infraestructura', 'Pool principal', false],
    ['Hermes', 'http://hermes.lan:3000', 'Automatización', 'Agente del homelab', false],
    ['Home Assistant', 'http://ha.lan:8123', 'Automatización', 'Domótica', false],
  ].map(([name, url, group, description, critical], i) => ({ id: `svc-${i}`, name, url, group, description, critical, icon: '' }));

  const start = Date.now() / 1000;
  const cpu = [], mem = [];
  const hist = services.map(() => []);
  const events = [
    { ts: start - 3600 * 3, service: 'Filem.de', id: 'svc-4', from: 'down', to: 'up', level: 'ok' },
    { ts: start - 3600 * 3 - 240, service: 'Filem.de', id: 'svc-4', from: 'up', to: 'down', level: 'error' },
  ];
  let lastCheck = start;

  function tick() {
    const t = Date.now() / 1000;
    cpu.push(Math.round(14 + 10 * Math.sin(t / 20) + Math.random() * 12));
    mem.push(Math.round(46 + 3 * Math.sin(t / 60) + Math.random() * 2));
    if (cpu.length > 150) { cpu.shift(); mem.shift(); }
  }
  for (let i = 0; i < 90; i++) tick();
  services.forEach((s, i) => { for (let k = 0; k < 40; k++) hist[i].push(i === 4 && k > 20 && k < 24 ? 'down' : 'up'); });

  window.DashDemo = {
    async check() { lastCheck = Date.now() / 1000; },
    async status() {
      tick();
      const t = Date.now() / 1000;
      const list = services.map((s, i) => {
        const down = alert && (i === 1 || i === 7);
        const status = down ? 'down' : 'up';
        const h = hist[i].slice(-39).concat(status);
        const latency = down ? null : Math.round(60 + i * 18 + Math.random() * 40);
        return Object.assign({}, s, {
          status, latency, code: down ? null : 200, checked_at: lastCheck,
          changed_at: down ? t - 420 : start - 86400 * 2,
          uptime: Math.round(h.filter(x => x === 'up').length / h.length * 1000) / 10,
          history: h.map(st => ({ status: st, latency: st === 'up' ? Math.round(60 + i * 18 + Math.random() * 50) : null })),
        });
      });
      if (t - lastCheck > 30) lastCheck = t;
      const down = list.filter(s => s.status === 'down');
      const ev = alert ? down.map(s => ({ ts: t - 420, service: s.name, id: s.id, from: 'up', to: 'down', level: 'error' })).concat(events) : events;
      return {
        version: '2.0.0', host: 'visor-rack', ip: '192.168.1.40', timestamp: new Date().toISOString(),
        uptime: 86400 * 12 + 3600 * 5 + Math.round(t - start),
        cpu: cpu[cpu.length - 1], cores: 4, load: [0.42, 0.37, 0.31],
        memory: { total: 8 * 2 ** 30, used: mem[mem.length - 1] / 100 * 8 * 2 ** 30, percent: mem[mem.length - 1], swap: { total: 2 * 2 ** 30, used: 0.1 * 2 ** 30, percent: 5 } },
        disks: [{ mount: '/', total: 64e9, used: 21e9, percent: 33 }, { mount: '/mnt/nas', total: 8.6e12, used: 5.4e12, percent: 63 }],
        temperature: Math.round((47 + Math.random() * 3) * 10) / 10,
        net: { iface: 'enp1s0', rx_rate: 180000 + Math.random() * 90000, tx_rate: 42000 + Math.random() * 30000, rx_total: 9.1e11, tx_total: 2.3e11 },
        history: { cpu: cpu.slice(), memory: mem.slice(), interval: 2 },
        services: list,
        summary: { total: list.length, up: list.length - down.length, down: down.length, critical_down: down.filter(s => s.critical).length, last_check: lastCheck, checking: false, interval: 30 },
        events: ev,
      };
    },
  };
})();
