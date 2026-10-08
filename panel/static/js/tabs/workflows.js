/* Pestaña Workflows: último run de cada workflow de GitHub Actions por repositorio. */
(function () {
  'use strict';
  const { esc, ago, duration, toEpoch, runLevel, runText, setup } = Dash.util;
  let filter = 'all';
  let openRef = null;
  const OWNER = 'workflows';

  const flatten = d => (d.integrations.github?.data?.repos || []).flatMap(r =>
    r.access ? r.workflows.map(w => ({ ...w, repo: r.repo, ref: `${r.repo}#${w.id}` })) : [{ repo: r.repo, ref: r.repo, denied: r.error }]);

  function detail(w) {
    const lvl = runLevel(w);
    const took = w.status === 'completed' ? duration(toEpoch(w.updated_at) - toEpoch(w.started_at)) : duration(Date.now() / 1000 - toEpoch(w.started_at));
    return `<div class="label">${esc(w.repo)}</div>
      <h2><i class="dot ${lvl}"></i>${esc(w.name)}</h2>
      <div class="sub">${esc(w.title || '')}</div>
      <div class="sheet-grid">
        <div><span class="label">Resultado</span><b class="t-${lvl}">${esc(runText(w))}</b></div>
        <div><span class="label">Rama</span><b>${esc(w.branch || '—')}</b></div>
        <div><span class="label">Run</span><b>#${w.number}</b></div>
        <div><span class="label">Duración</span><b>${took}</b></div>
      </div>
      <div class="kv"><span>Disparado por</span><b>${esc(w.event)}${w.actor ? ' · ' + esc(w.actor) : ''}</b></div>
      <div class="kv"><span>Empezó</span><b>${ago(w.started_at)}</b></div>
      <div class="kv"><span>Actualizado</span><b>${ago(w.updated_at)}</b></div>
      <div class="actions" style="margin-top:12px"><button class="btn primary" data-action="check" type="button">${Dash.icons.refresh} Consultar ahora</button>
        <button class="btn" data-action="close" type="button">Cerrar</button></div>`;
  }

  Dash.registerTab({
    id: 'workflows', label: 'Workflows', icon: Dash.icons.workflow, order: 40, title: 'GitHub Actions',
    visibleWhen: d => !!d.integrations?.github?.enabled,

    badge(d) {
      const list = flatten(d);
      const bad = list.filter(w => !w.denied && runLevel(w) === 'error').length;
      return bad ? { n: bad, level: 'error' } : null;
    },

    mount(el) {
      el.innerHTML = '<div data-k="body" style="height:100%"></div>';
      el.addEventListener('click', e => {
        const chip = e.target.closest('[data-filter]');
        if (chip) { filter = chip.dataset.filter; return this.render(Dash.data, el); }
        const row = e.target.closest('[data-ref]');
        if (row) this.openDetail(row.dataset.ref);
      });
      document.getElementById('sheet-body').addEventListener('click', e => {
        if (Dash.sheet.owner !== OWNER) return;
        const a = e.target.closest('[data-action]');
        if (a?.dataset.action === 'close') Dash.sheet.close();
        if (a?.dataset.action === 'check') { Dash.emit('check'); a.disabled = true; a.textContent = 'Consultando…'; }
      });
      Dash.on('sheet-closed', () => { openRef = null; });
    },

    onShow(el, params) { if (params?.open) this.openDetail(params.open); },

    openDetail(ref) {
      const w = Dash.data && flatten(Dash.data).find(x => x.ref === ref && !x.denied);
      if (!w) return;
      openRef = ref;
      Dash.sheet.open(detail(w), OWNER);
    },

    render(d, el) {
      const gh = d.integrations.github;
      const body = el.querySelector('[data-k="body"]');
      if (!gh?.data) {
        body.innerHTML = setup(gh, {
          title: 'GitHub Actions', what: 'Último resultado de cada workflow de tus repositorios: despliegues, tests y builds.',
          steps: ['GitHub → Settings → Developer settings → <b>Fine-grained tokens</b> → Generate.',
            'Repository access: solo los repos del panel. Permisos: <code>Actions: Read-only</code> y <code>Metadata: Read-only</code>.',
            'En el LXC: <code>GITHUB_TOKEN=…</code> en <code>/etc/homelab-panel/secrets.env</code>.',
            'Lista los repos en <code>config.json → github.repos</code> y reinicia: <code>systemctl restart homelab-panel</code>.'],
        });
        return;
      }
      const list = flatten(d);
      const repos = [...new Set(list.map(w => w.repo))];
      const fails = list.filter(w => !w.denied && runLevel(w) === 'error').length;
      const running = list.filter(w => !w.denied && runLevel(w) === 'run').length;
      if (!['all', 'fail', 'run'].includes(filter) && !repos.includes(filter)) filter = 'all';
      const chip = (id, label, n, cls = '') => `<button class="chip ${cls}" data-filter="${esc(id)}" aria-pressed="${filter === id}" type="button">${esc(label)} <b>${n}</b></button>`;
      const shown = list.filter(w => filter === 'all' || (filter === 'fail' ? !w.denied && runLevel(w) === 'error' : filter === 'run' ? !w.denied && runLevel(w) === 'run' : w.repo === filter));
      const rank = { error: 0, run: 1, warn: 2, ok: 3 };
      shown.sort((a, b) => (a.denied ? -1 : rank[runLevel(a)]) - (b.denied ? -1 : rank[runLevel(b)]) || toEpoch(b.updated_at) - toEpoch(a.updated_at));
      body.innerHTML = `<div class="stack">
        <div class="chips">${chip('all', 'Todos', list.length)}${chip('fail', 'Fallidos', fails, fails ? 'alert' : '')}${chip('run', 'En curso', running)}
          ${repos.map(r => chip(r, r.split('/')[1], list.filter(w => w.repo === r).length)).join('')}</div>
        <div class="grid2 scroll">${shown.map(w => w.denied ? `
          <div class="row"><i class="dot warn"></i><div class="row-main"><b>${esc(w.repo.split('/')[1])}</b><small>${esc(w.repo)}</small></div>
            <span class="row-end t-warn">${esc(w.denied)}</span></div>` : `
          <button class="row" data-ref="${esc(w.ref)}" type="button"><i class="dot ${runLevel(w)}"></i>
            <div class="row-main"><b>${esc(w.name)}</b><small>${esc(w.repo.split('/')[1])} · ${esc(w.branch || '')} · #${w.number}</small></div>
            <span class="row-end"><span class="t-${runLevel(w)}">${esc(runText(w))}</span><br>${ago(w.updated_at)}</span></button>`).join('')
          || '<div class="empty" style="grid-column:1/-1">Sin workflows que mostrar</div>'}</div></div>`;
      if (openRef) {
        const w = list.find(x => x.ref === openRef && !x.denied);
        if (w) Dash.sheet.update(detail(w), OWNER);
      }
    },
  });
})();
