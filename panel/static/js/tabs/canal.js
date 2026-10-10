/* Pestaña Redes (antes Canal): YouTube de JordanTechRD y las cuentas de config "social.accounts"
   (Instagram de palen.dev, JMTS y JM Fideliza; TikTok de palen.dev). Por cuenta: seguidores,
   comentarios nuevos y mensajes directos cuando su API está conectada; si no, «Sin conectar» y qué falta.
   El logo de YouTube lo sirve el propio panel (/api/youtube/avatar): la pantalla no carga nada de Internet. */
(function () {
  'use strict';
  const { esc, ago, compact, number } = Dash.util;
  const OWNER = 'redes';

  // Logos de cada red (trazos simples, sin cargar nada de fuera).
  const LOGO = {
    youtube: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M21.6 7.2a2.8 2.8 0 0 0-2-2C17.8 4.7 12 4.7 12 4.7s-5.8 0-7.6.5a2.8 2.8 0 0 0-2 2A29 29 0 0 0 2 12a29 29 0 0 0 .4 4.8 2.8 2.8 0 0 0 2 2c1.8.5 7.6.5 7.6.5s5.8 0 7.6-.5a2.8 2.8 0 0 0 2-2A29 29 0 0 0 22 12a29 29 0 0 0-.4-4.8ZM10 15.5v-7l6 3.5-6 3.5Z"/></svg>',
    instagram: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4.2"/><circle cx="17.5" cy="6.5" r="1" fill="currentColor" stroke="none"/></svg>',
    x: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M17.8 3h3.1l-6.8 7.8 8 10.2h-6.3l-4.9-6.4L5.3 21H2.2l7.3-8.3L1.9 3h6.4l4.4 5.9L17.8 3Zm-1.1 16.2h1.7L7.4 4.7H5.6l11.1 14.5Z"/></svg>',
    tiktok: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M16.6 2h-3.4v13.4a2.9 2.9 0 1 1-2.1-2.8V9.1a6.3 6.3 0 1 0 5.5 6.3V8.7a7.9 7.9 0 0 0 4.4 1.4V6.7a4.5 4.5 0 0 1-4.4-4.7Z"/></svg>',
    facebook: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M14 8.5V6.8c0-.8.2-1.3 1.4-1.3H17V2.2a21 21 0 0 0-2.4-.1c-2.4 0-4 1.4-4 4.1v2.3H8V12h2.6v10H14V12h2.7l.4-3.5H14Z"/></svg>',
  };
  const mail = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/></svg>';
  const bubble = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z"/></svg>';
  const count = n => n == null ? '—' : compact(n);
  // Rojo solo para lo que pide atención (comentarios y mensajes nuevos), nunca para métricas.
  const chip = (icon, n, label, alert = true) => `<span class="sn-chip ${alert && n > 0 ? 'hot' : ''}">${icon}<b>${n == null ? '—' : alert ? number(n) : compact(n)}</b>${label}</span>`;

  function youtubeCard(it) {
    const y = it?.data;
    if (!y) return `<button class="card sn-yt off" type="button" data-sn="youtube"><div class="yt-channel"><span class="yt-avatar yt-avatar-initial">J</span>
      <div><b>JordanTechRD</b><small>YouTube · ${esc(it?.error || 'Sin conectar')}</small></div></div></button>`;
    return `<button class="card sn-yt" type="button" data-sn="youtube">
      <div class="yt-channel">
        ${y.avatar ? `<img class="yt-avatar" src="${esc(y.avatar)}" alt="">` : `<span class="yt-avatar yt-avatar-initial">${esc((y.title || 'J').slice(0, 1))}</span>`}
        <div><b>${esc(y.title || 'JordanTechRD')}</b><small>${esc(y.handle || '@JordanTechRD')} · ${number(y.videos || 0)} vídeos</small></div>
      </div>
      <div class="yt-subs"><span class="big">${number(y.subscribers)}</span><span class="yt-subs-label">suscriptores</span></div>
      <div class="yt-subscribe" aria-label="Suscríbete">${LOGO.youtube}<b>Suscríbete</b></div>
      <div class="sn-chips">${chip(bubble, y.new_comments, 'comentarios hoy')}${chip('<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg>', y.views, 'vistas', false)}</div>
    </button>`;
  }

  function accountCard(a) {
    return `<button class="card sn-card ${a.network} ${a.connected ? '' : 'off'}" type="button" data-sn="${esc(a.id)}">
      <div class="sn-head"><i class="sn-logo ${a.network}">${LOGO[a.network] || ''}</i>
        <div><b>${esc(a.name)}</b><small>${esc(a.network_name)} · ${esc(a.handle)}</small></div>
        <span class="sn-state ${a.connected ? 'ok' : ''}"><i class="dot ${a.connected ? 'ok' : ''}"></i>${a.connected ? 'Conectada' : a.pending ? 'Por crear' : 'Sin conectar'}</span></div>
      <div class="sn-followers"><span class="big">${count(a.followers)}</span><span>seguidores</span></div>
      ${a.connected ? `<div class="sn-chips">${chip(bubble, a.new_comments, a.network === 'tiktok' ? 'comentarios' : 'comentarios 24 h', a.network !== 'tiktok')}${a.network === 'tiktok' ? '' : (a.new_messages == null ? `<span class="sn-chip">${mail}sin acceso a DM</span>` : chip(mail, a.new_messages, 'mensajes'))}</div>${a.note ? `<small class="sn-why">${esc(a.note)}</small>` : ''}`
        : `<small class="sn-why">${esc(a.error || 'Falta conectar la API')}</small>`}
    </button>`;
  }

  function inbox(accounts, y) {
    const live = accounts.filter(a => a.connected);
    const sum = k => live.reduce((t, a) => t + (Number(a[k]) || 0), 0);
    const comments = sum('new_comments') + (Number(y?.new_comments) || 0);
    const followers = sum('followers') + (Number(y?.subscribers) || 0);
    const nets = [...(y ? ['youtube'] : []), ...live.map(a => a.network)].filter((n, i, all) => all.indexOf(n) === i);
    const logos = nets.map(n => `<i class="sn-logo ${n}">${LOGO[n] || ''}</i>`).join('');
    return `<div class="card sn-inbox ${accounts.length % 3 === 1 ? 'wide' : ''}">
      <div class="sn-inbox-top"><span class="label">Bandeja · todas las redes</span>${logos ? `<div class="sn-inbox-nets">${logos}</div>` : ''}</div>
      <div class="sn-inbox-row ${comments ? 'hot' : ''}">${bubble}<b>${number(comments)}</b><span>comentarios</span></div>
      <div class="sn-inbox-row ${sum('new_messages') ? 'hot' : ''}">${mail}<b>${number(sum('new_messages'))}</b><span>mensajes directos</span></div>
      <small>${number(followers)} seguidores en total · ${live.length + (y ? 1 : 0)}/${accounts.filter(a => !a.pending).length + 1} redes conectadas</small>
    </div>`;
  }

  function sheet(d, id) {
    if (id === 'youtube') {
      const y = d.integrations.youtube?.data;
      if (!y) return '';
      return `<div class="label">YouTube · ${esc(y.handle || '')}</div><h2>${esc(y.title || 'JordanTechRD')}</h2>
        <div class="sn-sheet-grid"><div><span class="label">Comentarios recientes</span>${(y.comments || []).map(c => `
          <div class="row"><div class="row-main"><b>${esc(c.author || '')}</b><small>${esc(c.text || '')}</small></div><span class="row-end">${c.published_at ? ago(c.published_at) : ''}</span></div>`).join('') || '<div class="empty">Sin comentarios</div>'}</div>
        <div><span class="label">Vídeos recientes</span>${(y.latest || []).map(v => `
          <div class="row"><div class="row-main"><b>${esc(v.title)}</b><small>${ago(v.published_at)} · ${compact(v.views)} vistas · ♥ ${compact(v.likes)} · 💬 ${compact(v.comments)}</small></div></div>`).join('') || '<div class="empty">Sin vídeos</div>'}</div></div>
        <div class="actions"><button class="btn" data-act="close" type="button">Cerrar</button></div>`;
    }
    const a = (d.integrations.social?.data?.accounts || []).find(x => x.id === id);
    if (!a) return '';
    return `<div class="label">${esc(a.network_name)} · ${esc(a.handle)}</div><h2>${esc(a.name)}</h2>
      ${a.connected ? `<div class="sheet-grid"><div><span class="label">Seguidores</span><b>${count(a.followers)}</b></div>
        <div><span class="label">Comentarios nuevos</span><b>${count(a.new_comments)}</b></div>
        <div><span class="label">Mensajes directos</span><b>${count(a.new_messages)}</b></div>
        <div><span class="label">Actualizado</span><b>${a.updated_at ? ago(a.updated_at) : '—'}</b></div></div>`
        : `<div class="note">${esc(a.error || 'Sin conectar')}</div>`}
      <div class="actions"><button class="btn" data-act="close" type="button">Cerrar</button></div>`;
  }

  Dash.registerTab({
    id: 'canal', label: 'Redes', icon: Dash.icons.users || Dash.icons.play, order: 60, title: 'Redes sociales',

    mount(el) {
      el.innerHTML = '<div class="sn" data-k="body"></div>';
      el.addEventListener('click', e => {
        const card = e.target.closest('[data-sn]');
        const html = card && Dash.data && sheet(Dash.data, card.dataset.sn);
        if (html) Dash.sheet.open(html, OWNER);
      });
      document.getElementById('sheet-body').addEventListener('click', e => {
        if (Dash.sheet.owner === OWNER && e.target.closest('[data-act="close"]')) Dash.sheet.close();
      });
    },

    render(d, el) {
      const yt = d.integrations.youtube, accounts = d.integrations.social?.data?.accounts || [];
      el.querySelector('[data-k="body"]').innerHTML = `${youtubeCard(yt)}
        <div class="sn-grid">${accounts.map(accountCard).join('')}${inbox(accounts, yt?.data)}</div>`;
    },
  });
})();
