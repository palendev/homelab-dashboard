/* Pestaña Servicios: rejilla táctil con filtros por estado y grupo; toque → hoja de detalle. */
(function () {
  'use strict';
  const { esc, ago, time, sparkline, STATUS } = Dash.util;
  let filter = 'all';
  let openId = null;

  function detail(s) {
    const lat = s.history.map(h => h.latency).filter(v => v != null);
    const avg = lat.length ? Math.round(lat.reduce((a, b) => a + b, 0) / lat.length) : null;
    return `
      <div class="label">${esc(s.group)}${s.critical ? ' · crítico' : ''}</div>
      <h2><i class="dot ${s.status}"></i> ${esc(s.name)}</h2>
      <div class="sub">${esc(s.url)}${s.description ? ' · ' + esc(s.description) : ''}</div>
      <div class="sheet-grid">
        <div><span class="label">Estado</span><b class="${s.status === 'up' ? 't-ok' : s.status === 'down' ? 't-error' : 't-warn'}">${STATUS[s.status] || s.status}</b></div>
        <div><span class="label">Latencia</span><b>${s.latency != null ? s.latency + ' ms' : '—'}</b></div>
        <div><span class="label">Disponible</span><b>${s.uptime != null ? s.uptime + '%' : '—'}</b></div>
        <div><span class="label">Media</span><b>${avg != null ? avg + ' ms' : '—'}</b></div>
      </div>
      <div class="plot">${sparkline(s.history.map(h => h.latency ?? 0), { color: s.status === 'down' ? 'var(--red)' : 'var(--green)' })}</div>
      <div class="kv"><span>Cambio de estado ${ago(s.changed_at)}</span><span>Última revisión ${s.checked_at ? time(s.checked_at) : '—'}${s.code ? ' · HTTP ' + s.code : ''}</span></div>
      <div class="actions" style="margin-top:12px"><button class="btn primary" data-action="check" type="button">${Dash.icons.refresh} Revisar ahora</button>
        <button class="btn" data-action="close" type="button">Cerrar</button></div>`;
  }

  Dash.registerTab({
    id: 'servicios', label: 'Servicios', icon: Dash.icons.services, order: 20, title: 'Servicios vigilados',

    badge: d => d.summary.down || null,

    mount(el) {
      el.innerHTML = `<div class="svc-view"><div class="chips" data-k="chips"></div><div class="svc-grid scroll" data-k="grid"></div></div>`;
      el.addEventListener('click', e => {
        const chip = e.target.closest('[data-filter]');
        if (chip) { filter = chip.dataset.filter; return this.render(Dash.data, el); }
        const svc = e.target.closest('[data-svc]');
        if (svc) this.openDetail(svc.dataset.svc);
      });
      document.getElementById('sheet-body').addEventListener('click', e => {
        const a = e.target.closest('[data-action]');
        if (!a || !openId) return;
        if (a.dataset.action === 'close') Dash.sheet.close();
        if (a.dataset.action === 'check') { Dash.emit('check'); a.disabled = true; a.textContent = 'Revisando…'; }
      });
      Dash.on('sheet-closed', () => { openId = null; });
    },

    onShow(el, params) {
      if (params?.filter) { filter = params.filter; if (Dash.data) this.render(Dash.data, el); }
      if (params?.open) this.openDetail(params.open);
    },

    openDetail(id) {
      const s = Dash.data?.services.find(x => x.id === id);
      if (!s) return;
      openId = id;
      Dash.sheet.open(detail(s));
    },

    render(d, el) {
      if (!d) return;
      const groups = [...new Set(d.services.map(s => s.group))];
      const down = d.services.filter(s => s.status !== 'up').length;
      if (filter !== 'all' && filter !== 'down' && !groups.includes(filter)) filter = 'all';
      const chip = (id, label, count, cls = '') =>
        `<button class="chip ${cls}" data-filter="${esc(id)}" aria-pressed="${filter === id}" type="button">${esc(label)} <b>${count}</b></button>`;
      el.querySelector('[data-k="chips"]').innerHTML =
        chip('all', 'Todos', d.services.length) + chip('down', 'Con fallos', down, down ? 'alert' : '') +
        groups.map(g => chip(g, g, d.services.filter(s => s.group === g).length)).join('');

      const list = d.services
        .filter(s => filter === 'all' || (filter === 'down' ? s.status !== 'up' : s.group === filter))
        .sort((a, b) => (a.status === 'up') - (b.status === 'up') || b.critical - a.critical);
      el.querySelector('[data-k="grid"]').innerHTML = list.length ? list.map(s => `
        <button class="svc ${s.status}" data-svc="${esc(s.id)}" type="button">
          <i class="dot ${s.status}"></i><b>${esc(s.name)}</b>
          <span class="lat">${s.status === 'up' ? s.latency + ' ms' : STATUS[s.status]}</span>
          <small>${esc(s.description || s.group)}${s.uptime != null ? ' · ' + s.uptime + '%' : ''}</small>
          <span class="ticks">${s.history.slice(-30).map(h => `<i class="${h.status}"></i>`).join('')}</span>
        </button>`).join('')
        : `<div class="empty" style="grid-column:1/-1">${d.services.length ? 'Ningún servicio con fallos 🎉' : 'Añade servicios en services.json'}</div>`;

      if (openId && Dash.sheet.isOpen) {
        const s = d.services.find(x => x.id === openId);
        if (s) document.getElementById('sheet-body').innerHTML = detail(s);
      }
    },
  });
})();
