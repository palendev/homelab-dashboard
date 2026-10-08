/* Arranque: construye el rail y las vistas, sondea la API y gestiona gestos,
   inactividad y atenuación. No contiene lógica de ninguna pestaña concreta. */
(function () {
  'use strict';
  const { $, ago } = Dash.util;
  const rail = $('#rail'), views = $('#views');
  let failures = 0, pollTimer = null, lastTouch = Date.now();

  /* ---------- montaje ---------- */
  Dash.tabs.forEach(tab => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'tab-btn';
    btn.dataset.tab = tab.id;
    btn.setAttribute('role', 'tab');
    btn.innerHTML = `${tab.icon}<span>${tab.label}</span><span class="badge" hidden></span>`;
    btn.addEventListener('click', () => show(tab.id));
    rail.appendChild(btn);

    const view = document.createElement('div');
    view.className = 'view';
    view.dataset.view = tab.id;
    views.appendChild(view);
    tab.el = view;
    tab.mount(view);
  });
  $('#refresh').innerHTML = Dash.icons.refresh;
  $('#sheet-close').innerHTML = Dash.icons.close;

  function show(id, params) {
    const tab = Dash.tabs.find(t => t.id === id) || Dash.tabs[0];
    if (Dash.sheet.isOpen && !params?.open) Dash.sheet.close();
    Dash.current = tab.id;
    rail.querySelectorAll('.tab-btn').forEach(b => b.setAttribute('aria-selected', b.dataset.tab === tab.id));
    views.querySelectorAll('.view').forEach(v => v.classList.toggle('active', v.dataset.view === tab.id));
    $('#tab-title').textContent = tab.title;
    if (Dash.data) tab.render(Dash.data, tab.el);
    tab.onShow?.(tab.el, params);
  }
  Dash.on('navigate', ({ id, params }) => show(id, params));

  /* ---------- datos ---------- */
  function paint(d) {
    Dash.data = d;
    const tab = Dash.tabs.find(t => t.id === Dash.current);
    if (tab) tab.render(d, tab.el);
    Dash.tabs.forEach(t => {
      const badge = rail.querySelector(`[data-tab="${t.id}"] .badge`);
      const n = t.badge?.(d);
      badge.hidden = !n;
      badge.textContent = n || '';
    });
    const s = d.summary, pill = $('#overall');
    const review = d.services.filter(x => x.status === 'invalid').length;
    const state = s.down ? 'error' : !s.total || review ? 'warn' : 'ok';
    pill.className = `pill ${state}`;
    pill.querySelector('span').textContent = s.down ? `${s.down} con fallos`
      : !s.total ? 'Sin servicios' : review ? `${review} por revisar` : 'Sistema normal';
    $('#host-label').textContent = `Jordan Palen · ${d.host}`;
    $('#refresh').classList.toggle('spin', !!s.checking);
  }

  async function poll() {
    clearTimeout(pollTimer);
    try {
      paint(await Dash.api.status());
      failures = 0;
      $('#banner').hidden = true;
    } catch (_) {
      failures++;
      if (failures >= 2) {
        const b = $('#banner');
        b.hidden = false;
        b.textContent = `Sin conexión con el servidor del panel · último dato ${Dash.data ? ago(Date.parse(Dash.data.timestamp) / 1000) : 'nunca'} · reintentando`;
        $('#overall').className = 'pill error';
        $('#overall span').textContent = 'Sin conexión';
      }
    }
    pollTimer = setTimeout(poll, Math.max(2, Dash.settings.pollSeconds) * 1000);
  }

  async function checkNow() {
    $('#refresh').classList.add('spin');
    try { await Dash.api.check(); } catch (_) { /* el sondeo mostrará el error */ }
    setTimeout(poll, 1500);
    setTimeout(poll, 5000);
  }
  Dash.on('check', checkNow);
  $('#refresh').addEventListener('click', checkNow);
  $('#overall').addEventListener('click', () => Dash.go('servicios', { filter: Dash.data?.summary.down ? 'down' : 'all' }));

  /* ---------- hoja de detalle ---------- */
  $('#sheet-close').addEventListener('click', () => Dash.sheet.close());
  $('#sheet').addEventListener('click', e => { if (e.target.id === 'sheet') Dash.sheet.close(); });

  /* ---------- reloj ---------- */
  function clock() {
    const n = new Date();
    $('#clock-time').textContent = n.toLocaleTimeString('es-DO', { hour: '2-digit', minute: '2-digit', hour12: false });
    $('#clock-date').textContent = n.toLocaleDateString('es-DO', { weekday: 'short', day: '2-digit', month: 'short' }).replace(/\./g, '');
    applyDim();
  }

  /* ---------- gestos: deslizar entre pestañas ---------- */
  let sx = 0, sy = 0, st = 0;
  views.addEventListener('touchstart', e => { const t = e.touches[0]; sx = t.clientX; sy = t.clientY; st = Date.now(); }, { passive: true });
  views.addEventListener('touchend', e => {
    const t = e.changedTouches[0], dx = t.clientX - sx, dy = t.clientY - sy;
    if (Dash.sheet.isOpen || Date.now() - st > 600 || Math.abs(dx) < 80 || Math.abs(dy) > Math.abs(dx) * 0.6) return;
    if (e.target.closest('.chips')) return;
    const i = Dash.tabs.findIndex(x => x.id === Dash.current);
    const next = Dash.tabs[i + (dx < 0 ? 1 : -1)];
    if (next) show(next.id);
  }, { passive: true });

  /* ---------- inactividad y atenuación ---------- */
  const dimmer = $('#dimmer');
  function isNight() {
    const h = new Date().getHours(), { nightFrom: a, nightTo: b } = Dash.settings;
    return a > b ? h >= a || h < b : h >= a && h < b;
  }
  function applyDim() {
    const idle = Date.now() - lastTouch;
    let opacity = 1 - Dash.settings.brightness / 100;
    if (Dash.settings.nightDim && isNight() && idle > 60000) opacity = Math.max(opacity, 0.82);
    dimmer.style.opacity = opacity;
    dimmer.style.pointerEvents = opacity > 0.5 ? 'auto' : 'none';
    if (Dash.settings.autoHome && idle > Dash.settings.autoHomeMinutes * 60000 && Dash.current !== Dash.tabs[0].id) {
      show(Dash.tabs[0].id);
    }
  }
  // Con la pantalla atenuada, el primer toque solo despierta (no activa nada debajo).
  dimmer.addEventListener('pointerdown', e => { e.preventDefault(); lastTouch = Date.now(); applyDim(); });
  ['pointerdown', 'keydown'].forEach(ev => document.addEventListener(ev, () => { lastTouch = Date.now(); }, { passive: true }));
  document.addEventListener('contextmenu', e => e.preventDefault());
  Dash.on('settings', applyDim);

  const initial = new URLSearchParams(location.search).get('tab');
  show(initial || Dash.tabs[0].id);
  clock();
  setInterval(clock, 1000);
  poll();
})();
