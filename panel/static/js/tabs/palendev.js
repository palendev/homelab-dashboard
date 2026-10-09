/* Pestaña palen.dev: que las noticias y la newsletter estén al día, y las apps de palen.dev.
   Noticias: /rss.xml de la VM palen (sin token). CMS (borradores, suscriptores, campañas, cola de
   correo): GET /api/panel/estado con PALENDEV_PANEL_TOKEN. Apps: checks del grupo "palen.dev". */
(function () {
  'use strict';
  const { esc, ago, checkLevel, number, setup } = Dash.util;
  const I = Dash.icons;
  const mark = '<img src="img/palendev-mark-light.png" alt="">';

  /* Noticias al día si la última es más reciente que stale_hours (config palendev). */
  Dash.palenStale = d => {
    const p = d.integrations?.palendev?.data;
    return !!p?.last_news && Date.now() / 1000 - p.last_news > p.stale_hours * 3600;
  };

  Dash.registerTab({
    id: 'palendev', label: 'palen.dev', icon: mark, order: 58, title: 'palen.dev',
    subtitle: () => '',
    badge(d) {
      const apps = (d.checks || []).filter(c => c.group === 'palen.dev' && c.status !== 'up').length;
      const n = apps + (Dash.palenStale(d) ? 1 : 0) + (d.integrations.palendev?.ok === false ? 1 : 0);
      return n ? { n, level: apps ? 'error' : 'warn' } : null;
    },

    mount(el) {
      el.innerHTML = '<div data-k="body" style="height:100%"></div>';
      el.addEventListener('click', e => {
        const go = e.target.closest('[data-go]');
        if (go) Dash.go(go.dataset.go, go.dataset.open ? { open: go.dataset.open } : undefined);
      });
    },

    render(d, el) {
      const it = d.integrations.palendev, body = el.querySelector('[data-k="body"]');
      if (!it?.data) {
        body.innerHTML = setup(it, {
          title: 'palen.dev', what: 'Noticias al día, newsletter y apps de palen.dev.',
          steps: ['En <code>config.json → palendev</code>: <code>url</code> (IP de la VM palen) y <code>host</code>.',
            'La VM debe servir <code>/rss.xml</code> (se genera al compilar la web).'],
        });
        return;
      }
      const p = it.data, now = Date.now() / 1000, stale = Dash.palenStale(d);
      const cms = p.cms, apps = (d.checks || []).filter(c => c.group === 'palen.dev');
      const feedPosts = p.blog_posts?.length
        ? [...(p.posts || []).filter(x => x.type !== 'blog').slice(0, 4), ...p.blog_posts].slice(0, 6)
        : p.posts || [];
      const newsState = !p.last_news ? 'warn' : stale ? 'warn' : 'ok';
      const sub = cms?.suscriptores || {}, cola = cms?.cola || {}, camp = cms?.ultima_campana;
      const newsletterSubs = cms?.listas?.newsletter || sub;
      const campTs = camp?.enviada ? Date.parse(camp.enviada) / 1000 : null;

      const newsletter = cms ? `
          <div class="pd-stats">
            <div><span class="label">Contactos confirmados</span><b>${number(sub.confirmado || 0)}</b><small>${number(sub.pendiente || 0)} pendientes · Newsletter: ${number(newsletterSubs.confirmado || 0)} confirmados / ${number(newsletterSubs.pendiente || 0)} pendientes</small></div>
            <div><span class="label">Borradores</span><b class="${cms.noticias?.borradores ? 't-warn' : ''}">${number(cms.noticias?.borradores || 0)}</b><small>por revisar en el CMS</small></div>
          </div>
          <div class="pd-line"><span>Última campaña</span><b>${camp ? esc(camp.asunto) : 'Ninguna'}</b>
            <small>${camp ? (camp.estado === 'enviada' && campTs ? `enviada ${ago(campTs)} · ${number(camp.destinatarios || 0)} correos` : esc(camp.estado)) : '—'}</small></div>
          <div class="pd-line"><span>Cola de correo</span>
            <b class="${cola.fallido ? 't-error' : ''}">${number(cola.pendiente || 0)} pendientes · ${number(cola.fallido || 0)} fallidos</b>
            <small>${cms.correo_activo ? 'SMTP activo' : '<span class="t-warn">SMTP sin configurar: los correos esperan en cola</span>'}</small></div>`
        : `<div class="note">${esc(p.cms_error || 'Sin datos del CMS')}</div>
          <p class="sub" style="white-space:normal">El panel ya tiene su token. Para activar newsletter y borradores, configura el mismo valor como <code>PANEL_TOKEN</code> en <code>/opt/palen-dev/.env</code> y reinicia el servicio <code>news-cms</code>.</p>`;

      body.innerHTML = `<div class="pd">
        <section class="card pd-hero">
          <div class="pd-brand">${mark}<img class="wordmark" src="img/palendev-wordmark-light.png" alt="palen.dev"></div>
          <div class="pd-state ${newsState}">
            <span class="label">Noticias</span>
            <h2>${!p.last_news ? 'Sin noticias' : stale ? 'Atrasadas' : 'Al día'}</h2>
            <p>Última ${p.last_news ? ago(p.last_news) : '—'}${stale ? ` · más de ${p.stale_hours} h` : ''}</p>
          </div>
          <div class="mini">
            <div><span>En RSS</span><b>${p.count}</b></div>
            <div><span>Hoy</span><b>${cms?.noticias?.hoy ?? p.posts.filter(x => x.ts && now - x.ts < 86400).length}</b></div>
            <div><span>Blog</span><b>${p.blog_posts?.length ?? (p.last_blog ? ago(p.last_blog).replace('hace ', '') : '—')}</b></div>
          </div>
        </section>
        <section class="card pd-posts">
          <div class="card-head"><h2>Noticias y blog</h2><span class="label">RSS · blog local</span></div>
          <div class="pd-list scroll">${feedPosts.map(x => `
            <div class="pd-post"><span class="tag ${x.type === 'blog' ? 'brand' : ''}">${x.type === 'blog' ? 'Blog' : esc(x.category || 'Noticia')}</span>
              <b>${esc(x.title)}</b><small>${x.ts ? ago(x.ts) : ''}</small></div>`).join('') || '<div class="empty">El RSS está vacío</div>'}</div>
        </section>
        <div class="pd-side">
          <section class="card pd-news"><div class="card-head"><h2>Newsletter</h2><span class="label">CMS · actualizado ${ago(it.updated_at)}</span></div>${newsletter}</section>
          <section class="card pd-apps"><div class="card-head"><h2>Apps</h2><span class="label">grupo palen.dev</span></div>
            <div class="pd-app-grid">${apps.map(c => {
              const destination = ({ page: 'paginas', api: 'apis', server: 'proxmox', net: 'red' })[c.kind] || 'paginas';
              const openable = c.kind === 'page' || c.kind === 'api';
              return `<button class="pd-app" data-go="${destination}" ${openable ? `data-open="${esc(c.id)}"` : ''} type="button">
              <i class="dot ${checkLevel(c.status)}"></i><b>${esc(c.name)}</b><small>${c.latency != null ? c.latency + ' ms' : Dash.util.checkText(c.status)}</small></button>`;
            }).join('')}</div>
          </section>
        </div>
      </div>`;
    },
  });
})();
