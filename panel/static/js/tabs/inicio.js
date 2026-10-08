/* Pestaña Inicio: ¿está todo bien? en un vistazo, y atajos a cada detalle. */
(function () {
  'use strict';
  const { esc, bytes, level, levelColor, ago, clamp } = Dash.util;

  Dash.registerTab({
    id: 'inicio', label: 'Inicio', icon: Dash.icons.home, order: 10, title: 'Estado del homelab',

    mount(el) {
      el.innerHTML = `
        <div class="home">
          <button class="card hero" data-go="servicios" type="button">
            <div class="hero-state"><div class="hero-icon" data-k="hero-icon"></div>
              <div><h2 data-k="hero-title">Conectando…</h2><p data-k="hero-sub">Esperando datos del servidor</p></div></div>
            <div class="hero-stats">
              <div><span class="label">Servicios</span><b data-k="svc">—</b></div>
              <div><span class="label">Caídos</span><b data-k="down">—</b></div>
              <div><span class="label">Encendido</span><b data-k="uptime">—</b></div>
            </div>
          </button>
          <div class="kpis">
            ${['cpu:Procesador', 'mem:Memoria', 'disk:Almacenamiento', 'temp:Temperatura'].map(x => {
              const [k, label] = x.split(':');
              return `<button class="card" data-go="sistema" type="button"><span class="label">${label}</span>
                <span class="big" data-k="${k}">—</span><span class="sub" data-k="${k}-sub">&nbsp;</span>
                <div class="meter"><i data-k="${k}-bar" style="width:0"></i></div></button>`;
            }).join('')}
          </div>
          <div class="card attention">
            <div class="card-head"><h2 data-k="att-title">Atención</h2><span class="label" data-k="att-meta"></span></div>
            <div class="list scroll" data-k="att-list"></div>
          </div>
        </div>`;
      el.addEventListener('click', e => {
        const svc = e.target.closest('[data-svc]');
        if (svc) return Dash.go('servicios', { open: svc.dataset.svc });
        const go = e.target.closest('[data-go]');
        if (go) Dash.go(go.dataset.go, go.dataset.filter ? { filter: go.dataset.filter } : undefined);
      });
    },

    render(d, el) {
      const k = name => el.querySelector(`[data-k="${name}"]`);
      const s = d.summary;
      const review = d.services.filter(x => x.status === 'invalid').length;
      const state = s.down ? 'error' : !s.total || review ? 'warn' : 'ok';
      const hero = el.querySelector('.hero');
      hero.className = `card hero ${state}`;
      hero.dataset.filter = s.down ? 'down' : '';
      k('hero-icon').innerHTML = state === 'ok' ? Dash.icons.check : Dash.icons.alert;
      k('hero-title').textContent = !s.total ? 'Sin servicios configurados'
        : s.down ? `${s.down} ${s.down === 1 ? 'servicio caído' : 'servicios caídos'}`
        : review ? `${review} ${review === 1 ? 'URL por revisar' : 'URLs por revisar'}` : 'Todo funciona';
      k('hero-sub').textContent = !s.total ? 'Añade URLs en services.json'
        : `${s.critical_down ? s.critical_down + ' crítico(s) · ' : ''}Revisado ${ago(s.last_check)} · cada ${s.interval} s`;
      k('svc').textContent = s.total ? `${s.up}/${s.total}` : '0';
      k('down').textContent = s.down;
      k('down').className = s.down ? 't-error' : '';
      k('uptime').textContent = Dash.util.duration(d.uptime);

      const disk = (d.disks || [])[0];
      const kpi = (name, value, text, sub, warn, crit) => {
        const l = level(value, warn, crit);
        k(name).innerHTML = text;
        k(name).className = `big t-${l === 'ok' ? '' : l}`;
        k(name + '-sub').textContent = sub;
        k(name + '-bar').style.width = `${clamp(value ?? 0)}%`;
        k(name + '-bar').style.background = levelColor(l);
      };
      kpi('cpu', d.cpu, `${d.cpu}<small>%</small>`, `${d.cores} núcleos · carga ${(d.load || [])[0] ?? '—'}`);
      kpi('mem', d.memory.percent, `${d.memory.percent}<small>%</small>`, `${bytes(d.memory.used)} de ${bytes(d.memory.total)}`);
      kpi('disk', disk?.percent, disk ? `${disk.percent}<small>%</small>` : '—', disk ? `${bytes(disk.total - disk.used)} libres · ${disk.mount}` : 'Sin datos');
      kpi('temp', d.temperature, d.temperature != null ? `${Math.round(d.temperature)}<small>°C</small>` : '—',
        d.temperature != null ? 'Sensor más caliente' : 'Sin sensor disponible', 65, 80);

      // Lista de atención: caídos primero; si no hay, los más lentos.
      const down = d.services.filter(x => x.status !== 'up');
      const list = down.length ? down : d.services.filter(x => x.latency != null).sort((a, b) => b.latency - a.latency).slice(0, 5);
      k('att-title').textContent = down.length ? 'Requieren atención' : 'Respuesta más lenta';
      k('att-meta').textContent = down.length ? `${down.length} activos` : 'latencia';
      k('att-list').innerHTML = list.length ? list.map(x => `
        <button class="row" data-svc="${esc(x.id)}" type="button"><i class="dot ${x.status}"></i>
          <div class="row-main"><b>${esc(x.name)}</b><small>${esc(x.group)}${x.status === 'down' ? ' · caído ' + ago(x.changed_at) : ''}</small></div>
          <span class="row-end ${x.status === 'down' ? 't-error' : ''}">${x.status === 'up' ? x.latency + ' ms' : Dash.util.STATUS[x.status]}</span>
        </button>`).join('') : '<div class="empty">Sin servicios que mostrar</div>';
    },
  });
})();
