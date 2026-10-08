/* Pestaña Actividad (docs/diseno/02-actividad.webp): resumen de hoy, actividad por hora, lista de
   eventos persistentes (SQLite en el servidor) y tarjetas de última copia, último cambio y última alerta resuelta. */
(function () {
  'use strict';
  const { esc, ago, time } = Dash.util;
  const I = Dash.icons;
  const SOURCE = { page: ['Página', 'paginas'], api: ['API', 'apis'], workflow: ['Workflow', 'workflows'], proxmox: ['Servidores', 'proxmox'], server: ['Servidor', 'proxmox'], accion: ['Acción', 'proxmox'], backup: ['Copia', 'proxmox'] };
  const GROUP = { page: 'paginas', api: 'apis', proxmox: 'proxmox', server: 'proxmox', accion: 'proxmox', backup: 'infra', workflow: 'infra' };
  const isSettings = e => e.source === 'accion' && e.id === 'settings';
  const ACTION = { start: 'Encendido', reboot: 'Reinicio', shutdown: 'Apagado', stop: 'Apagado forzado' };
  let filter = 'all';

  /* Píldora de estado del evento, como en el mockup. */
  function state(e) {
    if (e.source === 'accion' && e.id === 'settings') return ['', 'Informativo', I.gear];
    if (e.source === 'accion') return ['run', 'Cambio', I.alert];
    if (e.source === 'backup') return e.level === 'ok' ? ['ok', 'Completado', I.check] : e.to === 'running' ? ['run', 'En proceso', ''] : ['error', 'Crítico', I.alert];
    if (e.level === 'ok') return ['ok', 'Completado', I.check];
    if (e.level === 'error') return ['error', 'Crítico', I.alert];
    if (e.level === 'warn') return ['warn', 'Advertencia', I.alert];
    return ['', 'Informativo', I.alert];
  }
  function icon(e) {
    if (e.source === 'backup') return ['p', I.database];
    if (e.source === 'accion' && e.id === 'settings') return ['p', I.gear];
    if (e.source === 'accion') return [e.to === 'start' ? 'ok' : 'run', I.power];
    if (e.source === 'server') return [e.level === 'error' ? 'error' : e.level === 'ok' ? 'ok' : 'warn', I.server];
    if (e.source === 'api') return [e.level === 'error' ? 'error' : e.level === 'warn' ? 'warn' : 'run', e.to === 'auth' ? I.shield : I.code];
    if (e.source === 'page') return [e.level === 'error' ? 'error' : e.level === 'ok' ? 'ok' : 'warn', I.globe];
    if (e.source === 'proxmox') return [e.to === 'running' ? 'ok' : '', I.power];
    return [e.level || '', I.activity];
  }
  function title(e) {
    if (e.source === 'accion' && e.id === 'settings') return 'Ajustes actualizados';
    if (e.source === 'accion') return `${ACTION[e.to] || e.to} de ${e.service}`;
    if (e.source === 'proxmox') return `${e.service} ${e.to === 'running' ? 'encendida' : 'apagada'}`;
    if (e.source === 'backup') return e.level === 'ok' ? 'Copia de seguridad completada' : 'Copia de seguridad con error';
    if (e.to === 'up') return `${e.service} se recuperó`;
    if (e.to === 'auth') return `Token rechazado en ${e.service}`;
    if (e.to === 'down') return `${e.service} dejó de responder`;
    return e.service;
  }

  Dash.registerTab({
    id: 'actividad', label: 'Actividad', icon: I.activity, order: 70,
    badge(d) {
      const seen = Number(localStorage.getItem('homelab-activity-seen') || 0);
      const n = (d.events || []).filter(e => e.ts > seen && e.level !== 'ok').length;
      return n ? { n, level: 'error' } : null;
    },

    mount(el) {
      el.innerHTML = `<div class="activity-page">
        <section class="card activity-today">
          <div class="card-head"><h2>Hoy</h2><span data-k="today">0 eventos ›</span></div>
          <div class="activity-stats">
            <button data-f="infra" type="button"><i>${I.gear}</i><b data-k="changes">0</b><small>cambios</small></button>
            <button data-f="proxmox" type="button"><i>${I.restart}</i><b data-k="restarts">0</b><small>reinicios</small></button>
            <button data-f="all" type="button"><i>${I.alert}</i><b data-k="failures">0</b><small>caídas</small></button>
            <button data-f="infra" type="button"><i>${I.database}</i><b data-k="backups">0</b><small>backups</small></button>
          </div>
          <div class="hourly-head">Actividad por hora<span data-k="peak">0</span></div>
          <div class="hourly-chart" data-k="hours"></div>
          <div class="hour-labels"><span>00</span><span>03</span><span>06</span><span>09</span><span>12</span><span>15</span><span>18</span><span>21</span></div>
        </section>
        <section class="activity-main"><div class="activity-list scroll" data-k="list"></div></section>
        <aside class="activity-side">
          <button class="card summary" data-go="proxmox" type="button" data-k="backup"></button>
          <button class="card summary" data-go="proxmox" type="button" data-k="change"></button>
          <button class="card summary" data-go="paginas" type="button" data-k="resolved"></button>
        </aside>
      </div>`;
      const setFilter = f => { filter = f; this.render(Dash.data, el); };
      document.getElementById('heading-slot').addEventListener('click', e => {
        const chip = e.target.closest('[data-filter]');
        if (chip && Dash.current === 'actividad') setFilter(chip.dataset.filter);
      });
      el.addEventListener('click', e => {
        const f = e.target.closest('[data-f]');
        if (f) return setFilter(f.dataset.f);
        const row = e.target.closest('[data-go]');
        if (row) Dash.go(row.dataset.go, row.dataset.open ? { open: row.dataset.open } : undefined);
      });
    },

    onShow() { localStorage.setItem('homelab-activity-seen', String(Date.now() / 1000)); },

    render(d, el) {
      const k = n => el.querySelector(`[data-k="${n}"]`);
      const activity = d.activity || {}, list = activity.events || d.events || [];
      const today = list.filter(e => Date.now() / 1000 - e.ts < 86400);
      const inGroup = (e, f) => f === 'all' || GROUP[e.source] === f || (f === 'infra' && ['accion', 'backup', 'proxmox', 'workflow'].includes(e.source));

      // filtros junto al título
      const chip = (id, label, color) => `<button class="chip" data-filter="${id}" aria-pressed="${filter === id}" type="button">${color ? `<i class="cdot" style="background:${color}"></i>` : ''}<span>${label}</span><b>${list.filter(e => inGroup(e, id)).length}</b></button>`;
      Dash.setHeading('actividad', `<div class="chips">${chip('all', 'Todo')}${chip('infra', 'Infraestructura', 'var(--green)')}${chip('paginas', 'Páginas', 'var(--brand)')}${chip('apis', 'APIs', 'var(--blue)')}${chip('proxmox', 'Servidores', 'var(--amber)')}</div>`);

      k('today').textContent = `${activity.today ?? today.length} eventos ›`;
      k('changes').textContent = today.filter(e => ['accion', 'proxmox'].includes(e.source)).length;
      k('restarts').textContent = today.filter(e => e.source === 'accion' && e.to === 'reboot').length;
      k('failures').textContent = today.filter(e => e.level === 'error').length;
      k('backups').textContent = today.filter(e => e.source === 'backup').length;
      const hours = activity.hours || Array.from({ length: 24 }, (_, h) => today.filter(e => new Date(e.ts * 1000).getHours() === h).length);
      const max = Math.max(1, ...hours), now = new Date().getHours();
      k('peak').textContent = Math.max(...hours);
      k('hours').innerHTML = hours.map((n, h) => `<i class="${h === now ? 'current' : ''}" style="height:${Math.max(4, n / max * 100)}%"></i>`).join('');

      const shown = list.filter(e => inGroup(e, filter));
      // Agrupado por día: «Hoy», «Ayer» o la fecha.
      const dayLabel = ts => { const d = new Date(ts * 1000), t = new Date(), y = new Date(t - 86400000);
        return d.toDateString() === t.toDateString() ? 'Hoy' : d.toDateString() === y.toDateString() ? 'Ayer'
          : d.toLocaleDateString('es-DO', { weekday: 'long', day: 'numeric', month: 'long' }); };
      let lastDay = '';
      k('list').innerHTML = shown.length ? shown.map(e => {
        const dl = dayLabel(e.ts), head = dl !== lastDay ? `<div class="day-head">${dl}</div>` : '';
        lastDay = dl;
        const tab = isSettings(e) ? 'ajustes' : (SOURCE[e.source] || ['', 'inicio'])[1];
        const [cls, label, svg] = state(e), [icls, isvg] = icon(e);
        const open = ['page', 'api'].includes(e.source) ? e.id : '';
        const detailText = e.detail || `${SOURCE[e.source]?.[0] || 'Evento'} · ${e.from || ''} → ${e.to || ''}`;
        return `${head}<button class="activity-row" data-go="${tab}" data-open="${esc(open)}" type="button">
          <i class="activity-icon ${icls}">${isvg}</i>
          <span class="event-time"><b>${time(e.ts)}</b><small>${ago(e.ts)}</small></span>
          <span class="event-copy"><b>${esc(title(e))}</b><small>${esc(detailText)}</small></span>
          <span class="event-state ${cls}">${svg || '<i class="dot run" style="animation:none;background:none;border:2px solid currentColor"></i>'}${label}</span>
          <span class="event-chevron">›</span></button>`;
      }).join('') : '<div class="empty">Sin eventos para este filtro</div>';

      const backup = d.integrations.proxmox?.data?.latest_backup;
      const day = ts => { const dd = new Date(ts * 1000), t = new Date(); return dd.toDateString() === t.toDateString() ? `Hoy, ${time(ts)}` : `${dd.toLocaleDateString('es-DO', { day: '2-digit', month: 'short' })}, ${time(ts)}`; };
      k('backup').innerHTML = `<i>${I.database}</i><span>Última copia</span><em>›</em>
        <b>${backup?.starttime ? day(backup.starttime) : 'Sin copias'}</b><small>${backup ? `vzdump · ${esc(backup.node || '')}` : 'Tareas vzdump de Proxmox'}</small>
        <span class="event-state ${backup?.status === 'OK' ? 'ok' : backup?.status === 'running' ? 'run' : backup ? 'error' : ''}">${backup?.status === 'OK' ? I.check + ' Completada' : backup?.status === 'running' ? 'En proceso' : backup ? 'Con error' : 'Sin datos'}</span>`;
      const change = list.find(e => ['accion', 'proxmox'].includes(e.source) && !isSettings(e));
      k('change').innerHTML = `<i>${I.server}</i><span>Último cambio</span><em>›</em>
        <b>${change ? day(change.ts) : 'Sin cambios'}</b><small>${change ? esc(title(change)) : 'Arranques, paradas y acciones'}</small>
        <span class="event-state run">${change ? 'Aplicado' : 'Informativo'}</span>`;
      const resolved = list.find(e => e.level === 'ok' && e.to === 'up');
      k('resolved').innerHTML = `<i>${I.alert}</i><span>Última alerta resuelta</span><em>›</em>
        <b>${resolved ? day(resolved.ts) : 'Ninguna'}</b><small>${resolved ? esc(resolved.service) : 'Aparece al recuperarse un servicio'}</small>
        <span class="event-state ${resolved ? 'ok' : ''}">${resolved ? I.check + ' Resuelta' : 'Informativo'}</span>`;
    },
  });
})();
