/* Red local: comprobaciones reales y contadores del propio CT. No simula paquetes ni el estado
   del switch; para WAN/IP pública hace falta habilitar una lectura local de OPNsense. */
(function () {
  'use strict';
  const { esc, checkLevel } = Dash.util;
  const I = Dash.icons;
  const state = c => !c ? 'unknown' : c.status === 'up' ? 'ok' : checkLevel(c.status);
  const rate = n => {
    if (n == null) return 'Sin lectura';
    if (n < 1024) return `${Math.round(n)} B/s`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB/s`;
    return `${(n / 1024 / 1024).toFixed(1)} MB/s`;
  };

  Dash.registerTab({
    id: 'red', label: 'Red', icon: I.globe, order: 55, title: 'Red',
    subtitle: () => '',

    mount(el) {
      el.innerHTML = '<div class="net-board" data-k="body"></div>';
      el.addEventListener('click', e => {
        const go = e.target.closest('[data-go]');
        if (go) Dash.go(go.dataset.go);
      });
    },

    render(d, el) {
      const network = d.network || {}, checks = d.checks || [];
      const firewallCheck = checks.find(c => c.id === 'net-opnsense');
      const pve = d.integrations.proxmox?.data;
      const guests = pve?.guests || [], nodes = pve?.nodes || [];
      const firewall = network.firewall || {}, isp = network.isp || {};
      const opnsense = d.integrations.opnsense || {};
      const allOpnsenseInterfaces = opnsense.data?.interfaces || [];
      const wanInterface = allOpnsenseInterfaces.find(iface => String(iface.id).toLowerCase() === 'wan')
        || allOpnsenseInterfaces.find(iface => /\bwan\b/i.test(String(iface.name || '')));
      const opnsenseInterfaces = wanInterface ? [wanInterface] : [];
      const wanHasRates = Number.isFinite(wanInterface?.rx_rate) && Number.isFinite(wanInterface?.tx_rate);
      const raspberry = checks.find(c => c.id === 'raspi-adguard')?.metrics?.network || null;
      const jordanPc = checks.find(c => c.id === 'jordan-pc')?.metrics?.network || null;
      const lanIp = firewall.lan_ip || firewall.ip;
      const latency = firewallCheck?.latency == null ? Dash.util.checkText(firewallCheck?.status || 'unknown') : `${firewallCheck.latency} ms`;
      const body = el.querySelector('[data-k="body"]');

      const devices = [
        ...(opnsenseInterfaces.length ? opnsenseInterfaces.map(iface => ({
          id: `opnsense-${iface.id}`, name: 'OPNsense · WAN', detail: 'Interfaz WAN',
          network: iface.rx_rate == null || iface.tx_rate == null ? null : { ...iface, source: iface.source },
          status: opnsense.ok ? 'online' : 'unknown',
        })) : [{ id: 'opnsense', name: firewall.name || 'OPNsense', detail: firewall.ip || 'Gateway LAN', network: null, status: firewallCheck?.status || 'unknown' }]),
        ...(network.devices || []).map(dev => ({ id: dev.id, name: dev.name,
          detail: dev.ip ? `Detectado · ${dev.ip}` : 'No visto en la tabla ARP',
          network: dev.network || (dev.id === 'raspberry-pi' ? raspberry : dev.id === 'jordan-pc' ? jordanPc : null), status: dev.observed ? 'online' : 'unknown' })),
        ...nodes.map(n => ({ id: `node-${n.node}`, name: `Nodo ${n.node}`, detail: n.ip || 'IP sin registrar', network: n.network, status: n.status })),
        ...guests.map(g => ({ id: `guest-${g.node}-${g.vmid}`, name: `${g.vmid} · ${g.name || 'Guest'}`,
          detail: `${g.type === 'lxc' ? 'LXC' : 'VM'} · ${g.node}${g.ips?.[0] ? ` · ${g.ips[0]}` : ''}${g.status !== 'running' ? ' · apagada' : ''}`,
          network: g.network, status: g.status })),
      ];
      const maxRate = Math.max(1, ...devices.flatMap(x => [x.network?.rx_rate, x.network?.tx_rate]).filter(Number.isFinite));
      const trafficRows = devices.map(x => {
        const n = x.network, known = n && Number.isFinite(n.rx_rate) && Number.isFinite(n.tx_rate);
        const rx = known ? Math.max(0, n.rx_rate) : null, tx = known ? Math.max(0, n.tx_rate) : null;
        const source = n?.source || (x.id.startsWith('guest-') && x.status !== 'running' ? 'VM/LXC apagado' : x.id.startsWith('guest-') || x.id.startsWith('node-') ? 'Sin contador disponible' : x.id === 'opnsense' ? opnsense.error || 'API de solo lectura pendiente' : x.id === 'jordan-pc' ? 'Agente local · métricas disponibles solo cuando responde TCP/9123' : 'ARP identifica el equipo, no mide bytes');
        const dot = x.status === 'running' || x.status === 'online' || x.status === 'up' ? 'ok' : x.status === 'unknown' ? '' : 'error';
        return `<div class="traffic-row" title="${esc(source)}">
          <span class="traffic-device"><i class="dot ${dot}"></i><b>${esc(x.name)}</b><small>${esc(x.detail)}</small></span>
          ${known ? `<span class="traffic-meter"><i class="rx" style="width:${Math.min(100, rx / maxRate * 100)}%"></i><i class="tx" style="width:${Math.min(100, tx / maxRate * 100)}%"></i></span>
            <span class="traffic-values"><b>↓ ${rate(rx)}</b><b>↑ ${rate(tx)}</b></span>`
            : `<span class="traffic-missing">${x.id === 'jordan-pc' && !n ? 'Sin tasa del agente' : x.id === 'opnsense' ? 'Sin lectura de API' : x.status === 'running' || x.status === 'online' || x.status === 'up' ? 'Esperando segunda muestra' : 'Sin equipo en línea'}</span>`}
        </div>`;
      }).join('');
      const covered = devices.filter(x => x.network?.source).length;

      body.innerHTML = `
        <section class="net-path" aria-label="Estado de la conexión local">
          <article class="card net-hop net-wan">
            <i class="net-icon">${I.globe}</i>
            <div class="net-hop-copy"><span class="label">Salida WAN</span><b>${esc(isp.name || 'Proveedor de Internet')}</b>
              <small>${wanHasRates ? `↓ ${rate(wanInterface.rx_rate)} · ↑ ${rate(wanInterface.tx_rate)}` : 'Esperando lectura de tráfico WAN'}</small></div>
            <span class="net-state ${wanHasRates ? 'ok' : 'unknown'}"><i class="dot ${wanHasRates ? 'ok' : ''}"></i>${wanHasRates ? 'Tráfico medido' : 'Muestreando'}</span>
          </article>
          <div class="net-link"><span>WAN</span><i></i></div>
          <article class="card net-hop net-firewall ${state(firewallCheck)}">
            <i class="net-icon">${I.shield}</i>
            <div class="net-hop-copy"><span class="label">Cortafuegos</span><b>${esc(firewall.name || 'OPNsense')}</b>
              <small>${esc(firewall.ip || '')} · ${esc(firewall.detail || 'Comprobación TCP local')}</small></div>
            <span class="net-state ${state(firewallCheck)}"><i class="dot ${state(firewallCheck)}"></i>${esc(latency)}</span>
          </article>
          <div class="net-link"><span>LAN</span><i></i></div>
          <article class="card net-hop net-lan">
            <i class="net-icon">${I.server}</i>
            <div class="net-hop-copy"><span class="label">Red local</span><b>LAN · OPNsense</b>
              <small>${esc(lanIp ? `Puerta de enlace ${lanIp}` : 'IP de LAN sin registrar')}</small></div>
            <span class="net-state ${firewallCheck?.status === 'up' ? 'ok' : 'unknown'}"><i class="dot ${firewallCheck?.status === 'up' ? 'ok' : ''}"></i>${firewallCheck?.status === 'up' ? 'En línea' : 'Sin lectura'}</span>
          </article>
        </section>
        <section class="net-lower">
          <article class="card net-traffic">
            <div class="net-card-head"><div><span class="label">Tráfico observado</span><b>${devices.length} equipos · ${covered} con tasa medida</b></div><span class="traffic-legend"><i>↓ RX</i><i>↑ TX</i></span></div>
            <div class="traffic-list scroll">${trafficRows || '<div class="empty">No hay dispositivos para mostrar</div>'}</div>
          </article>
          <article class="card net-gaps">
            <div class="net-card-head"><div><span class="label">Origen y cobertura</span><b>Mediciones reales</b></div><i class="live-mark" title="Frecuencia del sondeo de checks; Proxmox RRD promedia 1 min"><i></i>cada ${Number(d.summary?.interval) || 30} s</i></div>
            <div class="net-gap"><i>${I.server}</i><span><b>VMs, LXC y nodos</b><small>Contadores Proxmox; RRD del nodo promedia 1 min.</small></span></div>
            <div class="net-gap"><i>${I.shield}</i><span><b>OPNsense · WAN</b><small>${opnsense.ok && wanInterface ? 'Interfaz WAN activa; LAN y RED_BASICA ocultas.' : 'Sin lectura de WAN.'}</small></span></div>
            <div class="net-gap"><i>${I.globe}</i><span><b>IP WAN</b><small>${firewall.wan_ip ? `IP ${esc(firewall.wan_ip)}` : 'IP pública no disponible'}</small></span></div>
          </article>
        </section>`;
    },
  });
})();
