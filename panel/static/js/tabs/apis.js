/* Pestaña APIs: endpoints con token. "Sin permiso" (401/403) = el token o sus permisos fallan. checks con kind "api". */
Dash.checksTab({
  id: 'apis', kind: 'api', label: 'APIs', icon: Dash.icons.api, order: 30, title: 'APIs y permisos',
  empty: 'Añade APIs en config.json → checks con "kind": "api"',
});
