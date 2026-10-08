/* Pestaña Actividad: cambios de estado de páginas, APIs, workflows y Proxmox desde el arranque. */
(function () {
  'use strict';
  const { esc, ago, time } = Dash.util;
  const SOURCE = { page: ['Página', 'paginas'], api: ['API', 'apis'], workflow: ['Workflow', 'workflows'], proxmox: ['Proxmox', 'proxmox'] };

  Dash.registerTab({
    id: 'actividad', label: 'Actividad', icon: Dash.icons.activity, order: 70, title: 'Actividad reciente',

    mount(el) {
      el.innerHTML = `
        <div class="act">
          <div class="card act-side">
            <div><span class="label">Última revisión</span><span class="big" data-k="last">—</span><span class="sub" data-k="last-sub"></span></div>
            <div><div class="kv"><span>Caídas / fallos</span><b data-k="bad">—</b></div>
              <div class="kv"><span>Recuperaciones</span><b data-k="good">—</b></div></div>
            <button class="btn primary" data-action="check" type="button">${Dash.icons.refresh} Revisar todo</button>
          </div>
          <div class="card" style="display:flex;flex-direction:column">
            <div class="card-head"><h2>Cambios de estado</h2><span class="label">desde el arranque del panel</span></div>
            <div class="act-list scroll" data-k="list" style="flex:1;min-height:0"></div>
          </div>
        </div>`;
      el.addEventListener('click', e => {
        if (e.target.closest('[data-action="check"]')) Dash.emit('check');
        const row = e.target.closest('[data-go]');
        if (row) Dash.go(row.dataset.go, row.dataset.open ? { open: row.dataset.open } : undefined);
      });
    },

    render(d, el) {
      const k = n => el.querySelector(`[data-k="${n}"]`);
      const s = d.summary;
      k('last').textContent = s.last_check ? time(s.last_check) : '—';
      k('last-sub').textContent = s.checking ? 'Revisando ahora…' : `${ago(s.last_check)} · cada ${s.interval} s`;
      k('bad').textContent = d.events.filter(e => e.level === 'error').length;
      k('good').textContent = d.events.filter(e => e.level === 'ok').length;
      k('list').innerHTML = d.events.length ? d.events.map(e => {
        const [label, tab] = SOURCE[e.source] || [e.source, 'inicio'];
        const open = ['page', 'api', 'workflow'].includes(e.source) ? e.id : '';
        return `<button class="row" data-go="${tab}" data-open="${esc(open)}" type="button"><i class="dot ${e.level}"></i>
          <div class="row-main"><b>${esc(e.service)}</b><small>${label} · ${esc(e.from)} → ${esc(e.to)}${e.detail ? ' · ' + esc(e.detail) : ''}</small></div>
          <span class="row-end">${time(e.ts)}<br>${ago(e.ts)}</span></button>`;
      }).join('') : '<div class="empty">Sin cambios de estado. Todo estable desde el arranque.</div>';
    },
  });
})();
