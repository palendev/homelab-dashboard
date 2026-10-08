/* Pestaña Ajustes (docs/diseno/01-ajustes.webp). Se guardan en el servidor (/api/settings) y los
   comparten la pantalla del rack y el iPad. Cambiar ajustes de seguridad pide el PIN actual. */
(function () {
  'use strict';
  const { esc } = Dash.util;
  const I = Dash.icons;
  const OWNER = 'ajustes';
  const SECURITY = ['requestPin', 'confirmRestart', 'confirmShutdown', 'newPin'];
  const defaults = { checkInterval: 30, manualRefreshSeconds: 5, requestPin: true, brightness: 78, nightMode: true, theme: 'dark',
    recording: false, retentionDays: 30, alertSound: false, confirmRestart: true, confirmShutdown: true };
  let dirty = {}, status = '';
  let pinFlow = null;          // { step: 'current'|'new'|'repeat', current, next, pin, reason }

  const val = k => (k in dirty ? dirty[k] : Dash.settings[k] ?? defaults[k]);
  const row = (icon, title, sub, control) => `<div class="setting-row">${I[icon]}<span class="row-main"><b>${esc(title)}</b><small>${esc(sub)}</small></span>${control}</div>`;
  const toggle = k => `<button class="switch-btn" data-toggle="${k}" role="switch" aria-checked="${!!val(k)}" type="button"><span class="switch"></span></button>`;
  const select = (k, opts) => `<select class="setting-select" data-setting="${k}">${opts.map(([v, l]) => `<option value="${v}" ${String(val(k)) === String(v) ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
  const seg = (k, opts) => `<div class="seg">${opts.map(([v, l]) => `<button data-seg="${k}" data-value="${v}" aria-pressed="${String(val(k)) === String(v)}" type="button">${l}</button>`).join('')}</div>`;
  const card = (icon, title, sub, body, cls = '') => `<section class="settings-card ${cls}"><header><i>${I[icon]}</i><div><b>${title}</b><small>${sub}</small></div></header>${body}</section>`;

  function page() {
    return `<div class="settings-page">
      <div class="settings-grid">
        ${card('search', 'Comprobación', 'Monitoreo de páginas, APIs y servidores',
          row('clock', 'Intervalo de comprobación', 'Frecuencia de verificación de servicios', select('checkInterval', [[15, '15 s'], [30, '30 s'], [60, '60 s'], [120, '2 min']]))
          + row('restart', 'Tiempo de refresco manual', 'Caché antes de nueva comprobación', select('manualRefreshSeconds', [[2, '2 s'], [5, '5 s'], [10, '10 s'], [30, '30 s']])))}
        ${card('shield', 'Seguridad', 'Protege el acceso y las acciones críticas',
          row('lock', 'Solicitar PIN para reiniciar y apagar', 'Requiere PIN en acciones críticas', toggle('requestPin'))
          + row('lock', 'Cambiar PIN', 'Pide el actual y el nuevo dos veces', `<button class="pin-dots" data-pin-change type="button"><i></i><i></i><i></i><i></i><span class="chev">›</span></button>`))}
        ${card('monitor', 'Pantalla', 'Preferencias de visualización',
          row('sun', 'Brillo pantalla', 'Ajusta el brillo de la interfaz', `<input class="range" data-setting="brightness" type="range" min="30" max="100" value="${val('brightness')}"><span class="range-val" data-k="bright">${val('brightness')} %</span>`)
          + row('moon', 'Modo nocturno', 'Atenúa la pantalla de noche', toggle('nightMode'))
          + row('palette', 'Tema', 'Apariencia de la interfaz', seg('theme', [['dark', 'Oscuro'], ['contrast', 'Contraste alto']])), 'tall')}
        ${card('camera', 'Grabación', 'Privacidad al grabar para el canal',
          row('eyeOff', 'Ocultar IPs y MAC', 'También con el ojo de arriba', toggle('recording')), 'short')}
        ${card('alert', 'Acciones críticas', 'Gestión de operaciones de alto riesgo',
          row('power', 'Confirmar reinicio', 'Mantener pulsado para reiniciar', toggle('confirmRestart'))
          + row('trash', 'Confirmar apagado', 'Mantener pulsado para apagar', toggle('confirmShutdown')))}
        ${card('bell', 'Notificaciones', 'Alertas e historial',
          row('speaker', 'Sonido de alertas', 'Pitido al aparecer un fallo nuevo', toggle('alertSound'))
          + row('list', 'Conservar eventos', 'Historial de Actividad', select('retentionDays', [[7, '7 días'], [30, '30 días'], [90, '90 días']])))}
      </div></div>`;
  }
  // Guardar y Restablecer van junto al título: así las filas de abajo tienen altura de dedo.
  const actions = () => Dash.setHeading(OWNER, `<div class="settings-actions">
      <button class="btn primary" data-save type="button">${I.save} Guardar</button>
      <button class="btn" data-reset type="button">${I.restart} Restablecer</button></div>`);

  /* Teclado numérico para el PIN (cambiar PIN o confirmar ajustes de seguridad). */
  function pinSheet(msg = '') {
    const f = pinFlow;
    const title = f.step === 'current' ? 'PIN actual' : f.step === 'new' ? 'Nuevo PIN' : 'Repite el nuevo PIN';
    const text = f.reason === 'save' ? 'Los ajustes de seguridad (PIN y confirmaciones) siempre necesitan el PIN actual.' : f.step === 'current' ? 'Para cambiar el PIN, primero introduce el actual.' : 'Entre 4 y 12 dígitos.';
    const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'Borrar', '0', 'C'];
    return `<div class="confirm"><div>
        <div class="label">Seguridad</div><h2>${title}</h2><p>${esc(text)}</p>
        <div class="pin-display">${Array.from({ length: Math.max(4, f.pin.length) }, (_, i) => `<i class="${i < f.pin.length ? 'on' : ''}"></i>`).join('')}</div>
        ${msg ? `<p class="err">${esc(msg)}</p>` : ''}</div>
      <div class="pin-pad">${keys.map(k => `<button class="pin-key ${/\d/.test(k) ? '' : 'fn'}" data-key="${k}" type="button">${k}</button>`).join('')}</div>
      <div class="actions"><button class="btn" data-act="cancel" type="button">Cancelar</button>
        <button class="btn primary" data-act="next" type="button">${f.step === 'repeat' || f.reason === 'save' ? 'Guardar' : 'Siguiente'}</button></div></div>`;
  }

  async function save(el, currentPin) {
    const securityTouched = SECURITY.some(k => k in dirty);
    // Siempre: aunque «Solicitar PIN» esté apagado, nadie puede reactivarlo/cambiarlo sin el PIN.
    if (securityTouched && currentPin === undefined) {
      pinFlow = { step: 'current', reason: 'save', pin: '' };
      return Dash.sheet.open(pinSheet(), OWNER);
    }
    try {
      await Dash.saveSettings(dirty, securityTouched ? currentPin : undefined);
      dirty = {}; status = 'Cambios guardados en el servidor';
      Dash.sheet.close(); Dash.toast('Ajustes guardados', 'ok');
    } catch (err) {
      status = err.message;
      if (pinFlow) { pinFlow.pin = ''; pinFlow.step = 'current'; return Dash.sheet.update(pinSheet(err.message), OWNER); }
      Dash.toast(err.message, 'error');
    }
    document.getElementById('tab-sub').textContent = status;
  }

  Dash.registerTab({
    id: 'ajustes', label: 'Ajustes', icon: I.gear, order: 90, rail: true,
    subtitle: () => Object.keys(dirty).length ? 'Cambios sin guardar' : '',

    mount(el) {
      el.innerHTML = page();
      el.addEventListener('input', e => {
        const input = e.target.closest('[data-setting]');
        if (!input) return;
        const k = input.dataset.setting;
        dirty[k] = input.type === 'range' ? Number(input.value) : input.value;
        if (k === 'brightness') el.querySelector('[data-k="bright"]').textContent = `${input.value} %`;
        document.getElementById('tab-sub').textContent = 'Cambios sin guardar';
      });
      document.getElementById('heading-slot').addEventListener('click', e => {
        if (Dash.current !== OWNER) return;
        if (e.target.closest('[data-save]')) save(el);
        if (e.target.closest('[data-reset]')) {
          dirty = { ...defaults }; delete dirty.recording;
          el.innerHTML = page();
          document.getElementById('tab-sub').textContent = 'Valores por defecto · pulsa Guardar';
        }
      });
      el.addEventListener('click', e => {
        // Tocar cualquier parte de una fila con interruptor lo cambia (objetivo táctil grande).
        const t = e.target.closest('[data-toggle]') || (!e.target.closest('button,select,input') && e.target.closest('.setting-row')?.querySelector('[data-toggle]'));
        if (t) { const v = t.getAttribute('aria-checked') !== 'true'; t.setAttribute('aria-checked', String(v)); dirty[t.dataset.toggle] = v; }
        const s = e.target.closest('[data-seg]');
        if (s) {
          dirty[s.dataset.seg] = s.dataset.value;
          el.querySelectorAll(`[data-seg="${s.dataset.seg}"]`).forEach(b => b.setAttribute('aria-pressed', String(b === s)));
        }
        if (t || s) document.getElementById('tab-sub').textContent = 'Cambios sin guardar';
        if (e.target.closest('[data-pin-change]')) { pinFlow = { step: 'current', reason: 'change', pin: '' }; Dash.sheet.open(pinSheet(), OWNER); }
      });
      document.getElementById('sheet-body').addEventListener('click', async e => {
        if (Dash.sheet.owner !== OWNER || !pinFlow) return;
        const key = e.target.closest('[data-key]')?.dataset.key;
        if (key) {
          pinFlow.pin = key === 'Borrar' ? pinFlow.pin.slice(0, -1) : key === 'C' ? '' : (pinFlow.pin + key).slice(0, 12);
          return Dash.sheet.update(pinSheet(), OWNER);
        }
        const act = e.target.closest('[data-act]')?.dataset.act;
        if (act === 'cancel') { pinFlow = null; return Dash.sheet.close(); }
        if (act !== 'next') return;
        const f = pinFlow;
        if (f.pin.length < 4) return Dash.sheet.update(pinSheet('Mínimo 4 dígitos'), OWNER);
        if (f.reason === 'save') { const pin = f.pin; return save(el, pin); }
        if (f.step === 'current') { f.current = f.pin; f.pin = ''; f.step = 'new'; return Dash.sheet.update(pinSheet(), OWNER); }
        if (f.step === 'new') { f.next = f.pin; f.pin = ''; f.step = 'repeat'; return Dash.sheet.update(pinSheet(), OWNER); }
        if (f.pin !== f.next) { f.pin = ''; f.step = 'new'; return Dash.sheet.update(pinSheet('Los PIN no coinciden'), OWNER); }
        dirty.newPin = f.next;
        const current = f.current;
        await save(el, current);
        delete dirty.newPin;
      });
      Dash.on('sheet-closed', () => { pinFlow = null; });
    },

    onShow() { actions(); },

    render(d, el) {
      actions();
      if (Object.keys(dirty).length || el.contains(document.activeElement)) return;
      el.innerHTML = page();
    },
  });
})();
