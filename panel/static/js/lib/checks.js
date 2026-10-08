/* Fábrica de pestañas Páginas y APIs (docs/diseno/04-apis.webp y 05-paginas.webp).
   Uso: Dash.checksTab({ id, kind: 'page'|'api', label, icon, order, empty, chipIcons }) */
(function () {
  'use strict';
  const { esc, ago, time, sparkline, checkText, checkLevel } = Dash.util;
  /* Dónde vive el servicio: la IP:puerto real si está en la config; si no, la de la URL. */
  Dash.target = c => c.ip || (/^[a-z]+:\/\/([^/]+)/i.exec(c.url || '')?.[1] || '').replace(/^\$\{[A-Z_]+\}$/, '');

  function detail(c) {
    const lat = c.history.map(h => h.latency).filter(v => v != null);
    const avg = lat.length ? Math.round(lat.reduce((a, b) => a + b, 0) / lat.length) : null;
    const lvl = checkLevel(c.status);
    return `
      <div class="label">${c.kind === 'api' ? 'API' : 'Página'} · ${esc(c.group)}${c.critical ? ' · <span class="t-accent">crítico</span>' : ''}</div>
      <h2><i class="dot ${lvl}"></i>${esc(c.name)} ${c.authenticated ? `<span class="tag brand">${Dash.icons.lock.replace('<svg', '<svg width="16" height="16"')} con token</span>` : ''}</h2>
      <div class="sub">${esc(c.host || c.url)}${Dash.target(c) ? ' · ' + esc(Dash.target(c)) : ''}${c.description ? ' · ' + esc(c.description) : ''}</div>
      ${c.detail ? `<div class="note">${esc(c.detail)}</div>` : ''}
      <div class="sheet-grid">
        <div><span class="label">Estado</span><b class="t-${lvl}">${checkText(c.status)}</b></div>
        <div><span class="label">Latencia</span><b>${c.latency != null ? c.latency + ' ms' : '—'}</b></div>
        <div><span class="label">Disponible</span><b>${c.uptime != null ? c.uptime + ' %' : '—'}</b></div>
        <div><span class="label">Media</span><b>${avg != null ? avg + ' ms' : '—'}</b></div>
      </div>
      <div class="plot">${sparkline(c.history.map(h => h.latency ?? 0), { color: lvl === 'error' ? 'var(--red)' : 'var(--accent)' })}</div>
      <div class="kv"><span>Cambio de estado ${ago(c.changed_at)}</span><span>Revisado ${c.checked_at ? time(c.checked_at) : '—'}${c.code ? ' · HTTP ' + c.code : ''}${c.expect ? ' · espera ' + esc(JSON.stringify(c.expect)) : ''}</span></div>
      <div class="actions"><button class="btn primary" data-action="check" type="button">${Dash.icons.refresh} Revisar ahora</button>
        <button class="btn" data-action="close" type="button">Cerrar</button></div>`;
  }

  /* Texto y color de la esquina derecha de la tarjeta, como en el mockup. */
  function corner(c) {
    const slow = /^Latencia alta/.test(c.detail || '');
    if (c.status === 'up') return [`${c.latency} ms`, ''];
    if (slow) return [`${c.latency} ms`, 'error'];
    if (c.status === 'down') return ['Caído', 'error'];
    return [checkText(c.status), 'warn'];
  }

  Dash.checksTab = function (opts) {
    let filter = 'all';
    let openId = null;
    const owner = 'checks-' + opts.id;
    const all = d => (d.checks || []).filter(c => c.kind === opts.kind);
    const mine = d => all(d).filter(c => !c.hidden);   // las ocultas solo salen en el chip «Ocultas»

    const tab = {
      id: opts.id, label: opts.label, icon: opts.icon, order: opts.order,
      badge(d) {
        const offline = Dash.offline(d);
        const bad = mine(d).filter(c => c.status !== 'up' && !(offline && Dash.isExternal(c)));
        return bad.length ? { n: bad.length, level: bad.some(c => c.status === 'down') ? 'error' : 'warn' } : null;
      },
      mount(el) {
        el.innerHTML = `<div class="checks"><div class="chips" data-k="chips"></div><div class="cgrid scroll" data-k="grid"></div></div>`;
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
        const c = Dash.data && all(Dash.data).find(x => x.id === id);
        if (!c) return;
        openId = id;
        Dash.sheet.open(detail(c), owner);
      },
      render(d, el) {
        const list = mine(d), hidden = all(d).filter(c => c.hidden);
        const groups = [...new Set(list.map(c => c.group))];
        const bad = list.filter(c => c.status !== 'up').length;
        if (!['all', 'bad', 'hidden'].includes(filter) && !groups.includes(filter)) filter = 'all';
        if (filter === 'hidden' && !hidden.length) filter = 'all';
        const icon = g => opts.chipIcons ? (Dash.icons[list.find(x => x.group === g)?.icon] || Dash.icons[opts.chipIcons[g]] || Dash.icons.server) : '';
        const chip = (id, label, n, pre = '') => `<button class="chip" data-filter="${esc(id)}" aria-pressed="${filter === id}" type="button">${pre}<span>${esc(label)}</span><b>${n}</b></button>`;
        el.querySelector('[data-k="chips"]').innerHTML = chip('all', opts.allLabel || 'Todas', list.length)
          + (bad ? chip('bad', 'Con fallos', bad, '<i class="cdot" style="background:var(--red)"></i>') : '')
          + groups.map(g => chip(g, g, list.filter(x => x.group === g).length, icon(g))).join('')
          + (hidden.length ? chip('hidden', 'Ocultas', hidden.length, Dash.icons.eyeOff) : '');
        const rank = { error: 0, warn: 1, ok: 2 };
        const shown = (filter === 'hidden' ? hidden : list).filter(c => ['all', 'hidden'].includes(filter) || (filter === 'bad' ? c.status !== 'up' : c.group === filter))
          .sort((a, b) => rank[checkLevel(a.status)] - rank[checkLevel(b.status)] || groups.indexOf(a.group) - groups.indexOf(b.group));
        el.querySelector('[data-k="grid"]').innerHTML = shown.length ? shown.map(c => {
          const lvl = checkLevel(c.status), [txt, cls] = corner(c);
          const hist = c.history.slice(-30), pad = Math.max(0, 30 - hist.length);
          return `<button class="ccard" data-id="${esc(c.id)}" type="button">
            <div class="chead"><i class="dot ${lvl}"></i><b>${esc(c.name)}</b><span class="lat ${cls}">${esc(txt)}</span></div>
            <div class="cdesc">${Dash.target(c) ? `<span class="ip">${esc(Dash.target(c))}</span> · ` : ''}${esc(c.description || c.group)}</div>
            <div class="strip">${hist.map(h => `<i class="${checkLevel(h.status) === 'ok' ? '' : checkLevel(h.status)}"></i>`).join('')}${'<i class="none"></i>'.repeat(pad)}</div>
          </button>`;
        }).join('') : `<div class="empty" style="grid-column:1/-1">${list.length ? 'Nada con fallos' : opts.empty}</div>`;
        if (openId) {
          const c = all(d).find(x => x.id === openId);
          if (c) Dash.sheet.update(detail(c), owner);
        }
      },
    };
    Dash.on('sheet-closed', () => { openId = null; });
    Dash.registerTab(tab);
  };
})();
