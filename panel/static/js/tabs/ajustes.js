/* Pestaña Ajustes: preferencias de esta pantalla (se guardan en el navegador del kiosco). */
(function () {
  'use strict';
  const { esc } = Dash.util;

  const toggles = [
    ['autoHome', 'Volver a Inicio', () => `Tras ${Dash.settings.autoHomeMinutes} min sin tocar la pantalla`],
    ['nightDim', 'Atenuar de noche', () => `De ${Dash.settings.nightFrom}:00 a ${Dash.settings.nightTo}:00 · tocar despierta`],
  ];

  Dash.registerTab({
    id: 'ajustes', label: 'Ajustes', icon: Dash.icons.settings, order: 90, title: 'Ajustes de la pantalla',

    mount(el) {
      el.innerHTML = `
        <div class="set">
          <div class="card set-list scroll">
            <div data-k="toggles" class="set-list"></div>
            <label class="slider"><div class="row-main"><b>Brillo</b><small data-k="bright-label"></small></div>
              <input type="range" min="30" max="100" step="5" data-k="bright"></label>
          </div>
          <div class="card" style="display:flex;flex-direction:column;justify-content:space-between;gap:10px">
            <div><span class="label">Información</span>
              <div class="kv"><span>Equipo</span><b data-k="host">—</b></div>
              <div class="kv"><span>Dirección</span><b data-k="ip">—</b></div>
              <div class="kv"><span>Versión</span><b data-k="ver">—</b></div></div>
            <div class="actions">
              <button class="btn" data-action="fullscreen" type="button">${Dash.icons.expand} Pantalla completa</button>
              <button class="btn" data-action="reload" type="button">${Dash.icons.reload} Recargar</button>
            </div>
          </div>
        </div>`;
      const paint = () => {
        el.querySelector('[data-k="toggles"]').innerHTML = toggles.map(([key, label, sub]) => `
          <button class="toggle" data-toggle="${key}" role="switch" aria-checked="${!!Dash.settings[key]}" type="button">
            <div class="row-main"><b>${esc(label)}</b><small>${esc(sub())}</small></div><span class="switch"></span></button>`).join('');
        el.querySelector('[data-k="bright"]').value = Dash.settings.brightness;
        el.querySelector('[data-k="bright-label"]').textContent = `${Dash.settings.brightness}% · atenuación por software`;
      };
      paint();
      Dash.on('settings', paint);
      el.addEventListener('click', e => {
        const t = e.target.closest('[data-toggle]');
        if (t) Dash.saveSettings({ [t.dataset.toggle]: !Dash.settings[t.dataset.toggle] });
        const a = e.target.closest('[data-action]');
        if (a?.dataset.action === 'reload') location.reload();
        if (a?.dataset.action === 'fullscreen') {
          if (document.fullscreenElement) document.exitFullscreen?.(); else document.documentElement.requestFullscreen?.();
        }
      });
      el.querySelector('[data-k="bright"]').addEventListener('input', e => Dash.saveSettings({ brightness: +e.target.value }));
    },

    render(d, el) {
      el.querySelector('[data-k="host"]').textContent = d.host;
      el.querySelector('[data-k="ip"]').textContent = d.ip ? `${d.ip}:${location.port || 80}` : location.host;
      el.querySelector('[data-k="ver"]').textContent = d.version + (Dash.demo ? ' · demo' : '');
    },
  });
})();
