/* Pestaña Actividad (docs/diseno/02-actividad.webp): resumen de hoy, actividad por hora, lista de
   eventos persistentes (SQLite en el servidor) y tarjetas de última copia, último cambio y última alerta resuelta. */
(function () {
  'use strict';
  const { esc, ago, time } = Dash.util;
  const I = Dash.icons;
  const SOURCE = { page: ['Página', 'paginas'], api: ['API', 'apis'], net: ['Red', 'red'], workflow: ['Workflow', 'workflows'], proxmox: ['Servidores', 'proxmox'], server: ['Servidor', 'proxmox'], accion: ['Acción', 'proxmox'], backup: ['Copia', 'proxmox'] };
  const GROUP = { page: 'paginas', api: 'apis', net: 'red', proxmox: 'proxmox', server: 'proxmox', accion: 'proxmox', backup: 'infra', workflow: 'infra' };
  const isFailure = e => e.level === 'error' || ['down', 'failure', 'failed'].includes(String(e.to || '').toLowerCase());
  const isSettings = e => e.source === 'accion' && (e.id === 'settings' || e.id === 'events');
  const ACTION = { start: 'Encendido', reboot: 'Reinicio', shutdown: 'Apagado', stop: 'Apagado forzado', on: 'Encendido', off: 'Apagado', activar: 'Activación' };
  let filter = 'all';
  let visibleEvents = [];

  /* ---------- borrar registros (T-56) ----------
     Todo, lo que deja ver el filtro actual o un registro suelto. Pide el PIN del panel (misma sesión de
     5 min que los botones de encendido) y el servidor deja constancia cuando se borra más de uno. */
  const FILTER_LABEL = { all: 'Todo', failures: 'Caídas', infra: 'Infraestructura', paginas: 'Páginas', apis: 'APIs', red: 'Red', proxmox: 'Servidores' };
  const CLEAR = 'activity-clear';
  let clearing = null, pin = '', token = '', expiry = 0;
  const unlocked = () => Date.now() < expiry && !!token;
  const needsPin = () => Dash.settings.requestPin !== false;
  const pad = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '⌫', '0', 'C'];   // ⌫ y no «Borrar»: aquí «Borrar» es la acción

  function clearSheet(msg = '') {
    const askPin = needsPin() && !unlocked(), c = clearing;
    const what = c.event ? `«${title(c.event)}» · ${time(c.event.ts)}`
      : c.filter === 'all' ? `Todo el historial de Actividad (en pantalla ves ${c.count}; también se van los más antiguos).`
        : `Todos los registros de «${FILTER_LABEL[c.filter]}» del historial (en pantalla ves ${c.count}; también se van los más antiguos).`;
    return `<div class="confirm">
      <div>
        <div class="label">Actividad · borrar</div>
        <h2>${c.event ? 'Borrar este registro' : 'Borrar registros'}</h2>
        <p>${esc(what)}</p>
        <p>${c.event ? 'Desaparece del historial del panel.' : 'Desaparecen del historial y quedará una línea diciendo cuántos se borraron.'} No se puede deshacer.</p>
        ${!c.event && c.filter !== 'all' ? `<p><button class="btn" data-clear-all type="button">Mejor borrar todo el historial</button></p>` : ''}
        ${askPin ? `<p>Introduce el PIN del panel.</p><div class="pin-display">${Array.from({ length: Math.max(4, pin.length) }, (_, i) => `<i class="${i < pin.length ? 'on' : ''}"></i>`).join('')}</div>` : ''}
        ${msg ? `<p class="err">${esc(msg)}</p>` : ''}
      </div>
      ${askPin ? `<div class="pin-pad">${pad.map(k => `<button class="pin-key ${/\d/.test(k) ? '' : 'fn'}" data-pin="${k}" type="button">${k}</button>`).join('')}</div>` : '<div></div>'}
      <div class="actions">
        <button class="btn" data-clear-cancel type="button">Cancelar</button>
        <button class="btn danger" data-clear-run type="button">${I.trash || ''}${c.event ? 'Borrar registro' : c.filter === 'all' ? 'Borrar todo' : `Borrar «${FILTER_LABEL[c.filter]}»`}</button>
      </div></div>`;
  }
  function askClear(opts) {
    clearing = opts; pin = '';
    Dash.sheet.open(clearSheet(), CLEAR);
  }
  async function runClear() {
    const c = clearing;
    try {
      if (!unlocked()) {
        if (needsPin() && pin.length < 4) return Dash.sheet.update(clearSheet('El PIN tiene al menos 4 dígitos'), CLEAR);
        const r = await Dash.api.post('/api/unlock', needsPin() ? { pin } : {});
        token = r.token; expiry = Date.now() + (r.expires_in || 300) * 1000; pin = '';
        Dash.emit('panel-actions');
      }
      const payload = c.event ? { event: { ts: c.event.ts, source: c.event.source, id: c.event.id || '' } } : { filter: c.filter };
      const r = await Dash.api.post('/api/action', { token, kind: 'events.clear', ...payload });
      Dash.sheet.close();
      Dash.toast(r.removed ? `Listo: ${r.removed} ${r.removed === 1 ? 'registro borrado' : 'registros borrados'}` : 'No había nada que borrar', 'ok');
      if (!c.event) filter = 'all';
      Dash.emit('refresh');
    } catch (err) {
      pin = '';
      if (/PIN|Desbloquea/i.test(err.message)) { token = ''; expiry = 0; }
      Dash.sheet.update(clearSheet(err.message), CLEAR);
    }
  }

  function eventContext(e, d) {
    const check = (d.checks || []).find(c => c.id === e.id);
    if (check) {
      const destination = check.host || check.ip || check.url || 'destino sin configurar';
      const response = check.code != null ? `HTTP ${check.code}` : check.status === 'up' ? 'TCP conectado' : 'sin respuesta';
      return [`Destino ${destination}`, `ahora ${Dash.util.checkText(check.status)}`, response,
        check.latency != null ? `${check.latency} ms` : '', check.detail || ''].filter(Boolean).join(' · ');
    }
    const pve = d.integrations?.proxmox?.data || {};
    if (['proxmox', 'accion'].includes(e.source)) {
      const match = /^([^/]+)\/(\d+)$/.exec(e.id || '');
      const g = match && (pve.guests || []).find(x => x.node === match[1] && Number(x.vmid) === Number(match[2]));
      if (g) return [`Nodo ${g.node}`, `${g.type === 'lxc' ? 'LXC' : 'VM'} ${g.vmid}`, g.status === 'running' ? 'encendida' : 'apagada', ...(g.ips || [])].join(' · ');
    }
    if (e.source === 'workflow') {
      const [repo, runId] = (e.id || '').split('#');
      const wf = (d.integrations?.github?.data?.repos || []).find(r => r.repo === repo)?.workflows?.find(x => String(x.id) === runId);
      if (wf) return [wf.name, `rama ${wf.branch || '—'}`, `resultado ${wf.conclusion || wf.status}`, wf.actor || ''].filter(Boolean).join(' · ');
    }
    if (e.source === 'backup') {
      const b = (pve.backups || []).find(x => x.upid === e.id);
      if (b) return [`Nodo ${b.node}`, b.type || 'vzdump', `estado ${b.status}`, b.user || ''].filter(Boolean).join(' · ');
    }
    return '';
  }

  function details(e, d, taskLog = null) {
    const source = SOURCE[e.source]?.[0] || 'Evento';
    const check = ['page', 'api', 'server', 'net'].includes(e.source) ? (d.checks || []).find(c => c.id === e.id) : null;
    const pve = d.integrations?.proxmox?.data || {};
    const guestMatch = ['proxmox', 'accion'].includes(e.source) && /^([^/]+)\/(\d+)$/.exec(e.id || '');
    const guest = guestMatch && (pve.guests || []).find(g => g.node === guestMatch[1] && Number(g.vmid) === Number(guestMatch[2]));
    const workflowMatch = e.source === 'workflow' && (e.id || '').split('#');
    const workflow = workflowMatch && (d.integrations?.github?.data?.repos || []).find(r => r.repo === workflowMatch[0])?.workflows?.find(w => String(w.id) === workflowMatch[1]);
    const backup = e.source === 'backup' ? (pve.backups || []).find(b => b.upid === e.id)
      || (pve.latest_backup?.upid === e.id ? pve.latest_backup : null) : null;
    const titleText = title(e);
    const date = new Date(e.ts * 1000).toLocaleString('es-DO', { dateStyle: 'full', timeStyle: 'medium' });
    const status = e.to === 'up' || e.to === 'running' || e.to === 'OK' || e.level === 'ok'
      ? 'Correcto' : e.to === 'down' || e.level === 'error' ? 'Falló' : e.to === 'auth' ? 'Sin permiso' : e.to || 'Informativo';
    const kv = (label, value) => `<div><span class="label">${label}</span><b>${esc(value ?? '—')}</b></div>`;
    const fields = [kv('Hora', date), kv('Estado', status), kv('Tipo', source), kv('Servicio', e.service)];
    if (e.from || e.to) fields.push(kv('Transición', `${e.from || '—'} → ${e.to || '—'}`));
    if (backup) {
      fields.push(kv('Nodo Proxmox', backup.node));
      fields.push(kv('Tarea', backup.type || 'vzdump'));
      fields.push(kv('Iniciada', backup.starttime ? new Date(backup.starttime * 1000).toLocaleString('es-DO') : '—'));
      fields.push(kv('Terminada', backup.endtime ? new Date(backup.endtime * 1000).toLocaleString('es-DO') : backup.status === 'running' ? 'En curso' : '—'));
      fields.push(kv('Usuario', backup.user || '—'));
      fields.push(kv('Resultado', backup.status || e.to));
    } else if (check) {
      fields.push(kv('Destino comprobado', check.host || check.url || '—'));
      if (check.ip) fields.push(kv('Destino LAN', check.ip));
      fields.push(kv('Tipo de prueba', check.kind === 'server' || check.kind === 'net' ? 'TCP' : 'HTTP'));
      fields.push(kv('Estado actual', Dash.util.checkText(check.status)));
      fields.push(kv('Última latencia', check.latency == null ? '—' : `${check.latency} ms`));
      fields.push(kv(check.kind === 'server' || check.kind === 'net' ? 'Respuesta TCP' : 'Respuesta HTTP', check.code == null ? (check.status === 'up' ? 'Conectado' : 'Sin respuesta') : check.code));
      fields.push(kv('Umbral de latencia', `${check.slow_ms || 500} ms`));
      fields.push(kv('Último resultado', check.detail || (check.status === 'up' ? 'Respuesta válida' : 'Sin detalle de respuesta')));
    } else if (guest) {
      fields.push(kv('Nodo Proxmox', guest.node));
      fields.push(kv('Equipo', `${guest.type === 'lxc' ? 'LXC' : 'VM'} ${guest.vmid} · ${guest.name || ''}`));
      fields.push(kv('Estado actual', guest.status));
      fields.push(kv('Dirección IP', (guest.ips || []).join(', ') || 'No detectada'));
    } else if (workflow) {
      fields.push(kv('Repositorio', workflowMatch[0]));
      fields.push(kv('Workflow', workflow.name));
      fields.push(kv('Rama', workflow.branch || '—'));
      fields.push(kv('Resultado', workflow.conclusion || workflow.status));
      fields.push(kv('Actor', workflow.actor || '—'));
      fields.push(kv('Evento', workflow.event || '—'));
    }
    if (e.id && (e.source === 'backup' || e.source === 'accion' || e.source === 'proxmox')) fields.push(kv('Referencia', e.id));
    const targetTab = e.source === 'accion' && e.id === 'events' ? null : isSettings(e) ? 'ajustes' : (SOURCE[e.source] || ['', 'inicio'])[1];
    const action = targetTab && targetTab !== 'inicio'
      ? `<button class="btn" data-activity-nav="${targetTab}" data-open="${esc(check?.id || '')}" type="button">Abrir ${targetTab === 'ajustes' ? 'Ajustes' : targetTab === 'proxmox' ? 'Servidores' : targetTab}</button>` : '';
    const log = backup ? `<section class="task-log-wrap"><div class="label">Registro de la tarea · Proxmox</div>
      ${taskLog === null ? '<p class="sub">Cargando el registro de Proxmox…</p>' : taskLog.error ? `<p class="sub">${esc(taskLog.error)}</p>`
        : taskLog.lines?.length ? `<pre class="task-log">${taskLog.lines.map(esc).join('\n')}</pre>` : '<p class="sub">Proxmox no devolvió líneas de registro para esta tarea.</p>'}</section>` : '';
    return `<div class="label">Detalle de actividad · ${esc(source)}</div><h2>${esc(titleText)}</h2>
      <div class="sheet-grid activity-detail-grid">${fields.join('')}</div>
      <div class="activity-detail-note">${esc(e.detail || 'El evento se guardó en el historial local del panel.')}</div>${log}
      <div class="actions">${action}<button class="btn danger" data-activity-delete type="button">Borrar registro</button><button class="btn" data-activity-close type="button">Cerrar</button></div>`;
  }

  let openedEvent = null;
  function openEvent(e, d) {
    if (!e) return;
    openedEvent = e;
    const owner = 'activity-detail';
    Dash.sheet.open(details(e, d, e.source === 'backup' ? null : undefined), owner);
    if (e.source !== 'backup') return;
    const task = (d.integrations?.proxmox?.data?.backups || []).find(x => x.upid === e.id);
    if (!task?.node || !task?.upid) {
      return Dash.sheet.update(details(e, d, { error: 'Esta tarea ya no aparece en el sondeo actual de Proxmox; el panel solo consulta logs de tareas vigentes.' }), owner);
    }
    const query = new URLSearchParams({ node: task.node, upid: task.upid });
    fetch(`/api/proxmox/task-log?${query}`, { headers: { 'X-Panel': '1' } }).then(async response => {
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || `HTTP ${response.status}`);
      if (Dash.sheet.owner === owner) Dash.sheet.update(details(e, d, { lines: result.lines || [] }), owner);
    }).catch(error => {
      if (Dash.sheet.owner === owner) Dash.sheet.update(details(e, d, { error: `No se pudo cargar el registro: ${error.message}` }), owner);
    });
  }

  /* Píldora de estado del evento, como en el mockup. */
  function state(e) {
    if (e.source === 'accion' && e.id === 'settings') return ['', 'Informativo', I.gear];
    if (e.source === 'accion' && e.id === 'events') return ['', 'Informativo', I.trash];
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
    if (e.source === 'accion' && e.id === 'events') return ['p', I.trash];
    if (e.source === 'accion') return [e.to === 'start' ? 'ok' : 'run', I.power];
    if (e.source === 'server') return [e.level === 'error' ? 'error' : e.level === 'ok' ? 'ok' : 'warn', I.server];
    if (e.source === 'api') return [e.level === 'error' ? 'error' : e.level === 'warn' ? 'warn' : 'run', e.to === 'auth' ? I.shield : I.code];
    if (e.source === 'page') return [e.level === 'error' ? 'error' : e.level === 'ok' ? 'ok' : 'warn', I.globe];
    if (e.source === 'proxmox') return [e.to === 'running' ? 'ok' : '', I.power];
    return [e.level || '', I.activity];
  }
  function title(e) {
    if (e.source === 'accion' && e.id === 'settings') return 'Ajustes actualizados';
    if (e.source === 'accion' && e.id === 'events') return `Registros borrados · ${e.from || ''}`;
    if (e.source === 'accion') return `${ACTION[e.to] || e.to} de ${e.service}`;
    if (e.source === 'proxmox') return `${e.service} ${e.to === 'running' ? 'encendida' : 'apagada'}`;
    if (e.source === 'backup') return e.level === 'ok' ? 'Copia de seguridad completada' : 'Copia de seguridad con error';
    if (e.source === 'workflow' && ['failure', 'timed_out', 'startup_failure'].includes(e.to)) return `${e.service} · ejecución fallida`;
    if (e.source === 'workflow' && e.to === 'cancelled') return `${e.service} · ejecución cancelada`;
    if (e.to === 'up') return `${e.service} se recuperó`;
    if (e.to === 'auth') return `Token rechazado en ${e.service}`;
    if (e.to === 'down') return `${e.service} dejó de responder`;
    if (e.to === 'degraded') return `${e.service} · respuesta lenta`;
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
            <button data-f="failures" type="button" aria-pressed="false"><i>${I.alert}</i><b data-k="failures">0</b><small>caídas</small></button>
            <button data-f="infra" type="button"><i>${I.database}</i><b data-k="backups">0</b><small>backups</small></button>
          </div>
          <div class="hourly-head">Actividad por hora<span data-k="peak">0</span></div>
          <div class="hourly-chart" data-k="hours"></div>
          <div class="hour-labels"><span>00</span><span>03</span><span>06</span><span>09</span><span>12</span><span>15</span><span>18</span><span>21</span></div>
        </section>
        <section class="activity-main"><div class="activity-list scroll" data-k="list"></div></section>
        <aside class="activity-side">
          <button class="card summary" data-detail="backup" type="button" data-k="backup"></button>
          <button class="card summary" data-detail="change" type="button" data-k="change"></button>
          <button class="card summary" data-detail="resolved" type="button" data-k="resolved"></button>
        </aside>
      </div>`;
      const setFilter = f => { filter = f; this.render(Dash.data, el); };
      document.getElementById('heading-slot').addEventListener('click', e => {
        if (Dash.current !== 'actividad') return;
        const chip = e.target.closest('[data-filter]');
        if (chip) return setFilter(chip.dataset.filter);
        if (e.target.closest('[data-clear]')) {
          const list = Dash.data?.activity?.events || Dash.data?.events || [];
          return askClear({ filter, count: visibleEvents.length, total: list.length });
        }
      });
      el.addEventListener('click', e => {
        const f = e.target.closest('[data-f]');
        if (f) return setFilter(f.dataset.f);
        const row = e.target.closest('[data-event-index]');
        if (row) return openEvent(visibleEvents[Number(row.dataset.eventIndex)], Dash.data);
        const card = e.target.closest('[data-detail]');
        if (card) {
          const data = Dash.data || {}, activity = data.activity || {}, events = activity.events || data.events || [];
          const backup = data.integrations?.proxmox?.data?.latest_backup;
          const event = card.dataset.detail === 'backup'
            ? events.find(x => x.source === 'backup' && x.id === backup?.upid) || (backup && { ts: backup.starttime || Date.now() / 1000,
              source: 'backup', id: backup.upid, service: 'Copia de seguridad Proxmox', from: backup.status === 'running' ? 'En curso' : 'Completada',
              to: backup.status || 'unknown', level: backup.status === 'OK' ? 'ok' : backup.status === 'running' ? 'info' : 'error', detail: `Nodo ${backup.node}` })
            : card.dataset.detail === 'change' ? events.find(x => ['accion', 'proxmox'].includes(x.source) && !isSettings(x))
              : events.find(x => x.level === 'ok' && x.to === 'up');
          return openEvent(event, data);
        }
      });
      document.addEventListener('click', e => {
        if (Dash.sheet.owner === CLEAR) {
          const k = e.target.closest('[data-pin]')?.dataset.pin;
          if (k) { pin = k === 'C' ? '' : k === '⌫' ? pin.slice(0, -1) : (pin + k).slice(0, 8); return Dash.sheet.update(clearSheet(), CLEAR); }
          if (e.target.closest('[data-clear-cancel]')) return Dash.sheet.close();
          if (e.target.closest('[data-clear-all]')) { clearing = { filter: 'all', count: clearing.total, total: clearing.total }; return Dash.sheet.update(clearSheet(), CLEAR); }
          if (e.target.closest('[data-clear-run]')) return runClear();
          return;
        }
        if (Dash.sheet.owner !== 'activity-detail') return;
        if (e.target.closest('[data-activity-delete]') && openedEvent) {
          const total = (Dash.data?.activity?.events || Dash.data?.events || []).length;
          return askClear({ event: openedEvent, count: 1, total });
        }
        if (e.target.closest('[data-activity-close]')) return Dash.sheet.close();
        const nav = e.target.closest('[data-activity-nav]');
        if (nav) { Dash.sheet.close(); Dash.go(nav.dataset.activityNav, nav.dataset.open ? { open: nav.dataset.open } : undefined); }
      });
    },

    onShow() { localStorage.setItem('homelab-activity-seen', String(Date.now() / 1000)); },

    render(d, el) {
      const k = n => el.querySelector(`[data-k="${n}"]`);
      const activity = d.activity || {}, list = activity.events || d.events || [];
      const today = list.filter(e => Date.now() / 1000 - e.ts < 86400);
      const inGroup = (e, f) => f === 'all' || (f === 'failures' ? isFailure(e) : GROUP[e.source] === f || (f === 'infra' && ['accion', 'backup', 'proxmox', 'workflow'].includes(e.source)));

      // filtros junto al título
      const chip = (id, label, color) => `<button class="chip" data-filter="${id}" aria-pressed="${filter === id}" type="button">${color ? `<i class="cdot" style="background:${color}"></i>` : ''}<span>${label}</span><b>${list.filter(e => inGroup(e, id)).length}</b></button>`;
      Dash.setHeading('actividad', `<div class="chips">${chip('all', 'Todo')}${chip('failures', 'Caídas', 'var(--red)')}${chip('infra', 'Infraestructura', 'var(--green)')}${chip('paginas', 'Páginas', 'var(--brand)')}${chip('apis', 'APIs', 'var(--blue)')}${chip('red', 'Red', 'var(--amber)')}${chip('proxmox', 'Servidores', 'var(--amber)')}<button class="chip chip-clear" data-clear type="button" aria-label="Borrar registros">${I.trash || ''}<span>Borrar</span></button></div>`);

      k('today').textContent = `${activity.today ?? today.length} eventos ›`;
      k('changes').textContent = today.filter(e => ['accion', 'proxmox'].includes(e.source)).length;
      k('restarts').textContent = today.filter(e => e.source === 'accion' && e.to === 'reboot').length;
      k('failures').textContent = today.filter(isFailure).length;
      el.querySelector('[data-f="failures"]')?.setAttribute('aria-pressed', String(filter === 'failures'));
      k('backups').textContent = today.filter(e => e.source === 'backup').length;
      const hours = activity.hours || Array.from({ length: 24 }, (_, h) => today.filter(e => new Date(e.ts * 1000).getHours() === h).length);
      const max = Math.max(1, ...hours), now = new Date().getHours();
      k('peak').textContent = Math.max(...hours);
      k('hours').innerHTML = hours.map((n, h) => `<i class="${h === now ? 'current' : ''}" style="height:${Math.max(4, n / max * 100)}%"></i>`).join('');

      const shown = list.filter(e => inGroup(e, filter));
      visibleEvents = shown;
      // Agrupado por día: «Hoy», «Ayer» o la fecha.
      const dayLabel = ts => { const d = new Date(ts * 1000), t = new Date(), y = new Date(t - 86400000);
        return d.toDateString() === t.toDateString() ? 'Hoy' : d.toDateString() === y.toDateString() ? 'Ayer'
          : d.toLocaleDateString('es-DO', { weekday: 'long', day: 'numeric', month: 'long' }); };
      let lastDay = '';
      k('list').innerHTML = shown.length ? shown.map(e => {
        const dl = dayLabel(e.ts), head = dl !== lastDay ? `<div class="day-head">${dl}</div>` : '';
        lastDay = dl;
        const [cls, label, svg] = state(e), [icls, isvg] = icon(e);
        const context = eventContext(e, d);
        const detailText = [e.detail, context].filter((v, i, a) => v && a.indexOf(v) === i).join(' · ')
          || `${SOURCE[e.source]?.[0] || 'Evento'} · ${e.from || '—'} → ${e.to || '—'}`;
        return `${head}<button class="activity-row" data-event-index="${shown.indexOf(e)}" type="button">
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
