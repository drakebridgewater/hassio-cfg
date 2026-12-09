/*
 * Loads panel.js fresh each time Home Assistant loads in the browser. /local
 * is served with a 31-day cache and module_url in configuration.yaml is fixed,
 * so without this an edit to panel.js (a new model, say) would need a ?v= bump
 * and a restart. This file never changes, so its own cached copy is fine.
 */
await import(`./panel.js?t=${Date.now()}`);
