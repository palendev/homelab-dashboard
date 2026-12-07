/* Pestaña Casa (T-77): aire, luces, enchufes, ventiladores, escenas, scripts y cámaras de Home Assistant (VM 120).
   Fuente: integración "homeassistant" (GET /api/states con HOMEASSISTANT_TOKEN, cada 10 s). Qué equipos salen
   lo elige Jordan aquí mismo («Elegir equipos», ajuste haEntities del servidor). Tocar uno lo enciende o apaga
   (escenas y scripts se activan; el aire cambia de modo y sube/baja la temperatura) por POST /api/casa; el
   servidor solo deja tocar los elegidos. Las cámaras se ven por GET /api/casa/camara (el token no sale del CT),
   se refrescan solas mientras la pestaña está a la vista y se ocultan en modo grabación. */
(function () {
  'use strict';
  const { esc, setup } = Dash.util;
  const p = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  const I = Object.assign({}, Dash.icons, {
    casa: p('<path d="M3 11 12 4l9 7"/><path d="M5 10v10h14V10"/><path d="M12 13a2.5 2.5 0 0 0-1.5 4.5V19h3v-1.5A2.5 2.5 0 0 0 12 13z"/>'),
    climate: p('<path d="M12 2v20M4.9 4.9l14.2 14.2M2 12h20M4.9 19.1 19.1 4.9"/><path d="m9 4 3 2 3-2M9 20l3-2 3 2M4 9l2 3-2 3M20 9l-2 3 2 3"/>'),
    light: p('<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z"/>'),
    switch: p('<rect x="6" y="3" width="12" height="18" rx="3"/><path d="M10 8v2M14 8v2M12 14v3"/>'),
    fan: p('<circle cx="12" cy="12" r="2"/><path d="M12 10c0-4 1-7 4-7 2 0 2.5 3 0 5M14 12c4 0 7 1 7 4 0 2-3 2.5-5 0M12 14c0 4-1 7-4 7-2 0-2.5-3 0-5M10 12c-4 0-7-1-7-4 0-2 3-2.5 5 0"/>'),
    input_boolean: p('<rect x="2" y="7" width="20" height="10" rx="5"/><circle cx="16" cy="12" r="3"/>'),
    scene: p('<path d="m12 3 2.2 4.6 5 .7-3.6 3.5.9 5L12 14.5l-4.5 2.3.9-5L4.8 8.3l5-.7z"/><path d="M5 21h14"/>'),
    script: p('<path d="m5 4 14 8-14 8z"/>'),
    camera: p('<path d="M3 7h3l2-3h8l2 3h3v13H3z"/><circle cx="12" cy="13" r="4"/>'),
    menos: p('<path d="M5 12h14"/>'), mas: p('<path d="M12 5v14M5 12h14"/>'),
  });
  const TIPO = { climate: 'Aire', light: 'Luz', switch: 'Enchufe', fan: 'Ventilador', input_boolean: 'Interruptor', scene: 'Escena', script: 'Script', camera: 'Cámara' };
  const MODO = { cool: 'Frío', heat: 'Calor', dry: 'Seco', fan_only: 'Ventilador', auto: 'Auto', heat_cool: 'Auto', off: 'Apagado' };
  const OWNER = 'casa-elegir';
  const momentaneo = e => e.dominio === 'scene' || e.dominio === 'script';
  const encendido = e => e.dominio === 'climate' ? !['off', 'unavailable', 'unknown'].includes(e.estado) : e.estado === 'on';
  const grados = n => n == null ? '—' : `${String(n).replace('.', ',')} °C`;
  const textoEstado = e => e.estado === 'unavailable' ? 'Sin conexión'
    : e.dominio === 'camera' ? 'Toca para verla grande'
    : e.dominio === 'climate' ? `${MODO[e.estado] || e.estado}${e.actual != null ? ` · ${grados(e.actual)} ahora` : ''}`
    : momentaneo(e) ? 'Toca para activar'
    : e.dominio === 'light' ? (encendido(e) ? `Encendida${e.brillo != null ? ` · ${e.brillo} %` : ''}` : 'Apagada')
    : encendido(e) ? 'Encendido' : 'Apagado';
  // Cámaras directas (T-92): vienen en d.camaras (solo id y nombre) y se tratan como una cámara más.
  const directas = d => (d?.camaras || []).map(c => ({ id: c.id, nombre: c.nombre, dominio: 'camera', estado: 'idle', directa: true }));
  const camUrl = id => `/api/casa/camara?id=${encodeURIComponent(id)}&t=${Date.now()}`;
  let elegidos = null, filtro = 'climate', enviando = new Set(), firma = '', camTimer = null, visorId = null;

  function hojaElegir(entidades, msg = '') {
    const tipos = Object.keys(TIPO).filter(t => entidades.some(e => e.dominio === t));
    if (!tipos.includes(filtro)) filtro = tipos[0];
    const lista = entidades.filter(e => e.dominio === filtro);
    return `<div class="label">Casa · Home Assistant</div><h2>Elegir equipos</h2>
      <p class="sub" style="white-space:normal">Marca lo que quieres ver y controlar en la pestaña: aires, luces, enchufes, ventiladores, interruptores, escenas, scripts y cámaras.</p>
      <div class="chips casa-filtros">${tipos.map(t => `<button class="chip" data-filtro="${t}" aria-pressed="${t === filtro}" type="button"><span>${TIPO[t]}</span><b>${entidades.filter(e => e.dominio === t).length}</b></button>`).join('')}</div>
      <div class="casa-elegir scroll">${lista.map(e => `<button class="tab-pick" data-elegir="${esc(e.id)}" aria-pressed="${elegidos.includes(e.id)}" type="button">${I[e.dominio]}<span>${esc(e.nombre)}</span><i>${elegidos.includes(e.id) ? 'En la pestaña' : 'No'}</i></button>`).join('') || '<div class="empty">No hay equipos de este tipo.</div>'}</div>
      ${msg ? `<p class="err">${esc(msg)}</p>` : ''}
      <div class="actions"><button class="btn" data-elegir-cancel type="button">Cancelar</button><button class="btn primary" data-elegir-guardar type="button">${I.save} Guardar (${elegidos.length})</button></div>`;
  }

  const tab = () => Dash.tabs.find(t => t.id === 'casa');
  const repintar = () => { firma = ''; if (Dash.data && Dash.current === 'casa') tab().render(Dash.data, tab().el); };

  async function accion(e, que) {
    if (enviando.has(e.id) || e.estado === 'unavailable') return;
    const orden = que || (momentaneo(e) ? 'activar' : 'toggle'), antes = e.estado;
    enviando.add(e.id); repintar();
    try {
      const r = await fetch('/api/casa', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Panel': '1' },
        body: JSON.stringify({ entity_id: e.id, accion: orden }) });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data.error || `Error ${r.status}`);
      if (momentaneo(e)) Dash.toast(`${e.nombre} activada`, 'ok');
      [800, 2500].forEach(t => setTimeout(() => Dash.emit('refresh'), t));
      // Home Assistant puede aceptar la orden y el equipo no cambiar (p. ej. un aire por infrarrojos sin respuesta):
      // si a los 12 s sigue igual, se dice, para no quedarse con la duda.
      if (orden === 'toggle') setTimeout(() => {
        const ahora = Dash.data?.integrations?.homeassistant?.data?.entidades?.find(x => x.id === e.id);
        if (ahora && ahora.estado === antes) Dash.toast(`Home Assistant aceptó la orden, pero «${e.nombre}» sigue ${encendido(ahora) ? 'encendido' : 'apagado'}. Revísalo en Home Assistant.`, 'error');
      }, 12000);
    } catch (err) { Dash.toast(err.message, 'error'); }
    finally { enviando.delete(e.id); repintar(); }
  }

  /* Cámaras (T-89): cada imagen se pide con fetch y se guarda en memoria (blob). Así un redibujo de la pestaña
     vuelve a poner la última imagen al instante, y si Home Assistant falla una vez no se ve nada raro: se queda
     la última buena. Solo tras 15 s sin imagen nueva se avisa «Sin señal». Una petición por cámara a la vez. */
  const fotos = new Map();   // id → { url, at, pidiendo }
  async function pedirFoto(id) {
    const f = fotos.get(id) || { url: '', at: 0, pidiendo: false };
    fotos.set(id, f);
    if (f.pidiendo) return;
    f.pidiendo = true;
    try {
      const r = await fetch(camUrl(id), { cache: 'no-store' });
      if (!r.ok) throw new Error(r.status);
      const edad = Number(r.headers.get('X-Camara-Edad')) || 0;
      if (!edad || !f.url) {
        const vieja = f.url;
        const nueva = URL.createObjectURL(await r.blob()), im = new Image();
        im.src = nueva;
        try { await im.decode(); } catch (_) { URL.revokeObjectURL(nueva); throw new Error('imagen rota'); }
        f.url = nueva;   // se cambia ya decodificada: sin fotograma en blanco
        if (vieja) setTimeout(() => URL.revokeObjectURL(vieja), 5000);
      }
      f.at = Math.max(f.at, Date.now() - edad * 1000);
    } catch (_) { /* se queda la última imagen; pintarFotos avisa si pasa mucho rato */ }
    finally { f.pidiendo = false; pintarFotos(); }
  }
  function pintarFotos() {
    document.querySelectorAll('[data-view="casa"] img[data-cam], .casa-full img[data-cam]').forEach(img => {
      const f = fotos.get(img.dataset.cam), caja = img.closest('.casa-cam, .casa-full');
      if (f?.url && img.getAttribute('src') !== f.url) img.src = f.url;
      const seg = f?.at ? Math.round((Date.now() - f.at) / 1000) : null;
      const sin = !f?.pidiendo && (seg == null ? f && !f.url : seg > 15);
      caja?.classList.toggle('sin-imagen', !!sin);
      const aviso = caja?.querySelector('[data-cam-aviso]');
      if (aviso) aviso.textContent = !sin ? '' : seg == null ? 'Sin imagen de la cámara' : `Sin señal · última imagen hace ${seg < 90 ? `${seg} s` : `${Math.round(seg / 60)} min`}`;
    });
  }
  function refrescarCamaras() {
    if (Dash.current !== 'casa' || Dash.settings.recording || document.hidden) return;
    const ids = new Set([...document.querySelectorAll('[data-view="casa"] img[data-cam], .casa-full img[data-cam]')].map(i => i.dataset.cam));
    ids.forEach(pedirFoto);
    pintarFotos();
  }
  const fotoSrc = id => (fotos.get(id)?.url ? `src="${fotos.get(id).url}"` : '');
  function ritmoCamaras() {
    clearInterval(camTimer); camTimer = null;
    const hay = document.querySelector('[data-view="casa"] img[data-cam]');
    if (Dash.current === 'casa' && hay && !Dash.settings.recording) {
      const lento = document.body.classList.contains('yy-lite');
      camTimer = setInterval(refrescarCamaras, visorId ? 1000 : lento ? 5000 : 3000);
      refrescarCamaras();   // sin esperar al primer intervalo
    }
  }
  /* Cámara a pantalla completa: un toque en cualquier sitio la cierra. Se refresca cada segundo. */
  function visor(e) {
    cerrarVisor();
    visorId = e.id;
    const capa = document.createElement('div');
    capa.className = 'casa-full'; capa.setAttribute('role', 'dialog'); capa.setAttribute('aria-label', e.nombre);
    capa.innerHTML = `<img data-cam="${esc(e.id)}" ${fotoSrc(e.id)} alt="">
      <span class="casa-cam-aviso" data-cam-aviso></span>
      <span class="casa-full-pie"><b>${esc(e.nombre)}</b><small>Toca para cerrar</small></span>`;
    capa.addEventListener('click', cerrarVisor);
    document.body.appendChild(capa);
    ritmoCamaras();
  }
  function cerrarVisor() {
    document.querySelector('.casa-full')?.remove();
    if (visorId) { visorId = null; ritmoCamaras(); }
  }

  function tarjeta(e) {
    const cls = ['casa-eq', momentaneo(e) ? 'momento' : encendido(e) ? 'on' : '', e.dominio === 'climate' ? 'clima' : '',
      e.estado === 'unavailable' ? 'off-line' : '', enviando.has(e.id) ? 'enviando' : ''].join(' ');
    if (e.dominio === 'camera') {
      return `<button class="casa-cam ${e.estado === 'unavailable' ? 'off-line' : ''}" data-camara="${esc(e.id)}" type="button">
        ${Dash.settings.recording ? `<span class="casa-cam-oculta">${I.eyeOff}<b>Oculta mientras grabas</b></span>`
          : `<img data-cam="${esc(e.id)}" ${fotoSrc(e.id)} alt=""><span class="casa-cam-aviso" data-cam-aviso></span>`}
        <span class="casa-cam-pie"><b>${esc(e.nombre)}</b><small>${textoEstado(e)}</small></span></button>`;
    }
    const temp = e.dominio === 'climate' && e.objetivo != null ? `<div class="casa-temp">
        <span role="button" tabindex="0" data-temp="temp_menos" aria-label="Bajar temperatura">${I.menos}</span>
        <b>${String(e.objetivo).replace('.', ',')}°</b>
        <span role="button" tabindex="0" data-temp="temp_mas" aria-label="Subir temperatura">${I.mas}</span></div>` : '';
    return `<button class="${cls}" data-entidad="${esc(e.id)}" type="button" aria-pressed="${encendido(e)}">
      <i>${I[e.dominio]}</i><span class="casa-tipo">${TIPO[e.dominio]}</span>${temp}
      <b>${esc(e.nombre)}</b><small>${textoEstado(e)}</small></button>`;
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
        const find = id => (data?.entidades || []).concat(directas(Dash.data)).find(x => x.id === id);
        const cam = e.target.closest('[data-camara]');
        if (cam && !Dash.settings.recording) return find(cam.dataset.camara) && visor(find(cam.dataset.camara));
        const b = e.target.closest('[data-entidad]');
        const ent = b && find(b.dataset.entidad);
        if (!ent) return;
        const t = e.target.closest('[data-temp]');
        accion(ent, t ? t.dataset.temp : undefined);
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
          repintar();
        } catch (err) { Dash.sheet.update(hojaElegir(todas, err.message), OWNER); }
      });
      Dash.on('sheet-closed', () => { elegidos = null; });
      Dash.on('tab-shown', ({ id }) => { if (id !== 'casa') cerrarVisor(); ritmoCamaras(); });
      Dash.on('settings', () => { if (Dash.settings.recording) cerrarVisor(); repintar(); ritmoCamaras(); });
      document.addEventListener('keydown', e => { if (e.key === 'Escape') cerrarVisor(); });
      document.addEventListener('visibilitychange', ritmoCamaras);
    },

    onShow() {
      Dash.setHeading('casa', '<button class="btn" data-casa-elegir type="button">Elegir equipos</button>');
    },

    render(d, el) {
      const it = d.integrations.homeassistant, body = el.querySelector('[data-k="body"]');
      Dash.setHeading('casa', it?.data ? '<button class="btn" data-casa-elegir type="button">Elegir equipos</button>' : '');
      const propias = directas(d);
      if (!it?.data && !propias.length) {
        firma = '';
        body.innerHTML = setup(it, {
          title: 'Home Assistant', what: 'Enciende y apaga el aire, las luces y los equipos del rack (19″ y producción), activa escenas y mira las cámaras desde esta pantalla.',
          steps: ['En Home Assistant: tu perfil → <b>Seguridad</b> → <b>Tokens de acceso de larga duración</b> → Crear token.',
            'En el CT 111, en <code>/etc/homelab-panel/secrets.env</code>: <code>HOMEASSISTANT_TOKEN=</code> ese token.',
            '<code>systemctl restart homelab-panel</code>. Luego, aquí mismo, «Elegir equipos».'],
        });
        return;
      }
      const todas = it?.data?.entidades || [], ids = it?.data ? Dash.settings.haEntities || [] : [];
      const visibles = propias.concat(ids.map(id => todas.find(e => e.id === id)).filter(Boolean));
      // Solo se redibuja si cambió algo visible: así las cámaras no parpadean con cada sondeo.
      const nueva = JSON.stringify([visibles, [...enviando], !!Dash.settings.recording]);
      if (nueva === firma) return;
      firma = nueva;
      const perdidos = ids.length - (visibles.length - propias.length);
      if (!visibles.length) {
        body.innerHTML = `<div class="card casa-vacio"><i>${I.light}</i><div>
          <b>${todas.length ? 'Elige qué quieres ver y controlar' : 'Home Assistant todavía no tiene equipos que mostrar'}</b>
          <p>${todas.length ? `Home Assistant tiene ${todas.length} equipos (aires, luces, enchufes, cámaras…). Toca «Elegir equipos» y marca los que quieras aquí.`
            : 'Cuando añadas el aire, las luces del rack o las cámaras a Home Assistant, aparecerán para elegirlas aquí.'}</p>
          ${todas.length ? '<button class="btn primary" data-casa-elegir type="button">Elegir equipos</button>' : ''}</div></div>`;
        ritmoCamaras();
        return;
      }
      const camaras = visibles.filter(e => e.dominio === 'camera'), equipos = visibles.filter(e => e.dominio !== 'camera');
      body.innerHTML = `<div class="casa ${camaras.length && equipos.length ? 'con-camaras' : ''}">
        ${equipos.length ? `<div class="casa-grid">${equipos.map(tarjeta).join('')}</div>` : ''}
        ${camaras.length ? `<div class="casa-camaras">${camaras.map(tarjeta).join('')}</div>` : ''}
        ${perdidos ? `<p class="casa-nota">${perdidos} equipo${perdidos > 1 ? 's' : ''} elegido${perdidos > 1 ? 's' : ''} ya no aparece${perdidos > 1 ? 'n' : ''} en Home Assistant.</p>` : ''}</div>`;
      ritmoCamaras();
    },
  });
})();
