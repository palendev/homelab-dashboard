/* Topología factual del HomeLab: diagrama radial de nodos, guests y checks asociados por IP. */
(function () {
  'use strict';
  const { esc, bytes, duration } = Dash.util;
  const cleanIp = value => String(value || '').split('/')[0].split(':')[0];
  const ipOf = guest => (guest.ips || []).map(cleanIp).find(Boolean) || '';
  const checksFor = (ip, checks) => ip ? checks.filter(c => c.ip && cleanIp(c.ip) === ip) : [];
  const live = state => state === 'online' || state === 'running' || state === 'up';
  const dot = state => state === 'down' || state === 'stopped' ? 'error' : live(state) ? 'ok' : 'warn';
  const glyph = kind => {
    const paths = {
      homelab: '<circle cx="12" cy="5" r="2.2"/><circle cx="5" cy="18" r="2.2"/><circle cx="19" cy="18" r="2.2"/><path d="M10.8 7 6.3 16M13.2 7l4.5 9M7.2 18h9.6"/>',
      node: '<rect x="3.5" y="3.5" width="17" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="17" height="7" rx="1.5"/><path d="M7 7h.01M10 7h7M7 17h.01M10 17h7"/>',
      vm: '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8M12 17v4M7 9h10M7 12h5"/>',
      lxc: '<path d="m12 2.8 8.5 4.8v9.8L12 22.2l-8.5-4.8V7.6L12 2.8Z"/><path d="m3.8 7.7 8.2 4.7 8.2-4.7M12 12.4v9.2M8 5.1l8.4 4.8"/>',
    };
    return `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><g fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">${paths[kind] || paths.vm}</g></svg>`;
  };
  const statusLabel = state => live(state) ? 'En línea' : state === 'down' || state === 'stopped' ? 'Detenido' : 'Estado sin confirmar';
  const percentage = value => value == null || !Number.isFinite(Number(value)) ? 'Sin lectura' : `${Math.round(Number(value) * 100)} %`;
  const memory = (used, total) => used == null ? 'Sin lectura' : `${bytes(used)} / ${total == null ? '—' : bytes(total)}`;
  const ipList = values => (Array.isArray(values) ? values : values ? [values] : []).filter(Boolean).join(' · ') || 'No reportada';
  const metric = (label, value, className = '') => `<div${className ? ` class="${className}"` : ''}><span class="label">${label}</span><b>${value}</b></div>`;
  const guestDetail = guest => `<div class="label">${guest.type === 'lxc' ? 'Contenedor LXC' : 'Máquina virtual'} · ${esc(guest.node)}</div>
      <h2><i class="dot ${dot(guest.status)}"></i>${esc(guest.name || `Guest ${guest.vmid}`)}</h2>
      <div class="sheet-grid workflow-detail-grid">
        ${metric('IP', esc(ipList(guest.ips)), 'workflow-ip')}
        ${metric('Estado', esc(statusLabel(guest.status)))}
        ${metric('CPU', esc(percentage(guest.cpu)))}
        ${metric('RAM usada / asignada', esc(memory(guest.mem, guest.maxmem)))}
        ${metric('RAM usada', esc(percentage(guest.maxmem > 0 && guest.mem != null ? guest.mem / guest.maxmem : null)))}
        ${metric('Tiempo encendida', guest.status === 'running' && guest.uptime != null ? esc(duration(guest.uptime)) : '—')}
        ${metric('ID', esc(guest.vmid))}
        ${metric('Tipo', guest.type === 'lxc' ? 'LXC' : 'VM')}
      </div>`;
  const nodeDetail = (node, ip) => `<div class="label">Nodo Proxmox</div><h2><i class="dot ${dot(node.status)}"></i>${esc(node.node)}</h2>
      <div class="sheet-grid workflow-detail-grid">
        ${metric('IP', esc(ipList(ip)), 'workflow-ip')}
        ${metric('Estado', esc(statusLabel(node.status)))}
        ${metric('CPU', `${esc(percentage(node.cpu))}${node.maxcpu != null ? ` · ${esc(node.maxcpu)} núcleos` : ''}`)}
        ${metric('RAM usada / total', esc(memory(node.mem, node.maxmem)))}
        ${metric('RAM usada', esc(percentage(node.maxmem > 0 && node.mem != null ? node.mem / node.maxmem : null)))}
        ${metric('Disco usado / total', esc(memory(node.disk, node.maxdisk)))}
      </div>`;
  const rootDetail = data => `<div class="workflow-detail-brand"><img src="img/palendev-mark-light.png" alt="palen.dev"><span class="label">Topología del HomeLab</span></div>
      <h2>Inventario observado</h2><div class="sheet-grid workflow-detail-grid">
        ${metric('Nodos Proxmox', esc(data.nodes.length))}
        ${metric('Nodos en línea', esc(data.nodes.filter(n => n.status === 'online').length))}
        ${metric('Máquinas virtuales', esc((data.guests || []).filter(g => g.type !== 'lxc').length))}
        ${metric('Contenedores LXC', esc((data.guests || []).filter(g => g.type === 'lxc').length))}
      </div><p class="sub">El movimiento indica disponibilidad y relaciones del inventario; no representa volumen de tráfico.</p>`;
  const OWNER = 'workflow-detail';

  Dash.registerTab({
    id: 'workflows', label: 'Workflows', icon: Dash.icons.workflow, order: 40, title: 'Estructura del HomeLab',
    badge() { return null; },
    mount(el) {
      el.innerHTML = '<div class="topology" data-k="body"></div>';
      el.addEventListener('click', e => {
        const target = e.target.closest('[data-workflow-root], [data-workflow-node], [data-workflow-guest]');
        if (!target) return;
        const current = Dash.data?.integrations?.proxmox?.data;
        if (!current) return;
        if (target.hasAttribute('data-workflow-root')) return Dash.sheet.open(rootDetail(current), OWNER);
        if (target.hasAttribute('data-workflow-node')) {
          const node = current.nodes?.find(n => n.node === target.dataset.workflowNode);
          if (node) Dash.sheet.open(nodeDetail(node, node.ip || Dash.data?.network?.nodes?.[node.node]), OWNER);
          return;
        }
        const guest = current.guests?.find(g => String(g.vmid) === target.dataset.workflowGuest && g.node === target.dataset.workflowHost);
        if (guest) Dash.sheet.open(guestDetail(guest), OWNER);
      });
    },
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
          : { x: index === 0 ? 450 : 1550, y: 220 };
        const orbit = narrow ? { rx: 335, ry: 118 } : { rx: 320, ry: 164 };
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
      const links = hubs.map((h, hi) => `<line class="spider-link ${live(h.node.status) ? 'is-live' : 'is-off'}" style="--flow-delay:${hi * 350}ms" x1="${root.x}" y1="${root.y}" x2="${h.center.x}" y2="${h.center.y}"/>`
        + h.satellites.map((s, si) => `<line class="spider-link ${live(h.node.status) && live(s.guest.status) ? 'is-live' : 'is-off'}" style="--flow-delay:${(si % 8) * 180}ms" x1="${h.center.x}" y1="${h.center.y}" x2="${s.pos.x.toFixed(1)}" y2="${s.pos.y.toFixed(1)}"/>`).join('')).join('');
      const hubNodes = hubs.map((h, index) => `<button class="spider-node spider-hub ${live(h.node.status) ? 'is-live' : 'is-off'}" type="button" data-workflow-node="${esc(h.node.node)}" style="left:${h.center.x / width * 100}%;top:${h.center.y / height * 100}%;--pulse-delay:${index * 260}ms" aria-label="Detalles del nodo Proxmox ${esc(h.node.node)}">
          <span class="spider-glyph spider-glyph-node">${glyph('node')}<i class="dot ${dot(h.node.status)}"></i></span>
          <span class="spider-copy"><b>${esc(h.node.node)}</b><small>Proxmox · ${h.hosted.length} guests</small></span>
          ${h.relatedNode.length ? `<span class="spider-check-count" title="Checks asociados por IP">${h.relatedNode.length}</span>` : ''}
        </button>`).join('');
      const guestNodes = hubs.flatMap(h => h.satellites.map((s, index) => `<button class="spider-node spider-guest ${live(s.guest.status) ? 'is-live' : 'is-off'}" type="button" data-workflow-guest="${esc(s.guest.vmid)}" data-workflow-host="${esc(s.guest.node)}" style="left:${s.pos.x / width * 100}%;top:${s.pos.y / height * 100}%;--pulse-delay:${(index % 8) * 170}ms" aria-label="Detalles de ${s.guest.type === 'lxc' ? 'LXC' : 'VM'} ${esc(s.guest.name || s.guest.vmid)}">
          <span class="spider-glyph ${s.guest.type === 'lxc' ? 'spider-glyph-lxc' : 'spider-glyph-vm'}">${glyph(s.guest.type === 'lxc' ? 'lxc' : 'vm')}<i class="dot ${dot(s.guest.status)}"></i></span>
          <span class="spider-copy"><b>${esc(s.guest.name || `Guest ${s.guest.vmid}`)}</b><small>${esc(s.guest.type === 'lxc' ? 'LXC' : 'VM')} · ${esc(s.guest.vmid)}</small></span>
          ${s.related.length ? `<span class="spider-check-count" title="Checks asociados por IP">${s.related.length}</span>` : ''}
        </button>`)).join('');
      const allOnline = data.nodes.filter(n => n.status === 'online').length;
      body.innerHTML = `<div class="topology-head"><div><span class="label">Topología observada · movimiento = enlace en línea</span><b>${data.nodes.length} nodos · ${guests.length} VMs/LXC · ${checks.length} checks</b></div>
          <small>${allOnline}/${data.nodes.length} nodos en línea${unmatched.length ? ` · ${unmatched.length} servicios sin enlace por IP` : ''}</small></div>
        <div class="spider-map" style="--spider-width:${width};--spider-height:${height}">
          <svg class="spider-lines" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" aria-hidden="true">
            <defs><filter id="spider-glow"><feGaussianBlur stdDeviation="2.2" result="blur"/><feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>
            ${links}
          </svg>
          <button class="spider-node spider-core ${allOnline ? 'is-live' : ''}" type="button" data-workflow-root style="left:${root.x / width * 100}%;top:${root.y / height * 100}%" aria-label="Abrir resumen del HomeLab">
            <span class="spider-glyph spider-glyph-core">${glyph('homelab')}</span><span class="spider-copy"><b>HOMELAB</b><small>${data.nodes.length} nodos · ${guests.length} guests</small></span><img class="spider-palen-logo" src="img/palendev-mark-light.png" alt="palen.dev">
          </button>
          ${hubNodes}${guestNodes}
        </div>`;
    },
  });
})();
