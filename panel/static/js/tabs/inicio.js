/* Pestaña Inicio (docs/diseno/00-inicio.png): estado general con Yayen (js/yayen.js), 6 tarjetas y "Requiere atención". */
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
          <section class="card hero">
            <div class="tagline brands"><span class="mark">${document.querySelector('.logo.jmts').innerHTML}</span><b>JMTS</b>
              <i class="sep"></i><span class="mark"><img src="img/palendev-mark-light.png" alt=""></span><img class="wordmark" src="img/palendev-wordmark-light.png" alt="palen.dev"></div>
            <div class="hero-yayen" data-k="yayen"></div>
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
      Dash.yayen.mount(el.querySelector('[data-k="yayen"]'));
      // T-86: omitir un aviso conocido (p. ej. la PC apagada a propósito) para que el panel no quede en rojo.
      const OMITIR = 'omitir-aviso';
      const BELL_OFF = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M8.7 3.6A6 6 0 0 1 18 9c0 3.2.8 5.3 1.7 6.6M6 6.3C6 7.1 6 8 6 9c0 5-2 7-2 7h12M10.3 20a1.9 1.9 0 0 0 3.4 0M3 3l18 18"/></svg>';
      let omitiendo = null;
      const hojaOmitir = x => `<div class="label">Omitir aviso</div><h2>${esc(x.name)}</h2>
        <p class="sub" style="white-space:normal">Deja de contar para el marco rojo, la alerta de arriba, el pitido y Yayen. Sigue viéndose en su pestaña.</p>
        <div class="omitir-ops">
          <button class="btn primary" data-omitir-hasta="0" type="button">Hasta que vuelva a funcionar</button>
          <button class="btn" data-omitir-hasta="${8 * 3600}" type="button">8 horas</button>
          <button class="btn" data-omitir-hasta="${24 * 3600}" type="button">1 día</button>
          <button class="btn" data-omitir-hasta="${7 * 86400}" type="button">1 semana</button>
        </div>
        <div class="actions"><button class="btn" data-omitir-cancel type="button">Cancelar</button></div>`;
      const hojaOmitidos = () => {
        const o = Dash.data ? Dash.overall(Dash.data) : { silenced: [] }, quiet = Dash.settings.silenced || {};
        return `<div class="label">Avisos omitidos</div><h2>Omitidos (${o.silenced.length})</h2>
          <div class="omitidos-lista">${o.silenced.map(x => { const s = quiet[x.key] || {};
            return `<div class="omitido"><div class="circ ${x.level}">${BELL_OFF}</div><div class="rm"><b>${esc(x.name)}</b>
              <small>${esc(x.source)} · ${s.hasta ? `hasta ${new Date(s.hasta * 1000).toLocaleString('es-DO', { weekday: 'short', hour: 'numeric', minute: '2-digit' })}` : 'hasta que vuelva a funcionar'}</small></div>
              <button class="btn" data-reactivar="${esc(x.key)}" type="button">Volver a avisar</button></div>`; }).join('') || '<div class="empty">No hay nada omitido.</div>'}</div>
          <div class="actions"><button class="btn" data-omitir-cancel type="button">Cerrar</button></div>`;
      };
      Dash.inicioOmitir = { BELL_OFF };
      document.getElementById('sheet-body').addEventListener('click', async e => {
        if (Dash.sheet.owner !== OMITIR) return;
        try {
          if (e.target.closest('[data-omitir-cancel]')) return Dash.sheet.close();
          const h = e.target.closest('[data-omitir-hasta]');
          if (h && omitiendo) { await Dash.silence(omitiendo, Number(h.dataset.omitirHasta)); Dash.sheet.close(); Dash.toast(`Omitido: ${omitiendo.name}`, 'ok'); }
          const r = e.target.closest('[data-reactivar]');
          if (r) { await Dash.unsilence(r.dataset.reactivar); Dash.sheet.update(hojaOmitidos(), OMITIR); }
          if (Dash.data) this.render(Dash.data, el);
        } catch (err) { Dash.toast(err.message, 'error'); }
      });
      el.addEventListener('click', e => {
        const om = e.target.closest('[data-omit]');
        if (om) {
          omitiendo = Dash.data && Dash.overall(Dash.data).list.find(x => x.key === om.dataset.omit);
          return omitiendo && Dash.sheet.open(hojaOmitir(omitiendo), OMITIR);
        }
        if (e.target.closest('[data-omitidos]')) return Dash.sheet.open(hojaOmitidos(), OMITIR);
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
      const omitidos = o => o.silenced.length ? `<button class="arow omitidos" data-omitidos type="button">
            <div class="circ">${Dash.inicioOmitir.BELL_OFF}</div>
            <div class="rm"><b>${o.silenced.length} ${o.silenced.length === 1 ? 'aviso omitido' : 'avisos omitidos'}</b><small>${esc(o.silenced.map(x => x.name).join(' · '))}</small></div>
            <div class="st">Ver</div></button>` : '';
      const o = Dash.overall(d);
      Dash.yayen.render(d);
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
          <div class="arow-wrap"><button class="arow" data-issue="${esc(JSON.stringify(x.go))}" type="button">
            <div class="circ ${x.level}">${I[SOURCE_ICON[x.source] || 'alert']}</div>
            <div class="rm"><b>${esc(x.name)}</b><small>${esc(x.source)} · ${esc(x.text || '')}</small></div>
            <div class="st ${x.level}">${x.level === 'warn' ? '⚠ ' : ''}${esc(x.end)}</div></button>
            <button class="arow-omit" data-omit="${esc(x.key)}" type="button" aria-label="Omitir ${esc(x.name)}">${Dash.inicioOmitir.BELL_OFF}</button></div>`).join('') + omitidos(o);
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
        k('att').innerHTML = (omitidos(o) + rows.join('')) || '<div class="empty">Todo estable</div>';
      }
    },
  });
})();
