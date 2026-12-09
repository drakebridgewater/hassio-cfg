#!/usr/bin/env node
/*
 * What the Presence panel (www/presence-admin/panel.js) will find, without
 * opening it. Run it after adding a sensor:
 *
 *   node dashboards/tools/check_presence.mjs
 *
 * It runs the panel's own inventory() over the registries in .storage, so it
 * sees what the panel sees: each sensor, its room, which MODELS entry it
 * matched, its kind and zones, and anything wrong. A sensor whose model has no
 * entry is listed with the "manufacturer | model | firmware" text to match in
 * a new MODELS entry. Live states are not read, so device classes and number
 * ranges come from the registry.
 *
 * Exits 1 when a sensor has a problem or no room, so it can gate a commit.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const load = (name) => JSON.parse(readFileSync(join(ROOT, ".storage", name), "utf8")).data;

const entities = load("core.entity_registry").entities;
const devices = load("core.device_registry").devices;
const areas = load("core.area_registry").areas;
const floors = load("core.floor_registry").floors;

// The panel's config, as far as this needs it.
const yaml = readFileSync(join(ROOT, "configuration.yaml"), "utf8");
const list = (k) => (yaml.match(new RegExp(`${k}:\\s*\\[([^\\]]*)\\]`))?.[1] || "").split(",").map((s) => s.trim()).filter(Boolean);
const cfg = { not_rooms: list("not_rooms"), exclude_devices: list("exclude_devices") };

// A hass object shaped like the frontend's, from the registries.
const hass = { states: {}, entities: {}, devices: {}, areas: {}, floors: {} };
const reg = {};
for (const e of entities) {
  reg[e.entity_id] = e;
  if (e.disabled_by) continue;
  hass.entities[e.entity_id] = e;
  const attributes = { ...(e.capabilities || {}) };
  const dc = e.device_class || e.original_device_class;
  if (dc) attributes.device_class = dc;
  if (e.unit_of_measurement) attributes.unit_of_measurement = e.unit_of_measurement;
  hass.states[e.entity_id] = { entity_id: e.entity_id, state: "unknown", attributes };
}
for (const d of devices) hass.devices[d.id] = d;
for (const a of areas) hass.areas[a.id] = { area_id: a.id, name: a.name, floor_id: a.floor_id };
for (const f of floors) hass.floors[f.floor_id] = f;

// Run panel.js with just enough of a browser around it to define its functions.
const stub = () => ({ appendChild() {}, insertBefore() {}, addEventListener() {} });
const ctx = {
  console, Promise, URL, Date, Math, JSON, Object, Set, Map, Number, String, RegExp, Array,
  HTMLElement: class {},
  customElements: { define() {}, get() {} },
  requestAnimationFrame() {},
  location: { origin: "http://localhost" },
  document: { createElement: stub, head: stub(), body: stub(), addEventListener() {} },
};
ctx.window = ctx;
vm.createContext(ctx);
const code = readFileSync(join(ROOT, "www", "presence-admin", "panel.js"), "utf8");
const { inventory } = vm.runInContext(`${code}\n;({ inventory });`, ctx);

const devs = inventory(hass, cfg, reg);
const notRooms = new Set(cfg.not_rooms);
const roomOf = (dv) => (dv.d.area_id && hass.areas[dv.d.area_id] && !notRooms.has(dv.d.area_id) ? hass.areas[dv.d.area_id].name : null);

let bad = 0;
const unknown = new Map();
const rows = devs
  .map((dv) => ({ dv, room: roomOf(dv) }))
  .sort((a, b) => (a.room || "").localeCompare(b.room || "") || a.dv.name.localeCompare(b.dv.name));
const pad = (s, n) => String(s).padEnd(n);
console.log(`${pad("Room", 18)}${pad("Sensor", 34)}${pad("Model entry", 22)}${pad("Kind", 8)}Zones`);
for (const { dv, room } of rows) {
  const zones = dv.zones ? `${dv.zones.zones.filter((z) => !z.exclude).length} + ${dv.zones.zones.filter((z) => z.exclude).length} excl` : "";
  console.log(`${pad(room || "(none)", 18)}${pad(dv.name.slice(0, 32), 34)}${pad(dv.model ? dv.model.label : "(none)", 22)}${pad(dv.kind, 8)}${zones}`);
  for (const p of dv.problems) console.log(`${" ".repeat(18)}! ${p}`);
  if (!room) console.log(`${" ".repeat(18)}! No room. Set one on the sensor's page in the panel.`);
  if (dv.problems.length || !room) bad++;
  if (!dv.model) unknown.set(dv.ident, [...(unknown.get(dv.ident) || []), dv.name]);
}
console.log(`\n${devs.length} sensors, ${devs.filter((dv) => dv.kind === "mmwave").length} mmWave, ${bad} need attention.`);
if (unknown.size) {
  console.log("\nNo MODELS entry (they work with defaults; add an entry to name them or expect zones):");
  for (const [ident, names] of unknown) console.log(`  "${ident}"  ${names.join(", ")}`);
}
process.exit(bad ? 1 : 0);
