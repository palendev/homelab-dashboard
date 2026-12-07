/* Configuración del homelab (T-107): credenciales y APIs, direcciones e IPs, y servicios vigilados, editables
   desde la pantalla. Se entra desde Ajustes («Configuración») y siempre con el PIN. Lo que se guarda va al CT
   (secretos.json y config.local.json, fuera de git) y manda sobre config.json y secrets.env, así que sobrevive a
   los despliegues. Las claves solo se escriben: el servidor nunca las devuelve. Para escribir hace falta teclado:
   desde el iPad o la PC (panel.lan). POST /api/config. */
(function () {
  'use strict';
  const { esc } = Dash.util;
  const I = Dash.icons;
  const OWNER = 'config';
  const TIPOS = { page: 'Página', api: 'API', server: 'Servidor', net: 'Red' };
  let token = '', expiry = 0, pin = '', datos = null, seccion = 'variables', error = '', editando = null, borrar = false;
  let vista = null;   // el elemento de la pestaña

  const abierto = () => !!token && Date.now() < expiry;
  const needsPin = () => Dash.settings.requestPin !== false;

  async function llamar(cuerpo) {
    try {
      datos = await Dash.api.post('/api/config', { token, ...cuerpo });
      error = '';
      return true;
    } catch (err) {
      if (/PIN|Desbloquea/i.test(err.message)) { token = ''; expiry = 0; }
      error = err.message;
      return false;
    } finally { pintar(); }
  }
  async function entrar() {
    try {
      if (needsPin() && pin.length < 4) { error = 'El PIN tiene al menos 4 dígitos'; return pintar(); }
      const r = await Dash.api.post('/api/unlock', needsPin() ? { pin } : {});
      token = r.token; expiry = Date.now() + (r.expires_in || 300) * 1000; pin = ''; error = '';
      await llamar({ accion: 'leer' });
    } catch (err) { pin = ''; error = err.message; pintar(); }
  }

  /* ---------- pantalla ---------- */
  function candado() {
    const pad = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'Borrar', '0', 'C'];
    return `<div class="cfg-candado card"><div>
        <div class="label">Configuración del homelab</div><h2>${I.lock} Protegida con el PIN</h2>
        <p>Aquí se cambian credenciales, IPs y servicios. Para escribir usa el iPad o la PC (panel.lan).</p>
        <div class="pin-display">${Array.from({ length: Math.max(4, pin.length) }, (_, i) => `<i class="${i < pin.length ? 'on' : ''}"></i>`).join('')}</div>
        ${error ? `<p class="err">${esc(error)}</p>` : ''}
        <button class="btn primary" data-cfg="entrar" type="button">Entrar</button></div>
      <div class="pin-pad">${pad.map(k => `<button class="pin-key ${/\d/.test(k) ? '' : 'fn'}" data-cfg-pin="${k}" type="button">${k}</button>`).join('')}</div></div>`;
  }
  const agrupar = (lista, clave) => lista.reduce((m, x) => ((m[x[clave]] = m[x[clave]] || []).push(x), m), {});
  const grupos = (lista, clave, fila) => Object.entries(agrupar(lista, clave))
    .map(([g, xs]) => `<div class="cfg-grupo"><span class="label">${esc(g)}</span>${xs.map(fila).join('')}</div>`).join('');

  function filaVariable(v) {
    const [cls, txt] = { panel: ['ok', 'Guardada aquí'], 'secrets.env': ['', 'En secrets.env'], falta: ['warn', 'Falta'] }[v.estado];
    return `<button class="cfg-fila" data-var="${esc(v.nombre)}" type="button">
      <span class="cfg-nom"><b class="mono">${esc(v.nombre)}</b><small>${v.secreto ? 'Clave · no se vuelve a mostrar' : esc(v.valor ?? 'Sin valor')}</small></span>
      <span class="cfg-estado ${cls}">${txt}</span><span class="chev">›</span></button>`;
  }
  const verValor = (c, v) => v === undefined || v === null ? '—' : c.tipo === 'bool' ? (v ? 'Sí' : 'No') : String(v);
  function filaCampo(c) {
    const valor = verValor(c, c.valor);
    return `<button class="cfg-fila" data-campo="${esc(c.ruta)}" type="button">
      <span class="cfg-nom"><b>${esc(c.etiqueta)}</b><small class="mono">${esc(valor) || '—'}${c.cambiado ? ` · en el repo: ${esc(verValor(c, c.repo))}` : ''}</small></span>
      ${c.cambiado ? '<span class="cfg-estado ok">Cambiado aquí</span>' : ''}<span class="chev">›</span></button>`;
  }
  function filaCheck(c, i) {
    return `<button class="cfg-fila" data-check="${i}" type="button">
      <span class="cfg-nom"><b>${esc(c.name)}</b><small class="mono">${esc(c.ip || c.url)}</small></span>
      <span class="cfg-estado">${TIPOS[c.kind] || 'Página'}${c.critical ? ' · crítico' : ''}${c.hidden ? ' · oculto' : ''}</span><span class="chev">›</span></button>`;
  }

  function contenido() {
    const d = datos, faltan = d.variables.filter(v => v.estado === 'falta').length;
    const cambiados = d.campos.filter(c => c.cambiado).length;
    const nav = [['variables', I.lock, 'Credenciales y APIs', faltan ? `${faltan} faltan` : `${d.variables.length}`, faltan ? 'warn' : ''],
      ['campos', I.globe, 'Direcciones e IPs', cambiados ? `${cambiados} cambiadas` : `${d.campos.length}`, ''],
      ['checks', I.activity, 'Servicios vigilados', `${d.checks.length}`, '']];
    let cuerpo;
    if (seccion === 'variables') cuerpo = grupos(d.variables, 'seccion', filaVariable);
    else if (seccion === 'campos') cuerpo = grupos(d.campos, 'seccion', filaCampo);
    else {
      cuerpo = `<div class="cfg-barra"><button class="btn primary" data-cfg="nuevo" type="button">${I.check} Añadir servicio</button>
        ${d.checks_cambiados ? '<button class="btn" data-cfg="checks-repo" type="button">Volver a la lista del repo</button>' : ''}</div>`
        + grupos(d.checks.map((c, i) => ({ ...c, _i: i, group: c.group || 'General' })), 'group', c => filaCheck(c, c._i));
    }
    return `<div class="cfg">
      <nav class="cfg-nav">${nav.map(([id, icon, t, n, cls]) => `<button class="cfg-tab" data-sec="${id}" aria-pressed="${seccion === id}" type="button">
        <i>${icon}</i><span>${t}</span><em class="${cls}">${n}</em></button>`).join('')}
        <p class="cfg-nota">Se guarda en el CT y sobrevive a los despliegues. Manda sobre config.json y secrets.env.</p>
        <button class="btn" data-cfg="salir" type="button">${I.lock} Bloquear</button></nav>
      <section class="cfg-lista scroll">${error ? `<p class="err">${esc(error)}</p>` : ''}${cuerpo}</section></div>`;
  }
  function pintar() {
    if (!vista) return;
    const body = vista.querySelector('[data-k="body"]');
    body.innerHTML = abierto() && datos ? contenido() : candado();
  }

  /* ---------- hojas de edición ---------- */
  function hojaVariable(v, msg = '') {
    return `<div class="label">Credenciales · ${esc(v.seccion)}</div><h2 class="mono">${esc(v.nombre)}</h2>
      <form class="cfg-form" data-form="var" autocomplete="off">
        <input name="valor" type="${v.secreto ? 'password' : 'text'}" maxlength="4096" placeholder="${v.secreto ? 'Escribe la clave nueva' : 'Valor'}" value="${v.secreto ? '' : esc(v.valor || '')}" autocomplete="off" spellcheck="false">
        <p class="t-dim">${v.secreto ? 'No se vuelve a mostrar nunca. ' : ''}${v.estado === 'secrets.env' ? 'Ahora sale de secrets.env; lo que guardes aquí mandará sobre eso.' : ''}</p>
        ${msg ? `<p class="err">${esc(msg)}</p>` : ''}
        <div class="actions"><button class="btn" data-hoja="cerrar" type="button">Cancelar</button>
          ${v.estado === 'panel' ? '<button class="btn danger" data-hoja="quitar" type="button">Quitar del panel</button>' : ''}
          <button class="btn primary" type="submit">Guardar</button></div></form>`;
  }
  function hojaCampo(c, msg = '') {
    const input = c.tipo === 'bool'
      ? `<div class="en-tipos"><button class="btn ${c.valor ? 'primary' : ''}" data-bool="1" type="button">Sí</button><button class="btn ${c.valor ? '' : 'primary'}" data-bool="0" type="button">No</button></div>`
      : `<input name="valor" type="${c.tipo === 'numero' ? 'number' : 'text'}" step="any" maxlength="500" value="${esc(String(c.valor))}" spellcheck="false">`;
    return `<div class="label">Direcciones · ${esc(c.seccion)}</div><h2>${esc(c.etiqueta)}</h2>
      <form class="cfg-form" data-form="campo" autocomplete="off">${input}
        <p class="t-dim">En el repo: <span class="mono">${esc(verValor(c, c.repo))}</span></p>
        ${msg ? `<p class="err">${esc(msg)}</p>` : ''}
        <div class="actions"><button class="btn" data-hoja="cerrar" type="button">Cancelar</button>
          ${c.cambiado ? '<button class="btn" data-hoja="repo" type="button">Volver al del repo</button>' : ''}
          ${c.tipo === 'bool' ? '' : '<button class="btn primary" type="submit">Guardar</button>'}</div></form>`;
  }
  function hojaCheck(c, msg = '') {
    const host = c.headers?.Host || '';
    return `<div class="label">Servicios vigilados</div><h2>${c._nuevo ? 'Servicio nuevo' : esc(c.name)}</h2>
      <form class="cfg-form cfg-form-2" data-form="check" autocomplete="off">
        <label>Nombre<input name="name" maxlength="80" value="${esc(c.name || '')}"></label>
        <label>Grupo<input name="group" maxlength="60" value="${esc(c.group || '')}"></label>
        <label>URL que se comprueba<input name="url" maxlength="400" placeholder="http://… · https://… · tcp://IP:puerto" value="${esc(c.url || '')}" spellcheck="false"></label>
        <label>IP real (opcional)<input name="ip" maxlength="60" placeholder="192.168.1.X:puerto" value="${esc(c.ip || '')}" spellcheck="false"></label>
        <label>Host (si pasa por NPM)<input name="host" maxlength="120" value="${esc(host)}" spellcheck="false"></label>
        <label>Descripción<input name="description" maxlength="120" value="${esc(c.description || '')}"></label>
        <div class="en-tipos">${Object.entries(TIPOS).map(([k, t]) => `<button class="btn ${(c.kind || 'page') === k ? 'primary' : ''}" data-kind="${k}" type="button">${t}</button>`).join('')}</div>
        <div class="en-tipos"><button class="btn ${c.critical ? 'primary' : ''}" data-flag="critical" type="button">Crítico</button>
          <button class="btn ${c.hidden ? 'primary' : ''}" data-flag="hidden" type="button">Oculto</button></div>
        ${msg ? `<p class="err">${esc(msg)}</p>` : ''}
        <div class="actions"><button class="btn" data-hoja="cerrar" type="button">Cancelar</button>
          ${c._nuevo ? '' : `<button class="btn danger" data-hoja="borrar" type="button">${borrar ? '¿Seguro? Toca otra vez' : 'Borrar'}</button>`}
          <button class="btn primary" type="submit">Guardar</button></div></form>`;
  }
  const hoja = () => {
    if (!editando) return '';
    if (editando.tipo === 'var') return hojaVariable(editando.x, editando.msg);
    if (editando.tipo === 'campo') return hojaCampo(editando.x, editando.msg);
    return hojaCheck(editando.x, editando.msg);
  };
  const abrir = (tipo, x) => { editando = { tipo, x: { ...x }, msg: '' }; borrar = false; Dash.sheet.open(hoja(), OWNER); };
  const repintarHoja = () => Dash.sheet.update(hoja(), OWNER);
  async function guardar(cuerpo) {
    const ok = await llamar(cuerpo);
    if (ok) { Dash.sheet.close(); Dash.toast('Guardado', 'ok'); setTimeout(() => Dash.emit('refresh'), 1200); }
    else if (editando) { editando.msg = error; error = ''; pintar(); repintarHoja(); }
  }
  function leerCheck(form) {
    const x = editando.x, f = k => form.elements[k]?.value.trim() || '';
    const headers = { ...(x.headers || {}) };
    if (f('host')) headers.Host = f('host'); else delete headers.Host;
    const id = x.id || (f('name').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || `servicio-${Date.now() % 100000}`);
    const c = { id, kind: x.kind || 'page', name: f('name'), url: f('url'), group: f('group') || undefined, ip: f('ip') || undefined,
      description: f('description') || undefined, critical: !!x.critical, hidden: !!x.hidden };
    for (const k of ['expect', 'slow_ms', 'verify_tls', 'metrics_url', 'mac', 'method', 'os']) if (x[k] !== undefined) c[k] = x[k];
    if (Object.keys(headers).length) c.headers = headers;
    Object.keys(c).forEach(k => c[k] === undefined && delete c[k]);
    return c;
  }
  const sinIndices = lista => lista.map(({ _i, _nuevo, ...c }) => c);

  Dash.registerTab({
    id: 'config', label: 'Configuración', icon: I.gear, order: 95, rail: false, title: 'Configuración del homelab',
    subtitle: () => '',
    mount(el) {
      vista = el;
      el.innerHTML = '<div data-k="body" style="height:100%"></div>';
      el.addEventListener('click', e => {
        const k = e.target.closest('[data-cfg-pin]')?.dataset.cfgPin;
        if (k) { pin = k === 'Borrar' ? pin.slice(0, -1) : k === 'C' ? '' : (pin + k).slice(0, 12); error = ''; return pintar(); }
        const a = e.target.closest('[data-cfg]')?.dataset.cfg;
        if (a === 'entrar') return entrar();
        if (a === 'salir') { token = ''; expiry = 0; datos = null; return pintar(); }
        if (a === 'nuevo') return abrir('check', { _nuevo: true, kind: 'page' });
        if (a === 'checks-repo') return llamar({ accion: 'checks', checks: null });
        const s = e.target.closest('[data-sec]')?.dataset.sec;
        if (s) { seccion = s; error = ''; return pintar(); }
        if (!datos) return;
        const v = e.target.closest('[data-var]')?.dataset.var;
        if (v) return abrir('var', datos.variables.find(x => x.nombre === v));
        const c = e.target.closest('[data-campo]')?.dataset.campo;
        if (c) return abrir('campo', datos.campos.find(x => x.ruta === c));
        const i = e.target.closest('[data-check]')?.dataset.check;
        if (i != null) return abrir('check', { ...datos.checks[Number(i)], _i: Number(i) });
      });
      const sheet = document.getElementById('sheet-body');
      sheet.addEventListener('click', e => {
        if (Dash.sheet.owner !== OWNER || !editando) return;
        const h = e.target.closest('[data-hoja]')?.dataset.hoja;
        if (h === 'cerrar') return Dash.sheet.close();
        if (h === 'quitar') return guardar({ accion: 'variable', nombre: editando.x.nombre, valor: null });
        if (h === 'repo') return guardar({ accion: 'campo', ruta: editando.x.ruta, valor: null });
        if (h === 'borrar') {
          if (!borrar) { borrar = true; return repintarHoja(); }
          return guardar({ accion: 'checks', checks: sinIndices(datos.checks.filter((_, i) => i !== editando.x._i)) });
        }
        const b = e.target.closest('[data-bool]')?.dataset.bool;
        if (b != null) return guardar({ accion: 'campo', ruta: editando.x.ruta, valor: b === '1' });
        const form = sheet.querySelector('[data-form="check"]');
        const kind = e.target.closest('[data-kind]')?.dataset.kind;
        if (kind && form) { Object.assign(editando.x, leerCheck(form), { kind }); return repintarHoja(); }
        const flag = e.target.closest('[data-flag]')?.dataset.flag;
        if (flag && form) { Object.assign(editando.x, leerCheck(form)); editando.x[flag] = !editando.x[flag]; return repintarHoja(); }
      });
      sheet.addEventListener('submit', e => {
        if (Dash.sheet.owner !== OWNER || !editando) return;
        e.preventDefault();
        const form = e.target, x = editando.x;
        if (editando.tipo === 'var') return guardar({ accion: 'variable', nombre: x.nombre, valor: form.elements.valor.value });
        if (editando.tipo === 'campo') {
          const raw = form.elements.valor.value.trim();
          return guardar({ accion: 'campo', ruta: x.ruta, valor: x.tipo === 'numero' ? Number(raw) : raw });
        }
        const c = leerCheck(form);
        if (!c.name || !c.url) { editando.msg = 'Pon al menos el nombre y la URL'; return repintarHoja(); }
        const lista = sinIndices(datos.checks);
        if (x._nuevo) lista.push(c); else lista[x._i] = c;
        guardar({ accion: 'checks', checks: lista });
      });
      Dash.on('sheet-closed', () => { editando = null; borrar = false; });
      Dash.on('tab-shown', ({ id }) => { if (id === 'config' && abierto() && !datos) llamar({ accion: 'leer' }); });
    },
    render() {
      Dash.setHeading('config', '<button class="btn" data-cfg-volver type="button">‹ Ajustes</button>');
      if (!abierto() && datos) { datos = null; }
      if (!vista.querySelector('.cfg, .cfg-candado')) pintar();
    },
  });
  document.getElementById('heading-slot').addEventListener('click', e => {
    if (e.target.closest('[data-cfg-volver]')) Dash.go('ajustes');
  });
})();
