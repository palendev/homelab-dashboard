/* Ajustes compartidos por el servidor entre la pantalla del rack y el iPad. */
(function () {
  'use strict';
  const { esc } = Dash.util;
  let dirty = {}, currentPin = '';
  const defaults = { checkInterval: 30, manualRefreshSeconds: 5, requestPin: true, brightness: 78, nightMode: true,
    theme: 'dark', recording: false, retentionDays: 30, alertSound: false, notificationChannel: 'screen', confirmRestart: true, confirmShutdown: true };
  const toggles = (keys, values = Dash.settings) => keys.map(([key, label, sub]) => `
    <button class="setting-row" data-toggle="${key}" role="switch" aria-checked="${!!values[key]}" type="button">
      <span class="setting-symbol">${Dash.icons[key] || Dash.icons.settings}</span><span class="row-main"><b>${esc(label)}</b><small>${esc(sub)}</small></span><span class="switch"></span></button>`).join('');
  function options(key, choices, value) { return `<select class="setting-select" data-setting="${key}">${choices.map(([v, label]) => `<option value="${v}" ${String(value) === String(v) ? 'selected' : ''}>${label}</option>`).join('')}</select>`; }

  Dash.registerTab({
    id: 'ajustes', label: 'Ajustes', icon: Dash.icons.settings, order: 90, title: 'Ajustes', rail: true,
    mount(el) {
      el.innerHTML = `<div class="settings-page">
        <div class="settings-grid scroll">
          <section class="settings-card"><header><i>${Dash.icons.refresh}</i><div><b>Comprobación</b><small>Monitoreo local</small></div></header>
            <div class="setting-line"><span>Intervalo de comprobación</span>${options('checkInterval', [[15,'15 s'],[30,'30 s'],[60,'60 s'],[120,'2 min']], Dash.settings.checkInterval || defaults.checkInterval)}</div>
            <div class="setting-line"><span>Refresco manual</span>${options('manualRefreshSeconds', [[2,'2 s'],[5,'5 s'],[10,'10 s'],[30,'30 s']], Dash.settings.manualRefreshSeconds || defaults.manualRefreshSeconds)}</div>
          </section>
          <section class="settings-card"><header><i>${Dash.icons.lock}</i><div><b>Seguridad</b><small>Acciones protegidas con PIN</small></div></header>
            ${toggles([['requestPin','Solicitar PIN para acciones','Encender, apagar y reiniciar']])}
            <div class="pin-change"><input data-setting="currentPin" type="password" inputmode="numeric" placeholder="PIN actual" autocomplete="off"><input data-setting="newPin" type="password" inputmode="numeric" placeholder="Nuevo PIN · 4–12 dígitos" autocomplete="new-password"></div>
          </section>
          <section class="settings-card"><header><i>${Dash.icons.monitor}</i><div><b>Pantalla</b><small>Preferencias de visualización</small></div></header>
            <label class="setting-line range-line"><span>Brillo de interfaz <b data-brightness>${Dash.settings.brightness || defaults.brightness}%</b></span><input data-setting="brightness" type="range" min="20" max="100" value="${Dash.settings.brightness || defaults.brightness}"></label>
            ${toggles([['nightMode','Modo nocturno','Atenúa la pantalla en reposo']])}
            <div class="setting-line"><span>Tema</span>${options('theme', [['dark','Oscuro'],['contrast','Contraste alto']], Dash.settings.theme || 'dark')}</div>
          </section>
          <section class="settings-card"><header><i>${Dash.icons.eye}</i><div><b>Grabación</b><small>Privacidad e historial local</small></div></header>
            ${toggles([['recording','Ocultar IPs al grabar','Enmascara IPv4 y MAC en todas las pestañas']])}
            <div class="setting-line"><span>Conservar eventos</span>${options('retentionDays', [[7,'7 días'],[30,'30 días'],[90,'90 días']], Dash.settings.retentionDays || 30)}</div>
          </section>
          <section class="settings-card"><header><i>${Dash.icons.alert}</i><div><b>Notificaciones</b><small>Alertas en este navegador</small></div></header>
            ${toggles([['alertSound','Sonido de alertas','Reproduce un tono en alertas nuevas']])}
            <div class="setting-line"><span>Canal</span>${options('notificationChannel', [['screen','Pantalla'],['sound','Sonido']], Dash.settings.notificationChannel || 'screen')}</div>
            <small class="local-only">Solo opciones locales · sin servicios externos</small>
          </section>
          <section class="settings-card"><header><i>${Dash.icons.power}</i><div><b>Acciones críticas</b><small>Confirmación antes de actuar</small></div></header>
            ${toggles([['confirmRestart','Confirmar reinicio','Solicita una confirmación adicional'],['confirmShutdown','Confirmar apagado','Solicita una confirmación adicional']])}
          </section>
        </div>
        <div class="settings-footer"><span data-save-status>Los cambios se aplican a todas las pantallas</span><button class="btn" data-reset type="button">${Dash.icons.reload} Restablecer</button><button class="btn primary" data-save type="button">${Dash.icons.check} Guardar cambios</button></div>
      </div>`;
      el.addEventListener('change', e => {
        const input = e.target.closest('[data-setting]');
        if (!input || ['currentPin','newPin'].includes(input.dataset.setting)) return;
        const key = input.dataset.setting, value = input.type === 'range' ? Number(input.value) : input.value;
        dirty[key] = value;
        if (key === 'brightness') el.querySelector('[data-brightness]').textContent = `${value}%`;
        el.querySelector('[data-save-status]').textContent = 'Cambios sin guardar';
      });
      el.addEventListener('click', async e => {
        const toggle = e.target.closest('[data-toggle]');
        if (toggle) {
          const key = toggle.dataset.toggle, value = toggle.getAttribute('aria-checked') !== 'true';
          toggle.setAttribute('aria-checked', String(value)); dirty[key] = value;
          el.querySelector('[data-save-status]').textContent = 'Cambios sin guardar';
        }
        const save = e.target.closest('[data-save]');
        if (save) {
          const pin = el.querySelector('[data-setting="currentPin"]').value;
          const newPin = el.querySelector('[data-setting="newPin"]').value;
          if (newPin) dirty.newPin = newPin;
          const securityTouched = ['requestPin','confirmRestart','confirmShutdown','newPin'].some(k => k in dirty);
          try {
            save.disabled = true;
            await Dash.saveSettings(dirty, securityTouched ? pin : undefined);
            dirty = {}; currentPin = '';
            el.querySelector('[data-setting="currentPin"]').value = '';
            el.querySelector('[data-setting="newPin"]').value = '';
            el.querySelector('[data-save-status]').textContent = 'Cambios guardados en el servidor';
          } catch (error) { el.querySelector('[data-save-status]').textContent = error.message; }
          finally { save.disabled = false; }
        }
        if (e.target.closest('[data-reset]')) {
          dirty = { ...defaults };
          for (const [key, value] of Object.entries(defaults)) {
            const control = el.querySelector(`[data-setting="${key}"]`);
            if (control) control.value = String(value);
            const button = el.querySelector(`[data-toggle="${key}"]`);
            if (button) button.setAttribute('aria-checked', String(value));
          }
          el.querySelector('[data-brightness]').textContent = `${defaults.brightness}%`;
          el.querySelector('[data-save-status]').textContent = 'Valores predeterminados listos para guardar';
        }
      });
    },
    render(d, el) {
      const v = d.settings || {};
      el.querySelectorAll('[data-setting]').forEach(input => {
        if (['currentPin','newPin'].includes(input.dataset.setting) || input === document.activeElement || input.dataset.setting in dirty) return;
        const value = v[input.dataset.setting];
        if (value != null) input.value = String(value);
      });
      el.querySelectorAll('[data-toggle]').forEach(button => {
        const key = button.dataset.toggle;
        if (!(key in dirty) && v[key] != null) button.setAttribute('aria-checked', String(!!v[key]));
      });
      const brightness = el.querySelector('[data-brightness]');
      if (brightness) brightness.textContent = `${v.brightness ?? defaults.brightness}%`;
    },
  });
})();
