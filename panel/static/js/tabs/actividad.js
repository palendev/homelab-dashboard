/* Pestaña Actividad: cambios de estado de los servicios desde que arrancó el servidor. */
(function () {
  'use strict';
  const { esc, ago, time, STATUS } = Dash.util;

  Dash.registerTab({
    id: 'actividad', label: 'Actividad', icon: Dash.icons.activity, order: 40, title: 'Actividad reciente',

    mount(el) {
      el.innerHTML = `
        <div class="act">
          <div class="card act-side">
            <div><span class="label">Última revisión</span><span class="big" data-k="last">—</span><span class="sub" data-k="last-sub"></span></div>
            <div><div class="kv"><span>Incidentes</span><b data-k="incidents">—</b></div>
              <div class="kv"><span>Recuperaciones</span><b data-k="recovered">—</b></div></div>
            <button class="btn primary" data-action="check" type="button">${Dash.icons.refresh} Revisar ahora</button>
          </div>
          <div class="card" style="display:flex;flex-direction:column">
            <div class="card-head"><h2>Cambios de estado</h2><span class="label">desde el arranque del servidor</span></div>
            <div class="act-list scroll" data-k="list" style="flex:1;min-height:0"></div>
          </div>
        </div>`;
      el.addEventListener('click', e => {
        if (e.target.closest('[data-action="check"]')) Dash.emit('check');
        const row = e.target.closest('[data-svc]');
        if (row) Dash.go('servicios', { open: row.dataset.svc });
      });
    },

    render(d, el) {
      const k = n => el.querySelector(`[data-k="${n}"]`);
      const s = d.summary;
      k('last').textContent = s.last_check ? time(s.last_check).slice(0, 5) : '—';
      k('last-sub').textContent = s.checking ? 'Revisando ahora…' : `${ago(s.last_check)} · cada ${s.interval} s`;
      k('incidents').textContent = d.events.filter(e => e.to === 'down').length;
      k('recovered').textContent = d.events.filter(e => e.to === 'up').length;
      k('list').innerHTML = d.events.length ? d.events.map(e => `
        <button class="row" data-svc="${esc(e.id)}" type="button"><i class="dot ${e.to}"></i>
          <div class="row-main"><b>${esc(e.service)} · ${e.to === 'up' ? 'se recuperó' : e.to === 'down' ? 'dejó de responder' : 'requiere revisión'}</b>
            <small>${STATUS[e.from] || e.from} → ${STATUS[e.to] || e.to} · ${ago(e.ts)}</small></div>
          <span class="row-end">${time(e.ts)}</span></button>`).join('')
        : '<div class="empty">Sin cambios de estado. Todo estable desde el arranque.</div>';
    },
  });
})();
