/* Pestaña Energía (T-93): encender, apagar y reiniciar los equipos del homelab (nodos de Proxmox, la PC…).
   - Encender: Wake-on-LAN desde el CT y desde la Raspberry (el «despertador»). Apagar/reiniciar: PIN y mantener 2 s.
   - «Apagar todo» deja para el final el nodo donde vive el panel; al apagarlo, la pantalla pasa sola a la página
     del despertador (app.js), desde la que se vuelve a encender.
   - La lista se edita aquí mismo: «Equipos» busca lo que está encendido en la red y se añade con un toque, sin
     teclado; desde el iPad o la PC también se puede escribir una MAC a mano. Se guarda en Ajustes (settings.equipos). */
(function () {
  'use strict';
  const { esc } = Dash.util;
  const p = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  const I = Object.assign({}, Dash.icons, {
    pc: p('<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>'),
    otro: p('<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M9 9h6v6H9z"/>'),
    mas: p('<path d="M12 5v14M5 12h14"/>'),
  });
  const OWNER = 'energia';
  const TIPO = { proxmox: 'Nodo de Proxmox', pc: 'PC', otro: 'Equipo' };
  const ICONO = { proxmox: I.server, pc: I.pc, otro: I.otro };
  const ESTADO = { encendido: ['ok', 'Encendido'], apagado: ['off', 'Apagado'], encendiendo: ['warn', 'Encendiendo…'],
    apagando: ['warn', 'Apagando…'], reiniciando: ['warn', 'Reiniciando…'], desconocido: ['off', 'Comprobando…'] };
  const VERBO = { wake: 'Encender', shutdown: 'Apagar', reboot: 'Reiniciar' };
  let token = '', expiry = 0, pending = null, pin = '', holdTimer = null, firma = '';
  let hoja = null;   // { encontrados, buscando, error, form: {nombre, mac, ip, tipo, nodo} }

  const lista = () => Dash.data?.equipos || [];
  const unlocked = () => Date.now() < expiry && !!token;
  const needsPin = () => Dash.settings.requestPin !== false;
  const guardable = e => ({ id: e.id, nombre: e.nombre, mac: e.mac, ip: e.ip, tipo: e.tipo, nodo: e.nodo });

  /* ---------- confirmación: PIN y, para apagar/reiniciar, mantener pulsado ---------- */
  function confirmar(msg = '') {
    const { eq, op, todos } = pending;
    const hold = op !== 'wake', askPin = needsPin() && !unlocked();
    const panel = todos ? lista().some(e => e.aloja_panel) : eq?.aloja_panel;
    const titulo = todos ? `${VERBO[op]} todo` : `${VERBO[op]} ${eq.nombre}`;
    const lineas = [];
    if (todos && op === 'wake') lineas.push(`Mando la señal de encendido a ${lista().length} equipos.`);
    if (todos && op === 'shutdown') lineas.push('Apago primero los demás y al final el nodo del panel.');
    if (op !== 'wake' && panel) lineas.push('El panel vive en ese nodo: se apaga también y esta pantalla pasa sola a la página de encendido de la Raspberry.');
    if (op === 'shutdown' && !todos && eq.tipo === 'proxmox') lineas.push('Proxmox apaga antes sus VMs y contenedores, en orden.');
    if (hold) lineas.push('Mantén pulsado el botón 2 s para confirmar.');
    if (askPin) lineas.push('Introduce el PIN del panel.');
    const pad = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'Borrar', '0', 'C'];
    return `<div class="confirm">
      <div><div class="label">Energía</div><h2>${esc(titulo)}</h2>
        ${lineas.map(l => `<p>${esc(l)}</p>`).join('')}
        ${askPin ? `<div class="pin-display">${Array.from({ length: Math.max(4, pin.length) }, (_, i) => `<i class="${i < pin.length ? 'on' : ''}"></i>`).join('')}</div>` : ''}
        ${msg ? `<p class="err">${esc(msg)}</p>` : ''}</div>
      ${askPin ? `<div class="pin-pad">${pad.map(k => `<button class="pin-key ${/\d/.test(k) ? '' : 'fn'}" data-pin="${k}" type="button">${k}</button>`).join('')}</div>` : '<div></div>'}
      <div class="actions">
        <button class="btn" data-act="cancel" type="button">Cancelar</button>
        <button class="btn ${op === 'wake' ? 'primary' : 'danger'} ${hold ? 'hold' : ''}" data-act="run" type="button"><span class="bar"></span>
          ${hold ? `Mantén para ${VERBO[op].toLowerCase()}` : VERBO[op]}</button>
      </div></div>`;
  }
  function abrirConfirmar(op, eq, todos = false) { pending = { op, eq, todos }; pin = ''; hoja = null; Dash.sheet.open(confirmar(), OWNER); }

  async function ejecutar() {
    const { op, eq, todos } = pending;
    try {
      if (!unlocked()) {
        if (needsPin() && pin.length < 4) return Dash.sheet.update(confirmar('El PIN tiene al menos 4 dígitos'), OWNER);
        const r = await Dash.api.post('/api/unlock', needsPin() ? { pin } : {});
        token = r.token; expiry = Date.now() + (r.expires_in || 300) * 1000; pin = '';
      }
      const r = await Dash.api.post('/api/action', todos
        ? { token, kind: 'equipos.todos', op, critical_confirm: op !== 'wake' }
        : { token, kind: 'equipo.power', id: eq.id, op, critical_confirm: op !== 'wake' });
      Dash.sheet.close();
      Dash.toast(r.message || 'Orden enviada', 'ok');
      if (r.fallos?.length) setTimeout(() => Dash.toast(r.fallos.join(' · '), 'error'), 2500);
      [1500, 6000, 15000, 30000, 60000].forEach(t => setTimeout(() => Dash.emit('refresh'), t));
      if (r.panel_se_apaga) Dash.toast('El panel se apaga en unos segundos: la pantalla pasará a la página de encendido.', 'warn');
    } catch (err) {
      pin = '';
      if (/PIN|Desbloquea/i.test(err.message)) { token = ''; expiry = 0; }
      Dash.sheet.update(confirmar(err.message), OWNER);
    }
  }

  /* ---------- hoja «Equipos»: la lista, lo encontrado en la red y a mano ---------- */
  function hojaEquipos() {
    const h = hoja, ya = lista();
    const f = h.form;
    return `<div class="label">Energía</div><h2>Equipos que se encienden desde aquí</h2>
      <div class="en-hoja">
        <section><span class="label">En la lista · ${ya.length}</span>
          <div class="en-filas scroll">${ya.map(e => `<div class="en-fila"><i>${ICONO[e.tipo]}</i><span><b>${esc(e.nombre)}</b><small>${TIPO[e.tipo]} · ${esc(e.mac)}${e.ip ? ` · ${esc(e.ip)}` : ''}</small></span>
            <button class="btn" data-quitar="${esc(e.id)}" type="button">${h.quitar === e.id ? '¿Quitar?' : I.trash}</button></div>`).join('') || '<p class="t-dim">Todavía no hay equipos.</p>'}</div></section>
        ${h.manual ? '' : `<section><span class="label">Encendidos en la red${h.buscando ? ' · buscando…' : h.encontrados ? ` · ${h.encontrados.length}` : ''}</span>
          <div class="en-filas scroll">${h.encontrados ? h.encontrados.map((e, i) => `<div class="en-fila"><i>${ICONO[e.tipo]}</i><span><b>${esc(e.nombre)}</b><small>${esc(e.ip)} · ${esc(e.mac)}</small></span>
            <button class="btn primary" data-anadir="${i}" type="button">${I.mas} Añadir</button></div>`).join('') || '<p class="t-dim">No veo nada nuevo encendido. Enciéndelo y vuelve a buscar.</p>'
            : `<p class="t-dim">${h.buscando ? 'Mirando la red…' : 'Toca «Buscar» con el equipo encendido: lo añades con un toque, sin escribir la MAC.'}</p>`}</div>
          <div class="en-tipos"><button class="btn" data-buscar type="button">${I.search} ${h.encontrados ? 'Buscar otra vez' : 'Buscar en la red'}</button>
            <button class="btn" data-manual type="button">Escribir a mano</button></div></section>`}
        ${h.manual ? `<form class="en-form" data-form autocomplete="off"><span class="label">A mano (con teclado: iPad o PC)</span>
          <input name="nombre" maxlength="40" placeholder="Nombre" value="${esc(f.nombre)}">
          <input name="mac" maxlength="17" placeholder="MAC · AA:BB:CC:DD:EE:FF" value="${esc(f.mac)}">
          <input name="ip" maxlength="15" placeholder="IP (opcional)" value="${esc(f.ip)}">
          <div class="en-tipos">${Object.keys(TIPO).map(t => `<button type="button" class="btn ${f.tipo === t ? 'primary' : ''}" data-tipo="${t}">${TIPO[t].replace('Nodo de ', '')}</button>`).join('')}</div>
          ${f.tipo === 'proxmox' ? `<input name="nodo" maxlength="63" placeholder="Nombre del nodo en Proxmox" value="${esc(f.nodo)}">` : ''}
          <div class="en-tipos"><button class="btn" data-manual type="button">Volver</button><button class="btn primary" type="submit">Guardar</button></div></form>` : ''}
      </div>
      ${h.error ? `<p class="err">${esc(h.error)}</p>` : ''}
      <div class="actions"><button class="btn" data-act="cancel" type="button">Cerrar</button></div>`;
  }
  const repintarHoja = () => hoja && Dash.sheet.owner === OWNER && Dash.sheet.update(hojaEquipos(), OWNER);
  function abrirEquipos() {
    pending = null;
    hoja = { encontrados: null, buscando: false, error: '', quitar: null, form: { nombre: '', mac: '', ip: '', tipo: 'otro', nodo: '' } };
    Dash.sheet.open(hojaEquipos(), OWNER);
  }
  async function guardar(nueva, ok) {
    try {
      await Dash.saveSettings({ equipos: nueva.map(guardable) });
      hoja.error = ''; Dash.toast(ok, 'ok');
      await Dash.emit('refresh');
    } catch (err) { hoja.error = err.message; }
    setTimeout(repintarHoja, 400);
  }
  async function buscar() {
    hoja.buscando = true; hoja.error = ''; repintarHoja();
    try {
      const r = await fetch('/api/equipos/buscar', { headers: { 'X-Panel': '1' }, cache: 'no-store' });
      hoja.encontrados = (await r.json()).equipos || [];
    } catch (_) { hoja.error = 'No pude mirar la red'; }
    hoja.buscando = false; repintarHoja();
  }

  function tarjeta(e) {
    const [nivel, texto] = ESTADO[e.estado] || ESTADO.desconocido;
    const enMarcha = ['encendiendo', 'apagando', 'reiniciando'].includes(e.estado);
    const botones = enMarcha ? `<button class="btn" disabled type="button">${texto}</button>`
      : e.estado === 'encendido'
        ? (e.puede_apagar ? `<button class="btn" data-op="reboot" data-id="${esc(e.id)}" type="button">${I.restart} Reiniciar</button>
            <button class="btn danger" data-op="shutdown" data-id="${esc(e.id)}" type="button">${I.power} Apagar</button>`
          : '<span class="en-solo">Solo se enciende desde aquí</span>')
        : `<button class="btn primary" data-op="wake" data-id="${esc(e.id)}" type="button">${I.power} Encender</button>`;
    return `<div class="card en-eq ${nivel}">
      <div class="en-top"><i class="en-ic">${ICONO[e.tipo]}</i><span class="en-nom"><b>${esc(e.nombre)}</b><small>${TIPO[e.tipo]}${e.ip ? ` · ${esc(e.ip)}` : ''}</small></span>
        <span class="node-state ${nivel === 'ok' ? '' : 'off'}"><i class="dot ${nivel === 'ok' ? 'ok' : nivel === 'warn' ? 'warn' : 'idle'}"></i>${texto}</span></div>
      <small class="en-mac">${esc(e.mac)}${e.aloja_panel ? ' · <b>aquí vive el panel</b>' : ''}</small>
      <div class="en-acciones">${botones}</div></div>`;
  }

  Dash.registerTab({
    id: 'energia', label: 'Energía', icon: I.power, order: 52, title: 'Energía · encender y apagar',
    subtitle: () => '',

    mount(el) {
      el.innerHTML = '<div data-k="body" style="height:100%"></div>';
      document.getElementById('heading-slot').addEventListener('click', e => {
        if (Dash.current !== 'energia') return;
        const b = e.target.closest('[data-en]');
        if (!b) return;
        if (b.dataset.en === 'equipos') return abrirEquipos();
        abrirConfirmar(b.dataset.en, null, true);
      });
      el.addEventListener('click', e => {
        const b = e.target.closest('[data-op]');
        if (b) { const eq = lista().find(x => x.id === b.dataset.id); if (eq) abrirConfirmar(b.dataset.op, eq); return; }
        if (e.target.closest('[data-en-vacio]')) abrirEquipos();
      });
      const sheet = document.getElementById('sheet-body');
      sheet.addEventListener('click', e => {
        if (Dash.sheet.owner !== OWNER) return;
        if (e.target.closest('[data-act="cancel"]')) return Dash.sheet.close();
        if (pending) {
          const k = e.target.closest('[data-pin]')?.dataset.pin;
          if (k) {
            pin = k === 'Borrar' ? pin.slice(0, -1) : k === 'C' ? '' : (pin + k).slice(0, 12);
            return Dash.sheet.update(confirmar(), OWNER);
          }
          if (e.target.closest('[data-act="run"]:not(.hold)')) ejecutar();
          return;
        }
        if (!hoja) return;
        if (e.target.closest('[data-buscar]')) return buscar();
        if (e.target.closest('[data-manual]')) { leerForm(); hoja.manual = !hoja.manual; return repintarHoja(); }
        const t = e.target.closest('[data-tipo]');
        if (t) { leerForm(); hoja.form.tipo = t.dataset.tipo; return repintarHoja(); }
        const a = e.target.closest('[data-anadir]');
        if (a) {
          const x = hoja.encontrados[Number(a.dataset.anadir)];
          hoja.encontrados = hoja.encontrados.filter(y => y !== x);
          return guardar([...lista(), { nombre: x.nombre, mac: x.mac, ip: x.ip, tipo: x.tipo, nodo: x.nodo }], `${x.nombre} añadido`);
        }
        const q = e.target.closest('[data-quitar]');
        if (q) {
          if (hoja.quitar !== q.dataset.quitar) { hoja.quitar = q.dataset.quitar; return repintarHoja(); }   // segundo toque confirma
          hoja.quitar = null;
          return guardar(lista().filter(x => x.id !== q.dataset.quitar), 'Equipo quitado');
        }
      });
      const leerForm = () => {
        const form = sheet.querySelector('[data-form]');
        if (form) ['nombre', 'mac', 'ip', 'nodo'].forEach(k => { if (form.elements[k]) hoja.form[k] = form.elements[k].value.trim(); });
      };
      sheet.addEventListener('submit', e => {
        if (Dash.sheet.owner !== OWNER || !hoja || !e.target.matches('[data-form]')) return;
        e.preventDefault(); leerForm();
        const f = hoja.form;
        if (!f.nombre || !f.mac) { hoja.error = 'Pon al menos el nombre y la MAC'; return repintarHoja(); }
        const nuevo = { nombre: f.nombre, mac: f.mac, ip: f.ip || null, tipo: f.tipo, nodo: f.tipo === 'proxmox' ? f.nodo : null };
        hoja.form = { nombre: '', mac: '', ip: '', tipo: 'otro', nodo: '' }; hoja.manual = false;
        guardar([...lista(), nuevo], `${nuevo.nombre} añadido`);
      });
      sheet.addEventListener('pointerdown', e => {
        const b = e.target.closest('[data-act="run"].hold');
        if (!b || Dash.sheet.owner !== OWNER || !pending) return;
        b.classList.add('holding');
        holdTimer = setTimeout(() => { holdTimer = null; b.classList.remove('holding'); ejecutar(); }, 2000);
      });
      const cancelHold = () => {
        if (!holdTimer) return;
        clearTimeout(holdTimer); holdTimer = null;
        sheet.querySelector('.hold.holding')?.classList.remove('holding');
      };
      ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => sheet.addEventListener(ev, cancelHold));
      Dash.on('sheet-closed', () => { pending = null; hoja = null; });
    },

    render(d, el) {
      const eqs = d.equipos || [];
      const hayEncendidos = eqs.some(e => e.estado === 'encendido' && e.puede_apagar);
      Dash.setHeading('energia', `<button class="btn" data-en="equipos" type="button">${I.list || I.gear} Equipos</button>
        ${eqs.length ? `<button class="btn primary" data-en="wake" type="button">${I.power} Encender todo</button>` : ''}
        ${hayEncendidos ? `<button class="btn danger" data-en="shutdown" type="button">${I.power} Apagar todo</button>` : ''}`);
      const nueva = JSON.stringify([eqs, !!d.encendido?.despertador]);
      if (nueva === firma) return;
      firma = nueva;
      const body = el.querySelector('[data-k="body"]');
      if (!eqs.length) {
        body.innerHTML = `<div class="card casa-vacio"><i>${I.power}</i><div><b>Añade los equipos que quieres encender desde aquí</b>
          <p>Enciéndelos, toca «Equipos» → «Buscar en la red» y añádelos con un toque. Hace falta Wake-on-LAN en su BIOS (docs/ENERGIA.md).</p>
          <button class="btn primary" data-en-vacio type="button">Equipos</button></div></div>`;
        return;
      }
      body.innerHTML = `<div class="en">
        <div class="en-grid">${eqs.map(tarjeta).join('')}</div>
        ${d.encendido?.despertador ? '' : '<p class="casa-nota">Sin despertador en la Raspberry: si se apaga el nodo del panel, no podrás encenderlo desde esta pantalla (docs/ENERGIA.md).</p>'}
      </div>`;
    },
  });
})();
