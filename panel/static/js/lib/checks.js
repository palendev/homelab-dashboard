/* Fábrica de pestañas de comprobaciones HTTP (Páginas y APIs comparten diseño y lógica).
   Uso: Dash.checksTab({ id, kind: 'page'|'api', label, icon, order, title, empty }) */
(function () {
  'use strict';
  const { esc, ago, time, sparkline, checkText, checkLevel } = Dash.util;

  function detail(c) {
    const lat = c.history.map(h => h.latency).filter(v => v != null);
    const avg = lat.length ? Math.round(lat.reduce((a, b) => a + b, 0) / lat.length) : null;
    const lvl = checkLevel(c.status);
    return `
      <div class="label">${c.kind === 'api' ? 'API' : 'Página'} · ${esc(c.group)}${c.critical ? ' · <span class="t-accent">crítico</span>' : ''}</div>
      <h2><i class="dot ${lvl}"></i>${esc(c.name)} ${c.authenticated ? `<span class="tag brand">${Dash.icons.lock.replace('<svg', '<svg width="12" height="12"')}&nbsp;con token</span>` : ''}</h2>
      <div class="sub">${esc(c.url)}${c.description ? ' · ' + esc(c.description) : ''}</div>
      ${c.detail ? `<div class="note">${esc(c.detail)}</div>` : ''}
      <div class="sheet-grid">
        <div><span class="label">Estado</span><b class="t-${lvl}">${checkText(c.status)}</b></div>
        <div><span class="label">Latencia</span><b>${c.latency != null ? c.latency + ' ms' : '—'}</b></div>
        <div><span class="label">Disponible</span><b>${c.uptime != null ? c.uptime + '%' : '—'}</b></div>
        <div><span class="label">Media</span><b>${avg != null ? avg + ' ms' : '—'}</b></div>
      </div>
      <div class="plot">${sparkline(c.history.map(h => h.latency ?? 0), { color: lvl === 'error' ? 'var(--red)' : 'var(--accent)' })}</div>
      <div class="kv"><span>Cambio de estado ${ago(c.changed_at)}</span><span>Revisado ${c.checked_at ? time(c.checked_at) : '—'}${c.code ? ' · HTTP ' + c.code : ''}${c.expect ? ' · espera ' + esc(JSON.stringify(c.expect)) : ''}</span></div>
      <div class="actions" style="margin-top:10px"><button class="btn primary" data-action="check" type="button">${Dash.icons.refresh} Revisar ahora</button>
        <button class="btn" data-action="close" type="button">Cerrar</button></div>`;
  }

  Dash.checksTab = function (opts) {
    let filter = 'all';
    let openId = null;
    const owner = 'checks-' + opts.id;
    const mine = d => (d.checks || []).filter(c => c.kind === opts.kind);

    const tab = {
      id: opts.id, label: opts.label, icon: opts.icon, order: opts.order, title: opts.title,
      badge(d) {
        const offline = Dash.offline(d);
        const bad = mine(d).filter(c => c.status !== 'up' && !(offline && Dash.isExternal(c)));
        return bad.length ? { n: bad.length, level: bad.some(c => c.status === 'down') ? 'error' : 'warn' } : null;
      },
      mount(el) {
        el.innerHTML = `<div class="stack"><div class="chips" data-k="chips"></div><div class="grid4 scroll" data-k="grid"></div></div>`;
        el.addEventListener('click', e => {
          const chip = e.target.closest('[data-filter]');
          if (chip) { filter = chip.dataset.filter; return tab.render(Dash.data, el); }
          const card = e.target.closest('[data-id]');
          if (card) tab.openDetail(card.dataset.id);
        });
        document.getElementById('sheet-body').addEventListener('click', e => {
          if (Dash.sheet.owner !== owner) return;
          const a = e.target.closest('[data-action]');
          if (a?.dataset.action === 'close') Dash.sheet.close();
          if (a?.dataset.action === 'check') { Dash.emit('check'); a.disabled = true; a.textContent = 'Revisando…'; }
        });
      },
      onShow(el, params) {
        if (params?.filter) filter = params.filter;
        if (Dash.data) tab.render(Dash.data, el);
        if (params?.open) tab.openDetail(params.open);
      },
      openDetail(id) {
        const c = Dash.data && mine(Dash.data).find(x => x.id === id);
        if (!c) return;
        openId = id;
        Dash.sheet.open(detail(c), owner);
      },
      render(d, el) {
        const list = mine(d);
        const groups = [...new Set(list.map(c => c.group))];
        const bad = list.filter(c => c.status !== 'up').length;
        if (!['all', 'bad'].includes(filter) && !groups.includes(filter)) filter = 'all';
        const chip = (id, label, n, cls = '', icon = '') => `<button class="chip ${cls}" data-filter="${esc(id)}" aria-pressed="${filter === id}" type="button">${icon}<span>${esc(label)}</span><b>${n}</b></button>`;
        el.querySelector('[data-k="chips"]').innerHTML = chip('all', 'Todas', list.length) + chip('bad', 'Con fallos', bad, bad ? 'alert' : '') +
          groups.map(g => { const c = list.find(x => x.group === g); return chip(g, g, list.filter(x => x.group === g).length, '', opts.kind === 'api' ? (Dash.icons[c?.icon] || '') : ''); }).join('');
        const rank = { error: 0, warn: 1, ok: 2 };
        const shown = list.filter(c => filter === 'all' || (filter === 'bad' ? c.status !== 'up' : c.group === filter))
          .sort((a, b) => rank[checkLevel(a.status)] - rank[checkLevel(b.status)] || b.critical - a.critical);
        el.querySelector('[data-k="grid"]').innerHTML = shown.length ? shown.map(c => {
          const lvl = checkLevel(c.status), slow = c.detail?.startsWith('Latencia alta');
          return `<button class="svc ${lvl === 'ok' ? '' : lvl} ${slow ? 'slow' : ''}" data-id="${esc(c.id)}" type="button">
            <i class="dot ${lvl}"></i><b>${esc(c.name)}</b>
            <span class="lat">${slow ? 'Latencia alta' : c.status === 'up' || c.status === 'degraded' ? c.latency + ' ms' : checkText(c.status)}</span>
            <small>${c.authenticated ? '🔑 ' : ''}${esc(c.description || c.group)}${c.uptime != null ? ' · ' + c.uptime + '%' : ''}</small>
            <span class="ticks">${c.history.slice(-30).map(h => `<i class="${checkLevel(h.status)}"></i>`).join('')}</span></button>`;
        }).join('') : `<div class="empty" style="grid-column:1/-1">${list.length ? 'Nada con fallos' : opts.empty}</div>`;
        if (openId) {
          const c = list.find(x => x.id === openId);
          if (c) Dash.sheet.update(detail(c), owner);
        }
      },
    };
    Dash.on('sheet-closed', () => { openId = null; });
    Dash.registerTab(tab);
  };
})();
