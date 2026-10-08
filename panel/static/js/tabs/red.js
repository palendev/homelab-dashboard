/* Pestaña Red: cómo llega Internet a cada máquina, con el flujo animado.
   Internet (proveedor) → OPNsense → Switch → nodos y servidores → sus VMs/LXC.
   Estado: checks kind "net" (internet, net-opnsense), nodos de Proxmox y checks kind "server".
   Nombres e IPs de config.json → "network" (snapshot.network). */
(function () {
  'use strict';
  const { esc, checkLevel } = Dash.util;
  const I = Dash.icons;

  // Una conexión: puntos que avanzan si pasa tráfico; gris quieta si el tramo está caído.
  const flow = st => `<div class="flow ${st}"><i></i></div>`;
  const state = c => !c ? 'unknown' : c.status === 'up' ? 'ok' : checkLevel(c.status);
  const hop = (icon, name, sub, st, extra = '', attrs = '') => `
    <button class="hop ${st}" type="button" ${attrs}>
      <i class="hop-ic">${I[icon]}</i>
      <b>${esc(name)}</b><small>${sub}</small>
      <span class="hop-st"><i class="dot ${st === 'unknown' ? '' : st}"></i>${extra}</span>
    </button>`;

  Dash.registerTab({
    id: 'red', label: 'Red', icon: I.globe, order: 55, title: 'Red',
    subtitle: () => '',

    mount(el) {
      el.innerHTML = '<div class="net" data-k="body"></div>';
      el.addEventListener('click', e => {
        const go = e.target.closest('[data-go]');
        if (go) Dash.go(go.dataset.go);
      });
    },

    render(d, el) {
      const net = d.network || {}, checks = d.checks || [];
      const wan = checks.find(c => c.id === 'internet'), fw = checks.find(c => c.id === 'net-opnsense');
      const pve = d.integrations.proxmox?.data;
      const servers = [
        ...(pve?.nodes || []).map(n => ({ name: n.node, ip: n.ip, st: n.status === 'online' ? 'ok' : 'error', kind: 'Proxmox',
          guests: (pve.guests || []).filter(g => g.node === n.node) })),
        ...checks.filter(c => c.kind === 'server').map(c => ({ name: c.name, ip: Dash.target(c), st: state(c), kind: c.os || 'Servidor', guests: [] })),
      ];
      // El switch no se puede consultar: está bien si algún equipo detrás responde.
      const sw = servers.some(s => s.st === 'ok') ? 'ok' : servers.length ? 'error' : 'unknown';
      const lat = c => c?.latency != null ? `${c.latency} ms` : c ? Dash.util.checkText(c.status) : 'Sin check';
      const isp = net.isp || {}, firewall = net.firewall || {}, swi = net.switch || {};

      el.querySelector('[data-k="body"]').innerHTML = `
        ${hop('globe', isp.name || 'Internet', esc(isp.detail || 'Proveedor'), state(wan), lat(wan))}
        ${flow(state(wan))}
        ${hop('shield', firewall.name || 'OPNsense', `${esc(firewall.ip || '')}${firewall.detail ? ' · ' + esc(firewall.detail) : ''}`, state(fw), lat(fw))}
        ${flow(state(fw))}
        ${hop('server', swi.name || 'Switch', esc(swi.ip || swi.detail || 'LAN'), sw, sw === 'ok' ? 'En línea' : sw === 'error' ? 'Sin respuesta' : '—')}
        ${flow(sw)}
        <div class="fan" style="--n:${Math.max(1, servers.length)}">
          ${servers.map(s => {
            const on = s.guests.filter(g => g.status === 'running').length;
            return `<div class="fan-row">${flow(sw === 'ok' ? s.st : 'unknown')}
              <button class="srv ${s.st}" data-go="proxmox" type="button">
                <div class="srv-head"><i class="dot ${s.st}"></i><b>${esc(s.name)}</b><span class="tag">${esc(s.kind)}</span>
                  <span class="srv-ip">${esc(s.ip || '')}</span>${s.guests.length ? `<span class="srv-n">${on}<small>/${s.guests.length}</small></span>` : ''}</div>
                ${s.guests.length ? `<div class="srv-guests">${s.guests.map(g => `<span class="${g.status === 'running' ? '' : 'off'}"><i></i>${esc(g.name || g.vmid)}</span>`).join('')}</div>` : ''}
              </button></div>`;
          }).join('') || '<div class="empty">Sin servidores: configura Proxmox o añade checks kind "server"</div>'}
        </div>`;
    },
  });
})();
