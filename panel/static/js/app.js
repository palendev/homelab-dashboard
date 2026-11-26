/* Arranque: rail, vistas, sondeo de la API, gestos, inactividad y atenuación nocturna.
   No contiene lógica de ninguna pestaña concreta. */
(function () {
  'use strict';
  const { $, ago } = Dash.util;
  const rail = $('#rail'), views = $('#views');
  let failures = 0, pollTimer = null, lastTouch = Date.now(), activitySeenAt = Number(localStorage.getItem('homelab-activity-seen') || 0);
  const railTabs = Dash.tabs.filter(t => t.rail);
  const shown = t => !Dash.tabHidden(t.id) && (!t.visibleWhen || !Dash.data || t.visibleWhen(Dash.data));   // Ajustes → Pestañas
  const visibleTabs = () => railTabs.filter(shown);
  // Vistas fuera de la barra (p. ej. Configuración, T-107) también valen como pestaña actual: no se vuelve a Inicio.
  const sigueVisible = id => visibleTabs().some(t => t.id === id) || Dash.tabs.some(t => t.id === id && !t.rail);
  const ipPattern = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g;
  const macPattern = /\b(?:[0-9a-f]{2}:){5}[0-9a-f]{2}\b/gi;

  /* Modo grabación: oculta todas las IPv4 y MAC de la pantalla. Un MutationObserver vuelve a
     ocultarlas en cuanto algo se redibuja (filtros, sondeo, hojas), así nunca se escapa una IP. */
  let wasRecording = false, observer = null;
  const maskNode = node => {
    const v = node.nodeValue;
    if (!v || node.parentElement?.closest('script,style')) return;
    const masked = v.replace(ipPattern, '•••.•••.•••.•••').replace(macPattern, '••:••:••:••:••:••');
    if (masked !== v) node.nodeValue = masked;
  };
  const maskTree = root => {
    if (root.nodeType === Node.TEXT_NODE) return maskNode(root);
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let n; while ((n = walker.nextNode())) maskNode(n);
  };
  /* Cronómetro de la grabación junto a la etiqueta: cuánto llevas grabando (por pantalla, en este navegador). */
  let recTimer = null;
  function recordingClock(on) {
    const key = 'homelab-recording-since';
    let since = null;
    try { since = Number(localStorage.getItem(key)) || null; } catch (_) { /* sin almacenamiento */ }
    if (on && !since) { since = Date.now(); try { localStorage.setItem(key, String(since)); } catch (_) { /* solo esta sesión */ } }
    if (!on) { try { localStorage.removeItem(key); } catch (_) { /* nada */ } }
    clearInterval(recTimer); recTimer = null;
    const label = $('#recording-label');
    const tick = () => {
      const s = Math.floor((Date.now() - (since || Date.now())) / 1000), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60;
      const t = `${h ? h + ':' : ''}${String(m).padStart(h ? 2 : 1, '0')}:${String(s % 60).padStart(2, '0')}`;
      label.textContent = `Grabando · ${t} · IPs ocultas`;
    };
    if (on) { tick(); recTimer = setInterval(tick, 1000); }
  }
  function maskSensitive() {
    const recording = !!Dash.settings.recording;
    document.body.classList.toggle('recording', recording);
    $('#recording').setAttribute('aria-pressed', String(recording));
    $('#recording').innerHTML = recording ? Dash.icons.eyeOff : Dash.icons.eye;
    $('#recording-label').hidden = !recording;
    recordingClock(recording);
    if (recording) {
      maskTree(document.body);
      if (!observer) {
        observer = new MutationObserver(list => list.forEach(m => m.type === 'characterData' ? maskNode(m.target) : m.addedNodes.forEach(maskTree)));
        observer.observe(document.body, { childList: true, subtree: true, characterData: true });
      }
    } else {
      observer?.disconnect(); observer = null;
      if (wasRecording && Dash.data) {          // al salir, redibuja todo con las IPs reales
        Dash.tabs.forEach(t => t.render(Dash.data, t.el));
        if (Dash.sheet.isOpen) Dash.sheet.close();
      }
    }
    wasRecording = recording;
  }

  /* ---------- lienzo escalado ----------
     El CSS está medido en píxeles del mockup (alto 667). Se escala con zoom para llenar la pantalla:
     1280×400 → 0,6 (idéntico al mockup); iPad horizontal → lienzo más alto; vertical → modo estrecho. */
  function fit() {
    const w = window.innerWidth, h = window.innerHeight;
    const narrow = w < h * 1.15;
    const zoom = narrow ? w / 1060 : Math.min(h / 667, w / 1700);
    document.body.style.zoom = zoom;
    document.body.classList.toggle('narrow', narrow);
    document.body.classList.toggle('mid', !narrow && w / zoom < 1900);
    document.documentElement.style.setProperty('--canvas-w', String(Math.floor(w / zoom)));
    document.documentElement.style.setProperty('--canvas-h', String(Math.floor(h / zoom)));
  }
  fit();
  window.addEventListener('resize', fit);
  window.addEventListener('orientationchange', () => setTimeout(fit, 200));

  /* ---------- montaje ---------- */
  Dash.tabs.forEach(tab => {
    if (tab.rail) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tab-btn';
      btn.dataset.tab = tab.id;
      btn.setAttribute('role', 'tab');
      btn.innerHTML = `${tab.icon}<span>${tab.label}</span><span class="badge" hidden></span>`;
      btn.addEventListener('click', () => show(tab.id));
      rail.appendChild(btn);
    }
    const view = document.createElement('div');
    view.className = 'view';
    view.dataset.view = tab.id;
    views.appendChild(view);
    tab.el = view;
    tab.mount(view);
  });
  /* Con más pestañas de las que caben, la barra se desliza de lado; un degradado en el borde avisa de que hay más. */
  function railEdges() {
    const max = rail.scrollWidth - rail.clientWidth;
    rail.classList.toggle('more-left', rail.scrollLeft > 4);
    rail.classList.toggle('more-right', max - rail.scrollLeft > 4);
  }
  rail.addEventListener('scroll', railEdges, { passive: true });
  window.addEventListener('resize', railEdges);
  requestAnimationFrame(railEdges);
  $('#refresh').innerHTML = Dash.icons.refresh;
  $('#recording').innerHTML = Dash.settings.recording ? Dash.icons.eyeOff : Dash.icons.eye;
  $('#sheet-close').innerHTML = Dash.icons.close;

  /* Cambio de pestaña como pasar la hoja de un libro (CSS .turn-out/.turn-in/.turn-under). Hacia delante si la
     nueva está a la derecha en la barra; hacia atrás si está a la izquierda. */
  let turnTimer = null;
  function pageTurn(tab) {
    const prev = views.querySelector('.view.active'), next = tab.el;
    const clean = () => {
      clearTimeout(turnTimer);
      views.classList.remove('turning');
      views.querySelectorAll('.turn-out,.turn-in,.turn-under').forEach(v => v.classList.remove('turn-out', 'turn-in', 'turn-under', 'fwd', 'back'));
    };
    clean();
    views.querySelectorAll('.view').forEach(v => v.classList.toggle('active', v === next));
    if (!prev || prev === next || document.body.classList.contains('narrow')) return;
    const order = Dash.tabs.map(t => t.id), fwd = order.indexOf(tab.id) > order.indexOf(prev.dataset.view);
    views.classList.add('turning');
    if (fwd) { prev.classList.add('turn-out', 'fwd'); next.classList.add('turn-under', 'fwd'); }
    else { next.classList.add('turn-in', 'back'); prev.classList.add('turn-under', 'back'); }
    turnTimer = setTimeout(clean, 560);
  }

  function show(id, params) {
    const tab = Dash.tabs.find(t => t.id === id && shown(t)) || visibleTabs()[0] || Dash.tabs[0];
    if (Dash.sheet.isOpen) Dash.sheet.close();
    Dash.current = tab.id;
    rail.querySelectorAll('.tab-btn').forEach(b => {
      const active = b.dataset.tab === tab.id;
      b.setAttribute('aria-selected', String(active));
      if (active) b.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });   // centrada: que no quede bajo el degradado del borde
    });
    pageTurn(tab);
    $('#tab-title').textContent = tab.label;
    $('#heading-slot').innerHTML = '';
    heading(tab);
    if (tab.id === 'actividad') { activitySeenAt = Date.now() / 1000; localStorage.setItem('homelab-activity-seen', String(activitySeenAt)); }
    if (Dash.data) tab.render(Dash.data, tab.el);
    tab.onShow?.(tab.el, params);
    Dash.emit('tab-shown', { id: tab.id });   // siempre, se llegue por la barra, deslizando, Dash.go o la vuelta automática
    maskSensitive();
  }
  Dash.on('navigate', ({ id, params }) => show(id, params));

  function heading(tab) {
    $('#tab-sub').textContent = tab.subtitle && Dash.data ? tab.subtitle(Dash.data) : '';
  }

  /* ---------- sonido de alertas (Ajustes → Notificaciones) ----------
     Pitido local con WebAudio cuando aparece un fallo que no estaba. El navegador solo deja sonar
     después de un primer toque en la pantalla. */
  let knownErrors = null, audio = null;
  function alertSound(d) {
    const now = new Set(Dash.overall(d).list.filter(x => x.level === 'error').map(x => `${x.source}/${x.name}`));
    const fresh = knownErrors && [...now].some(k => !knownErrors.has(k));
    knownErrors = now;
    // Grabando no suena: un pitido arruina la toma. El aviso sigue en pantalla (marco y lista).
    if (!fresh || !Dash.settings.alertSound || Dash.settings.recording) return;
    try {
      audio = audio || new (window.AudioContext || window.webkitAudioContext)();
      [0, 0.22].forEach(at => {
        const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime + at;
        o.frequency.value = 880; g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.25, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
        o.connect(g).connect(audio.destination); o.start(t); o.stop(t + 0.2);
      });
    } catch (_) { /* sin audio en este navegador */ }
  }

  /* ---------- datos ---------- */
  /* T-93: si el panel deja de responder 45 s (p. ej. se apagó LAB01, donde vive), la pantalla pasa a la página
     del despertador de la Raspberry para poder encenderlo; esa página vuelve sola aquí cuando el panel responde. */
  let sinPanelDesde = 0;
  const DESPERTADOR = 'homelab-despertador';
  function irAlDespertador() {
    let url = '';
    try { url = localStorage.getItem(DESPERTADOR) || ''; } catch (_) { /* sin almacenamiento */ }
    if (!/^https?:\/\//.test(url)) return;
    location.href = `${url}?volver=${encodeURIComponent(location.href)}`;
  }

  function paint(d) {
    try { if (d.encendido?.despertador) localStorage.setItem(DESPERTADOR, d.encendido.despertador); } catch (_) { /* sin almacenamiento */ }
    Dash.data = d;
    const overall = Dash.overall(d);
    const app = $('#app');
    const alerts = overall.list.map(a => `${a.name}: ${a.text}`);
    app.classList.toggle('alert-active', alerts.length > 0);
    app.dataset.alertCount = String(alerts.length);
    app.title = alerts.join(' · ');
    Dash.applySettings(d.settings);
    Dash.pruneSilenced(d);
    const tab = Dash.tabs.find(t => t.id === Dash.current);
    if (tab) { tab.render(d, tab.el); heading(tab); }
    railTabs.forEach(t => {
      const button = rail.querySelector(`[data-tab="${t.id}"]`);
      button.hidden = !shown(t);
      const badge = rail.querySelector(`[data-tab="${t.id}"] .badge`);
      let b = t.badge?.(d);
      if (typeof b === 'number') b = { n: b, level: 'error' };
      badge.hidden = !b?.n;
      badge.textContent = b?.n || '';
      badge.className = `badge ${b?.level === 'warn' ? 'warn' : ''}`;
    });
    if (!sigueVisible(Dash.current)) show(visibleTabs()[0]?.id || 'inicio');
    const o = overall, pill = $('#overall');
    pill.className = `pill ${o.level}`;
    const unread = d.events.filter(e => e.ts > activitySeenAt).length;
    if (o.errors) pill.querySelector('span').textContent = `${o.errors} con fallos`;
    else if (o.warns) pill.querySelector('span').textContent = `${o.warns} aviso${o.warns > 1 ? 's' : ''}`;
    else if (unread) { pill.className = 'pill run'; pill.querySelector('span').textContent = `${unread} eventos nuevos`; }
    else pill.querySelector('span').textContent = 'Todo en orden';
    $('#refresh').classList.toggle('spin', !!d.summary.checking);
    alertSound(d);
    maskSensitive();
  }

  async function poll() {
    clearTimeout(pollTimer);
    try {
      paint(await Dash.api.status());
      failures = 0; sinPanelDesde = 0;
      $('#banner').hidden = true;
    } catch (_) {
      failures++;
      if (!sinPanelDesde) sinPanelDesde = Date.now();
      else if (Date.now() - sinPanelDesde > 45000) irAlDespertador();
      if (failures >= 2) {
        const b = $('#banner');
        b.hidden = false;
        b.textContent = `Sin conexión con el panel (LXC) · último dato ${Dash.data ? ago(Dash.data.timestamp) : 'nunca'} · reintentando`;
        $('#app').classList.add('alert-active');
        $('#app').dataset.alertCount = '1';
        $('#app').title = 'Sin conexión con el panel (LXC)';
        $('#overall').className = 'pill error';
        $('#overall span').textContent = 'Sin conexión';
      }
    }
    // La pestaña Red necesita reflejar los contadores muestreados cada 2 s por SystemSampler.
    // Es solo GET al estado en memoria; los checks de servicios conservan su propio intervalo.
    const pollSeconds = Dash.current === 'red' ? 2 : Dash.settings.pollSeconds;
    pollTimer = setTimeout(poll, Math.max(2, pollSeconds) * 1000);
  }

  async function checkNow() {
    $('#refresh').classList.add('spin');
    try { await Dash.api.check(); } catch (_) { /* el sondeo mostrará el error */ }
    setTimeout(poll, 1500);
    setTimeout(poll, 5000);
  }
  Dash.on('check', checkNow);
  Dash.on('refresh', () => poll());   // releer el estado sin lanzar los checks (p. ej. tras borrar registros)
  $('#refresh').addEventListener('click', checkNow);
  $('#recording').addEventListener('click', () => Dash.saveSettings({ recording: !Dash.settings.recording }));
  $('#overall').addEventListener('click', () => {
    const first = Dash.data && Dash.overall(Dash.data).list[0];
    // Sin avisos, la píldora («N eventos nuevos» / «Todo en orden») lleva a Actividad, el historial de eventos.
    if (first) Dash.go(...first.go); else show(shown(Dash.tabs.find(t => t.id === 'actividad') || {}) ? 'actividad' : visibleTabs()[0]?.id || 'inicio');
  });

  /* ---------- hoja de detalle ---------- */
  $('#sheet-close').addEventListener('click', () => Dash.sheet.close());
  $('#sheet').addEventListener('click', e => { if (e.target.id === 'sheet') Dash.sheet.close(); });

  /* ---------- reloj ---------- */
  function clock() {
    const n = new Date();
    const [hm, ap] = Dash.util.clock12(n);
    $('#clock-time').innerHTML = `${hm}<small>${ap}</small>`;
    $('#clock-date').textContent = n.toLocaleDateString('es-DO', { weekday: 'short', day: '2-digit', month: 'short' }).replace(/\./g, '');
    idleTick();
  }

  /* ---------- gestos: deslizar entre pestañas del rail ---------- */
  let sx = 0, sy = 0, st = 0;
  views.addEventListener('touchstart', e => { const t = e.touches[0]; sx = t.clientX; sy = t.clientY; st = Date.now(); }, { passive: true });
  views.addEventListener('touchend', e => {
    const t = e.changedTouches[0], dx = t.clientX - sx, dy = t.clientY - sy;
    if (Dash.sheet.isOpen || Date.now() - st > 600 || Math.abs(dx) < 80 || Math.abs(dy) > Math.abs(dx) * 0.6) return;
    if (e.target.closest('.chips')) return;
    if (e.target.closest('input, select, textarea, .range, [data-setting]')) return;   // no robar el arrastre a sliders/controles
    const tabs = visibleTabs();
    const i = tabs.findIndex(x => x.id === Dash.current);
    const next = tabs[i < 0 ? 0 : i + (dx < 0 ? 1 : -1)];
    if (next) show(next.id);
  }, { passive: true });

  /* ---------- inactividad y atenuación nocturna ---------- */
  const dimmer = $('#dimmer');
  function isNight() {
    const h = new Date().getHours(), { nightFrom: a, nightTo: b } = Dash.settings;
    return a > b ? h >= a || h < b : h >= a && h < b;
  }
  function idleTick() {
    const idle = Date.now() - lastTouch;
    const grabando = !!Dash.settings.recording;   // grabando: ni se atenúa ni salta a Inicio a mitad de toma
    const dim = !grabando && Dash.settings.nightDim && isNight() && idle > 60000;
    dimmer.style.opacity = dim ? 0.85 : 0;
    dimmer.style.pointerEvents = dim ? 'auto' : 'none';
    const autoHomeAfter = Math.max(1, Number(Dash.settings.autoHomeMinutes) || 5) * 60000;
    if (!grabando && Dash.settings.autoHome && idle >= autoHomeAfter && Dash.current !== railTabs[0].id) show(railTabs[0].id);
  }
  // Con la pantalla atenuada, el primer toque solo despierta (no activa nada debajo).
  dimmer.addEventListener('pointerdown', e => { e.preventDefault(); lastTouch = Date.now(); idleTick(); });
  ['pointerdown', 'keydown'].forEach(ev => document.addEventListener(ev, () => { lastTouch = Date.now(); }, { passive: true }));
  document.addEventListener('contextmenu', e => e.preventDefault());
  Dash.on('settings', idleTick);
  // Al ocultar o mostrar pestañas en Ajustes, la barra cambia sin esperar al siguiente sondeo.
  Dash.on('settings', () => {
    railTabs.forEach(t => { const b = rail.querySelector(`[data-tab="${t.id}"]`); if (b) b.hidden = !shown(t); });
    if (Dash.current && !sigueVisible(Dash.current)) show(visibleTabs()[0]?.id || 'inicio');
    railEdges();
  });
  Dash.on('settings', maskSensitive);
  Dash.on('sheet-render', maskSensitive);

  show(new URLSearchParams(location.search).get('tab') || railTabs[0].id);
  clock();
  setInterval(clock, 1000);
  poll();
})();
