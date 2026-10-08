/* Pestaña Proxmox: nodos (LAB01…), VMs y LXC con su estado, y almacenamiento. Solo lectura. */
(function () {
  'use strict';
  const { esc, bytes, duration, level, levelColor, clamp, setup } = Dash.util;
  let filter = 'all';
  const OWNER = 'proxmox';
  const pct = (a, b) => b ? Math.round(a / b * 100) : 0;
  const bar = (label, value, text) => `<div><div class="kv" style="margin:0"><span>${label}</span><b>${text}</b></div>
    <div class="meter"><i style="width:${clamp(value)}%;background:${levelColor(level(value))}"></i></div></div>`;

  function detail(g) {
    const cpu = Math.round((g.cpu || 0) * 100);
    return `<div class="label">${g.type === 'lxc' ? 'Contenedor LXC' : 'Máquina virtual'} · nodo ${esc(g.node)}</div>
      <h2><i class="dot ${g.status === 'running' ? 'ok' : 'warn'}"></i>${g.vmid} · ${esc(g.name || '')}</h2>
      ${g.tags ? `<div>${String(g.tags).split(/[;,]/).map(t => `<span class="tag brand">${esc(t)}</span>`).join(' ')}</div>` : ''}
      <div class="sheet-grid">
        <div><span class="label">Estado</span><b class="${g.status === 'running' ? 't-ok' : 't-warn'}">${g.status === 'running' ? 'Encendido' : 'Apagado'}</b></div>
        <div><span class="label">CPU</span><b>${cpu}% de ${g.maxcpu || '—'}</b></div>
        <div><span class="label">Memoria</span><b>${bytes(g.mem)} / ${bytes(g.maxmem)}</b></div>
        <div><span class="label">Encendido</span><b>${g.status === 'running' ? duration(g.uptime) : '—'}</b></div>
      </div>
      <div class="actions"><button class="btn" data-action="close" type="button">Cerrar</button></div>`;
  }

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
        const g = e.target.closest('[data-guest]');
        if (g) {
          const guest = Dash.data.integrations.proxmox.data.guests.find(x => `${x.node}/${x.vmid}` === g.dataset.guest);
          if (guest) Dash.sheet.open(detail(guest), OWNER);
        }
      });
      document.getElementById('sheet-body').addEventListener('click', e => {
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
            return `<div class="card node"><div class="card-head" style="margin:0"><h2><i class="dot ${n.status === 'online' ? 'ok' : 'error'}"></i>&nbsp; ${esc(n.node)}</h2>
              <span class="label">${n.status === 'online' ? duration(n.uptime) : 'offline'}</span></div>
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
          <div class="guests scroll">${shown.map(g => `
            <button class="guest ${g.status === 'running' ? '' : 'stopped'}" data-guest="${esc(g.node + '/' + g.vmid)}" type="button">
              <span class="vmid">${g.vmid}</span><div class="row-main"><b>${esc(g.name || '')}</b>
              <small>${g.type === 'lxc' ? 'LXC' : 'VM'} · ${g.status === 'running' ? `CPU ${Math.round((g.cpu || 0) * 100)}% · ${bytes(g.mem, 1)}` : 'apagado'}</small></div>
              <i class="dot ${g.status === 'running' ? 'ok' : ''}"></i></button>`).join('') || '<div class="empty" style="grid-column:1/-1">Nada que mostrar</div>'}</div>
        </div></div>`;
    },
  });
})();
