/* Pestaña Servidores (docs/diseno/03-proxmox.webp): nodos de Proxmox, servidores sueltos (Debian…,
   checks kind "server" por TCP), almacenamiento y VMs/LXC con IP y botones de encendido. Las acciones van a /api/unlock y /api/action (PIN, sesión de 5 min, mantener 2 s en críticas). */
(function () {
  'use strict';
  const { esc, bytes, duration, clamp, setup } = Dash.util;
  const I = Dash.icons;
  const OWNER = 'proxmox';
  const VERB = { start: 'Encender', reboot: 'Reiniciar', shutdown: 'Apagar', stop: 'Forzar apagado' };
  let filter = 'all';
  let token = '', expiry = 0;                  // sesión de acciones (en memoria de esta pantalla)
  let pending = null, pin = '';                // acción en confirmación
  let holdTimer = null;
  let openKey = null;                          // detalle abierto: se refresca con cada sondeo

  const pct = (a, b) => b ? Math.round(a / b * 100) : 0;
  const servers = d => (d.checks || []).filter(c => c.kind === 'server');
  /* Servidores físicos: recursos solo cuando llegan de telemetría real del equipo. */
  /* T-93: si el equipo está apagado a propósito (o encendiéndose), se ve en gris o ámbar, no como caído. */
  const energia = d => Dash.energia || { botones: () => '', deNodo: () => null, deServidor: () => null, tarjetaSuelta: () => '', controles: () => '' };
  const estadoApagado = eq => eq && ['apagado', 'encendiendo', 'apagando', 'reiniciando'].includes(eq.estado)
    ? (eq.estado === 'apagado' ? ['apagado', 'idle', 'Apagado'] : ['warn', 'warn', Dash.energia.estadoDe(eq)[1]]) : null;
  const serverCard = c => {
    const eq = energia().deServidor(Dash.data || {}, c);
    // Para la PC, el check local (agente/ARP) es la fuente principal del botón de energía.
    // Así el botón queda sincronizado con el mismo estado que ya ve esta tarjeta.
    const pcEncendida = eq?.tipo === 'pc' && ['up', 'auth', 'degraded'].includes(c.status);
    const pcApagada = eq?.tipo === 'pc' && c.status === 'down';
    const eqVista = pcEncendida ? { ...eq, estado: 'encendido' } : pcApagada ? { ...eq, estado: 'apagado' } : eq;
    const off = c.status !== 'up' && estadoApagado(eqVista);
    const lvl = Dash.util.checkLevel(c.status), up = c.status === 'up';
    const m = c.metrics, cpu = m ? Math.max(0, Math.min(100, m.cpu_percent)) : null;
    const mem = m ? Math.max(0, Math.min(100, m.memory_percent)) : null;
    return `<div class="card node server" data-server="${esc(c.id)}" role="button" tabindex="0">
      <div class="node-head"><h2>${esc(c.name)}</h2>
        ${off ? `<span class="node-state ${off[0]}"><i class="dot ${off[1]}"></i>${off[2]}</span>`
          : `<span class="node-state ${up ? '' : 'off'}"><i class="dot ${lvl}"></i>${up ? 'En línea' : Dash.util.checkText(c.status)}</span>`}</div>
      <div class="kv server-check"><span>${Dash.target(c) ? `IP ${esc(Dash.target(c))} · ` : ''}TCP ${c.latency != null ? c.latency + ' ms' : '—'}</span><span>Disponible 24 h · ${c.uptime != null ? c.uptime + ' %' : '—'}</span></div>
      ${m ? `<div class="nbar"><div class="kv"><span>CPU</span><span>${cpu.toFixed(1)} %</span></div><div class="meter"><i style="width:${cpu}%"></i></div></div>
        <div class="nbar"><div class="kv"><span>RAM</span><span>${mem.toFixed(1)} % · ${bytes(m.memory_used)} / ${bytes(m.memory_total)}</span></div><div class="meter"><i style="width:${mem}%"></i></div></div>`
        : '<div class="metrics-empty">Sin telemetría de CPU/RAM</div>'}
      ${energia().botones(eqVista)}
    </div>`;
  };
  /* Equipos de la lista de energía que no son un nodo del clúster ni un servidor con chequeo. */
  const sueltas = (d, nodos) => (d.equipos || []).filter(e => !(e.tipo === 'proxmox' && nodos.includes(e.nodo))
    && !servers(d).some(c => energia().deServidor(d, c) === e)).map(e => energia().tarjetaSuelta(e)).join('');
  const key = g => `${g.node}/${g.vmid}`;
  const guests = () => Dash.data?.integrations?.proxmox?.data?.guests || [];
  const find = k => guests().find(g => key(g) === k);
  const protectedIds = () => (Dash.data?.integrations?.proxmox?.data?.protected || []).map(Number);
  const unlocked = () => Date.now() < expiry && !!token;
  const needsPin = () => Dash.settings.requestPin !== false;
  const isSelf = g => g.name === 'homelab-panel' || (Dash.data?.host && g.name === Dash.data.host);
  const mustHold = (g, op) => protectedIds().includes(Number(g.vmid))
    || (op === 'reboot' && Dash.settings.confirmRestart !== false) || (['shutdown', 'stop'].includes(op) && Dash.settings.confirmShutdown !== false);

  /* ---------- hoja de confirmación (PIN + mantener pulsado) ---------- */
  function confirmSheet(msg = '') {
    const { g, op } = pending;
    const hold = mustHold(g, op), askPin = needsPin() && !unlocked();
    const crit = protectedIds().includes(Number(g.vmid));
    const lines = [];
    if (crit) lines.push('VM crítica: mantén pulsado para confirmar.');
    else if (hold) lines.push('Mantén pulsado el botón 2 s para confirmar.');
    if (isSelf(g) && op !== 'start') lines.push('Este es el contenedor del panel: la pantalla perderá la conexión unos segundos.');
    if (op === 'shutdown') lines.push('Apagado ordenado. Si no responde en 60 s podrás forzarlo.');
    if (op === 'stop') lines.push('Corta la VM sin esperar al sistema operativo.');
    if (askPin) lines.push('Introduce el PIN del panel.');
    const danger = op === 'shutdown' || op === 'stop';
    const pad = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'Borrar', '0', 'C'];
    return `<div class="confirm">
      <div>
        <div class="label">Proxmox · ${g.type === 'lxc' ? 'LXC' : 'VM'} · nodo ${esc(g.node)}</div>
        <h2>${VERB[op]} ${g.vmid} · ${esc(g.name || '')}</h2>
        ${lines.map(l => `<p>${esc(l)}</p>`).join('')}
        ${askPin ? `<div class="pin-display">${Array.from({ length: Math.max(4, pin.length) }, (_, i) => `<i class="${i < pin.length ? 'on' : ''}"></i>`).join('')}</div>` : ''}
        ${msg ? `<p class="err">${esc(msg)}</p>` : ''}
      </div>
      ${askPin ? `<div class="pin-pad">${pad.map(k => `<button class="pin-key ${/\d/.test(k) ? '' : 'fn'}" data-pin="${k}" type="button">${k}</button>`).join('')}</div>` : '<div></div>'}
      <div class="actions">
        <button class="btn" data-act="cancel" type="button">Cancelar</button>
        <button class="btn ${danger ? 'danger' : 'primary'} ${hold ? 'hold' : ''}" data-act="run" type="button"><span class="bar"></span>
          ${hold ? `Mantén para ${VERB[op].toLowerCase()}` : VERB[op]}</button>
      </div></div>`;
  }

  function openConfirm(g, op) { pending = { g, op }; openKey = null; pin = ''; Dash.sheet.open(confirmSheet(), OWNER); }

  async function run() {
    const { g, op } = pending;
    try {
      if (!unlocked()) {
        if (needsPin() && pin.length < 4) return Dash.sheet.update(confirmSheet('El PIN tiene al menos 4 dígitos'), OWNER);
        const r = await Dash.api.post('/api/unlock', needsPin() ? { pin } : {});
        token = r.token; expiry = Date.now() + (r.expires_in || 300) * 1000; pin = '';
        Dash.emit('panel-actions');
      }
      await Dash.api.post('/api/action', { token, kind: 'proxmox.power', node: g.node, vmid: g.vmid, op,
        critical_confirm: mustHold(g, op), confirmed_force: op === 'stop' });
      Dash.sheet.close();
      Dash.toast(`${VERB[op]} · ${g.vmid} ${g.name || ''} · enviado a Proxmox`, 'ok');
      // Proxmox tarda en cambiar de estado y la VM en dar su IP: se vuelve a preguntar durante ~2 min.
      [1500, 8000, 20000, 40000, 70000, 110000].forEach(t => setTimeout(() => Dash.emit('check'), t));
      if (op === 'shutdown') setTimeout(() => {
        const now = find(key(g));
        if (now?.status === 'running') openConfirm(now, 'stop');
      }, 61000);
    } catch (err) {
      pin = '';
      if (/PIN|Desbloquea/i.test(err.message)) { token = ''; expiry = 0; }
      Dash.sheet.update(confirmSheet(err.message), OWNER);
    }
  }

  /* ---------- detalle (tocar la tarjeta) ---------- */
  function detail(g) {
    const running = g.status === 'running';
    const ops = running ? [['reboot', 'primary', I.restart], ['shutdown', 'danger', I.power]] : [['start', 'primary', I.play2]];
    return `<div class="label">${g.type === 'lxc' ? 'Contenedor LXC' : 'Máquina virtual'} · nodo ${esc(g.node)}</div>
      <h2><i class="dot ${running ? 'ok' : 'error'}"></i>${g.vmid} · ${esc(g.name || '')}</h2>
      ${g.tags ? `<div>${String(g.tags).split(/[;,]/).filter(Boolean).map(t => `<span class="tag brand">${esc(t)}</span>`).join(' ')}</div>` : ''}
      <div class="sheet-grid">
        <div><span class="label">IP</span><b>${esc((g.ips || []).join(' · ') || (running ? 'Buscando…' : 'Apagada'))}</b></div>
        <div><span class="label">CPU</span><b>${Math.round((g.cpu || 0) * 100)} % de ${g.maxcpu || '—'}</b></div>
        <div><span class="label">Memoria</span><b>${bytes(g.mem)} / ${bytes(g.maxmem)}</b></div>
        <div><span class="label">Encendida</span><b>${running ? duration(g.uptime) : '—'}</b></div>
      </div>
      <div class="actions power-actions">${ops.map(([op, cls, icon]) => `<button class="btn ${cls}" data-op="${op}" data-key="${esc(key(g))}" type="button">${icon} ${VERB[op]}</button>`).join('')}
        <button class="btn" data-act="close" type="button">Cerrar</button></div>`;
  }

  Dash.panelActions = {
    expiresAt: () => expiry,
    async lock() {
      if (token) { try { await Dash.api.post('/api/lock', { token }); } catch (_) { /* ya caducada */ } }
      token = ''; expiry = 0; Dash.emit('panel-actions');
    },
  };

  Dash.registerTab({
    id: 'proxmox', label: 'Servidores', icon: I.server, order: 50,
    subtitle: () => '',

    onShow(el, params) {
      filter = params?.node || 'all';
      if (Dash.data) this.render(Dash.data, el);
    },

    badge(d) {
      const nodes = d.integrations.proxmox?.data?.nodes || [];
      const offline = nodes.filter(n => n.status !== 'online').map(n => n.node);
      const pressure = nodes.filter(n => n.status === 'online' && (
        Number(n.cpu) >= 0.9 || (n.maxmem > 0 && n.mem / n.maxmem >= Dash.memoryThresholds.critical / 100) || (n.maxdisk > 0 && n.disk / n.maxdisk >= 0.9)
      )).map(n => n.node);
      const issues = new Set([...offline, ...pressure]).size + servers(d).filter(c => c.status !== 'up').length;
      return issues ? { n: issues, level: offline.length ? 'error' : 'warn' } : null;
    },

    mount(el) {
      el.innerHTML = '<div data-k="body" style="height:100%"></div>';
      const onFilter = e => {
        const chip = e.target.closest('[data-filter]');
        if (chip && Dash.current === 'proxmox') { filter = chip.dataset.filter; this.render(Dash.data, el); }
      };
      document.getElementById('heading-slot').addEventListener('click', onFilter);
      el.addEventListener('click', e => {
        const b = e.target.closest('[data-op]');
        if (b) { const g = find(b.dataset.key); if (g) openConfirm(g, b.dataset.op); return; }
        const card = e.target.closest('[data-guest]');
        if (card) { const g = find(card.dataset.guest); if (g) { pending = null; openKey = key(g); Dash.sheet.open(detail(g), OWNER); } return; }
        if (e.target.closest('[data-en-op],[data-en]')) return;   // energía (T-93): lo atiende energia.js
        const srv = e.target.closest('[data-server]');
        if (srv) {
          const c = servers(Dash.data).find(x => x.id === srv.dataset.server);
          if (c) {
            const m = c.metrics;
            Dash.sheet.open(`<div class="label">Servidor físico · telemetría local</div>
            <h2><i class="dot ${Dash.util.checkLevel(c.status)}"></i>${esc(c.name)}</h2>
            <div class="sub">${esc(Dash.target(c))}${c.description ? ' · ' + esc(c.description) : ''}</div>
            ${c.detail ? `<div class="note">${esc(c.detail)}</div>` : ''}
            <div class="sheet-grid"><div><span class="label">Estado</span><b>${Dash.util.checkText(c.status)}</b></div>
              <div><span class="label">Latencia</span><b>${c.latency != null ? c.latency + ' ms' : '—'}</b></div>
              <div><span class="label">CPU</span><b>${m ? `${m.cpu_percent.toFixed(1)} %` : 'Sin telemetría'}</b></div>
              <div><span class="label">RAM</span><b>${m ? `${m.memory_percent.toFixed(1)} % · ${bytes(m.memory_used)} / ${bytes(m.memory_total)}` : 'Sin telemetría'}</b></div>
              <div><span class="label">Disponible</span><b>${c.uptime != null ? c.uptime + ' %' : '—'}</b></div>
              <div><span class="label">Muestra</span><b>${m?.sampled_at ? Dash.util.ago(m.sampled_at) : '—'}</b></div></div>
            <div class="actions"><button class="btn" data-act="close" type="button">Cerrar</button></div>`, OWNER);
          }
        }
      });
      const sheet = document.getElementById('sheet-body');
      sheet.addEventListener('click', e => {
        if (Dash.sheet.owner !== OWNER) return;
        const op = e.target.closest('[data-op]');
        if (op) { const g = find(op.dataset.key); if (g) openConfirm(g, op.dataset.op); return; }
        const p = e.target.closest('[data-pin]');
        if (p) {
          const k = p.dataset.pin;
          pin = k === 'Borrar' ? pin.slice(0, -1) : k === 'C' ? '' : (pin + k).slice(0, 12);
          return Dash.sheet.update(confirmSheet(), OWNER);
        }
        const act = e.target.closest('[data-act]')?.dataset.act;
        if (act === 'cancel' || act === 'close') return Dash.sheet.close();
        if (act === 'run' && pending && !mustHold(pending.g, pending.op)) run();
      });
      // Mantener pulsado 2 s en acciones críticas.
      sheet.addEventListener('pointerdown', e => {
        const b = e.target.closest('[data-act="run"].hold');
        if (!b || Dash.sheet.owner !== OWNER) return;
        b.classList.add('holding');
        holdTimer = setTimeout(() => { holdTimer = null; b.classList.remove('holding'); run(); }, 2000);
      });
      const cancelHold = () => {
        if (!holdTimer) return;
        clearTimeout(holdTimer); holdTimer = null;
        sheet.querySelector('.hold.holding')?.classList.remove('holding');
      };
      ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => sheet.addEventListener(ev, cancelHold));
      Dash.on('sheet-closed', () => { openKey = null; pending = null; });
    },

    render(d, el) {
      const it = d.integrations.proxmox;
      const body = el.querySelector('[data-k="body"]');
      const srv = servers(d);
      if (!it?.data && srv.length) {
        Dash.setHeading('proxmox', '');
        body.innerHTML = `<div class="pve"><div class="pve-side scroll">${energia().controles(d)}${srv.map(serverCard).join('')}${sueltas(d, [])}</div>
          <div class="pve-main"><div class="empty">${esc(it?.configured ? (it.error || 'Conectando con Proxmox…') : 'Proxmox sin configurar: solo se muestran los servidores sueltos')}</div></div></div>`;
        return;
      }
      if (!it?.data) {
        Dash.setHeading('proxmox', '');
        body.innerHTML = setup(it, {
          title: 'Proxmox', what: 'Nodos, máquinas virtuales y contenedores LXC del clúster.',
          steps: ['En el nodo: <code>bash deploy/lxc/crear-lxc.sh</code> crea el usuario <code>panel@pve</code> y su token.',
            'En <code>/etc/homelab-panel/secrets.env</code>: <code>PROXMOX_URL</code> y <code>PROXMOX_TOKEN</code>.',
            '<code>systemctl restart homelab-panel</code>'],
        });
        return;
      }
      const { nodes, guests: list, storage } = it.data;
      const names = nodes.map(n => n.node);
      if (!['all', 'on', 'off'].includes(filter) && !names.includes(filter)) filter = 'all';
      const on = list.filter(g => g.status === 'running').length;
      const chip = (id, label, n, color) => `<button class="chip" data-filter="${esc(id)}" aria-pressed="${filter === id}" type="button">${color ? `<i class="cdot" style="background:${color}"></i>` : ''}<span>${esc(label)}</span><b>${n}</b></button>`;
      Dash.setHeading('proxmox', `<div class="chips">${chip('all', 'Todos', list.length)}${chip('on', 'Encendidos', on, 'var(--green)')}${chip('off', 'Apagados', list.length - on, 'var(--red)')}
        ${names.length > 1 ? names.map(n => chip(n, n, list.filter(g => g.node === n).length)).join('') : ''}</div>`);

      if (openKey && Dash.sheet.owner === OWNER && find(openKey)) Dash.sheet.update(detail(find(openKey)), OWNER);
      const shown = list.filter(g => filter === 'all' || (filter === 'on' ? g.status === 'running' : filter === 'off' ? g.status !== 'running' : g.node === filter));
      const bar = (v, memory = false) => `<div class="meter ${memory ? (v >= Dash.memoryThresholds.critical ? 'error' : v >= Dash.memoryThresholds.warning ? 'warn' : '') : ''}"><i style="width:${clamp(v)}%"></i></div>`;
      body.innerHTML = `<div class="pve">
        <div class="pve-side scroll">
          ${energia().controles(d)}
          ${nodes.map(n => {
            const cpu = Math.round((n.cpu || 0) * 100), mem = pct(n.mem, n.maxmem), up = n.status === 'online';
            const memExact = n.maxmem > 0 ? n.mem / n.maxmem * 100 : 0;
            const memCritical = memExact >= Dash.memoryThresholds.critical;
            const eq = energia().deNodo(d, n.node), off = !up && estadoApagado(eq);
            const nodeIssues = Dash.overall(d).list.filter(x => x.go?.[1]?.node === n.node);
            const nodeAlert = nodeIssues.length > 0;
            return `<div class="card node ${nodeAlert ? 'node-alert-active' : ''} ${memCritical ? 'node-memory-high' : ''}">
              <div class="node-head"><h2>${esc(n.node)}${n.ip ? ` <span>· ${esc(n.ip)}</span>` : ''}</h2>
                ${off ? `<span class="node-state ${off[0]}"><i class="dot ${off[1]}"></i>${off[2]}</span>`
                  : `<span class="node-state ${up ? '' : 'off'}"><i class="dot ${up ? 'ok' : 'error'}"></i>${up ? 'En línea' : 'Caído'}</span>`}</div>
              ${nodeAlert ? `<div class="node-alert-summary">${I.alert}<span><b>${nodeIssues.length} alerta${nodeIssues.length === 1 ? '' : 's'}</b> · ${esc(nodeIssues.map(x => x.text).join(' / '))}</span></div>` : ''}
              <div class="nbar"><div class="kv"><span>CPU</span><span>${cpu} %</span></div>${bar(cpu)}</div>
              <div class="nbar"><div class="kv"><span>RAM${memCritical ? ' · ALTA' : ''}</span><span>${mem} % · ${bytes(n.mem)} / ${bytes(n.maxmem)}</span></div>${bar(memExact, true)}</div>
              ${energia().botones(eq)}
            </div>`;
          }).join('')}
          ${srv.map(serverCard).join('')}
          ${sueltas(d, names)}
          <div class="card storage"><h3>Almacenamiento</h3>
            ${storage.map(s => { const v = pct(s.disk, s.maxdisk);
              return `<div class="sto">${I.database}<div class="kv"><span>${esc(s.storage)}${!s.shared && nodes.length > 1 ? ` · ${esc(s.node)}` : ''}</span><b>${v} %</b></div>${bar(v)}<small>${bytes(s.disk, 0)} / ${bytes(s.maxdisk, 1)}</small></div>`;
            }).join('') || '<div class="sub">Sin datos</div>'}
          </div>
        </div>
        <div class="pve-main">
          <div class="ggrid scroll">${shown.map(g => {
            const running = g.status === 'running', k = esc(key(g));
            return `<div class="guest ${running ? '' : 'stopped'}" data-guest="${k}">
              <div class="g1"><span class="vmid">${g.vmid}</span><span class="gname">${esc(g.name || '')}</span><span class="gtype">${g.type === 'lxc' ? 'LXC' : 'VM'}</span>
                <span class="gstate ${running ? '' : 'off'}"><i class="dot ${running ? 'ok' : 'error'}"></i>${running ? 'En línea' : g.type === 'lxc' ? 'Apagado' : 'Apagada'}</span></div>
              <div class="gip">${g.ips?.length ? esc(g.ips[0]) : running ? 'Buscando IP…' : 'Sin IP (apagada)'}</div>
              <div class="gmet"><span>${I.cpu} ${Math.round((g.cpu || 0) * 100)} %</span><span>${I.memory} ${pct(g.mem, g.maxmem)} %</span></div>
              <div class="gbtns">
                <button class="gbtn play" data-op="start" data-key="${k}" aria-label="Encender" ${running ? 'disabled' : ''} type="button">${I.play2}</button>
                <button class="gbtn" data-op="reboot" data-key="${k}" aria-label="Reiniciar" ${running ? '' : 'disabled'} type="button">${I.restart}</button>
                <button class="gbtn off" data-op="shutdown" data-key="${k}" aria-label="Apagar" ${running ? '' : 'disabled'} type="button">${I.power}</button>
              </div></div>`;
          }).join('') || '<div class="empty" style="grid-column:1/-1">Nada que mostrar</div>'}</div>
        </div></div>`;
    },
  });
})();
