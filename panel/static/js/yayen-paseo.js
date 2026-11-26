/* NO SE CARGA (T-103). Jordan lo vio en la pantalla del rack y lo quiere quieto en su tarjeta de
   Inicio, no recorriendo el panel. El archivo se conserva entero y el `<script>` está comentado en
   `index.html`: descomentarlo lo devuelve tal cual. Mientras tanto, nada de aquí se ejecuta.

   Yayen ambulante (T-101): el personaje deja de estar clavado en un hueco y vive en toda la pantalla.
   Camina, se para en las tarjetas, endereza lo que encuentra torcido, barre, señala lo que falla y
   descansa cuando no hay nada que hacer.

   Va en archivo aparte a propósito: `yayen.js` lo toca Codex a menudo, y aquí solo se usa su API
   pública (`Dash.yayen`) y la librería del personaje (`YayenVivo`), sin tocar sus interioridades.

   Reglas que se respetan:
   - No estorba al táctil: la capa es `pointer-events: none`.
   - Se aparta cuando se abre el menú de Yayen, y se duerme si la pestaña no está a la vista.
   - En modo ligero (la mini PC) pasea más despacio, sin efectos y sin tareas de adorno. */
(function () {
  'use strict';
  if (!window.Dash || !window.YayenVivo) return;

  const LIGERO = () => document.body.classList.contains('yy-lite');
  // T-103: solo pasea si se activa en Ajustes («Yayen camina por la pantalla»); si no, se queda en su casa.
  const ACTIVO = () => Dash.settings?.yayenPasea === true;
  /* Tamaño de Yayen. El panel encoge el lienzo entero con `zoom` (0,6 en la mini PC de 1280×400), así
     que un lado fijo de 118 px lo dejaba en unos 70 px reales: desde el rack no se le ve la cara.
     Se fija el tamaño que debe ocupar EN PANTALLA y se divide por el factor medido; `TAM` sigue
     siendo el lado en píxeles del lienzo, que es lo que entiende el CSS. */
  const TAM_BASE = 118;                 // lado del personaje en el lienzo, antes de medir
  const OBJETIVO = { parte: 0.30, min: 104, max: 168 };   // alto en pantalla: 30 % de la pantalla, acotado
  let TAM = TAM_BASE;                   // lado del personaje, en píxeles del lienzo
  const enPantalla = () => TAM * factor;                  // lo que ocupa de verdad, en píxeles reales
  const SUELO = 18;                     // cuánto se separa del borde inferior de la tarjeta
  const PASO = { normal: 130, ligero: 80 };   // píxeles por segundo
  const ESPERA = { min: 2600, max: 6000 };    // cuánto dura cada parada

  const azar = (a, b) => a + Math.random() * (b - a);
  const alguno = lista => lista[Math.floor(Math.random() * lista.length)];

  /* ---------- la capa donde vive ---------- */
  const capa = document.createElement('div');
  capa.className = 'yy-paseo';
  capa.setAttribute('aria-hidden', 'true');
  // Dos elementos a propósito: el de dentro es del personaje (la librería le pone estilos suyos) y el
  // de fuera es el que muevo yo. Mezclarlos hacía que el transform del paseo no llegara nunca.
  const sitio = document.createElement('div');
  sitio.className = 'yy-paseo-pos';
  const cuerpo = document.createElement('div');
  cuerpo.className = 'yy-paseo-yy';
  sitio.appendChild(cuerpo);
  capa.appendChild(sitio);
  document.body.appendChild(capa);

  const yy = YayenVivo.crear(cuerpo, { vida: true, seguir: false, interactivo: false, logo: false, encuadre: 'cerca' });

  /* ---------- una escoba, para que barrer se vea ---------- */
  const SVG = 'http://www.w3.org/2000/svg';
  const el = (tipo, attrs, padre) => {
    const n = document.createElementNS(SVG, tipo);
    for (const k in attrs) n.setAttribute(k, attrs[k]);
    if (padre) padre.appendChild(n);
    return n;
  };
  YayenVivo.registrarAccion('barriendo', {
    nombre: 'Barriendo',
    pose: { pitch: .3, gy: .55, armR: 34, armL: -10, smile: .45, lidL: .1, lidR: .1 },
    montar(c) {
      const g = el('g', { transform: 'translate(132 146)' }, c.props);
      el('rect', { x: -2, y: -46, width: 4, height: 52, rx: 2, fill: '#8a6a44' }, g);        // palo
      const cepillo = el('g', {}, g);
      el('path', { d: 'M-13 4H13L17 22H-17Z', fill: '#c9a227', stroke: '#8a6a44', 'stroke-width': 1.2 }, cepillo);
      for (let i = -3; i <= 3; i++) el('line', { x1: i * 4, y1: 6, x2: i * 4.8, y2: 22, stroke: '#e0bd45', 'stroke-width': 1.1 }, cepillo);
      return (t) => { g.setAttribute('transform', `translate(132 146) rotate(${Math.sin(t / 180) * 16})`); };
    },
  });

  /* Gestos nuevos: son solo números de la pose, no hace falta dibujar nada. */
  YayenVivo.registrarGesto('ordenando', { nombre: 'Ordenando', pitch: -.1, armR: -46, armL: -8, brow: .5, smile: .5, lidL: .18, lidR: .18 });
  YayenVivo.registrarGesto('señalando', { nombre: 'Señalando', armR: -62, yaw: .2, gx: .6, brow: .6, bA: -6, smile: .2 });

  /* ---------- estado del paseo ---------- */
  const S = { x: 0, y: 0, destino: null, tarea: null, hasta: 0, mirando: null, pausado: false };
  let ultimo = performance.now(), rafId = null;

  function visible() {
    return !document.hidden && !document.querySelector('.yy-ov.on') && !S.pausado;
  }

  /* Sitios donde merece la pena pararse: tarjetas y chips de la pestaña que se ve. */
  function sitios() {
    const panel = document.querySelector('.view.active') || document;
    const lista = [...panel.querySelectorAll('.card, .tile, .chip')]
      .filter(n => {
        const r = n.getBoundingClientRect();
        return r.width > 90 && r.height > 40 && r.top > 40 && r.bottom < alto() - 4 && r.left >= 0;
      });
    return lista;
  }

  /* Lo que de verdad está mal, para que lo que hace signifique algo. */
  function loQueFalla() {
    return [...document.querySelectorAll('.dot.error, .card.error, .chip.error, [data-estado="error"]')]
      .map(n => n.closest('.card, .chip, .tile') || n)
      .filter(n => n.getBoundingClientRect().width > 0)[0] || null;
  }

  /* Nunca fuera de la pantalla: con el personaje más grande, pararse al pie de una tarjeta baja lo
     dejaba medio cortado por el borde. */
  // Ojo: en pantalla ocupa `enPantalla()`, no `TAM`. Acotar con el valor sin escalar lo dejaba asomado.
  const dentro = (v, max) => Math.max(8, Math.min(v, max - enPantalla() - 8));

  function irA(nodo, tarea) {
    if (!nodo) return;
    const r = nodo.getBoundingClientRect();               // píxeles reales de pantalla
    S.destino = { x: dentro(r.left + r.width / 2 - enPantalla() / 2, ancho()),
                  y: dentro(r.bottom - enPantalla() + SUELO, alto()), nodo };
    S.tarea = tarea;
  }

  /* ---------- las tareas ---------- */
  const TAREAS = {
    enderezar(nodo) {
      // Lo torcido se endereza: la inclinación la pone el propio paseo un rato antes (ver «torcer»).
      yy.gesto('ordenando');
      setTimeout(() => {
        nodo.style.transition = 'transform .6s cubic-bezier(.34,1.4,.5,1)';
        nodo.style.transform = '';
        nodo.classList.remove('yy-torcido');
        yy.gesto('contento');
      }, 700);
    },
    barrer() {
      yy.gesto('barriendo');
      if (!LIGERO()) yy.efecto?.('humo');
    },
    revisar(nodo) {
      yy.gesto('curioso');
      yy.mirar?.(0.4, -0.2);
      setTimeout(() => yy.gesto(nodo && nodo.querySelector('.dot.error') ? 'preocupado' : 'contento'), 900);
    },
    avisar(nodo) {
      yy.gesto('señalando');
      nodo?.classList.add('yy-señalado');
      setTimeout(() => nodo?.classList.remove('yy-señalado'), 2200);
    },
    tocar(nodo) {
      yy.gesto('señalando');
      if (!nodo) return;
      nodo.classList.add('yy-tocado');
      setTimeout(() => nodo.classList.remove('yy-tocado'), 1400);
    },
    empujar(nodo) {
      yy.gesto('concentrado');
      if (!nodo) return;
      // Un empujoncito: la tarjeta cede y vuelve sola, como si la hubiera movido al pasar.
      nodo.style.transition = 'transform .25s ease-out';
      nodo.style.transform = 'translateX(6px)';
      setTimeout(() => { nodo.style.transition = 'transform .7s cubic-bezier(.3,1.4,.5,1)'; nodo.style.transform = ''; }, 260);
    },
    estirarse() {
      yy.gesto('orgulloso');
      setTimeout(() => yy.gesto('contento'), 1100);
    },
    descansar() {
      yy.gesto(alguno(['neutral', 'contento', 'piensa']));
    },
    dormir() {
      yy.gesto('dormido');
      cuerpo.classList.remove('anda');
    },
  };

  /* De vez en cuando algo queda torcido; Yayen lo encontrará y lo enderezará. */
  function torcer() {
    if (LIGERO()) return null;
    const candidatos = sitios().filter(n => !n.classList.contains('yy-torcido'));
    if (!candidatos.length) return null;
    const n = alguno(candidatos);
    n.classList.add('yy-torcido');
    n.style.transition = 'transform .8s ease';
    n.style.transform = `rotate(${azar(-1.6, 1.6).toFixed(2)}deg)`;
    return n;
  }

  /* De noche se va a dormir a un rincón: si el panel se atenúa para ayudar a Jordan a acostarse,
     verlo a él dando vueltas contaría lo contrario. Si algo se cae, se despierta igual. */
  function esDeNoche() {
    const c = Dash.settings || {};
    if (!c.nightDim) return false;
    const h = new Date().getHours(), desde = c.nightFrom ?? 22, hasta = c.nightTo ?? 7;
    return desde < hasta ? (h >= desde && h < hasta) : (h >= desde || h < hasta);
  }

  function siguiente() {
    const roto = loQueFalla();
    if (roto) return irA(roto, 'avisar');

    if (esDeNoche()) { aCasa(); return; }   // nada que arreglar y es tarde: a dormir a su sitio

    const torcido = document.querySelector('.yy-torcido');
    if (torcido) return irA(torcido, 'enderezar');

    const puntos = sitios();
    if (!puntos.length) { S.tarea = 'descansar'; S.hasta = performance.now() + 3000; return; }

    // Cada tanto deja algo torcido para tener trabajo después.
    if (Math.random() < 0.35) torcer();
    // De vez en cuando no va a una tarjeta: solo pasea por donde le apetece, como quien da una vuelta.
    if (Math.random() < 0.22) {
      S.destino = { x: dentro(azar(20, ancho()), ancho()), y: dentro(azar(alto() * 0.35, alto()), alto()), nodo: null };
      S.tarea = alguno(['estirarse', 'descansar']);
      return;
    }
    irA(alguno(puntos), alguno(['barrer', 'revisar', 'tocar', 'empujar', 'descansar', 'estirarse']));
  }

  /* Temporizador propio en vez de requestAnimationFrame: hay navegadores que lo congelan en estados
     en los que la página sigue a la vista, y entonces Yayen se quedaba tieso. El ahorro de CPU lo da
     `visible()`, que ya duerme el paseo cuando la pestaña no se ve o el menú está abierto. */
  function bucle() {
    const ahora = performance.now();
    const dt = Math.min((ahora - ultimo) / 1000, 0.1);
    ultimo = ahora;
    if (!ACTIVO()) { if (apeado) aCasa(); capa.classList.remove('on'); return; }
    if (!visible()) { capa.classList.remove('on'); return; }
    // La capa solo se enciende cuando él está fuera de casa; si duerme en su tarjeta, no pinta nada.
    capa.classList.toggle('on', apeado);

    if (!ancho()) return;                    // sin diseño todavía
    revisarZoom();                           // `app.js` pone el zoom después de cargar este archivo
    // Si está en casa y ya no es de noche (o algo se cayó), se levanta y vuelve a la calle.
    if (!apeado && ahora > S.hasta && (!esDeNoche() || loQueFalla())) { apearse(); return; }
    if (!apeado) return;
    if (!S.destino && ahora > S.hasta) siguiente();

    if (S.destino) {
      const vel = (LIGERO() ? PASO.ligero : PASO.normal) * dt;
      const dx = S.destino.x - S.x, dy = S.destino.y - S.y;
      const dist = Math.hypot(dx, dy);
      if (dist < 4) {                                   // ha llegado: hace lo suyo
        const { nodo } = S.destino;
        S.destino = null;
        S.hasta = ahora + azar(ESPERA.min, ESPERA.max);
        (TAREAS[S.tarea] || TAREAS.descansar)(nodo);
      } else {
        S.x += (dx / dist) * Math.min(vel, dist);
        S.y += (dy / dist) * Math.min(vel, dist);
        cuerpo.classList.add('anda');
        cuerpo.style.setProperty('--lado', dx < 0 ? -1 : 1);
      }
    } else {
      cuerpo.classList.remove('anda');
    }
    const brinco = cuerpo.classList.contains('anda') ? Math.abs(Math.sin(ahora / 150)) * 5 : 0;
    sitio.style.transform = `translate(${(S.x / factor).toFixed(1)}px, ${((S.y - brinco) / factor).toFixed(1)}px)`;
  }

  /* ---------- arranque y cortesías ---------- */
  /* El panel escala el body con zoom y eso descuadra cualquier cuenta a mano. En vez de suponer cómo
     se comporta, se mide una vez: se mueve el envoltorio una distancia conocida y se ve cuánto se
     desplazó de verdad en pantalla. Ese factor sirve para todo lo demás. */
  let factor = 1;
  function calibrar() {
    const antes = sitio.getBoundingClientRect().left;
    sitio.style.transform = 'translate(100px, 0px)';
    const despues = sitio.getBoundingClientRect().left;
    sitio.style.transform = '';
    const f = (despues - antes) / 100;
    if (f > 0.05 && f < 4) factor = f;
    return factor;
  }
  /* `app.js` escala el lienzo con `zoom` DESPUÉS de que este archivo se ejecute, y vuelve a hacerlo
     cuando cambia el tamaño. Si solo se midiera al arrancar, el factor se quedaría en 1 para siempre
     y el personaje saldría del tamaño del lienzo (70 px reales en la mini PC) en vez del suyo. */
  let zoomVisto = null;
  function revisarZoom() {
    const z = document.body.style.zoom || '';   // leer el estilo no obliga a recalcular el diseño
    if (z === zoomVisto) return;
    zoomVisto = z;
    calibrar();
    medirTam();
  }

  const ancho = () => document.documentElement.clientWidth || innerWidth || 0;
  const alto = () => document.documentElement.clientHeight || innerHeight || 0;

  /* Cuánto debe medir en el lienzo para verse del tamaño que toca en la pantalla de verdad. */
  function medirTam() {
    const h = alto();
    if (!h || !factor) return TAM;
    const objetivo = Math.max(OBJETIVO.min, Math.min(OBJETIVO.max, h * OBJETIVO.parte));
    TAM = Math.round(objetivo / factor);
    capa.style.setProperty('--yy-tam', TAM + 'px');
    return TAM;
  }

  /* Yayen es uno solo: el de la tarjeta de Inicio se apea de su sitio y a partir de ahí vive en la
     pantalla. Se arranca justo donde estaba posado para que se lea como que baja de ahí. */
  function percha() {
    const n = document.querySelector('.yy-hero .yy-avatar, .yy-hero .yy');
    if (!n) return null;
    const r = n.getBoundingClientRect();
    return r.width ? { x: r.left + r.width / 2 - enPantalla() / 2, y: r.top } : null;
  }

  /* Dormir es volver a casa: la tarjeta de Inicio es su sitio. Se le devuelve el muñeco a la tarjeta
     y el paseante se retira, en vez de dejarlo tirado en una esquina de la pantalla. */
  function aCasa() {
    if (!apeado) return;
    apeado = false;
    document.body.classList.remove('yy-paseo-on');   // la tarjeta recupera su Yayen
    capa.classList.remove('on');
    S.destino = null;
    S.tarea = 'dormir';
    S.hasta = performance.now() + 60000;             // se mira cada minuto por si amanece o se cae algo
  }

  let apeado = false;
  function apearse() {
    if (!ACTIVO()) return;
    apeado = true;
    document.body.classList.add('yy-paseo-on');     // la tarjeta se queda sin su muñeco
    const p = percha();
    if (p) { S.x = p.x; S.y = p.y; }
    capa.classList.add('on');
    sitio.classList.add('bajando');
    setTimeout(() => sitio.classList.remove('bajando'), 900);
    S.destino = null;
    S.hasta = performance.now() + 1100;             // un momento de pie antes de echar a andar
  }

  function colocar() {
    const w = ancho(), h = alto();
    if (!w || !h) return false;              // todavía sin diseño: se reintenta
    medirTam();
    S.x = w / 2 - enPantalla() / 2;
    S.y = h - enPantalla() - 40;
    S.destino = null;
    S.hasta = performance.now() + 1200;
    return true;
  }
  calibrar();
  if (!colocar()) {                          // la pantalla aún no mide nada; espera a que mida
    const reintento = setInterval(() => { if (colocar()) clearInterval(reintento); }, 400);
    setTimeout(() => clearInterval(reintento), 15000);
  }
  addEventListener('resize', () => { calibrar(); colocar(); });
  // Se apea en cuanto Inicio esté pintado; si no aparece la tarjeta, sale igual por su cuenta.
  setTimeout(() => { if (!apeado && !esDeNoche() && percha()) apearse(); }, 1500);
  setTimeout(() => { if (!apeado && !esDeNoche()) apearse(); }, 4000);
  Dash.on?.('tab-shown', () => { S.destino = null; S.hasta = performance.now() + 900; });
  Dash.on?.('settings', () => { if (!ACTIVO()) aCasa(); else if (!apeado && !esDeNoche()) apearse(); });
  document.addEventListener('visibilitychange', () => { ultimo = performance.now(); });
  rafId = setInterval(bucle, LIGERO() ? 66 : 33);     // 15 fps en la mini PC, 30 en lo demás

  /* Se le puede tocar aunque la capa no capture toques: solo él, y abre su menú de siempre. */
  /* pointer-events lo gobierna el CSS: solo es tocable con .yy-paseo.on. Si no, el muñeco aparcado e invisible en (0,0) tapaba el botón Inicio (T-112). */
  sitio.style.cursor = 'pointer';
  sitio.addEventListener('click', () => Dash.yayen?.open?.(false));

  /* Para poder apagarlo desde Ajustes o la consola sin recargar. */
  Dash.yayenPaseo = {
    parar() { S.pausado = true; capa.classList.remove('on'); },
    seguir() { S.pausado = false; ultimo = performance.now(); },
    estado: () => ({ x: S.x, y: S.y, tarea: S.tarea, pausado: S.pausado, factor, tam: TAM, enPantalla: enPantalla() }),
  };
})();
