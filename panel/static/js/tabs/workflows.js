/* Pestaña Workflows (mapa del homelab, diseño de Jordan 09/10): los nodos de Proxmox a los lados del
   centro (marca de Proxmox con «HomeLab» debajo) y sus VMs/LXC en columnas, unidos por cables animados (encendida = morado
   en movimiento, apagada = gris quieto). Tocar un nodo o un guest abre su ficha. Solo usa el inventario
   real de Proxmox; lo que no llega se muestra como «—».
   Todo se dibuja en un único SVG con las medidas reales del contenedor: sin medir el DOM ni depender
   del zoom del lienzo. El modo grabación oculta las IPs igual que en el resto (son nodos de texto). */
(function () {
  'use strict';
  const { esc, bytes, duration } = Dash.util;
  const p = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  // Iconos propios de esta pestaña (el resto viene de Dash.icons).
  const I = Object.assign({}, Dash.icons, {
    layers: p('<path d="m12 2.5 9 4.8-9 4.8-9-4.8z"/><path d="m3 12 9 4.8 9-4.8"/><path d="m3 16.7 9 4.8 9-4.8"/>'),
    box: p('<path d="m12 3 8 4.5v9L12 21l-8-4.5v-9z"/><path d="m4 7.5 8 4.5 8-4.5M12 12v9"/>'),
    hash: p('<path d="M5 9h14M5 15h14M10 3 8 21M16 3l-2 18"/>'),
    external: p('<path d="M14 4h6v6M20 4l-9 9"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>'),
    pin: p('<path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>'),
  });
  const OWNER = 'mapa';
  let centro = null;   // dónde quedó el círculo del centro en el último dibujo (px del contenedor)
  const nodeIp = n => n.ip || Dash.data?.network?.nodes?.[n.node] || '';
  let openRef = null;                                   // ficha abierta: 'node:lab01' o 'guest:lab01/105'

  const pct = (a, b) => b ? Math.round(a / b * 100) : 0;
  const icon = (name, x, y, size, color) => (I[name] || '').replace('<svg ', `<svg x="${x}" y="${y}" width="${size}" height="${size}" color="${color}" `);
  const cut = (text, max) => text.length > max ? text.slice(0, max - 1) + '…' : text;
  const isLxc = g => g.type === 'lxc';
  const VM = '#B07AFF', LXC = '#6F9BFF', PVE = '#FF8A3D';

  /* ---------- fichas (hoja) ---------- */
  const cell = (ic, label, value, extra = '') => `<div class="mx-cell">${I[ic]}<div><span>${label}</span><b>${value}</b>${extra}</div></div>`;
  const bar = v => `<div class="mx-bar"><i style="width:${Math.max(0, Math.min(100, v))}%"></i></div>`;
  const ipBlock = (ips, ic) => {
    const rec = !!Dash.settings.recording, ip = (ips || []).join(' · ');
    return `<div class="mx-ip">${I[ic]}<div><span>Dirección IP${rec ? ' (oculta)' : ''}</span>
      <b>${ip ? esc(ip) : 'Sin IP detectada'}</b><small>${rec ? 'IP oculta por modo grabación' : ip ? 'Red local' : 'Encendida sin agente QEMU o apagada'}</small></div></div>`;
  };
  function guestSheet(g) {
    const on = g.status === 'running', lxc = isLxc(g);
    return `<div class="mx">
      <header><i class="mx-tile ${lxc ? 'lxc' : 'vm'}">${I[lxc ? 'layers' : 'monitor']}</i>
        <div><h2>${esc(g.name || String(g.vmid))}<span class="mx-pill ${on ? '' : 'off'}"><i></i>${on ? 'En línea' : 'Apagada'}</span></h2>
        <p>${lxc ? 'Contenedor LXC' : 'Máquina virtual (VM)'}</p></div></header>
      ${ipBlock(g.ips, 'globe')}
      <div class="mx-grid three">
        ${cell('cpu', 'CPU', on ? `${Math.round((g.cpu || 0) * 100)} %` : '—', `<small>${g.maxcpu || '—'} núcleo${g.maxcpu === 1 ? '' : 's'}</small>`)}
        ${cell('memory', 'Memoria usada', on ? bytes(g.mem) : '—', bar(pct(g.mem, g.maxmem)))}
        ${cell('database', 'Memoria asignada', bytes(g.maxmem))}
      </div>
      <div class="mx-grid four">
        ${cell('clock', 'Tiempo encendido', on ? duration(g.uptime) : '—')}
        ${cell('server', 'Nodo anfitrión', esc(g.node))}
        ${cell(lxc ? 'box' : 'monitor', 'Tipo', lxc ? 'LXC' : 'VM')}
        ${cell('hash', 'ID', g.vmid)}
      </div>
      <div class="actions"><button class="btn" data-act="close" type="button">${I.close} Cerrar</button>
        <button class="btn primary" data-act="details" data-key="${esc(`${g.node}/${g.vmid}`)}" type="button">${I.external} Ver detalles</button></div></div>`;
  }
  function nodeSheet(n, guests) {
    const up = n.status === 'online', mine = guests.filter(g => g.node === n.node);
    const vms = mine.filter(g => !isLxc(g)).length;
    return `<div class="mx">
      <header><i class="mx-tile prox">${I.server}</i>
        <div><h2>${esc(n.node)}<span class="mx-pill ${up ? '' : 'off'}"><i></i>${up ? 'En línea' : 'Caído'}</span></h2><p>Proxmox VE</p></div></header>
      ${ipBlock(nodeIp(n) ? [nodeIp(n)] : [], 'pin')}
      <div class="mx-grid three">
        ${cell('cpu', 'CPU', up ? `${Math.round((n.cpu || 0) * 100)} %` : '—', `<small>${n.maxcpu || '—'} núcleos</small>`)}
        ${cell('memory', 'RAM', up ? `${bytes(n.mem, 0)} / ${bytes(n.maxmem, 0)}` : '—', bar(pct(n.mem, n.maxmem)))}
        ${cell('database', 'Disco', up && n.maxdisk ? `${bytes(n.disk, 0)} / ${bytes(n.maxdisk, 0)}` : '—', bar(pct(n.disk, n.maxdisk)))}
      </div>
      <div class="mx-grid three">
        ${cell('clock', 'Tiempo encendido', up ? duration(n.uptime) : '—')}
        ${cell('server', 'Tipo', 'Nodo Proxmox')}
        ${cell('box', 'Inventario', `${vms} VM · ${mine.length - vms} LXC`)}
      </div>
      <div class="actions"><button class="btn" data-act="close" type="button">${I.close} Cerrar</button>
        <button class="btn primary" data-act="details" type="button">${I.external} Ver detalles</button></div></div>`;
  }

  /* ---------- mapa (SVG) ---------- */
  function draw(svgBox, pve) {
    const W = Math.max(900, svgBox.clientWidth || 1800), H = Math.max(360, svgBox.clientHeight || 500);
    const nodes = pve.nodes.slice(0, 2);
    const sides = nodes.length === 2 ? [nodes[1], nodes[0]] : [nodes[0]];   // como el diseño: sunny a la izquierda, lab01 a la derecha
    const order = list => list.slice().sort((a, b) => (a.status !== 'running') - (b.status !== 'running') || a.vmid - b.vmid);
    const cw = Math.max(250, Math.min(340, W * (W < 1400 ? 0.28 : 0.19))), gap = 8, legendH = 64;
    const cx = W / 2, cy = (H - legendH) / 2 + 4, r = Math.min(118, (H - legendH) * 0.29);
    const nodeW = 170, nodeH = 170;
    const nodeX = side => side === 0 ? cx - r - 70 - nodeW : cx + r + 70;       // x de la esquina izquierda
    let wires = '', cards = '', nodesSvg = '';

    sides.forEach((n, side) => {
      const list = order(pve.guests.filter(g => g.node === n.node));
      const count = Math.max(1, list.length);
      const ch = Math.min(H > 600 ? 74 : 64, (H - gap * (count - 1)) / count), top = (H - (ch * count + gap * (count - 1))) / 2;
      const nx = nodeX(side), ny = cy - nodeH / 2, up = n.status === 'online';
      const portX = side === 0 ? nx : nx + nodeW;                                // lado del nodo hacia sus guests
      const fs = Math.min(21, ch * 0.34), maxChars = Math.floor((cw - 110 - (32 + Math.min(34, ch * 0.55))) / (fs * 0.56));
      list.forEach((g, i) => {
        const y = top + i * (ch + gap), x = side === 0 ? 0 : W - cw, on = g.status === 'running' && up;
        const edge = side === 0 ? x + cw : x, ey = y + ch / 2;
        const py = cy + (i - (list.length - 1) / 2) * Math.min(14, 110 / count);  // los cables llegan escalonados al nodo
        const dx = Math.abs(portX - edge) * 0.5, s = side === 0 ? -1 : 1;
        const d = `M${portX},${py} C${portX + s * dx},${py} ${edge - s * dx},${ey} ${edge},${ey}`;
        wires += `<path class="wire-bg" d="${d}"/><path class="wire ${on ? 'on' : ''}" d="${d}"/>`;
        const lxc = isLxc(g), col = lxc ? LXC : VM, is = Math.min(34, ch * 0.55);
        cards += `<g class="mcard ${on ? '' : 'off'}" data-ref="guest:${esc(n.node)}/${g.vmid}" tabindex="0">
          <rect class="mbg" x="${x}" y="${y}" width="${cw}" height="${ch}" rx="12"/>
          ${icon(lxc ? 'layers' : 'monitor', x + 20, ey - is / 2, is, col)}
          <text class="mname" x="${x + 32 + is}" y="${ey}" font-size="${fs}">${esc(cut(g.name || String(g.vmid), maxChars))}</text>
          <rect class="mtag ${lxc ? 'lxc' : 'vm'}" x="${x + cw - 104}" y="${ey - 15}" width="52" height="30" rx="15"/>
          <text class="mtag-t ${lxc ? 'lxc' : 'vm'}" x="${x + cw - 78}" y="${ey}" font-size="15">${lxc ? 'LXC' : 'VM'}</text>
          <circle class="mdot ${g.status === 'running' ? '' : 'off'}" cx="${x + cw - 26}" cy="${ey}" r="7"/></g>`;
      });
      // nodo ↔ centro
      const a = side === 0 ? nx + nodeW : nx, b = side === 0 ? cx - r : cx + r;
      wires += `<path class="wire-bg" d="M${a},${cy} L${b},${cy}"/><path class="wire core ${up ? 'on' : ''}" d="M${a},${cy} L${b},${cy}"/>`;
      const running = list.filter(g => g.status === 'running').length;
      nodesSvg += `<g class="mnode ${up ? '' : 'off'}" data-ref="node:${esc(n.node)}" tabindex="0">
        <rect class="mbg" x="${nx}" y="${ny}" width="${nodeW}" height="${nodeH}" rx="20"/>
        ${icon('server', nx + nodeW / 2 - 28, ny + 26, 56, PVE)}
        <circle class="mdot ${up ? '' : 'off'}" cx="${nx + nodeW - 22}" cy="${ny + 22}" r="8"/>
        <text class="nname" x="${nx + nodeW / 2}" y="${ny + 112}">${esc(cut(n.node, 11))}</text>
        <text class="nsub" x="${nx + nodeW / 2}" y="${ny + 142}">${up ? `${running}/${list.length} · Proxmox` : 'Caído'}</text></g>`;
    });

    const guests = pve.guests.length, nodesOn = pve.nodes.filter(n => n.status === 'online').length;
    const center = `<g class="mcenter" data-ref="center" tabindex="0">
        <circle class="halo" cx="${cx}" cy="${cy}" r="${r + 14}"/>
        <circle class="ring" cx="${cx}" cy="${cy}" r="${r}"/>
          ${`<g class="mmarca" transform="translate(${cx} ${cy - r * 0.12})">
            <path d="M${-r * 0.52} ${-r * 0.52}L${-r * 0.073} ${-r * 0.073}L${-r * 0.52} ${r * 0.52}Z" fill="#e57000"/>
            <path d="M${r * 0.52} ${-r * 0.52}L${r * 0.073} ${-r * 0.073}L${r * 0.52} ${r * 0.52}Z" fill="#e57000"/>
            <path d="M${-r * 0.32} ${-r * 0.52}L${r * 0.32} ${-r * 0.52}L0 ${-r * 0.11}Z" fill="#e57000" opacity=".85"/>
            <path d="M${-r * 0.32} ${r * 0.52}L${r * 0.32} ${r * 0.52}L0 ${r * 0.11}Z" fill="#e57000" opacity=".85"/></g>`}
        <text class="ctitle" x="${cx}" y="${cy + r * 0.64}" font-size="${r * 0.16}">HomeLab</text>
        <text class="csub" x="${cx}" y="${cy + r * 0.83}" font-size="${r * 0.11}">${nodesOn}/${pve.nodes.length} nodos · ${guests} guests</text></g>`;
    centro = { cx, cy, r };
    const lw = Math.min(760, W - 2 * cw - 80), lx = cx - lw / 2, ly = H - legendH + 6, third = lw / 3;
    const legend = `<g class="mlegend"><rect class="mbg" x="${lx}" y="${ly}" width="${lw}" height="${legendH - 10}" rx="14"/>
      ${[['server', PVE, 'Nodo Proxmox'], ['monitor', VM, 'Máquina virtual'], ['layers', LXC, 'Contenedor LXC']].map(([ic, c, t], i) =>
        `${icon(ic, lx + i * third + 18, ly + 12, 30, c)}<text x="${lx + i * third + 58}" y="${ly + (legendH - 10) / 2}">${t}</text>`).join('')}</g>`;
    return `<svg class="mapa-svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">${wires}${cards}${nodesSvg}${center}${legend}</svg>`;
  }

  function openSheet(ref) {
    const pve = Dash.data?.integrations?.proxmox?.data;
    if (!pve) return;
    if (ref === 'center') return Dash.go('proxmox');
    const [kind, id] = ref.split(':');
    const html = kind === 'node' ? (n => n && nodeSheet(n, pve.guests))(pve.nodes.find(n => n.node === id))
      : (g => g && guestSheet(g))(pve.guests.find(g => `${g.node}/${g.vmid}` === id));
    if (!html) return;
    const same = openRef === ref && Dash.sheet.owner === OWNER;
    openRef = ref;
    same ? Dash.sheet.update(html, OWNER) : Dash.sheet.open(html, OWNER);
  }

  Dash.registerTab({
    id: 'workflows', label: 'Workflows', icon: Dash.icons.workflow, order: 40, title: 'Estructura del HomeLab',
    badge() { return null; },

    mount(el) {
      // Yayen vive encima del círculo del centro: el SVG se redibuja en cada sondeo y él no debe reiniciarse.
      // T-103: Yayen vuelve a vivir en el centro del mapa (salvo que pasee por la pantalla, Ajustes).
      el.innerHTML = '<div class="mapa"><div class="mapa-dibujo" data-k="body"></div><div class="mapa-yayen" data-k="yayen" aria-hidden="true"></div></div>';
      Dash.yayen?.avatar?.(el.querySelector('[data-k="yayen"]'), 'workflows');
      el.addEventListener('click', e => {
        const g = e.target.closest('[data-ref]');
        if (g) openSheet(g.dataset.ref);
      });
      document.getElementById('sheet-body').addEventListener('click', e => {
        if (Dash.sheet.owner !== OWNER) return;
        const a = e.target.closest('[data-act]');
        if (a?.dataset.act === 'close') Dash.sheet.close();
        if (a?.dataset.act === 'details') {   // abre la VM en Servidores, donde están los botones de encendido
          const key = a.dataset.key;
          Dash.sheet.close(); Dash.go('proxmox');
          if (key) setTimeout(() => document.querySelector(`[data-view="proxmox"] [data-guest="${CSS.escape(key)}"]`)?.click(), 60);
        }
      });
      Dash.on('sheet-closed', () => { openRef = null; });
      window.addEventListener('resize', () => { if (Dash.current === 'workflows' && Dash.data) this.render(Dash.data, el); });
    },

    render(d, el) {
      const body = el.querySelector('[data-k="body"]'), pve = d.integrations.proxmox?.data;
      if (!pve) {
        body.innerHTML = `<div class="empty">${esc(d.integrations.proxmox?.error || 'Conectando con Proxmox…')}</div>`;
        return;
      }
      body.innerHTML = draw(body, pve);
      const yy = el.querySelector('[data-k="yayen"]'), pasea = Dash.settings.yayenPasea === true;
      el.querySelector('.mapa')?.classList.toggle('con-yayen', !pasea);
      if (yy && centro && !pasea) {
        const size = centro.r * 1.42;
        Object.assign(yy.style, { display: '', width: `${size}px`, height: `${size}px`, left: `${centro.cx - size / 2}px`, top: `${centro.cy - centro.r * 0.17 - size / 2}px` });
      } else if (yy) yy.style.display = 'none';
      if (openRef && Dash.sheet.owner === OWNER) openSheet(openRef);   // la ficha abierta se mantiene al día
    },
  });
})();
