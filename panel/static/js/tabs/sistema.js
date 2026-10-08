/* Pestaña Sistema: recursos de la mini PC con historial de 5 minutos. */
(function () {
  'use strict';
  const { bytes, rate, duration, level, levelColor, sparkline, esc, clamp } = Dash.util;

  Dash.registerTab({
    id: 'sistema', label: 'Sistema', icon: Dash.icons.system, order: 30, title: 'Recursos del servidor',

    mount(el) {
      el.innerHTML = `
        <div class="sys">
          <div class="card chart"><div class="card-head"><span class="label">Procesador · 5 min</span><span class="label" data-k="cores"></span></div>
            <span class="big" data-k="cpu">—</span><div class="plot" data-k="cpu-plot"></div></div>
          <div class="card chart"><div class="card-head"><span class="label">Memoria · 5 min</span><span class="label" data-k="swap"></span></div>
            <span class="big" data-k="mem">—</span><div class="plot" data-k="mem-plot"></div></div>
          <div class="card"><span class="label">Almacenamiento</span><div data-k="disks"></div></div>
          <div class="card"><span class="label">Red · <span data-k="iface">—</span></span>
            <div class="kv" style="margin-top:12px"><span>↓ Bajada</span><b data-k="rx">—</b></div>
            <div class="kv"><span>↑ Subida</span><b data-k="tx">—</b></div>
            <div class="kv"><span>IP</span><b data-k="ip">—</b></div></div>
          <div class="card"><span class="label">Temperatura</span><span class="big" data-k="temp">—</span><div class="meter"><i data-k="temp-bar"></i></div></div>
          <div class="card"><span class="label">Encendido</span><span class="big" data-k="uptime">—</span>
            <div class="kv"><span>Carga</span><b data-k="load">—</b></div></div>
        </div>`;
    },

    render(d, el) {
      const k = n => el.querySelector(`[data-k="${n}"]`);
      const cpuL = level(d.cpu), memL = level(d.memory.percent);
      k('cpu').innerHTML = `${d.cpu}<small>%</small>`;
      k('cores').textContent = `${d.cores} núcleos`;
      k('cpu-plot').innerHTML = sparkline(d.history.cpu, { max: 100, color: levelColor(cpuL) });
      k('mem').innerHTML = `${d.memory.percent}<small>% · ${bytes(d.memory.used)}</small>`;
      k('swap').textContent = d.memory.swap?.total ? `swap ${d.memory.swap.percent}%` : 'sin swap';
      k('mem-plot').innerHTML = sparkline(d.history.memory, { max: 100, color: levelColor(memL) });

      k('disks').innerHTML = (d.disks || []).slice(0, 2).map(x => `
        <div class="kv" style="margin-top:10px"><span>${esc(x.mount)}</span><b class="${x.percent >= 85 ? 't-error' : ''}">${x.percent}%</b></div>
        <div class="meter" style="margin-top:6px"><i style="width:${x.percent}%;background:${levelColor(level(x.percent, 75, 90))}"></i></div>
        <div class="sub" style="margin-top:4px;font-size:11px">${bytes(x.total - x.used)} libres de ${bytes(x.total)}</div>`).join('') || '<div class="sub">Sin datos</div>';

      k('iface').textContent = d.net?.iface || 'sin datos';
      k('rx').textContent = rate(d.net?.rx_rate);
      k('tx').textContent = rate(d.net?.tx_rate);
      k('ip').textContent = d.ip || '—';

      const t = d.temperature, tl = level(t, 65, 80);
      k('temp').innerHTML = t != null ? `${t}<small>°C</small>` : '—';
      k('temp').className = `big t-${tl === 'ok' ? '' : tl}`;
      k('temp-bar').style.width = `${clamp((t ?? 0) / 100 * 100)}%`;
      k('temp-bar').style.background = levelColor(tl);
      k('uptime').textContent = duration(d.uptime);
      k('load').textContent = (d.load || []).join(' · ') || '—';
    },
  });
})();
