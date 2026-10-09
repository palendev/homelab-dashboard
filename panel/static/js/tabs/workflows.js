/* Topología factual del HomeLab: diagrama radial de nodos, guests y checks asociados por IP. */
(function () {
  'use strict';
  const { esc } = Dash.util;
  const cleanIp = value => String(value || '').split('/')[0].split(':')[0];
  const ipOf = guest => (guest.ips || []).map(cleanIp).find(Boolean) || '';
  const checksFor = (ip, checks) => ip ? checks.filter(c => c.ip && cleanIp(c.ip) === ip) : [];
  const live = state => state === 'online' || state === 'running' || state === 'up';
  const dot = state => state === 'down' || state === 'stopped' ? 'error' : live(state) ? 'ok' : 'warn';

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
      const narrow = document.body.classList.contains('narrow');
      const width = narrow ? 1000 : 2000, height = narrow ? 980 : 440;
      const root = { x: width / 2, y: narrow ? 490 : 220 };
      const hubs = data.nodes.map((node, index) => {
        const hosted = guests.filter(g => g.node === node.node);
        const center = narrow
          ? { x: width / 2, y: index === 0 ? 220 : 760 }
          : { x: index === 0 ? 510 : 1490, y: 220 };
        const orbit = narrow ? { rx: 335, ry: 118 } : { rx: 340, ry: 164 };
        const nodeIp = node.ip || nodeIps[node.node] || '';
        const relatedNode = checksFor(nodeIp, checks);
        const satellites = hosted.map((guest, i) => {
          const angle = -Math.PI / 2 + (Math.PI * 2 * i / Math.max(hosted.length, 1));
          const pos = { x: center.x + orbit.rx * Math.cos(angle), y: center.y + orbit.ry * Math.sin(angle) };
          const ip = ipOf(guest), related = checksFor(ip, checks);
          return { guest, pos, ip, related };
        });
        return { node, center, nodeIp, hosted, relatedNode, satellites };
      });
      const attachedIds = new Set();
      hubs.forEach(h => {
        h.relatedNode.forEach(c => attachedIds.add(c.id));
        h.satellites.forEach(s => s.related.forEach(c => attachedIds.add(c.id)));
      });
      const unmatched = checks.filter(c => !attachedIds.has(c.id));
      const links = hubs.map(h => `<line class="spider-link ${live(h.node.status) ? 'is-live' : 'is-off'}" x1="${root.x}" y1="${root.y}" x2="${h.center.x}" y2="${h.center.y}"/>`
        + h.satellites.map(s => `<line class="spider-link ${live(s.guest.status) ? 'is-live' : 'is-off'}" x1="${h.center.x}" y1="${h.center.y}" x2="${s.pos.x.toFixed(1)}" y2="${s.pos.y.toFixed(1)}"/>`).join('')).join('');
      const hubNodes = hubs.map(h => `<div class="spider-node spider-hub ${live(h.node.status) ? 'is-live' : 'is-off'}" style="left:${h.center.x / width * 100}%;top:${h.center.y / height * 100}%">
          <i class="dot ${dot(h.node.status)}"></i><b>${esc(h.node.node)}</b><small>Proxmox · ${h.hosted.length} guests</small>
          ${h.nodeIp ? `<em>${esc(h.nodeIp)}</em>` : ''}${h.relatedNode.length ? `<span class="spider-check-count">${h.relatedNode.length} checks</span>` : ''}
        </div>`).join('');
      const guestNodes = hubs.flatMap(h => h.satellites.map(s => `<div class="spider-node spider-guest ${live(s.guest.status) ? 'is-live' : 'is-off'}" style="left:${s.pos.x / width * 100}%;top:${s.pos.y / height * 100}%">
          <i class="dot ${dot(s.guest.status)}"></i><b>${esc(s.guest.name || `Guest ${s.guest.vmid}`)}</b>
          <small>${esc(s.guest.type === 'lxc' ? 'LXC' : 'VM')} ${esc(s.guest.vmid)}${s.ip ? ` · ${esc(s.ip)}` : ''}</small>
          ${s.related.length ? `<span class="spider-check-count">${s.related.length} checks</span>` : ''}
        </div>`)).join('');
      const allOnline = data.nodes.filter(n => n.status === 'online').length;
      body.innerHTML = `<div class="topology-head"><div><span class="label">Topología observada · en vivo</span><b>${data.nodes.length} nodos · ${guests.length} VMs/LXC · ${checks.length} checks</b></div>
          <small>${allOnline}/${data.nodes.length} nodos en línea${unmatched.length ? ` · ${unmatched.length} servicios sin guest asociado por IP` : ''}</small></div>
        <div class="spider-map" style="--spider-width:${width};--spider-height:${height}">
          <svg class="spider-lines" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" aria-hidden="true">
            <defs><filter id="spider-glow"><feGaussianBlur stdDeviation="2.2" result="blur"/><feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>
            ${links}
          </svg>
          <div class="spider-node spider-core" style="left:${root.x / width * 100}%;top:${root.y / height * 100}%"><b>HOMELAB</b><small>${data.nodes.length} nodos activos</small></div>
          ${hubNodes}${guestNodes}
        </div>`;
    },
  });
})();
