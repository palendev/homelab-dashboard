/* Núcleo compartido del panel: registro de pestañas, utilidades, ajustes y hoja de detalle.
   Cada pestaña vive en js/tabs/<id>.js y se registra con Dash.registerTab({...}).
   Ver WORKSHEET.md → "Cómo añadir una pestaña". */
(function () {
  'use strict';

  const tabs = [];
  const listeners = {};

  const Dash = {
    tabs,
    data: null,          // último /api/status recibido
    current: null,       // id de la pestaña visible
    demo: /[?&]demo\b/.test(location.search),

    /* def: {id, label, icon, order, title?, mount(el), render(data, el), onShow?(el, params)} */
    registerTab(def) {
      if (!def.id || !def.mount || !def.render) throw new Error('Tab incompleta: ' + def.id);
      tabs.push(Object.assign({ order: 50, title: def.label }, def));
      tabs.sort((a, b) => a.order - b.order);
    },

    on(event, fn) { (listeners[event] = listeners[event] || []).push(fn); },
    emit(event, payload) { (listeners[event] || []).forEach(fn => fn(payload)); },

    go(id, params) { Dash.emit('navigate', { id, params }); },
  };

  /* ---------- utilidades de formato ---------- */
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
    const bits = n * 8, u = ['b/s', 'Kb/s', 'Mb/s', 'Gb/s']; let v = bits, i = 0;
    while (v >= 1000 && i < u.length - 1) { v /= 1000; i++; }
    return `${v.toFixed(v < 10 && i ? 1 : 0)} ${u[i]}`;
  }
  function duration(s) {
    if (s == null) return '—';
    const d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60);
    return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`;
  }
  function ago(ts) {
    if (!ts) return 'nunca';
    const s = Math.max(0, Math.round(Date.now() / 1000 - ts));
    if (s < 10) return 'ahora';
    if (s < 60) return `hace ${s} s`;
    if (s < 3600) return `hace ${Math.floor(s / 60)} min`;
    if (s < 86400) return `hace ${Math.floor(s / 3600)} h`;
    return `hace ${Math.floor(s / 86400)} d`;
  }
  const time = ts => new Date(ts * 1000).toLocaleTimeString('es-DO', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
  const level = (v, warn = 70, crit = 85) => v == null ? 'dim' : v >= crit ? 'error' : v >= warn ? 'warn' : 'ok';
  const levelColor = l => ({ ok: 'var(--lime)', warn: 'var(--amber)', error: 'var(--red)', dim: 'var(--dim)' }[l]);
  const STATUS = { up: 'En línea', down: 'Caído', invalid: 'Revisar URL', pending: 'Comprobando' };

  /* Sparkline SVG; values = números, max fijo opcional. */
  function sparkline(values, { max, color = 'var(--lime)', fill = true } = {}) {
    const pts = (values || []).filter(v => v != null);
    if (pts.length < 2) return '<div class="empty">Reuniendo datos…</div>';
    const W = 300, H = 100, top = max ?? (Math.max(...pts) * 1.15 || 1);
    const step = W / (pts.length - 1);
    const xy = pts.map((v, i) => `${(i * step).toFixed(1)},${(H - clamp(v / top, 0, 1) * (H - 4) - 2).toFixed(1)}`);
    const line = `<polyline points="${xy.join(' ')}" fill="none" stroke="${color}" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linejoin="round"/>`;
    const area = fill ? `<polygon points="0,${H} ${xy.join(' ')} ${W},${H}" fill="${color}" opacity=".12"/>` : '';
    const grid = [25, 50, 75].map(y => `<line x1="0" x2="${W}" y1="${y}" y2="${y}" stroke="#ffffff10" vector-effect="non-scaling-stroke"/>`).join('');
    return `<svg class="spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">${grid}${area}${line}</svg>`;
  }

  /* ---------- iconos (24×24, stroke) ---------- */
  const path = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  const icons = {
    home: path('<path d="M3 11 12 4l9 7"/><path d="M5 10v10h14V10"/><path d="M10 20v-6h4v6"/>'),
    services: path('<rect x="3" y="4" width="18" height="6" rx="2"/><rect x="3" y="14" width="18" height="6" rx="2"/><path d="M7 7h.01M7 17h.01"/>'),
    system: path('<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/>'),
    activity: path('<path d="M3 12h4l3-8 4 16 3-8h4"/>'),
    settings: path('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>'),
    refresh: path('<path d="M21 12a9 9 0 1 1-2.6-6.4"/><path d="M21 4v5h-5"/>'),
    close: path('<path d="M6 6l12 12M18 6 6 18"/>'),
    check: path('<path d="M20 6 9 17l-5-5"/>'),
    alert: path('<path d="M12 3 2 20h20L12 3z"/><path d="M12 10v4M12 17h.01"/>'),
    offline: path('<path d="M2 2l20 20"/><path d="M8.5 16.5a5 5 0 0 1 7 0M5 13a10 10 0 0 1 5.2-2.8M19 13a10 10 0 0 0-2-1.5M2 8.8a15 15 0 0 1 4.2-2.6M22 8.8A15 15 0 0 0 10.7 5"/><path d="M12 20h.01"/>'),
    expand: path('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>'),
    reload: path('<path d="M3 12a9 9 0 0 1 15.4-6.4L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-15.4 6.4L3 16"/><path d="M3 21v-5h5"/>'),
  };

  /* ---------- ajustes persistentes (solo esta pantalla) ---------- */
  const SETTINGS_KEY = 'homelab-panel-settings';
  const defaults = { autoHome: true, autoHomeMinutes: 2, nightDim: true, nightFrom: 22, nightTo: 7, brightness: 100, pollSeconds: 5 };
  let settings = Object.assign({}, defaults);
  try { Object.assign(settings, JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}')); } catch (_) { /* sin storage */ }
  Dash.settings = settings;
  Dash.saveSettings = patch => {
    Object.assign(settings, patch);
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch (_) { /* ignorar */ }
    Dash.emit('settings', settings);
  };

  /* ---------- API ---------- */
  Dash.api = {
    async status() {
      if (Dash.demo) return window.DashDemo.status();
      const r = await fetch('/api/status', { cache: 'no-store' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    },
    async check() {
      if (Dash.demo) return window.DashDemo.check();
      await fetch('/api/check', { method: 'POST' });
    },
  };

  /* ---------- hoja modal de detalle ---------- */
  Dash.sheet = {
    open(html) { $('#sheet-body').innerHTML = html; $('#sheet').hidden = false; },
    close() { $('#sheet').hidden = true; $('#sheet-body').innerHTML = ''; Dash.emit('sheet-closed'); },
    get isOpen() { return !$('#sheet').hidden; },
  };

  Dash.util = { $, esc, clamp, bytes, rate, duration, ago, time, level, levelColor, sparkline, STATUS };
  Dash.icons = icons;
  window.Dash = Dash;
})();
