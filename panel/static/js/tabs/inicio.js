/* Pestaña Inicio: ¿está todo bien? en un vistazo. Cada tarjeta lleva a su pestaña. */
(function () {
  'use strict';
  const { esc, ago, compact, checkLevel, runLevel, clamp } = Dash.util;

  const TILES = [
    ['pages', 'paginas', 'Páginas', 'globe'], ['apis', 'apis', 'APIs', 'api'], ['pve', 'proxmox', 'Proxmox', 'server'],
    ['cpu', 'proxmox', 'CPU · clúster', 'cpu'], ['ram', 'proxmox', 'RAM · clúster', 'memory'], ['storage', 'proxmox', 'Almacenamiento', 'database'],
  ];

  function checksTile(list) {
    const up = list.filter(c => c.status === 'up').length;
    const down = list.filter(c => c.status === 'down').length;
    const warn = list.length - up - down;
    return {
      value: list.length ? `${up}<small>/${list.length}</small>` : '—',
      cls: down ? 't-error' : warn ? 't-warn' : '',
      sub: !list.length ? 'Sin configurar' : down ? `${down} caída${down > 1 ? 's' : ''}${warn ? ` · ${warn} aviso${warn > 1 ? 's' : ''}` : ''}`
        : warn ? `${warn} con aviso` : 'Todo en línea',
      ticks: list.map(c => checkLevel(c.status)),
    };
  }

  function tiles(d) {
    const it = d.integrations || {};
    const offline = Dash.offline(d);
    const local = c => !(offline && Dash.isExternal(c));   // sin Internet, lo externo no cuenta como caída
    const out = {
      pages: checksTile(d.checks.filter(c => c.kind === 'page' && local(c))),
      apis: checksTile(d.checks.filter(c => c.kind === 'api' && local(c))),
    };
    const pve = it.proxmox?.data;
    if (pve) {
      const on = pve.guests.filter(g => g.status === 'running').length;
      const online = pve.nodes.filter(n => n.status === 'online');
      const cpu = online.reduce((a, n) => a + n.cpu * n.maxcpu, 0) / Math.max(1, online.reduce((a, n) => a + n.maxcpu, 0)) * 100;
      const totalMem = online.reduce((a, n) => a + (n.maxmem || 0), 0), usedMem = online.reduce((a, n) => a + (n.mem || 0), 0);
      const totalDisk = (pve.storage || []).reduce((a, s) => a + (s.maxdisk || 0), 0), usedDisk = (pve.storage || []).reduce((a, s) => a + (s.disk || 0), 0);
      out.pve = { value: `${on}<small>/${pve.guests.length}</small>`, cls: online.length < pve.nodes.length ? 't-error' : '',
        sub: `${online.length}/${pve.nodes.length} nodos · CPU ${Math.round(cpu)}%`, meter: cpu };
      out.cpu = { value: `${Math.round(cpu)}<small> %</small>`, sub: `${online.reduce((a,n)=>a+(n.maxcpu||0),0)} núcleos · clúster`, meter: cpu };
      out.ram = { value: `${totalMem ? Math.round(usedMem / totalMem * 100) : 0}<small> %</small>`, sub: `${compact(usedMem / 1073741824)} GB de ${compact(totalMem / 1073741824)} GB`, meter: totalMem ? usedMem / totalMem * 100 : 0 };
      out.storage = { value: `${totalDisk ? Math.round(usedDisk / totalDisk * 100) : 0}<small> %</small>`, sub: `${compact((totalDisk-usedDisk)/1073741824)} GB libres · ${pve.storage.length} almacenes`, meter: totalDisk ? usedDisk / totalDisk * 100 : 0 };
    } else out.pve = { value: '—', cls: 't-dim', sub: it.proxmox?.configured ? (it.proxmox.error || 'Conectando…') : 'Sin configurar' };
    if (!pve) for (const key of ['cpu','ram','storage']) out[key] = { value: '—', cls: 't-dim', sub: 'Proxmox no disponible' };
    return out;
  }

  Dash.registerTab({
    id: 'inicio', label: 'Inicio', icon: Dash.icons.home, order: 10, title: 'Estado del homelab',

    mount(el) {
      el.innerHTML = `
        <div class="home">
          <section class="card hero">
            <div class="brandline"><b>JMTS</b> × JordanTechRD</div>
            <div class="hero-state"><div class="hero-icon" data-k="hero-icon"></div>
              <div><h2 data-k="hero-title">Conectando…</h2><p data-k="hero-sub">Esperando datos del servidor</p></div></div>
            <div class="hero-footer"><div class="hero-mini"><span>SERVICIOS<b data-k="services-mini">—</b></span><span>VMs · LXC<b data-k="guests-mini">—</b></span><span>LAB01<b data-k="uptime-mini">—</b></span></div>
              <div class="hero-actions"><button class="btn primary" data-go="actividad" type="button">${Dash.icons.refresh} Revisar todo</button><button class="btn" data-action="recording" type="button">${Dash.icons.eye} Modo grabación</button></div></div>
          </section>
          <div class="tiles">${TILES.map(([k, go, label, icon]) => `
            <button class="card" data-go="${go}" type="button">
              <div class="tile-top"><span class="label">${label}</span>${Dash.icons[icon]}</div>
              <span class="big" data-k="${k}">—</span><span class="sub" data-k="${k}-sub">&nbsp;</span>
              <div data-k="${k}-extra"></div></button>`).join('')}
          </div>
          <div class="card attention">
            <div class="card-head"><h2 data-k="att-title">Atención</h2><span class="label" data-k="att-meta"></span></div>
            <div class="list scroll" data-k="att-list"></div>
          </div>
        </div>`;
      el.addEventListener('click', e => {
        if (e.target.closest('[data-action="recording"]')) { Dash.saveSettings({ recording: !Dash.settings.recording }); return; }
        const row = e.target.closest('[data-issue]');
        if (row) { const [tab, params] = JSON.parse(row.dataset.issue); return Dash.go(tab, params); }
        const go = e.target.closest('[data-go]');
        if (go) Dash.go(go.dataset.go);
      });
    },

    render(d, el) {
      const k = n => el.querySelector(`[data-k="${n}"]`);
      const o = Dash.overall(d);
      el.querySelector('.hero').className = `card hero ${o.level}`;
      k('hero-icon').innerHTML = o.level === 'ok' ? Dash.icons.check : Dash.icons.alert;
      k('hero-title').textContent = o.errors ? `${o.errors} problema${o.errors > 1 ? 's' : ''}` : o.warns ? `${o.warns} aviso${o.warns > 1 ? 's' : ''}` : 'Todo en orden';
      k('hero-sub').textContent = o.errors && o.warns ? `y ${o.warns} aviso${o.warns > 1 ? 's' : ''} · toca para ver` : o.list.length ? 'Toca para ver el primero' : 'Páginas, APIs, workflows y Proxmox';
      const onlineChecks = d.checks.filter(c => c.status === 'up').length;
      const runningGuests = d.integrations.proxmox?.data?.guests?.filter(g => g.status === 'running').length || 0;
      const totalGuests = d.integrations.proxmox?.data?.guests?.length || 0;
      const firstNode = d.integrations.proxmox?.data?.nodes?.find(n => n.node === 'lab01') || d.integrations.proxmox?.data?.nodes?.[0];
      k('services-mini').textContent = `${onlineChecks}/${d.checks.length}`;
      k('guests-mini').textContent = `${runningGuests}/${totalGuests}`;
      k('uptime-mini').textContent = firstNode ? `${Math.floor(firstNode.uptime / 86400)}d` : '—';

      const t = tiles(d);
      for (const [key] of TILES) {
        const v = t[key];
        k(key).innerHTML = v.value;
        k(key).className = `big ${v.cls || ''}`;
        k(key + '-sub').textContent = v.sub;
        k(key + '-extra').innerHTML = v.ticks?.length ? `<div class="ticks">${v.ticks.map(l => `<i class="${l}"></i>`).join('')}</div>`
          : v.meter != null ? `<div class="meter"><i style="width:${clamp(v.meter)}%"></i></div>` : '';
      }

      if (o.list.length) {
        k('att-title').textContent = 'Requiere atención';
        k('att-meta').textContent = `${o.list.length}`;
        k('att-list').innerHTML = o.list.map(x => `
          <button class="row" data-issue="${esc(JSON.stringify(x.go))}" type="button"><i class="dot ${x.level}"></i>
            <div class="row-main"><b>${esc(x.name)}</b><small>${esc(x.source)} · ${esc(x.text || '')}</small></div>
            <span class="row-end t-${x.level}">${esc(x.end)}</span></button>`).join('');
      } else {
        k('att-title').textContent = 'Sin incidencias';
        k('att-meta').textContent = 'últimos cambios';
        k('att-list').innerHTML = d.events.slice(0, 6).map(e => `
          <button class="row" data-go="actividad" type="button"><i class="dot ${e.level}"></i>
            <div class="row-main"><b>${esc(e.service)}</b><small>${esc(e.from)} → ${esc(e.to)}</small></div>
            <span class="row-end">${ago(e.ts)}</span></button>`).join('') || '<div class="empty">Todo estable desde el arranque</div>';
      }
    },
  });
})();
