/* Yayen: el asistente del Inicio.
   - En la tarjeta de estado: personaje con dos hojas y su globo, con la cara y el mensaje según Dash.overall().
   - Un toque: abre sus opciones en órbita y responde EN LOCAL con los datos de /api/status, en una nube
     blanca de pensamiento y en voz alta (voz del navegador o la voz propia del servidor).
   - «Charlar» (T-91): conversación relajada solo con voz y toques: Yayen escucha, contesta en voz alta, propone
     ideas para tocar y vuelve a escuchar solo, como una llamada. Sin teclado.
   - Mantener pulsado: hablarle a Yayen. Contesta el modelo que haya detrás (T-88) con el estado del homelab y
     elige el gesto. En pantalla y en voz nunca se nombra ese servicio: Yayen es el agente del homelab (T-90).
   - Modo ligero automático en equipos con poca RAM o pocos núcleos (la mini PC): Yayen sigue vivo a 12 fps,
     sin desenfoques ni partículas de ambiente, y se apagan las demás animaciones continuas del panel.
   No guarda nada en el servidor; la preferencia de voz vive en este navegador. */
(function () {
  'use strict';
  const { esc, ago } = Dash.util;
  const I = Dash.icons;
  const HOLD_MS = 450;
  const store = {
    get(k, def) { try { const v = localStorage.getItem(k); return v == null ? def : JSON.parse(v); } catch (_) { return def; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) { /* sin almacenamiento: solo esta sesión */ } },
  };
  const S = { menu: false, agente: false, temp: null, rest: false, line: 0, voice: store.get('yayen.voz', true), target: null };
  /* Modo ligero: apaga todo lo que se mueve sin parar. En la mini PC (Atom de 4 núcleos) el renderizador
     se comía dos núcleos solo animando. Se detecta por hardware, pero manda lo que diga la URL:
     ?ligero=1 lo fuerza y ?ligero=0 lo quita, y la decisión se recuerda en esa pantalla. */
  const porHardware = (navigator.deviceMemory && navigator.deviceMemory <= 2) || (navigator.hardwareConcurrency || 4) <= 2;
  const pedido = new URLSearchParams(location.search).get('ligero');
  if (pedido != null) store.set('yayen.ligero', pedido !== '0' && pedido !== 'no');
  const lite = store.get('yayen.ligero', !!porHardware);
  document.body.classList.toggle('yy-lite', !!lite);

  /* El personaje vivo viene de palendev/yayen; la instancia gráfica no controla el menú ni el audio. */
  const catalogoVivo = window.YayenVivo?.catalogo();
  const avatares = [];
  const gestosValidos = new Set((catalogoVivo?.gestos || []).map(x => x.id));
  const accionesValidas = new Set((catalogoVivo?.acciones || []).map(x => x.id));
  const estadosVivos = catalogoVivo?.estados || {};
  let actividadViva = null, actividadTimer = null, hablando = false, pantallaActiva = 'inicio';
  let gestoAmbiental = null, timerAmbiental = null;

  // slot: 'hero' (Inicio), 'overlay' (menú) o el id de la pestaña donde vive (p. ej. 'workflows').
  function crearAvatar(el, slot) {
    if (!window.YayenVivo || !el) return null;
    // Siempre vivo, también en la mini PC: allí va en modo ligero (30 fps, sin desenfoques ni motas), pero respira,
    // parpadea, mira alrededor y hace sus gestos. Solo se pausa cuando no está a la vista.
    const api = YayenVivo.crear(el, { vida: true, seguir: true, majestuoso: !lite, ligero: lite, fps: 30, interactivo: false, logo: true, encuadre: 'cerca' });
    const avatar = { el, slot, api, key: '' };
    avatares.push(avatar);
    syncAvatarVisibility();
    return avatar;
  }
  function syncAvatarVisibility() {
    avatares.forEach(a => a.api.activo(a.slot === 'overlay' ? !!S.menu
      : !S.menu && pantallaActiva === (a.slot === 'hero' ? 'inicio' : a.slot)));
  }
  function estadoVisual(m) {
    if (actividadViva) return actividadViva;
    if (S.lector === 'buscando') return { gesto: 'curioso', accion: 'buscando' };
    if (S.lector === 'leyendo') return { gesto: 'contento', accion: 'leyendo' };
    if (S.lector === 'fin') return { gesto: 'alegre' };
    if (S.charla === 'oyendo') return { gesto: 'escucha' };
    if (S.charla === 'pensando') return { gesto: 'piensa' };
    if (S.charla && hablando) return { gesto: S.gestoRespuesta || 'contento', accion: 'hablando' };
    if (S.charla && S.gestoRespuesta) return { gesto: S.gestoRespuesta };
    if (hablando) return { gesto: 'contento', accion: 'hablando' };
    if (Dash.data?.summary?.checking) return { accion: 'buscando' };
    if (S.temp === 'think') return { gesto: 'piensa' };
    if (S.temp === 'listen') return { gesto: 'escucha' };
    if (S.temp === 'happy') return { gesto: S.gestoRespuesta || 'alegre' };
    if (S.temp === 'error') return { gesto: 'enfadado' };
    if (Dash.settings.recording) return { gesto: 'cool', accion: 'grabando' };
    if (m.sleeping) return { gesto: 'dormido' };
    if (m.o?.level === 'error') return { gesto: 'enfadado' };
    if (m.o?.level === 'warn') return { gesto: 'preocupado' };
    if (gestoAmbiental) return { gesto: gestoAmbiental };
    return { gesto: 'contento' };
  }
  function aplicarEstadoVisual(m) {
    const state = estadoVisual(m), opts = state.opciones || {};
    const key = JSON.stringify([state.gesto || 'neutral', state.accion || '', opts.items || []]);
    avatares.forEach(a => {
      if (a.key === key) return;
      a.el.dataset.gesto = state.gesto || 'neutral';
      a.api.accion(state.accion || null, opts);
      a.api.gesto(state.gesto || 'neutral');
      a.key = key;
    });
  }
  function hablarConPersonaje(on) {
    hablando = !!on;
    avatares.forEach(a => a.api.hablar(hablando));
    if (hero) paint();
  }
  function estadoExterno(id, opciones = {}) {
    clearTimeout(actividadTimer);
    if (id == null || id === 'normal') actividadViva = null;
    else if (gestosValidos.has(id)) actividadViva = { gesto: id };
    else if (accionesValidas.has(id)) actividadViva = { accion: id, opciones: opciones.opciones || opciones };
    else if (estadosVivos[id]) actividadViva = { ...estadosVivos[id], opciones: opciones.opciones || {} };
    else return false;
    if (actividadViva && opciones.duracionMs > 0) {
      actividadTimer = setTimeout(() => { actividadViva = null; paint(); }, Math.min(120000, opciones.duracionMs));
    }
    paint();
    return true;
  }

  /* ---------- datos → qué dice ---------- */
  function isNight() {
    const h = new Date().getHours(), { nightFrom: a, nightTo: b } = Dash.settings;
    return a > b ? h >= a || h < b : h >= a && h < b;
  }
  const greet = () => { const h = new Date().getHours(); return h < 12 ? 'Buenos días' : h < 19 ? 'Buenas tardes' : 'Buenas noches'; };
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const pct = (a, b) => b ? Math.round(a / b * 100) : 0;

  function mood(d) {
    const o = Dash.overall(d);
    const sleeping = S.rest || (o.level === 'ok' && Dash.settings.nightDim && isNight());
    const face = S.temp || (Dash.settings.recording ? 'cool' : o.level === 'error' ? 'error' : o.level === 'warn' ? 'warn' : sleeping ? 'sleep' : 'ok');
    const badge = o.level === 'error' ? ['error', '!'] : o.level === 'warn' ? ['warn', '!'] : sleeping ? ['night', 'z'] : ['ok', '✓'];
    return { o, face, badge, sleeping };
  }

  /* Habla como una persona, no como un informe: frases cortas, variadas y con lo importante primero. */
  const pick = list => list[Math.floor(Math.random() * list.length)];
  const lower = s => String(s || '').charAt(0).toLowerCase() + String(s || '').slice(1);
  // `frase` la traen los avisos que no encajan en «X está …» (p. ej. negocio): «tienes 1 devolución por aprobar».
  const issueText = x => x.frase || `${x.name} está ${lower(x.end || x.text || 'con problemas')}`;
  const pesosDichos = c => `${new Intl.NumberFormat('es-DO', { maximumFractionDigits: 0 }).format((c || 0) / 100)} pesos`;
  const nodesOf = d => (d.integrations.proxmox?.data?.nodes || []).filter(n => n.status === 'online' && n.maxmem);
  const busiest = d => nodesOf(d).sort((a, b) => b.mem / b.maxmem - a.mem / a.maxmem)[0];

  function okLines(d) {
    const lines = [`${greet()}, Jordan. Todo tranquilo por aquí.`];
    const pages = d.checks.filter(c => c.kind === 'page'), apis = d.checks.filter(c => c.kind === 'api');
    if (pages.length) lines.push(`Las ${pages.length} páginas están arriba${apis.length ? ' y las APIs responden' : ''}. Todo en orden.`);
    const tareas = (d.pendientes || []).filter(x => !x.hecho);
    if (tareas.length) lines.push(`Tienes ${plural(tareas.length, 'pendiente', 'pendientes')} del homelab${tareas.some(x => x.prioridad === 'alta') ? ', y alguno es importante' : ''}.`);
    const ng = d.integrations.negocio?.data;
    if (ng?.ventas?.hoy?.facturas) lines.push(`Hoy llevas ${pesosDichos(ng.ventas.hoy.total)} en ${plural(ng.ventas.hoy.facturas, 'factura', 'facturas')}.`);
    if (ng?.reparaciones?.listas) lines.push(`${plural(ng.reparaciones.listas, 'reparación está lista', 'reparaciones están listas')} para entregar.`);
    const yt = d.integrations.youtube?.data;
    if (yt?.subscribers != null) lines.push(`JordanTechRD ya va por ${Dash.util.number(yt.subscribers)} suscriptores. ¡Vamos bien!`);
    const p = d.integrations.palendev?.data;
    if (p?.last_news) lines.push(`palen.dev publicó ${ago(p.last_news)}. Las noticias van al día.`);
    const top = busiest(d);
    if (top) lines.push(`${top.node} anda al ${pct(top.mem, top.maxmem)} % de RAM. Le estoy echando un ojo.`);
    if (!Dash.settings.recording) lines.push('¿Vas a grabar? Tócame y escondo las IPs.');
    return lines;
  }

  function heroText(d, m) {
    if (Dash.settings.recording) return ['Grabando', 'Tengo las gafas puestas: no se ve ni una IP.'];
    const first = m.o.list[0];
    if (m.o.level !== 'ok') return [m.o.errors ? `Ojo, ${plural(m.o.errors, 'problema', 'problemas')}` : plural(m.o.warns, 'aviso', 'avisos'),
      `${issueText(first)}. Toca aquí y te llevo.`];
    if (m.sleeping) return ['Descansando', 'Ya es tarde. Bajé el brillo, pero sigo pendiente.'];
    const lines = okLines(d);
    return ['Todo en orden', lines[S.line % lines.length]];
  }

  /* ---------- respuestas de las opciones (solo datos locales) ---------- */
  const answer = {
    // «¿Qué hay de nuevo?»: primero lo que falla; si no hay nada, «todo bien» y lo más interesante del día.
    what(d) {
      const o = Dash.overall(d), first = o.list[0];
      if (first) {
        const more = o.list.length > 1 ? ` Y hay ${plural(o.list.length - 1, 'cosa más', 'cosas más')} en la lista.` : ' Lo demás va bien.';
        const otras = o.list.length > 1 ? pick([' Hay alguna cosa más, pero esa es la gorda.', ' Y queda algo más por mirar.']) : ' Lo demás está tranquilo.';
        return { t: o.errors ? 'Ojo con esto' : 'Un aviso', p: `Mira, Jordan: ${issueText(first)}.${more} Toca la nube y te llevo.`,
          voz: pick([`Oye, Jordan, ${issueText(first)}.${otras}`, `Tenemos un tema: ${issueText(first)}.${otras}`,
            `Mira, ${issueText(first)}.${otras} Tócame y te llevo.`]),
          go: first.go, face: first.level === 'error' ? 'error' : 'warn' };
      }
      const news = [];
      const importantes = (d.pendientes || []).filter(x => !x.hecho && x.prioridad === 'alta');
      if (importantes.length) news.push(`En pendientes tienes ${importantes.length === 1 ? `«${importantes[0].texto}» como importante` : `${importantes.length} cosas importantes`}.`);
      const ng = d.integrations.negocio?.data;
      if (ng?.ventas?.hoy?.facturas) news.push(`Hoy van ${pesosDichos(ng.ventas.hoy.total)} en ventas.`);
      if (ng?.reparaciones?.listas) news.push(`Tienes ${plural(ng.reparaciones.listas, 'reparación lista', 'reparaciones listas')} para entregar.`);
      const yt = d.integrations.youtube?.data;
      if (yt?.new_comments) news.push(`Tienes ${plural(yt.new_comments, 'comentario nuevo', 'comentarios nuevos')} en YouTube.`);
      const back = d.events.find(e => e.level === 'ok' && Date.now() / 1000 - e.ts < 3 * 3600);
      if (back) news.push(`${back.service} tuvo un tropiezo hace un rato, pero ya volvió.`);
      const p = d.integrations.palendev?.data;
      if (p?.last_news) news.push(`La última noticia de palen.dev salió ${ago(p.last_news)}.`);
      const bk = d.integrations.proxmox?.data?.latest_backup;
      if (bk?.status === 'OK') news.push(`La última copia terminó bien, ${ago(bk.starttime)}.`);
      const open = pick(['Todo está bien, Jordan. Todo en orden.', 'Todo tranquilo, Jordan. Nada que reportar.', 'Todo bien por aquí, Jordan. Todo en orden.']);
      const charla = pick(['Todo bien, Jordan, de verdad. No tienes nada de qué preocuparte.',
        'Tranquilo, que está todo en orden. No ha pasado nada.',
        'Nada nuevo, Jordan. Todo sigue funcionando como debe.']);
      return { t: pick(['¡Todo bien!', 'Nada grave', 'Tranquilo']), p: [open, ...news.slice(0, 2)].join(' '),
        voz: [charla, news[0]].filter(Boolean).join(' '), face: 'happy' };
    },
    srv(d) {
      const pve = d.integrations.proxmox?.data;
      if (!pve) return { t: 'Servidores', p: `Ahora mismo no llego a Proxmox: ${lower(d.integrations.proxmox?.error || 'no está configurado')}.`, face: 'warn' };
      const down = pve.nodes.filter(n => n.status !== 'online'), top = busiest(d);
      const on = pve.guests.filter(g => g.status === 'running').length, off = pve.guests.length - on;
      const parts = [down.length ? `Ojo: ${down.map(n => n.node).join(' y ')} no responde.` : pick(['Los servidores van bien.', 'Los nodos están tranquilos.'])];
      if (top) parts.push(pct(top.mem, top.maxmem) >= 85 ? `${top.node} anda alto de memoria, al ${pct(top.mem, top.maxmem)} %; lo vigilo.` : `El más cargado es ${top.node}, con ${pct(top.mem, top.maxmem)} % de RAM.`);
      parts.push(off ? `Tienes ${on} máquinas encendidas y ${off} apagadas.` : `Las ${on} máquinas están encendidas.`);
      const carga = top && pct(top.mem, top.maxmem) >= 85
        ? pick([`${top.node} va cargadito de memoria, pero lo tengo vigilado.`, `${top.node} anda justo de memoria; no lo pierdo de vista.`])
        : pick(['Van sobrados de memoria.', 'Andan holgados, sin apreturas.']);
      const voz = down.length
        ? `Ojo, que ${down.map(n => n.node).join(' y ')} no me responde. Lo demás sigue en pie.`
        : pick([`Todo encendido y tranquilo. ${carga}`, `Los servidores van bien, Jordan. ${carga}`,
          `Sin novedad por ahí. ${carga}`]);
      return { t: 'Servidores', p: parts.join(' ') + ' Toca la nube y te llevo.', voz,
        go: ['proxmox'], face: down.length ? 'error' : null };
    },
    redes(d) {
      const yt = d.integrations.youtube?.data, acc = d.integrations.social?.data?.accounts || [];
      const parts = [];
      if (yt) parts.push(`En YouTube vas por ${Dash.util.number(yt.subscribers)} suscriptores${yt.new_comments ? ` y hoy te dejaron ${plural(yt.new_comments, 'comentario', 'comentarios')}` : ''}.`);
      acc.filter(a => a.connected).forEach(a => parts.push(`En ${a.network_name}, ${a.handle} tiene ${Dash.util.number(a.followers)} seguidores.`));
      const off = acc.filter(a => !a.connected && !a.pending);
      if (off.length) parts.push(`${[...new Set(off.map(a => a.network_name))].join(' y ')} todavía no ${off.length > 1 ? 'están conectados' : 'está conectado'}.`);
      const subs = yt?.subscribers;
      const voz = subs != null
        ? pick([`Vas subiendo, Jordan: ya casi ${Dash.util.number(subs)} suscriptores en el canal.`,
          `El canal sigue creciendo, por ${Dash.util.number(subs)} suscriptores.`]) +
          (yt?.new_comments ? ' Y hoy te escribió gente en los comentarios.' : '')
        : 'Todavía no tengo ninguna red conectada, Jordan.';
      return { t: 'Redes', p: parts.join(' ') || 'Todavía no tengo ninguna red conectada.', voz, go: ['canal'] };
    },
    news(d) {
      const p = d.integrations.palendev?.data;
      if (!p) return { t: 'palen.dev', p: `No consigo llegar a palen.dev: ${lower(d.integrations.palendev?.error || 'no está configurado')}.`, face: 'warn', go: ['palendev'] };
      const stale = Dash.palenStale ? Dash.palenStale(d) : false, drafts = p.cms?.noticias?.borradores;
      const head = stale ? `Ojo, palen.dev va atrasada: la última noticia salió ${ago(p.last_news)}.` : `palen.dev va al día: la última noticia salió ${p.last_news ? ago(p.last_news) : 'hace poco'}.`;
      const voz = (stale
        ? pick(['Oye, palen.dev lleva tiempo sin publicar nada.', 'La web está parada, Jordan: hace rato que no sale una noticia.'])
        : pick(['palen.dev va al día, sin atrasos.', 'La web está al día; la última noticia salió hace poco.'])) +
        (drafts ? pick([' Y tienes borradores esperando, por cierto.', ' Ah, y hay borradores sin publicar.']) : '');
      return { t: 'palen.dev', p: head + (drafts ? ` Tienes ${plural(drafts, 'borrador esperando', 'borradores esperando')} en el CMS.` : ''),
        voz, face: stale ? 'warn' : null, go: ['palendev'] };
    },
    summary(d) {
      const o = Dash.overall(d);
      if (o.level === 'ok') return { t: 'Listo', p: pick(['Listo, ya revisé todo. Todo en orden, Jordan.', 'Ya está. Revisé páginas, APIs y servidores, y todo responde.']),
        voz: pick(['Listo, Jordan, ya miré todo. Está todo bien.', 'Ya revisé. Todo funcionando, puedes estar tranquilo.']), face: 'happy' };
      return { t: 'Ya revisé', p: `Ya revisé. Lo más importante: ${issueText(o.list[0])}.${o.list.length > 1 ? ` Hay ${plural(o.list.length - 1, 'cosa más', 'cosas más')}.` : ''} Toca la nube y te llevo.`,
        voz: pick([`Ya miré todo. Lo que importa: ${issueText(o.list[0])}.`, `Terminé. Lo serio es que ${issueText(o.list[0])}.`]),
        go: o.list[0].go, face: o.errors ? 'error' : 'warn' };
    },
  };

  /* ---------- voz ----------
     Primero la voz propia de Yayen («Digital», sintetizada en el servidor: POST /api/yayen/voz → audio).
     Si el servidor no la tiene instalada (503), usa la del navegador y vuelve a probar a los 5 min. */
  const synth = window.speechSynthesis;
  const talking = hablarConPersonaje;
  let speakSeq = 0, audio = null, serverVoice = true;
  function stopVoice() {
    speakSeq++;
    if (audio) { audio.pause(); audio = null; }
    if (synth) synth.cancel();
    talking(false);
  }
  function browserSpeak(text, fin) {
    if (!synth) return fin && fin(false);
    try {
      // Igual que el servidor: en voz alta «Jordan» se dice «Yordan», no con jota española.
      const dicho = text.replace(/·/g, ',').replace(/(\d+)\s*%/g, '$1 por ciento')
        .replace(/\bJordan\b/gi, 'Yordan').replace(/\bpalen\.dev\b/gi, 'palen punto dev');
      const u = new SpeechSynthesisUtterance(dicho);
      const voices = synth.getVoices();
      const v = voices.find(x => /^es[-_](DO|MX|US|419)/i.test(x.lang)) || voices.find(x => /^es/i.test(x.lang));
      if (v) u.voice = v;
      u.lang = v?.lang || 'es-ES'; u.rate = 1; u.pitch = 1.15;
      u.onstart = () => talking(true);
      u.onend = () => { talking(false); if (fin) fin(true); };
      u.onerror = () => { talking(false); if (fin) fin(false); };
      synth.speak(u);
    } catch (_) { talking(false); if (fin) fin(false); }
  }
  /* El CT tarda unos segundos en sintetizar (1 vCPU), así que el audio se guarda aquí por frase y, al
     abrir el menú, se pide por adelantado el de las opciones más usadas: al tocarlas ya está listo. */
  const VOICE_KEEP = 24;
  const voiceCache = new Map();  // frase → URL del blob (orden de inserción = antigüedad)
  function remember(text, url) {
    voiceCache.set(text, url);
    while (voiceCache.size > VOICE_KEEP) {
      const [old, oldUrl] = voiceCache.entries().next().value;
      voiceCache.delete(old); URL.revokeObjectURL(oldUrl);
    }
  }
  const voiceInflight = new Map();  // frase → promesa en curso: si ya se está pidiendo, se reusa (toque mientras se prepara)
  async function fetchVoice(text, ahead = false) {
    if (!text) return null;
    if (voiceCache.has(text)) return voiceCache.get(text);
    if (voiceInflight.has(text)) return voiceInflight.get(text);  // misma frase ya en camino: no la pidas dos veces
    const job = (async () => {
      const r = await fetch('/api/yayen/voz', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Panel': '1' },
        body: JSON.stringify(ahead ? { text, prefetch: true } : { text }),
      });
      if (r.ok) { const url = URL.createObjectURL(await r.blob()); remember(text, url); return url; }
      if (r.status === 503) { serverVoice = false; setTimeout(() => { serverVoice = true; }, 300000); }
      return r.status === 409 ? 'ocupado' : null;
    })();
    voiceInflight.set(text, job);
    try { return await job; } finally { voiceInflight.delete(text); }
  }

  /* alTerminar: se llama cuando acaba de sonar (o si no pudo sonar), nunca si otra frase la cortó. */
  async function speak(text, alTerminar) {
    if (!S.voice || !text) return alTerminar && alTerminar(false);
    // Grabando, en voz alta tampoco se dice ninguna IP ni MAC (en pantalla ya están ocultas).
    if (Dash.settings.recording) text = text.replace(/\b(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?\b/g, 'una IP').replace(/\b(?:[0-9a-f]{2}:){5}[0-9a-f]{2}\b/gi, 'una MAC');
    stopVoice();
    const my = speakSeq;
    const fin = ok => { if (my === speakSeq && alTerminar) alTerminar(ok); };
    if (serverVoice) {
      try {
        const url = await fetchVoice(text);
        if (my !== speakSeq) return;
        if (url && url !== 'ocupado') {
          audio = new Audio(url);
          audio.onplaying = () => talking(true);
          audio.onended = () => { talking(false); fin(true); };
          audio.onerror = () => { talking(false); fin(false); };
          return await audio.play();
        }
      } catch (_) { if (my !== speakSeq) return; }
    }
    browserSpeak(text, fin);
  }

  /* ---------- pre-síntesis de las opciones (T-111) ----------
     El Celeron tarda ~14 s en sintetizar una frase nueva (sin AVX), pero una ya dicha sale al instante
     (caché del servidor). Así que al abrir el menú se van preparando en segundo plano las frases de los
     botones más usados, CONGELANDO aquí la frase exacta que se dirá al tocar — porque answer[] elige una
     variante al azar en cada llamada y, si no se fija, la caché no acierta. Secuencial, para no saturar el
     motor; al tocar algo (o cerrar) se para y se le deja el motor a la frase de verdad. */
  const PRE_ORDEN = ['what', 'summary', 'srv'];
  let preSeq = 0, preDataRef = null;
  function preparVoces() {
    if (!Dash.data || !S.voice || !serverVoice) return;
    // Congela las frases POR INSTANTÁNEA DE DATOS: mientras Dash.data sea el mismo objeto (entre sondeos),
    // se reusan las mismas frases, así que reabrir el menú NO vuelve a sintetizar. Solo al llegar datos
    // nuevos se recongela (answer[] vuelve a elegir variante) y se recalienta lo que haga falta.
    if (preDataRef !== Dash.data || !S.pre) {
      preDataRef = Dash.data; S.pre = {};
      for (const id of PRE_ORDEN) { try { S.pre[id] = answer[id](Dash.data); } catch (_) {} }
    }
    const mi = ++preSeq;
    (async () => {
      for (const id of PRE_ORDEN) {
        if (mi !== preSeq) return;                         // cancelado por un toque o por cerrar el menú
        const voz = S.pre[id] && S.pre[id].voz;
        if (voz && !voiceCache.has(voz)) { try { await fetchVoice(voz, true); } catch (_) {} }  // la ya calentada no se repite
      }
    })();
  }
  function pararVoces() { preSeq++; }

  /* ---------- capa de opciones ---------- */
  const svgIcon = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  const NEWS_ICON = svgIcon('<path d="M4 5h13v14H6a2 2 0 0 1-2-2z"/><path d="M17 8h3v9a2 2 0 0 1-2 2"/><path d="M7.5 9h6M7.5 12.5h6M7.5 16h3.5"/>');
  const LECTOR_ICONS = {
    prev: svgIcon('<path d="M19 6 9 12l10 6zM5 6v12"/>'), next: svgIcon('<path d="m5 6 10 6-10 6zM19 6v12"/>'),
    pause: svgIcon('<path d="M8 5v14M16 5v14"/>'), play: svgIcon('<path d="m7 5 12 7-12 7z"/>'),
  };
  const CHARLA_ICON = svgIcon('<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/><path d="M8.5 12h.01M12 12h.01M15.5 12h.01"/>');
  const MIC_ICON = svgIcon('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>');
  const OPTS = [
    { id: 'check', label: 'Revisar todo', icon: I.refresh },
    { id: 'what', label: '¿Qué hay de nuevo?', icon: I.bell },
    { id: 'srv', label: 'Servidores', icon: I.server },
    { id: 'rec', label: 'Grabar', icon: I.eyeOff },
    { id: 'leer', label: 'Noticias', icon: NEWS_ICON },
    { id: 'news', label: 'palen.dev', icon: I.file },
    { id: 'redes', label: 'Redes', icon: I.users },
    { id: 'rest', label: 'Descansa', icon: I.moon },
  ];
  // Diseño en unidades de la pantalla del rack (1280×400) o de teléfono (560×440); se escala al tamaño real.
  const SPOTS = {
    full: { w: 1280, h: 400, cy: 190, rx: 320, ry: 150, p: [[-290, -95], [-330, 0], [-290, 95], [-118, 140], [118, 140], [290, 95], [330, 0], [290, -95]] },
    compact: { w: 560, h: 440, cy: 232, rx: 205, ry: 160, p: [[-185, -105], [-210, 0], [-185, 105], [-80, 148], [80, 148], [185, 105], [210, 0], [185, -105]] },
  };
  let ov, stage, idleTimer = null, thinkTimer = null;

  function buildOverlay() {
    ov = document.createElement('div');
    ov.className = 'yy-ov'; ov.setAttribute('aria-hidden', 'true');
    ov.innerHTML = `<div class="yy-stage">
      <svg class="yy-orbit" preserveAspectRatio="none"><defs><linearGradient id="yy-orbit-g" x1="0" x2="1"><stop offset="0" stop-color="#2fb6ff"/><stop offset="1" stop-color="#a35cff"/></linearGradient></defs><ellipse/></svg>
      <div class="yy-cloud" role="status" aria-live="polite">
        <span class="yy-via"><i></i><span data-k="via">Al instante</span></span>
        <span class="yy-puffs" aria-hidden="true"><i class="p1"></i><i class="p2"></i><i class="p3"></i><i class="p4"></i><i class="p5"></i><i class="p6"></i><i class="p7"></i><i class="t1"></i><i class="t2"></i><i class="t3"></i></span>
        <b><span data-k="t">¿Qué hacemos, Jordan?</span><span class="yy-dots"><i></i><i></i><i></i></span></b>
        <span class="yy-heard" data-k="heard" hidden></span>
        <span class="yy-nivel" data-k="nivel" aria-hidden="true"><i></i></span>
        <p data-k="p">Toca una opción.</p>
        <form class="yy-ask" data-k="ask" hidden><input data-k="q" type="text" autocomplete="off" enterkeyhint="send" placeholder="Escríbeme…" aria-label="Mensaje para Yayen"><button type="submit" aria-label="Enviar"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m22 2-7 20-4-9-9-4z"/><path d="M22 2 11 13"/></svg></button></form>
      </div>
      <div class="yy yy-big yy-avatar" data-k="big" role="button" tabindex="0" aria-label="Yayen"></div>
      <div class="yy-opts">${OPTS.map((o, i) => `<button class="yy-opt ${i < 3 ? 'l' : i < 5 ? 'b' : 'r'}" type="button" data-opt="${o.id}"><i>${o.icon}<s></s></i><span>${o.label}</span></button>`).join('')}</div>
      <button class="yy-voice" type="button" data-k="voice" aria-pressed="true" aria-label="Voz de Yayen">${I.speaker}<span>Voz</span></button>
      <button class="yy-charlar" type="button" data-k="charlar" aria-label="Charlar con Yayen">${CHARLA_ICON}<span>Charlar</span></button>
      <section class="yy-charla" data-k="charla" aria-live="polite">
        <div class="yy-charla-head"><span class="yy-news-src">${CHARLA_ICON}<span>Charla</span></span><span data-k="c-estado"></span><span class="yy-charla-nivel" aria-hidden="true"><i data-k="c-nivel"></i></span></div>
        <span class="yy-charla-oido" data-k="c-oido"></span>
        <p data-k="c-texto"></p>
        <div class="yy-charla-ctl">
          <button type="button" class="yy-charla-mic" data-c="mic" aria-label="Hablar">${MIC_ICON}<span>Hablar</span></button>
          <div class="yy-charla-ideas" data-k="c-ideas"></div>
          <button type="button" class="ghost" data-c="fin">Terminar</button>
        </div>
      </section>
      <section class="yy-news" data-k="news" aria-live="polite">
        <div class="yy-news-head"><span class="yy-news-src">${NEWS_ICON}<span>palen.dev</span></span><span data-k="n-meta"></span><span class="yy-news-dots" data-k="n-dots"></span></div>
        <h2 data-k="n-title"></h2>
        <p data-k="n-text"></p>
        <div class="yy-news-ctl">
          <button type="button" data-news="prev" aria-label="Noticia anterior">${LECTOR_ICONS.prev}</button>
          <button type="button" data-news="pause" class="yy-play" aria-label="Pausar">${LECTOR_ICONS.pause}</button>
          <button type="button" data-news="next" aria-label="Siguiente noticia">${LECTOR_ICONS.next}</button>
          <button type="button" data-news="open" class="wide">Abrir en palen.dev</button>
          <button type="button" data-news="close" class="wide ghost">Terminar</button>
        </div>
      </section>
    </div>`;
    document.body.appendChild(ov);
    stage = ov.querySelector('.yy-stage');
    const q = k => ov.querySelector(`[data-k="${k}"]`);
    crearAvatar(q('big'), 'overlay');
    q('voice').addEventListener('click', () => { S.voice = !S.voice; store.set('yayen.voz', S.voice); if (!S.voice) stopVoice(); syncVoice(); });
    ov.addEventListener('click', e => {
      if (oyendo) return oyendo.parar();          // mientras escucha, un toque manda lo dicho
      if (e.target === ov || e.target === stage) close();
    });
    ov.querySelector('.yy-opts').addEventListener('click', e => { const b = e.target.closest('[data-opt]'); if (b) act(b.dataset.opt); });
    q('news').addEventListener('click', e => { e.stopPropagation(); const b = e.target.closest('[data-news]'); if (b) lector[b.dataset.news](); });
    q('charlar').addEventListener('click', e => { e.stopPropagation(); charla.abrir(); });
    q('charla').addEventListener('click', e => {
      e.stopPropagation(); touchIdle();
      const idea = e.target.closest('[data-idea]'), b = e.target.closest('[data-c]');
      if (idea) return charla.enviar(idea.dataset.idea);
      if (b?.dataset.c === 'mic') return charla.microfono();
      if (b?.dataset.c === 'fin') return close();
    });
    q('ask').addEventListener('submit', e => { e.preventDefault(); enviarPregunta(); });
    ov.querySelector('.yy-cloud').addEventListener('click', e => {
      if (e.target.closest('.yy-ask')) return; const go = S.target; close(); if (go) Dash.go(...go); });
    press(q('big'), () => { if (oyendo) return oyendo.parar(); close(); }, () => { touchIdle(); lector.apagar(); stopVoice(); paint(); mantenerPulsado(); });
    syncVoice();
    window.addEventListener('resize', layout);
  }
  const syncVoice = () => { const b = ov.querySelector('[data-k="voice"]'); b.setAttribute('aria-pressed', String(S.voice)); b.classList.toggle('off', !S.voice); };

  function layout() {
    if (!ov) return;
    const z = parseFloat(document.body.style.zoom) || 1, W = innerWidth / z, H = innerHeight / z;
    const L = SPOTS[W / H < 2 ? 'compact' : 'full'], k = Math.min(W / L.w, H / L.h);
    ov.classList.toggle('compact', L === SPOTS.compact);
    Object.assign(stage.style, { width: `${L.w}px`, height: `${L.h}px`, transform: `translate(${(W - L.w * k) / 2}px, ${(H - L.h * k) / 2}px) scale(${k})` });
    const cx = L.w / 2;
    ov.querySelector('.yy-big').style.top = `${L.cy}px`;
    const o = ov.querySelector('.yy-orbit'); o.setAttribute('viewBox', `0 0 ${L.w} ${L.h}`);
    const e = o.querySelector('ellipse'); e.setAttribute('cx', cx); e.setAttribute('cy', L.cy); e.setAttribute('rx', L.rx); e.setAttribute('ry', L.ry);
    [...ov.querySelectorAll('.yy-opt')].forEach((b, i) => {
      const [dx, dy] = L.p[i];
      Object.assign(b.style, { left: `${cx + dx}px`, top: `${L.cy + dy}px`, transitionDelay: S.menu ? `${i * 45}ms` : '0ms' });
      b.style.setProperty('--fx', `${-dx}px`); b.style.setProperty('--fy', `${-dy}px`); b.style.setProperty('--d', `${i * 45}ms`);
    });
  }

  const later = (fn, ms) => { clearTimeout(thinkTimer); thinkTimer = setTimeout(fn, ms); };
  function touchIdle() { clearTimeout(idleTimer); idleTimer = setTimeout(close, 45000); }
  function cloud(on, thinking = false) { ov.classList.toggle('answer', on); ov.classList.toggle('thinking', on && thinking); }
  // La etiqueta de la nube: «Pensando» cuando contesta el agente, «Al instante» con los datos de la pantalla.
  function via(agente) { ov.classList.toggle('agente', agente); ov.querySelector('[data-k="via"]').textContent = agente ? 'Agente' : 'Al instante'; }
  function say(r, asAnswer = true) {
    ov.querySelector('[data-k="t"]').textContent = r.t || '';
    ov.querySelector('[data-k="p"]').textContent = r.p || '';
    S.target = r.go || null;
    ov.classList.toggle('linked', !!S.target);
    // Solo suena lo que contesta el agente. Las respuestas del menú salen de datos que ya están en la
    // pantalla, y sintetizarlas costaba unos segundos de espera para leer en voz alta lo que ya se ve.
    if (asAnswer) { cloud(true); if (r.agente || r.voz) speak(r.voz || r.p || r.t); }  /* T-110: las respuestas con voz tambien suenan (Jordan las quiere en voz alta) */
  }
  function bump(cls) {
    avatares.forEach(a => { if (cls === 'hop') { a.api.saltar(); a.api.efecto('chispas', 650); } else if (cls === 'flap') a.api.saludar(); });
  }

  function open(agente) {
    if (!ov) buildOverlay();
    S.menu = true; S.rest = false;
    ov.classList.add('on'); ov.setAttribute('aria-hidden', 'false');
    ov.querySelector('[data-k="heard"]').hidden = true; ov.querySelector('[data-k="ask"]').hidden = true;
    layout(); touchIdle();
    syncAvatarVisibility();
    if (agente) return mantenerPulsado();
    via(false); cloud(false);
    S.temp = 'happy'; paint(); bump('hop'); bump('flap');
    const o = Dash.data ? Dash.overall(Dash.data) : null;
    say({ t: pick(['¿Qué necesitas, Jordan?', 'Dime, Jordan.', '¿En qué te ayudo?']),
      p: o && o.level === 'error' ? 'Hay algo caído; pregúntame qué hay de nuevo.' : 'Toca una opción o «Charlar». Para el homelab, mantenme pulsado.' }, false);
    later(() => { S.temp = null; paint(); }, 1300);
    preparVoces();   // va calentando en segundo plano las frases de los botones más usados
  }
  function close() {
    if (!ov) return;
    S.menu = false; S.agente = false; S.temp = null; S.target = null;
    clearTimeout(thinkTimer); clearTimeout(idleTimer);
    if (oyendo) oyendo.cancelar();
    ov.classList.remove('oyendo');
    lector.apagar();
    charla.apagar();
    stopVoice();
    pararVoces();   // deja de preparar, pero conserva S.pre: si al reabrir los datos son los mismos, ya está calentado
    ov.classList.remove('on', 'answer', 'thinking', 'agente', 'linked');
    ov.setAttribute('aria-hidden', 'true');
    layout(); syncAvatarVisibility(); paint();
  }

  /* ---------- noticiero (T-57) ----------
     Yayen busca las noticias de palen.dev (las del RSS que ya trae el panel), presenta cada una en una
     tarjeta grande y la lee con su voz; al terminar pasa sola a la siguiente. Mientras lee saca su libro.
     Si la voz está apagada o no hay voz, avanza al ritmo de lectura. Todo sale de /api/status. */
  const lector = {
    items: [], i: 0, pausa: false, timer: null, turno: 0,
    lista(d) {
      const p = d?.integrations?.palendev?.data;
      return (p?.posts || []).filter(x => x.title).sort((a, b) => (b.ts || 0) - (a.ts || 0));
    },
    voz(x, i) {
      // Fija por posición (nada de pick): así el audio que se prepara por adelantado es el mismo que suena.
      const intro = i === 0 ? 'Primera noticia.' : i === this.items.length - 1 ? 'Y la última.' : ['Siguiente.', 'Otra noticia.', 'Ahora esta.'][i % 3];
      let texto = `${intro} ${x.title}.${x.summary ? ' ' + x.summary : ''}`;
      if (texto.length > 390) {   // el servidor sintetiza 400 caracteres como mucho: frases completas
        const corte = texto.slice(0, 390), fin = Math.max(corte.lastIndexOf('. '), corte.lastIndexOf('? '), corte.lastIndexOf('! '));
        texto = fin > 60 ? corte.slice(0, fin + 1) : `${intro} ${x.title}.`;
      }
      return texto;
    },
    empezar() {
      clearTimeout(this.timer); stopVoice();
      S.lector = 'buscando'; this.pausa = false; this.items = []; touchIdle();
      ov.classList.add('noticiero'); cloud(false); layout();
      this.pintar({ title: 'Buscando noticias…', summary: 'Un segundo, Jordan, que reviso palen.dev.' }, -1);
      paint();
      Dash.emit('refresh');
      const items = this.lista(Dash.data);
      if (items[0]) fetchVoice(this.voz(items[0], 0), true).catch(() => {});   // la primera se va preparando mientras busca
      this.timer = setTimeout(() => {
        this.items = this.lista(Dash.data); this.i = 0;
        if (!this.items.length) {
          S.lector = 'fin'; paint();
          const err = Dash.data?.integrations?.palendev?.error;
          this.pintar({ title: 'No encontré noticias', summary: err ? `palen.dev no me responde: ${lower(err)}.` : 'palen.dev no tiene noticias publicadas ahora mismo.' }, -1);
          return speak('No encontré noticias ahora mismo, Jordan.');
        }
        this.mostrar(0);
      }, 1300);
    },
    mostrar(i) {
      if (!ov.classList.contains('noticiero')) return;
      clearTimeout(this.timer); stopVoice(); touchIdle();
      this.i = Math.max(0, Math.min(i, this.items.length - 1));
      const x = this.items[this.i], siguiente = this.items[this.i + 1];
      S.lector = 'leyendo'; paint();
      this.pintar(x, this.i);
      if (this.pausa) return;
      if (siguiente) fetchVoice(this.voz(siguiente, this.i + 1), true).catch(() => {});
      const turno = ++this.turno, texto = this.voz(x, this.i);
      const avanzar = () => {
        if (turno !== this.turno || this.pausa || S.lector !== 'leyendo') return;
        this.turno++; clearTimeout(this.timer); this.timer = setTimeout(() => this.siguiente(), 1400);
      };
      // Tiempo de lectura de la tarjeta. Con voz es además un seguro: si la voz del navegador nunca avisa de
      // que terminó (pasa en Linux sin voces en español), se sigue igual en cuanto deja de sonar.
      const lectura = Math.min(25000, 4000 + texto.split(' ').length * 330);
      const vigilar = () => { if (turno === this.turno) this.timer = hablando ? setTimeout(vigilar, 1500) : (avanzar(), this.timer); };
      if (S.voice) speak(texto, avanzar);
      this.timer = setTimeout(vigilar, S.voice ? lectura + 6000 : lectura);
    },
    siguiente() {
      touchIdle();
      if (this.i < this.items.length - 1) return this.mostrar(this.i + 1);
      S.lector = 'fin'; paint(); bump('hop');
      this.pintar({ title: 'Eso es todo por ahora', summary: `Te leí ${plural(this.items.length, 'noticia', 'noticias')} de palen.dev. Toca «Anterior» para repasar o «Terminar» para cerrar.` }, -1);
      speak(pick(['Eso es todo por ahora, Jordan.', 'Y hasta aquí las noticias.']));
    },
    pintar(x, i) {
      const q = k => ov.querySelector(`[data-k="${k}"]`);
      q('n-title').textContent = x.title || '';
      q('n-text').textContent = x.summary || (i >= 0 ? 'Esta noticia no trae entradilla; ábrela en palen.dev para leerla entera.' : '');
      q('n-meta').textContent = i >= 0 ? [`Noticia ${i + 1} de ${this.items.length}`, x.category, x.ts ? ago(x.ts) : ''].filter(Boolean).join(' · ') : '';
      q('n-dots').innerHTML = i >= 0 ? this.items.map((_, k) => `<i class="${k === i ? 'on' : ''}"></i>`).join('') : '';
      const pausa = ov.querySelector('[data-news="pause"]');
      pausa.innerHTML = this.pausa ? LECTOR_ICONS.play : LECTOR_ICONS.pause;
      pausa.setAttribute('aria-label', this.pausa ? 'Seguir leyendo' : 'Pausar');
      ov.querySelector('[data-news="prev"]').disabled = !(i > 0 || (i < 0 && this.items.length));
      ov.querySelector('[data-news="next"]').disabled = i < 0;
      ov.querySelector('[data-news="pause"]').disabled = i < 0;
      ov.querySelector('[data-news="open"]').disabled = i < 0 && !this.items.length;
    },
    prev() { this.pausa = false; this.mostrar(S.lector === 'fin' ? this.items.length - 1 : this.i - 1); },
    next() { this.pausa = false; this.siguiente(); },
    pause() {
      this.pausa = !this.pausa; touchIdle();
      if (this.pausa) { clearTimeout(this.timer); stopVoice(); this.pintar(this.items[this.i], this.i); }
      else this.mostrar(this.i);
    },
    open() { const go = ['palendev']; close(); Dash.go(...go); },
    close() { close(); },
    apagar() {
      clearTimeout(this.timer); this.pausa = false; this.turno++;
      if (S.lector) { S.lector = null; }
      if (ov) ov.classList.remove('noticiero');
    },
  };

  function think(then, ms = 1100) {
    via(false); ov.querySelector('[data-k="heard"]').hidden = true; ov.querySelector('[data-k="ask"]').hidden = true;
    S.temp = 'think'; paint(); cloud(true, true); say({ t: pick(['Déjame ver', 'Un segundo', 'A ver']), p: '' }, false);
    later(() => { S.temp = null; cloud(true); const r = then(); if (r) { say(r); if (r.face) { S.temp = r.face === 'happy' ? 'happy' : null; if (r.face === 'happy') { bump('hop'); setTimeout(() => { S.temp = null; paint(); }, 1400); } } } paint(); }, ms);
  }

  /* ---------- charla (T-91) ----------
     Pensado para la pantalla del rack, sin teclado: Yayen saluda y se pone a escuchar; cuando te callas,
     contesta en voz alta con su gesto y te propone ideas para tocar; al terminar de hablar vuelve a escuchar
     solo, como en una llamada. Si no dices nada, se queda esperando un toque (micrófono o idea). Sin
     micrófono (falta HTTPS en la mini PC) funciona igual, solo con las ideas. POST /api/yayen/charla. */
  const charla = {
    turno: 0,
    q(k) { return ov.querySelector(`[data-k="${k}"]`); },
    estado(nombre, texto) {
      S.charla = nombre;
      ov.classList.toggle('charla-oyendo', nombre === 'oyendo');
      this.q('c-estado').textContent = texto;
      const mic = ov.querySelector('[data-c="mic"]');
      mic.hidden = !puedeOir();
      mic.classList.toggle('on', nombre === 'oyendo');
      mic.querySelector('span').textContent = nombre === 'oyendo' ? 'Listo' : 'Hablar';
      paint();
    },
    ideas(lista) {
      this.q('c-ideas').innerHTML = (lista || []).slice(0, puedeOir() ? 3 : 4)
        .map(x => `<button type="button" data-idea="${esc(x)}">${esc(x)}</button>`).join('');
    },
    async abrir() {
      lector.apagar(); stopVoice(); touchIdle();
      S.agente = false; S.gestoRespuesta = 'alegre'; this.turno++;
      ov.classList.remove('agente'); ov.classList.add('charla'); cloud(false); layout();
      this.q('c-oido').textContent = '';
      this.q('c-texto').textContent = '¡Vamos a charlar! Dime lo que quieras, o toca una idea.';
      this.ideas([]); this.estado('espera', '');
      bump('flap');
      let datos = {};
      try { datos = await (await fetch('/api/yayen/charla', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Panel': '1' }, body: '{"text":""}' })).json(); }
      catch (_) { /* sin servidor */ }
      if (S.charla == null) return;
      if (datos.configured === false) {
        this.q('c-texto').textContent = 'Para charlar me falta terminar de configurarme en el panel.';
        S.gestoRespuesta = 'triste'; return this.estado('espera', '');
      }
      this.ideas(datos.ideas);
      const t = this.turno;
      speak('¡Vamos a charlar! Dime lo que quieras.', () => { if (t === this.turno && S.charla === 'espera') this.escuchar(); });
    },
    microfono() {
      if (oyendo) return oyendo.parar();             // ya escucha: un toque manda lo dicho
      stopVoice(); this.escuchar();
    },
    async escuchar() {
      if (!puedeOir()) return this.estado('espera', 'Toca una idea');
      const t = ++this.turno;
      touchIdle();
      this.estado('oyendo', 'Te escucho…');
      const barra = this.q('c-nivel');
      let audio = null;
      try { audio = await grabar(n => barra.style.setProperty('--n', Math.min(1, n * 12).toFixed(2))); }
      catch (error) { if (t === this.turno) this.estado('espera', error?.name === 'NotAllowedError' ? 'Sin permiso para el micrófono: toca una idea' : 'Toca una idea'); return; }
      if (t !== this.turno || S.charla == null) return;
      if (!audio) return this.estado('espera', 'Toca «Hablar» o una idea');   // no dijiste nada: espera un toque
      this.estado('pensando', 'Te entendí, dame un segundo…');
      try {
        const r = await fetch('/api/yayen/escucha', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Panel': '1' },
          body: JSON.stringify({ audio: await comoDataURL(audio), mime: audio.type }) });
        const data = await r.json().catch(() => ({}));
        if (t !== this.turno) return;
        if (!r.ok || !data.text) { S.gestoRespuesta = 'confundido'; this.q('c-texto').textContent = data.error || 'No te entendí; prueba otra vez.'; return this.estado('espera', 'Toca «Hablar» o una idea'); }
        this.enviar(data.text);
      } catch (_) { if (t === this.turno) this.estado('espera', 'No me llega el panel'); }
    },
    async enviar(texto) {
      if (oyendo) oyendo.cancelar();
      stopVoice(); touchIdle();
      const t = ++this.turno;
      this.q('c-oido').textContent = `«${texto}»`;
      this.estado('pensando', 'Pensando…');
      let data = {}, ok = false;
      try {
        const r = await fetch('/api/yayen/charla', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Panel': '1' }, body: JSON.stringify({ text: texto }) });
        data = await r.json().catch(() => ({})); ok = r.ok;
      } catch (_) { data = { error: 'No me llega el panel ahora mismo.' }; }
      if (t !== this.turno || S.charla == null) return;
      S.gestoRespuesta = ok ? data.gesto || 'contento' : 'triste';
      this.q('c-texto').textContent = ok ? data.reply : data.error || 'No pude pensar eso.';
      if (ok) this.ideas(data.ideas);
      if (ok && data.gesto === 'risa') bump('hop');
      this.estado('hablando', '');
      touchIdle();
      speak(ok ? data.reply : this.q('c-texto').textContent, () => {
        if (t !== this.turno || S.charla == null) return;
        this.estado('espera', '');
        if (ok) this.escuchar();                       // manos libres: vuelve a escuchar solo
      });
    },
    apagar() {
      if (S.charla == null) return;
      this.turno++; S.charla = null; S.gestoRespuesta = null;
      if (oyendo) oyendo.cancelar();
      ov.classList.remove('charla', 'charla-oyendo');
    },
  };

  function act(id) {
    touchIdle();
    pararVoces();   // al tocar, deja de preparar otras frases y libera el motor para esta
    const d = Dash.data;
    if (!d) return say({ t: 'Un momento', p: 'Todavía no me llegan los datos del panel. Dame un segundo.' });
    if (id === 'check') { Dash.emit('check'); return think(() => (S.pre && S.pre.summary) || answer.summary(Dash.data), 2600); }
    if (id === 'rec') {
      const next = !Dash.settings.recording;
      return Promise.resolve(Dash.saveSettings({ recording: next }))
        .then(() => { paint(); say(next
          ? { t: 'Modo grabación', p: 'Listo, me puse las gafas. Ya no se ve ninguna IP.', voz: 'Listo, me puse las gafas. Ya puedes grabar tranquilo.' }
          : { t: 'Grabación apagada', p: 'Me quité las gafas; las IPs se ven otra vez.', voz: 'Me quité las gafas. Ya se ve todo otra vez.' }); })
        .catch(err => say({ t: 'No pude', p: err.message, face: 'warn' }));
    }
    if (id === 'rest') { close(); S.rest = true; paint(); Dash.toast('Me quedo descansando. Tócame cuando me necesites.'); return; }
    if (id === 'leer') return lector.empezar();
    think(() => (S.pre && S.pre[id]) || answer[id](Dash.data));
  }

  /* Mantener pulsado = hablarle al agente. El panel hace de puente (POST /api/yayen/pregunta): las claves
     nunca llegan a la pantalla. */
  /* ---------- oído ----------
     La pantalla del rack es táctil y no tiene teclado: mantener pulsado abre el micrófono. Se graba
     mientras hablas, se corta solo cuando te callas (o al tocar), y el audio va al panel, que se lo
     pasa a transcribir. Si no hay micrófono o el navegador no deja (hace falta origen
     seguro: HTTPS o la bandera del kiosco), queda el campo de texto de antes como respaldo. */
  const ESCUCHA = { MAX_MS: 15000, SILENCIO_MS: 1200, MINIMO_MS: 600, UMBRAL: 0.014 };
  let oyendo = null;   // { parar(), cancelar() } mientras el micrófono está abierto

  function puedeOir() {
    return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder);
  }

  function nivel(analizador, datos) {
    analizador.getByteTimeDomainData(datos);
    let suma = 0;
    for (const v of datos) { const d = (v - 128) / 128; suma += d * d; }
    return Math.sqrt(suma / datos.length);          // cuánto suena ahora mismo (0 a 1)
  }

  /* Graba hasta que te callas y devuelve el audio, o null si no hubo nada que mandar. */
  function grabar(alHablar) {
    return new Promise(async (listo, falla) => {
      let flujo;
      try { flujo = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); }
      catch (e) { return falla(e); }
      const trozos = [];
      let rec;
      try { rec = new MediaRecorder(flujo); } catch (e) { flujo.getTracks().forEach(t => t.stop()); return falla(e); }
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const analizador = ctx.createAnalyser();
      analizador.fftSize = 1024;
      ctx.createMediaStreamSource(flujo).connect(analizador);
      const datos = new Uint8Array(analizador.fftSize);
      const inicio = Date.now();
      let ultimoRuido = inicio, hablo = false, vigilante = null, tope = null, cancelado = false;

      const cerrar = () => {
        clearInterval(vigilante); clearTimeout(tope);
        flujo.getTracks().forEach(t => t.stop());
        ctx.close().catch(() => {});
        oyendo = null;
      };
      rec.ondataavailable = e => { if (e.data && e.data.size) trozos.push(e.data); };
      rec.onstop = () => {
        cerrar();
        if (cancelado || !hablo || !trozos.length) return listo(null);
        listo(new Blob(trozos, { type: rec.mimeType || 'audio/webm' }));
      };
      rec.start();
      vigilante = setInterval(() => {
        const n = nivel(analizador, datos), ahora = Date.now();
        if (alHablar) alHablar(n);
        if (n > ESCUCHA.UMBRAL) { ultimoRuido = ahora; hablo = true; }
        else if (hablo && ahora - ultimoRuido > ESCUCHA.SILENCIO_MS && ahora - inicio > ESCUCHA.MINIMO_MS) {
          if (rec.state === 'recording') rec.stop();
        }
      }, 100);
      tope = setTimeout(() => { if (rec.state === 'recording') rec.stop(); }, ESCUCHA.MAX_MS);
      oyendo = {
        parar: () => { if (rec.state === 'recording') rec.stop(); },
        cancelar: () => { cancelado = true; if (rec.state === 'recording') rec.stop(); else cerrar(); },
      };
    });
  }

  const comoDataURL = blob => new Promise((listo, falla) => {
    const l = new FileReader();
    l.onload = () => listo(l.result); l.onerror = falla;
    l.readAsDataURL(blob);
  });

  async function escuchar() {
    const barra = ov.querySelector('[data-k="nivel"]');
    // Mientras hablas, el servidor prepara la transcripción: así no paga el arranque.
    fetch('/api/yayen/escucha/calienta', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Panel': '1' },
      body: JSON.stringify({ active: true }) }).catch(() => {});
    let audio;
    try {
      audio = await grabar(n => { if (barra) barra.style.setProperty('--n', Math.min(1, n * 12).toFixed(2)); });
    } catch (error) {
      return { fallo: error && error.name === 'NotAllowedError' ? 'permiso' : 'sin-microfono' };
    } finally {
      ov.classList.remove('oyendo');
      fetch('/api/yayen/escucha/calienta', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Panel': '1' },
        body: JSON.stringify({ active: false }) }).catch(() => {});
    }
    if (!audio) return { vacio: true };
    S.temp = 'think'; paint(); cloud(true, true);
    say({ t: pick(['Déjame ver', 'Un segundo']), p: '' }, false);
    try {
      const r = await fetch('/api/yayen/escucha', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Panel': '1' },
        body: JSON.stringify({ audio: await comoDataURL(audio), mime: audio.type }) });
      const data = await r.json().catch(() => ({}));
      return r.ok ? { texto: data.text } : { fallo: data.error || `Error ${r.status}` };
    } catch (_) { return { fallo: 'No pude mandar tu voz al panel.' }; }
  }

  function campoDeTexto(aviso) {
    const ask = ov.querySelector('[data-k="ask"]');
    say({ t: 'Te escucho', p: aviso || '¿Qué me quieres decir?' }, false);
    ask.hidden = false;
    setTimeout(() => { const q = ov.querySelector('[data-k="q"]'); if (q) q.focus(); }, 50);
  }

  async function mantenerPulsado() {
    S.agente = true; via(true); cloud(true);
    S.temp = 'listen'; paint();
    const ask = ov.querySelector('[data-k="ask"]');
    let ready = false;
    try {
      ready = (await (await fetch('/api/yayen/pregunta', { cache: 'no-store' })).json()).configured;
    } catch (_) { /* sin servidor */ }
    if (!S.menu || !S.agente) return;
    if (!ready) {
      ask.hidden = true;
      say({ t: 'Todavía no pienso por mi cuenta', p: 'Falta terminar de configurarme en el panel. Por ahora, toca una opción.' });
      return later(() => { S.temp = null; paint(); }, 1600);
    }
    if (!puedeOir()) { say({ t: 'No puedo abrir el micrófono', p: 'Revisa que esté conectado al jack.' }); return later(() => { S.temp = null; paint(); }, 1800); }

    ask.hidden = true;
    ov.classList.add('oyendo');
    say({ t: 'Te escucho…', p: 'Habla y cuando pares te entiendo. Toca para enviar ya.' }, false);
    const r = await escuchar();
    if (!S.menu || !S.agente) return;
    ov.classList.remove('oyendo');
    if (r.fallo === 'permiso') { say({ t: 'Sin permiso del micrófono', p: 'No me dejaron usarlo.' }); return later(() => { S.temp = null; paint(); }, 1800); }
    if (r.fallo) { say(r.fallo === 'sin-microfono'
      ? { t: 'Conéctame un micrófono', p: 'Enchúfalo al jack y te escucho.' }
      : { t: 'No pude escucharte', p: 'Mantenme pulsado e inténtalo otra vez.' }); return later(() => { S.temp = null; paint(); }, 2000); }
    if (r.vacio) { say({ t: 'No te oí', p: 'No me llegó nada. Mantenme pulsado y háblame.' }); return later(() => { S.temp = null; paint(); }, 1600); }
    preguntar(r.texto);
  }
  function enviarPregunta() {
    const input = ov.querySelector('[data-k="q"]'), text = input.value.trim();
    if (!text) return;
    input.value = '';
    preguntar(text);
  }

  /* Lo que le llega al agente, venga del micrófono o del campo de texto. */
  async function preguntar(text) {
    ov.querySelector('[data-k="ask"]').hidden = true; touchIdle();
    const heard = ov.querySelector('[data-k="heard"]');
    heard.hidden = false; heard.textContent = `«${text}»`;
    S.temp = 'think'; S.gestoRespuesta = null; paint(); cloud(true, true); say({ t: 'Pensando…', p: '' }, false);
    let r;
    try {
      const res = await fetch('/api/yayen/pregunta', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Panel': '1' }, body: JSON.stringify({ text }) });
      const data = await res.json().catch(() => ({}));
      S.gestoRespuesta = data.gesto || null;   // el agente elige cómo lo dice Yayen (alegre, esceptico, preocupado…)
      r = res.ok ? { t: '', p: data.reply || 'No me salió nada.', agente: true }
                 : { t: 'Uy', p: data.error || 'No pude pensar eso. Prueba otra vez.' };
    } catch (_) { r = { t: 'Uy', p: 'No me llega el panel ahora mismo.' }; }
    if (!S.menu) return;
    S.temp = r.agente ? 'happy' : 'error'; cloud(true); say(r); paint(); touchIdle();
    setTimeout(() => { if (S.menu && S.temp === 'error') { S.temp = null; paint(); } }, 2400);
  }

  /* Toque corto / pulsación larga sobre un elemento. */
  function press(el, onTap, onHold) {
    let timer = null, long = false;
    el.addEventListener('pointerdown', e => {
      long = false;
      try { el.setPointerCapture(e.pointerId); } catch (_) { /* sin captura */ }
      if (onHold) timer = setTimeout(() => { long = true; onHold(); }, HOLD_MS);
    });
    el.addEventListener('pointerup', () => clearTimeout(timer));
    el.addEventListener('pointercancel', () => clearTimeout(timer));
    el.addEventListener('click', e => { e.stopPropagation(); if (!long) onTap(); });
    el.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onTap(); } });
  }

  /* ---------- en la tarjeta de Inicio ---------- */
  let hero = null;
  function paint() {
    const d = Dash.data;
    const m = d ? mood(d) : { face: 'think', badge: ['night', '…'], o: { level: 'ok', list: [] } };
    const puedeAmbientar = !!d && pantallaActiva === 'inicio' && !S.menu && !actividadViva && !hablando && !S.temp &&
      !Dash.settings.recording && !m.sleeping && m.o.level === 'ok' && !d.summary?.checking;
    if (!puedeAmbientar) {
      clearTimeout(timerAmbiental); timerAmbiental = null; gestoAmbiental = null;
    } else if (!gestoAmbiental && !timerAmbiental) {
      timerAmbiental = setTimeout(() => {
        timerAmbiental = null;
        const opciones = ['curioso', 'guino', 'timido', 'orgulloso'];
        gestoAmbiental = opciones[Math.floor(Math.random() * opciones.length)];
        paint();
        timerAmbiental = setTimeout(() => { timerAmbiental = null; gestoAmbiental = null; paint(); }, 3800 + Math.random() * 1400);
      }, 24000 + Math.random() * 18000);
    }
    aplicarEstadoVisual(m);
    if (!hero) return;
    const badge = hero.querySelector('.yy-badge');
    badge.className = `yy-badge ${m.badge[0]}`; badge.textContent = m.badge[1];
    const [t, p] = d ? heroText(d, m) : ['Conectando…', 'Esperando datos del panel.'];
    hero.querySelector('[data-k="yt"]').textContent = t;
    hero.querySelector('[data-k="yp"]').textContent = p;
    hero.classList.toggle('night', !!m.sleeping);
  }

  Dash.yayen = {
    /* Pinta a Yayen dentro de `el` (la tarjeta de estado del Inicio). */
    mount(el) {
      hero = el;
      el.innerHTML = `<div class="yy-hero">
        <div class="yy-wrap"><div class="yy yy-avatar" role="button" tabindex="0" aria-label="Yayen: toca para ver opciones, mantén pulsado para hablarle"></div><span class="yy-badge ok">✓</span></div>
        <button class="yy-say" type="button" data-hero><span class="yy-who">Yayen</span><span class="yy-bub"><b data-k="yt">Conectando…</b><span data-k="yp">Esperando datos del panel.</span></span></button>
      </div>`;
      crearAvatar(el.querySelector('.yy-avatar'), 'hero');
      press(el.querySelector('.yy'), () => open(false), () => open(true));
      setInterval(() => { if (Dash.data && !S.menu && Dash.overall(Dash.data).level === 'ok') { S.line++; paint(); } }, 9000);
      Dash.on('settings', paint);
      Dash.on('navigate', () => { if (S.menu) close(); });
      // La pestaña que de verdad se ve (también al tocar la barra o deslizar): cada Yayen se anima solo si está a la vista.
      Dash.on('tab-shown', ({ id }) => { pantallaActiva = id; syncAvatarVisibility(); paint(); });
      document.addEventListener('keydown', e => { if (e.key === 'Escape' && S.menu) close(); });
      paint();
    },
    render() { paint(); },
    open, close,
    estado: estadoExterno,
    normal: () => estadoExterno('normal'),
    gesto: (id, duracionMs) => gestosValidos.has(id) && estadoExterno(id, { duracionMs }),
    accion: (id, opciones) => accionesValidas.has(id) && estadoExterno(id, opciones || {}),
    catalogo: () => catalogoVivo,
    /* Otro Yayen en otra pestaña (mismo ánimo que el de Inicio). Solo se anima mientras esa pestaña se ve. */
    avatar: (el, tab) => { const a = crearAvatar(el, tab); if (a) { a.key = ''; paint(); } return a?.api || null; },
  };
  window.addEventListener('yayen:estado', e => { const d = e.detail || {}; estadoExterno(d.estado, d); });
  window.addEventListener('yayen:normal', () => estadoExterno('normal'));
})();
