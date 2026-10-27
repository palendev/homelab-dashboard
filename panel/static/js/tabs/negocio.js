/* Pestaña Negocio (T-60): cómo va JM Transcend Solutions hoy, desde el Sistema JMTS.
   Fuente: integración "negocio" → GET /api/panel/estado de sistema-jmts con SISTEMA_PANEL_TOKEN.
   Solo cifras (ventas, caja, reparaciones, cotizaciones, devoluciones, e-CF y secuencias NCF); el sistema
   nunca manda nombres ni datos de clientes. Dinero en centavos de peso. */
(function () {
  'use strict';
  const { esc, ago, number, setup } = Dash.util;
  const p = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  const I = Object.assign({}, Dash.icons, {
    tienda: p('<path d="M3 9 4.5 4h15L21 9"/><path d="M3 9h18v2a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0z"/><path d="M5 13v7h14v-7M10 20v-5h4v5"/>'),
    caja: p('<rect x="3" y="10" width="18" height="10" rx="2"/><path d="M7 10V5h10v5M7 14h2M11 14h2M15 14h2M7 17h10"/>'),
    llave: p('<path d="M14.7 6.3a4 4 0 0 0 5 5L22 14l-3 3-2.3-2.3a4 4 0 0 0-5-5L4 17.4V20h2.6l7.7-7.7"/>'),
    doc: p('<path d="M7 3h7l5 5v13H7z"/><path d="M14 3v5h5M10 13h6M10 17h6"/>'),
    vuelta: p('<path d="M9 14 4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>'),
    sello: p('<path d="M12 3 4 7v5c0 5 3.5 8 8 9 4.5-1 8-4 8-9V7z"/><path d="m9 12 2 2 4-4"/>'),
    cobrar: p('<circle cx="12" cy="12" r="9"/><path d="M15 9.5c-.5-1-1.6-1.5-3-1.5-1.7 0-3 .8-3 2s1.3 1.7 3 2 3 .8 3 2-1.3 2-3 2c-1.4 0-2.5-.5-3-1.5M12 6v2M12 16v2"/>'),
  });
  const pesos = c => `RD$ ${new Intl.NumberFormat('es-DO', { maximumFractionDigits: 0 }).format((c || 0) / 100)}`;
  const hora = iso => new Date(iso).toLocaleTimeString('es-DO', { hour: 'numeric', minute: '2-digit' });
  const plural = (n, uno, varios) => `${number(n)} ${n === 1 ? uno : varios}`;
  // Las etapas del taller, agrupadas como se trabajan (el sistema manda cada estado por separado).
  const ETAPAS = [
    ['Recibidas', ['RECIBIDO', 'DIAGNOSTICO'], ''],
    ['Presupuesto', ['PRESUPUESTO_ENVIADO', 'APROBADO'], ''],
    ['Esperando pieza', ['ESPERANDO_PIEZA'], 'warn'],
    ['En reparación', ['EN_REPARACION'], 'run'],
    ['Listas para entregar', ['LISTO'], 'ok'],
  ];

  /* Avisos para «Requiere atención» y para Yayen (los suma Dash.issues en core.js). */
  Dash.negocioIssues = d => {
    const n = d.integrations?.negocio?.data, out = [];
    if (!n) return out;
    const go = ['negocio'];
    if (n.ecf?.rechazados) out.push({ level: 'error', name: 'e-CF rechazados', source: 'Negocio', text: 'La DGII rechazó comprobantes: revísalos en el sistema',
      end: plural(n.ecf.rechazados, 'rechazado', 'rechazados'), frase: `la DGII rechazó ${plural(n.ecf.rechazados, 'comprobante', 'comprobantes')}`, go });
    if (n.devolucionesPorAprobar) out.push({ level: 'warn', name: 'Devoluciones por aprobar', source: 'Negocio', text: 'Solo tú puedes aprobarlas en el sistema',
      end: number(n.devolucionesPorAprobar), frase: `tienes ${plural(n.devolucionesPorAprobar, 'devolución', 'devoluciones')} por aprobar`, go });
    if (n.reparaciones?.atrasadas) out.push({ level: 'warn', name: 'Reparaciones atrasadas', source: 'Negocio', text: 'Pasaron la fecha prometida al cliente',
      end: number(n.reparaciones.atrasadas), frase: `${plural(n.reparaciones.atrasadas, 'reparación pasó', 'reparaciones pasaron')} la fecha prometida`, go });
    if (n.ecf?.contingencia) out.push({ level: 'warn', name: 'e-CF en contingencia', source: 'Negocio', text: 'Emitidos sin respuesta de la DGII; se reenvían solos',
      end: number(n.ecf.contingencia), frase: `hay ${plural(n.ecf.contingencia, 'comprobante', 'comprobantes')} en contingencia`, go });
    return out;
  };

  function fila(icon, cls, titulo, valor, detalle, go) {
    return `<${go ? `button type="button" data-go="${go}"` : 'div'} class="ng-row ${cls}">
      <i class="ng-ic">${icon}</i><span class="ng-row-t"><b>${titulo}</b><small>${detalle}</small></span><em>${valor}</em>${go ? '<span class="chev">›</span>' : ''}</${go ? 'button' : 'div'}>`;
  }

  Dash.registerTab({
    id: 'negocio', label: 'Negocio', icon: I.tienda, order: 66, title: 'Negocio · JMTS',
    subtitle: () => '',
    badge(d) {
      const n = Dash.negocioIssues(d);
      return n.length ? { n: n.length, level: n.some(x => x.level === 'error') ? 'error' : 'warn' } : null;
    },

    mount(el) {
      el.innerHTML = '<div data-k="body" style="height:100%"></div>';
      el.addEventListener('click', e => { const g = e.target.closest('[data-go]'); if (g) Dash.go(g.dataset.go); });
    },

    render(d, el) {
      const it = d.integrations.negocio, body = el.querySelector('[data-k="body"]');
      if (!it?.data) {
        body.innerHTML = setup(it, {
          title: 'Sistema JMTS', what: 'Ventas de hoy, caja, reparaciones, cotizaciones, devoluciones y comprobantes del negocio. Solo cifras: el sistema no manda datos de clientes.',
          steps: ['Genera un token: <code>openssl rand -hex 24</code>.',
            'En la VM 105, en el <code>.env</code> del sistema: <code>PANEL_HOMELAB_TOKEN=</code> ese valor, y reinicia el sistema.',
            'En el CT 111, en <code>/etc/homelab-panel/secrets.env</code>: <code>SISTEMA_PANEL_TOKEN=</code> el mismo valor, y <code>systemctl restart homelab-panel</code>.'],
        });
        return;
      }
      const n = it.data, v = n.ventas || {}, hoy = v.hoy || {}, ayer = v.ayer || {}, mes = v.mes || {};
      const r = n.reparaciones || {}, pe = r.porEstado || {}, cot = n.cotizaciones || {}, ecf = n.ecf || {}, caja = n.caja || {};
      const cuenta = estados => estados.reduce((s, e) => s + (pe[e] || 0), 0);
      const dif = ayer.total ? Math.round((hoy.total - ayer.total) / ayer.total * 100) : null;
      const proxima = (d.fechas || []).find(f => f.origen === 'sistema');
      const ecfTotal = (ecf.pendientes || 0) + (ecf.rechazados || 0) + (ecf.contingencia || 0);

      body.innerHTML = `<div class="ng">
        <section class="card ng-hoy">
          <div><span class="label">Ventas de hoy</span>
            <b class="ng-big">${pesos(hoy.total)}</b>
            <small class="ng-sub">${plural(hoy.facturas || 0, 'factura', 'facturas')} · ayer ${pesos(ayer.total)}${dif == null ? '' : ` <i class="${dif >= 0 ? 't-ok' : 't-warn'}">${dif >= 0 ? '▲' : '▼'} ${Math.abs(dif)} %</i>`}</small></div>
          <div class="ng-mes"><span class="label">${esc(mes.etiqueta || 'Este mes')}</span><b>${pesos(mes.total)}</b><small>${plural(mes.facturas || 0, 'factura', 'facturas')}</small></div>
          <div class="ng-caja ${caja.abierta ? 'on' : ''}"><i>${I.caja}</i>${caja.abierta
            ? `<span><b>Caja abierta</b><small>desde las ${hora(caja.desde)} · efectivo ${pesos(caja.efectivoEsperado)}</small></span>`
            : '<span><b>Caja cerrada</b><small>Ábrela en el sistema para cobrar en efectivo</small></span>'}</div>
        </section>
        <section class="card ng-taller">
          <div class="card-head"><h2>${I.llave} Taller</h2><span class="t-dim">${plural(r.enTaller || 0, 'equipo', 'equipos')} dentro</span></div>
          <div class="ng-etapas">${ETAPAS.map(([t, est, cls]) => { const c = cuenta(est);
            return `<div class="ng-etapa ${c ? cls : ''}"><b>${number(c)}</b><span>${t}</span></div>`; }).join('')}
            <div class="ng-etapa ${r.atrasadas ? 'error' : ''}"><b>${number(r.atrasadas || 0)}</b><span>Atrasadas</span></div>
          </div>
        </section>
        <section class="card ng-lista scroll">
          ${fila(I.vuelta, n.devolucionesPorAprobar ? 'warn' : '', 'Devoluciones por aprobar', number(n.devolucionesPorAprobar || 0), n.devolucionesPorAprobar ? 'Solo tú las apruebas' : 'Ninguna esperando')}
          ${fila(I.doc, cot.porVencer ? 'warn' : '', 'Cotizaciones pendientes', number(cot.pendientes || 0),
            [cot.porVencer ? `${plural(cot.porVencer, 'vence', 'vencen')} en 3 días` : '', cot.vencidas ? `${plural(cot.vencidas, 'vencida', 'vencidas')} sin respuesta` : ''].filter(Boolean).join(' · ') || 'Esperando respuesta del cliente')}
          ${fila(I.cobrar, '', 'Por cobrar', pesos(n.porCobrar?.monto), plural(n.porCobrar?.facturas || 0, 'factura con saldo', 'facturas con saldo'))}
          ${fila(I.sello, ecf.rechazados ? 'error' : ecf.contingencia ? 'warn' : '', 'Comprobantes electrónicos', number(ecfTotal),
            ecfTotal ? [ecf.pendientes ? `${number(ecf.pendientes)} por enviar` : '', ecf.rechazados ? plural(ecf.rechazados, 'rechazado', 'rechazados') : '', ecf.contingencia ? `${number(ecf.contingencia)} en contingencia` : ''].filter(Boolean).join(' · ') : 'Todo enviado a la DGII')}
          ${proxima ? fila(I.clock, proxima.nivel === 'ok' ? '' : proxima.nivel, proxima.nombre, proxima.dias < 0 ? 'Vencida' : proxima.dias === 0 ? 'Hoy' : `${proxima.dias} d`, esc(proxima.detalle), 'fechas') : ''}
          <small class="ng-hora">Datos del sistema ${ago(Date.parse(n.hora) / 1000)}</small>
        </section>
      </div>`;
    },
  });
})();
