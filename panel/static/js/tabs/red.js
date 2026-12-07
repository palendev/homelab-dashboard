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
  /* Hora con segundos («12:05:21 PM»): en un corte de 20 s, «12:05 → 12:05» no dice nada. */
  const time = ts => { const d = new Date(ts * 1000), h = d.getHours();
    return `${h % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
  const durText = sec => {
    const s = Math.max(0, Math.round(sec));
    if (s < 60) return `${s} s`;
    if (s < 3600) return `${Math.floor(s / 60)} min${s % 60 ? ` ${String(s % 60).padStart(2, '0')} s` : ''}`;
    const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60;
    return `${h} h${m ? ` ${String(m).padStart(2, '0')} min` : ''}`;
  };
  /* «hoy 11:02», «ayer 22:10» o «lun 24, 09:15»: los cortes de varios días se leen de un vistazo. */
  const dayTime = ts => {
    const d = new Date(ts * 1000), today = new Date(), y = new Date(); y.setDate(today.getDate() - 1);
    const same = (a, b) => a.toDateString() === b.toDateString();
    const day = same(d, today) ? 'hoy' : same(d, y) ? 'ayer' : d.toLocaleDateString('es-DO', { weekday: 'short', day: 'numeric' }).replace(/\./g, '');
    return `${day} ${time(ts)}`;
  };
  /* Mini gráfica de latencia a Internet (una barra por sonda de 5 s; hueco rojo = sin respuesta). */
  const latencyBars = list => {
    const vals = (list || []).slice(-60);
    if (vals.length < 2) return '';
    const top = Math.max(40, ...vals.filter(v => v != null)) * 1.1, w = 1000 / 60;
    return `<svg class="inet-bars" viewBox="0 0 1000 60" preserveAspectRatio="none" aria-hidden="true">${vals.map((v, i) => {
      const x = (i + 60 - vals.length) * w;
      if (v == null) return `<rect class="miss" x="${x.toFixed(1)}" y="0" width="${(w - 3).toFixed(1)}" height="60"/>`;
      const h = Math.max(4, v / top * 58);
      return `<rect x="${x.toFixed(1)}" y="${(60 - h).toFixed(1)}" width="${(w - 3).toFixed(1)}" height="${h.toFixed(1)}"/>`;
    }).join('')}</svg>`;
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
      const inet = d.internet || {}, down = inet.status === 'down', known = inet.status === 'up' || down;
      const inetState = down ? 'error' : known ? 'ok' : 'unknown';
      const inetLabel = down ? `Sin salida · ${durText(Date.now() / 1000 - inet.since)}` : known ? `${inet.latency} ms` : 'Midiendo…';
      const cuts = inet.outages || [];
      const headline = down ? `Caído desde las ${time(inet.since)}`
        : inet.cuts_today ? `${inet.cuts_today === 1 ? '1 corte' : `${inet.cuts_today} cortes`} hoy · ahora estable`
          : known ? 'Estable · sin cortes hoy' : 'Comprobando la salida…';
      const cutRows = cuts.length ? cuts.map(c => `
            <div class="inet-cut ${c.end ? '' : 'open'}">
              <i class="dot ${c.end ? 'warn' : 'error'}"></i>
              <span><b>${c.end ? `Se cayó ${dayTime(c.start)} · volvió ${time(c.end)}` : `Caído desde ${dayTime(c.start)}`}</b></span>
              <em>${durText(c.duration)}</em>
            </div>`).join('')
        : `<div class="inet-empty">Sin cortes registrados desde que empezó la vigilancia (${dayTime(inet.monitor_since || Date.now() / 1000)}).</div>`;

      body.innerHTML = `
        <section class="net-path" aria-label="Estado de la conexión local">
          <article class="card net-hop net-wan ${inetState}">
            <i class="net-icon">${I.globe}</i>
            <div class="net-hop-copy"><span class="label">Salida WAN</span><b>${esc(isp.name || 'Proveedor de Internet')}</b>
              <small>${hasRates ? `↓ ${rate(wan.rx_rate)} · ↑ ${rate(wan.tx_rate)}` : 'Esperando lectura de tráfico WAN'}</small></div>
            <span class="net-state ${inetState}"><i class="dot ${inetState}"></i>${esc(inetLabel)}</span>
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
          <article class="card inet-card ${inetState}">
            <div class="net-card-head"><div><span class="label">Conexión a Internet · registro de cortes</span><b>${esc(headline)}</b></div>
              <span class="net-state ${inetState}"><i class="dot ${inetState}"></i>${down ? 'Sin Internet' : known ? 'En línea' : '…'}</span></div>
            <div class="inet-stats">
              <span><small>Disponible 24 h</small><b>${inet.uptime_24h != null ? `${String(inet.uptime_24h).replace('.', ',')} %` : '—'}</b></span>
              <span><small>Caído 24 h</small><b>${inet.down_24h ? durText(inet.down_24h) : '0 s'}</b></span>
              <span><small>Latencia</small><b>${known && !down ? `${inet.latency} ms` : '—'}</b></span>
            </div>
            ${latencyBars(inet.latencies)}
            <div class="inet-cuts scroll">${cutRows}</div>
          </article>
        </section>`;
    },
  });
})();
