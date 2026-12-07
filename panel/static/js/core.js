/* Núcleo compartido: registro de pestañas, utilidades, iconos, ajustes, API, hoja de detalle
   y el agregador de problemas (Dash.issues) que usan Inicio, la píldora de estado y los badges.
   Cada pestaña vive en js/tabs/<id>.js y se registra con Dash.registerTab({...}).
   Ver WORKSHEET.md → "Cómo añadir una pestaña". */
(function () {
  'use strict';

  const tabs = [];
  const listeners = {};

  const Dash = {
    tabs,
    data: null,          // último /api/status
    current: null,       // id de la pestaña visible
    memoryThresholds: Object.freeze({ warning: 70, critical: 95 }),
    /* def: {id, label, icon, order, title?, rail?: false, badge?(d), mount(el), render(d, el), onShow?(el, params)} */
    registerTab(def) {
      if (!def.id || !def.mount || !def.render) throw new Error('Pestaña incompleta: ' + def.id);
      tabs.push(Object.assign({ order: 50, title: def.label, rail: true }, def));
      tabs.sort((a, b) => a.order - b.order);
    },
    on(event, fn) { (listeners[event] = listeners[event] || []).push(fn); },
    emit(event, payload) { (listeners[event] || []).forEach(fn => fn(payload)); },
    go(id, params) { Dash.emit('navigate', { id, params }); },
  };

  /* ---------- formato ---------- */
  const $ = (sel, root = document) => root.querySelector(sel);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clamp = (v, a = 0, b = 100) => Math.max(a, Math.min(b, v));
  function bytes(n, digits = 1) {
    if (n == null) return '—';
    const u = ['B', 'KB', 'MB', 'GB', 'TB', 'PB']; let i = 0;
    while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
    return `${n.toFixed(i ? digits : 0)} ${u[i]}`;
  }
  function rate(n) {
    if (n == null) return '—';
    let v = n * 8, i = 0; const u = ['b/s', 'Kb/s', 'Mb/s', 'Gb/s'];
    while (v >= 1000 && i < u.length - 1) { v /= 1000; i++; }
    return `${v.toFixed(v < 10 && i ? 1 : 0)} ${u[i]}`;
  }
  const compact = n => n == null ? '—' : n < 1000 ? String(n) : n < 1e6 ? `${(n / 1e3).toFixed(n < 1e4 ? 1 : 0)} K` : `${(n / 1e6).toFixed(1)} M`;
  const number = n => n == null ? '—' : new Intl.NumberFormat('es-DO').format(n);
  function duration(s) {
    if (s == null) return '—';
    const d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60);
    return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : m ? `${m}m` : `${Math.round(s)}s`;
  }
  const toEpoch = ts => typeof ts === 'string' ? Date.parse(ts) / 1000 : ts;
  function ago(ts) {
    ts = toEpoch(ts);
    if (!ts) return 'nunca';
    const s = Math.max(0, Math.round(Date.now() / 1000 - ts));
    if (s < 10) return 'ahora';
    if (s < 60) return `hace ${s} s`;
    if (s < 3600) return `hace ${Math.floor(s / 60)} min`;
    if (s < 86400) return `hace ${Math.floor(s / 3600)} h`;
    return `hace ${Math.floor(s / 86400)} d`;
  }
  /* Hora en 12 h: «9:41 p. m.» → «9:41 PM». */
  const clock12 = d => { const h = d.getHours(); return [`${h % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')}`, h < 12 ? 'AM' : 'PM']; };
  const time = ts => clock12(new Date(toEpoch(ts) * 1000)).join(' ');
  const level = (v, warn = 70, crit = 85) => v == null ? 'dim' : v >= crit ? 'error' : v >= warn ? 'warn' : 'ok';
  const levelColor = l => ({ ok: 'var(--accent)', warn: 'var(--amber)', error: 'var(--red)', dim: 'var(--dim)' }[l]);

  /* Alerta global con telemetría válida de nodos en línea. RAM crítica al 95 %;
     CPU y disco mantienen 90 %. Un máximo ausente no genera falsos positivos. */
  function saturatedNodes(data, threshold = 0.9) {
    const nodes = data?.integrations?.proxmox?.data?.nodes || [];
    const ratio = (used, max) => {
      const n = Number(used), m = Number(max);
      return Number.isFinite(n) && Number.isFinite(m) && m > 0 ? n / m : null;
    };
    return nodes.filter(node => node.status === 'online').map(node => {
      const resources = [];
      const cpu = ratio(node.cpu, 1);
      const memory = ratio(node.mem, node.maxmem);
      const disk = ratio(node.disk, node.maxdisk);
      if (cpu != null && cpu >= threshold) resources.push('CPU');
      if (memory != null && memory >= Dash.memoryThresholds.critical / 100) resources.push('memoria');
      if (disk != null && disk >= threshold) resources.push('disco');
      return resources.length ? { node: node.node, resources } : null;
    }).filter(Boolean);
  }

  /* Estados → texto y nivel (ok · warn · error · run) */
  const CHECK = {
    up: ['En línea', 'ok'], down: ['Caído', 'error'], auth: ['Sin permiso', 'warn'],
    degraded: ['Respuesta rara', 'warn'], invalid: ['Revisar URL', 'warn'], config: ['Falta secreto', 'warn'],
  };
  const checkText = s => (CHECK[s] || [s])[0];
  const checkLevel = s => (CHECK[s] || [0, 'warn'])[1];
  function runLevel(wf) {
    if (wf.status !== 'completed') return 'run';
    return wf.conclusion === 'success' ? 'ok' : ['failure', 'timed_out', 'startup_failure'].includes(wf.conclusion) ? 'error' : 'warn';
  }
  const RUN_TEXT = { success: 'Correcto', failure: 'Falló', cancelled: 'Cancelado', skipped: 'Omitido', timed_out: 'Tiempo agotado',
    action_required: 'Requiere acción', neutral: 'Neutro', startup_failure: 'No arrancó', in_progress: 'En curso', queued: 'En cola', waiting: 'Esperando' };
  const runText = wf => RUN_TEXT[wf.status === 'completed' ? wf.conclusion : wf.status] || wf.conclusion || wf.status;

  /* Sparkline SVG */
  function sparkline(values, { max, color = 'var(--accent)' } = {}) {
    const pts = (values || []).filter(v => v != null);
    if (pts.length < 2) return '<div class="empty">Reuniendo datos…</div>';
    const W = 300, H = 100, top = max ?? (Math.max(...pts) * 1.15 || 1), step = W / (pts.length - 1);
    const xy = pts.map((v, i) => `${(i * step).toFixed(1)},${(H - clamp(v / top, 0, 1) * (H - 4) - 2).toFixed(1)}`).join(' ');
    return `<svg class="spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
      ${[25, 50, 75].map(y => `<line x1="0" x2="${W}" y1="${y}" y2="${y}" stroke="#ffffff10" vector-effect="non-scaling-stroke"/>`).join('')}
      <polygon points="0,${H} ${xy} ${W},${H}" fill="${color}" opacity=".14"/>
      <polyline points="${xy}" fill="none" stroke="${color}" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linejoin="round"/></svg>`;
  }

  /* Pantalla para integraciones sin configurar o con error (Proxmox, GitHub, YouTube). */
  function setup(integration, { title, what, steps }) {
    const i = integration || {};
    const state = !i.configured ? 'Sin configurar' : i.ok === false ? 'Error de conexión' : 'Conectando…';
    return `<div class="setup">
      <div class="card" style="display:flex;flex-direction:column;justify-content:space-between">
        <div><span class="label">${esc(title)}</span><span class="big ${i.configured ? 't-warn' : 't-dim'}" style="font-size:26px;white-space:normal">${state}</span>
          <p class="sub" style="white-space:normal;line-height:1.5">${esc(what)}</p></div>
        ${i.error ? `<div class="err">⚠ ${esc(i.error)}${i.hint ? `<br><span class="t-dim">${esc(i.hint)}</span>` : ''}</div>` : ''}
      </div>
      <div class="card scroll"><span class="label">Cómo conectarlo</span><ol>${steps.map(s => `<li>${s}</li>`).join('')}</ol></div>
    </div>`;
  }

  /* ---------- problemas agregados de todas las fuentes ---------- */
  /* Sin Internet: el panel sigue funcionando en local. Lo externo (GitHub, YouTube, grupo
     "Externas (Internet)") se resume en un solo aviso en vez de llenar Inicio de errores. */
  const EXTERNAL = new Set(['github', 'youtube']);
  /* La salida a Internet la mide el servidor cada 5 s (d.internet, varios destinos públicos). */
  Dash.offline = d => d.internet?.status === 'down' || (d.checks || []).some(c => c.id === 'internet' && c.status === 'down');
  Dash.isExternal = c => /internet/i.test(c.group || '') || c.id === 'internet';

  Dash.issues = function (d) {
    const out = [];
    const offline = Dash.offline(d);
    /* La presión que ilumina el borde también debe figurar en la lista global. */
    for (const node of d.integrations?.proxmox?.data?.nodes || []) {
      if (node.status !== 'online') continue;
      const resources = [
        ['CPU', Number.isFinite(Number(node.cpu)) ? Number(node.cpu) * 100 : null, 90],
        ['RAM', node.maxmem > 0 ? node.mem / node.maxmem * 100 : null, Dash.memoryThresholds.critical],
        ['Disco', node.maxdisk > 0 ? node.disk / node.maxdisk * 100 : null, 90],
      ];
      for (const [name, value, limit] of resources) {
        if (value == null || !Number.isFinite(value) || value < limit) continue;
        const percent = `${value.toFixed(1)} %`;
        out.push({ key: `node:${node.node}:${name.toLowerCase()}`, level: 'error', critical: true,
          name: `${name} alta · ${node.node}`, source: 'Servidor', text: `${name}: ${percent} · límite ${limit} %`, end: percent,
          go: ['proxmox', { node: node.node }] });
      }
    }
    if (offline) {
      const desde = d.internet?.since ? Dash.util.time(d.internet.since) : null;
      out.push({ key: 'net:internet', level: 'error', name: 'Sin Internet', source: 'Red', critical: true, ts: d.internet?.since,
        text: `${desde ? `Caído desde las ${desde} · ` : ''}lo local sigue funcionando`, end: 'Sin salida', go: ['red'] });
    }
    for (const c of d.checks || []) {
      if (c.status === 'up' || (offline && Dash.isExternal(c))) continue;
      if (c.id === 'internet') continue;   // la salida a Internet ya tiene su aviso «Sin Internet»
      const [source, tab] = c.kind === 'api' ? ['API', 'apis'] : c.kind === 'server' ? ['Servidor', 'proxmox'] : c.kind === 'net' ? ['Red', 'red'] : ['Página', 'paginas'];
      out.push({ key: `check:${c.id}`, level: checkLevel(c.status), name: c.name, source,
        text: c.detail || checkText(c.status), end: checkText(c.status), ts: c.changed_at, critical: c.critical,
        go: ['server', 'net'].includes(c.kind) ? [tab] : [tab, { open: c.id, filter: c.hidden ? 'hidden' : undefined }] });
    }
    const it = d.integrations || {};
    const labels = { proxmox: ['Proxmox (Servidores)', 'proxmox'], github: ['GitHub', 'workflows'], youtube: ['YouTube', 'canal'], palendev: ['palen.dev', 'palendev'],
      negocio: ['Sistema JMTS (Negocio)', 'negocio'] };
    for (const [key, [name, tab]] of Object.entries(labels)) {
      const i = it[key];
      if (offline && EXTERNAL.has(key)) continue;
      if (i?.configured && i.ok === false) out.push({ level: 'warn', name, source: 'Integración', text: i.error, end: 'Error', go: [tab] });
    }
    if (!(Dash.settings.hiddenTabs || []).includes('negocio')) out.push(...(Dash.negocioIssues?.(d) || []));   // T-60, solo si la pestaña está activa
    if (Dash.palenStale?.(d)) out.push({ level: 'warn', name: 'Noticias de palen.dev', source: 'palen.dev', text: `Sin publicar desde hace más de ${it.palendev.data.stale_hours} h`, end: 'Atrasadas', go: ['palendev'] });
    // Borradores esperando en el panel editorial del CMS: también es trabajo pendiente de palen.dev.
    const borradores = Number(it.palendev?.data?.cms?.noticias?.borradores) || 0;
    if (borradores > 0) out.push({ key: 'palendev:borradores', level: 'warn', name: 'Noticias por publicar', source: 'palen.dev',
      text: `${borradores === 1 ? 'Hay 1 borrador esperando' : `Hay ${borradores} borradores esperando`} en el panel editorial`, end: 'Pendientes', go: ['palendev'] });
    for (const n of it.proxmox?.data?.nodes || []) {
      if (n.status !== 'online') out.push({ level: 'error', name: `Nodo ${n.node}`, source: 'Servidor', text: 'Nodo fuera de línea', end: 'Offline', critical: true, go: ['proxmox', { node: n.node }] });
    }
    // La saturación por nodo ya entra arriba, recurso a recurso (CPU, RAM, disco), con enlace al nodo.
    for (const r of offline ? [] : it.github?.data?.repos || []) {
      if (!r.access) out.push({ level: 'warn', name: r.repo, source: 'GitHub', text: r.error, end: 'Sin acceso', go: ['workflows'] });
      for (const wf of r.workflows) {
        if (runLevel(wf) === 'error') out.push({ level: 'error', name: `${r.repo.split('/')[1]} · ${wf.name}`, source: 'Workflow',
          text: `${wf.branch || ''} #${wf.number} · ${ago(wf.updated_at)}`, end: runText(wf), ts: toEpoch(wf.updated_at), go: ['workflows', { open: `${r.repo}#${wf.id}` }] });
      }
    }
    const rank = { error: 0, warn: 1 };
    out.forEach(x => { x.key = x.key || `${x.source}:${x.name}`; });   // clave estable para poder omitirlo (T-86)
    return out.sort((a, b) => rank[a.level] - rank[b.level] || (b.critical || 0) - (a.critical || 0));
  };
  /* Avisos omitidos (T-86): siguen viéndose en su pestaña, pero no cuentan para el marco rojo, la píldora,
     el pitido ni Yayen. «hasta» null = hasta que vuelva a estar bien; si no, hasta esa hora. */
  Dash.isSilenced = key => { const s = (settings.silenced || {})[key]; return !!s && (s.hasta == null || s.hasta * 1000 > Date.now()); };
  Dash.overall = d => {
    const all = Dash.issues(d);
    const list = all.filter(x => !Dash.isSilenced(x.key)), silenced = all.filter(x => Dash.isSilenced(x.key));
    const errors = list.filter(x => x.level === 'error').length;
    return { list, silenced, errors, warns: list.length - errors, level: errors ? 'error' : list.length ? 'warn' : 'ok' };
  };
  Dash.silence = (issue, hastaSegundos) => Dash.saveSettings({ silenced: { ...(settings.silenced || {}),
    [issue.key]: { nombre: issue.name, hasta: hastaSegundos ? Math.round(Date.now() / 1000 + hastaSegundos) : null } } });
  Dash.unsilence = key => { const s = { ...(settings.silenced || {}) }; delete s[key]; return Dash.saveSettings({ silenced: s }); };
  /* Limpia lo omitido que ya no aplica: venció su hora, o era «hasta que vuelva» y el aviso ya no existe. */
  Dash.pruneSilenced = d => {
    const now = Date.now() / 1000, issues = Dash.issues(d), keys = new Set(issues.map(x => x.key)), cur = settings.silenced || {};
    // Lo omitido por un apagado desde el panel (T-93) aguanta 15 min aunque el aviso aún no exista: el equipo tarda en caer.
    const keep = Object.fromEntries(Object.entries(cur).filter(([k, s]) => s.hasta == null
      ? keys.has(k) || (s.apagado && now - (s.desde || 0) < 900) : s.hasta > now));
    // T-93: tras apagar o reiniciar desde el panel, lo que se caiga en los minutos siguientes se omite solo «hasta que vuelva».
    const a = settings.apagadoIntencional;
    const nuevos = a && a.hasta > now ? issues.filter(x => !(a.antes || []).includes(x.key) && !keep[x.key]) : [];
    nuevos.forEach(x => { keep[x.key] = { nombre: x.name, hasta: null, apagado: true }; });
    const patch = {};
    if (nuevos.length || Object.keys(keep).length !== Object.keys(cur).length) patch.silenced = keep;
    if (a && a.hasta <= now) patch.apagadoIntencional = null;
    if (Object.keys(patch).length) Dash.saveSettings(patch).catch(() => {});
  };

  /* ---------- iconos (24×24, trazo) ---------- */
  const p = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  Dash.icons = {
    home: p('<path d="M3 11 12 4l9 7"/><path d="M5 10v10h14V10"/><path d="M10 20v-6h4v6"/>'),
    globe: p('<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>'),
    api: p('<path d="M8 3H6a2 2 0 0 0-2 2v4a2 2 0 0 1-2 2 2 2 0 0 1 2 2v4a2 2 0 0 0 2 2h2"/><path d="M16 3h2a2 2 0 0 1 2 2v4a2 2 0 0 0 2 2 2 2 0 0 0-2 2v4a2 2 0 0 1-2 2h-2"/><path d="M10 12h.01M14 12h.01"/>'),
    workflow: p('<circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="12" r="2.5"/><path d="M6 8.5v7M8.3 6.9l7.4 4M8.3 17.1l7.4-4"/>'),
    server: p('<rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 7.5h.01M7 16.5h.01M11 7.5h6M11 16.5h6"/>'),
    play: p('<rect x="2.5" y="5" width="19" height="14" rx="4"/><path d="m10 9 5 3-5 3z" fill="currentColor"/>'),
    activity: p('<path d="M3 12h4l3-8 4 16 3-8h4"/>'),
    settings: p('<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>'),
    refresh: p('<path d="M21 12a9 9 0 1 1-2.6-6.4"/><path d="M21 4v5h-5"/>'),
    close: p('<path d="M6 6l12 12M18 6 6 18"/>'),
    check: p('<path d="M20 6 9 17l-5-5"/>'),
    alert: p('<path d="M12 3 2 20h20L12 3z"/><path d="M12 10v4M12 17h.01"/>'),
    lock: p('<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>'),
    expand: p('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>'),
    eye: p('<path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Z"/><circle cx="12" cy="12" r="2.5"/>'),
    eyeOff: p('<path d="m3 3 18 18M10.6 6.2A10.8 10.8 0 0 1 12 6c6.5 0 10 6 10 6a16 16 0 0 1-3.2 3.8M6.2 6.2C3.5 8 2 12 2 12s3.5 6 10 6c1 0 2-.2 2.9-.5"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>'),
    reload: p('<path d="M3 12a9 9 0 0 1 15.4-6.4L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-15.4 6.4L3 16"/><path d="M3 21v-5h5"/>'),
    clock: p('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
    cpu: p('<rect x="5" y="5" width="14" height="14" rx="2"/><path d="M9 9h6v6H9zM9 1v4M15 1v4M9 19v4M15 19v4M1 9h4M1 15h4M19 9h4M19 15h4"/>'),
    memory: p('<rect x="3" y="7" width="18" height="10" rx="2"/><path d="M7 7V4M11 7V4M15 7V4M19 7V4M7 17v3M11 17v3M15 17v3M19 17v3"/>'),
    monitor: p('<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8M12 17v4"/>'),
    database: p('<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>'),
    power: p('<path d="M12 2v10M5.6 5.6a9 9 0 1 0 12.8 0"/>'),
    shield: p('<path d="M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11z"/>'),
    chevron: p('<path d="m9 6 6 6-6 6"/>'),
    play2: '<svg viewBox="0 0 24 24"><path d="M7 4.5v15l13-7.5z" fill="currentColor"/></svg>',
    restart: p('<path d="M20 11a8 8 0 1 0-2.3 6"/><path d="M20 4v7h-7"/>'),
    file: p('<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h6M9 9h2"/>'),
    code: p('<path d="m8 7-5 5 5 5M16 7l5 5-5 5M14 4l-4 16"/>'),
    gear: p('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>'),
    search: p('<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>'),
    camera: p('<path d="M3 8a2 2 0 0 1 2-2h2l2-2h6l2 2h2a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><circle cx="12" cy="13" r="4"/>'),
    bell: p('<path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0"/>'),
    sun: p('<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>'),
    moon: p('<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>'),
    palette: p('<path d="M12 22a10 10 0 1 1 10-10c0 2.5-2 3.5-4 3.5h-2a2 2 0 0 0-1.5 3.3A2 2 0 0 1 12 22z"/><circle cx="7.5" cy="10.5" r="1"/><circle cx="12" cy="7.5" r="1"/><circle cx="16.5" cy="10.5" r="1"/>'),
    list: p('<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/>'),
    speaker: p('<path d="M11 5 6 9H2v6h4l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14"/>'),
    trash: p('<path d="M3 6h18M8 6V4h8v2M6 6l1 15h10l1-15M10 11v6M14 11v6"/>'),
    save: p('<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><path d="M17 21v-8H7v8M7 3v5h8"/>'),
    users: p('<path d="M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M10 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM20 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8"/>'),
  };

  /* ---------- ajustes de esta pantalla ---------- */
  const settings = { autoHome: true, autoHomeMinutes: 5, nightDim: true, nightFrom: 22, nightTo: 7, pollSeconds: 5, recording: false, hiddenTabs: ['negocio'], haEntities: [], silenced: {}, yayenPasea: false };
  Dash.tabHidden = id => id !== 'inicio' && id !== 'ajustes' && (settings.hiddenTabs || []).includes(id);
  Dash.settings = settings;
  Dash.applySettings = incoming => {
    if (!incoming) return;
    Object.assign(settings, incoming, {
      pollSeconds: incoming.manualRefreshSeconds ?? settings.pollSeconds,
      recording: incoming.recording ?? incoming.hideIPs ?? settings.recording,
      nightDim: incoming.nightMode ?? incoming.nightDim ?? settings.nightDim,
    });
    document.documentElement.style.setProperty('--screen-brightness', String((Number(settings.brightness) || 78) / 78));
    document.body.classList.toggle('contrast', settings.theme === 'contrast');
    Dash.emit('settings', settings);
  };
  Dash.saveSettings = async (patch, currentPin) => {
    Object.assign(settings, patch);
    Dash.emit('settings', settings);
    const response = await fetch('/api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Panel': '1' }, body: JSON.stringify({ settings: patch, currentPin }) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || `HTTP ${response.status}`);
    Dash.applySettings(result.settings);
  };

  /* ---------- API ---------- */
  Dash.api = {
    async status() {
      const r = await fetch('/api/status', { cache: 'no-store' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    },
    async check() {
      await fetch('/api/check', { method: 'POST' });
    },
    async settings() {
      const r = await fetch('/api/settings', { cache: 'no-store' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return (await r.json()).settings;
    },
    async post(path, payload) {
      const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Panel': '1' }, body: JSON.stringify(payload) });
      const data = await r.json();
      if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
      return data;
    },
  };

  /* ---------- hoja modal ---------- */
  let sheetOwner = null;
  Dash.sheet = {
    open(html, owner) { sheetOwner = owner || null; $('#sheet-body').innerHTML = html; $('#sheet').hidden = false; Dash.emit('sheet-render'); },
    update(html, owner) { if (Dash.sheet.isOpen && sheetOwner === owner) { $('#sheet-body').innerHTML = html; Dash.emit('sheet-render'); } },
    close() { $('#sheet').hidden = true; $('#sheet-body').innerHTML = ''; sheetOwner = null; Dash.emit('sheet-closed'); },
    get isOpen() { return !$('#sheet').hidden; },
    get owner() { return sheetOwner; },
  };

  /* Filtros u otros controles junto al título de la pestaña (como en los mockups). */
  Dash.setHeading = (tabId, html) => { if (Dash.current === tabId) $('#heading-slot').innerHTML = html; };

  /* Aviso breve abajo (resultado de una acción). */
  let toastTimer = null;
  Dash.toast = (text, level = 'ok') => {
    let t = $('#toast');
    if (!t) { t = document.createElement('div'); t.id = 'toast'; document.body.appendChild(t); }
    t.className = `toast ${level}`; t.textContent = text; t.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 4000);
  };

  Dash.saturatedNodes = saturatedNodes;
  Dash.util = { $, esc, clamp, bytes, rate, compact, number, duration, ago, time, clock12, toEpoch, level, levelColor, sparkline,
    checkText, checkLevel, runLevel, runText, setup };
  window.Dash = Dash;
})();
