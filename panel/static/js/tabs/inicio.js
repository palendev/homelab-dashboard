/* Pestaña Inicio: ¿está todo bien? en un vistazo. Cada tarjeta lleva a su pestaña. */
(function () {
  'use strict';
  const { esc, ago, compact, checkLevel, runLevel, clamp } = Dash.util;

  const TILES = [
    ['pages', 'paginas', 'Páginas', 'globe'], ['apis', 'apis', 'APIs', 'api'], ['wf', 'workflows', 'Workflows', 'workflow'],
    ['pve', 'proxmox', 'Proxmox', 'server'], ['yt', 'canal', 'JordanTechRD', 'play'], ['act', 'actividad', 'Actividad', 'activity'],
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
    const paused = { value: '—', cls: 't-dim', sub: 'Sin Internet · en pausa', ticks: [] };
    const gh = it.github;
    const wfs = (gh?.data?.repos || []).flatMap(r => r.workflows);
    const fail = wfs.filter(w => runLevel(w) === 'error').length, running = wfs.filter(w => runLevel(w) === 'run').length;
    out.wf = offline ? paused : gh?.data ? { value: `${wfs.filter(w => runLevel(w) === 'ok').length}<small>/${wfs.length}</small>`, cls: fail ? 't-error' : '',
      sub: fail ? `${fail} fallido${fail > 1 ? 's' : ''}` : running ? `${running} en curso` : 'Último run correcto', ticks: wfs.map(runLevel) }
      : { value: '—', cls: 't-dim', sub: gh?.configured ? (gh.error || 'Conectando…') : 'Sin configurar', ticks: [] };

    const pve = it.proxmox?.data;
    if (pve) {
      const on = pve.guests.filter(g => g.status === 'running').length;
      const online = pve.nodes.filter(n => n.status === 'online');
      const cpu = online.reduce((a, n) => a + n.cpu * n.maxcpu, 0) / Math.max(1, online.reduce((a, n) => a + n.maxcpu, 0)) * 100;
      out.pve = { value: `${on}<small>/${pve.guests.length}</small>`, cls: online.length < pve.nodes.length ? 't-error' : '',
        sub: `${online.length}/${pve.nodes.length} nodos · CPU ${Math.round(cpu)}%`, meter: cpu };
    } else out.pve = { value: '—', cls: 't-dim', sub: it.proxmox?.configured ? (it.proxmox.error || 'Conectando…') : 'Sin configurar' };

    const yt = it.youtube?.data;
    out.yt = offline ? paused : yt ? { value: compact(yt.subscribers), sub: yt.latest?.[0] ? `subs · vídeo ${ago(yt.latest[0].published_at)}` : `suscriptores · ${yt.videos} vídeos` }
      : { value: '—', cls: 't-dim', sub: it.youtube?.configured ? (it.youtube.error || 'Conectando…') : 'Sin configurar' };

    const day = d.events.filter(e => Date.now() / 1000 - e.ts < 86400);
    out.act = { value: day.length, sub: d.events[0] ? `último ${ago(d.events[0].ts)}` : 'Sin cambios de estado', cls: day.some(e => e.level === 'error') ? 't-warn' : '' };
    return out;
  }

  Dash.registerTab({
    id: 'inicio', label: 'Inicio', icon: Dash.icons.home, order: 10, title: 'Estado del homelab',

    mount(el) {
      el.innerHTML = `
        <div class="home">
          <button class="card hero" type="button" data-hero>
            <div class="brandline"><b>JMTS</b> × JordanTechRD</div>
            <div class="hero-state"><div class="hero-icon" data-k="hero-icon"></div>
              <div><h2 data-k="hero-title">Conectando…</h2><p data-k="hero-sub">Esperando datos del servidor</p></div></div>
            <div class="sub" data-k="hero-foot">&nbsp;</div>
          </button>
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
        const row = e.target.closest('[data-issue]');
        if (row) { const [tab, params] = JSON.parse(row.dataset.issue); return Dash.go(tab, params); }
        if (e.target.closest('[data-hero]')) {
          const first = Dash.data && Dash.overall(Dash.data).list[0];
          return first ? Dash.go(...first.go) : Dash.go('paginas');
        }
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
      k('hero-foot').textContent = `Revisado ${ago(d.summary.last_check)} · cada ${d.summary.interval} s`;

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
