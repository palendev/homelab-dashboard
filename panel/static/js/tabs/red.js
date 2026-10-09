/* Tráfico de la WAN desde contadores reales de OPNsense; no dibuja tráfico inferido. */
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
  const wanSamples = [];
  let lastWanUpdate = 0;

  Dash.registerTab({
    id: 'red', label: 'Red', icon: I.globe, order: 55, title: 'Red', subtitle: () => '',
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
      const firewall = network.firewall || {}, isp = network.isp || {};
      const opnsense = d.integrations.opnsense || {};
      const interfaces = opnsense.data?.interfaces || [];
      const wan = interfaces.find(iface => String(iface.id).toLowerCase() === 'wan')
        || interfaces.find(iface => /\bwan\b/i.test(String(iface.name || '')));
      const hasRates = opnsense.ok && Number.isFinite(wan?.rx_rate) && Number.isFinite(wan?.tx_rate);
      const body = el.querySelector('[data-k="body"]');

      // Cada entrada corresponde a una respuesta nueva de la API OPNsense (sondeo de 5 s).
      const updated = Number(opnsense.updated_at) || 0;
      if (hasRates && updated > lastWanUpdate) {
        wanSamples.push({ at: updated, rx: wan.rx_rate, tx: wan.tx_rate });
        if (wanSamples.length > 60) wanSamples.shift();
        lastWanUpdate = updated;
      }
      const chartMax = Math.max(1, ...wanSamples.flatMap(s => [s.rx, s.tx]));
      const chartPoints = key => wanSamples.map((sample, index) => {
        const x = wanSamples.length < 2 ? 0 : index / (wanSamples.length - 1) * 1000;
        const y = 126 - (Math.max(0, sample[key]) / chartMax) * 108;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      }).join(' ');
      const latency = firewallCheck?.latency == null
        ? Dash.util.checkText(firewallCheck?.status || 'unknown') : `${firewallCheck.latency} ms`;
      const ipWan = firewall.wan_ip ? `IP ${firewall.wan_ip}` : 'IP pública no disponible';

      body.innerHTML = `
        <section class="net-path" aria-label="Estado de la conexión local">
          <article class="card net-hop net-wan">
            <i class="net-icon">${I.globe}</i>
            <div class="net-hop-copy"><span class="label">Salida WAN</span><b>${esc(isp.name || 'Proveedor de Internet')}</b>
              <small>${hasRates ? `↓ ${rate(wan.rx_rate)} · ↑ ${rate(wan.tx_rate)}` : 'Esperando lectura de tráfico WAN'}</small></div>
            <span class="net-state ${hasRates ? 'ok' : 'unknown'}"><i class="dot ${hasRates ? 'ok' : ''}"></i>${hasRates ? 'Tráfico medido' : 'Muestreando'}</span>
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
              <small>${esc(firewall.lan_ip || firewall.ip ? `Puerta de enlace ${firewall.lan_ip || firewall.ip}` : 'IP de LAN sin registrar')}</small></div>
            <span class="net-state ${firewallCheck?.status === 'up' ? 'ok' : 'unknown'}"><i class="dot ${firewallCheck?.status === 'up' ? 'ok' : ''}"></i>${firewallCheck?.status === 'up' ? 'En línea' : 'Sin lectura'}</span>
          </article>
        </section>
        <section class="net-lower net-wan-lower">
          <article class="card net-traffic wan-traffic-card">
            <div class="net-card-head"><div><span class="label">Tráfico WAN · OPNsense</span><b>${wan ? 'Contadores de interfaz' : 'Interfaz WAN sin lectura'}</b></div><i class="live-mark"><i></i>cada 5 s</i></div>
            <div class="wan-rate-pair">
              <div class="wan-rate rx-rate"><span>↓ RECIBIDO</span><b>${hasRates ? rate(wan.rx_rate) : '—'}</b></div>
              <div class="wan-rate tx-rate"><span>↑ ENVIADO</span><b>${hasRates ? rate(wan.tx_rate) : '—'}</b></div>
            </div>
            <div class="wan-chart" role="img" aria-label="Historial de tasas WAN medido por OPNsense">
              <svg viewBox="0 0 1000 140" preserveAspectRatio="none" aria-hidden="true">
                <path class="wan-grid" d="M0 18H1000M0 54H1000M0 90H1000M0 126H1000"/>
                ${wanSamples.length > 1 ? `<polyline class="wan-line rx-line" points="${chartPoints('rx')}"/><polyline class="wan-line tx-line" points="${chartPoints('tx')}"/>` : ''}
              </svg>
              ${wanSamples.length > 1 ? '' : '<span class="wan-chart-wait">Acumulando muestras de la API</span>'}
              <div class="wan-chart-legend"><span><i class="rx-key"></i> RX</span><span><i class="tx-key"></i> TX</span><small>${wanSamples.length} muestras · solo datos recibidos</small></div>
            </div>
          </article>
          <article class="card net-gaps wan-detail-card">
            <div class="net-card-head"><div><span class="label">Estado de la lectura</span><b>${hasRates ? 'WAN activa' : 'Esperando contadores'}</b></div><i class="dot ${hasRates ? 'ok' : ''}"></i></div>
            <div class="wan-detail-row"><i>${I.shield}</i><span><b>Interfaz</b><small>${wan ? 'WAN · OPNsense' : 'No disponible'}</small></span></div>
            <div class="wan-detail-row"><i>${I.globe}</i><span><b>Dirección WAN</b><small>${esc(ipWan)}</small></span></div>
            <div class="wan-detail-row"><i>${I.clock}</i><span><b>Fuente</b><small>Contadores reales de OPNsense · sondeo cada 5 s</small></span></div>
          </article>
        </section>`;
    },
  });
})();
