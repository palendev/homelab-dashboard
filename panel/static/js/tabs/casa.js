/* Pestaña Casa (T-77): luces, enchufes, ventiladores, escenas y scripts de Home Assistant (VM 120).
   Fuente: integración "homeassistant" (GET /api/states con HOMEASSISTANT_TOKEN, cada 10 s). Qué equipos salen
   lo elige Jordan aquí mismo («Elegir equipos», ajuste haEntities del servidor). Tocar uno lo enciende o apaga
   (las escenas y scripts se activan) por POST /api/casa; el servidor solo deja tocar los elegidos. */
(function () {
  'use strict';
  const { esc, setup } = Dash.util;
  const p = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  const I = Object.assign({}, Dash.icons, {
    casa: p('<path d="M3 11 12 4l9 7"/><path d="M5 10v10h14V10"/><path d="M12 13a2.5 2.5 0 0 0-1.5 4.5V19h3v-1.5A2.5 2.5 0 0 0 12 13z"/>'),
    light: p('<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z"/>'),
    switch: p('<rect x="6" y="3" width="12" height="18" rx="3"/><path d="M10 8v2M14 8v2M12 14v3"/>'),
    fan: p('<circle cx="12" cy="12" r="2"/><path d="M12 10c0-4 1-7 4-7 2 0 2.5 3 0 5M14 12c4 0 7 1 7 4 0 2-3 2.5-5 0M12 14c0 4-1 7-4 7-2 0-2.5-3 0-5M10 12c-4 0-7-1-7-4 0-2 3-2.5 5 0"/>'),
    input_boolean: p('<rect x="2" y="7" width="20" height="10" rx="5"/><circle cx="16" cy="12" r="3"/>'),
    scene: p('<path d="m12 3 2.2 4.6 5 .7-3.6 3.5.9 5L12 14.5l-4.5 2.3.9-5L4.8 8.3l5-.7z"/><path d="M5 21h14"/>'),
    script: p('<path d="m5 4 14 8-14 8z"/>'),
  });
  const TIPO = { light: 'Luz', switch: 'Enchufe', fan: 'Ventilador', input_boolean: 'Interruptor', scene: 'Escena', script: 'Script' };
  const OWNER = 'casa-elegir';
  const momentaneo = e => e.dominio === 'scene' || e.dominio === 'script';
  const encendido = e => e.estado === 'on';
  const textoEstado = e => e.estado === 'unavailable' ? 'Sin conexión' : momentaneo(e) ? 'Toca para activar'
    : e.dominio === 'light' ? (encendido(e) ? `Encendida${e.brillo != null ? ` · ${e.brillo} %` : ''}` : 'Apagada')
    : encendido(e) ? 'Encendido' : 'Apagado';
  let elegidos = null, filtro = 'light', enviando = new Set();

  function hojaElegir(entidades, msg = '') {
    const tipos = Object.keys(TIPO).filter(t => entidades.some(e => e.dominio === t));
    if (!tipos.includes(filtro)) filtro = tipos[0];
    const lista = entidades.filter(e => e.dominio === filtro);
    return `<div class="label">Casa · Home Assistant</div><h2>Elegir equipos</h2>
      <p class="sub" style="white-space:normal">Marca lo que quieres ver y controlar en la pestaña. Solo aparecen luces, enchufes, ventiladores, interruptores, escenas y scripts.</p>
      <div class="chips casa-filtros">${tipos.map(t => `<button class="chip" data-filtro="${t}" aria-pressed="${t === filtro}" type="button"><span>${TIPO[t]}</span><b>${entidades.filter(e => e.dominio === t).length}</b></button>`).join('')}</div>
      <div class="casa-elegir scroll">${lista.map(e => `<button class="tab-pick" data-elegir="${esc(e.id)}" aria-pressed="${elegidos.includes(e.id)}" type="button">${I[e.dominio]}<span>${esc(e.nombre)}</span><i>${elegidos.includes(e.id) ? 'En la pestaña' : 'No'}</i></button>`).join('') || '<div class="empty">No hay equipos de este tipo.</div>'}</div>
      ${msg ? `<p class="err">${esc(msg)}</p>` : ''}
      <div class="actions"><button class="btn" data-elegir-cancel type="button">Cancelar</button><button class="btn primary" data-elegir-guardar type="button">${I.save} Guardar (${elegidos.length})</button></div>`;
  }

  async function accion(e) {
    if (enviando.has(e.id) || e.estado === 'unavailable') return;
    enviando.add(e.id);
    try {
      const r = await fetch('/api/casa', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Panel': '1' },
        body: JSON.stringify({ entity_id: e.id, accion: momentaneo(e) ? 'activar' : 'toggle' }) });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data.error || `Error ${r.status}`);
      if (momentaneo(e)) Dash.toast(`${e.nombre} activada`, 'ok');
      else e.estado = encendido(e) ? 'off' : 'on';   // se ve al momento; el sondeo confirma el estado real
      [800, 2500].forEach(t => setTimeout(() => Dash.emit('refresh'), t));
    } catch (err) { Dash.toast(err.message, 'error'); }
    finally { enviando.delete(e.id); if (Dash.data && Dash.current === 'casa') Dash.tabs.find(t => t.id === 'casa').render(Dash.data, Dash.tabs.find(t => t.id === 'casa').el); }
  }

  Dash.registerTab({
    id: 'casa', label: 'Casa', icon: I.casa, order: 64, title: 'Casa · Home Assistant',
    subtitle: () => '',
    badge(d) {
      const it = d.integrations.homeassistant;
      return it?.configured && it.ok === false ? { n: 1, level: 'warn' } : null;
    },

    mount(el) {
      el.innerHTML = '<div data-k="body" style="height:100%"></div>';
      const abrirElegir = () => {
        const data = Dash.data?.integrations?.homeassistant?.data;
        if (!data) return;
        elegidos = [...(Dash.settings.haEntities || [])];
        Dash.sheet.open(hojaElegir(data.entidades), OWNER);
      };
      document.getElementById('heading-slot').addEventListener('click', e => {   // el botón va junto al título
        if (Dash.current === 'casa' && e.target.closest('[data-casa-elegir]')) abrirElegir();
      });
      el.addEventListener('click', e => {
        const data = Dash.data?.integrations?.homeassistant?.data;
        if (e.target.closest('[data-casa-elegir]')) return abrirElegir();
        const b = e.target.closest('[data-entidad]');
        const ent = b && data?.entidades.find(x => x.id === b.dataset.entidad);
        if (ent) accion(ent);
      });
      document.getElementById('sheet-body').addEventListener('click', async e => {
        if (Dash.sheet.owner !== OWNER || !elegidos) return;
        const todas = Dash.data?.integrations?.homeassistant?.data?.entidades || [];
        const f = e.target.closest('[data-filtro]');
        if (f) { filtro = f.dataset.filtro; return Dash.sheet.update(hojaElegir(todas), OWNER); }
        const id = e.target.closest('[data-elegir]')?.dataset.elegir;
        if (id) {
          if (!elegidos.includes(id) && elegidos.length >= 40) return Dash.sheet.update(hojaElegir(todas, 'Como mucho 40 equipos.'), OWNER);
          elegidos = elegidos.includes(id) ? elegidos.filter(x => x !== id) : [...elegidos, id];
          return Dash.sheet.update(hojaElegir(todas), OWNER);
        }
        if (e.target.closest('[data-elegir-cancel]')) return Dash.sheet.close();
        if (!e.target.closest('[data-elegir-guardar]')) return;
        try {
          await Dash.saveSettings({ haEntities: elegidos });
          Dash.sheet.close(); Dash.toast('Equipos guardados', 'ok');
          if (Dash.data) this.render(Dash.data, el);
        } catch (err) { Dash.sheet.update(hojaElegir(todas, err.message), OWNER); }
      });
      Dash.on('sheet-closed', () => { elegidos = null; });
    },

    onShow() {
      Dash.setHeading('casa', '<button class="btn" data-casa-elegir type="button">Elegir equipos</button>');
    },

    render(d, el) {
      const it = d.integrations.homeassistant, body = el.querySelector('[data-k="body"]');
      Dash.setHeading('casa', it?.data ? '<button class="btn" data-casa-elegir type="button">Elegir equipos</button>' : '');
      if (!it?.data) {
        body.innerHTML = setup(it, {
          title: 'Home Assistant', what: 'Enciende y apaga las luces y equipos del rack (19″ y producción), y activa escenas, desde esta pantalla.',
          steps: ['En Home Assistant: tu perfil → <b>Seguridad</b> → <b>Tokens de acceso de larga duración</b> → Crear token.',
            'En el CT 111, en <code>/etc/homelab-panel/secrets.env</code>: <code>HOMEASSISTANT_TOKEN=</code> ese token.',
            '<code>systemctl restart homelab-panel</code>. Luego, aquí mismo, «Elegir equipos».'],
        });
        return;
      }
      const todas = it.data.entidades || [], ids = Dash.settings.haEntities || [];
      const visibles = ids.map(id => todas.find(e => e.id === id)).filter(Boolean);
      const perdidos = ids.length - visibles.length;
      if (!visibles.length) {
        body.innerHTML = `<div class="card casa-vacio"><i>${I.light}</i><div>
          <b>${todas.length ? 'Elige qué quieres controlar' : 'Home Assistant todavía no tiene luces ni enchufes'}</b>
          <p>${todas.length ? `Home Assistant tiene ${todas.length} equipos que se pueden encender o activar. Toca «Elegir equipos» y marca los del rack.`
            : 'Cuando añadas las luces del rack (o un enchufe inteligente) a Home Assistant, aparecerán para elegirlas aquí.'}</p>
          ${todas.length ? '<button class="btn primary" data-casa-elegir type="button">Elegir equipos</button>' : ''}</div></div>`;
        return;
      }
      body.innerHTML = `<div class="casa-grid">${visibles.map(e => `
        <button class="casa-eq ${momentaneo(e) ? 'momento' : encendido(e) ? 'on' : ''} ${e.estado === 'unavailable' ? 'off-line' : ''} ${enviando.has(e.id) ? 'enviando' : ''}"
          data-entidad="${esc(e.id)}" type="button" aria-pressed="${encendido(e)}">
          <i>${I[e.dominio]}</i><span class="casa-tipo">${TIPO[e.dominio]}</span>
          <b>${esc(e.nombre)}</b><small>${textoEstado(e)}</small></button>`).join('')}</div>
        ${perdidos ? `<p class="casa-nota">${perdidos} equipo${perdidos > 1 ? 's' : ''} elegido${perdidos > 1 ? 's' : ''} ya no aparece${perdidos > 1 ? 'n' : ''} en Home Assistant.</p>` : ''}`;
    },
  });
})();
