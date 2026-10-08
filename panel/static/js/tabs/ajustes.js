/* Ajustes (botón ⚙ de la barra superior, fuera del rail): pantalla, conexiones y el propio LXC. */
(function () {
  'use strict';
  const { esc, bytes, duration, ago } = Dash.util;
  const toggles = [
    ['autoHome', 'Volver a Inicio', () => `Tras ${Dash.settings.autoHomeMinutes} min sin tocar la pantalla`],
    ['nightDim', 'Atenuar de noche', () => `${Dash.settings.nightFrom}:00 a ${Dash.settings.nightTo}:00 · tocar despierta`],
    ['recording', 'Modo grabación', () => Dash.settings.recording ? 'IPs y MAC ocultas en pantalla' : 'Oculta IPs y MAC para grabar'],
  ];
  const NAMES = { proxmox: 'Proxmox', github: 'GitHub Actions', youtube: 'YouTube' };

  Dash.registerTab({
    id: 'ajustes', label: 'Ajustes', icon: Dash.icons.settings, order: 90, title: 'Ajustes y conexiones', rail: false,

    mount(el) {
      el.innerHTML = `
        <div class="set">
          <div class="card set-list scroll">
            <div data-k="toggles" class="set-list"></div>
            <div class="sub" style="white-space:normal;line-height:1.5;margin-top:2px">Brillo: botón trasero de la pantalla (pulsación corta).
              Pulsación larga gira la imagen 180°.</div>
            <div class="power-lock"><div class="row-main"><b>Acciones Proxmox</b><small data-k="lock-remaining">Bloqueadas</small></div>
              <button class="btn danger" data-action="lock-panel" type="button">Bloquear ahora</button></div>
            <div class="actions" style="margin-top:auto">
              <button class="btn" data-action="fullscreen" type="button">${Dash.icons.expand} Completa</button>
              <button class="btn" data-action="reload" type="button">${Dash.icons.reload} Recargar</button>
            </div>
          </div>
          <div class="card"><div class="card-head"><h2>Conexiones</h2><span class="label">integraciones</span></div>
            <div class="set-list" data-k="integrations"></div></div>
          <div class="card"><div class="card-head"><h2>Este panel</h2><span class="label" data-k="ver">—</span></div>
            <div class="kv"><span>Contenedor</span><b data-k="host">—</b></div>
            <div class="kv"><span>Dirección</span><b data-k="ip">—</b></div>
            <div class="kv"><span>Encendido</span><b data-k="uptime">—</b></div>
            <div class="kv"><span>CPU</span><b data-k="cpu">—</b></div>
            <div class="kv"><span>Memoria</span><b data-k="mem">—</b></div>
            <div class="kv"><span>Disco</span><b data-k="disk">—</b></div>
            <div class="kv"><span>Comprobaciones</span><b data-k="checks">—</b></div></div>
        </div>`;
      const paint = () => {
        el.querySelector('[data-k="toggles"]').innerHTML = toggles.map(([key, label, sub]) => `
          <button class="toggle" data-toggle="${key}" role="switch" aria-checked="${!!Dash.settings[key]}" type="button">
            <div class="row-main"><b>${esc(label)}</b><small>${esc(sub())}</small></div><span class="switch"></span></button>`).join('');
      };
      paint();
      Dash.on('settings', paint);
      const updateLock = () => {
        const label = el.querySelector('[data-k="lock-remaining"]');
        const remaining = Math.max(0, Math.ceil(((Dash.panelActions?.expiresAt?.() || 0) - Date.now()) / 1000));
        label.textContent = remaining ? `Desbloqueadas · ${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')} restantes` : 'Bloqueadas';
      };
      updateLock(); setInterval(updateLock, 1000); Dash.on('panel-actions', updateLock);
      el.addEventListener('click', e => {
        const t = e.target.closest('[data-toggle]');
        if (t) Dash.saveSettings({ [t.dataset.toggle]: !Dash.settings[t.dataset.toggle] });
        const a = e.target.closest('[data-action]')?.dataset.action;
        if (a === 'lock-panel') Dash.panelActions?.lock();
        if (a === 'reload') location.reload();
        if (a === 'fullscreen') document.fullscreenElement ? document.exitFullscreen?.() : document.documentElement.requestFullscreen?.();
        const go = e.target.closest('[data-go]');
        if (go) Dash.go(go.dataset.go);
      });
    },

    render(d, el) {
      const k = n => el.querySelector(`[data-k="${n}"]`);
      const p = d.panel;
      k('ver').textContent = 'v' + d.version + (Dash.demo ? ' · demo' : '');
      k('host').textContent = d.host;
      k('ip').textContent = d.ip ? `${d.ip}:${location.port || 80}` : location.host;
      k('uptime').textContent = duration(p.uptime);
      k('cpu').textContent = `${p.cpu}% · ${p.cores} núcleos`;
      k('mem').textContent = `${bytes(p.memory.used)} / ${bytes(p.memory.total)}`;
      k('disk').textContent = p.disks[0] ? `${p.disks[0].percent}% de ${bytes(p.disks[0].total)}` : '—';
      k('checks').textContent = `${d.checks.length} · cada ${d.summary.interval} s`;
      const tabOf = { proxmox: 'proxmox', github: 'workflows', youtube: 'canal' };
      k('integrations').innerHTML = Object.entries(d.integrations).map(([key, i]) => {
        const lvl = !i.configured ? '' : i.ok ? 'ok' : i.ok === false ? 'warn' : 'run';
        const text = !i.configured ? 'Sin configurar' : i.ok ? `OK · ${ago(i.updated_at)}` : i.ok === false ? 'Error' : 'Conectando';
        return `<button class="row" data-go="${tabOf[key]}" type="button"><i class="dot ${lvl}"></i>
          <div class="row-main"><b>${NAMES[key] || key}</b><small>${esc(i.error || (i.configured ? 'Permisos correctos' : 'Falta config o secreto'))}</small></div>
          <span class="row-end ${lvl ? 't-' + lvl : 't-dim'}">${text}</span></button>`;
      }).join('');
    },
  });
})();
