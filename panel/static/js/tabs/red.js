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
      const servers = (pve?.nodes || []).map(n => ({
        name: n.node, ip: n.ip, state: n.status === 'online' ? 'ok' : 'error',
        guests: (pve.guests || []).filter(g => g.node === n.node),
      }));
      const firewall = network.firewall || {}, isp = network.isp || {};
      const lanIp = firewall.lan_ip || firewall.ip;
      const panelNet = d.panel?.net;
      const latency = firewallCheck?.latency == null ? Dash.util.checkText(firewallCheck?.status || 'unknown') : `${firewallCheck.latency} ms`;
      const body = el.querySelector('[data-k="body"]');

      body.innerHTML = `
        <section class="net-path" aria-label="Estado de la conexión local">
          <article class="card net-hop net-wan">
            <i class="net-icon">${I.globe}</i>
            <div class="net-hop-copy"><span class="label">Salida WAN</span><b>${esc(isp.name || 'Proveedor de Internet')}</b>
              <small>${firewall.wan_ip ? `IP ${esc(firewall.wan_ip)}` : 'IP WAN · API local pendiente'}</small></div>
            <span class="net-state unknown"><i class="dot"></i>${firewall.wan_status ? esc(firewall.wan_status) : 'Sin telemetría'}</span>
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
            <div class="net-card-head"><div><span class="label">Tráfico observado</span><b>Panel · ${esc(panelNet?.iface || 'interfaz local')}</b></div><i class="live-mark"><i></i>2 s</i></div>
            <div class="net-rates">
              <div><span>Recibido</span><b>${rate(panelNet?.rx_rate)}</b></div>
              <div><span>Enviado</span><b>${rate(panelNet?.tx_rate)}</b></div>
            </div>
            <small>Contadores reales de la interfaz del CT 111; no representan todo el tráfico WAN.</small>
          </article>
          <section class="card net-nodes">
            <div class="net-card-head"><div><span class="label">Infraestructura detectada</span><b>Nodos Proxmox</b></div><span class="net-count">${servers.filter(s => s.state === 'ok').length}/${servers.length} en línea</span></div>
            <div class="net-node-list">${servers.map(s => {
              const on = s.guests.filter(g => g.status === 'running').length;
              return `<button class="net-node" data-go="proxmox" type="button">
                <i class="dot ${s.state}"></i><span><b>${esc(s.name)}</b><small>${esc(s.ip || 'IP sin registrar')}</small></span>
                <em>${on}<small>/${s.guests.length} guests</small></em>
              </button>`;
            }).join('') || '<div class="empty">Sin lectura de Proxmox</div>'}</div>
          </section>
          <article class="card net-gaps">
            <div class="net-card-head"><div><span class="label">Lecturas pendientes</span><b>Sin datos inventados</b></div></div>
            <div class="net-gap"><i>${I.globe}</i><span><b>IP pública WAN</b><small>Requiere API de solo lectura de OPNsense</small></span></div>
          </article>
        </section>`;
    },
  });
})();
