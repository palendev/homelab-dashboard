/* Pestaña Canal: JordanTechRD en YouTube. Cabecera como la de YouTube: logo del canal (lo sirve el
   propio panel en /api/youtube/avatar), suscriptores y «Suscríbete»; luego vistas y últimos vídeos. */
(function () {
  'use strict';
  const { esc, ago, compact, number, setup } = Dash.util;

  Dash.registerTab({
    id: 'canal', label: 'Canal', icon: Dash.icons.play, order: 60, title: 'JordanTechRD · YouTube',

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
            '<code>systemctl restart homelab-panel</code>. Las métricas se consultan periódicamente.'],
        });
        return;
      }
      const y = it.data;
      const recent = y.latest || [];
      const recentLikes = recent.reduce((sum, video) => sum + (Number(video.likes) || 0), 0);
      const recentComments = recent.reduce((sum, video) => sum + (Number(video.comments) || 0), 0);
      body.innerHTML = `<div class="yt">
        <div class="card yt-hero">
          <div class="yt-channel">
            ${y.avatar ? `<img class="yt-avatar" src="${esc(y.avatar)}" alt="">` : `<span class="yt-avatar yt-avatar-initial">${esc((y.title || 'J').slice(0, 1))}</span>`}
            <div><b>${esc(y.title || 'JordanTechRD')}</b><small>${esc(y.handle || '@JordanTechRD')}${y.videos ? ` · ${number(y.videos)} vídeos` : ''}</small></div>
          </div>
          <div class="yt-subs"><span class="big">${number(y.subscribers)}</span><span class="yt-subs-label">suscriptores</span></div>
          <div class="yt-subscribe" aria-label="Suscríbete"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21.6 7.2a2.8 2.8 0 0 0-2-2C17.8 4.7 12 4.7 12 4.7s-5.8 0-7.6.5a2.8 2.8 0 0 0-2 2A29 29 0 0 0 2 12a29 29 0 0 0 .4 4.8 2.8 2.8 0 0 0 2 2c1.8.5 7.6.5 7.6.5s5.8 0 7.6-.5a2.8 2.8 0 0 0 2-2A29 29 0 0 0 22 12a29 29 0 0 0-.4-4.8ZM10 15.5v-7l6 3.5-6 3.5Z"/></svg><b>Suscríbete</b></div>
          <div class="yt-stats">
            <div><span class="label">Vistas</span><b>${compact(y.views)}</b></div>
            <div><span class="label">Me gusta</span><b>${compact(recentLikes)}</b></div>
            <div><span class="label">Comentarios</span><b>${compact(recentComments)}</b></div>
          </div>
        </div>
        <div class="card" style="display:flex;flex-direction:column">
          <div class="card-head"><h2>Videos recientes</h2><span class="label">últimos ${recent.length} · vistas · me gusta · comentarios</span></div>
          <div class="act-list scroll" style="flex:1;min-height:0">${recent.map(v => `
            <div class="row"><div class="row-main"><b>${esc(v.title)}</b><small>${ago(v.published_at)}</small></div>
              <span class="row-end"><b class="t-accent" style="font-size:15px">${compact(v.views)}</b><br>♥ ${compact(v.likes)} · 💬 ${compact(v.comments)}</span></div>`).join('')
            || '<div class="empty">Sin vídeos</div>'}</div>
        </div></div>`;
    },
  });
})();
