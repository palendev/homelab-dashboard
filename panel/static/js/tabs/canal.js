/* Pestaña Canal: JordanTechRD en YouTube (suscriptores, vistas, últimos vídeos). */
(function () {
  'use strict';
  const { esc, ago, compact, number, setup } = Dash.util;

  Dash.registerTab({
    id: 'canal', label: 'Canal', icon: Dash.icons.play, order: 60, title: 'JordanTechRD · YouTube',
    visibleWhen: d => !!d.integrations?.youtube?.enabled,

    mount(el) { el.innerHTML = '<div data-k="body" style="height:100%"></div>'; },

    render(d, el) {
      const it = d.integrations.youtube;
      const body = el.querySelector('[data-k="body"]');
      if (!it?.data) {
        body.innerHTML = setup(it, {
          title: 'JordanTechRD', what: 'Suscriptores, vistas y rendimiento de los últimos vídeos del canal.',
          steps: ['Consola de desarrolladores de Google → crea un proyecto → habilita <b>YouTube Data API v3</b>.',
            'Credenciales → <b>API key</b> → restríngela a YouTube Data API v3.',
            'En <code>/etc/homelab-panel/secrets.env</code>: <code>YOUTUBE_API_KEY=…</code>',
            'En <code>config.json → youtube.channel</code>: el ID <code>UC…</code> o el <code>@usuario</code> del canal.',
            '<code>systemctl restart homelab-panel</code> (se consulta cada 30 min: cuota de sobra).'],
        });
        return;
      }
      const y = it.data;
      body.innerHTML = `<div class="yt">
        <div class="card yt-hero">
          <div><div class="brandline"><b>JordanTechRD</b> · ${esc(y.handle || y.title || '')}</div>
            <span class="label" style="display:block;margin-top:14px">Suscriptores</span>
            <span class="big">${number(y.subscribers)}</span></div>
          <div class="yt-stats">
            <div><span class="label">Vistas</span><b>${compact(y.views)}</b></div>
            <div><span class="label">Vídeos</span><b>${number(y.videos)}</b></div>
          </div>
          <div class="sub">Actualizado ${ago(it.updated_at)} · cada 30 min</div>
        </div>
        <div class="card" style="display:flex;flex-direction:column">
          <div class="card-head"><h2>Últimos vídeos</h2><span class="label">vistas · me gusta · comentarios</span></div>
          <div class="act-list scroll" style="flex:1;min-height:0">${(y.latest || []).map(v => `
            <div class="row"><div class="row-main"><b>${esc(v.title)}</b><small>${ago(v.published_at)}</small></div>
              <span class="row-end"><b class="t-accent" style="font-size:15px">${compact(v.views)}</b><br>♥ ${compact(v.likes)} · 💬 ${compact(v.comments)}</span></div>`).join('')
            || '<div class="empty">Sin vídeos</div>'}</div>
        </div></div>`;
    },
  });
})();
