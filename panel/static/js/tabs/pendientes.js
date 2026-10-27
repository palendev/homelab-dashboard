/* Pestaña Pendientes (T-82, T-87): las tareas del homelab. Con «pendientes.obsidian» en config.json salen del
   vault de Obsidian que Syncthing copia al CT (docs/OBSIDIAN.md); si no, se guardan en el CT (SQLite).
   POST /api/pendientes las cambia en uno u otro sitio; la comparten la mini PC y el iPad. Tocar el círculo la marca como hecha; la papelera pide un segundo toque.
   Para escribir hace falta teclado: en la mini PC no hay, así que se añaden desde el iPad o la PC (panel.lan). */
(function () {
  'use strict';
  const { esc, ago } = Dash.util;
  const p = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  const I = Object.assign({}, Dash.icons, {
    lista: p('<path d="M9 6h11M9 12h11M9 18h11"/><path d="m3 6 1.5 1.5L7 5M3 12l1.5 1.5L7 11M3 18l1.5 1.5L7 17"/>'),
    mas: p('<path d="M12 5v14M5 12h14"/>'),
    flecha: p('<path d="M12 19V5M5 12l7-7 7 7"/>'),
  });
  const fecha = iso => new Date(`${iso}T12:00`).toLocaleDateString('es-DO', { day: 'numeric', month: 'short' });
  const hoyISO = () => new Date().toLocaleDateString('sv');
  // Debajo de cada tarea: en Obsidian, la nota de donde sale y cuándo vence; en el panel, cuándo se anotó.
  function detalle(x, vault) {
    const partes = [];
    if (x.hecho) partes.push(vault ? `Hecho el ${fecha(new Date(x.hecho * 1000).toLocaleDateString('sv'))}` : `Hecho ${ago(x.hecho)}`);   // Obsidian solo guarda el día
    else if (!vault) partes.push(`Anotado ${ago(x.creado)}`);
    if (vault) partes.push(esc(x.nota));
    if (x.vence && !x.hecho) partes.push(`<i class="${x.vence < hoyISO() ? 't-error' : x.vence === hoyISO() ? 't-warn' : ''}">vence ${fecha(x.vence)}</i>`);
    return partes.join(' · ');
  }
  let vista = 'abiertos', borrando = null, alta = false, ultimo = [];

  async function enviar(cuerpo) {
    const r = await fetch('/api/pendientes', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Panel': '1' }, body: JSON.stringify(cuerpo) });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || `Error ${r.status}`);
    if (Dash.data) Object.assign(Dash.data, { pendientes: data.pendientes, pendientes_origen: data.pendientes_origen });   // se ve al instante, sin esperar al sondeo
    return data;
  }

  Dash.registerTab({
    id: 'pendientes', label: 'Pendientes', icon: I.lista, order: 67, title: 'Pendientes del homelab',
    subtitle: () => '',
    badge(d) {
      const n = (d.pendientes || []).filter(x => !x.hecho && x.prioridad === 'alta').length;
      return n ? { n, level: 'warn' } : null;
    },

    mount(el) {
      el.innerHTML = `<div class="pe">
        <section class="card pe-nuevo">
          <form data-k="form" autocomplete="off">
            <span class="label">Nuevo pendiente</span>
            <textarea data-k="texto" rows="3" maxlength="200" placeholder="Ej.: poner luces LED al rack de 19″" aria-label="Nuevo pendiente"></textarea>
            <div class="pe-form-row">
              <button class="pe-alta" data-alta type="button" aria-pressed="false">${I.flecha}<span>Importante</span></button>
              <button class="btn primary" type="submit">${I.mas} Añadir</button>
            </div>
            <p class="pe-nota" data-k="nota">En la pantalla del rack no hay teclado: añádelos desde el iPad o la PC. Aquí puedes marcarlos y borrarlos.</p>
          </form>
          <div class="pe-cifras"><div><b data-k="n-abiertos">0</b><span>por hacer</span></div><div><b data-k="n-alta">0</b><span>importantes</span></div><div><b data-k="n-hechos">0</b><span>hechos esta semana</span></div></div>
        </section>
        <section class="card pe-lista-card">
          <div class="pe-tabs"><button data-vista="abiertos" aria-pressed="true" type="button">Por hacer</button><button data-vista="hechos" aria-pressed="false" type="button">Hechos</button></div>
          <div class="pe-lista scroll" data-k="lista"></div>
        </section>
      </div>`;
      const q = k => el.querySelector(`[data-k="${k}"]`);
      const repintar = () => Dash.data && this.render(Dash.data, el);
      q('form').addEventListener('submit', async e => {
        e.preventDefault();
        const texto = q('texto').value.trim();
        if (!texto) return q('texto').focus();
        try {
          await enviar({ accion: 'crear', texto, prioridad: alta ? 'alta' : 'normal' });
          q('texto').value = ''; alta = false; vista = 'abiertos';
          Dash.toast('Pendiente añadido', 'ok'); repintar();
        } catch (err) { Dash.toast(err.message, 'error'); }
      });
      el.addEventListener('click', async e => {
        const t = e.target;
        if (t.closest('[data-alta]')) { alta = !alta; return repintar(); }
        const v = t.closest('[data-vista]');
        if (v) { vista = v.dataset.vista; borrando = null; return repintar(); }
        const fila = t.closest('[data-id]');
        if (!fila) return;
        const id = /^\d+$/.test(fila.dataset.id) ? Number(fila.dataset.id) : fila.dataset.id;   // SQLite: número · Obsidian: hash
        try {
          if (t.closest('[data-check]')) { await enviar({ accion: fila.dataset.hecho ? 'reabrir' : 'hecho', id }); borrando = null; }
          else if (t.closest('[data-borrar]')) {
            if (borrando !== id) { borrando = id; return repintar(); }    // primer toque: pide confirmación
            await enviar({ accion: 'borrar', id }); borrando = null; Dash.toast('Pendiente borrado', 'ok');
          } else if (t.closest('[data-prio]')) await enviar({ accion: 'prioridad', id, prioridad: fila.dataset.alta ? 'normal' : 'alta' });
          else return;
          repintar();
        } catch (err) { Dash.toast(err.message, 'error'); }
      });
    },

    render(d, el) {
      const lista = d.pendientes || [];
      const abiertos = lista.filter(x => !x.hecho), hechos = lista.filter(x => x.hecho);
      const k = n => el.querySelector(`[data-k="${n}"]`);
      k('n-abiertos').textContent = abiertos.length;
      k('n-alta').textContent = abiertos.filter(x => x.prioridad === 'alta').length;
      k('n-hechos').textContent = hechos.length;
      el.querySelector('[data-alta]').setAttribute('aria-pressed', String(alta));
      el.querySelectorAll('[data-vista]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.vista === vista)));
      const origen = d.pendientes_origen || { tipo: 'panel' }, vault = origen.tipo === 'obsidian';
      k('nota').innerHTML = vault
        ? `<b class="t-ok">● Obsidian</b> · ${origen.archivos} notas sincronizadas. Lo que añadas va a «${esc(origen.nota)}». Sin teclado aquí: añade desde el iPad, la PC o Obsidian.`
        : origen.aviso ? `<b class="t-warn">● ${esc(origen.aviso)}</b>`
        : 'En la pantalla del rack no hay teclado: añádelos desde el iPad o la PC. Aquí puedes marcarlos y borrarlos.';
      const shown = vista === 'hechos' ? hechos : abiertos;
      const firma = JSON.stringify([vista, borrando, shown, vault]);
      if (firma === ultimo) return;            // no redibujar (ni perder el toque) si nada cambió
      ultimo = firma;
      k('lista').innerHTML = shown.length ? shown.map(x => `
        <div class="pe-item ${x.hecho ? 'hecho' : ''} ${x.prioridad === 'alta' ? 'alta' : ''}" data-id="${x.id}" ${x.hecho ? 'data-hecho="1"' : ''} ${x.prioridad === 'alta' ? 'data-alta="1"' : ''}>
          <button class="pe-check" data-check type="button" aria-label="${x.hecho ? 'Volver a pendiente' : 'Marcar como hecho'}">${x.hecho ? I.check : ''}</button>
          <span class="pe-txt"><b>${esc(x.texto)}</b><small>${detalle(x, vault)}</small></span>
          ${x.hecho ? '' : `<button class="pe-prio" data-prio type="button" aria-pressed="${x.prioridad === 'alta'}" aria-label="Importante">${I.flecha}</button>`}
          ${vault && x.nota !== origen.nota ? '' : `<button class="pe-borrar ${borrando === x.id ? 'seguro' : ''}" data-borrar type="button" aria-label="Borrar">${borrando === x.id ? '¿Borrar?' : I.trash}</button>`}
        </div>`).join('')
        : `<div class="empty">${vista === 'hechos' ? 'Nada completado esta semana.' : 'Nada pendiente. Añade la primera tarea del homelab.'}</div>`;
    },
  });
})();
