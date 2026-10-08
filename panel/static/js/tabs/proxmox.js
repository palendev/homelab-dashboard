/* Pestaña Proxmox: nodos (LAB01…), VMs y LXC con su estado, y almacenamiento. Solo lectura. */
(function () {
  'use strict';
  const { esc, bytes, duration, level, levelColor, clamp, setup } = Dash.util;
  let filter = 'all';
  let actionToken = '', actionExpiry = 0, pinValue = '';
  let selectedGuest = null;
  const OWNER = 'proxmox';
  const pct = (a, b) => b ? Math.round(a / b * 100) : 0;
  const bar = (label, value, text) => `<div><div class="kv" style="margin:0"><span>${label}</span><b>${text}</b></div>
    <div class="meter"><i style="width:${clamp(value)}%;background:${levelColor(level(value))}"></i></div></div>`;
  const protectedIds = () => Dash.data?.integrations?.proxmox?.data?.protected || [];

  function detail(g) {
    selectedGuest = g;
    const cpu = Math.round((g.cpu || 0) * 100);
    return `<div class="label">${g.type === 'lxc' ? 'Contenedor LXC' : 'Máquina virtual'} · nodo ${esc(g.node)}</div>
      <h2><i class="dot ${g.status === 'running' ? 'ok' : 'warn'}"></i>${g.vmid} · ${esc(g.name || '')}</h2>
      ${g.tags ? `<div>${String(g.tags).split(/[;,]/).map(t => `<span class="tag brand">${esc(t)}</span>`).join(' ')}</div>` : ''}
      <div class="sheet-grid">
        <div><span class="label">Estado</span><b class="${g.status === 'running' ? 't-ok' : 't-warn'}">${g.status === 'running' ? 'Encendido' : 'Apagado'}</b></div>
        <div><span class="label">IP</span><b>${esc((g.ips || []).join(' · ') || 'No detectada')}</b></div>
        <div><span class="label">CPU</span><b>${cpu}% de ${g.maxcpu || '—'}</b></div>
        <div><span class="label">Memoria</span><b>${bytes(g.mem)} / ${bytes(g.maxmem)}</b></div>
        <div><span class="label">Encendido</span><b>${g.status === 'running' ? duration(g.uptime) : '—'}</b></div>
      </div>
      ${g.name === 'homelab-panel' ? '<div class="note">Apagar este LXC desconectará esta pantalla.</div>' : ''}
      <div class="actions power-actions">${Date.now() < actionExpiry ? powerButtons(g) : `<button class="btn primary" data-action="unlock" type="button">${Dash.settings.requestPin === false ? 'Habilitar acciones' : 'Desbloquear acciones con PIN'}</button>`}
        <button class="btn" data-action="close" type="button">Cerrar</button></div>`;
  }

  function powerButtons(g) {
    const allowed = g.status === 'running' ? [['shutdown', 'Apagar'], ['reboot', 'Reiniciar']] : [['start', 'Encender']];
    return allowed.map(([op, label]) => {
      const critical = protectedIds().includes(Number(g.vmid)) || (op === 'shutdown' && Dash.settings.confirmShutdown !== false) || (op === 'reboot' && Dash.settings.confirmRestart !== false);
      return `<button class="btn ${op === 'shutdown' ? 'danger' : 'primary'}" data-power="${op}" data-critical="${critical}" type="button">${label}${critical ? ' · mantener 2 s' : ''}</button>`;
    }).join('');
  }

  function pinSheet() {
    return `<div class="label">PanelOperador</div><h2>Introduce el PIN</h2><p class="sub">${'•'.repeat(pinValue.length) || 'PIN del panel'}</p>
      <div class="pin-pad">${['1','2','3','4','5','6','7','8','9','⌫','0','OK'].map(k => `<button class="pin-key" data-pin="${k}" type="button">${k}</button>`).join('')}</div>
      <button class="btn" data-action="cancel-pin" type="button">Cancelar</button>`;
  }
  Dash.panelActions = {
    expiresAt: () => actionExpiry,
    async lock() {
      if (actionToken) { try { await Dash.api.post('/api/lock', { token: actionToken }); } catch (_) {} }
      actionToken = ''; actionExpiry = 0;
      if (selectedGuest && Dash.sheet.owner === OWNER) Dash.sheet.update(detail(selectedGuest), OWNER);
      Dash.emit('panel-actions');
    },
  };

  Dash.registerTab({
    id: 'proxmox', label: 'Proxmox', icon: Dash.icons.server, order: 50, title: 'Proxmox · nodos, VMs y LXC',

    badge(d) {
      const nodes = d.integrations.proxmox?.data?.nodes || [];
      const off = nodes.filter(n => n.status !== 'online').length;
      return off ? { n: off, level: 'error' } : null;
    },

    mount(el) {
      el.innerHTML = '<div data-k="body" style="height:100%"></div>';
      el.addEventListener('click', e => {
        const chip = e.target.closest('[data-filter]');
        if (chip) { filter = chip.dataset.filter; return this.render(Dash.data, el); }
        const opButton = e.target.closest('[data-guest-op]');
        if (opButton) {
          const guest = Dash.data.integrations.proxmox.data.guests.find(x => `${x.node}/${x.vmid}` === opButton.dataset.guestOp);
          if (guest) Dash.sheet.open(detail(guest), OWNER);
          return;
        }
        const g = e.target.closest('[data-guest]');
        if (g) {
          const guest = Dash.data.integrations.proxmox.data.guests.find(x => `${x.node}/${x.vmid}` === g.dataset.guest);
          if (guest) Dash.sheet.open(detail(guest), OWNER);
        }
      });
      const actionArea = document.getElementById('sheet-body');
      let holdTimer = null;
      actionArea.addEventListener('pointerdown', e => {
        const b = e.target.closest('[data-power]');
        if (!b) return;
        if (b.dataset.critical === 'true') {
          b.dataset.holding = 'true';
          holdTimer = setTimeout(() => { b.dataset.confirmed = 'true'; b.textContent = 'Confirmado · toca para ejecutar'; }, 2000);
        }
      });
      ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => actionArea.addEventListener(ev, () => { clearTimeout(holdTimer); holdTimer = null; }));
      actionArea.addEventListener('click', async e => {
        const pin = e.target.closest('[data-pin]');
        if (pin) {
          const key = pin.dataset.pin;
          pinValue = key === '⌫' ? pinValue.slice(0, -1) : key === 'OK' ? pinValue : (pinValue + key).slice(0, 12);
          if (key === 'OK') {
            try { const r = await Dash.api.post('/api/unlock', { pin: pinValue }); actionToken = r.token; actionExpiry = Date.now() + r.expires_in * 1000; pinValue = ''; Dash.sheet.update(detail(selectedGuest), OWNER); Dash.emit('panel-actions'); }
            catch (err) { pinValue = ''; Dash.sheet.update(`<h2>PIN rechazado</h2><p class="err">${esc(err.message)}</p>${pinSheet()}`, OWNER); }
          } else Dash.sheet.update(pinSheet(), OWNER);
          return;
        }
        if (e.target.closest('[data-action="unlock"]')) {
          if (Dash.settings.requestPin === false) {
            try { const r = await Dash.api.post('/api/unlock', {}); actionToken = r.token; actionExpiry = Date.now() + r.expires_in * 1000; Dash.sheet.update(detail(selectedGuest), OWNER); Dash.emit('panel-actions'); }
            catch (err) { Dash.sheet.update(`<h2>No se pudieron habilitar las acciones</h2><p class="err">${esc(err.message)}</p>`, OWNER); }
          } else { pinValue = ''; Dash.sheet.update(pinSheet(), OWNER); }
          return;
        }
        if (e.target.closest('[data-action="cancel-pin"]')) { Dash.sheet.update(detail(selectedGuest), OWNER); return; }
        const button = e.target.closest('[data-power]');
        if (button) {
          if (button.dataset.critical === 'true' && button.dataset.confirmed !== 'true') { button.textContent = 'Mantén pulsado 2 s'; return; }
          const op = button.dataset.power;
          const verb = { shutdown: 'Apagar', reboot: 'Reiniciar', start: 'Encender', stop: 'Forzar apagado de' }[op];
          if (!confirm(`${verb} ${selectedGuest.name || selectedGuest.vmid}?`)) return;
          button.disabled = true;
          try { await Dash.api.post('/api/action', { token: actionToken, kind: 'proxmox.power', node: selectedGuest.node, vmid: selectedGuest.vmid, op, critical_confirm: button.dataset.critical === 'true', confirmed_force: op === 'stop' });
            Dash.sheet.update(`<h2>Acción enviada</h2><p>${esc(op)} · ${esc(selectedGuest.name || selectedGuest.vmid)}</p><button class="btn" data-action="close" type="button">Cerrar</button>`, OWNER);
            if (op === 'shutdown') setTimeout(() => {
              const latest = Dash.data?.integrations?.proxmox?.data?.guests?.find(g => g.vmid === selectedGuest?.vmid && g.node === selectedGuest?.node);
              if (latest?.status === 'running' && Date.now() < actionExpiry) Dash.sheet.update(`<h2>El equipo sigue encendido</h2><p>El apagado ordenado lleva 60 segundos pendiente.</p><button class="btn danger" data-power="stop" data-critical="${protectedIds().includes(Number(selectedGuest.vmid))}" type="button">Forzar apagado · confirmar</button>`, OWNER);
            }, 60000);
            setTimeout(() => Dash.emit('check'), 1000);
          } catch (err) { alert(err.message); button.disabled = false; }
        }
      });
      actionArea.addEventListener('click', e => {
        if (Dash.sheet.owner === OWNER && e.target.closest('[data-action="close"]')) Dash.sheet.close();
      });
    },

    render(d, el) {
      const it = d.integrations.proxmox;
      const body = el.querySelector('[data-k="body"]');
      if (!it?.data) {
        body.innerHTML = setup(it, {
          title: 'Proxmox', what: 'Nodos, máquinas virtuales y contenedores LXC del clúster, con un token de solo lectura.',
          steps: ['En el shell de LAB01: <code>pveum user add panel@pve</code>',
            '<code>pveum user token add panel@pve lectura --privsep 0</code> (copia el secreto: solo se muestra una vez).',
            '<code>pveum acl modify / --users panel@pve --roles PVEAuditor</code>',
            'En <code>/etc/homelab-panel/secrets.env</code>: <code>PROXMOX_URL=https://IP:8006</code> y <code>PROXMOX_TOKEN=panel@pve!lectura=SECRETO</code>.',
            '<code>systemctl restart homelab-panel</code>'],
        });
        return;
      }
      const { nodes, guests, storage } = it.data;
      const names = nodes.map(n => n.node);
      if (!['all', 'on', 'off'].includes(filter) && !names.includes(filter)) filter = 'all';
      const on = guests.filter(g => g.status === 'running');
      const chip = (id, label, n) => `<button class="chip" data-filter="${esc(id)}" aria-pressed="${filter === id}" type="button">${esc(label)} <b>${n}</b></button>`;
      const shown = guests.filter(g => filter === 'all' || (filter === 'on' ? g.status === 'running' : filter === 'off' ? g.status !== 'running' : g.node === filter));
      body.innerHTML = `<div class="pve">
        <div class="pve-side scroll">
          ${nodes.map(n => {
            const cpu = Math.round((n.cpu || 0) * 100), mem = pct(n.mem, n.maxmem);
            return `<div class="card node"><div class="card-head" style="margin:0"><h2><i class="dot ${n.status === 'online' ? 'ok' : 'error'}"></i>&nbsp; ${esc(n.node)} <small>${esc(n.ip || '')}</small></h2>
              <span class="label">${n.status === 'online' ? 'En línea' : 'offline'}</span></div>
              <div class="node-uptime">${Dash.icons.clock}<span>Tiempo activo</span><b>${n.status === 'online' ? duration(n.uptime) : '—'}</b></div>
              <div class="bars">${bar('CPU', cpu, `${cpu}% · ${n.maxcpu || '—'}c`)}${bar('RAM', mem, `${bytes(n.mem, 0)}/${bytes(n.maxmem, 0)}`)}</div></div>`;
          }).join('')}
          <div class="card node"><span class="label">Almacenamiento</span>
            ${storage.slice(0, 4).map(s => { const v = pct(s.disk, s.maxdisk);
              return `<div style="margin-top:6px">${bar(esc(s.storage) + (s.shared ? '' : ' · ' + esc(s.node)), v, `${v}% · ${bytes(s.maxdisk - s.disk, 0)} libres`)}</div>`; }).join('') || '<div class="sub">Sin datos</div>'}
          </div>
        </div>
        <div class="stack">
          <div class="chips">${chip('all', 'Todos', guests.length)}${chip('on', 'Encendidos', on.length)}${chip('off', 'Apagados', guests.length - on.length)}
            ${names.length > 1 ? names.map(n => chip(n, n, guests.filter(g => g.node === n).length)).join('') : ''}</div>
          <div class="guests scroll">${shown.map(g => {
            const key = esc(g.node + '/' + g.vmid), running = g.status === 'running';
            const cpu = Math.round((g.cpu || 0) * 100), ram = pct(g.mem, g.maxmem);
            return `<article class="guest-card ${running ? '' : 'stopped'}">
              <button class="guest-info" data-guest="${key}" type="button"><span class="vmid">${g.vmid}</span><span class="guest-name"><b>${esc(g.name || '')}</b><small>${g.type === 'lxc' ? 'LXC' : 'VM'} · ${esc(g.node)}</small></span>
                <span class="guest-status ${running ? 't-ok' : 't-error'}"><i class="dot ${running ? 'ok' : 'error'}"></i>${running ? 'En línea' : 'Apagada'}</span>
                <span class="guest-ip">${g.ips?.length ? esc(g.ips.join(' · ')) : 'IP sin detectar'}</span><span class="guest-metrics">${Dash.icons.cpu} ${cpu}%　${Dash.icons.memory} ${ram}%</span></button>
              <div class="guest-actions"><button data-guest-op="${key}" aria-label="Encender" ${running ? 'disabled' : ''} type="button">${Dash.icons.play}</button><button data-guest-op="${key}" aria-label="Reiniciar" ${!running ? 'disabled' : ''} type="button">${Dash.icons.reload}</button><button class="power-off" data-guest-op="${key}" aria-label="Apagar" ${!running ? 'disabled' : ''} type="button">${Dash.icons.power}</button></div>
            </article>`;
          }).join('') || '<div class="empty" style="grid-column:1/-1">Nada que mostrar</div>'}</div>
        </div></div>`;
    },
  });
})();
