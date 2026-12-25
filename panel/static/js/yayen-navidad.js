/* Gorro de Navidad para Yayen.
   Se pone dentro de la cabeza de cada Yayen que se crea (Inicio, menú, pestañas y paseo), así que gira y se
   inclina con ella. Sale solo del 1 de diciembre al 6 de enero; ?gorro=1 lo fuerza y ?gorro=0 lo quita.
   No usa filtros: en modo ligero se ve igual y no cuesta nada. */
(function () {
  'use strict';
  if (!window.YayenVivo) return;
  const hoy = new Date(), mes = hoy.getMonth(), dia = hoy.getDate();
  const pedido = new URLSearchParams(location.search).get('gorro');
  const temporada = mes === 11 || (mes === 0 && dia <= 6);
  if (pedido != null ? (pedido === '0' || pedido === 'no') : !temporada) return;

  // En el menú la cabeza queda casi pegada a la nube: con gorro, el personaje baja un poco (css: .yy-gorro).
  document.body.classList.add('yy-gorro');
  const NS = 'http://www.w3.org/2000/svg';
  let n = 0;
  const gorro = id => `
<defs>
  <linearGradient id="${id}-rojo" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ff5a6a"/><stop offset=".55" stop-color="#e01f3d"/><stop offset="1" stop-color="#9c0f2a"/></linearGradient>
  <linearGradient id="${id}-piel" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#dfe3f2"/></linearGradient>
  <radialGradient id="${id}-pompon" cx="38%" cy="32%" r="70%"><stop offset="0" stop-color="#ffffff"/><stop offset=".7" stop-color="#eef0f8"/><stop offset="1" stop-color="#c9cee2"/></radialGradient>
</defs>
<g transform="rotate(-6 100 22)">
  <path d="M60 27C62 6 82-9 108-13C132-17 152-7 162 9L154 14C146 3 138 0 132 3C134 11 138 18 140 25Q100 8 60 27Z" fill="url(#${id}-rojo)"/>
  <path d="M72 15C78 1 92-7 108-9" stroke="#fff" stroke-opacity=".28" stroke-width="4" stroke-linecap="round" fill="none"/>
  <path d="M62 29Q100 9 140 27" stroke="#c9cee2" stroke-width="16" stroke-linecap="round" fill="none"/>
  <path d="M62 28Q100 8 140 26" stroke="url(#${id}-piel)" stroke-width="14" stroke-linecap="round" fill="none"/>
  <g fill="#fff" opacity=".9"><circle cx="70" cy="22" r="2.2"/><circle cx="86" cy="16" r="2"/><circle cx="103" cy="14" r="2.3"/><circle cx="120" cy="16" r="2"/><circle cx="134" cy="21" r="2.1"/></g>
  <circle cx="159" cy="13" r="9.5" fill="url(#${id}-pompon)"/>
  <circle cx="156" cy="9.5" r="2.8" fill="#fff" opacity=".9"/>
</g>`;

  const crear = YayenVivo.crear;
  YayenVivo.crear = function (contenedor, opciones) {
    const api = crear.apply(this, arguments);
    const cabeza = contenedor && contenedor.querySelector('svg.yv .head');
    if (cabeza) {
      const g = document.createElementNS(NS, 'g');
      g.setAttribute('class', 'yv-gorro');
      g.setAttribute('pointer-events', 'none');
      g.innerHTML = gorro(`yvg${++n}`);
      cabeza.appendChild(g);
    }
    return api;
  };
})();
