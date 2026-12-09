/*
 * presence-admin
 *
 * Admin-only sidebar panel at /presence (panel_custom in configuration.yaml)
 * for checking every mmWave and motion sensor room by room, and for editing
 * zones on the mmWave sensors that expose them as number entities.
 *
 * It looks like the rest of Home Assistant: it renders in HA's own page, in a
 * shadow root, from HA's theme variables, so it follows the active theme and
 * dark mode. presence-admin.js only loads this file, fresh on each page load,
 * so edits here need a browser reload, not a restart.
 *
 * Adding a sensor
 *   Another unit of a model in MODELS needs nothing here. Add it to Home
 *   Assistant and it is listed under "Not in a room" until you give it one,
 *   then under its room, with a zone editor if the model has zones.
 *   A new model works without an entry, guessed as mmWave or motion from its
 *   manufacturer and model. An entry in MODELS gives it a name, its kind, the
 *   zones to expect and a note.
 *   Run dashboards/tools/check_presence.mjs to see what the panel will find.
 *
 * Entities are matched by the name the device gives them (the registry's
 * original_name, "Zone1 X-Begin"), not by entity id, so renaming entity ids in
 * Home Assistant does not lose a zone. Rectangle zones as on the LD2450
 * (Screek 2A, Everything Presence Lite) and polygon zones as on the Sensy-One
 * S1 are recognised by those names (see zoneProfile), whatever the model.
 *
 * Panel config (configuration.yaml → panel_custom → config):
 *   not_rooms        areas that are not physical rooms; their sensors are
 *                    listed under "Not in a room"
 *   activity_prefix  room result sensor is <prefix><area_id> when it exists
 *                    (the "Activity in the ..." templates in configs/templates.yaml)
 *   activity         { area_id: entity_id } where the prefix rule does not fit
 *   exclude_devices  device ids to leave out
 *   zigbee_url       Zigbee2MQTT, linked from models whose regions are set there
 */

/*
 * What each model is, beyond what the registries say. The first entry whose
 * match fits wins.
 *   match   tested against "manufacturer | model | firmware", as on the
 *           device's page in Home Assistant
 *   label   what the panel calls it
 *   kind    "mmwave" or "motion"
 *   zones   what its firmware exposes, { zones, exclusions }; a unit with
 *           fewer is flagged, which usually means disabled entities
 *   note    shown in place of the zone editor when the model has none
 *   link    "zigbee" puts a link to Zigbee2MQTT under the note
 */
const MODELS = [
  { match: /^screek \| human_presence_sensor \| 2a/i, label: "Screek 2A", kind: "mmwave", zones: { zones: 3, exclusions: 1 } },
  { match: /^screek \| human_presence_sensor \| 1u/i, label: "Screek 1U", kind: "mmwave", note: "The 1U has no zones. It reports moving and still targets and how far away they are." },
  { match: /^sensy-one \| s1 mmwave sensor/i, label: "Sensy-One S1", kind: "mmwave", zones: { zones: 3, exclusions: 1 } },
  { match: /athom.* \| athom presence sensor/i, label: "Athom presence", kind: "mmwave", note: "The Athom has no zones. It has an mmWave sensor, a PIR sensor and an occupancy output that combines them. Range and sensitivity are under Settings." },
  { match: /^aqara \| presence sensor fp1/i, label: "Aqara FP1", kind: "mmwave", note: "Regions on the FP1 are drawn in Zigbee2MQTT, not through Home Assistant. Approach distance and sensitivity are under Settings.", link: "zigbee" },
  { match: /^aqara \| motion sensor/i, label: "Aqara motion", kind: "motion" },
  { match: /^philips \| hue motion sensor/i, label: "Hue motion", kind: "motion" },
  { match: /^ring \| 4sp1sz/i, label: "Ring motion detector", kind: "motion" },
  { match: /^ring \| 4ak1sz/i, label: "Ring keypad", kind: "motion" },
  { match: /^abode \| occupancy/i, label: "Abode motion", kind: "motion" },
  { match: /^ecobee \| /i, label: "ecobee occupancy", kind: "motion" },
  { match: /^aeon labs \| zw100/i, label: "Aeotec MultiSensor 6", kind: "motion" },
  { match: /^ratgdo \| /i, label: "ratgdo opener", kind: "motion" },
];

const DETECT_CLASSES = new Set(["motion", "occupancy", "presence", "moving"]);
const DETECT_RE = /(presence|motion|occupan|movement|moving|still_target|mmwave|pir)/;
const CAMERA_PLATFORMS = new Set([
  "frigate", "reolink", "dahua", "amcrest", "unifiprotect", "ring", "blueiris",
  "onvif", "generic", "browser_mod", "tapo_control", "synology_dsm",
  // Phones and kiosk tablets report camera motion, not room presence.
  "mobile_app", "fully_kiosk",
]);
const CAMERA_RE = /camera|doorbell|tablet|kiosk/i;
// For a model not in MODELS: guessed from its manufacturer and model, never the name you gave it.
const MMWAVE_RE = /mmwave|presence|radar|ld2\d{3}|\bfp[12]\b|human/i;
const TO_MM = { mm: 1, cm: 10, m: 1000, in: 25.4, ft: 304.8 };
const SNAP_MM = 50;

/* ---------- DOM helpers ---------- */

