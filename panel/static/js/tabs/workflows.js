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
  const metric = (icon, label, value, extra = '') => `<div class="workflow-stat"><span class="workflow-stat-icon">${icon}</span><span class="workflow-stat-copy"><span class="label">${label}</span><b>${value}</b>${extra}</span></div>`;
  const meter = (used, total) => {
    const ratio = used != null && total > 0 ? Math.max(0, Math.min(100, Number(used) / Number(total) * 100)) : null;
    return `<div class="workflow-meter" role="img" aria-label="${ratio == null ? 'Uso de memoria sin lectura' : `${Math.round(ratio)} por ciento de memoria usada`}"><i${ratio == null ? '' : ` style="width:${ratio.toFixed(1)}%"`}></i></div>`;
  };
  const statusPill = state => `<span class="workflow-status ${dot(state)}"><i class="dot ${dot(state)}"></i>${esc(statusLabel(state))}</span>`;
  const ipHero = (ip, label = 'Dirección IP') => `<div class="workflow-ip-hero"><span class="workflow-ip-icon">${Dash.icons.globe}</span><span><small>${label}</small><b>${esc(ipList(ip))}</b><em class="workflow-recording-note">IP oculta por modo grabación</em></span></div>`;
  const sheetHead = (type, title, state) => `<header class="workflow-sheet-head"><span class="workflow-sheet-kind">${type}</span><h2>${esc(title)}</h2>${statusPill(state)}</header>`;
  const sheetFooter = `<footer class="workflow-sheet-footer"><span>Lectura del inventario Proxmox</span><button type="button" class="workflow-dismiss">Cerrar</button></footer>`;
  const guestDetail = guest => `<div class="workflow-sheet">
      ${sheetHead(guest.type === 'lxc' ? 'Contenedor LXC' : 'Máquina virtual', guest.name || `Guest ${guest.vmid}`, guest.status)}
      ${ipHero(guest.ips)}
      <div class="workflow-detail-grid">
        ${metric(Dash.icons.cpu, 'CPU', esc(percentage(guest.cpu)))}
        ${metric(Dash.icons.memory, 'Memoria usada', esc(guest.mem == null ? 'No disponible' : bytes(guest.mem)), meter(guest.mem, guest.maxmem))}
        ${metric(Dash.icons.database, 'Memoria asignada', esc(guest.maxmem == null ? 'No disponible' : bytes(guest.maxmem)))}
        ${metric(Dash.icons.clock, 'Tiempo encendida', guest.status === 'running' && guest.uptime != null ? esc(duration(guest.uptime)) : 'No disponible')}
        ${metric(Dash.icons.server, 'Nodo anfitrión', esc(guest.node))}
        ${metric(Dash.icons.box || Dash.icons.server, 'Tipo', guest.type === 'lxc' ? 'LXC' : 'VM')}
        ${metric(Dash.icons.list, 'ID', esc(guest.vmid))}
      </div>${sheetFooter}</div>`;
  const nodeDetail = (node, ip) => `<div class="workflow-sheet">
      ${sheetHead('Nodo Proxmox', node.node, node.status)}
      ${ipHero(ip)}
      <div class="workflow-detail-grid">
        ${metric(Dash.icons.cpu, 'CPU', `${esc(percentage(node.cpu))}${node.maxcpu != null ? ` · ${esc(node.maxcpu)} núcleos` : ''}`)}
        ${metric(Dash.icons.memory, 'Memoria usada', esc(node.mem == null ? 'No disponible' : bytes(node.mem)), meter(node.mem, node.maxmem))}
        ${metric(Dash.icons.database, 'Memoria total', esc(node.maxmem == null ? 'No disponible' : bytes(node.maxmem)))}
        ${metric(Dash.icons.clock, 'Tiempo encendido', node.uptime == null ? 'No disponible' : esc(duration(node.uptime)))}
        ${metric(Dash.icons.database, 'Disco usado / total', esc(memory(node.disk, node.maxdisk)))}
      </div>${sheetFooter}</div>`;
  const rootDetail = data => `<div class="workflow-sheet">
      <div class="workflow-sheet-head workflow-root-head"><img src="img/palendev-wordmark-light.png" alt="palen.dev"><span><span class="workflow-sheet-kind">Topología observada</span><h2>HomeLab</h2></span>${statusPill(data.nodes.every(n => n.status === 'online') ? 'online' : 'unknown')}</div>
      <div class="workflow-root-counts">
        ${metric(Dash.icons.server, 'Nodos', esc(data.nodes.length))}
        ${metric(Dash.icons.monitor, 'Máquinas virtuales', esc((data.guests || []).filter(g => g.type !== 'lxc').length))}
        ${metric(Dash.icons.database, 'Contenedores LXC', esc((data.guests || []).filter(g => g.type === 'lxc').length))}
      </div><p class="workflow-root-note">Resumen del inventario leído en Proxmox. Las cifras se actualizan con el siguiente sondeo.</p>${sheetFooter}</div>`;
  const OWNER = 'workflow-detail';

  Dash.registerTab({
    id: 'workflows', label: 'Workflows', icon: Dash.icons.workflow, order: 40, title: 'Estructura del HomeLab',
    badge() { return null; },
    mount(el) {
      el.innerHTML = '<div class="topology" data-k="body"></div>';
      document.getElementById('sheet-body').addEventListener('click', e => {
        if (e.target.closest('.workflow-dismiss') && Dash.sheet.owner === OWNER) Dash.sheet.close();
      });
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
          : { x: index === 0 ? 610 : 1390, y: 220 };
        const nodeIp = node.ip || nodeIps[node.node] || '';
        const relatedNode = checksFor(nodeIp, checks);
        const satellites = hosted.map((guest, i) => {
          const pos = narrow
            ? { x: center.x + 335 * Math.cos(-Math.PI / 2 + Math.PI * 2 * i / Math.max(hosted.length, 1)), y: center.y + 118 * Math.sin(-Math.PI / 2 + Math.PI * 2 * i / Math.max(hosted.length, 1)) }
            : { x: index === 0 ? 170 : 1830, y: (i + 0.5) * height / Math.max(hosted.length, 1) };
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
      const links = hubs.map((h, hi) => `<path class="spider-link ${live(h.node.status) ? 'is-live' : 'is-off'}" style="--flow-delay:${hi * 350}ms" d="M${root.x} ${root.y} C${(root.x + h.center.x) / 2} ${root.y}, ${(root.x + h.center.x) / 2} ${h.center.y}, ${h.center.x} ${h.center.y}"/>`
        + h.satellites.map((s, si) => {
          const start = h.center.x < root.x ? h.center.x - 80 : h.center.x + 80;
          const end = h.center.x < root.x ? s.pos.x + 150 : s.pos.x - 150;
          return `<path class="spider-link ${live(h.node.status) && live(s.guest.status) ? 'is-live' : 'is-off'}" style="--flow-delay:${(si % 8) * 180}ms" d="M${start} ${h.center.y} C${(start + end) / 2} ${h.center.y}, ${(start + end) / 2} ${s.pos.y.toFixed(1)}, ${end} ${s.pos.y.toFixed(1)}"/>`;
        }).join('')).join('');
      const hubNodes = hubs.map((h, index) => `<button class="spider-node spider-hub ${live(h.node.status) ? 'is-live' : 'is-off'}" type="button" data-workflow-node="${esc(h.node.node)}" style="left:${h.center.x / width * 100}%;top:${h.center.y / height * 100}%;--pulse-delay:${index * 260}ms" aria-label="Detalles del nodo Proxmox ${esc(h.node.node)}">
          <span class="spider-glyph spider-glyph-node">${glyph('node')}<i class="dot ${dot(h.node.status)}"></i></span>
          <span class="spider-copy"><b>${esc(h.node.node)}</b><small>Proxmox · ${h.hosted.length} guests</small></span>
          ${h.relatedNode.length ? `<span class="spider-check-count" title="Checks asociados por IP">${h.relatedNode.length}</span>` : ''}
        </button>`).join('');
      const guestNodes = hubs.flatMap(h => h.satellites.map((s, index) => `<button class="spider-node spider-guest ${live(s.guest.status) ? 'is-live' : 'is-off'} ${h.center.x < root.x ? 'guest-left' : 'guest-right'}" type="button" data-workflow-guest="${esc(s.guest.vmid)}" data-workflow-host="${esc(s.guest.node)}" style="left:${s.pos.x / width * 100}%;top:${s.pos.y / height * 100}%;--pulse-delay:${(index % 8) * 170}ms" aria-label="Detalles de ${s.guest.type === 'lxc' ? 'LXC' : 'VM'} ${esc(s.guest.name || s.guest.vmid)}">
          <span class="spider-glyph ${s.guest.type === 'lxc' ? 'spider-glyph-lxc' : 'spider-glyph-vm'}">${glyph(s.guest.type === 'lxc' ? 'lxc' : 'vm')}<i class="dot ${dot(s.guest.status)}"></i></span>
          <span class="spider-copy"><b>${esc(s.guest.name || `Guest ${s.guest.vmid}`)}</b><small>${esc(s.guest.type === 'lxc' ? 'Contenedor LXC' : 'Máquina virtual')} · ${esc(s.guest.vmid)}</small></span>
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
            <img class="spider-palen-logo" src="img/palendev-wordmark-light.png" alt="palen.dev"><span class="spider-copy"><b>HomeLab</b><small>${data.nodes.length} nodos · ${guests.length} guests</small></span>
          </button>
          ${hubNodes}${guestNodes}
        </div>`;
    },
  });
})();
