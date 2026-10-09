/* Topología factual del HomeLab: relaciones de hosting de Proxmox y servicios asociados por IP. */
(function () {
  'use strict';
  const { esc } = Dash.util;
  const cleanIp = value => String(value || '').split('/')[0].split(':')[0];
  const ipOf = guest => (guest.ips || []).map(cleanIp).find(Boolean) || '';
  const checksFor = (ip, checks) => checks.filter(c => c.ip && cleanIp(c.ip) === ip);

  Dash.registerTab({
    id: 'workflows', label: 'Workflows', icon: Dash.icons.workflow, order: 40, title: 'Estructura del HomeLab',
    badge() { return null; },
    mount(el) { el.innerHTML = '<div class="topology" data-k="body"></div>'; },
    render(d, el) {
      const pve = d.integrations.proxmox;
      const data = pve?.data;
      const body = el.querySelector('[data-k="body"]');
      if (!data?.nodes) {
        body.innerHTML = `<div class="topology-empty"><span class="label">Estructura del HomeLab</span><h2>Inventario de Proxmox no disponible</h2><p>${esc(pve?.error || 'Esperando datos reales del clúster.')}</p></div>`;
        return;
      }
      const checks = (d.checks || []).filter(c => c.status !== 'invalid' && c.status !== 'config');
      const guests = data.guests || [];
      const nodeIps = d.network?.nodes || {};
      const nodeGroups = data.nodes.map(node => {
        const hosted = guests.filter(g => g.node === node.node);
        const nodeIp = node.ip || nodeIps[node.node] || '';
        const attached = nodeIp ? checksFor(nodeIp, checks) : [];
        return `<section class="topology-node">
          <header><i class="dot ${node.status === 'online' ? 'ok' : ''}"></i><div><b>${esc(node.node)}</b><small>Nodo Proxmox${nodeIp ? ` · ${esc(nodeIp)}` : ''}</small></div><span class="topology-count">${hosted.length} guests</span></header>
          ${attached.map(c => `<div class="topology-service"><i class="dot ${c.status === 'up' ? 'ok' : c.status === 'down' ? 'error' : 'warn'}"></i><span><b>${esc(c.name)}</b><small>Check asociado por IP · ${esc(c.ip)}</small></span><em>${esc(c.status)}</em></div>`).join('')}
          <div class="topology-guests">${hosted.map(g => {
            const ip = ipOf(g), related = ip ? checksFor(ip, checks) : [];
            return `<article class="topology-guest"><div class="topology-guest-head"><i class="dot ${g.status === 'running' ? 'ok' : ''}"></i><b>${esc(g.name || `Guest ${g.vmid}`)}</b><span>${esc(g.type === 'lxc' ? 'LXC' : 'VM')} ${esc(g.vmid)}</span></div>
              <small>${ip ? `IP ${esc(ip)}` : 'IP no reportada por Proxmox'}</small>
              ${related.length ? `<div class="topology-related">${related.map(c => `<span class="topology-service-chip"><i class="dot ${c.status === 'up' ? 'ok' : c.status === 'down' ? 'error' : 'warn'}"></i>${esc(c.name)}${c.headers?.Host && c.url?.includes('192.168.1.221') ? '<small> · vía NPM</small>' : ''}</span>`).join('')}</div>` : ''}
            </article>`;
          }).join('') || '<div class="topology-no-guests">Sin guests en este nodo</div>'}</div>
        </section>`;
      }).join('');
      const attachedIds = new Set();
      guests.forEach(g => checksFor(ipOf(g), checks).forEach(c => attachedIds.add(c.id)));
      data.nodes.forEach(n => checksFor(n.ip || nodeIps[n.node], checks).forEach(c => attachedIds.add(c.id)));
      const unmatched = checks.filter(c => !attachedIds.has(c.id));
      body.innerHTML = `<div class="topology-head"><div><span class="label">Topología observada</span><b>${data.nodes.length} nodos · ${guests.length} VMs/LXC · ${checks.length} checks configurados</b></div><small>Relaciones: Proxmox y coincidencia exacta de IP</small></div>
        <div class="topology-grid">${nodeGroups}</div>
        ${unmatched.length ? `<div class="topology-unmatched"><span class="label">Servicios sin guest asociado por IP (${unmatched.length})</span><div>${unmatched.map(c => `<span class="topology-service-chip"><i class="dot ${c.status === 'up' ? 'ok' : c.status === 'down' ? 'error' : 'warn'}"></i>${esc(c.name)} <small>${esc(c.group || '')}</small></span>`).join('')}</div></div>` : ''}`;
    },
  });
})();