const SVGNS = "http://www.w3.org/2000/svg";
function build(ns, tag, attrs, kids) {
  const el = ns ? document.createElementNS(ns, tag) : document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === "class") el.setAttribute("class", v);
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of [].concat(kids ?? []).flat(Infinity)) {
    if (kid === null || kid === undefined || kid === false) continue;
    el.appendChild(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return el;
}
const h = (tag, attrs, kids) => build(null, tag, attrs, kids);
const s = (tag, attrs, kids) => build(SVGNS, tag, attrs, kids);

function setStatus(el, [state, label]) {
  if (el.dataset.state !== state) el.dataset.state = state;
  if (el.textContent !== label) el.textContent = label;
}
function setText(el, text) {
  if (el.textContent !== text) el.textContent = text;
}
function setFieldError(wrap, msg) {
  let err = wrap.querySelector(".field__error");
  if (!msg) {
    wrap.removeAttribute("data-invalid");
    err?.remove();
    return;
  }
  wrap.setAttribute("data-invalid", "");
  if (!err) err = wrap.appendChild(h("span", { class: "field__error" }));
  setText(err, msg);
}

/* ---------- State helpers ---------- */

const num = (st) => {
  const v = parseFloat(st?.state);
  return Number.isFinite(v) ? v : null;
};
const unitOf = (st) => String(st?.attributes?.unit_of_measurement || "").trim();
const toMm = (unit) => TO_MM[unit] ?? 1;

function detectStatus(st) {
  if (!st || st.state === "unavailable") return ["down", "unavailable"];
  if (st.state === "unknown") return ["attention", "unknown"];
  return st.state === "on" ? ["ok", "detected"] : ["off", "clear"];
}

function ago(iso, now) {
  if (!iso) return "";
  const sec = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (sec < 10) return "now";
  if (sec < 60) return `${sec}s ago`;
  if (sec < 3600) return `${Math.floor(sec / 60)}m ago`;
  if (sec < 86400) return `${Math.floor(sec / 3600)}h ago`;
  return `${Math.floor(sec / 86400)}d ago`;
}
function clock(ms) {
  const sec = Math.round(ms / 1000);
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
}

// Sentence case without flattening PIR or mmWave: only Capitalised words drop.
function sentence(text) {
  const out = text
    .replace(/_/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => (/^[A-Z][a-z]+$/.test(w) ? w.toLowerCase() : w))
    .join(" ");
  return out.charAt(0).toUpperCase() + out.slice(1);
}
function shortName(hass, eid, devName) {
  let n = hass.entities[eid]?.name || hass.states[eid]?.attributes?.friendly_name || eid.split(".")[1];
  if (devName && n.toLowerCase().startsWith(devName.toLowerCase())) n = n.slice(devName.length).trim();
  // An entity named after its device has nothing left; its device class says what it is.
  return sentence(n || hass.states[eid]?.attributes?.device_class || "State");
}

function fmtValue(v, step) {
  if (v === null || v === undefined || Number.isNaN(v)) return "";
  const dp = String(step ?? 1).split(".")[1]?.length || 0;
  return Number(v).toFixed(dp);
}
function roundTo(v, step) {
  const st = step || 1;
  return Number((Math.round(v / st) * st).toFixed(String(st).split(".")[1]?.length || 0));
}

/* ---------- Inventory ---------- */

const RECT_A = /_((?:zone|zout|occupancy_mask)_?\d+)_([xy])_(begin|end)$/;
const RECT_B = /_((?:zone|occupancy_mask)_?\d+)_(begin|end)_([xy])$/;
const POLY_PT = /_(zone_?\d+|exclusion_zone)_p(\d+)_([xy])$/;
const POLY_N = /_(zone_?\d+|exclusion_zone)_points_count$/;
const ZONE_GEOM = [RECT_A, RECT_B, POLY_PT, POLY_N];
const TARGET = /_target_?(\d+)_([xy])$/;
const TARGET_ANY = /_target_?\d+_/;

const slug = (text) => String(text || "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");

// An entity's key is the name its device gave it, slugged: "_zone1_x_begin".
// It survives renamed entity ids. Without a registry entry, the entity id stands in.
function keyer(reg, devices) {
  return (eid) => {
    const r = reg?.[eid];
    let k = slug(r?.original_name);
    if (k && !r.has_entity_name) {
      const dn = slug(devices[r.device_id]?.name);
      if (dn && k.startsWith(`${dn}_`)) k = k.slice(dn.length + 1);
    }
    return `_${k || eid.split(".")[1]}`;
  };
}

function modelOf(d) {
  const ident = [d.manufacturer, d.model, d.sw_version].map((v) => v || "").join(" | ");
  return { ident, model: MODELS.find((m) => m.match.test(ident)) || null };
}

function zoneLabel(key) {
  const n = key.match(/(\d+)$/)?.[1];
  if (/zout|mask/.test(key)) return n ? `Exclusion ${n}` : "Exclusion";
  if (/exclusion/.test(key)) return "Exclusion";
  return n ? `Zone ${n}` : sentence(key);
}

function zoneProfile(hass, ids, key) {
  const zones = new Map();
  const zone = (zk, type) => {
    if (!zones.has(zk)) {
      zones.set(zk, {
        key: zk, type, label: zoneLabel(zk), exclude: /zout|exclusion|mask/.test(zk),
        rect: {}, pts: [], params: [],
      });
    }
    return zones.get(zk);
  };
  for (const id of ids) {
    if (!id.startsWith("number.")) continue;
    const k = key(id);
    let m;
    if ((m = k.match(RECT_A))) zone(m[1], "rect").rect[`${m[2]}_${m[3]}`] = id;
    else if ((m = k.match(RECT_B))) zone(m[1], "rect").rect[`${m[3]}_${m[2]}`] = id;
    else if ((m = k.match(POLY_PT))) (zone(m[1], "poly").pts[+m[2] - 1] ||= {})[m[3]] = id;
    else if ((m = k.match(POLY_N))) zone(m[1], "poly").count = id;
  }
  for (const [zk, z] of zones) {
    const whole = z.type === "rect"
      ? ["x_begin", "x_end", "y_begin", "y_end"].every((c) => z.rect[c])
      : z.count && z.pts.length && z.pts.every((p) => p?.x && p?.y);
    if (!whole) zones.delete(zk);
  }
  if (!zones.size) return null;

  const used = new Set();
  const geom = (z) => (z.type === "rect" ? Object.values(z.rect) : [z.count, ...z.pts.flatMap((p) => [p.x, p.y])]);
  for (const z of zones.values()) geom(z).forEach((id) => used.add(id));
  for (const z of zones.values()) {
    const tag = `_${z.key}_`;
    for (const id of ids) {
      const k = key(id);
      if (used.has(id) || !k.includes(tag)) continue;
      const dom = id.split(".")[0];
      if (dom === "binary_sensor") {
        if (/movement|moving/.test(k)) z.movement = id;
        else z.presence = id;
        continue; // still listed under Detection
      }
      if (dom === "sensor" && /target_count/.test(k)) z.countSensor = id;
      else if (dom === "switch" && /_enable$/.test(k)) z.enable = id;
      else if (dom === "number") z.params.push(id);
      else continue;
      used.add(id);
    }
  }

  const targets = [];
  for (const id of ids) {
    if (!id.startsWith("sensor.")) continue;
    const k = key(id);
    const m = k.match(TARGET);
    if (m) (targets[+m[1] - 1] ||= { n: +m[1] })[m[2]] = id;
    if (TARGET_ANY.test(k)) used.add(id);
  }

  const first = zones.values().next().value;
  const xId = first.type === "rect" ? first.rect.x_begin : first.pts[0].x;
  const yId = first.type === "rect" ? first.rect.y_begin : first.pts[0].y;
  const xa = hass.states[xId]?.attributes || {};
  const ya = hass.states[yId]?.attributes || {};
  const list = [...zones.values()].sort((a, b) => a.exclude - b.exclude || a.key.localeCompare(b.key, undefined, { numeric: true }));
  return {
    zones: list,
    targets: targets.filter((t) => t && t.x && t.y),
    master: ids.find((id) => id.startsWith("switch.") && /_zone_enable$/.test(key(id))) || null,
    range: ids.find((id) => id.startsWith("number.") && /detection_range|max_distance|farthest/.test(key(id))) || null,
    unit: unitOf(hass.states[xId]) || "mm",
    step: xa.step || 1,
    bounds: { xmin: xa.min ?? -4000, xmax: xa.max ?? 4000, ymin: ya.min ?? 0, ymax: ya.max ?? 6000 },
    used,
  };
}

function isDetect(hass, e, key) {
  if (!e.entity_id.startsWith("binary_sensor.") || e.entity_category === "diagnostic") return false;
  const dc = hass.states[e.entity_id]?.attributes?.device_class;
  if (dc) return DETECT_CLASSES.has(dc);
  // No class: judge by the entity's own name, not the device's ("Presence Sensor Button" is a button).
  return DETECT_RE.test(key(e.entity_id));
}

// Every presence and motion device, from the registries. reg is the full entity
// registry (config/entity_registry/list) keyed by entity id, or null.
function inventory(hass, cfg, reg) {
  const exclude = new Set(cfg.exclude_devices || []);
  const key = keyer(reg, hass.devices);
  const byDev = {};
  for (const e of Object.values(hass.entities)) if (e.device_id) (byDev[e.device_id] ||= []).push(e);

  const out = [];
  for (const [id, ents] of Object.entries(byDev)) {
    const d = hass.devices[id];
    if (!d || exclude.has(id)) continue;
    const name = d.name_by_user || d.name || id;
    const detectEnts = ents.filter((e) => isDetect(hass, e, key));
    if (!detectEnts.length) continue;
    const { ident, model } = modelOf(d);
    if (ents.some((e) => e.entity_id.startsWith("camera."))) continue;
    if (CAMERA_RE.test(`${ident} | ${d.name || ""} | ${name}`) || detectEnts.every((e) => CAMERA_PLATFORMS.has(e.platform))) continue;

    const ids = ents.map((e) => e.entity_id).sort();
    const zones = zoneProfile(hass, ids, key);
    const used = zones?.used || new Set();
    const cat = (eid) => hass.entities[eid]?.entity_category;
    const dc = (eid) => hass.states[eid]?.attributes?.device_class;
    const batteries = ids.filter((eid) => eid.startsWith("sensor.") && dc(eid) === "battery");
    const battery = batteries.find((eid) => hass.entities[eid]?.platform !== "battery_notes") || batteries[0] || null;
    const detect = detectEnts.map((e) => e.entity_id).sort();
    const zoneLevel = (eid) => /_(zone|zout)_?\d/.test(key(eid));

    // A model that should have zones but shows fewer: say why, so a new unit is fixed at the device.
    const problems = [];
    if (model?.zones) {
      const off = Object.values(reg || {}).filter((r) => r.device_id === id && r.disabled_by && ZONE_GEOM.some((re) => re.test(key(r.entity_id))));
      const inc = zones ? zones.zones.filter((z) => !z.exclude).length : 0;
      const exc = zones ? zones.zones.length - inc : 0;
      const want = model.zones;
      if (off.length) {
        problems.push(`${off.length} zone ${off.length === 1 ? "entity is" : "entities are"} disabled in Home Assistant. Enable them on the device page and they will appear here.`);
      } else if (inc < want.zones || exc < (want.exclusions || 0)) {
        const of = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
        problems.push(`A ${model.label} has ${of(want.zones, "zone")} and ${of(want.exclusions || 0, "exclusion")}; this one shows ${of(inc, "zone")} and ${of(exc, "exclusion")}. Its firmware may be older, or its entities named differently.`);
      }
    }

    out.push({
      id, name, d, ident, model, problems,
      label: model?.label || d.model || detectEnts[0].platform,
      kind: model?.kind || (zones || MMWAVE_RE.test(ident) || ids.some((eid) => /mmwave/.test(key(eid))) ? "mmwave" : "motion"),
      platform: detectEnts[0].platform,
      detect,
      // On the room list, zone-level entities would crowd the row; the detail page shows them all.
      summary: detect.filter((eid) => !zoneLevel(eid)).concat(detect.every(zoneLevel) ? detect : []),
      readings: ids.filter((eid) => eid.startsWith("sensor.") && cat(eid) !== "diagnostic" && !used.has(eid) && eid !== battery),
      settings: ids.filter((eid) => /^(number|select|switch)\./.test(eid) && cat(eid) !== "diagnostic" && !used.has(eid)),
      battery,
      zones,
    });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/* ---------- Home Assistant look ---------- */

// Built on HA's theme variables so it follows the active theme and dark mode. Of HA's own
// elements only ha-icon is used: the sidebar always loads it, the rest load with their panels.
const CSS = `
:host {
  display: flex; flex-direction: column; height: 100%;
  background: var(--primary-background-color);
  color: var(--primary-text-color);
  font-family: var(--ha-font-family-body, Roboto, Noto, sans-serif);
  font-size: var(--ha-font-size-m, 14px);
  line-height: var(--ha-line-height-normal, 1.6);
  -webkit-font-smoothing: var(--ha-font-smoothing, antialiased);
}
* { box-sizing: border-box; }
[hidden] { display: none !important; }
a { color: var(--primary-color); }
.mono { font-family: var(--ha-font-family-code, monospace); }
.secondary { color: var(--secondary-text-color); }
.attn { color: var(--ha-color-on-warning-normal, var(--warning-color)); }

.toolbar {
  flex: none; display: flex; align-items: center; gap: var(--ha-space-1, 4px);
  height: var(--header-height, 56px); box-sizing: content-box;
  padding: var(--safe-area-inset-top, 0px) var(--ha-space-3, 12px) 0;
  background-color: var(--app-header-background-color);
  color: var(--app-header-text-color, white);
  border-bottom: var(--app-header-border-bottom, none);
  font-size: var(--ha-font-size-xl, 20px);
  font-weight: var(--ha-font-weight-normal, 400);
}
.main-title { flex: 1; min-width: 0; margin-inline-start: var(--ha-space-6, 24px); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.icon-btn + .main-title { margin-inline-start: var(--ha-space-2, 8px); }
.icon-btn {
  display: inline-flex; align-items: center; justify-content: center; flex: none;
  width: 48px; height: 48px; padding: 0; border: 0; border-radius: 50%;
  background: none; color: inherit; cursor: pointer;
}
.icon-btn:hover, .toolbar .btn:hover { background: color-mix(in srgb, currentColor 12%, transparent); }
.toolbar .btn { color: inherit; }
.content { flex: 1; min-height: 0; overflow-y: auto; }
.page { max-width: 1040px; margin: 0 auto; padding: var(--ha-space-4, 16px); display: flex; flex-direction: column; gap: var(--ha-space-4, 16px); }
.intro { margin: 0; color: var(--secondary-text-color); }

.card {
  background: var(--ha-card-background, var(--card-background-color, #fff));
  border: var(--ha-card-border-width, 1px) solid var(--ha-card-border-color, var(--divider-color, #e0e0e0));
  border-radius: var(--ha-card-border-radius, var(--ha-border-radius-lg, 12px));
  box-shadow: var(--ha-card-box-shadow, none);
  color: var(--primary-text-color);
}
.card-header { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ha-space-1, 4px) var(--ha-space-2, 8px); padding: var(--ha-space-4, 16px) var(--ha-space-4, 16px) var(--ha-space-2, 8px); }
.card-header h2 { margin: 0; font-size: var(--ha-card-header-font-size, var(--ha-font-size-2xl, 24px)); font-weight: var(--ha-font-weight-normal, 400); line-height: var(--ha-line-height-condensed, 1.2); }
.card-content { padding: 0 var(--ha-space-4, 16px) var(--ha-space-4, 16px); }
.card-content.flush { padding: 0 0 var(--ha-space-2, 8px); }
.card-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: var(--ha-space-2, 8px); padding: var(--ha-space-2, 8px) var(--ha-space-4, 16px); border-top: 1px solid var(--divider-color); }
.count { color: var(--secondary-text-color); font-size: var(--ha-font-size-l, 16px); }
.room-result { margin-inline-start: auto; display: inline-flex; align-items: center; gap: var(--ha-space-2, 8px); color: var(--secondary-text-color); }
.lede { margin: 0 0 var(--ha-space-4, 16px); color: var(--secondary-text-color); max-width: 72ch; }
.card-content.flush > .lede { padding: 0 var(--ha-space-4, 16px); }
.note { margin: 0; padding: 0 var(--ha-space-1, 4px); color: var(--secondary-text-color); }
.floor { display: flex; align-items: baseline; gap: var(--ha-space-2, 8px); margin: var(--ha-space-2, 8px) var(--ha-space-1, 4px) 0; }
.floor h2 { margin: 0; font-size: var(--ha-font-size-xl, 20px); font-weight: var(--ha-font-weight-medium, 500); }

.rows { display: flex; flex-direction: column; }
.row {
  display: grid; grid-template-columns: 40px minmax(0, 1.1fr) minmax(0, 1.6fr) 6.5rem;
  gap: var(--ha-space-1, 4px) var(--ha-space-3, 12px); align-items: center;
  min-height: 56px; padding: var(--ha-space-2, 8px) var(--ha-space-4, 16px);
  color: inherit; text-decoration: none;
}
a.row:hover { background: var(--ha-color-fill-neutral-quiet-resting, rgba(127, 127, 127, 0.08)); }
a.row:focus-visible { outline: 2px solid var(--primary-color); outline-offset: -2px; }
.walking .row { grid-template-columns: 40px minmax(0, 1.1fr) minmax(0, 1.6fr) 6.5rem 8.5rem; }
.row--plain { grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr) 6.5rem; }
.row__icon { display: flex; justify-content: center; color: var(--state-icon-color, #44739e); }
.row__icon[data-on] { color: var(--state-binary_sensor-active-color, var(--state-active-color, var(--amber-color, #ffc107))); }
.row__who { min-width: 0; }
.row__name { font-size: var(--ha-font-size-l, 16px); overflow-wrap: anywhere; }
.row__meta { color: var(--secondary-text-color); overflow-wrap: anywhere; }
.row__states { display: flex; flex-wrap: wrap; gap: var(--ha-space-1, 4px) var(--ha-space-4, 16px); min-width: 0; }
.row__when { color: var(--secondary-text-color); text-align: end; }
.row__walk { display: flex; justify-content: flex-end; }

.status { display: inline-flex; align-items: center; gap: 6px; color: var(--secondary-text-color); }
.status::before { content: ""; flex: none; width: 8px; height: 8px; border-radius: 50%; background: var(--disabled-color, #bdbdbd); }
.status[data-state="ok"] { color: var(--primary-text-color); }
.status[data-state="ok"]::before { background: var(--state-binary_sensor-active-color, var(--state-active-color, var(--amber-color, #ffc107))); }
.status[data-state="attention"]::before { background: var(--warning-color, #ffa600); }
.status[data-state="down"] { color: var(--error-color, #db4437); }
.status[data-state="down"]::before { background: var(--error-color, #db4437); }

.btn {
  display: inline-flex; align-items: center; justify-content: center; gap: var(--ha-space-2, 8px);
  height: 40px; padding: 0 var(--ha-space-4, 16px); border: 0;
  border-radius: var(--ha-button-border-radius, var(--ha-border-radius-pill, 9999px));
  font: inherit; font-size: var(--ha-font-size-m, 14px); font-weight: var(--ha-font-weight-action, 500);
  white-space: nowrap; text-decoration: none; cursor: pointer;
  background: transparent; color: var(--ha-color-on-primary-normal, var(--primary-color));
}
.btn:hover { background: var(--ha-color-fill-primary-quiet-hover, rgba(3, 169, 244, 0.12)); }
.btn:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; }
.btn[data-variant="filled"] { background: var(--ha-color-fill-primary-loud-resting, var(--primary-color)); color: var(--ha-color-on-primary-loud, var(--text-primary-color, #fff)); }
.btn[data-variant="filled"]:hover { background: var(--ha-color-fill-primary-loud-hover, var(--primary-color)); }
.btn[data-variant="tonal"] { background: var(--ha-color-fill-primary-normal-resting, rgba(3, 169, 244, 0.16)); }
.btn[data-variant="danger"] { background: var(--ha-color-fill-danger-loud-resting, var(--error-color)); color: var(--ha-color-on-danger-loud, #fff); }
.btn[data-size="sm"] { height: 32px; padding: 0 var(--ha-space-3, 12px); }
.btn:disabled { cursor: default; background: transparent; color: var(--disabled-text-color, #bdbdbd); }
.btn[data-variant]:disabled { background: var(--ha-color-fill-disabled-loud-resting, var(--disabled-color, #bdbdbd)); color: var(--ha-color-on-disabled-loud, #fff); }

.form { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: var(--ha-space-4, 16px); }
.form > .wide { grid-column: 1 / -1; }
.field { display: flex; flex-direction: column; gap: var(--ha-space-1, 4px); min-width: 0; }
.field__label { font-size: var(--ha-font-size-s, 12px); color: var(--secondary-text-color); }
.field__control {
  width: 100%; height: 48px; padding: 0 var(--ha-space-3, 12px);
  font: inherit; font-size: var(--ha-font-size-l, 16px); color: var(--primary-text-color);
  background: var(--ha-color-form-background, var(--mdc-text-field-fill-color, #f5f5f5));
  border: 0; border-radius: var(--ha-border-radius-sm, 4px) var(--ha-border-radius-sm, 4px) 0 0;
  box-shadow: inset 0 -1px 0 var(--secondary-text-color); outline: none;
}
.field__control:focus { box-shadow: inset 0 -2px 0 var(--primary-color); }
.field[data-invalid] .field__control { box-shadow: inset 0 -2px 0 var(--error-color); }
.field__hint { font-size: var(--ha-font-size-s, 12px); color: var(--secondary-text-color); }
.field__error { font-size: var(--ha-font-size-s, 12px); color: var(--error-color); }
.field--switch { flex-direction: row; align-items: center; justify-content: space-between; gap: var(--ha-space-4, 16px); min-height: 48px; cursor: pointer; }
.field--switch .field__label { font-size: var(--ha-font-size-m, 14px); color: var(--primary-text-color); }
.switch { position: relative; flex: none; width: 36px; height: 20px; }
.switch input { position: absolute; inset: 0; z-index: 1; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: pointer; }
.switch__track { position: absolute; inset: 3px 0; border-radius: 7px; background: var(--switch-unchecked-track-color, #9e9e9e); opacity: 0.5; }
.switch__thumb { position: absolute; top: 0; left: 0; width: 20px; height: 20px; border-radius: 50%; background: var(--switch-unchecked-button-color, #fafafa); box-shadow: 0 1px 3px rgba(0, 0, 0, 0.4); transition: transform 0.15s; }
.switch input:checked ~ .switch__track { background: var(--switch-checked-track-color, var(--primary-color)); }
.switch input:checked ~ .switch__thumb { transform: translateX(16px); background: var(--switch-checked-button-color, var(--primary-color)); }
.switch input:focus-visible ~ .switch__thumb { outline: 2px solid var(--primary-color); outline-offset: 2px; }

.alert { display: flex; gap: var(--ha-space-3, 12px); padding: var(--ha-space-3, 12px) var(--ha-space-4, 16px); border-radius: var(--ha-border-radius-md, 8px); background: var(--ha-color-fill-warning-quiet-resting, rgba(255, 166, 0, 0.12)); }
.alert > ha-icon { flex: none; color: var(--warning-color, #ffa600); }
.alert[data-kind="error"] { background: var(--ha-color-fill-danger-quiet-resting, rgba(219, 68, 55, 0.12)); }
.alert[data-kind="error"] > ha-icon { color: var(--error-color, #db4437); }
.alert__title { font-weight: var(--ha-font-weight-medium, 500); }
.alert ul { margin: var(--ha-space-1, 4px) 0 0; padding-inline-start: var(--ha-space-5, 20px); }
.alert + .alert, .alert + .editor { margin-top: var(--ha-space-3, 12px); }

.columns { display: grid; grid-template-columns: minmax(0, 1fr) 320px; gap: var(--ha-space-4, 16px); align-items: start; }
.col { display: flex; flex-direction: column; gap: var(--ha-space-4, 16px); min-width: 0; }
.facts { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: var(--ha-space-2, 8px) var(--ha-space-4, 16px); margin: 0; }
.facts dt { color: var(--secondary-text-color); }
.facts dd { margin: 0; overflow-wrap: anywhere; }
.savebar {
  position: sticky; bottom: var(--ha-space-4, 16px); z-index: 2;
  display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: var(--ha-space-2, 8px);
  padding: var(--ha-space-2, 8px) var(--ha-space-2, 8px) var(--ha-space-2, 8px) var(--ha-space-5, 20px);
  background: var(--card-background-color, #fff); border: 1px solid var(--divider-color);
  border-radius: var(--ha-border-radius-pill, 9999px);
  box-shadow: var(--ha-box-shadow-l, 0 4px 16px rgba(0, 0, 0, 0.18));
}
.savebar__text { margin-inline-end: auto; color: var(--ha-color-on-warning-normal, var(--warning-color)); }

dialog {
  width: min(480px, calc(100vw - 32px)); padding: var(--ha-space-6, 24px); border: 0;
  border-radius: var(--ha-dialog-border-radius, var(--ha-border-radius-3xl, 24px));
  background: var(--ha-dialog-surface-background, var(--card-background-color, #fff));
  color: var(--primary-text-color);
}
dialog::backdrop { background: rgba(0, 0, 0, 0.32); }
.dialog__title { margin: 0 0 var(--ha-space-4, 16px); font-size: var(--ha-font-size-2xl, 24px); font-weight: var(--ha-font-weight-normal, 400); }
.dialog__body p { margin: 0; color: var(--secondary-text-color); }
.dialog__actions { display: flex; justify-content: flex-end; gap: var(--ha-space-2, 8px); margin-top: var(--ha-space-6, 24px); }

.map-wrap { margin-bottom: var(--ha-space-4, 16px); }
.map { display: block; width: 100%; max-width: 680px; height: auto; touch-action: none; user-select: none; -webkit-user-select: none; border: 1px solid var(--divider-color); border-radius: var(--ha-border-radius-md, 8px); background: var(--primary-background-color); }
.map .grid line { stroke: var(--divider-color); vector-effect: non-scaling-stroke; }
.map .grid text { fill: var(--secondary-text-color); font-family: var(--ha-font-family-body, Roboto, sans-serif); }
.map .fov { fill: none; stroke: var(--secondary-text-color); stroke-opacity: 0.6; stroke-dasharray: 4 4; vector-effect: non-scaling-stroke; }
.map .sensor { fill: var(--primary-color); }
.map .zone { fill: transparent; stroke: var(--secondary-text-color); stroke-width: 1.5; vector-effect: non-scaling-stroke; cursor: move; }
.map .zone[data-excl] { fill: var(--ha-color-fill-neutral-normal-resting, rgba(127, 127, 127, 0.15)); stroke-dasharray: 6 4; }
.map .zone[data-occ] { stroke: var(--success-color, #43a047); stroke-width: 2; }
.map .zone[data-sel] { fill: var(--ha-color-fill-primary-quiet-resting, rgba(3, 169, 244, 0.12)); stroke: var(--primary-color); stroke-width: 2; }
.map .zone__label { fill: var(--primary-text-color); font-family: var(--ha-font-family-body, Roboto, sans-serif); font-weight: 500; pointer-events: none; }
.map .handle { fill: var(--card-background-color, #fff); stroke: var(--primary-color); stroke-width: 2; vector-effect: non-scaling-stroke; cursor: grab; }
.map .target circle { fill: var(--primary-text-color); }
.map .target text { fill: var(--card-background-color, #fff); font-family: var(--ha-font-family-body, Roboto, sans-serif); text-anchor: middle; dominant-baseline: central; pointer-events: none; }
.readout { display: flex; flex-wrap: wrap; gap: var(--ha-space-1, 4px) var(--ha-space-5, 20px); margin-top: var(--ha-space-2, 8px); font-family: var(--ha-font-family-code, monospace); font-size: var(--ha-font-size-s, 12px); color: var(--secondary-text-color); }
.zoneitem { padding: var(--ha-space-4, 16px) 0; border-top: 1px solid var(--divider-color); }
.zoneitem:last-child { padding-bottom: 0; }
.zoneitem__head { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ha-space-1, 4px) var(--ha-space-4, 16px); margin-bottom: var(--ha-space-3, 12px); }
.zoneitem__head h3 { margin: 0; font-size: var(--ha-font-size-l, 16px); font-weight: var(--ha-font-weight-medium, 500); cursor: pointer; }
.zoneitem[data-sel] .zoneitem__head h3 { color: var(--primary-color); }
.grid4 { display: grid; grid-template-columns: repeat(auto-fill, minmax(130px, 1fr)); gap: var(--ha-space-3, 12px) var(--ha-space-4, 16px); }
.grid4.extra { margin-top: var(--ha-space-4, 16px); }
.point { display: grid; grid-template-columns: 3rem minmax(0, 1fr) minmax(0, 1fr) auto; gap: var(--ha-space-3, 12px); align-items: end; }
.point + .point { margin-top: var(--ha-space-2, 8px); }
.point__n { font-family: var(--ha-font-family-code, monospace); color: var(--secondary-text-color); padding-bottom: 14px; }
.point .btn { margin-bottom: 4px; }
.actions-inline { display: flex; flex-wrap: wrap; gap: var(--ha-space-2, 8px); margin-top: var(--ha-space-3, 12px); }

@media (max-width: 900px) {
  .columns { grid-template-columns: minmax(0, 1fr); }
}
@media (max-width: 599px) {
  .page { padding: var(--ha-space-2, 8px); gap: var(--ha-space-2, 8px); }
  .row, .walking .row { grid-template-columns: 40px minmax(0, 1fr); }
  .row:not(.row--plain) > :nth-child(n + 3) { grid-column: 2; }
  .row--plain { grid-template-columns: minmax(0, 1fr); }
  .row__when { text-align: start; }
  .row__walk { justify-content: flex-start; }
  .point { grid-template-columns: 2.5rem minmax(0, 1fr) minmax(0, 1fr); }
  .point .btn { grid-column: 2 / -1; justify-self: start; }
}
`;

const icon = (name) => h("ha-icon", { icon: name });

const UI = {
  Button({ label, variant, size, onClick, href, target, disabled }) {
    const attrs = { class: "btn", "data-variant": variant || null, "data-size": size || null };
    if (href) return h("a", { ...attrs, href, target: target || null, rel: target ? "noreferrer" : null }, label);
    const b = h("button", { ...attrs, type: "button", onclick: onClick }, label);
    b.disabled = !!disabled;
    return b;
  },
  // Returns the wrapping label; .input is the input or select (a label already has a read-only .control).
  Field({ label, type, value, checked, options, hint, mono, onInput }) {
    let control;
    if (type === "checkbox") {
      control = h("input", { type: "checkbox", role: "switch", onchange: onInput });
      control.checked = !!checked;
      const wrap = h("label", { class: "field field--switch" }, [
        h("span", { class: "field__label" }, label),
        h("span", { class: "switch" }, [control, h("span", { class: "switch__track" }), h("span", { class: "switch__thumb" })]),
      ]);
      wrap.input = control;
      return wrap;
    }
    if (type === "select") {
      control = h("select", { class: "field__control", onchange: onInput }, (options || []).map((o) => h("option", { value: o.value }, o.label)));
    } else {
      control = h("input", { class: `field__control${mono ? " mono" : ""}`, type: type || "text", inputmode: type === "number" ? "decimal" : null, oninput: onInput });
    }
    control.value = value ?? "";
    const wrap = h("label", { class: "field" }, [h("span", { class: "field__label" }, label), control, hint ? h("span", { class: "field__hint" }, hint) : null]);
    wrap.input = control;
    return wrap;
  },
  Status({ state, label }) {
    return h("span", { class: "status", "data-state": state }, label);
  },
  Count({ value }) {
    return h("span", { class: "count" }, String(value));
  },
  Alert({ kind, title }, kids) {
    return h("div", { class: "alert", "data-kind": kind || null, role: kind === "error" ? "alert" : null }, [
      icon(kind === "error" ? "mdi:alert-circle-outline" : "mdi:alert-outline"),
      h("div", null, [title ? h("div", { class: "alert__title" }, title) : null, kids]),
    ]);
  },
  Card({ title, aside, actions, flush }, kids) {
    return h("section", { class: "card" }, [
      title ? h("div", { class: "card-header" }, [h("h2", null, title), aside]) : null,
      h("div", { class: `card-content${flush ? " flush" : ""}` }, kids),
      actions ? h("div", { class: "card-actions" }, actions) : null,
    ]);
  },
};

/* ---------- Zone editor ---------- */

class ZoneEditor {
  constructor(panel, dev) {
    this.panel = panel;
    this.dev = dev;
    this.p = dev.zones;
    this.sel = this.p.zones[0].key;
    this.ctl = {};
    this.drag = null;
    this.sig = "";
    const b = this.p.bounds;
    this.mmPer = toMm(this.p.unit); // device units → mm
    this.gridStep = 1000 / this.mmPer; // 1 m in device units
    this.snap = Math.max(this.p.step, SNAP_MM / this.mmPer);
    this.pad = (b.xmax - b.xmin) * 0.04;
    this.px = (b.xmax - b.xmin + 2 * this.pad) / 680; // device units per CSS px at full width
    this.el = h("div", { class: "editor" });
    this.render();
  }

  v(eid) { return this.panel.value(this.dev, eid); }
  set(eid, val) { this.panel.setDraft(this.dev, eid, val); }
  zone(key) { return this.p.zones.find((z) => z.key === key); }
  count(z) { return Math.max(0, Math.min(z.pts.length, Math.round(this.v(z.count) ?? 0))); }

  liveTargets(hass) {
    return this.p.targets.map((t) => {
      const sx = hass.states[t.x], sy = hass.states[t.y];
      const x = num(sx), y = num(sy);
      const k = toMm(unitOf(sx) || this.p.unit) / this.mmPer;
      const on = x !== null && y !== null && (x !== 0 || y !== 0);
      return { n: t.n, on, x: on ? x * k : null, y: on ? y * k : null };
    });
  }

  inside(z, x, y) {
    if (z.type === "rect") {
      const r = this.rectOf(z);
      return x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
    }
    const pts = this.pointsOf(z);
    let inn = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = pts[i], [xj, yj] = pts[j];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inn = !inn;
    }
    return pts.length >= 3 && inn;
  }

  rectOf(z) {
    const xb = this.v(z.rect.x_begin), xe = this.v(z.rect.x_end);
    const yb = this.v(z.rect.y_begin), ye = this.v(z.rect.y_end);
    return { x: Math.min(xb, xe), y: Math.min(yb, ye), w: Math.abs(xe - xb), h: Math.abs(ye - yb) };
  }
  pointsOf(z) {
    return z.pts.slice(0, this.count(z)).map((p) => [this.v(p.x), this.v(p.y)]);
  }

  render() {
    const b = this.p.bounds;
    const pad = this.pad;
    const fs = this.px * 12;
    this.svg = s("svg", {
      class: "map",
      viewBox: `${b.xmin - pad} ${b.ymin - pad} ${b.xmax - b.xmin + 2 * pad} ${b.ymax - b.ymin + 2 * pad}`,
      role: "img",
      "aria-label": `Zone map for ${this.dev.name}. The sensor is at the top; distance grows downward.`,
    });
    const grid = this.svg.appendChild(s("g", { class: "grid" }));
    for (let x = Math.ceil(b.xmin / this.gridStep) * this.gridStep; x <= b.xmax; x += this.gridStep) {
      grid.appendChild(s("line", { x1: x, y1: b.ymin, x2: x, y2: b.ymax }));
    }
    for (let y = Math.ceil(b.ymin / this.gridStep) * this.gridStep; y <= b.ymax; y += this.gridStep) {
      grid.appendChild(s("line", { x1: b.xmin, y1: y, x2: b.xmax, y2: y }));
      if (y > 0) grid.appendChild(s("text", { x: b.xmin + fs * 0.4, y: y - fs * 0.35, "font-size": fs }, `${Math.round((y * this.mmPer) / 1000)} m`));
    }
    // LD2450-class radars see about 60° either side of straight ahead.
    const r = this.panel.value(this.dev, this.p.range) ?? b.ymax;
    const rr = this.p.range ? r * (toMm(unitOf(this.panel.hass.states[this.p.range])) / this.mmPer) : r;
    const a = (60 * Math.PI) / 180;
    this.svg.appendChild(s("path", {
      class: "fov",
      d: `M0 0 L${-rr * Math.sin(a)} ${rr * Math.cos(a)} A${rr} ${rr} 0 0 0 ${rr * Math.sin(a)} ${rr * Math.cos(a)} Z`,
    }));
    this.svg.appendChild(s("circle", { class: "sensor", cx: 0, cy: 0, r: this.px * 6 }));
    this.zoneLayer = this.svg.appendChild(s("g"));
    this.handleLayer = this.svg.appendChild(s("g"));
    this.targetLayer = this.svg.appendChild(s("g"));
    this.svg.addEventListener("pointerdown", (e) => this.onDown(e));
    this.svg.addEventListener("pointermove", (e) => this.onMove(e));
    this.svg.addEventListener("pointerup", (e) => this.onUp(e));
    this.svg.addEventListener("pointercancel", (e) => this.onUp(e));

    this.readout = h("div", { class: "readout", "aria-live": "off" });
    this.masterNote = UI.Alert({}, h("span"));
    this.masterNote.hidden = true;
    this.list = h("div", { class: "zones" });
    this.el.replaceChildren(
      h("p", { class: "lede" }, "Drag a zone to move it or a corner to reshape it, or type the values. Dots are the people the sensor sees now. Nothing reaches the sensor until you save."),
      h("div", { class: "map-wrap" }, [this.svg, this.readout]),
      this.masterNote,
      this.list,
    );
    this.renderList();
    this.draw();
  }

  renderList() {
    const hass = this.panel.hass;
    this.ctl = {};
    this.zoneStatus = {};
    const unit = this.p.unit;
    const b = this.p.bounds;
    const items = this.p.zones.map((z) => {
      const item = h("div", { class: "zoneitem", "data-key": z.key, "data-sel": z.key === this.sel || null });
      const st = z.presence ? UI.Status({ state: "off", label: "clear" }) : null;
      const cnt = h("span", { class: "secondary" });
      const map = h("span", { class: "secondary" });
      this.zoneStatus[z.key] = { st, cnt, map };
      item.appendChild(h("div", { class: "zoneitem__head" }, [
        h("h3", { onclick: () => this.select(z.key) }, z.label),
        st, cnt, map,
      ]));

      const numField = (eid, label, min, max) => {
        const sta = hass.states[eid];
        const step = sta?.attributes?.step ?? this.p.step;
        const f = UI.Field({
          label, type: "number", mono: true, value: fmtValue(this.v(eid), step),
          hint: `${min ?? sta?.attributes?.min} to ${max ?? sta?.attributes?.max} ${unitOf(sta) || unit}`,
          onInput: (e) => {
            const val = parseFloat(e.target.value);
            this.set(eid, Number.isFinite(val) ? val : NaN);
            this.draw();
          },
        });
        f.input.step = step;
        this.ctl[eid] = f;
        return f;
      };

      if (z.type === "rect") {
        item.appendChild(h("div", { class: "grid4" }, [
          numField(z.rect.x_begin, "X begin", b.xmin, b.xmax),
          numField(z.rect.x_end, "X end", b.xmin, b.xmax),
          numField(z.rect.y_begin, "Y begin", b.ymin, b.ymax),
          numField(z.rect.y_end, "Y end", b.ymin, b.ymax),
        ]));
        if (this.p.targets.length) {
          item.appendChild(h("div", { class: "actions-inline" }, UI.Button({
            label: "Stretch to target 1", size: "sm",
            onClick: () => this.stretch(z),
          })));
        }
      } else {
        const n = this.count(z);
        if (!n) item.appendChild(h("p", { class: "lede" }, "Not set. Add at least three points to draw this zone."));
        for (let i = 0; i < n; i++) {
          const p = z.pts[i];
          item.appendChild(h("div", { class: "point" }, [
            h("span", { class: "point__n" }, `p${i + 1}`),
            numField(p.x, "X", b.xmin, b.xmax),
            numField(p.y, "Y", b.ymin, b.ymax),
            UI.Button({ label: "Remove", size: "sm", onClick: () => this.removePoint(z, i) }),
          ]));
        }
        const full = n >= z.pts.length;
        item.appendChild(h("div", { class: "actions-inline" }, [
          UI.Button({ label: "Add point", variant: "tonal", size: "sm", disabled: full, onClick: () => this.addPoint(z, false) }),
          this.p.targets.length
            ? UI.Button({ label: "Add point at target 1", size: "sm", disabled: full, onClick: () => this.addPoint(z, true) })
            : null,
        ]));
      }

      const extra = [];
      if (z.enable) {
        const f = UI.Field({
          label: "Zone on", type: "checkbox", checked: this.v(z.enable),
          onInput: (e) => this.set(z.enable, e.target.checked),
        });
        this.ctl[z.enable] = f;
        extra.push(f);
      }
      for (const eid of z.params) {
        const sta = hass.states[eid];
        const label = sentence(shortName(hass, eid, this.dev.name).replace(/^(zone|zout)\s?\d+\s+/i, "")) || "Value";
        extra.push(numField(eid, label, sta?.attributes?.min, sta?.attributes?.max));
      }
      if (extra.length) item.appendChild(h("div", { class: "grid4 extra" }, extra));
      return item;
    });
    this.list.replaceChildren(...items);
  }

  select(key) {
    this.sel = key;
    for (const el of this.list.children) el.toggleAttribute("data-sel", el.dataset.key === key);
    this.draw();
  }

  stretch(z) {
    const t = this.liveTargets(this.panel.hass).find((x) => x.on);
    if (!t) return this.panel.flash("No target is in view. Stand where the zone should reach, then try again.");
    const r = this.rectOf(z);
    const xb = Math.min(r.x, t.x), xe = Math.max(r.x + r.w, t.x);
    const yb = Math.min(r.y, t.y), ye = Math.max(r.y + r.h, t.y);
    this.set(z.rect.x_begin, roundTo(xb, this.p.step));
    this.set(z.rect.x_end, roundTo(xe, this.p.step));
    this.set(z.rect.y_begin, roundTo(yb, this.p.step));
    this.set(z.rect.y_end, roundTo(ye, this.p.step));
    this.sync();
    this.draw();
  }

  addPoint(z, atTarget) {
    const n = this.count(z);
    if (n >= z.pts.length) return;
    let pos;
    if (atTarget) {
      const t = this.liveTargets(this.panel.hass).find((x) => x.on);
      if (!t) return this.panel.flash("No target is in view. Stand on the corner you want, then try again.");
      pos = [t.x, t.y];
    } else {
      const pts = this.pointsOf(z);
      const g = this.gridStep;
      if (n === 0) pos = [-g / 2, g];
      else if (n === 1) pos = [pts[0][0] + g, pts[0][1]];
      else if (n === 2) pos = [pts[1][0], pts[1][1] + g];
      else pos = [(pts[n - 1][0] + pts[0][0]) / 2, (pts[n - 1][1] + pts[0][1]) / 2];
    }
    const b = this.p.bounds;
    this.set(z.pts[n].x, roundTo(Math.min(b.xmax, Math.max(b.xmin, pos[0])), this.p.step));
    this.set(z.pts[n].y, roundTo(Math.min(b.ymax, Math.max(b.ymin, pos[1])), this.p.step));
    this.set(z.count, n + 1);
    this.sel = z.key;
    this.renderList();
    this.draw();
  }

  removePoint(z, i) {
    const n = this.count(z);
    for (let j = i; j < n - 1; j++) {
      this.set(z.pts[j].x, this.v(z.pts[j + 1].x));
      this.set(z.pts[j].y, this.v(z.pts[j + 1].y));
    }
    this.set(z.count, n - 1);
    this.renderList();
    this.draw();
  }

  /* Map drawing */

  draw() {
    const fs = this.px * 13;
    const hr = this.px * 7;
    const hass = this.panel.hass;
    this.zoneLayer.replaceChildren();
    this.handleLayer.replaceChildren();
    for (const z of this.p.zones) {
      const occ = z.presence && hass.states[z.presence]?.state === "on";
      const attrs = { class: "zone", "data-key": z.key, "data-h": "body", "data-excl": z.exclude || null, "data-occ": occ || null, "data-sel": z.key === this.sel || null };
      let handles = [];
      let lx, ly;
      if (z.type === "rect") {
        const r = this.rectOf(z);
        if ([r.x, r.y, r.w, r.h].some((v) => !Number.isFinite(v))) continue;
        this.zoneLayer.appendChild(s("rect", { ...attrs, x: r.x, y: r.y, width: r.w, height: r.h }));
        handles = [[r.x, r.y, "c0"], [r.x + r.w, r.y, "c1"], [r.x + r.w, r.y + r.h, "c2"], [r.x, r.y + r.h, "c3"]];
        lx = r.x + fs * 0.5;
        ly = r.y + fs * 1.3;
      } else {
        const pts = this.pointsOf(z);
        if (!pts.length || pts.some((p) => !p.every(Number.isFinite))) continue;
        this.zoneLayer.appendChild(s(pts.length >= 3 ? "polygon" : "polyline", { ...attrs, points: pts.map((p) => p.join(",")).join(" ") }));
        handles = pts.map((p, i) => [p[0], p[1], `p${i}`]);
        lx = pts.reduce((a, p) => a + p[0], 0) / pts.length;
        ly = pts.reduce((a, p) => a + p[1], 0) / pts.length;
      }
      this.zoneLayer.appendChild(s("text", { class: "zone__label", x: lx, y: ly, "font-size": fs, "text-anchor": z.type === "rect" ? "start" : "middle" }, z.label));
      if (z.key === this.sel) {
        for (const [x, y, id] of handles) {
          this.handleLayer.appendChild(s("circle", { class: "handle", cx: x, cy: y, r: hr, "data-key": z.key, "data-h": id }));
        }
      }
    }
    this.sig = this.signature();
  }

  signature() {
    return this.p.zones.map((z) => (z.type === "rect" ? Object.values(z.rect) : [z.count, ...z.pts.flatMap((p) => [p.x, p.y])]).map((eid) => this.v(eid)).join(",")).join(";");
  }

  sync() {
    for (const [eid, f] of Object.entries(this.ctl)) {
      const c = f.input;
      if (this.panel.focused() === c) continue;
      const v = this.v(eid);
      if (c.type === "checkbox") c.checked = !!v;
      else if (!Number.isNaN(v)) c.value = fmtValue(v, c.step);
    }
  }

  svgPoint(e) {
    const pt = this.svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    return pt.matrixTransform(this.svg.getScreenCTM().inverse());
  }
  clampSnap(v, lo, hi) {
    return roundTo(Math.min(hi, Math.max(lo, Math.round(v / this.snap) * this.snap)), this.p.step);
  }

  onDown(e) {
    const t = e.target.closest?.("[data-h]");
    if (!t) return;
    const z = this.zone(t.dataset.key);
    if (!z) return;
    if (z.key !== this.sel) {
      this.select(z.key);
      if (t.dataset.h !== "body") return;
    }
    const start = this.svgPoint(e);
    const orig = z.type === "rect"
      ? Object.fromEntries(Object.entries(z.rect).map(([k, id]) => [k, this.v(id)]))
      : this.pointsOf(z);
    this.drag = { z, h: t.dataset.h, start, orig, moved: false };
    this.svg.setPointerCapture(e.pointerId);
    e.preventDefault();
  }

  onMove(e) {
    if (!this.drag) return;
    const { z, h: hd, start, orig } = this.drag;
    const b = this.p.bounds;
    const pt = this.svgPoint(e);
    const dx = pt.x - start.x, dy = pt.y - start.y;
    if (!this.drag.moved && Math.hypot(dx, dy) < this.px * 3) return;
    this.drag.moved = true;
    const X = (v) => this.clampSnap(v, b.xmin, b.xmax);
    const Y = (v) => this.clampSnap(v, b.ymin, b.ymax);
    if (z.type === "rect") {
      const R = z.rect;
      if (hd === "body") {
        const w = orig.x_end - orig.x_begin, hh = orig.y_end - orig.y_begin;
        const xb = Math.min(b.xmax - Math.max(w, 0), Math.max(b.xmin - Math.min(w, 0), X(orig.x_begin + dx)));
        const yb = Math.min(b.ymax - Math.max(hh, 0), Math.max(b.ymin - Math.min(hh, 0), Y(orig.y_begin + dy)));
        this.set(R.x_begin, xb); this.set(R.x_end, roundTo(xb + w, this.p.step));
        this.set(R.y_begin, yb); this.set(R.y_end, roundTo(yb + hh, this.p.step));
      } else {
        // Corners are named on the drawn rectangle (c0 top left, clockwise), whichever way begin/end run.
        const left = orig.x_begin <= orig.x_end ? "x_begin" : "x_end";
        const right = left === "x_begin" ? "x_end" : "x_begin";
        const top = orig.y_begin <= orig.y_end ? "y_begin" : "y_end";
        const bottom = top === "y_begin" ? "y_end" : "y_begin";
        const xk = hd === "c0" || hd === "c3" ? left : right;
        const yk = hd === "c0" || hd === "c1" ? top : bottom;
        this.set(R[xk], X(pt.x));
        this.set(R[yk], Y(pt.y));
      }
    } else if (hd === "body") {
      orig.forEach(([x, y], i) => { this.set(z.pts[i].x, X(x + dx)); this.set(z.pts[i].y, Y(y + dy)); });
    } else {
      const i = +hd.slice(1);
      this.set(z.pts[i].x, X(pt.x));
      this.set(z.pts[i].y, Y(pt.y));
    }
    this.draw();
    this.sync();
  }

  onUp(e) {
    if (!this.drag) return;
    const { z } = this.drag;
    if (this.svg.hasPointerCapture(e.pointerId)) this.svg.releasePointerCapture(e.pointerId);
    // Keep begin below end so the sensor and the fields agree.
    if (z.type === "rect" && this.drag.moved) {
      for (const ax of ["x", "y"]) {
        const bi = z.rect[`${ax}_begin`], en = z.rect[`${ax}_end`];
        const a = this.v(bi), c = this.v(en);
        if (a > c) { this.set(bi, c); this.set(en, a); }
      }
      this.draw();
      this.sync();
    }
    this.drag = null;
  }

  refresh(hass) {
    if (!this.drag && this.signature() !== this.sig) {
      this.draw();
      this.sync();
    }
    const targets = this.liveTargets(hass);
    const r = this.px * 9;
    this.targetLayer.replaceChildren(...targets.filter((t) => t.on).map((t) =>
      s("g", { class: "target" }, [
        s("circle", { cx: t.x, cy: t.y, r }),
        s("text", { x: t.x, y: t.y, "font-size": r * 1.2 }, String(t.n)),
      ])));
    const k = this.mmPer / 1000;
    const words = targets.map((t) => (t.on ? `target ${t.n}  x ${(t.x * k).toFixed(2)} m  y ${(t.y * k).toFixed(2)} m` : `target ${t.n}  not seen`));
    this.readout.replaceChildren(...words.map((w) => h("span", null, w)));

    for (const z of this.p.zones) {
      const { st, cnt, map } = this.zoneStatus[z.key] || {};
      if (st) {
        const sta = hass.states[z.presence];
        const [state, label] = detectStatus(sta);
        setStatus(st, [state, label === "detected" ? "occupied" : label]);
        const occ = sta?.state === "on";
        this.zoneLayer.querySelector(`.zone[data-key="${z.key}"]`)?.toggleAttribute("data-occ", occ);
      }
      if (cnt && z.countSensor) {
        const n = num(hass.states[z.countSensor]);
        setText(cnt, n === null ? "" : `sensor counts ${n}`);
      }
      if (map && z.type === "poly" && this.count(z) < 3) setText(map, "");
      else if (map) {
        const inn = targets.filter((t) => t.on && this.inside(z, t.x, t.y)).map((t) => t.n);
        setText(map, inn.length ? `map shows target ${inn.join(", ")} inside` : "map shows none inside");
      }
    }
    if (this.p.master) {
      const on = this.v(this.p.master);
      this.masterNote.hidden = !!on;
      setText(this.masterNote.lastChild, "Zones are off on this sensor, so it ignores them. Turn on Zone enable under Settings.");
    }
  }
}

/* ---------- Panel ---------- */

class PresenceAdminPanel extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._drafts = {};
    this._walk = null;
    this._live = [];
    this._built = null;
    this._queued = false;
    this._reg = null;
    this._regFor = null;
    // Links need no handler here: Home Assistant's own click listener on window finds
    // same-origin links through shadow roots and routes them.
    // Home Assistant can set these before this class is defined; send them through the setters.
    for (const p of ["hass", "panel", "route", "narrow"]) {
      if (Object.prototype.hasOwnProperty.call(this, p)) {
        const v = this[p];
        delete this[p];
        this[p] = v;
      }
    }
  }

  set hass(hass) { this._hass = hass; this._queue(); }
  get hass() { return this._hass; }
  set route(route) { this._route = route; this._queue(); }
  set panel(panel) { this._panel = panel; this._cfg = panel?.config || {}; this._queue(); }
  set narrow(narrow) { this._narrow = narrow; this._queue(); }

  connectedCallback() {
    this._tick = setInterval(() => this._refresh(), 5000);
  }
  disconnectedCallback() {
    clearInterval(this._tick);
  }

  focused() { return this.shadowRoot.activeElement; }

  _queue() {
    if (this._queued) return;
    this._queued = true;
    requestAnimationFrame(async () => {
      this._queued = false;
      if (!this._hass) return;
      const hass = this._hass;
      if (hass.entities !== this._regFor) {
        this._regFor = hass.entities;
        await this._loadRegistry();
      }
      const path = this._route?.path || "";
      const key = [path, hass.entities, hass.devices, hass.areas, hass.floors, !!this._narrow, hass.dockedSidebar];
      if (!this._built || key.some((k, i) => k !== this._built[i])) {
        this._built = key;
        this._build();
      }
      this._refresh();
    });
  }

  // The full entity registry carries each entity's original_name (see keyer). Admin only,
  // which this panel is; without it, entities are matched on their ids.
  async _loadRegistry() {
    try {
      const list = await this._hass.callWS({ type: "config/entity_registry/list" });
      this._reg = Object.fromEntries(list.map((r) => [r.entity_id, r]));
    } catch (err) {
      console.warn("presence-admin: entity registry not readable; matching on entity ids", err);
      this._reg = null;
    }
  }

  _refresh() {
    if (!this._hass || !this._live.length) return;
    const now = Date.now();
    for (const fn of this._live) fn(this._hass, now);
  }

  /* Drafts: values typed or dragged but not yet sent to the device. */

  draft(dev) { return (this._drafts[dev.id] ||= { vals: {}, pending: {}, savedAt: 0, error: null, saving: false }); }

  value(dev, eid) {
    if (!eid) return null;
    const d = this.draft(dev);
    if (eid in d.vals) return d.vals[eid];
    if (eid in d.pending && Date.now() - d.savedAt < 6000) return d.pending[eid];
    return this.current(eid);
  }
  current(eid) {
    if (eid === "__area") return null;
    const st = this._hass.states[eid];
    const dom = eid.split(".")[0];
    if (dom === "switch") return st?.state === "on";
    if (dom === "select") return st?.state ?? "";
    return num(st);
  }
  setDraft(dev, eid, val) {
    const d = this.draft(dev);
    const cur = eid === "__area" ? (dev.d.area_id || "") : this.current(eid);
    if (val === cur) delete d.vals[eid];
    else d.vals[eid] = val;
    this._onDraft?.();
  }
  changes(dev) {
    return Object.entries(this.draft(dev).vals);
  }

  invalid(dev) {
    const errs = {};
    const hass = this._hass;
    for (const [eid, v] of this.changes(dev)) {
      if (eid === "__area" || typeof v !== "number") continue;
      const a = hass.states[eid]?.attributes || {};
      if (Number.isNaN(v)) errs[eid] = "Enter a number.";
      else if (a.min !== undefined && v < a.min) errs[eid] = `At least ${a.min}.`;
      else if (a.max !== undefined && v > a.max) errs[eid] = `At most ${a.max}.`;
    }
    for (const z of dev.zones?.zones || []) {
      if (z.type !== "rect") continue;
      for (const ax of ["x", "y"]) {
        const bi = z.rect[`${ax}_begin`], en = z.rect[`${ax}_end`];
        if (this.value(dev, bi) > this.value(dev, en) && !errs[en]) errs[en] = `${ax.toUpperCase()} end is before ${ax.toUpperCase()} begin.`;
      }
    }
    return errs;
  }

  /* Dialogs, shaped like Home Assistant's. Resolves with the chosen action's value, or null. */

  _dialog({ title, body, actions }) {
    return new Promise((resolve) => {
      const dlg = h("dialog", { "aria-label": title });
      const close = (v) => {
        dlg.close?.();
        dlg.remove();
        resolve(v);
      };
      dlg.addEventListener("cancel", (e) => { e.preventDefault(); close(null); });
      const buttons = actions.map((a) => UI.Button({ label: a.label, variant: a.variant, onClick: () => close(a.value) }));
      dlg.append(h("h2", { class: "dialog__title" }, title), h("div", { class: "dialog__body" }, body), h("div", { class: "dialog__actions" }, buttons));
      this.shadowRoot.appendChild(dlg);
      if (dlg.showModal) dlg.showModal();
      else dlg.setAttribute("open", "");
      buttons[buttons.length - 1]?.focus();
    });
  }

  flash(msg) {
    this._dialog({ title: "Nothing changed", body: h("p", null, msg), actions: [{ label: "Close", variant: "filled", value: true }] });
  }

  async confirm({ title, message, confirm }) {
    const v = await this._dialog({
      title, body: h("p", null, message),
      actions: [{ label: "Cancel", value: false }, { label: confirm, variant: "danger", value: true }],
    });
    return v === true;
  }

  async save(dev) {
    const d = this.draft(dev);
    const hass = this._hass;
    if (Object.keys(this.invalid(dev)).length) return;
    const rank = (eid) => (eid === "__area" ? 0 : /_points_count$/.test(eid) ? 2 : 1);
    const list = this.changes(dev).sort((a, b) => rank(a[0]) - rank(b[0]));
    d.saving = true;
    d.error = null;
    this._onDraft?.();
    const failed = [];
    for (const [eid, v] of list) {
      try {
        if (eid === "__area") {
          await hass.callWS({ type: "config/device_registry/update", device_id: dev.id, area_id: v || null });
          continue;
        }
        const dom = eid.split(".")[0];
        const step = hass.states[eid]?.attributes?.step;
        if (dom === "number") await hass.callService("number", "set_value", { entity_id: eid, value: roundTo(v, step) });
        else if (dom === "select") await hass.callService("select", "select_option", { entity_id: eid, option: v });
        else if (dom === "switch") await hass.callService("switch", v ? "turn_on" : "turn_off", { entity_id: eid });
      } catch (err) {
        failed.push(`${eid}: ${err?.message || err?.code || "failed"}`);
      }
    }
    const sent = Object.fromEntries(list.filter(([eid]) => !failed.some((f) => f.startsWith(`${eid}:`))));
    d.pending = sent;
    d.savedAt = Date.now();
    for (const eid of Object.keys(sent)) delete d.vals[eid];
    d.saving = false;
    d.error = failed.length ? failed : null;
    this._onDraft?.();
    setTimeout(() => this._refresh(), 6100);
  }

  /* Page frame: Home Assistant's toolbar, then the scrolling page. */

  _frame(title, content, { back, actions } = {}) {
    const lead = back
      ? h("a", { class: "icon-btn", href: back, title: "Back", "aria-label": "Back" }, icon("mdi:arrow-left"))
      : this._narrow || this._hass.dockedSidebar === "always_hidden"
        ? h("button", {
          class: "icon-btn", type: "button", title: "Sidebar", "aria-label": "Sidebar",
          onclick: () => this.dispatchEvent(new Event("hass-toggle-menu", { bubbles: true, composed: true })),
        }, icon("mdi:menu"))
        : null;
    const path = this._route?.path || "";
    const keep = this._scroller && this._scrollPath === path ? this._scroller.scrollTop : 0;
    this._scroller = h("div", { class: "content" }, h("div", { class: "page" }, content));
    this._scrollPath = path;
    this.shadowRoot.replaceChildren(
      h("style", null, CSS),
      h("div", { class: "toolbar" }, [lead, h("div", { class: "main-title" }, title), actions]),
      this._scroller,
    );
    this._scroller.scrollTop = keep;
  }

  _build() {
    const hass = this._hass;
    this._live = [];
    this._onDraft = null;
    this._editor = null;
    const devs = inventory(hass, this._cfg, this._reg);
    this._devs = devs;
    const id = (this._route?.path || "").split("/").filter(Boolean)[0];
    const dev = id && devs.find((x) => x.id === id);
    if (id && !dev) return this._buildMissing(id);
    if (dev) return this._buildDetail(dev);
    return this._buildIndex(devs);
  }

  _base() { return `/${this._panel?.url_path || "presence"}`; }

  _buildMissing(id) {
    this._frame("Sensor not found", UI.Card({ actions: UI.Button({ label: "Show all sensors", variant: "filled", href: this._base() }) }, [
      h("p", { class: "lede", style: "margin: var(--ha-space-4, 16px) 0 0" }, ["No presence or motion sensor has the device id ", h("span", { class: "mono" }, id), ". It may have been removed or renamed."]),
    ]), { back: this._base() });
  }

  /* Index: every room and its sensors. */

  _buildIndex(devs) {
    const hass = this._hass;
    const cfg = this._cfg;
    const notRooms = new Set(cfg.not_rooms || []);
    const prefix = cfg.activity_prefix ?? "binary_sensor.activity_in_the_";
    const areas = hass.areas || {};
    const floors = hass.floors || {};

    const roomOf = (dev) => {
      const a = dev.d.area_id;
      return a && areas[a] && !notRooms.has(a) ? a : null;
    };
    const unroomed = devs.filter((dv) => !roomOf(dv));
    const byArea = {};
    for (const dv of devs) if (roomOf(dv)) (byArea[roomOf(dv)] ||= []).push(dv);

    const floorList = Object.values(floors).sort((a, b) => (b.level ?? -99) - (a.level ?? -99) || a.name.localeCompare(b.name));
    const groups = floorList.map((f) => ({ name: f.name, areas: Object.values(areas).filter((a) => a.floor_id === f.floor_id) }));
    const loose = Object.values(areas).filter((a) => !a.floor_id || !floors[a.floor_id]);
    if (loose.length) groups.push({ name: "Other areas", areas: loose });

    const total = devs.length;
    const mm = devs.filter((dv) => dv.kind === "mmwave").length;
    const meta = h("p", { class: "intro" });
    const walkBtn = UI.Button({ label: this._walk ? "Stop walk test" : "Start walk test", onClick: () => {
      this._walk = this._walk ? null : { start: Date.now(), fired: {} };
      this._build();
      this._refresh();
    } });
    this._live.push(() => {
      const parts = [`${total} sensors · ${mm} mmWave · ${total - mm} motion`];
      if (unroomed.length) parts.push(" · ", h("span", { class: "attn" }, `${unroomed.length} not in a room`));
      if (this._walk) {
        const fired = devs.filter((dv) => dv.detect.some((eid) => this._walk.fired[eid])).length;
        parts.push(` · walk test ${fired} of ${total} fired`);
      }
      meta.replaceChildren(...parts);
    });

    const sections = [meta];
    if (this._walk) {
      sections.push(UI.Alert({ title: "Walk test" }, h("span", null, "Walk through each room. Every sensor that sees you records how long after the start it first fired. A sensor that was already on counts once it turns on again.")));
    }
    if (unroomed.length) {
      sections.push(UI.Card({ title: "Not in a room", aside: UI.Count({ value: unroomed.length }), flush: true }, [
        h("p", { class: "lede" }, "These sensors have no room, or sit in an area that is not a room. Open one to set its room."),
        this._rows(unroomed, (dv) => (dv.d.area_id && areas[dv.d.area_id] ? `in ${areas[dv.d.area_id].name}` : "no room")),
      ]));
    }
    for (const g of groups) {
      const rooms = g.areas.filter((a) => byArea[a.area_id]).sort((a, b) => a.name.localeCompare(b.name));
      const bare = g.areas.filter((a) => !byArea[a.area_id] && !notRooms.has(a.area_id)).map((a) => a.name).sort();
      if (!rooms.length && !bare.length) continue;
      const count = rooms.reduce((acc, a) => acc + byArea[a.area_id].length, 0);
      sections.push(h("div", { class: "floor" }, [h("h2", null, g.name), UI.Count({ value: count })]));
      for (const a of rooms) {
        const list = byArea[a.area_id];
        const act = cfg.activity?.[a.area_id] || `${prefix}${a.area_id}`;
        const res = hass.states[act] ? UI.Status({ state: "off", label: "idle" }) : null;
        if (res) {
          this._live.push((hs) => {
            const [state] = detectStatus(hs.states[act]);
            setStatus(res, state === "ok" ? ["ok", "active"] : state === "off" ? ["off", "idle"] : detectStatus(hs.states[act]));
          });
        }
        sections.push(UI.Card({
          title: a.name,
          aside: [
            UI.Count({ value: list.length }),
            res ? h("span", { class: "room-result", title: act }, ["Room result", res]) : h("span", { class: "room-result" }, "No room result sensor"),
          ],
          flush: true,
        }, this._rows(list)));
      }
      if (bare.length) sections.push(h("p", { class: "note" }, `No presence sensors: ${bare.join(", ")}.`));
    }
    this._frame("Presence", h("div", { class: this._walk ? "walking" : null, style: "display: contents" }, sections), { actions: walkBtn });
  }

  _rows(list, where) {
    const hass = this._hass;
    const base = this._base();
    return h("div", { class: "rows" }, list.map((dv) => {
      const kind = dv.kind === "mmwave" ? (dv.zones ? `mmWave, ${dv.zones.zones.length} zones` : "mmWave") : "motion";
      const metaBits = [kind, dv.label];
      if (where) metaBits.push(where(dv));
      const flag = dv.problems.length ? h("span", { class: "attn" }, " · zones missing") : null;
      const bat = h("span");
      const ico = h("span", { class: "row__icon" }, icon(dv.kind === "mmwave" ? "mdi:radar" : "mdi:motion-sensor"));
      const states = dv.summary.map((eid) => {
        const st = UI.Status({ state: "off", label: "" });
        const short = shortName(hass, eid, dv.name).toLowerCase();
        this._live.push((hs) => {
          const [state, word] = detectStatus(hs.states[eid]);
          setStatus(st, [state, `${short} ${word}`]);
        });
        return st;
      });
      const when = h("span", { class: "row__when" });
      const walk = this._walk ? h("span", { class: "row__walk" }, UI.Status({ state: "off", label: "not yet" })) : null;
      this._live.push((hs, now) => {
        const last = dv.detect.map((eid) => hs.states[eid]?.last_changed).filter(Boolean).sort().pop();
        setText(when, last ? ago(last, now) : "");
        ico.toggleAttribute("data-on", dv.detect.some((eid) => hs.states[eid]?.state === "on"));
        if (dv.battery) {
          const b = num(hs.states[dv.battery]);
          bat.className = b !== null && b < 20 ? "attn" : "";
          setText(bat, b === null ? "" : ` · battery ${Math.round(b)}%`);
        }
        if (walk && this._walk) {
          for (const eid of dv.detect) {
            const st = hs.states[eid];
            if (st?.state === "on" && Date.parse(st.last_changed) >= this._walk.start) this._walk.fired[eid] ||= Date.parse(st.last_changed);
          }
          const t = dv.detect.map((eid) => this._walk.fired[eid]).filter(Boolean).sort()[0];
          setStatus(walk.firstChild, t ? ["ok", `fired at ${clock(t - this._walk.start)}`] : ["off", "not yet"]);
        }
      });
      return h("a", { class: "row", href: `${base}/${dv.id}` }, [
        ico,
        h("div", { class: "row__who" }, [
          h("div", { class: "row__name" }, dv.name),
          h("div", { class: "row__meta" }, [metaBits.filter(Boolean).join(" · "), flag, bat]),
        ]),
        h("div", { class: "row__states" }, states),
        when,
        walk,
      ]);
    }));
  }

  /* Detail: one sensor, its zones, detection, readings and settings. */

  _buildDetail(dev) {
    const hass = this._hass;
    const areas = hass.areas || {};
    const d = this.draft(dev);

    const meta = h("p", { class: "intro" }, `${dev.kind === "mmwave" ? "mmWave" : "Motion"} · ${dev.label} · ${dev.platform}`);
    const errorBox = h("div");
    const main = [];

    // Zones: the editor, or what the model table says about this model, or a plain note for an mmWave sensor without either.
    const problems = dev.problems.map((p) => UI.Alert({}, h("span", null, p)));
    if (dev.zones) {
      this._editor = new ZoneEditor(this, dev);
      main.push(UI.Card({ title: "Zones", aside: UI.Count({ value: dev.zones.zones.length }) }, [...problems, this._editor.el]));
      this._live.push((hs) => this._editor.refresh(hs));
    } else if (dev.model?.note || dev.kind === "mmwave" || problems.length) {
      const z2m = this._cfg.zigbee_url || "https://zigbee.bridgewater.digital/";
      const note = dev.model?.note || "This sensor has no zones Home Assistant can edit. It reports one detection area; its range and sensitivity are under Settings.";
      main.push(UI.Card({
        title: "Zones",
        actions: dev.model?.link === "zigbee" ? UI.Button({ label: "Open Zigbee2MQTT", href: z2m, target: "_blank" }) : null,
      }, [...problems, h("p", { class: "lede", style: problems.length ? "margin-top: var(--ha-space-3, 12px)" : null }, note)]));
    }

    // Detection
    const detRows = h("div", { class: "rows" }, dev.detect.map((eid) => {
      const st = UI.Status({ state: "off", label: "" });
      const when = h("span", { class: "row__when" });
      this._live.push((hs, now) => {
        setStatus(st, detectStatus(hs.states[eid]));
        setText(when, ago(hs.states[eid]?.last_changed, now));
      });
      return h("div", { class: "row row--plain" }, [
        h("div", { class: "row__who" }, [
          h("div", { class: "row__name" }, shortName(hass, eid, dev.name)),
          h("div", { class: "row__meta mono" }, eid),
        ]),
        h("div", { class: "row__states" }, st),
        when,
      ]);
    }));
    main.push(UI.Card({ title: "Detection", aside: UI.Count({ value: dev.detect.length }), flush: true }, detRows));

    // Settings: room first, then every number, select and switch the device exposes.
    const fields = [];
    const ctl = {};
    const roomOpts = [{ value: "", label: "No room" }].concat(
      Object.values(areas).sort((a, b) => a.name.localeCompare(b.name)).map((a) => ({ value: a.area_id, label: a.name })));
    const room = UI.Field({
      label: "Room", type: "select", options: roomOpts,
      value: "__area" in d.vals ? d.vals.__area : dev.d.area_id || "",
      hint: "Moves the whole device, so every entity on it follows unless one has its own area.",
      onInput: (e) => this.setDraft(dev, "__area", e.target.value),
    });
    room.classList.add("wide");
    fields.push(room);
    for (const eid of dev.settings) {
      const sta = hass.states[eid];
      const a = sta?.attributes || {};
      const label = shortName(hass, eid, dev.name);
      const dom = eid.split(".")[0];
      let f;
      if (dom === "number") {
        f = UI.Field({
          label, type: "number", mono: true, value: fmtValue(this.value(dev, eid), a.step),
          hint: `${a.min} to ${a.max}${unitOf(sta) ? ` ${unitOf(sta)}` : ""}`,
          onInput: (e) => {
            const v = parseFloat(e.target.value);
            this.setDraft(dev, eid, Number.isFinite(v) ? v : NaN);
          },
        });
        Object.assign(f.input, { step: a.step ?? "any", min: a.min ?? "", max: a.max ?? "" });
      } else if (dom === "select") {
        f = UI.Field({
          label, type: "select", value: this.value(dev, eid),
          options: (a.options || []).map((o) => ({ value: o, label: o })),
          onInput: (e) => this.setDraft(dev, eid, e.target.value),
        });
      } else {
        f = UI.Field({ label, type: "checkbox", checked: this.value(dev, eid), onInput: (e) => this.setDraft(dev, eid, e.target.checked) });
      }
      f.input.title = eid;
      ctl[eid] = f;
      fields.push(f);
    }
    main.push(UI.Card({ title: "Settings" }, h("div", { class: "form" }, fields)));

    // Side: device facts and live readings.
    const facts = (rows) => h("dl", { class: "facts" }, rows.flatMap(([k, v]) => [h("dt", null, k), h("dd", null, v)]));
    const batDd = h("span");
    const side = [UI.Card({
      title: "Device",
      actions: UI.Button({ label: "Open device", href: `/config/devices/device/${dev.id}` }),
    }, facts([
      ["Room", dev.d.area_id && areas[dev.d.area_id] ? areas[dev.d.area_id].name : "none"],
      ["Maker", dev.d.manufacturer || "unknown"],
      ["Model", dev.d.model || "unknown"],
      ["Model entry", dev.model ? dev.model.label : "none, using defaults"],
      ["Firmware", dev.d.sw_version || "unknown"],
      ["Integration", dev.platform],
      ...(dev.battery ? [["Battery", batDd]] : []),
      ["Device id", h("span", { class: "mono" }, dev.id)],
    ]))];
    if (dev.readings.length) {
      const dds = {};
      side.push(UI.Card({ title: "Readings" }, facts(dev.readings.map((eid) => [shortName(hass, eid, dev.name), (dds[eid] = h("span"))]))));
      this._live.push((hs) => {
        for (const [eid, el] of Object.entries(dds)) {
          const st = hs.states[eid];
          setText(el, st ? `${st.state}${unitOf(st) ? ` ${unitOf(st)}` : ""}` : "missing");
        }
      });
    }
    if (dev.battery) this._live.push((hs) => setText(batDd, `${hs.states[dev.battery]?.state ?? "?"}%`));

    // Save bar: shows while there is something to save, like Home Assistant's editors.
    const unsaved = h("span", { class: "savebar__text" });
    const discard = UI.Button({ label: "Discard changes", onClick: async () => {
      const k = this.changes(dev).length;
      const ok = await this.confirm({
        title: "Discard changes?",
        message: `Your ${k} unsaved ${k === 1 ? "change" : "changes"} to ${dev.name} will be dropped. The sensor keeps what it has now.`,
        confirm: "Discard changes",
      });
      if (!ok) return;
      d.vals = {};
      this._build();
      this._refresh();
    } });
    const save = UI.Button({ label: "Save changes", variant: "filled", onClick: () => this.save(dev) });
    const bar = h("div", { class: "savebar", hidden: true }, [unsaved, discard, save]);

    this._frame(dev.name, [
      meta,
      errorBox,
      h("div", { class: "columns" }, [h("div", { class: "col" }, main), h("div", { class: "col" }, side)]),
      bar,
    ], { back: this._base() });

    // Unsaved count, validation and the action buttons follow the draft.
    const sync = () => {
      const k = this.changes(dev).length;
      const errs = this.invalid(dev);
      bar.hidden = !k && !d.saving;
      setText(unsaved, d.saving ? "Saving" : k ? `${k} unsaved ${k === 1 ? "change" : "changes"}` : "");
      discard.disabled = !k || d.saving;
      save.disabled = !k || d.saving || Object.keys(errs).length > 0;
      setText(save, d.saving ? "Saving" : "Save changes");
      const all = { ...ctl, ...(this._editor?.ctl || {}) };
      for (const [eid, f] of Object.entries(all)) setFieldError(f, errs[eid]);
      if (d.error) {
        errorBox.replaceChildren(UI.Alert({ kind: "error", title: "Some changes did not reach the sensor" }, [
          h("span", null, "Home Assistant refused these. The rest were sent."),
          h("ul", { class: "mono" }, d.error.map((e) => h("li", null, e))),
        ]));
      } else errorBox.replaceChildren();
    };
    this._onDraft = sync;
    sync();
    // Fields follow the sensor while you have not changed them.
    this._live.push(() => {
      for (const [eid, f] of Object.entries(ctl)) {
        if (eid in d.vals || this.focused() === f.input) continue;
        const v = this.value(dev, eid);
        if (f.input.type === "checkbox") f.input.checked = !!v;
        else if (f.input.tagName === "SELECT") f.input.value = v ?? "";
        else if (v !== null) f.input.value = fmtValue(v, f.input.step === "any" ? 0.01 : f.input.step);
      }
    });
  }
}

// The loader imports this file once per page load; a second define would throw.
if (!customElements.get("presence-admin-panel")) customElements.define("presence-admin-panel", PresenceAdminPanel);
