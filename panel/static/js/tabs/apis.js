/* Pestaña APIs (docs/diseno/04-apis.webp): endpoints con token. "Sin permiso" (401/403) = token o permisos.
   Cada grupo lleva icono en su chip; se puede fijar por check con "icon" en config.json. */
Dash.checksTab({
  id: 'apis', kind: 'api', label: 'APIs', icon: Dash.icons.code, order: 30,
  empty: 'Añade APIs en config.json → checks con "kind": "api"',
  chipIcons: { 'Sistema JMTS': 'shield', 'JM Fideliza': 'database', 'JM Employee': 'users', 'Infraestructura': 'server' },
});
