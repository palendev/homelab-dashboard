/* Actividad persistente: eventos del sistema local y tareas de backup de Proxmox. */
(function () {
  'use strict';
  const { esc, ago, time } = Dash.util;
  const SOURCE = { page: ['Página', 'paginas'], api: ['API', 'apis'], workflow: ['Workflow', 'workflows'], proxmox: ['Proxmox', 'proxmox'], accion: ['Acción', 'proxmox'], backup: ['Backup', 'proxmox'] };
  const KIND = { page: 'paginas', api: 'apis', workflow: 'workflows', proxmox: 'infra', accion: 'infra', backup: 'infra' };
  const LABEL = { up: 'COMPLETADO', running: 'EN PROCESO', OK: 'COMPLETADO', error: 'CRÍTICO', warn: 'ADVERTENCIA', accion: 'CAMBIO', backup: 'COPIA' };
  let filter = 'all';

  Dash.registerTab({
    id: 'actividad', label: 'Actividad', icon: Dash.icons.activity, order: 70, title: 'Actividad',
    mount(el) {
      el.innerHTML = `<div class="activity-page">
        <section class="activity-left"><div class="card activity-today"><div class="card-head"><h2>Hoy</h2><span data-k="today-count" class="label">0 eventos</span></div>
          <div class="activity-stats"><button data-filter="infra"><i>${Dash.icons.refresh}</i><b data-k="changes">0</b><small>cambios</small></button><button data-filter="infra"><i>${Dash.icons.power}</i><b data-k="restarts">0</b><small>reinicios</small></button>
            <button data-filter="apis"><i>${Dash.icons.alert}</i><b data-k="failures">0</b><small>caídas</small></button><button data-filter="infra"><i>${Dash.icons.database}</i><b data-k="backups">0</b><small>backups</small></button></div>
          <div class="hourly-head"><b>Actividad por hora</b><span data-k="hour-total">0</span></div><div class="hourly-chart" data-k="hours"></div><div class="hour-labels"><span>00</span><span>03</span><span>06</span><span>09</span><span>12</span><span>15</span><span>18</span><span>21</span></div>
        </div></section>
        <section class="activity-main"><div class="chips activity-filters" data-k="filters"></div><div class="activity-list scroll" data-k="list"></div></section>
        <aside class="activity-side"><div class="card activity-summary" data-k="backup"></div><div class="card activity-summary" data-k="deploy"></div><div class="card activity-summary" data-k="resolved"></div></aside>
      </div>`;
      el.addEventListener('click', e => {
        const chip = e.target.closest('[data-filter]');
        if (chip) { filter = chip.dataset.filter; return this.render(Dash.data, el); }
        const row = e.target.closest('[data-go]');
        if (row) Dash.go(row.dataset.go, row.dataset.open ? { open: row.dataset.open } : undefined);
      });
    },
    render(d, el) {
      const activity = d.activity || {}, list = activity.events || d.events || [];
      const today = list.filter(e => Date.now() / 1000 - e.ts < 86400);
      const prox = d.integrations.proxmox?.data || {}, latest = prox.latest_backup;
      const byFilter = e => filter === 'all' || KIND[e.source] === filter || (filter === 'infra' && ['accion','proxmox','backup'].includes(e.source));
      el.querySelector('[data-k="today-count"]').textContent = `${activity.today ?? today.length} eventos`;
      el.querySelector('[data-k="changes"]').textContent = (activity.by_source?.page || 0) + (activity.by_source?.api || 0) + (activity.by_source?.proxmox || 0) + (activity.by_source?.accion || 0);
      el.querySelector('[data-k="restarts"]').textContent = today.filter(e => e.source === 'accion' && /reboot|start|shutdown|stop/i.test(e.to || '')).length;
      el.querySelector('[data-k="failures"]').textContent = today.filter(e => e.level === 'error').length;
      el.querySelector('[data-k="backups"]').textContent = today.filter(e => e.source === 'backup').length;
      const hours = activity.hours || Array(24).fill(0), max = Math.max(1, ...hours), activeHour = new Date().getHours();
      el.querySelector('[data-k="hour-total"]').textContent = String(Math.max(...hours));
      el.querySelector('[data-k="hours"]').innerHTML = hours.map((n, h) => `<i title="${String(h).padStart(2,'0')}:00 · ${n}" class="${h === activeHour ? 'current' : ''}" style="height:${Math.max(4, n / max * 100)}%"></i>`).join('');
      const filters = [['all','Todo',list.length],['infra','Infraestructura',list.filter(e=>['accion','proxmox','backup'].includes(e.source)).length],['paginas','Páginas',list.filter(e=>e.source==='page').length],['apis','APIs',list.filter(e=>e.source==='api').length],['proxmox','Proxmox',list.filter(e=>e.source==='proxmox'||e.source==='accion'||e.source==='backup').length]];
      el.querySelector('[data-k="filters"]').innerHTML = filters.map(([id,label,n]) => `<button class="chip" data-filter="${id}" aria-pressed="${filter===id}" type="button">${label}<b>${n}</b></button>`).join('');
      const shown = list.filter(byFilter);
      el.querySelector('[data-k="list"]').innerHTML = shown.length ? shown.map(e => {
        const [label, tab] = SOURCE[e.source] || [e.source || 'Evento', 'inicio'];
        const isAction = e.source === 'accion', status = isAction ? 'CAMBIO' : LABEL[e.to] || LABEL[e.level] || 'INFORMATIVO';
        const open = ['page','api','workflow'].includes(e.source) ? e.id : '';
        return `<button class="activity-row" data-go="${tab}" data-open="${esc(open)}" type="button"><i class="activity-icon ${e.level}">${e.source === 'backup' ? Dash.icons.database : isAction ? Dash.icons.power : Dash.icons.activity}</i><span class="event-time"><b>${time(e.ts)}</b><small>${ago(e.ts)}</small></span><span class="event-copy"><b>${esc(e.service || label)}</b><small>${label} · ${esc(e.detail || `${e.from || ''} → ${e.to || ''}`)}</small></span><span class="event-state ${e.level}">${status}</span><span class="event-chevron">›</span></button>`;
      }).join('') : '<div class="empty">Sin eventos para este filtro</div>';
      el.querySelector('[data-k="backup"]').innerHTML = `<header>${Dash.icons.database}<span>Última copia</span></header><b>${latest?.starttime ? time(latest.starttime) : 'Sin copias registradas'}</b><small>${latest ? `${esc(latest.node)} · ${esc(latest.status || 'desconocido')}` : 'Tareas vzdump de los dos nodos'}</small><span class="event-state ${latest?.status === 'OK' ? 'ok' : latest?.status === 'running' ? 'run' : 'warn'}">${latest ? esc(LABEL[latest.status] || latest.status) : 'SIN DATOS'}</span>`;
      const deployment = list.find(e => e.source === 'accion' && e.id !== 'settings');
      el.querySelector('[data-k="deploy"]').innerHTML = `<header>${Dash.icons.server}<span>Último cambio de infraestructura</span></header><b>${deployment ? esc(deployment.service) : 'Sin cambios registrados'}</b><small>${deployment ? `${ago(deployment.ts)} · ${esc(deployment.detail || deployment.to || '')}` : 'Arranques, paradas y acciones locales'}</small><span class="event-state run">${deployment ? 'CAMBIO' : 'INFORMATIVO'}</span>`;
      const resolved = list.find(e => e.level === 'ok' && e.to === 'up');
      el.querySelector('[data-k="resolved"]').innerHTML = `<header>${Dash.icons.check}<span>Última alerta resuelta</span></header><b>${resolved ? esc(resolved.service) : 'Sin alertas resueltas'}</b><small>${resolved ? `${ago(resolved.ts)} · servicio recuperado` : 'Se mostrará al recuperarse un servicio'}</small><span class="event-state ${resolved ? 'ok' : ''}">${resolved ? 'RESUELTA' : 'INFORMATIVO'}</span>`;
    },
  });
})();
