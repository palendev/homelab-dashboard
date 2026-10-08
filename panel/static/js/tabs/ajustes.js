/* Pestaña Ajustes (docs/diseno/01-ajustes.webp). Se guardan en el servidor (/api/settings) y los
   comparten la pantalla del rack y el iPad. Cambiar ajustes de seguridad pide el PIN actual. */
(function () {
  'use strict';
  const { esc } = Dash.util;
  const I = Dash.icons;
  const OWNER = 'ajustes';
  const SECURITY = ['requestPin', 'confirmRestart', 'confirmShutdown', 'newPin'];
  const defaults = { checkInterval: 30, manualRefreshSeconds: 5, requestPin: true, brightness: 78, nightMode: true, theme: 'dark',
    recording: false, retentionDays: 30, alertSound: false, notificationChannel: 'screen', confirmRestart: true, confirmShutdown: true };
  let dirty = {}, status = '';
  let pinFlow = null;          // { step: 'current'|'new'|'repeat', current, next, pin, reason }

  const val = k => (k in dirty ? dirty[k] : Dash.settings[k] ?? defaults[k]);
  const row = (icon, title, sub, control, attrs = '') => `<div class="setting-row" ${attrs}>${I[icon]}<span class="row-main"><b>${esc(title)}</b><small>${esc(sub)}</small></span>${control}<span class="chev">›</span></div>`;
  const toggle = k => `<button class="switch-btn" data-toggle="${k}" role="switch" aria-checked="${!!val(k)}" type="button"><span class="switch"></span></button>`;
  const select = (k, opts) => `<select class="setting-select" data-setting="${k}">${opts.map(([v, l]) => `<option value="${v}" ${String(val(k)) === String(v) ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
  const seg = (k, opts) => `<div class="seg">${opts.map(([v, l]) => `<button data-seg="${k}" data-value="${v}" aria-pressed="${String(val(k)) === String(v)}" type="button">${l}</button>`).join('')}</div>`;
  const card = (icon, title, sub, body) => `<section class="settings-card"><header><i>${I[icon]}</i><div><b>${title}</b><small>${sub}</small></div></header>${body}</section>`;

  function page() {
    return `<div class="settings-page">
      <div class="settings-grid">
        ${card('search', 'Comprobación', 'Configuración del monitoreo de servicios',
          row('clock', 'Intervalo de comprobación', 'Frecuencia de verificación de servicios', select('checkInterval', [[15, '15 s'], [30, '30 s'], [60, '60 s'], [120, '2 min']]))
          + row('restart', 'Tiempo de refresco manual', 'Caché antes de nueva comprobación', select('manualRefreshSeconds', [[2, '2 s'], [5, '5 s'], [10, '10 s'], [30, '30 s']])))}
        ${card('shield', 'Seguridad', 'Protege el acceso y las acciones críticas',
          row('lock', 'Solicitar PIN para reiniciar y apagar', 'Requiere PIN en acciones críticas', toggle('requestPin'))
          + row('lock', 'Cambiar PIN', 'PIN actual configurado', `<button class="pin-dots" data-pin-change type="button"><i></i><i></i><i></i><i></i></button>`))}
        ${card('monitor', 'Pantalla', 'Preferencias de visualización',
          row('sun', 'Brillo pantalla', 'Ajusta el brillo de la interfaz', `<input class="range" data-setting="brightness" type="range" min="30" max="100" value="${val('brightness')}"><span class="range-val" data-k="bright">${val('brightness')} %</span>`)
          + row('moon', 'Modo nocturno', 'Atenúa la pantalla de noche', toggle('nightMode'))
          + row('palette', 'Tema', 'Apariencia de la interfaz', seg('theme', [['dark', 'Oscuro'], ['contrast', 'Contraste alto']])))}
        ${card('camera', 'Grabación', 'Opciones de privacidad y grabación',
          row('eyeOff', 'Ocultar IPs al grabar', 'Enmascara direcciones IP en capturas', toggle('recording'))
          + row('list', 'Conservar eventos', 'Tiempo de retención del historial', select('retentionDays', [[7, '7 días'], [30, '30 días'], [90, '90 días']])))}
        ${card('bell', 'Notificaciones', 'Alertas en esta pantalla · sin Internet',
          row('speaker', 'Sonido de alertas', 'Reproduce sonido en nuevas alertas', toggle('alertSound'))
          + row('bell', 'Canal de notificaciones', 'Dónde mostrar las alertas', seg('notificationChannel', [['screen', 'Pantalla'], ['sound', 'Sonido']])))}
        ${card('alert', 'Acciones críticas', 'Gestión de operaciones de alto riesgo',
          row('power', 'Confirmar reinicio', 'Mantener pulsado para reiniciar', toggle('confirmRestart'))
          + row('trash', 'Confirmar apagado', 'Mantener pulsado para apagar', toggle('confirmShutdown')))}
      </div>
      <div class="settings-footer">
        <button class="save" data-save type="button">${I.save}<span><b>Guardar cambios</b><small data-k="status">Aplicar la configuración actual</small></span></button>
        <button data-reset type="button">${I.restart}<span><b>Restablecer</b><small>Volver a valores por defecto</small></span></button>
      </div></div>`;
  }

  /* Teclado numérico para el PIN (cambiar PIN o confirmar ajustes de seguridad). */
  function pinSheet(msg = '') {
    const f = pinFlow;
    const title = f.step === 'current' ? 'PIN actual' : f.step === 'new' ? 'Nuevo PIN' : 'Repite el nuevo PIN';
    const text = f.reason === 'save' ? 'Los ajustes de seguridad necesitan el PIN actual.' : f.step === 'current' ? 'Para cambiar el PIN, primero introduce el actual.' : 'Entre 4 y 12 dígitos.';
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
    if (securityTouched && currentPin === undefined && Dash.settings.requestPin !== false) {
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
    el.querySelector('[data-k="status"]').textContent = status;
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
      el.addEventListener('click', e => {
        const t = e.target.closest('[data-toggle]');
        if (t) { const v = t.getAttribute('aria-checked') !== 'true'; t.setAttribute('aria-checked', String(v)); dirty[t.dataset.toggle] = v; }
        const s = e.target.closest('[data-seg]');
        if (s) {
          dirty[s.dataset.seg] = s.dataset.value;
          el.querySelectorAll(`[data-seg="${s.dataset.seg}"]`).forEach(b => b.setAttribute('aria-pressed', String(b === s)));
        }
        if (t || s) document.getElementById('tab-sub').textContent = 'Cambios sin guardar';
        if (e.target.closest('[data-pin-change]')) { pinFlow = { step: 'current', reason: 'change', pin: '' }; Dash.sheet.open(pinSheet(), OWNER); }
        if (e.target.closest('[data-save]')) save(el);
        if (e.target.closest('[data-reset]')) {
          dirty = { ...defaults }; delete dirty.recording;
          el.innerHTML = page();
          document.getElementById('tab-sub').textContent = 'Valores por defecto · pulsa Guardar';
        }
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

    render(d, el) {
      if (Object.keys(dirty).length || el.contains(document.activeElement)) return;
      el.innerHTML = page();
    },
  });
})();
