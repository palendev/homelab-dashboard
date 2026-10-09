/* Pestaña Inicio (docs/diseno/00-inicio.png): estado general, 6 tarjetas y "Requiere atención". */
(function () {
  'use strict';
  const { esc, ago, checkLevel, clamp, bytes } = Dash.util;
  const I = Dash.icons;

  const TILES = [
    ['pages', 'paginas', 'Páginas', 'globe'], ['apis', 'apis', 'APIs', 'code'], ['pve', 'proxmox', 'Servidores', 'server'],
    ['cpu', 'proxmox', 'CPU', 'cpu'], ['ram', 'proxmox', 'RAM', 'memory'], ['storage', 'proxmox', 'Almacenamiento', 'database'],
  ];
  const SOURCE_ICON = { 'Página': 'globe', API: 'shield', Proxmox: 'server', Servidor: 'server', Workflow: 'workflow', 'Integración': 'alert', Red: 'globe', GitHub: 'workflow', 'palen.dev': 'code' };

  function checksTile(list) {
    const up = list.filter(c => c.status === 'up').length;
    const down = list.filter(c => c.status === 'down').length, warn = list.length - up - down;
    return {
      value: list.length ? `${up}<small>/${list.length}</small>` : '—', cls: down ? 'error' : warn ? 'warn' : list.length ? '' : 'dim',
      ic: down ? 'error' : warn ? 'warn' : 'ok',
      desc: !list.length ? 'Sin comprobaciones' : down ? `${down} caída${down > 1 ? 's' : ''}${warn ? ` · ${warn} aviso${warn > 1 ? 's' : ''}` : ''}`
        : warn ? `${warn} con aviso` : 'Todo en línea · por IP local',
      extra: `<div class="strip">${list.map(c => `<i class="${checkLevel(c.status) === 'ok' ? '' : checkLevel(c.status)}"></i>`).join('')}</div>`,
    };
  }
  const meter = (v, memory = false) => `<div class="meter ${v >= (memory ? Dash.memoryThresholds.critical : 85) ? 'error' : v >= (memory ? Dash.memoryThresholds.warning : 70) ? 'warn' : ''}"><i style="width:${clamp(v)}%"></i></div>`;

  function tiles(d) {
    const local = c => !(Dash.offline(d) && Dash.isExternal(c));
    const out = { pages: checksTile(d.checks.filter(c => c.kind === 'page' && local(c))), apis: checksTile(d.checks.filter(c => c.kind === 'api' && local(c))) };
    const pve = d.integrations.proxmox?.data;
    if (!pve) {
      const why = d.integrations.proxmox?.configured ? (d.integrations.proxmox.error || 'Conectando…') : 'Sin configurar';
      for (const k of ['pve', 'cpu', 'ram', 'storage']) out[k] = { value: '—', cls: 'dim', ic: 'p', desc: why, extra: '' };
      return out;
    }
    const online = pve.nodes.filter(n => n.status === 'online');
    const cores = online.reduce((a, n) => a + (n.maxcpu || 0), 0);
    const cpu = online.reduce((a, n) => a + (n.cpu || 0) * (n.maxcpu || 0), 0) / Math.max(1, cores) * 100;
    const mem = online.reduce((a, n) => a + (n.mem || 0), 0), maxmem = online.reduce((a, n) => a + (n.maxmem || 0), 0);
    const disk = pve.storage.reduce((a, s) => a + (s.disk || 0), 0), maxdisk = pve.storage.reduce((a, s) => a + (s.maxdisk || 0), 0);
    const on = pve.guests.filter(g => g.status === 'running').length;
    const nodesTxt = pve.nodes.length > 1 ? `${online.length}/${pve.nodes.length} nodos` : `${pve.nodes[0]?.node || 'nodo'} ${online.length ? 'en línea' : 'caído'}`;
    out.pve = { value: `${on}<small>/${pve.guests.length}</small>`, cls: online.length < pve.nodes.length ? 'error' : '', ic: 'p',
      desc: `VMs·LXC encendidas · ${nodesTxt}`, extra: `<div class="dots">${pve.guests.map(g => `<i class="${g.status === 'running' ? '' : 'off'}"></i>`).join('')}</div>` };
    const memPct = maxmem ? mem / maxmem * 100 : 0, diskPct = maxdisk ? disk / maxdisk * 100 : 0;
    const scope = pve.nodes.length > 1 ? 'clúster' : (pve.nodes[0]?.node || '');
    out.cpu = { value: `${Math.round(cpu)}<small> %</small>`, ic: 'p', desc: `${cores} núcleos · ${scope}`, extra: meter(cpu), label: `CPU · ${scope}` };
    out.ram = { value: `${Math.round(memPct)}<small> %</small>`, ic: 'p', desc: `${bytes(mem, 0)} de ${bytes(maxmem, 0)}`, extra: meter(memPct, true), label: `RAM · ${scope}` };
    out.storage = { value: `${Math.round(diskPct)}<small> %</small>`, ic: 'b', desc: `${bytes(maxdisk - disk, 0)} libres de ${bytes(maxdisk, 0)}`, extra: meter(diskPct) };
    return out;
  }

  Dash.registerTab({
    id: 'inicio', label: 'Inicio', icon: I.home, order: 10,
    subtitle: () => '',

    mount(el) {
      el.innerHTML = `
        <div class="home">
          <section class="card hero" data-hero>
            <div class="tagline brands"><span class="mark">${document.querySelector('.logo.jmts').innerHTML}</span><b>JMTS</b>
              <i class="sep"></i><span class="mark"><img src="img/palendev-mark-light.png" alt=""></span><img class="wordmark" src="img/palendev-wordmark-light.png" alt="palen.dev"></div>
            <div class="hero-state"><div class="sq" data-k="sq"></div>
              <div><h2 data-k="title">Conectando…</h2><p data-k="sub">Esperando datos</p></div></div>
            <div class="mini">
              <button class="mini-stat" data-go="paginas" aria-label="Abrir Páginas"><span>Páginas</span><b data-k="m1">—</b></button>
              <button class="mini-stat" data-go="proxmox" aria-label="Abrir VMs y LXC"><span>VMs·LXC</span><b data-k="m2">—</b></button>
              <button class="mini-stat" data-go="proxmox" aria-label="Abrir Servidores"><span>Servidores</span><b data-k="m3">—</b></button>
            </div>
          </section>
          <section class="tiles">${TILES.map(([k, go, label, icon]) => `
            <button class="card tile" data-go="${go}" type="button">
              <div class="tt"><div class="n"><div class="ic p" data-k="${k}-ic">${I[icon]}</div><span data-k="${k}-label">${label}</span></div><span class="chev">›</span></div>
              <div class="val" data-k="${k}">—</div><div class="desc" data-k="${k}-desc">&nbsp;</div><div data-k="${k}-extra"></div>
            </button>`).join('')}
          </section>
          <section class="card att">
            <div class="att-head"><h3 data-k="att-title">Requiere atención</h3><span data-k="att-n"></span></div>
            <div class="att-list scroll" data-k="att"></div>
            <div class="acts">
              <button class="btn primary" data-act="check" type="button">${I.refresh} Revisar todo</button>
              <button class="btn" data-act="recording" type="button">${I.eye} <span data-k="rec">Modo grabación</span></button>
            </div>
          </section>
        </div>`;
      el.addEventListener('click', e => {
        const act = e.target.closest('[data-act]')?.dataset.act;
        if (act === 'check') return Dash.emit('check');
        if (act === 'recording') return Promise.resolve(Dash.saveSettings({ recording: !Dash.settings.recording })).catch(err => Dash.toast(err.message, 'error'));
        const row = e.target.closest('[data-issue]');
        if (row) { const [tab, params] = JSON.parse(row.dataset.issue); return Dash.go(tab, params); }
        const go = e.target.closest('[data-go]');
        if (go) return Dash.go(go.dataset.go);
        if (e.target.closest('[data-hero]')) {
          const first = Dash.data && Dash.overall(Dash.data).list[0];
          return first ? Dash.go(...first.go) : Dash.go('paginas');
        }
      });
    },

    render(d, el) {
      const k = n => el.querySelector(`[data-k="${n}"]`);
      const o = Dash.overall(d);
      k('sq').className = `sq ${o.level}`;
      k('sq').innerHTML = o.level === 'ok' ? I.check : I.alert;
      k('title').textContent = o.errors ? `${o.errors} problema${o.errors > 1 ? 's' : ''}` : o.warns ? `${o.warns} aviso${o.warns > 1 ? 's' : ''}` : 'Todo en orden';
      k('sub').textContent = o.errors ? `${o.warns ? `y ${o.warns} aviso${o.warns > 1 ? 's' : ''} · ` : ''}toca para ver`
        : o.warns ? 'Todo lo crítico en línea · toca para ver' : 'Páginas, APIs y servidores en línea';
      const pve = d.integrations.proxmox?.data;
      const pages = d.checks.filter(c => c.kind === 'page');
      k('m1').innerHTML = `${pages.filter(c => c.status === 'up').length}<small>/${pages.length}</small>`;
      k('m2').innerHTML = pve ? `${pve.guests.filter(g => g.status === 'running').length}<small>/${pve.guests.length}</small>` : '—';
      const srv = d.checks.filter(c => c.kind === 'server'), nodes = pve?.nodes || [];
      const total = nodes.length + srv.length, srvUp = nodes.filter(n => n.status === 'online').length + srv.filter(c => c.status === 'up').length;
      k('m3').innerHTML = total ? `${srvUp}<small>/${total}</small>` : '—';

      const t = tiles(d);
      for (const [key, , label] of TILES) {
        const v = t[key];
        k(key).innerHTML = v.value;
        k(key).className = `val ${v.cls || ''}`;
        k(key + '-ic').className = `ic ${v.ic || 'p'}`;
        k(key + '-label').textContent = v.label || label;
        k(key + '-desc').textContent = v.desc;
        k(key + '-extra').innerHTML = v.extra;
      }

      k('rec').textContent = Dash.settings.recording ? 'Grabando' : 'Modo grabación';
      if (o.list.length) {
        k('att-title').textContent = 'Requiere atención';
        k('att-n').textContent = o.list.length;
        k('att').innerHTML = o.list.map(x => `
          <button class="arow" data-issue="${esc(JSON.stringify(x.go))}" type="button">
            <div class="circ ${x.level}">${I[SOURCE_ICON[x.source] || 'alert']}</div>
            <div class="rm"><b>${esc(x.name)}</b><small>${esc(x.source)} · ${esc(x.text || '')}</small></div>
            <div class="st ${x.level}">${x.level === 'warn' ? '⚠ ' : ''}${esc(x.end)}</div></button>`).join('');
      } else {
        k('att-title').textContent = 'Sin incidencias';
        k('att-n').textContent = '';
        const backup = pve?.latest_backup;
        const lvl = e => e.level === 'error' ? 'error' : e.level === 'warn' ? 'warn' : 'ok';
        const rows = d.events.slice(0, 4).map(e => `
          <button class="arow" data-issue="${esc(JSON.stringify(['actividad']))}" type="button">
            <div class="circ ${lvl(e)}">${I.activity}</div>
            <div class="rm"><b>${esc(e.service)}</b><small>${esc(e.from)} → ${esc(e.to)} · ${ago(e.ts)}</small></div>
            <div class="st ${lvl(e)}">${e.level === 'ok' ? 'Resuelta' : 'Cambio'}</div></button>`);
        if (backup) rows.unshift(`
          <button class="arow" data-issue="${esc(JSON.stringify(['actividad']))}" type="button">
            <div class="circ p">${I.database}</div>
            <div class="rm"><b>Última copia · ${ago(backup.starttime)}</b><small>vzdump · ${esc(backup.node || '')}</small></div>
            <div class="st ${backup.status === 'OK' ? 'ok' : backup.status === 'running' ? 'run' : 'warn'}">${backup.status === 'OK' ? '✓ Completada' : esc(backup.status || '—')}</div></button>`);
        k('att').innerHTML = rows.join('') || '<div class="empty">Todo estable</div>';
      }
    },
  });
})();
