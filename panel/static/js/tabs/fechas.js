/* Pestaña Fechas clave (T-76): lo que vence pronto, con cuenta regresiva.
   Fuente: /api/status → "fechas" (server.py key_dates): las de config.json → "fechas" (DGII, dominios,
   garantías…) y los vencimientos de las secuencias NCF que manda el Sistema JMTS. El servidor calcula los
   días (hora de RD) y el nivel: rojo a 3 días o menos, ámbar dentro de su aviso. */
(function () {
  'use strict';
  const { esc } = Dash.util;
  const p = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  const CAL = p('<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4M8 14h2M14 14h2M8 17h2"/>');
  const fechaLarga = iso => { const t = new Date(`${iso}T12:00:00`).toLocaleDateString('es-DO', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    return t.charAt(0).toUpperCase() + t.slice(1); };
  const cuando = f => f.dias < 0 ? `Venció hace ${-f.dias} ${f.dias === -1 ? 'día' : 'días'}` : f.dias === 0 ? 'Vence hoy' : f.dias === 1 ? 'Vence mañana' : `Faltan ${f.dias} días`;

  /* Avisos para «Requiere atención» y para Yayen. */
  Dash.fechasIssues = d => (d.fechas || []).filter(f => f.nivel !== 'ok').map(f => ({
    level: f.nivel, name: f.nombre, source: 'Fecha clave', text: `${cuando(f)} · ${f.detalle || f.tipo}`,
    end: f.dias < 0 ? 'Vencida' : f.dias === 0 ? 'Hoy' : `${f.dias} d`, critical: f.dias <= 3,
    frase: f.dias < 0 ? `«${f.nombre}» venció hace ${-f.dias} ${f.dias === -1 ? 'día' : 'días'}`
      : f.dias === 0 ? `«${f.nombre}» es hoy` : `faltan ${f.dias} ${f.dias === 1 ? 'día' : 'días'} para «${f.nombre}»`,
    go: ['fechas'],
  }));

  Dash.registerTab({
    id: 'fechas', label: 'Fechas', icon: CAL, order: 67, title: 'Fechas clave',
    subtitle: () => '',
    badge(d) {
      const n = (d.fechas || []).filter(f => f.nivel !== 'ok');
      return n.length ? { n: n.length, level: n.some(f => f.nivel === 'error') ? 'error' : 'warn' } : null;
    },

    mount(el) { el.innerHTML = '<div class="fx-page" data-k="body"></div>'; },

    render(d, el) {
      const body = el.querySelector('[data-k="body"]'), list = d.fechas || [];
      if (!list.length) {
        body.innerHTML = `<div class="card fx-vacio"><i>${CAL}</i><div><b>Nada vence pronto</b>
          <p>Añade fechas en <code>config.json → fechas</code> (nombre, fecha AAAA-MM-DD, tipo, detalle y <code>aviso_dias</code>). Las secuencias de comprobantes llegan solas desde el Sistema JMTS.</p></div></div>`;
        return;
      }
      const [primera, ...resto] = list;
      body.innerHTML = `
        <section class="card fx-hero ${primera.nivel}">
          <span class="label">${esc(primera.tipo)} · lo más próximo</span>
          <div class="fx-cuenta"><b>${Math.abs(primera.dias)}</b><span>${primera.dias < 0 ? 'días vencida' : primera.dias === 1 ? 'día' : 'días'}</span></div>
          <h2>${esc(primera.nombre)}</h2>
          <p class="fx-fecha">${esc(fechaLarga(primera.fecha))}</p>
          ${primera.detalle ? `<p class="fx-det">${esc(primera.detalle)}</p>` : ''}
          ${primera.origen === 'sistema' ? '<small class="fx-origen">Del Sistema JMTS</small>' : ''}
        </section>
        <section class="fx-lista scroll">${resto.length ? resto.map(f => `
          <div class="card fx-item ${f.nivel}">
            <div class="fx-dias"><b>${f.dias < 0 ? '−' + -f.dias : f.dias}</b><span>${Math.abs(f.dias) === 1 ? 'día' : 'días'}</span></div>
            <div class="fx-txt"><b>${esc(f.nombre)}</b><small>${esc(fechaLarga(f.fecha))}${f.detalle ? ' · ' + esc(f.detalle) : ''}</small></div>
            <span class="fx-tipo">${esc(f.tipo)}</span>
          </div>`).join('') : '<div class="empty">No hay más fechas en la lista.</div>'}
        </section>`;
    },
  });
})();
