/*
 * choreops-admin
 *
 * The household's chores app at /choreops (panel_custom in configuration.yaml):
 * kids see and claim their chores, parents approve and give points, and
 * managers set ChoreOps up without its options flow.
 *
 * What each signed-in user gets depends on the role the bridge reports
 * (snapshot.viewer.role, see custom_components/choreops_admin):
 *   assignee, kiosk   kid pages only: /kid/<id>/chores, /rewards, /badges
 *   approver          Today and the kid pages of the people they approve for
 *   manager           all of that, plus the setup sections below
 *
 *   Today        what is waiting for approval, what is due now, each kid's points
 *   <kid>        that kid's chores (grouped by when they are due, claim on the
 *                row), rewards (get one), badges and achievements
 *   Chores       every chore; approve or mark done on the row, open one to edit
 *   Rewards      the reward shop
 *   Bonuses and penalties
 *   Badges       badges and achievements
 *   People       ChoreOps profiles, their roles, points and history
 *
 * Kids act through ChoreOps' own buttons (claim, undo, get a reward), so
 * ChoreOps kiosk mode lets the shared tablets claim for them. Parents act
 * through ChoreOps' services, which check the signed-in user can approve.
 *
 * Where the data comes from
 *   Reads come from the choreops_admin bridge (custom_components/choreops_admin),
 *   one snapshot of ChoreOps' records, fetched again whenever a ChoreOps entity
 *   changes and once a minute. Chores and rewards are saved through ChoreOps'
 *   own services (create_chore, update_chore, ...). People, bonuses, penalties,
 *   badges and achievements have no services, so the bridge saves them with the
 *   validators and managers the options flow uses. Approvals, bonuses, points
 *   and due dates go through ChoreOps' services as the signed-in approver.
 *   The bridge also sends each kid's live chore status (due, overdue, can
 *   claim, which group) and the entity ids of their claim and reward buttons.
 *
 * What still needs ChoreOps' own settings: times of day for "daily (multiple
 * times)" chores, per-person schedules, changing how an existing chore is
 * shared (completion criteria), dashboards, backups and general options. The
 * panel links there where it matters.
 *
 * It looks like the rest of Home Assistant: it renders in HA's page, in a
 * shadow root, from HA's theme variables. choreops-admin.js only loads this
 * file, fresh on each page load, so edits here need a browser reload.
 */

const DAYS = [["mon", "Mon"], ["tue", "Tue"], ["wed", "Wed"], ["thu", "Thu"], ["fri", "Fri"], ["sat", "Sat"], ["sun", "Sun"]];
const DAY_RE_CUSTOM = /^custom/;
const NONE = "__none__";
const SETTINGS_URL = "/config/integrations/integration/choreops";

const BADGE_TYPES = [
  ["cumulative", "Cumulative", "Earned once lifetime points pass a threshold"],
  ["daily", "Daily", "Earned on a day that meets the target"],
  ["periodic", "Periodic", "Earned for meeting a target over a period"],
  ["special_occasion", "Special occasion", "A birthday, holiday or other day"],
  ["achievement_linked", "Achievement", "Earned with an achievement"],
];
const ACHIEVEMENT_TYPES = [
  ["chore_streak", "Chore streak", "Days in a row a chore is done"],
  ["chore_total", "Chore total", "Chores completed in total"],
  ["daily_minimum", "Daily minimum", "At least this many chores in a day"],
];
const STREAK_TARGETS = /^streak_/;
const SIMPLE_TARGETS = new Set(["points", "points_chores", "chore_count"]);

/* ---------- DOM helpers ---------- */

function h(tag, attrs, kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2).toLowerCase(), v);
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of [].concat(kids ?? []).flat(Infinity)) {
    if (kid === null || kid === undefined || kid === false) continue;
    el.appendChild(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return el;
}
const icon = (name) => h("ha-icon", { icon: name || "mdi:checkbox-blank-circle-outline" });
// replaceChildren() turns null into the text "null"; this skips empty slots instead.
function fill(el, ...kids) {
  el.replaceChildren(...kids.flat().filter((k) => k !== null && k !== undefined && k !== false));
}
function setText(el, text) {
  if (el.textContent !== text) el.textContent = text;
}

/* ---------- Formatting ---------- */

const pts = (v) => {
  const n = Number(v) || 0;
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
};
const signed = (v) => `${Number(v) > 0 ? "+" : Number(v) < 0 ? "−" : ""}${pts(Math.abs(Number(v) || 0))}`;

function ago(iso) {
  if (!iso) return "";
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  const sec = Math.round((Date.now() - t) / 1000);
  const abs = Math.abs(sec);
  const unit = abs < 60 ? [abs, "s"] : abs < 3600 ? [Math.floor(abs / 60), "m"] : abs < 86400 ? [Math.floor(abs / 3600), "h"] : [Math.floor(abs / 86400), "d"];
  if (abs < 10) return "now";
  return sec >= 0 ? `${unit[0]}${unit[1]} ago` : `in ${unit[0]}${unit[1]}`;
}
function when(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const today = new Date();
  const sameDay = d.toDateString() === today.toDateString();
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (sameDay) return `today ${time}`;
  return `${d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" })} ${time}`;
}
// ISO from ChoreOps to the value of an <input type="datetime-local">, in this browser's time.
function toLocalInput(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
const fromLocalInput = (v) => (v ? new Date(v).toISOString() : "");

function sentence(text) {
  const s = String(text || "").replace(/_/g, " ").trim();
  return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
}
// ChoreOps labels look like "Shared All (All assignees must complete together)".
function splitLabel(raw, value) {
  const m = /^(.*?)\s*\((.*)\)\s*$/.exec(raw || "");
  return m ? { label: sentence(m[1]), hint: m[2] } : { label: sentence(raw || value) };
}
function optionsFrom(snap, selector, values) {
  const labels = snap.selectors?.[selector] || {};
  const keys = values || Object.keys(labels);
  const opts = keys.map((v) => ({ value: v, ...splitLabel(labels[v], v) }));
  // "Daily" and "Daily (Multiple times per day)" must not both read "Daily".
  const seen = {};
  for (const o of opts) seen[o.label] = (seen[o.label] || 0) + 1;
  for (const o of opts) if (seen[o.label] > 1 && o.hint) o.label = sentence(labels[o.value]);
  return opts;
}

const STATE = {
  pending: ["off", "To do"],
  due: ["attention", "Due now"],
  claimed: ["claimed", "Waiting for approval"],
  claimed_in_part: ["claimed", "Partly claimed"],
  approved: ["ok", "Done"],
  approved_in_part: ["ok", "Partly done"],
  completed: ["ok", "Done"],
  completed_in_part: ["ok", "Partly done"],
  completed_by_other: ["off", "Done by someone else"],
  overdue: ["down", "Overdue"],
  missed: ["down", "Missed"],
  waiting: ["off", "Waiting"],
  not_my_turn: ["off", "Not their turn"],
  standby: ["off", "Standby"],
  paused: ["off", "Paused"],
};
const stateOf = (s) => STATE[s] || ["off", sentence(s || "unknown")];

/* ---------- Model ---------- */

function model(snap, hassUser) {
  const users = Object.values(snap.users || {}).sort((a, b) => a.name.localeCompare(b.name));
  const byId = (coll) => coll || {};
  const viewer = snap.viewer || { role: "manager", scope: [] };
  const scope = new Set(viewer.scope || []);
  // Kids this viewer may open; managers see every assignee.
  const assignees = users.filter((u) => u.can_be_assigned && (viewer.role === "manager" || scope.has(u.internal_id)));
  const approvers = users.filter((u) => u.can_approve);
  const profile = viewer.user_id ? snap.users?.[viewer.user_id] || null : null;
  const me = profile?.can_approve ? profile : null;
  return {
    snap,
    users,
    user: (id) => snap.users?.[id],
    viewer,
    role: viewer.role,
    isParent: viewer.role === "manager" || viewer.role === "approver",
    isManager: viewer.role === "manager",
    profile,
    assignees,
    approvers,
    me,
    // Approvals are given as the signed-in profile; only an HA admin without one borrows the first approver.
    approver: me || (viewer.is_ha_admin ? approvers[0] || null : null),
    chores: Object.values(byId(snap.chores)).sort((a, b) => a.name.localeCompare(b.name)),
    rewards: Object.values(byId(snap.rewards)).sort((a, b) => (a.cost ?? 0) - (b.cost ?? 0) || a.name.localeCompare(b.name)),
    bonuses: Object.values(byId(snap.bonuses)).sort((a, b) => a.name.localeCompare(b.name)),
    penalties: Object.values(byId(snap.penalties)).sort((a, b) => a.name.localeCompare(b.name)),
    badges: Object.values(byId(snap.badges)).sort((a, b) => a.name.localeCompare(b.name)),
    achievements: Object.values(byId(snap.achievements)).sort((a, b) => a.name.localeCompare(b.name)),
  };
}
const names = (m, ids) => (ids || []).map((id) => m.user(id)?.name).filter(Boolean);
// Live status from the bridge (ChoreOps' own get_chore_status_context), per kid and chore.
const liveOf = (m, uid, cid) => m.snap.status?.[uid]?.chores?.[cid] || null;
const choreState = (u, cid, m) => (m && liveOf(m, u?.internal_id, cid)?.state) || u?.chore_data?.[cid]?.state || "pending";

const DONE_STATES = new Set(["approved", "completed", "approved_in_part", "completed_in_part"]);
const BLOCKED_STATES = new Set(["completed_by_other", "not_my_turn", "standby", "paused"]);
/*
 * What a chore means to a kid right now, which sets its colour and group:
 *   overdue  past due (red)        waiting  claimed, waiting for a parent (blue)
 *   due      due today or in its due window (amber)
 *   later    due later this week or after    blocked  not theirs to do now
 *   done     done for this period (green)
 */
function bucket(live, fallbackState) {
  const s = live?.state || fallbackState || "pending";
  if (DONE_STATES.has(s)) return "done";
  if (s.startsWith("claimed") || live?.has_pending_claim) return "waiting";
  if (s === "overdue" || s === "missed" || live?.is_overdue) return "overdue";
  if (BLOCKED_STATES.has(s)) return "blocked";
  if (s === "due" || live?.is_due || live?.group === "today") return "due";
  return "later";
}
const TONE_RANK = ["overdue", "waiting", "due", "later", "blocked", "done"];

function approvals(m) {
  const out = [];
  for (const u of m.assignees) {
    for (const [cid, cd] of Object.entries(u.chore_data || {})) {
      const chore = m.snap.chores?.[cid];
      if (!chore) continue;
      if (cd.state === "claimed" || cd.state === "claimed_in_part" || (cd.pending_claim_count || 0) > 0) {
        out.push({ kind: "chore", user: u, item: chore, at: cd.last_claimed, count: cd.pending_claim_count || 1 });
      }
    }
    for (const [rid, rd] of Object.entries(u.reward_data || {})) {
      const reward = m.snap.rewards?.[rid];
      if (reward && (rd.pending_count || 0) > 0) out.push({ kind: "reward", user: u, item: reward, at: rd.last_claimed, count: rd.pending_count });
    }
  }
  return out.sort((a, b) => String(b.at || "").localeCompare(String(a.at || "")));
}
// Each kid's chores with their live status and bucket, for lists and counts.
function kidChores(m, u) {
  return m.chores
    .filter((c) => (c.assigned_user_ids || []).includes(u.internal_id))
    .map((chore) => {
      const live = liveOf(m, u.internal_id, chore.internal_id);
      const state = choreState(u, chore.internal_id, m);
      return { user: u, chore, live, state, tone: bucket(live, state), cd: u.chore_data?.[chore.internal_id] || {} };
    });
}
function overdue(m) {
  return m.assignees.flatMap((u) => kidChores(m, u).filter((x) => x.tone === "overdue")
    .map((x) => ({ user: u, chore: x.chore, state: x.state, since: x.cd.overdue_started_at || x.cd.last_overdue })));
}
function dueNow(m) {
  return m.assignees.flatMap((u) => kidChores(m, u).filter((x) => x.tone === "due"));
}
function choreCounts(m, u) {
  const c = { done: 0, waiting: 0, overdue: 0, open: 0, due: 0 };
  for (const x of kidChores(m, u)) {
    if (x.tone === "done") c.done++;
    else if (x.tone === "waiting") c.waiting++;
    else if (x.tone === "overdue") c.overdue++;
    else if (x.tone !== "blocked") {
      c.open++;
      if (x.tone === "due") c.due++;
    }
  }
  return c;
}
function schedule(m, chore) {
  const freq = chore.recurring_frequency || "none";
  let text = freq === "none" ? "One time" : splitLabel(m.snap.selectors?.recurring_frequency?.[freq], freq).label;
  if (DAY_RE_CUSTOM.test(freq) && chore.custom_interval) text = `Every ${chore.custom_interval} ${chore.custom_interval_unit || "days"}`;
  const days = (chore.applicable_days || []).map((d) => DAYS[Number(d)]?.[1]).filter(Boolean);
  if (days.length && days.length < 7) text += ` · ${days.join(", ")}`;
  return text;
}

/* ---------- Styles ---------- */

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

.toolbar {
  flex: none; display: flex; align-items: center; gap: var(--ha-space-1, 4px);
  height: var(--header-height, 56px); box-sizing: content-box;
  padding: var(--safe-area-inset-top, 0px) var(--ha-space-3, 12px) 0;
  background-color: var(--app-header-background-color);
  color: var(--app-header-text-color, white);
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
.icon-btn:hover { background: color-mix(in srgb, currentColor 12%, transparent); }
.tabs {
  flex: none; display: flex; gap: 0; overflow-x: auto; scrollbar-width: none;
  padding: 0 var(--ha-space-3, 12px);
  background-color: var(--app-header-background-color);
  color: var(--app-header-text-color, white);
  border-bottom: var(--app-header-border-bottom, none);
}
.tab {
  display: inline-flex; align-items: center; gap: var(--ha-space-2, 8px); flex: none;
  height: 48px; padding: 0 var(--ha-space-4, 16px);
  color: inherit; opacity: 0.8; text-decoration: none; white-space: nowrap;
  font-weight: var(--ha-font-weight-medium, 500); border-bottom: 2px solid transparent;
}
.tab:hover { opacity: 1; background: color-mix(in srgb, currentColor 8%, transparent); }
.tab[aria-current="page"] { opacity: 1; border-bottom-color: currentColor; }
.tab .pill { min-width: 20px; height: 20px; padding: 0 6px; border-radius: 10px; font-size: var(--ha-font-size-s, 12px); line-height: 20px; text-align: center; background: var(--error-color, #db4437); color: #fff; }

.content { flex: 1; min-height: 0; overflow-y: auto; }
.page { max-width: 1120px; margin: 0 auto; padding: var(--ha-space-4, 16px); display: flex; flex-direction: column; gap: var(--ha-space-4, 16px); }
.intro { margin: 0; color: var(--secondary-text-color); }
.head { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ha-space-2, 8px) var(--ha-space-4, 16px); }
.head .intro { flex: 1; min-width: 240px; }

.card {
  background: var(--ha-card-background, var(--card-background-color, #fff));
  border: var(--ha-card-border-width, 1px) solid var(--ha-card-border-color, var(--divider-color, #e0e0e0));
  border-radius: var(--ha-card-border-radius, var(--ha-border-radius-lg, 12px));
  box-shadow: var(--ha-card-box-shadow, none);
  color: var(--primary-text-color);
  min-width: 0;
}
.card-header { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ha-space-1, 4px) var(--ha-space-2, 8px); padding: var(--ha-space-4, 16px) var(--ha-space-4, 16px) var(--ha-space-2, 8px); }
.card-header h2 { margin: 0; font-size: var(--ha-card-header-font-size, var(--ha-font-size-2xl, 24px)); font-weight: var(--ha-font-weight-normal, 400); line-height: var(--ha-line-height-condensed, 1.2); }
.card-header .aside { margin-inline-start: auto; display: flex; gap: var(--ha-space-2, 8px); align-items: center; }
.card-content { padding: 0 var(--ha-space-4, 16px) var(--ha-space-4, 16px); }
.card-content.flush { padding: 0 0 var(--ha-space-2, 8px); }
.card-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: var(--ha-space-2, 8px); padding: var(--ha-space-2, 8px) var(--ha-space-4, 16px); border-top: 1px solid var(--divider-color); }
.card-actions .start { margin-inline-end: auto; }
.count { color: var(--secondary-text-color); font-size: var(--ha-font-size-l, 16px); }
.lede { margin: 0 0 var(--ha-space-3, 12px); color: var(--secondary-text-color); max-width: 72ch; }
.card-content.flush > .lede, .card-content.flush > .empty { padding: 0 var(--ha-space-4, 16px); }
.empty { margin: 0; color: var(--secondary-text-color); padding: var(--ha-space-2, 8px) 0; }
.section-title { margin: var(--ha-space-2, 8px) var(--ha-space-1, 4px) 0; font-size: var(--ha-font-size-xl, 20px); font-weight: var(--ha-font-weight-medium, 500); }

.rows { display: flex; flex-direction: column; }
.row {
  display: grid; grid-template-columns: 40px minmax(0, 1fr) auto;
  gap: var(--ha-space-1, 4px) var(--ha-space-3, 12px); align-items: center;
  min-height: 56px; padding: var(--ha-space-2, 8px) var(--ha-space-4, 16px);
  color: inherit; text-decoration: none;
}
.row + .row { border-top: 1px solid color-mix(in srgb, var(--divider-color) 60%, transparent); }
a.row:hover { background: var(--ha-color-fill-neutral-quiet-resting, rgba(127, 127, 127, 0.08)); }
a.row:focus-visible { outline: 2px solid var(--primary-color); outline-offset: -2px; }
.row__icon { display: flex; justify-content: center; color: var(--state-icon-color, #44739e); }
.row__name { font-size: var(--ha-font-size-l, 16px); overflow-wrap: anywhere; }
.row__meta { color: var(--secondary-text-color); overflow-wrap: anywhere; }
.row__aside { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: var(--ha-space-2, 8px); }
.row__value { font-size: var(--ha-font-size-l, 16px); font-variant-numeric: tabular-nums; white-space: nowrap; }
.row__value.plus { color: var(--success-color, #43a047); }
.row__value.minus { color: var(--error-color, #db4437); }

.status { display: inline-flex; align-items: center; gap: 6px; color: var(--secondary-text-color); white-space: nowrap; }
.status::before { content: ""; flex: none; width: 8px; height: 8px; border-radius: 50%; background: var(--disabled-color, #bdbdbd); }
.status[data-state="ok"] { color: var(--primary-text-color); }
.status[data-state="ok"]::before { background: var(--success-color, #43a047); }
.status[data-state="claimed"] { color: var(--primary-text-color); }
.status[data-state="claimed"]::before { background: var(--primary-color); }
.status[data-state="attention"]::before { background: var(--warning-color, #ffa600); }
.status[data-state="down"] { color: var(--error-color, #db4437); }
.status[data-state="down"]::before { background: var(--error-color, #db4437); }
.status[data-state="down"], .status[data-state="attention"] { font-weight: var(--ha-font-weight-medium, 500); }
.status[data-state="attention"] { color: var(--warning-color, #ffa600); }

/* Due colours. A row's data-tone comes from bucket(): a tint and a bar on its leading edge. */
.row[data-tone="overdue"] { background: color-mix(in srgb, var(--error-color, #db4437) 13%, transparent); box-shadow: inset 4px 0 0 var(--error-color, #db4437); }
.row[data-tone="due"] { background: color-mix(in srgb, var(--warning-color, #ffa600) 15%, transparent); box-shadow: inset 4px 0 0 var(--warning-color, #ffa600); }
.row[data-tone="waiting"] { background: color-mix(in srgb, var(--primary-color) 10%, transparent); box-shadow: inset 4px 0 0 var(--primary-color); }
.row[data-tone="overdue"] .row__icon { color: var(--error-color, #db4437); }
.row[data-tone="due"] .row__icon { color: var(--warning-color, #ffa600); }
.row[data-tone="waiting"] .row__icon { color: var(--primary-color); }
.row[data-tone="done"] .row__icon { color: var(--success-color, #43a047); }
.row[data-tone="done"] .row__name { color: var(--secondary-text-color); }
.row[data-tone="blocked"] { opacity: 0.6; }
.row[data-tone] + .row[data-tone] { border-top-color: var(--card-background-color, #fff); }
.tag { display: inline-flex; align-items: center; height: 24px; padding: 0 10px; border-radius: 12px; font-size: var(--ha-font-size-s, 12px); font-weight: var(--ha-font-weight-medium, 500); white-space: nowrap; background: var(--ha-color-fill-neutral-normal-resting, rgba(127,127,127,0.16)); color: var(--primary-text-color); }
.tag[data-tone="overdue"] { background: var(--error-color, #db4437); color: #fff; }
.tag[data-tone="due"] { background: var(--warning-color, #ffa600); color: #000; }
.tag[data-tone="waiting"] { background: var(--primary-color); color: var(--text-primary-color, #fff); }
.tag[data-tone="done"] { background: color-mix(in srgb, var(--success-color, #43a047) 20%, transparent); color: var(--success-color, #43a047); }
.who { display: inline-flex; align-items: center; gap: 6px; }
.group-title { display: flex; align-items: center; gap: var(--ha-space-2, 8px); margin: 0; padding: var(--ha-space-3, 12px) var(--ha-space-4, 16px) var(--ha-space-1, 4px); font-size: var(--ha-font-size-m, 14px); font-weight: var(--ha-font-weight-medium, 500); color: var(--secondary-text-color); text-transform: none; }
.group-title .tag { height: 20px; padding: 0 8px; }
.subgroup { padding: var(--ha-space-1, 4px) var(--ha-space-4, 16px) 0; font-size: var(--ha-font-size-s, 12px); color: var(--secondary-text-color); }
.btn[data-size="lg"] { height: 44px; padding: 0 var(--ha-space-5, 20px); font-size: var(--ha-font-size-l, 16px); }
.btn[data-variant="claim"] { background: var(--success-color, #43a047); color: #fff; }
.btn[data-variant="claim"]:hover { background: color-mix(in srgb, var(--success-color, #43a047) 85%, #000); }

/* Kid pages */
.kid-head { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ha-space-3, 12px) var(--ha-space-4, 16px); padding: var(--ha-space-4, 16px); }
.kid-head .avatar { width: 56px; height: 56px; font-size: var(--ha-font-size-2xl, 24px); }
.kid-head__name { font-size: var(--ha-font-size-2xl, 24px); line-height: 1.2; }
.kid-head__points { margin-inline-start: auto; text-align: end; line-height: 1.1; }
.kid-head__points b { display: block; font-size: 40px; font-weight: var(--ha-font-weight-normal, 400); font-variant-numeric: tabular-nums; }
.kid-head__facts { display: flex; flex-wrap: wrap; gap: var(--ha-space-2, 8px); width: 100%; }
.segmented { display: flex; gap: var(--ha-space-1, 4px); padding: 4px; border-radius: var(--ha-border-radius-pill, 9999px); background: var(--ha-color-fill-neutral-quiet-resting, rgba(127,127,127,0.08)); width: fit-content; max-width: 100%; overflow-x: auto; }
.segmented a { display: inline-flex; align-items: center; gap: 6px; height: 40px; padding: 0 var(--ha-space-4, 16px); border-radius: var(--ha-border-radius-pill, 9999px); color: var(--primary-text-color); text-decoration: none; font-weight: var(--ha-font-weight-medium, 500); white-space: nowrap; }
.segmented a[aria-current="page"] { background: var(--card-background-color, #fff); box-shadow: 0 1px 3px rgba(0,0,0,0.15); color: var(--primary-color); }
.segmented ha-icon { --mdc-icon-size: 20px; }
.tiles { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: var(--ha-space-3, 12px); padding: var(--ha-space-2, 8px) var(--ha-space-4, 16px) var(--ha-space-4, 16px); }
.tile { display: flex; flex-direction: column; gap: var(--ha-space-2, 8px); padding: var(--ha-space-3, 12px) var(--ha-space-4, 16px); border-radius: var(--ha-border-radius-md, 8px); border: 1px solid var(--divider-color); }
.tile[data-tone="done"] { border-color: var(--success-color, #43a047); background: color-mix(in srgb, var(--success-color, #43a047) 8%, transparent); }
.tile[data-tone="waiting"] { border-color: var(--primary-color); background: color-mix(in srgb, var(--primary-color) 8%, transparent); }
.tile[data-tone="locked"] { opacity: 0.75; }
.tile__top { display: flex; align-items: center; gap: var(--ha-space-3, 12px); }
.tile__top > ha-icon { --mdc-icon-size: 32px; color: var(--state-icon-color, #44739e); flex: none; }
.tile[data-tone="done"] .tile__top > ha-icon { color: var(--success-color, #43a047); }
.tile__name { font-size: var(--ha-font-size-l, 16px); font-weight: var(--ha-font-weight-medium, 500); line-height: 1.3; }
.tile__value { margin-inline-start: auto; font-size: var(--ha-font-size-xl, 20px); font-variant-numeric: tabular-nums; white-space: nowrap; }
.tile__meta { color: var(--secondary-text-color); font-size: var(--ha-font-size-s, 12px); }
.tile .progress { height: 8px; border-radius: 4px; }
.tile .btn { align-self: flex-start; }
.progress > span[data-tone="done"] { background: var(--success-color, #43a047); }
.showcase { display: grid; grid-template-columns: repeat(auto-fill, minmax(140px, 1fr)); gap: var(--ha-space-3, 12px) var(--ha-space-4, 16px); }
.ranks { display: flex; flex-wrap: wrap; gap: var(--ha-space-2, 8px); padding: 0 var(--ha-space-4, 16px) var(--ha-space-4, 16px); }
.rank { display: inline-flex; align-items: center; gap: 6px; height: 36px; padding: 0 12px; border-radius: 18px; border: 1px solid var(--divider-color); color: var(--secondary-text-color); }
.rank[data-earned] { color: var(--primary-text-color); border-color: var(--success-color, #43a047); }
.rank[data-current] { background: var(--success-color, #43a047); border-color: transparent; color: #fff; }

.btn {
  display: inline-flex; align-items: center; justify-content: center; gap: var(--ha-space-2, 8px);
  height: 40px; padding: 0 var(--ha-space-4, 16px); border: 0;
  border-radius: var(--ha-button-border-radius, var(--ha-border-radius-pill, 9999px));
  font: inherit; font-size: var(--ha-font-size-m, 14px); font-weight: var(--ha-font-weight-action, 500);
  white-space: nowrap; text-decoration: none; cursor: pointer;
  background: transparent; color: var(--ha-color-on-primary-normal, var(--primary-color));
}
.btn ha-icon { --mdc-icon-size: 18px; }
.btn:hover { background: var(--ha-color-fill-primary-quiet-hover, rgba(3, 169, 244, 0.12)); }
.btn:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; }
.btn[data-variant="filled"] { background: var(--ha-color-fill-primary-loud-resting, var(--primary-color)); color: var(--ha-color-on-primary-loud, var(--text-primary-color, #fff)); }
.btn[data-variant="tonal"] { background: var(--ha-color-fill-primary-normal-resting, rgba(3, 169, 244, 0.16)); }
.btn[data-variant="danger"] { background: var(--ha-color-fill-danger-loud-resting, var(--error-color)); color: var(--ha-color-on-danger-loud, #fff); }
.btn[data-variant="danger-text"] { color: var(--error-color, #db4437); }
.btn[data-variant="danger-text"]:hover { background: var(--ha-color-fill-danger-quiet-resting, rgba(219, 68, 55, 0.12)); }
.btn[data-size="sm"] { height: 32px; padding: 0 var(--ha-space-3, 12px); }
.btn:disabled { cursor: default; background: transparent; color: var(--disabled-text-color, #bdbdbd); }
.btn[data-variant="filled"]:disabled, .btn[data-variant="danger"]:disabled { background: var(--ha-color-fill-disabled-loud-resting, var(--disabled-color, #bdbdbd)); color: var(--ha-color-on-disabled-loud, #fff); }

.people { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: var(--ha-space-4, 16px); }
.person { display: flex; flex-direction: column; }
.person__top { display: flex; align-items: center; gap: var(--ha-space-3, 12px); padding: var(--ha-space-4, 16px) var(--ha-space-4, 16px) var(--ha-space-2, 8px); color: inherit; text-decoration: none; }
.avatar { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 40px; height: 40px; border-radius: 50%; background: var(--ha-color-fill-primary-normal-resting, rgba(3, 169, 244, 0.16)); color: var(--primary-color); font-weight: var(--ha-font-weight-medium, 500); font-size: var(--ha-font-size-l, 16px); }
.person__name { font-size: var(--ha-font-size-xl, 20px); line-height: 1.2; }
.person__points { margin-inline-start: auto; text-align: end; line-height: 1.1; }
.person__points b { display: block; font-size: var(--ha-font-size-3xl, 28px); font-weight: var(--ha-font-weight-normal, 400); font-variant-numeric: tabular-nums; }
.person__points span { font-size: var(--ha-font-size-s, 12px); color: var(--secondary-text-color); }
.person__facts { display: flex; flex-wrap: wrap; gap: var(--ha-space-1, 4px) var(--ha-space-4, 16px); padding: 0 var(--ha-space-4, 16px) var(--ha-space-3, 12px); color: var(--secondary-text-color); }
.person__facts b { color: var(--primary-text-color); font-weight: var(--ha-font-weight-medium, 500); }
.person__facts .bad { color: var(--error-color, #db4437); }
.person .card-actions { margin-top: auto; justify-content: flex-start; }

.stats { display: grid; grid-template-columns: repeat(auto-fill, minmax(120px, 1fr)); gap: var(--ha-space-3, 12px) var(--ha-space-4, 16px); }
.stat__label { font-size: var(--ha-font-size-s, 12px); color: var(--secondary-text-color); }
.stat__value { font-size: var(--ha-font-size-2xl, 24px); font-variant-numeric: tabular-nums; line-height: 1.2; }

.toolbar-row { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ha-space-2, 8px); }
.search { flex: 1; min-width: 200px; display: flex; align-items: center; gap: var(--ha-space-2, 8px); height: 48px; padding: 0 var(--ha-space-3, 12px); border-radius: var(--ha-border-radius-md, 8px); background: var(--card-background-color, #fff); border: 1px solid var(--divider-color); color: var(--secondary-text-color); }
.search input { flex: 1; min-width: 0; height: 100%; border: 0; outline: none; background: transparent; color: var(--primary-text-color); font: inherit; font-size: var(--ha-font-size-l, 16px); }

.chips { display: flex; flex-wrap: wrap; gap: var(--ha-space-2, 8px); }
.chip {
  display: inline-flex; align-items: center; gap: 6px; height: 32px; padding: 0 var(--ha-space-3, 12px);
  border: 1px solid var(--divider-color); border-radius: var(--ha-border-radius-sm, 8px);
  background: transparent; color: var(--primary-text-color); font: inherit; cursor: pointer;
}
.chip ha-icon { --mdc-icon-size: 18px; }
.chip:hover { background: var(--ha-color-fill-neutral-quiet-resting, rgba(127, 127, 127, 0.08)); }
.chip[aria-pressed="true"] { border-color: transparent; background: var(--ha-color-fill-primary-normal-resting, rgba(3, 169, 244, 0.16)); color: var(--ha-color-on-primary-normal, var(--primary-color)); }
.chip:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; }
.chip:disabled { cursor: default; opacity: 0.6; }

.form { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: var(--ha-space-4, 16px); }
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
textarea.field__control { height: auto; min-height: 72px; padding: var(--ha-space-3, 12px); resize: vertical; }
.field__control:focus { box-shadow: inset 0 -2px 0 var(--primary-color); }
.field__control:disabled { color: var(--disabled-text-color, #9e9e9e); }
.field[data-invalid] .field__control { box-shadow: inset 0 -2px 0 var(--error-color); }
.field__hint { font-size: var(--ha-font-size-s, 12px); color: var(--secondary-text-color); }
.field__error { font-size: var(--ha-font-size-s, 12px); color: var(--error-color); }
.field__icon { display: flex; align-items: center; gap: var(--ha-space-2, 8px); }
.field__icon ha-icon { flex: none; color: var(--state-icon-color, #44739e); }
.field--switch { flex-direction: row; align-items: center; justify-content: space-between; gap: var(--ha-space-4, 16px); min-height: 48px; cursor: pointer; }
.field--switch .field__label { font-size: var(--ha-font-size-m, 14px); color: var(--primary-text-color); }
.field--switch .field__text { display: flex; flex-direction: column; }
.switch { position: relative; flex: none; width: 36px; height: 20px; }
.switch input { position: absolute; inset: 0; z-index: 1; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: pointer; }
.switch__track { position: absolute; inset: 3px 0; border-radius: 7px; background: var(--switch-unchecked-track-color, #9e9e9e); opacity: 0.5; }
.switch__thumb { position: absolute; top: 0; left: 0; width: 20px; height: 20px; border-radius: 50%; background: var(--switch-unchecked-button-color, #fafafa); box-shadow: 0 1px 3px rgba(0, 0, 0, 0.4); transition: transform 0.15s; }
.switch input:checked ~ .switch__track { background: var(--switch-checked-track-color, var(--primary-color)); }
.switch input:checked ~ .switch__thumb { transform: translateX(16px); background: var(--switch-checked-button-color, var(--primary-color)); }

.alert { display: flex; gap: var(--ha-space-3, 12px); padding: var(--ha-space-3, 12px) var(--ha-space-4, 16px); border-radius: var(--ha-border-radius-md, 8px); background: var(--ha-color-fill-warning-quiet-resting, rgba(255, 166, 0, 0.12)); }
.alert > ha-icon { flex: none; color: var(--warning-color, #ffa600); }
.alert[data-kind="error"] { background: var(--ha-color-fill-danger-quiet-resting, rgba(219, 68, 55, 0.12)); }
.alert[data-kind="error"] > ha-icon { color: var(--error-color, #db4437); }
.alert[data-kind="info"] { background: var(--ha-color-fill-primary-quiet-resting, rgba(3, 169, 244, 0.08)); }
.alert[data-kind="info"] > ha-icon { color: var(--primary-color); }
.alert__title { font-weight: var(--ha-font-weight-medium, 500); }
.alert p { margin: 0; }

.columns { display: grid; grid-template-columns: minmax(0, 1fr) 340px; gap: var(--ha-space-4, 16px); align-items: start; }
.col { display: flex; flex-direction: column; gap: var(--ha-space-4, 16px); min-width: 0; }
.savebar {
  position: sticky; bottom: var(--ha-space-4, 16px); z-index: 2;
  display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: var(--ha-space-2, 8px);
  padding: var(--ha-space-2, 8px) var(--ha-space-2, 8px) var(--ha-space-2, 8px) var(--ha-space-5, 20px);
  background: var(--card-background-color, #fff); border: 1px solid var(--divider-color);
  border-radius: var(--ha-border-radius-pill, 9999px);
  box-shadow: var(--ha-box-shadow-l, 0 4px 16px rgba(0, 0, 0, 0.18));
}
.savebar__text { margin-inline-end: auto; color: var(--secondary-text-color); }

.progress { height: 6px; border-radius: 3px; background: var(--divider-color); overflow: hidden; margin-top: 4px; }
.progress > span { display: block; height: 100%; background: var(--primary-color); }

dialog {
  width: min(480px, calc(100vw - 32px)); padding: var(--ha-space-6, 24px); border: 0;
  border-radius: var(--ha-dialog-border-radius, var(--ha-border-radius-3xl, 24px));
  background: var(--ha-dialog-surface-background, var(--card-background-color, #fff));
  color: var(--primary-text-color);
}
dialog::backdrop { background: rgba(0, 0, 0, 0.32); }
.dialog__title { margin: 0 0 var(--ha-space-4, 16px); font-size: var(--ha-font-size-2xl, 24px); font-weight: var(--ha-font-weight-normal, 400); }
.dialog__body { display: flex; flex-direction: column; gap: var(--ha-space-4, 16px); }
.dialog__body p { margin: 0; color: var(--secondary-text-color); }
.dialog__actions { display: flex; justify-content: flex-end; gap: var(--ha-space-2, 8px); margin-top: var(--ha-space-6, 24px); }
.picklist { display: flex; flex-direction: column; margin: 0 calc(-1 * var(--ha-space-6, 24px)); }
.picklist button { display: grid; grid-template-columns: 40px minmax(0, 1fr) auto; align-items: center; gap: var(--ha-space-3, 12px); min-height: 52px; padding: 0 var(--ha-space-6, 24px); border: 0; background: none; color: inherit; font: inherit; text-align: start; cursor: pointer; }
.picklist button:hover { background: var(--ha-color-fill-neutral-quiet-resting, rgba(127, 127, 127, 0.08)); }
.picklist ha-icon { color: var(--state-icon-color, #44739e); justify-self: center; }

.toast { position: fixed; left: 50%; bottom: 24px; transform: translateX(-50%); z-index: 10; max-width: calc(100vw - 32px); padding: 14px 20px; border-radius: var(--ha-border-radius-sm, 4px); background: var(--sidebar-background-color, #323232); background: #323232; color: #fff; box-shadow: 0 3px 6px rgba(0,0,0,0.3); }

@media (max-width: 900px) {
  .columns { grid-template-columns: minmax(0, 1fr); }
}
@media (max-width: 599px) {
  .page { padding: var(--ha-space-2, 8px); gap: var(--ha-space-2, 8px); }
  .row { grid-template-columns: 40px minmax(0, 1fr); }
  .row > .row__aside { grid-column: 2; justify-content: flex-start; }
  .savebar { border-radius: var(--ha-border-radius-lg, 12px); }
}
`;

/* ---------- Components ---------- */

const UI = {
  Button({ label, variant, size, onClick, href, disabled, ico, title }) {
    const attrs = { class: "btn", "data-variant": variant || null, "data-size": size || null, title: title || null };
    const kids = [ico ? icon(ico) : null, label];
    if (href) return h("a", { ...attrs, href }, kids);
    // Buttons also sit inside linked rows: a press must not follow the row's link.
    // While its action runs the button is disabled, so a double tap claims once.
    const b = h("button", { ...attrs, type: "button" }, kids);
    b.addEventListener("click", async (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!onClick || b.disabled) return;
      b.disabled = true;
      try {
        await onClick(e);
      } finally {
        if (b.isConnected) b.disabled = !!disabled;
      }
    });
    b.disabled = !!disabled;
    return b;
  },
  Status([state, label]) {
    return h("span", { class: "status", "data-state": state }, label);
  },
  Alert({ kind, title }, kids) {
    const ico = kind === "error" ? "mdi:alert-circle-outline" : kind === "info" ? "mdi:information-outline" : "mdi:alert-outline";
    return h("div", { class: "alert", "data-kind": kind || null, role: kind === "error" ? "alert" : null }, [
      icon(ico),
      h("div", null, [title ? h("div", { class: "alert__title" }, title) : null, kids]),
    ]);
  },
  Card({ title, aside, actions, flush, count }, kids) {
    return h("section", { class: "card" }, [
      title ? h("div", { class: "card-header" }, [h("h2", null, title), count !== undefined ? h("span", { class: "count" }, String(count)) : null, aside ? h("div", { class: "aside" }, aside) : null]) : null,
      h("div", { class: `card-content${flush ? " flush" : ""}` }, kids),
      actions ? h("div", { class: "card-actions" }, actions) : null,
    ]);
  },
  Row({ ico, title, meta, aside, href, tone }) {
    return h(href ? "a" : "div", { class: "row", href: href || null, "data-tone": tone || null }, [
      h("div", { class: "row__icon" }, icon(ico)),
      h("div", null, [h("div", { class: "row__name" }, title), meta ? h("div", { class: "row__meta" }, meta) : null]),
      aside ? h("div", { class: "row__aside" }, aside) : null,
    ]);
  },
  Stat(label, value) {
    return h("div", null, [h("div", { class: "stat__label" }, label), h("div", { class: "stat__value" }, value)]);
  },
  Tag(tone, label) {
    return h("span", { class: "tag", "data-tone": tone }, label);
  },
  Progress(value, target, tone) {
    const pct = target > 0 ? Math.max(0, Math.min(100, (Number(value) / Number(target)) * 100)) : 0;
    return h("div", { class: "progress", role: "progressbar", "aria-valuemin": "0", "aria-valuemax": String(target), "aria-valuenow": String(value) }, h("span", { style: `width:${pct}%`, "data-tone": tone || null }));
  },
  Avatar(name) {
    return h("span", { class: "avatar", "aria-hidden": "true" }, String(name || "?").charAt(0).toUpperCase());
  },
};

/* ---------- Forms ---------- */

/*
 * A form is a list of fields over one plain object of values (the draft).
 * Field: { key, label, type, options, hint, show(values), wide, disabled, min, step }
 * Types: text, textarea, number, select, switch, chips (multi), icon, datetime, date.
 */
function renderField(f, draft, onChange) {
  const v = draft.vals[f.key];
  const set = (val) => onChange(f.key, val);
  let wrap;
  if (f.type === "switch") {
    const input = h("input", { type: "checkbox", role: "switch", onchange: (e) => set(e.target.checked) });
    input.checked = !!v;
    input.disabled = !!f.disabled;
    wrap = h("label", { class: "field field--switch" }, [
      h("span", { class: "field__text" }, [h("span", { class: "field__label" }, f.label), f.hint ? h("span", { class: "field__hint" }, f.hint) : null]),
      h("span", { class: "switch" }, [input, h("span", { class: "switch__track" }), h("span", { class: "switch__thumb" })]),
    ]);
  } else if (f.type === "chips") {
    const sel = new Set(v || []);
    const chips = (typeof f.options === "function" ? f.options(draft.vals) : f.options).map((o) => {
      const b = h("button", { type: "button", class: "chip", "aria-pressed": String(sel.has(o.value)), title: o.hint || null }, [o.icon ? icon(o.icon) : null, o.label]);
      b.disabled = !!f.disabled;
      b.addEventListener("click", () => {
        const cur = new Set(draft.vals[f.key] || []);
        if (cur.has(o.value)) cur.delete(o.value);
        else cur.add(o.value);
        b.setAttribute("aria-pressed", String(cur.has(o.value)));
        set([...cur]);
      });
      return b;
    });
    wrap = h("div", { class: "field" }, [
      h("span", { class: "field__label" }, f.label),
      chips.length ? h("div", { class: "chips" }, chips) : h("span", { class: "field__hint" }, f.empty || "Nothing to choose from yet."),
      f.hint ? h("span", { class: "field__hint" }, f.hint) : null,
    ]);
  } else {
    let control;
    let hintEl = f.hint ? h("span", { class: "field__hint" }, f.hint) : null;
    if (f.type === "select") {
      const opts = typeof f.options === "function" ? f.options(draft.vals) : f.options;
      control = h("select", { class: "field__control" }, opts.map((o) => h("option", { value: o.value }, o.label)));
      const hintFor = (val) => opts.find((o) => o.value === val)?.hint || f.hint || "";
      if (!hintEl) hintEl = h("span", { class: "field__hint" });
      setText(hintEl, hintFor(v ?? ""));
      control.addEventListener("change", (e) => {
        setText(hintEl, hintFor(e.target.value));
        set(e.target.value);
      });
    } else if (f.type === "textarea") {
      control = h("textarea", { class: "field__control", rows: 3, oninput: (e) => set(e.target.value) });
    } else {
      const type = { number: "text", datetime: "datetime-local", date: "date" }[f.type] || "text";
      control = h("input", {
        class: `field__control${f.mono ? " mono" : ""}`, type,
        inputmode: f.type === "number" ? "decimal" : null,
        placeholder: f.placeholder || null,
        oninput: (e) => {
          if (f.type === "number") set(e.target.value === "" ? "" : Number(e.target.value.replace(",", ".")));
          else set(e.target.value);
        },
      });
    }
    control.value = v ?? "";
    control.disabled = !!f.disabled;
    let body = control;
    if (f.type === "icon") {
      const preview = icon(v);
      control.addEventListener("input", (e) => preview.setAttribute("icon", e.target.value || "mdi:checkbox-blank-circle-outline"));
      control.placeholder = "mdi:broom";
      control.classList.add("mono");
      body = h("div", { class: "field__icon" }, [preview, control]);
    }
    wrap = h("label", { class: "field" }, [h("span", { class: "field__label" }, f.label), body, hintEl]);
  }
  if (f.wide || f.type === "chips" || f.type === "textarea") wrap.classList.add("wide");
  wrap.dataset.key = f.key;
  return wrap;
}

function setFieldError(wrap, msg) {
  let err = wrap.querySelector(":scope > .field__error");
  if (!msg) {
    wrap.removeAttribute("data-invalid");
    err?.remove();
    return;
  }
  wrap.setAttribute("data-invalid", "");
  if (!err) err = wrap.appendChild(h("span", { class: "field__error" }));
  setText(err, msg);
}

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/* ---------- Panel ---------- */

class ChoreOpsAdminPanel extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._snap = null;
    this._error = null;
    this._drafts = {};
    this._built = null;
    this._queued = false;
    this._seen = new Map();
    this._ids = null;
    this._idsFor = null;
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
  set panel(panel) { this._panel = panel; this._queue(); }
  set narrow(narrow) { this._narrow = narrow; this._queue(); }

  connectedCallback() {
    this._tick = setInterval(() => this._load(), 60000);
  }
  disconnectedCallback() {
    clearInterval(this._tick);
    clearTimeout(this._debounce);
  }

  _base() { return `/${this._panel?.url_path || "choreops"}`; }
  _path() { return (this._route?.path || "").split("/").filter(Boolean); }

  navigate(path, replace = false) {
    history[replace ? "replaceState" : "pushState"](null, "", path);
    window.dispatchEvent(new CustomEvent("location-changed", { detail: { replace } }));
  }

  _queue() {
    if (this._queued) return;
    this._queued = true;
    requestAnimationFrame(() => {
      this._queued = false;
      if (!this._hass) return;
      if (!this._snap && !this._loading && !this._error) this._load();
      this._watch();
      const key = [this._path().join("/"), this._snapVer, !!this._narrow, this._hass.dockedSidebar, this._error];
      if (!this._built || key.some((k, i) => k !== this._built[i])) {
        // A background refresh must not wipe what someone is typing.
        const onlyData = this._built && key[0] === this._built[0] && key[2] === this._built[2] && key[3] === this._built[3];
        if (onlyData && this._formDirty()) {
          this._built[1] = key[1];
          return;
        }
        this._built = key;
        this._build();
      }
    });
  }

  // Any ChoreOps entity changing means its data changed: fetch the snapshot again.
  _watch() {
    const hass = this._hass;
    if (hass.entities !== this._idsFor) {
      this._idsFor = hass.entities;
      this._ids = Object.values(hass.entities || {}).filter((e) => e.platform === "choreops").map((e) => e.entity_id);
    }
    let changed = false;
    for (const eid of this._ids || []) {
      const st = hass.states[eid];
      if (this._seen.get(eid) !== st) {
        if (this._seen.has(eid)) changed = true;
        this._seen.set(eid, st);
      }
    }
    if (changed && this._snap) {
      clearTimeout(this._debounce);
      this._debounce = setTimeout(() => this._load(), 700);
    }
  }

  async _load() {
    if (!this._hass || this._loading) return;
    this._loading = true;
    try {
      const snap = await this._hass.callWS({ type: "choreops_admin/snapshot" });
      const changed = !same(snap, this._snap);
      this._snap = snap;
      this._error = null;
      if (changed) this._snapVer = (this._snapVer || 0) + 1;
    } catch (err) {
      this._error = err?.code === "unknown_command"
        ? "bridge"
        : err?.message || err?.code || "The ChoreOps data could not be read.";
    } finally {
      this._loading = false;
    }
    this._queue();
  }

  m() { return model(this._snap, this._hass.user); }

  /* ----- feedback ----- */

  toast(text) {
    this._toastEl?.remove();
    this._toastEl = h("div", { class: "toast", role: "status" }, text);
    this.shadowRoot.appendChild(this._toastEl);
    const el = this._toastEl;
    setTimeout(() => el.remove(), 4000);
  }

  _dialog({ title, body, actions, wide }) {
    return new Promise((resolve) => {
      const dlg = h("dialog", { "aria-label": title, style: wide ? "width: min(560px, calc(100vw - 32px))" : null });
      const close = (v) => {
        dlg.close?.();
        dlg.remove();
        resolve(v);
      };
      dlg.addEventListener("cancel", (e) => { e.preventDefault(); close(null); });
      const buttons = (actions || []).map((a) => UI.Button({ label: a.label, variant: a.variant, onClick: () => close(typeof a.value === "function" ? a.value() : a.value) }));
      dlg.append(h("h2", { class: "dialog__title" }, title), h("div", { class: "dialog__body" }, typeof body === "function" ? body(close) : body), buttons.length ? h("div", { class: "dialog__actions" }, buttons) : null);
      this.shadowRoot.appendChild(dlg);
      if (dlg.showModal) dlg.showModal();
      else dlg.setAttribute("open", "");
      (dlg.querySelector("input, select") || buttons[buttons.length - 1])?.focus();
    });
  }

  async confirm({ title, message, confirm }) {
    const v = await this._dialog({ title, body: h("p", null, message), actions: [{ label: "Cancel", value: false }, { label: confirm, variant: "danger", value: true }] });
    return v === true;
  }

  // A list to pick one item from; resolves with the item or null.
  pick({ title, intro, items, empty }) {
    return this._dialog({
      title,
      body: (close) => [
        intro ? h("p", null, intro) : null,
        items.length
          ? h("div", { class: "picklist" }, items.map((it) => h("button", { type: "button", onclick: () => close(it) }, [icon(it.icon), h("span", null, it.name), h("span", { class: "secondary" }, it.aside || "")])))
          : h("p", null, empty || "Nothing to choose from."),
      ],
      actions: [{ label: "Cancel", value: null }],
    });
  }

  async run(label, fn, { quiet } = {}) {
    try {
      const out = await fn();
      if (!quiet) this.toast(label);
      this._load();
      return out ?? true;
    } catch (err) {
      this._dialog({ title: "That did not work", body: h("p", null, err?.message || String(err)), actions: [{ label: "Close", variant: "filled", value: true }] });
      return null;
    }
  }

  service(service, data, response = false) {
    return this._hass.callWS({ type: "call_service", domain: "choreops", service, service_data: data, return_response: response || undefined })
      .then((r) => (response ? r?.response : r));
  }

  /* ----- operations (ChoreOps services, as the approver) ----- */

  _approverName() {
    const m = this.m();
    const a = m.approver;
    if (!a) {
      throw new Error(m.isParent
        ? "Your Home Assistant user is not linked to a ChoreOps profile that can approve. Link it under People."
        : "Only a parent can do that.");
    }
    return a.name;
  }

  /* ----- kid actions: ChoreOps' own buttons, so kiosk mode covers the shared tablets ----- */

  async press(entityId, fallback) {
    if (entityId && this._hass.states[entityId]) {
      return this._hass.callWS({ type: "call_service", domain: "button", service: "press", target: { entity_id: entityId } });
    }
    if (fallback) return fallback();
    throw new Error("ChoreOps has no button for this. Check that claims and approvals are on for this person.");
  }
  claimChore(u, chore) {
    const live = liveOf(this.m(), u.internal_id, chore.internal_id);
    return this.run(`${chore.name}: done! Waiting for a parent`, () => this.press(live?.buttons?.claim, () => this.service("claim_chore", { user_name: u.name, chore_name: chore.name })));
  }
  // With kiosk mode on, ChoreOps treats a kid-side press of Disapprove as undoing the claim.
  undoClaim(u, chore) {
    const live = liveOf(this.m(), u.internal_id, chore.internal_id);
    return this.run(`Took back ${chore.name}`, () => this.press(live?.buttons?.disapprove));
  }
  getReward(u, reward) {
    const btn = this.m().snap.status?.[u.internal_id]?.rewards?.[reward.internal_id]?.buttons?.redeem;
    return this.run(`Asked for ${reward.name}`, () => this.press(btn, () => this.service("redeem_reward", { approver_name: this._approverName(), user_name: u.name, reward_name: reward.name })));
  }
  undoReward(u, reward) {
    const btn = this.m().snap.status?.[u.internal_id]?.rewards?.[reward.internal_id]?.buttons?.disapprove;
    return this.run(`Took back ${reward.name}`, () => this.press(btn));
  }
  approveChore(u, chore) {
    return this.run(`Approved ${chore.name} for ${u.name}`, () => this.service("approve_chore", { approver_name: this._approverName(), user_name: u.name, chore_name: chore.name }));
  }
  disapproveChore(u, chore) {
    return this.run(`Sent ${chore.name} back to ${u.name}`, () => this.service("disapprove_chore", { approver_name: this._approverName(), user_name: u.name, chore_name: chore.name }));
  }
  // Approving needs no claim first, so this gives the points straight away.
  markDone(u, chore) {
    return this.run(`Marked ${chore.name} done for ${u.name}`, () => this.service("approve_chore", { approver_name: this._approverName(), user_name: u.name, chore_name: chore.name }));
  }
  skipChore(u, chore) {
    return this.run(`Skipped ${chore.name} to its next due date`, () => this.service("skip_chore_due_date", { chore_id: chore.internal_id, ...(u ? { user_name: u.name } : {}) }));
  }
  resetOverdue(u, chore) {
    return this.run(`Cleared overdue on ${chore.name}`, () => this.service("reset_overdue_chores", { chore_id: chore.internal_id, ...(u ? { user_name: u.name } : {}) }));
  }
  approveReward(u, reward) {
    return this.run(`Approved ${reward.name} for ${u.name}`, () => this.service("approve_reward", { approver_name: this._approverName(), user_name: u.name, reward_name: reward.name }));
  }
  disapproveReward(u, reward) {
    return this.run(`Declined ${reward.name} for ${u.name}`, () => this.service("disapprove_reward", { approver_name: this._approverName(), user_name: u.name, reward_name: reward.name }));
  }
  redeemReward(u, reward) {
    return this.run(`Asked for ${reward.name} for ${u.name}`, () => this.service("redeem_reward", { approver_name: this._approverName(), user_name: u.name, reward_name: reward.name }));
  }
  applyBonus(u, b) {
    return this.run(`Gave ${u.name} ${b.name} (${signed(b.points)})`, () => this.service("apply_bonus", { approver_name: this._approverName(), user_name: u.name, bonus_name: b.name }));
  }
  applyPenalty(u, p) {
    return this.run(`Gave ${u.name} ${p.name} (${signed(p.points)})`, () => this.service("apply_penalty", { approver_name: this._approverName(), user_name: u.name, penalty_name: p.name }));
  }
  async pickBonus(u) {
    const m = this.m();
    const it = await this.pick({ title: `Bonus for ${u.name}`, items: m.bonuses.map((b) => ({ ...b, aside: signed(b.points) })), empty: "There are no bonuses yet. Add one under Bonuses and penalties." });
    if (it) this.applyBonus(u, it);
  }
  async pickPenalty(u) {
    const m = this.m();
    const it = await this.pick({ title: `Penalty for ${u.name}`, items: m.penalties.map((p) => ({ ...p, aside: signed(p.points) })), empty: "There are no penalties yet. Add one under Bonuses and penalties." });
    if (it) this.applyPenalty(u, it);
  }
  async adjustPoints(u) {
    const amount = h("input", { class: "field__control", inputmode: "decimal", placeholder: "5 or -5" });
    const reason = h("input", { class: "field__control", placeholder: "Helped with groceries" });
    const v = await this._dialog({
      title: `Adjust points for ${u.name}`,
      body: [
        h("p", null, `${u.name} has ${pts(u.points)} points. A negative amount takes points away.`),
        h("label", { class: "field" }, [h("span", { class: "field__label" }, "Amount"), amount]),
        h("label", { class: "field" }, [h("span", { class: "field__label" }, "Reason"), reason]),
      ],
      actions: [{ label: "Cancel", value: null }, { label: "Adjust points", variant: "filled", value: () => ({ amount: Number(String(amount.value).replace(",", ".")), reason: reason.value.trim() }) }],
    });
    if (!v) return;
    if (!Number.isFinite(v.amount) || v.amount === 0) return this.toast("Nothing changed: enter an amount other than 0.");
    this.run(`${signed(v.amount)} points for ${u.name}`, () => this.service("manual_adjust_points", { approver_name: this._approverName(), user_name: u.name, amount: v.amount, reason: v.reason || "Adjusted in the ChoreOps panel" }));
  }
  setPaused(u, paused) {
    return this.run(paused ? `Paused chores for ${u.name}` : `Resumed chores for ${u.name}`, () => this.service("pause_user_chores", { user_name: u.name, paused }));
  }

  /* ----- frame ----- */

  _frame(title, content, { back, actions } = {}) {
    const lead = back
      ? h("a", { class: "icon-btn", href: back, title: "Back", "aria-label": "Back" }, icon("mdi:arrow-left"))
      : this._narrow || this._hass.dockedSidebar === "always_hidden"
        ? h("button", { class: "icon-btn", type: "button", title: "Sidebar", "aria-label": "Sidebar", onclick: () => this.dispatchEvent(new Event("hass-toggle-menu", { bubbles: true, composed: true })) }, icon("mdi:menu"))
        : null;
    const path = this._path().join("/");
    const keep = this._scroller && this._scrollPath === path ? this._scroller.scrollTop : 0;
    this._scroller = h("div", { class: "content" }, h("div", { class: "page" }, content));
    this._scrollPath = path;
    fill(
      this.shadowRoot,
      h("style", null, CSS),
      h("div", { class: "toolbar" }, [lead, h("div", { class: "main-title" }, title), actions]),
      back ? null : this._tabs(),
      this._scroller,
    );
    this._scroller.scrollTop = keep;
  }

  // Tabs follow the viewer's role: kids get their own three pages, parents get
  // Today and a tab per kid, managers also the setup sections.
  _tabs() {
    if (!this._snap || this._error) return null;
    const m = this.m();
    const path = this._path();
    let tabs;
    if (!m.isParent) {
      const kid = path[0] === "kid" ? path[1] : null;
      if (!kid) return null;
      const u = m.user(kid);
      const c = u ? choreCounts(m, u) : { overdue: 0, due: 0 };
      tabs = [
        [`kid/${kid}/chores`, "Chores", "mdi:broom", c.overdue + c.due, (p) => p[0] === "kid" && (p[2] || "chores") === "chores"],
        [`kid/${kid}/rewards`, "Rewards", "mdi:gift-outline", 0, (p) => p[2] === "rewards"],
        [`kid/${kid}/badges`, "Badges", "mdi:medal-outline", 0, (p) => p[2] === "badges"],
      ];
    } else {
      tabs = [["", "Today", "mdi:calendar-today", approvals(m).length, (p) => !p[0]]];
      for (const u of m.assignees) {
        const c = choreCounts(m, u);
        tabs.push([`kid/${u.internal_id}/chores`, u.name, "mdi:account-child-outline", c.overdue, (p) => p[0] === "kid" && p[1] === u.internal_id]);
      }
      if (m.isManager) {
        tabs.push(
          ["chores", "Chores", "mdi:broom", 0, (p) => p[0] === "chores"],
          ["rewards", "Rewards", "mdi:gift-outline", 0, (p) => p[0] === "rewards"],
          ["bonuses", "Bonuses and penalties", "mdi:plus-minus-variant", 0, (p) => p[0] === "bonuses" || p[0] === "penalties"],
          ["badges", "Badges", "mdi:medal-outline", 0, (p) => p[0] === "badges" || p[0] === "achievements"],
          ["people", "People", "mdi:account-group-outline", 0, (p) => p[0] === "people"],
        );
      }
    }
    return h("nav", { class: "tabs", "aria-label": "Chores" }, tabs.map(([p, label, ico, pill, active]) =>
      h("a", { class: "tab", href: p ? `${this._base()}/${p}` : this._base(), "aria-current": active(path) ? "page" : null }, [icon(ico), label, pill ? h("span", { class: "pill", "aria-label": `${pill} need attention` }, String(pill)) : null])));
  }

  _build() {
    this._form = null;
    if (this._error === "bridge") return this._buildNoBridge();
    if (this._error) return this._frame("ChoreOps", UI.Alert({ kind: "error", title: "ChoreOps could not be read" }, h("p", null, this._error)));
    if (!this._snap) return this._frame("Chores", h("p", { class: "intro" }, "Loading chores…"));
    const m = this.m();
    const [section, id, sub] = this._path();
    if (m.role === "none") return this._buildNoAccess();
    if (section === "kid") return this._buildKid(id, sub || "chores");
    if (!section && !m.isParent) return this._kidHome();
    if (section && !m.isManager) {
      // Setup sections are for managers; anyone else goes to their home page.
      this.navigate(this._base(), true);
      return this._frame("Chores", h("p", { class: "intro" }, "Loading chores…"));
    }
    const pages = {
      "": () => this._buildToday(),
      chores: () => (id ? this._buildChore(id) : this._buildChores()),
      rewards: () => (id ? this._buildReward(id) : this._buildRewards()),
      bonuses: () => (id ? this._buildExtra("bonus", id) : this._buildExtras()),
      penalties: () => (id ? this._buildExtra("penalty", id) : this._buildExtras()),
      badges: () => (id ? this._buildBadge(id) : this._buildBadges()),
      achievements: () => (id ? this._buildAchievement(id) : this._buildBadges()),
      people: () => (id ? this._buildPerson(id) : this._buildPeople()),
    };
    return (pages[section || ""] || pages[""])();
  }

  _buildNoBridge() {
    this._frame("ChoreOps", UI.Alert({ kind: "error", title: "The ChoreOps admin bridge is not loaded" }, [
      h("p", null, ["This panel reads ChoreOps through the choreops_admin integration. Add ", h("span", { class: "mono" }, "choreops_admin:"), " to configuration.yaml and restart Home Assistant."]),
    ]));
  }

  _buildNoAccess() {
    const v = this._snap.viewer || {};
    this._frame("Chores", UI.Alert({ kind: "info", title: "Chores are not set up for you" }, [
      h("p", null, `${v.name || "This login"} is not linked to anyone in ChoreOps. A parent can link it under People, or turn on kiosk mode in ChoreOps settings for a shared tablet.`),
    ]));
  }

  // A kid's own login opens their chores. A shared tablet (kiosk) opens the
  // kid it used last, the only kid, or a picker.
  _kidHome() {
    const m = this.m();
    const kids = m.assignees;
    let id = m.role === "assignee" ? m.viewer.user_id : null;
    if (!id) {
      const last = localStorage.getItem("choreops.kid");
      id = kids.find((u) => u.internal_id === last)?.internal_id || (kids.length === 1 ? kids[0].internal_id : null);
    }
    if (id) {
      this.navigate(`${this._base()}/kid/${id}/chores`, true);
      return this._frame("Chores", h("p", { class: "intro" }, "Loading chores…"));
    }
    this._frame("Who is doing chores?", [
      kids.length
        ? h("div", { class: "people" }, kids.map((u) => {
          const c = choreCounts(m, u);
          return h("a", { class: "card person", href: `${this._base()}/kid/${u.internal_id}/chores`, style: "text-decoration:none;color:inherit" }, [
            h("div", { class: "person__top" }, [UI.Avatar(u.name), h("div", { class: "person__name" }, u.name), h("div", { class: "person__points" }, [h("b", null, pts(u.points)), h("span", null, "points")])]),
            h("div", { class: "person__facts" }, [c.overdue ? UI.Tag("overdue", `${c.overdue} overdue`) : null, c.due ? UI.Tag("due", `${c.due} to do now`) : null, !c.overdue && !c.due ? UI.Tag("done", "All caught up") : null]),
          ]);
        }))
        : UI.Alert({ kind: "info", title: "Nobody does chores yet" }, h("p", null, "A parent can add someone under People.")),
    ]);
  }

  _missing(what, back) {
    this._frame(`${what} not found`, UI.Card({ actions: UI.Button({ label: "Go back", variant: "filled", href: back }) }, [
      h("p", { class: "lede", style: "margin-top: var(--ha-space-4, 16px)" }, `This ${what.toLowerCase()} no longer exists. It may have been deleted.`),
    ]), { back });
  }

  /* ----- Kid pages: /kid/<id>/chores | rewards | badges ----- */

  _buildKid(id, sub) {
    const m = this.m();
    const base = this._base();
    // Links can name the kid instead of using their id: /choreops/kid/ethan/chores.
    const slug = (v) => String(v || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
    const u = m.assignees.find((x) => x.internal_id === id) || m.assignees.find((x) => slug(x.name) === slug(id));
    if (!u) return this._missing("Person", base);
    if (u.internal_id !== id) {
      this.navigate(`${base}/kid/${u.internal_id}/${sub}`, true);
      return this._frame(u.name, h("p", { class: "intro" }, "Loading chores…"));
    }
    if (!m.isParent) localStorage.setItem("choreops.kid", id);
    const pages = { chores: () => this._kidChores(m, u), rewards: () => this._kidRewards(m, u), badges: () => this._kidBadges(m, u) };
    const page = pages[sub] ? sub : "chores";
    const seg = m.isParent
      ? h("nav", { class: "segmented", "aria-label": `${u.name}'s pages` }, [["chores", "Chores", "mdi:broom"], ["rewards", "Rewards", "mdi:gift-outline"], ["badges", "Badges", "mdi:medal-outline"]].map(([p, label, ico]) =>
        h("a", { href: `${base}/kid/${id}/${p}`, "aria-current": p === page ? "page" : null }, [icon(ico), label])))
      : null;
    // A shared tablet with several kids can switch between them.
    const others = m.role === "kiosk" && m.assignees.length > 1;
    const actions = others
      ? h("button", { class: "icon-btn", type: "button", title: "Switch person", "aria-label": "Switch person", onclick: () => { localStorage.removeItem("choreops.kid"); this.navigate(`${base}/pick`); } }, icon("mdi:account-switch-outline"))
      : null;
    this._frame(m.isParent ? u.name : `${u.name}'s ${page}`, [this._kidHead(m, u), seg, pages[page]()], { actions });
  }

  _kidHead(m, u) {
    const c = choreCounts(m, u);
    const pp = u.point_periods || {};
    const facts = [
      c.overdue ? UI.Tag("overdue", `${c.overdue} overdue`) : null,
      c.due ? UI.Tag("due", `${c.due} to do now`) : null,
      c.waiting ? UI.Tag("waiting", `${c.waiting} waiting for a parent`) : null,
      !c.overdue && !c.due ? UI.Tag("done", c.done ? "All caught up!" : "Nothing to do right now") : null,
      u.chores_paused ? UI.Tag("blocked", "Chores paused") : null,
      Number(u.points_multiplier ?? 1) !== 1 ? UI.Tag("blocked", `${pts(u.points_multiplier)}× points`) : null,
    ];
    return h("section", { class: "card" }, [
      h("div", { class: "kid-head" }, [
        UI.Avatar(u.name),
        h("div", null, [h("div", { class: "kid-head__name" }, u.name), h("div", { class: "secondary" }, `${signed(pp.daily?.points_earned || 0)} today · ${signed(pp.weekly?.points_earned || 0)} this week`)]),
        h("div", { class: "kid-head__points" }, [h("b", null, pts(u.points)), h("span", { class: "secondary" }, "points")]),
        h("div", { class: "kid-head__facts" }, facts),
      ]),
      m.isParent ? h("div", { class: "card-actions", style: "justify-content:flex-start" }, [
        UI.Button({ label: "Bonus", ico: "mdi:plus-circle-outline", size: "sm", onClick: () => this.pickBonus(u) }),
        UI.Button({ label: "Penalty", ico: "mdi:minus-circle-outline", size: "sm", onClick: () => this.pickPenalty(u) }),
        UI.Button({ label: "Points", ico: "mdi:pencil-outline", size: "sm", onClick: () => this.adjustPoints(u) }),
        UI.Button({ label: u.chores_paused ? "Resume chores" : "Pause chores", ico: u.chores_paused ? "mdi:play" : "mdi:pause", size: "sm", onClick: () => this.setPaused(u, !u.chores_paused) }),
        m.isManager ? UI.Button({ label: "Profile", ico: "mdi:account-cog-outline", size: "sm", href: `${this._base()}/people/${u.internal_id}` }) : null,
      ]) : null,
    ]);
  }

  // One chore row for a kid: coloured by when it is due, with the action on the row.
  _kidChoreRow(m, x) {
    const { user: u, chore, live, tone, cd } = x;
    const kid = !m.isParent;
    const due = live?.due_date;
    const meta = [];
    if (tone === "waiting") meta.push("Waiting for a parent");
    else if (tone === "done") meta.push(cd.last_approved ? `Done ${ago(cd.last_approved)}` : "Done");
    else if (tone === "blocked") meta.push(stateOf(x.state)[1]);
    else if (live?.claim_mode === "blocked_waiting_window" && live?.available_at) meta.push(`Can do it from ${when(live.available_at)}`);
    if (due && tone !== "done") meta.push(`${tone === "overdue" ? "was due" : "due"} ${when(due)}`);
    if (cd.current_streak > 1) meta.push(`${cd.current_streak} day streak`);
    const acts = [];
    if (tone === "overdue") acts.push(UI.Tag("overdue", "Overdue"));
    else if (tone === "due") acts.push(UI.Tag("due", "Due now"));
    if (kid) {
      if (tone === "waiting" && live?.buttons?.disapprove) acts.push(UI.Button({ label: "Undo", size: "sm", onClick: () => this.undoClaim(u, chore) }));
      else if (live?.can_claim) acts.push(UI.Button({ label: chore.auto_approve ? "Done!" : "I did it", ico: "mdi:check-bold", variant: "claim", size: "lg", onClick: () => this.claimChore(u, chore) }));
    } else if (tone === "waiting") {
      acts.push(UI.Button({ label: "Send back", size: "sm", onClick: () => this.disapproveChore(u, chore) }));
      acts.push(UI.Button({ label: "Approve", size: "sm", variant: "filled", onClick: () => this.approveChore(u, chore) }));
    } else if (tone !== "done" && tone !== "blocked") {
      acts.push(UI.Button({ label: "Mark done", size: "sm", variant: "tonal", onClick: () => this.markDone(u, chore) }));
    }
    acts.push(h("span", { class: "row__value" }, `+${pts(chore.default_points)}`));
    return UI.Row({
      ico: tone === "done" ? "mdi:check-circle" : chore.icon,
      title: chore.name,
      meta: meta.join(" · ") || null,
      href: m.isManager ? `${this._base()}/chores/${chore.internal_id}` : null,
      tone,
      aside: acts,
    });
  }

  _kidChores(m, u) {
    const items = kidChores(m, u).sort((a, b) => String(a.live?.due_date || "~").localeCompare(String(b.live?.due_date || "~")) || a.chore.name.localeCompare(b.chore.name));
    const prefs = this._kidPrefs();
    const groups = [
      ["overdue", "Overdue", (x) => x.tone === "overdue"],
      ["due", "To do now", (x) => x.tone === "due"],
      ["waiting", "Waiting for a parent", (x) => x.tone === "waiting"],
      ["week", "Later this week", (x) => x.tone === "later" && x.live?.group === "this_week"],
      ["later", "Later", (x) => x.tone === "later" && x.live?.group !== "this_week"],
      ["blocked", "Not your turn", (x) => x.tone === "blocked", "blocked"],
      ["done", "Done", (x) => x.tone === "done", "done"],
    ];
    const body = [];
    for (const [key, title, test, pref] of groups) {
      const rows = items.filter(test);
      if (!rows.length) continue;
      const hidden = pref && !prefs[pref];
      const tone = { overdue: "overdue", due: "due", waiting: "waiting", done: "done" }[key];
      body.push(h("h3", { class: "group-title" }, [title, tone ? UI.Tag(tone, String(rows.length)) : h("span", null, String(rows.length)),
        pref ? h("span", { style: "margin-inline-start:auto" }, UI.Button({ label: hidden ? "Show" : "Hide", size: "sm", onClick: () => { this._kidPrefs({ [pref]: hidden }); this._built = null; this._queue(); } })) : null]));
      if (hidden) continue;
      // Morning and evening chores are easier to find apart.
      const am = rows.filter((x) => x.live?.is_today_am === true);
      const pm = rows.filter((x) => x.live?.is_today_am === false);
      if (key === "due" && am.length && pm.length) {
        const rest = rows.filter((x) => x.live?.is_today_am !== true && x.live?.is_today_am !== false);
        body.push(h("div", { class: "subgroup" }, "Morning"), h("div", { class: "rows" }, am.map((x) => this._kidChoreRow(m, x))));
        body.push(h("div", { class: "subgroup" }, "Afternoon and evening"), h("div", { class: "rows" }, [...pm, ...rest].map((x) => this._kidChoreRow(m, x))));
      } else {
        body.push(h("div", { class: "rows" }, rows.map((x) => this._kidChoreRow(m, x))));
      }
    }
    return UI.Card({ title: "Chores", count: items.length, flush: true }, body.length ? body : h("p", { class: "empty" }, "No chores yet."));
  }

  _kidPrefs(patch) {
    let p = {};
    try { p = JSON.parse(localStorage.getItem("choreops.prefs") || "{}"); } catch (e) { p = {}; }
    p = { done: true, blocked: false, ...p, ...(patch || {}) };
    if (patch) localStorage.setItem("choreops.prefs", JSON.stringify(p));
    return p;
  }

  _kidRewards(m, u) {
    const kid = !m.isParent;
    const list = m.rewards.filter((r) => !(r.assigned_user_ids || []).length || r.assigned_user_ids.includes(u.internal_id));
    const tiles = list.map((r) => {
      const rd = u.reward_data?.[r.internal_id] || {};
      const cost = Number(r.cost) || 0;
      const have = Number(u.points) || 0;
      const pending = (rd.pending_count || 0) > 0;
      const afford = have >= cost;
      const tone = pending ? "waiting" : afford ? null : "locked";
      const acts = [];
      if (pending) {
        if (kid) acts.push(UI.Button({ label: "Undo", size: "sm", onClick: () => this.undoReward(u, r) }));
        else acts.push(UI.Button({ label: "Decline", size: "sm", onClick: () => this.disapproveReward(u, r) }), UI.Button({ label: "Approve", size: "sm", variant: "filled", onClick: () => this.approveReward(u, r) }));
      } else if (afford) {
        acts.push(kid
          ? UI.Button({ label: "Get it", ico: "mdi:gift", variant: "claim", size: "lg", onClick: () => this.getReward(u, r) })
          : UI.Button({ label: "Ask for it", size: "sm", variant: "tonal", title: `Ask for it on ${u.name}'s behalf; it then waits for approval`, onClick: () => this.redeemReward(u, r) }));
      }
      return h("div", { class: "tile", "data-tone": tone }, [
        h("div", { class: "tile__top" }, [icon(r.icon || "mdi:gift-outline"), h("div", { class: "tile__name" }, r.name), h("div", { class: "tile__value" }, `${pts(cost)} pts`)]),
        r.description ? h("div", { class: "tile__meta" }, r.description) : null,
        pending ? UI.Tag("waiting", "Waiting for a parent") : afford ? UI.Tag("done", "You can get it now") : h("div", null, [UI.Progress(have, cost), h("div", { class: "tile__meta" }, `${pts(cost - have)} more points`)]),
        rd.last_approved ? h("div", { class: "tile__meta" }, `Last got it ${ago(rd.last_approved)}`) : null,
        acts.length ? h("div", { class: "chips" }, acts) : null,
      ]);
    });
    return UI.Card({ title: "Rewards", count: list.length, flush: true }, tiles.length ? h("div", { class: "tiles" }, tiles) : h("p", { class: "empty" }, "There are no rewards yet."));
  }

  _kidBadges(m, u) {
    const uid = u.internal_id;
    const forKid = (x) => !(x.assigned_user_ids || []).length || x.assigned_user_ids.includes(uid);
    const all = (u.point_periods || {}).all_time || {};
    const src = all.by_source || {};
    const chores = (u.chore_periods || {}).all_time || {};
    const cum = this._snap.status?.[uid]?.cumulative || {};
    const earnedCount = (bid) => Number(u.badges_earned?.[bid]?.periods?.all_time?.all_time?.award_count || 0);
    const totalEarned = Object.keys(u.badges_earned || {}).reduce((n, bid) => n + Math.max(1, earnedCount(bid)), 0);

    // Showcase (old Showcase card)
    const showcase = UI.Card({ title: "Showcase" }, h("div", { class: "showcase" }, [
      UI.Stat("Rank", cum.current_badge_name || "—"),
      cum.next_higher_badge_name ? UI.Stat(`To ${cum.next_higher_badge_name}`, `${pts(cum.next_higher_points_needed)} pts`) : null,
      UI.Stat("Points earned", pts(all.points_earned || 0)),
      UI.Stat("Chores done", String(chores.approved || 0)),
      UI.Stat("Best streak", `${chores.longest_streak || 0} days`),
      UI.Stat("Badges earned", String(totalEarned)),
      UI.Stat("Bonuses", signed(src.bonuses || 0)),
      UI.Stat("Penalties", signed(src.penalties || 0)),
    ]));

    // Achievements
    const achTiles = m.achievements.filter(forKid).map((a) => {
      const p = a.progress?.[uid] || {};
      const value = Number(p.current_streak ?? p.current_value ?? p.count ?? 0);
      const target = Number(a.target_value) || 0;
      const chore = a.selected_chore_id ? this._snap.chores?.[a.selected_chore_id] : null;
      const unit = a.type === "chore_streak" ? "days in a row" : a.type === "daily_minimum" ? "chores a day" : "chores";
      return h("div", { class: "tile", "data-tone": p.awarded ? "done" : null }, [
        h("div", { class: "tile__top" }, [icon(a.icon || "mdi:trophy-outline"), h("div", { class: "tile__name" }, a.name), a.reward_points ? h("div", { class: "tile__value" }, `+${pts(a.reward_points)}`) : null]),
        h("div", { class: "tile__meta" }, [ACHIEVEMENT_TYPES.find((t) => t[0] === a.type)?.[1] || sentence(a.type), chore ? ` · ${chore.name}` : "", a.description ? ` · ${a.description}` : ""].join("")),
        p.awarded ? UI.Tag("done", "Earned!") : [UI.Progress(value, target), h("div", { class: "tile__meta" }, `${pts(value)} of ${pts(target)} ${unit}`)],
      ]);
    });

    // Periodic, daily and other badges (old Periodic badges card)
    const progressOf = (b, bp) => {
      const t = b.target?.target_type || "";
      if (b.badge_type === "daily" && t.startsWith("points")) return Number(bp.points_today ?? bp.points_cycle_count ?? 0);
      if (t.startsWith("points")) return Number(bp.points_cycle_count || 0);
      if (t === "chore_count") return Number(bp.chores_cycle_count || 0);
      return Number(bp.days_cycle_count || 0);
    };
    const targetUnit = (t) => (t.startsWith("points") ? "points" : t === "chore_count" ? "chores" : "days");
    const period = (rs) => {
      if (!rs?.start_date && !rs?.end_date) return "";
      const d = (v) => (v ? new Date(`${v}T00:00:00`).toLocaleDateString([], { month: "short", day: "numeric" }) : "");
      return rs.start_date === rs.end_date ? d(rs.end_date) : `${d(rs.start_date)} – ${d(rs.end_date)}`;
    };
    const badgeTiles = m.badges.filter((b) => b.badge_type !== "cumulative" && forKid(b)).map((b) => {
      const bp = u.badge_progress?.[b.internal_id] || {};
      const target = Number(b.target?.threshold_value) || 0;
      const value = progressOf(b, bp);
      const met = bp.criteria_met || (target > 0 && value >= target);
      const times = earnedCount(b.internal_id);
      const award = b.awards?.award_points ? `+${pts(b.awards.award_points)} pts` : null;
      const typeLabel = BADGE_TYPES.find((t) => t[0] === b.badge_type)?.[1] || sentence(b.badge_type);
      const per = period(b.reset_schedule);
      return h("div", { class: "tile", "data-tone": met ? "done" : null }, [
        h("div", { class: "tile__top" }, [icon(b.icon || "mdi:medal-outline"), h("div", { class: "tile__name" }, b.name), award ? h("div", { class: "tile__value" }, award) : null]),
        h("div", { class: "tile__meta" }, [typeLabel, per ? ` · ${per}` : "", b.description ? ` · ${b.description}` : ""].join("")),
        target > 0 ? [UI.Progress(value, target, met ? "done" : null), h("div", { class: "tile__meta" }, met ? "Done for this period!" : `${pts(value)} of ${pts(target)} ${targetUnit(b.target?.target_type || "")}`)] : null,
        h("div", { class: "tile__meta" }, times ? `Earned ${times} ${times === 1 ? "time" : "times"}${u.badges_earned?.[b.internal_id]?.last_awarded_date ? `, last on ${new Date(`${u.badges_earned[b.internal_id].last_awarded_date}T00:00:00`).toLocaleDateString([], { month: "short", day: "numeric" })}` : ""}` : "Not earned yet"),
      ]);
    });

    // Cumulative ranks (old Cumulative badges card)
    const ranks = m.badges.filter((b) => b.badge_type === "cumulative" && forKid(b)).sort((a, b) => (a.target?.threshold_value || 0) - (b.target?.threshold_value || 0));
    let rankBody;
    if (!ranks.length) {
      rankBody = h("p", { class: "empty", style: "padding: 0 16px 16px" }, ["No ranks are set up yet. Ranks are badges earned by collecting points over time.", m.isManager ? [" ", h("a", { href: `${this._base()}/badges/new` }, "Add one")] : null]);
    } else {
      const highest = Number(cum.highest_earned_threshold ?? -1);
      const lifetime = Number(all.points_earned || 0);
      const lo = Number(cum.current_threshold || 0);
      const hi = Number(cum.next_higher_threshold || 0);
      const status = cum.status && cum.status !== "active" ? sentence(cum.status) : null;
      rankBody = [
        h("div", { class: "ranks" }, ranks.map((b) => h("span", { class: "rank", "data-earned": Number(b.target?.threshold_value || 0) <= highest ? "" : null, "data-current": b.internal_id === cum.current_badge_id ? "" : null }, [icon(b.icon || "mdi:medal-outline"), b.name, h("span", { class: "secondary" }, pts(b.target?.threshold_value))]))),
        h("div", { class: "card-content" }, [
          cum.next_higher_badge_name ? [UI.Progress(lifetime - lo, hi - lo), h("p", { class: "secondary", style: "margin:4px 0 0" }, `${pts(cum.next_higher_points_needed)} more points to ${cum.next_higher_badge_name}`)] : h("p", { class: "secondary", style: "margin:0" }, "Top rank reached!"),
          status ? h("p", { class: "secondary", style: "margin:8px 0 0" }, `Status: ${status}${cum.maintenance_end_date ? ` · keep it by ${cum.maintenance_end_date}` : ""}${cum.maintenance_grace_end_date ? ` · grace until ${cum.maintenance_grace_end_date}` : ""}`) : null,
        ]),
      ];
    }

    return [
      showcase,
      UI.Card({ title: "Ranks", flush: true }, rankBody),
      UI.Card({ title: "Badges", count: badgeTiles.length, flush: true }, badgeTiles.length ? h("div", { class: "tiles" }, badgeTiles) : h("p", { class: "empty" }, "No badges yet.")),
      UI.Card({ title: "Achievements", count: achTiles.length, flush: true }, achTiles.length ? h("div", { class: "tiles" }, achTiles) : h("p", { class: "empty" }, "No achievements yet.")),
    ];
  }

  /* ----- Today ----- */

  _buildToday() {
    const m = this.m();
    const waiting = approvals(m);
    const late = overdue(m);
    const base = this._base();
    const intro = m.approver
      ? `Approvals, bonuses and points are given as ${m.approver.name}${m.me ? "" : ", the first profile that can approve, since your Home Assistant user is not linked to a ChoreOps profile"}.`
      : "No ChoreOps profile can approve yet, so approvals will not work. Turn on Can approve for someone under People.";

    const approvalRows = waiting.map((w) => {
      const isChore = w.kind === "chore";
      const value = isChore ? w.item.default_points : -(w.item.cost || 0);
      return UI.Row({
        ico: w.item.icon || (isChore ? "mdi:broom" : "mdi:gift-outline"),
        tone: "waiting",
        title: w.item.name,
        meta: [`${w.user.name} · `, isChore ? "chore" : "reward", w.at ? ` · asked ${ago(w.at)}` : "", w.count > 1 ? ` · ${w.count} times` : ""].join(""),
        aside: [
          h("span", { class: `row__value ${value >= 0 ? "plus" : "minus"}` }, signed(value)),
          UI.Button({ label: isChore ? "Send back" : "Decline", size: "sm", onClick: () => (isChore ? this.disapproveChore(w.user, w.item) : this.disapproveReward(w.user, w.item)) }),
          UI.Button({ label: "Approve", size: "sm", variant: "filled", onClick: () => (isChore ? this.approveChore(w.user, w.item) : this.approveReward(w.user, w.item)) }),
        ],
      });
    });

    const people = m.assignees.map((u) => {
      const c = choreCounts(m, u);
      const today = u.point_periods?.daily?.points_earned || 0;
      const week = u.point_periods?.weekly?.points_earned || 0;
      return h("section", { class: "card person" }, [
        h("a", { class: "person__top", href: `${base}/kid/${u.internal_id}/chores` }, [
          UI.Avatar(u.name),
          h("div", null, [h("div", { class: "person__name" }, u.name), h("div", { class: "secondary" }, `${signed(today)} today · ${signed(week)} this week`)]),
          h("div", { class: "person__points" }, [h("b", null, pts(u.points)), h("span", null, "points")]),
        ]),
        h("div", { class: "person__facts" }, [
          h("span", null, [h("b", null, String(c.done)), " done"]),
          h("span", null, [h("b", null, String(c.open)), " to do"]),
          c.due ? UI.Tag("due", `${c.due} due now`) : null,
          c.waiting ? h("span", null, [h("b", null, String(c.waiting)), " waiting"]) : null,
          c.overdue ? h("span", { class: "bad" }, [h("b", { class: "bad" }, String(c.overdue)), " overdue"]) : null,
          u.chores_paused ? h("span", null, "Chores paused") : null,
        ]),
        h("div", { class: "card-actions" }, [
          UI.Button({ label: "Open", ico: "mdi:arrow-right", size: "sm", href: `${base}/kid/${u.internal_id}/chores` }),
          UI.Button({ label: "Bonus", ico: "mdi:plus-circle-outline", size: "sm", onClick: () => this.pickBonus(u) }),
          UI.Button({ label: "Penalty", ico: "mdi:minus-circle-outline", size: "sm", onClick: () => this.pickPenalty(u) }),
          UI.Button({ label: "Points", ico: "mdi:pencil-outline", size: "sm", onClick: () => this.adjustPoints(u) }),
        ]),
      ]);
    });

    const lateRows = late.map((o) => UI.Row({
      ico: o.chore.icon,
      tone: "overdue",
      title: o.chore.name,
      meta: `${o.user.name} · ${stateOf(o.state)[1].toLowerCase()}${o.since ? ` since ${when(o.since)}` : ""}`,
      href: null,
      aside: [
        UI.Button({ label: "Skip", size: "sm", title: "Move it to its next due date", onClick: () => this.skipChore(o.user, o.chore) }),
        UI.Button({ label: "Clear overdue", size: "sm", onClick: () => this.resetOverdue(o.user, o.chore) }),
        UI.Button({ label: "Mark done", size: "sm", variant: "tonal", onClick: () => this.markDone(o.user, o.chore) }),
      ],
    }));

    const dueRows = dueNow(m).map((x) => UI.Row({
      ico: x.chore.icon,
      tone: "due",
      title: x.chore.name,
      meta: [x.user.name, x.live?.due_date ? `due ${when(x.live.due_date)}` : "today"].join(" · "),
      href: m.isManager ? `${base}/chores/${x.chore.internal_id}` : `${base}/kid/${x.user.internal_id}/chores`,
      aside: [
        x.live?.can_claim === false ? null : UI.Button({ label: "Mark done", size: "sm", variant: "tonal", onClick: () => this.markDone(x.user, x.chore) }),
        h("span", { class: "row__value" }, `+${pts(x.chore.default_points)}`),
      ],
    }));

    this._frame(this._snap.title || "Chores", [
      h("p", { class: "intro" }, intro),
      UI.Card({ title: "Waiting for approval", count: waiting.length, flush: true }, approvalRows.length ? h("div", { class: "rows" }, approvalRows) : h("p", { class: "empty" }, "Nothing is waiting for approval.")),
      m.assignees.length ? h("h2", { class: "section-title" }, "Kids") : null,
      m.assignees.length ? h("div", { class: "people" }, people) : UI.Alert({ kind: "info", title: "Nobody does chores yet" }, h("p", null, ["Add a person under ", h("a", { href: `${base}/people/new` }, "People"), " and turn on Can be assigned chores."])),
      late.length ? UI.Card({ title: "Overdue", count: late.length, flush: true }, h("div", { class: "rows" }, lateRows)) : null,
      dueRows.length ? UI.Card({ title: "Due now", count: dueRows.length, flush: true }, h("div", { class: "rows" }, dueRows)) : null,
    ]);
  }

  /* ----- Chores ----- */

  _buildChores() {
    const m = this.m();
    const base = this._base();
    this._filter ||= { q: "", who: "" };
    const list = h("div", { class: "rows" });
    const countEl = h("span", { class: "count" });
    const draw = () => {
      const q = this._filter.q.trim().toLowerCase();
      const who = this._filter.who;
      const shown = m.chores.filter((c) => (!q || c.name.toLowerCase().includes(q) || (c.description || "").toLowerCase().includes(q)) && (!who || (c.assigned_user_ids || []).includes(who)));
      setText(countEl, String(shown.length));
      fill(list, ...(shown.length ? shown.map((c) => {
        // Per assignee: their state, and the action that fits it, right on the row.
        let rowTone = null;
        const states = (c.assigned_user_ids || []).map((uid) => {
          const u = m.user(uid);
          if (!u) return null;
          const live = liveOf(m, uid, c.internal_id);
          const st = choreState(u, c.internal_id, m);
          const tone = bucket(live, st);
          if (TONE_RANK.indexOf(tone) < TONE_RANK.indexOf(rowTone ?? "done")) rowTone = tone;
          const label = tone === "due" ? "Due now" : stateOf(st)[1];
          const acts = tone === "waiting"
            ? [UI.Button({ label: "Send back", size: "sm", onClick: () => this.disapproveChore(u, c) }), UI.Button({ label: "Approve", size: "sm", variant: "filled", onClick: () => this.approveChore(u, c) })]
            : tone === "due" || tone === "overdue" ? [UI.Button({ label: "Mark done", size: "sm", variant: "tonal", onClick: () => this.markDone(u, c) })] : [];
          const tag = ["overdue", "due", "waiting", "done"].includes(tone) ? UI.Tag(tone, `${u.name}: ${label}`) : UI.Status([stateOf(st)[0], `${u.name}: ${label}`]);
          return h("span", { class: "who" }, [tag, ...acts]);
        });
        return UI.Row({
          ico: c.icon,
          title: c.name,
          tone: rowTone === "done" ? null : rowTone,
          meta: [schedule(m, c), names(m, c.assigned_user_ids).length ? "" : " · nobody assigned"].join(""),
          href: `${base}/chores/${c.internal_id}`,
          aside: [h("span", { style: "display:flex;flex-wrap:wrap;gap:4px 12px;justify-content:flex-end" }, states), h("span", { class: "row__value" }, `${pts(c.default_points)} pts`)],
        });
      }) : [h("p", { class: "empty", style: "padding: 8px 16px" }, m.chores.length ? "No chore matches." : "There are no chores yet.")]));
    };
    const search = h("input", { type: "search", placeholder: "Search chores", "aria-label": "Search chores", oninput: (e) => { this._filter.q = e.target.value; draw(); } });
    search.value = this._filter.q;
    const whoChips = h("div", { class: "chips" }, [{ id: "", name: "Everyone" }, ...m.assignees.map((u) => ({ id: u.internal_id, name: u.name }))].map((p) => {
      const b = h("button", { type: "button", class: "chip", "aria-pressed": String(this._filter.who === p.id) }, p.name);
      b.addEventListener("click", () => {
        this._filter.who = p.id;
        whoChips.querySelectorAll(".chip").forEach((c) => c.setAttribute("aria-pressed", String(c === b)));
        draw();
      });
      return b;
    }));
    draw();
    this._frame("Chores", [
      h("div", { class: "toolbar-row" }, [h("label", { class: "search" }, [icon("mdi:magnify"), search]), UI.Button({ label: "Add chore", ico: "mdi:plus", variant: "filled", href: `${base}/chores/new` })]),
      m.assignees.length > 1 ? whoChips : null,
      h("section", { class: "card" }, [h("div", { class: "card-header" }, [h("h2", null, "All chores"), countEl]), h("div", { class: "card-content flush" }, list)]),
    ]);
  }

  _choreFields(m, isNew) {
    const freqs = optionsFrom(this._snap, "recurring_frequency", ["none", "daily", "daily_multi", "weekly", "biweekly", "monthly", "quarterly", "yearly", "custom", "custom_from_complete", "week_end", "month_end", "quarter_end", "year_end"]);
    const isCustom = (v) => DAY_RE_CUSTOM.test(v.recurring_frequency || "");
    return [
      { section: "Chore" },
      { key: "name", label: "Name", type: "text" },
      { key: "icon", label: "Icon", type: "icon" },
      { key: "default_points", label: "Points", type: "number" },
      { key: "description", label: "Description", type: "textarea" },
      { key: "assigned_user_ids", label: "Assigned to", type: "chips", options: m.assignees.map((u) => ({ value: u.internal_id, label: u.name })), empty: "Nobody can be assigned chores yet. Turn it on for someone under People." },
      { section: "Schedule" },
      { key: "recurring_frequency", label: "Repeats", type: "select", options: freqs },
      { key: "custom_interval", label: "Every", type: "number", show: isCustom },
      { key: "custom_interval_unit", label: "Unit", type: "select", options: optionsFrom(this._snap, "custom_interval_unit", ["hours", "days", "weeks", "months"]), show: isCustom },
      { key: "due_date", label: "Next due", type: "datetime", hint: "Leave empty for no due date." },
      { key: "applicable_days", label: "Only on", type: "chips", options: DAYS.map(([v, l]) => ({ value: v, label: l })), hint: "None selected means any day.", show: (v) => v.recurring_frequency !== "none" },
      { key: "chore_due_window_offset", label: "Due window opens before", type: "text", mono: true, hint: "Like 0d 1h 0m" },
      { key: "chore_due_reminder_offset", label: "Reminder before due", type: "text", mono: true, hint: "Like 0d 0h 30m" },
      { section: "Rules" },
      { key: "completion_criteria", label: "Shared how", type: "select", options: optionsFrom(this._snap, "completion_criteria"), disabled: !isNew, hint: isNew ? null : "Change this in ChoreOps settings; the service cannot change it on an existing chore." },
      { key: "standby_claim_mode", label: "Standby can claim", type: "select", options: optionsFrom(this._snap, "standby_claim_mode"), show: (v) => v.completion_criteria === "rotation_primary_standby" },
      { key: "approval_reset_type", label: "Can be done", type: "select", options: optionsFrom(this._snap, "approval_reset_type") },
      { key: "approval_reset_pending_claim_action", label: "Unapproved claims at reset", type: "select", options: optionsFrom(this._snap, "approval_reset_pending_claim_action") },
      { key: "overdue_handling_type", label: "When it is late", type: "select", options: optionsFrom(this._snap, "overdue_handling_type") },
      { key: "auto_approve", label: "Approve automatically", type: "switch", hint: "Points are given as soon as it is claimed." },
      { key: "chore_claim_lock_until_window", label: "Only claimable in the due window", type: "switch" },
      { key: "show_on_calendar", label: "Show on the calendar", type: "switch" },
      { section: "Notifications" },
      { key: "notify_on_claim", label: "When claimed", type: "switch" },
      { key: "notify_on_approval", label: "When approved", type: "switch" },
      { key: "notify_on_disapproval", label: "When sent back", type: "switch" },
      { key: "notify_on_overdue", label: "When overdue", type: "switch" },
      { key: "notify_on_due_window", label: "When the due window opens", type: "switch" },
      { key: "notify_due_reminder", label: "Reminder before due", type: "switch" },
    ];
  }

  _choreValues(c) {
    const daysIn = (c.applicable_days || []).map((d) => (typeof d === "number" ? DAYS[d]?.[0] : d)).filter(Boolean);
    return {
      name: c.name || "",
      icon: c.icon || "",
      default_points: c.default_points ?? 1,
      description: c.description || "",
      assigned_user_ids: [...(c.assigned_user_ids || [])],
      recurring_frequency: c.recurring_frequency || "none",
      custom_interval: c.custom_interval ?? "",
      custom_interval_unit: c.custom_interval_unit || "days",
      due_date: toLocalInput(c.due_date),
      applicable_days: daysIn,
      chore_due_window_offset: c.chore_due_window_offset || "0d 0h 0m",
      chore_due_reminder_offset: c.chore_due_reminder_offset || "0d 0h 30m",
      completion_criteria: c.completion_criteria || "independent",
      standby_claim_mode: c.standby_claim_mode || "anytime",
      approval_reset_type: c.approval_reset_type || "at_midnight_once",
      approval_reset_pending_claim_action: c.approval_reset_pending_claim_action || "auto_approve_pending",
      overdue_handling_type: c.overdue_handling_type || "never_overdue",
      auto_approve: !!c.auto_approve,
      chore_claim_lock_until_window: !!c.chore_claim_lock_until_window,
      show_on_calendar: c.show_on_calendar ?? true,
      notify_on_claim: c.notify_on_claim ?? true,
      notify_on_approval: c.notify_on_approval ?? false,
      notify_on_disapproval: c.notify_on_disapproval ?? false,
      notify_on_overdue: c.notify_on_overdue ?? true,
      notify_on_due_window: c.notify_on_due_window ?? false,
      notify_due_reminder: c.notify_due_reminder ?? true,
    };
  }

  async _saveChore(m, chore, vals, init) {
    const SVC = {
      name: "name", icon: "icon", default_points: "points", description: "description",
      recurring_frequency: "frequency", custom_interval: "custom_interval", custom_interval_unit: "custom_interval_unit",
      applicable_days: "applicable_days", completion_criteria: "completion_criteria", standby_claim_mode: "standby_claim_mode",
      approval_reset_type: "approval_reset_type", approval_reset_pending_claim_action: "pending_claims",
      overdue_handling_type: "overdue_handling", auto_approve: "auto_approve", chore_claim_lock_until_window: "chore_claim_lock_until_window",
      chore_due_window_offset: "due_window_offset", chore_due_reminder_offset: "due_reminder_offset", show_on_calendar: "show_on_calendar",
      notify_on_claim: "notify_on_claim", notify_on_approval: "notify_on_approval", notify_on_disapproval: "notify_on_disapproval",
      notify_on_overdue: "notify_on_overdue", notify_on_due_window: "notify_on_due_window", notify_due_reminder: "notify_due_reminder",
    };
    const SCHEDULE = ["recurring_frequency", "custom_interval", "custom_interval_unit", "applicable_days"];
    const changed = (k) => !chore || !same(vals[k], init[k]);
    const scheduleChanged = SCHEDULE.some(changed);
    const data = {};
    for (const [k, svc] of Object.entries(SVC)) {
      if (k === "completion_criteria" && chore) continue;
      if (!changed(k) && !(scheduleChanged && SCHEDULE.includes(k))) continue;
      let v = vals[k];
      if ((k === "custom_interval" || k === "custom_interval_unit") && !DAY_RE_CUSTOM.test(vals.recurring_frequency)) continue;
      if (k === "standby_claim_mode" && vals.completion_criteria !== "rotation_primary_standby") continue;
      if (k === "custom_interval") v = v === "" ? undefined : Number(v);
      if (v === undefined) continue;
      data[svc] = v;
    }
    if (changed("assigned_user_ids")) data.assigned_user_names = names(m, vals.assigned_user_ids);
    const due = fromLocalInput(vals.due_date);
    if (!chore) {
      if (due) data.due_date = due;
      const res = await this.service("create_chore", data, true);
      return { id: res?.chore_id };
    }
    if (changed("due_date") && due) data.due_date = due;
    if (Object.keys(data).length) await this.service("update_chore", { id: chore.internal_id, ...data }, true);
    if (changed("due_date") && !due) await this.service("set_chore_due_date", { chore_name: vals.name || chore.name });
    return { id: chore.internal_id };
  }

  _buildChore(id) {
    const m = this.m();
    const base = this._base();
    const isNew = id === "new";
    const chore = isNew ? null : this._snap.chores?.[id];
    if (!isNew && !chore) return this._missing("Chore", `${base}/chores`);
    const init = this._choreValues(chore || { assigned_user_ids: m.assignees.length === 1 ? [m.assignees[0].internal_id] : [] });
    const form = this._formCard({
      key: `chore:${id}`,
      fields: this._choreFields(m, isNew),
      init,
      isNew,
      save: async (vals) => {
        const r = await this._saveChore(m, chore, vals, init);
        return r;
      },
      after: (r) => (isNew && r?.id ? this.navigate(`${base}/chores/${r.id}`, true) : null),
      noun: "chore",
    });

    const side = [];
    if (chore) {
      const daily = chore.recurring_frequency === "daily_multi";
      const rows = (chore.assigned_user_ids || []).map((uid) => {
        const u = m.user(uid);
        if (!u) return null;
        const cd = u.chore_data?.[chore.internal_id] || {};
        const live = liveOf(m, uid, chore.internal_id);
        const st = choreState(u, chore.internal_id, m);
        const due = live?.due_date || chore.per_assignee_due_dates?.[uid] || chore.due_date;
        const acts = [];
        if (st.startsWith("claimed")) {
          acts.push(UI.Button({ label: "Send back", size: "sm", onClick: () => this.disapproveChore(u, chore) }));
          acts.push(UI.Button({ label: "Approve", size: "sm", variant: "filled", onClick: () => this.approveChore(u, chore) }));
        } else if (!["approved", "completed", "completed_by_other", "not_my_turn"].includes(st)) {
          acts.push(UI.Button({ label: "Mark done", size: "sm", variant: "tonal", onClick: () => this.markDone(u, chore) }));
        }
        if (st === "overdue" || st === "missed") acts.push(UI.Button({ label: "Clear overdue", size: "sm", onClick: () => this.resetOverdue(u, chore) }));
        if (due && chore.recurring_frequency !== "none") acts.push(UI.Button({ label: "Skip", size: "sm", title: "Move to the next due date", onClick: () => this.skipChore(u, chore) }));
        const tone = bucket(live, st);
        return h("div", { class: "row", style: "grid-template-columns: minmax(0,1fr)", "data-tone": tone === "done" || tone === "later" ? null : tone }, [
          h("div", null, [
            h("div", { style: "display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap" }, [h("span", { class: "row__name" }, u.name), UI.Status(stateOf(st))]),
            h("div", { class: "row__meta" }, [
              due ? `Due ${when(due)}` : "No due date",
              cd.last_completed ? ` · last done ${ago(cd.last_completed)}` : "",
              cd.current_streak ? ` · ${cd.current_streak} day streak` : "",
            ].join("")),
            acts.length ? h("div", { class: "chips", style: "margin-top:8px" }, acts) : null,
          ]),
        ]);
      });
      side.push(UI.Card({ title: "Today", flush: true }, rows.filter(Boolean).length ? h("div", { class: "rows" }, rows) : h("p", { class: "empty" }, "Nobody is assigned.")));
      if (daily) side.push(UI.Alert({ kind: "info", title: "Times of day" }, h("p", null, ["Set the times for a chore that repeats several times a day in ", h("a", { href: SETTINGS_URL }, "ChoreOps settings"), "."])));
      side.push(UI.Card({ title: "Delete", actions: [UI.Button({ label: "Delete chore", variant: "danger-text", onClick: async () => {
        if (!(await this.confirm({ title: `Delete ${chore.name}?`, message: "Its history and points already given stay. Its buttons and sensors are removed.", confirm: "Delete chore" }))) return;
        const ok = await this.run(`Deleted ${chore.name}`, () => this.service("delete_chore", { id: chore.internal_id }));
        if (ok) this.navigate(`${base}/chores`, true);
      } })] }, h("p", { class: "lede", style: "margin:0" }, "Removes the chore for everyone.")));
    }
    this._frame(isNew ? "New chore" : chore.name, h("div", { class: "columns" }, [h("div", { class: "col" }, form), h("div", { class: "col" }, side)]), { back: `${base}/chores` });
  }

  /* ----- generic form card ----- */

  _formDirty() {
    const f = this._form;
    if (!f) return false;
    const d = this._drafts[f.key];
    return !!d && !same(d.vals, f.init);
  }

  // Sections of fields with a sticky save bar. save(vals) resolves { errors } or a result for after().
  _formCard({ key, fields, init, isNew, save, after, noun, extra }) {
    let d = this._drafts[key];
    if (!d || !same(d.init, init) && !this._formDirtyFor(key)) d = this._drafts[key] = { vals: structuredClone(init), init: structuredClone(init), errors: {}, saving: false, banner: null };
    this._form = { key, init: d.init, isNew };
    const wraps = [];
    const sections = [];
    let cur = null;
    const banner = h("div");
    const bar = h("div", { class: "savebar" });
    const sync = () => {
      for (const { f, el } of wraps) {
        el.hidden = f.show ? !f.show(d.vals) : false;
        setFieldError(el, d.errors[f.key]);
      }
      for (const s of sections) s.card.hidden = s.wraps.every((w) => w.hidden);
      fill(banner, d.banner ? UI.Alert({ kind: "error", title: `The ${noun} was not saved` }, h("p", null, d.banner)) : null);
      const dirty = !same(d.vals, d.init);
      bar.hidden = !isNew && !dirty && !d.saving;
      fill(
        bar,
        h("span", { class: "savebar__text" }, d.saving ? "Saving…" : isNew ? `New ${noun}` : "Unsaved changes"),
        isNew ? null : UI.Button({ label: "Discard", disabled: d.saving, onClick: () => { this._drafts[key] = null; this._built = null; this._queue(); } }),
        UI.Button({ label: d.saving ? "Saving…" : isNew ? `Create ${noun}` : "Save", variant: "filled", disabled: d.saving, onClick: submit }),
      );
    };
    const submit = async () => {
      d.saving = true;
      d.errors = {};
      d.banner = null;
      sync();
      try {
        const r = await save(structuredClone(d.vals));
        if (r?.errors && Object.keys(r.errors).length) {
          const known = new Set(fields.map((f) => f.key));
          for (const [k, msg] of Object.entries(r.errors)) {
            const fk = (extra?.errorKey?.(k)) || k;
            if (known.has(fk)) d.errors[fk] = msg;
            else d.banner = d.banner ? `${d.banner} ${msg}` : msg;
          }
          if (!d.banner && Object.keys(d.errors).length) d.banner = "Check the highlighted fields.";
          d.saving = false;
          sync();
          return;
        }
        this._drafts[key] = null;
        this.toast(isNew ? `Created the ${noun}` : `Saved the ${noun}`);
        await this._load();
        this._built = null;
        if (after) after(r);
        this._queue();
      } catch (err) {
        d.saving = false;
        d.banner = err?.message || String(err);
        sync();
      }
    };
    const onChange = (k, v) => {
      d.vals[k] = v;
      if (d.errors[k]) delete d.errors[k];
      sync();
    };
    for (const f of fields) {
      if (f.section) {
        cur = { title: f.section, grid: h("div", { class: "form" }), wraps: [] };
        cur.card = UI.Card({ title: f.section }, cur.grid);
        sections.push(cur);
        continue;
      }
      const el = renderField(f, d, onChange);
      wraps.push({ f, el });
      cur.wraps.push(el);
      cur.grid.appendChild(el);
    }
    sync();
    return [banner, ...sections.map((s) => s.card), bar];
  }
  _formDirtyFor(key) {
    const d = this._drafts[key];
    return !!d && !same(d.vals, d.init);
  }

  /* ----- Rewards ----- */

  _buildRewards() {
    const m = this.m();
    const base = this._base();
    const rows = m.rewards.map((r) => {
      const pending = m.assignees.reduce((n, u) => n + (u.reward_data?.[r.internal_id]?.pending_count || 0), 0);
      return UI.Row({
        ico: r.icon || "mdi:gift-outline",
        title: r.name,
        meta: [r.description, names(m, r.assigned_user_ids).length ? `For ${names(m, r.assigned_user_ids).join(", ")}` : "For everyone"].filter(Boolean).join(" · "),
        href: `${base}/rewards/${r.internal_id}`,
        aside: [pending ? UI.Status(["claimed", `${pending} waiting`]) : null, h("span", { class: "row__value" }, `${pts(r.cost)} pts`)],
      });
    });
    this._frame("Rewards", [
      h("div", { class: "head" }, [h("p", { class: "intro" }, "What points can buy. Asking for a reward waits for your approval before the points are taken."), UI.Button({ label: "Add reward", ico: "mdi:plus", variant: "filled", href: `${base}/rewards/new` })]),
      UI.Card({ title: "Rewards", count: rows.length, flush: true }, rows.length ? h("div", { class: "rows" }, rows) : h("p", { class: "empty" }, "There are no rewards yet.")),
    ]);
  }

  _buildReward(id) {
    const m = this.m();
    const base = this._base();
    const isNew = id === "new";
    const reward = isNew ? null : this._snap.rewards?.[id];
    if (!isNew && !reward) return this._missing("Reward", `${base}/rewards`);
    const init = {
      name: reward?.name || "",
      icon: reward?.icon || "mdi:gift-outline",
      cost: reward?.cost ?? 10,
      description: reward?.description || "",
      assigned_user_ids: [...(reward?.assigned_user_ids || [])],
    };
    const fields = [
      { section: "Reward" },
      { key: "name", label: "Name", type: "text" },
      { key: "icon", label: "Icon", type: "icon" },
      { key: "cost", label: "Cost in points", type: "number" },
      { key: "description", label: "Description", type: "textarea" },
      { key: "assigned_user_ids", label: "For", type: "chips", options: m.assignees.map((u) => ({ value: u.internal_id, label: u.name })), hint: "None selected means everyone." },
    ];
    const form = this._formCard({
      key: `reward:${id}`, fields, init, isNew, noun: "reward",
      save: async (v) => {
        const data = { name: v.name, cost: Number(v.cost) || 0, description: v.description, icon: v.icon, assigned_user_names: names(m, v.assigned_user_ids) };
        if (isNew) {
          const res = await this.service("create_reward", data, true);
          return { id: res?.id ?? res?.reward_id };
        }
        await this.service("update_reward", { id: reward.internal_id, ...data }, true);
        return { id: reward.internal_id };
      },
      after: (r) => (isNew && r?.id ? this.navigate(`${base}/rewards/${r.id}`, true) : null),
    });
    const side = [];
    if (reward) {
      const who = (reward.assigned_user_ids?.length ? reward.assigned_user_ids.map((x) => m.user(x)).filter(Boolean) : m.assignees);
      side.push(UI.Card({ title: "People", flush: true }, h("div", { class: "rows" }, who.map((u) => {
        const rd = u.reward_data?.[reward.internal_id] || {};
        const acts = rd.pending_count
          ? [UI.Button({ label: "Decline", size: "sm", onClick: () => this.disapproveReward(u, reward) }), UI.Button({ label: "Approve", size: "sm", variant: "filled", onClick: () => this.approveReward(u, reward) })]
          : [UI.Button({ label: "Ask for it", size: "sm", title: `Ask for it on ${u.name}'s behalf; it then waits for approval`, onClick: () => this.redeemReward(u, reward) })];
        return h("div", { class: "row", style: "grid-template-columns: minmax(0,1fr)" }, [h("div", null, [
          h("div", { style: "display:flex;justify-content:space-between;gap:8px" }, [h("span", { class: "row__name" }, u.name), h("span", { class: "secondary" }, `${pts(u.points)} pts`)]),
          h("div", { class: "row__meta" }, rd.pending_count ? `Asked ${ago(rd.last_claimed)}` : rd.last_approved ? `Last approved ${ago(rd.last_approved)}` : "Never claimed"),
          h("div", { class: "chips", style: "margin-top:8px" }, acts),
        ])]);
      }))));
      side.push(UI.Card({ title: "Delete", actions: [UI.Button({ label: "Delete reward", variant: "danger-text", onClick: async () => {
        if (!(await this.confirm({ title: `Delete ${reward.name}?`, message: "Points already spent on it stay spent.", confirm: "Delete reward" }))) return;
        if (await this.run(`Deleted ${reward.name}`, () => this.service("delete_reward", { id: reward.internal_id }))) this.navigate(`${base}/rewards`, true);
      } })] }, h("p", { class: "lede", style: "margin:0" }, "Removes it from the shop.")));
    }
    this._frame(isNew ? "New reward" : reward.name, h("div", { class: "columns" }, [h("div", { class: "col" }, form), h("div", { class: "col" }, side)]), { back: `${base}/rewards` });
  }

  /* ----- Bonuses and penalties ----- */

  _buildExtras() {
    const m = this.m();
    const base = this._base();
    const list = (items, kind) => items.map((b) => UI.Row({
      ico: b.icon || (kind === "bonus" ? "mdi:plus-circle-outline" : "mdi:minus-circle-outline"),
      title: b.name,
      meta: b.description || null,
      href: `${base}/${kind === "bonus" ? "bonuses" : "penalties"}/${b.internal_id}`,
      aside: h("span", { class: `row__value ${kind === "bonus" ? "plus" : "minus"}` }, signed(b.points)),
    }));
    this._frame("Bonuses and penalties", [
      h("p", { class: "intro" }, "Points you give or take by hand. Give one from Today or from a person's page."),
      UI.Card({ title: "Bonuses", count: m.bonuses.length, flush: true, aside: UI.Button({ label: "Add bonus", ico: "mdi:plus", size: "sm", href: `${base}/bonuses/new` }) }, m.bonuses.length ? h("div", { class: "rows" }, list(m.bonuses, "bonus")) : h("p", { class: "empty" }, "There are no bonuses yet.")),
      UI.Card({ title: "Penalties", count: m.penalties.length, flush: true, aside: UI.Button({ label: "Add penalty", ico: "mdi:plus", size: "sm", href: `${base}/penalties/new` }) }, m.penalties.length ? h("div", { class: "rows" }, list(m.penalties, "penalty")) : h("p", { class: "empty" }, "There are no penalties yet.")),
    ]);
  }

  _buildExtra(kind, id) {
    const m = this.m();
    const base = this._base();
    const isBonus = kind === "bonus";
    const coll = isBonus ? this._snap.bonuses : this._snap.penalties;
    const isNew = id === "new";
    const item = isNew ? null : coll?.[id];
    const back = `${base}/bonuses`;
    const noun = isBonus ? "bonus" : "penalty";
    if (!isNew && !item) return this._missing(isBonus ? "Bonus" : "Penalty", back);
    const P = isBonus ? { desc: "bonus_description", pts: "bonus_points" } : { desc: "penalty_description", pts: "penalty_points" };
    const init = { name: item?.name || "", icon: item?.icon || (isBonus ? "mdi:star-outline" : "mdi:alert-outline"), [P.pts]: Math.abs(item?.points ?? (isBonus ? 5 : 5)), [P.desc]: item?.description || "" };
    const fields = [
      { section: isBonus ? "Bonus" : "Penalty" },
      { key: "name", label: "Name", type: "text" },
      { key: "icon", label: "Icon", type: "icon" },
      { key: P.pts, label: isBonus ? "Points given" : "Points taken", type: "number" },
      { key: P.desc, label: "Description", type: "textarea" },
    ];
    const form = this._formCard({
      key: `${kind}:${id}`, fields, init, isNew, noun,
      save: async (v) => {
        const r = await this._hass.callWS({ type: "choreops_admin/save", kind, item_id: item?.internal_id || null, data: { ...v, [P.pts]: Math.abs(Number(v[P.pts]) || 0) } });
        return r.errors ? { errors: r.errors } : { id: r.item_id };
      },
      after: (r) => (isNew && r?.id ? this.navigate(`${base}/${isBonus ? "bonuses" : "penalties"}/${r.id}`, true) : null),
    });
    const side = [];
    if (item) {
      side.push(UI.Card({ title: isBonus ? "Give it" : "Apply it" }, h("div", { class: "chips" }, m.assignees.map((u) => UI.Button({ label: u.name, size: "sm", variant: "tonal", onClick: () => (isBonus ? this.applyBonus(u, item) : this.applyPenalty(u, item)) })))));
      side.push(UI.Card({ title: "Delete", actions: [UI.Button({ label: `Delete ${noun}`, variant: "danger-text", onClick: async () => {
        if (!(await this.confirm({ title: `Delete ${item.name}?`, message: "Points already given or taken stay as they are.", confirm: `Delete ${noun}` }))) return;
        if (await this.run(`Deleted ${item.name}`, () => this._hass.callWS({ type: "choreops_admin/delete", kind, item_id: item.internal_id }))) this.navigate(back, true);
      } })] }, h("p", { class: "lede", style: "margin:0" }, "Removes its buttons for everyone.")));
    }
    this._frame(isNew ? `New ${noun}` : item.name, h("div", { class: "columns" }, [h("div", { class: "col" }, form), h("div", { class: "col" }, side)]), { back });
  }

  /* ----- Badges and achievements ----- */

  _buildBadges() {
    const m = this.m();
    const base = this._base();
    const typeLabel = (t) => BADGE_TYPES.find((x) => x[0] === t)?.[1] || sentence(t);
    const badgeRows = m.badges.map((b) => {
      const earned = names(m, b.earned_by);
      const tgt = b.target?.threshold_value;
      return UI.Row({
        ico: b.icon || "mdi:medal-outline",
        title: b.name,
        meta: [typeLabel(b.badge_type), tgt !== undefined && tgt !== null ? `target ${pts(tgt)} ${sentence(b.target?.target_type || "").toLowerCase()}` : "", earned.length ? `earned by ${earned.join(", ")}` : "not earned yet"].filter(Boolean).join(" · "),
        href: `${base}/badges/${b.internal_id}`,
      });
    });
    const achRows = m.achievements.map((a) => {
      const prog = Object.entries(a.progress || {}).map(([uid, p]) => `${m.user(uid)?.name || "?"} ${p.awarded ? "earned" : `${pts(p.current_streak ?? p.current_value ?? p.count ?? 0)}/${pts(a.target_value)}`}`);
      return UI.Row({
        ico: a.icon || "mdi:trophy-outline",
        title: a.name,
        meta: [ACHIEVEMENT_TYPES.find((x) => x[0] === a.type)?.[1] || sentence(a.type), prog.join(", ")].filter(Boolean).join(" · "),
        href: `${base}/achievements/${a.internal_id}`,
        aside: a.reward_points ? h("span", { class: "row__value plus" }, signed(a.reward_points)) : null,
      });
    });
    this._frame("Badges", [
      h("p", { class: "intro" }, "Badges are earned by reaching a target, and some keep resetting on a schedule. Achievements are one-off goals that give points."),
      UI.Card({ title: "Badges", count: m.badges.length, flush: true, aside: UI.Button({ label: "Add badge", ico: "mdi:plus", size: "sm", href: `${base}/badges/new` }) }, badgeRows.length ? h("div", { class: "rows" }, badgeRows) : h("p", { class: "empty" }, "There are no badges yet.")),
      UI.Card({ title: "Achievements", count: m.achievements.length, flush: true, aside: UI.Button({ label: "Add achievement", ico: "mdi:plus", size: "sm", href: `${base}/achievements/new` }) }, achRows.length ? h("div", { class: "rows" }, achRows) : h("p", { class: "empty" }, "There are no achievements yet.")),
    ]);
  }

  _buildBadge(id) {
    const m = this.m();
    const base = this._base();
    const isNew = id === "new";
    const badge = isNew ? null : this._snap.badges?.[id];
    if (!isNew && !badge) return this._missing("Badge", `${base}/badges`);
    const t = badge?.target || {};
    const rs = badge?.reset_schedule || {};
    const aw = badge?.awards || {};
    const init = {
      badge_type: badge?.badge_type || "periodic",
      badge_name: badge?.name || "",
      icon: badge?.icon || "mdi:medal-outline",
      badge_description: badge?.description || "",
      assigned_user_ids: [...(badge?.assigned_user_ids || [])],
      target_type: t.target_type || "points",
      threshold_value: t.threshold_value ?? 10,
      maintenance_rules: t.maintenance_rules ?? 0,
      selected_chores: [...(badge?.tracked_chores?.selected_chores || [])],
      award_items: [...(aw.award_items || ["points"])],
      award_points: aw.award_points ?? 0,
      points_multiplier: aw.points_multiplier ?? "",
      recurring_frequency: rs.recurring_frequency || "weekly",
      custom_interval: rs.custom_interval ?? "",
      custom_interval_unit: rs.custom_interval_unit || "days",
      start_date: rs.start_date || "",
      end_date: rs.end_date || "",
      grace_period_days: rs.grace_period_days ?? 0,
      occasion_type: badge?.occasion_type || "birthday",
      associated_achievement: badge?.associated_achievement || "",
    };
    const type = (v) => v.badge_type;
    const is = (...ts) => (v) => ts.includes(type(v));
    const targetOptions = (v) => optionsFrom(this._snap, "target_type").filter((o) =>
      type(v) === "daily" ? !STREAK_TARGETS.test(o.value) : type(v) === "periodic" ? true : SIMPLE_TARGETS.has(o.value));
    const awardOptions = (v) => [
      { value: "points", label: "Points" },
      ...(type(v) === "cumulative" ? [{ value: "multiplier", label: "Points multiplier" }] : []),
      ...m.rewards.map((r) => ({ value: `reward:${r.internal_id}`, label: `Reward: ${r.name}`, icon: r.icon })),
      ...m.bonuses.map((b) => ({ value: `bonus:${b.internal_id}`, label: `Bonus: ${b.name}`, icon: b.icon })),
      ...(["daily", "periodic"].includes(type(v)) ? m.penalties.map((p) => ({ value: `penalty:${p.internal_id}`, label: `Penalty: ${p.name}`, icon: p.icon })) : []),
    ];
    const fields = [
      { section: "Badge" },
      { key: "badge_type", label: "Kind", type: "select", options: BADGE_TYPES.map(([value, label, hint]) => ({ value, label, hint })), disabled: !isNew },
      { key: "badge_name", label: "Name", type: "text" },
      { key: "icon", label: "Icon", type: "icon" },
      { key: "badge_description", label: "Description", type: "textarea" },
      { key: "assigned_user_ids", label: "For", type: "chips", options: m.assignees.map((u) => ({ value: u.internal_id, label: u.name })), show: (v) => type(v) !== "achievement_linked" },
      { key: "occasion_type", label: "Occasion", type: "select", options: optionsFrom(this._snap, "occasion_type", ["birthday", "holiday", "custom"]), show: is("special_occasion") },
      { key: "associated_achievement", label: "Achievement", type: "select", options: [{ value: "", label: "Choose an achievement" }, ...m.achievements.map((a) => ({ value: a.internal_id, label: a.name }))], show: is("achievement_linked") },
      { section: "Target" },
      { key: "target_type", label: "Measure", type: "select", options: targetOptions, show: is("daily", "periodic") },
      { key: "threshold_value", label: "Target", type: "number", show: is("cumulative", "daily", "periodic", "special_occasion") },
      { key: "maintenance_rules", label: "Points to keep it each cycle", type: "number", show: is("cumulative") },
      { key: "selected_chores", label: "Counts these chores", type: "chips", options: m.chores.map((c) => ({ value: c.internal_id, label: c.name, icon: c.icon })), hint: "None selected means all chores.", show: is("daily", "periodic") },
      { section: "Award" },
      { key: "award_items", label: "Gives", type: "chips", options: awardOptions },
      { key: "award_points", label: "Points", type: "number", show: (v) => (v.award_items || []).includes("points") },
      { key: "points_multiplier", label: "Multiplier", type: "number", show: (v) => (v.award_items || []).includes("multiplier") },
      { section: "Schedule" },
      { key: "recurring_frequency", label: "Resets", type: "select", options: optionsFrom(this._snap, "recurring_frequency", ["none", "daily", "weekly", "biweekly", "monthly", "quarterly", "yearly", "week_end", "month_end", "quarter_end", "year_end", "custom"]), show: is("cumulative", "periodic", "special_occasion") },
      { key: "custom_interval", label: "Every", type: "number", show: (v) => is("cumulative", "periodic", "special_occasion")(v) && v.recurring_frequency === "custom" },
      { key: "custom_interval_unit", label: "Unit", type: "select", options: optionsFrom(this._snap, "custom_interval_unit", ["days", "weeks", "months"]), show: (v) => is("cumulative", "periodic", "special_occasion")(v) && v.recurring_frequency === "custom" },
      { key: "start_date", label: "Starts", type: "date", show: is("cumulative", "periodic", "special_occasion") },
      { key: "end_date", label: "Ends", type: "date", show: is("cumulative", "periodic", "special_occasion") },
      { key: "grace_period_days", label: "Grace days", type: "number", show: is("cumulative") },
    ];
    const keep = {
      cumulative: ["assigned_user_ids", "threshold_value", "maintenance_rules", "award_items", "award_points", "points_multiplier", "recurring_frequency", "custom_interval", "custom_interval_unit", "start_date", "end_date", "grace_period_days"],
      daily: ["assigned_user_ids", "target_type", "threshold_value", "selected_chores", "award_items", "award_points"],
      periodic: ["assigned_user_ids", "target_type", "threshold_value", "selected_chores", "award_items", "award_points", "recurring_frequency", "custom_interval", "custom_interval_unit", "start_date", "end_date"],
      special_occasion: ["assigned_user_ids", "occasion_type", "threshold_value", "award_items", "award_points", "recurring_frequency", "custom_interval", "custom_interval_unit", "start_date", "end_date"],
      achievement_linked: ["associated_achievement", "award_items", "award_points"],
    };
    const form = this._formCard({
      key: `badge:${id}`, fields, init, isNew, noun: "badge",
      save: async (v) => {
        const data = { badge_name: v.badge_name, badge_description: v.badge_description, icon: v.icon, badge_type: v.badge_type };
        for (const k of keep[v.badge_type] || []) {
          let val = v[k];
          if (["threshold_value", "maintenance_rules", "award_points", "grace_period_days", "custom_interval", "points_multiplier"].includes(k)) {
            if (val === "" || val === null) continue;
            val = Number(val);
          }
          if ((k === "custom_interval" || k === "custom_interval_unit") && v.recurring_frequency !== "custom") continue;
          if ((k === "start_date" || k === "end_date") && !val) continue;
          data[k] = val;
        }
        const r = await this._hass.callWS({ type: "choreops_admin/save", kind: "badge", item_id: badge?.internal_id || null, data });
        return r.errors ? { errors: r.errors } : { id: r.item_id };
      },
      after: (r) => (isNew && r?.id ? this.navigate(`${base}/badges/${r.id}`, true) : null),
    });
    const side = [];
    if (badge) {
      const rows = (badge.assigned_user_ids || []).map((uid) => {
        const u = m.user(uid);
        const p = u?.badge_progress?.[badge.internal_id] || {};
        const target = Number(badge.target?.threshold_value) || 0;
        const val = Number(p.points_cycle_count || p.chores_cycle_count || p.days_cycle_count || 0);
        const pct = target ? Math.min(100, Math.round((val / target) * 100)) : Math.round((p.overall_progress || 0) * 100);
        const earned = (badge.earned_by || []).includes(uid);
        return u ? h("div", { class: "row", style: "grid-template-columns: minmax(0,1fr)" }, [h("div", null, [
          h("div", { style: "display:flex;justify-content:space-between;gap:8px" }, [h("span", { class: "row__name" }, u.name), UI.Status(earned ? ["ok", "Earned"] : ["off", sentence(p.status || "in progress")])]),
          target ? h("div", { class: "row__meta" }, `${pts(val)} of ${pts(target)} this cycle`) : null,
          h("div", { class: "progress" }, h("span", { style: `width:${pct}%` })),
        ])]) : null;
      }).filter(Boolean);
      side.push(UI.Card({ title: "Progress", flush: true }, rows.length ? h("div", { class: "rows" }, rows) : h("p", { class: "empty" }, "Nobody has this badge assigned.")));
      side.push(UI.Card({ title: "Delete", actions: [UI.Button({ label: "Delete badge", variant: "danger-text", onClick: async () => {
        if (!(await this.confirm({ title: `Delete ${badge.name}?`, message: "It is taken off everyone who earned it.", confirm: "Delete badge" }))) return;
        if (await this.run(`Deleted ${badge.name}`, () => this._hass.callWS({ type: "choreops_admin/delete", kind: "badge", item_id: badge.internal_id }))) this.navigate(`${base}/badges`, true);
      } })] }, h("p", { class: "lede", style: "margin:0" }, "Removes the badge and its sensors.")));
    }
    this._frame(isNew ? "New badge" : badge.name, h("div", { class: "columns" }, [h("div", { class: "col" }, form), h("div", { class: "col" }, side)]), { back: `${base}/badges` });
  }

  _buildAchievement(id) {
    const m = this.m();
    const base = this._base();
    const isNew = id === "new";
    const a = isNew ? null : this._snap.achievements?.[id];
    if (!isNew && !a) return this._missing("Achievement", `${base}/badges`);
    const init = {
      name: a?.name || "",
      icon: a?.icon || "mdi:trophy-outline",
      description: a?.description || "",
      assigned_user_ids: [...(a?.assigned_user_ids || [])],
      type: a?.type || "chore_streak",
      selected_chore_id: a?.selected_chore_id || "",
      criteria: a?.criteria || "",
      target_value: a?.target_value ?? 7,
      reward_points: a?.reward_points ?? 10,
    };
    const fields = [
      { section: "Achievement" },
      { key: "name", label: "Name", type: "text" },
      { key: "icon", label: "Icon", type: "icon" },
      { key: "description", label: "Description", type: "textarea" },
      { key: "assigned_user_ids", label: "For", type: "chips", options: m.assignees.map((u) => ({ value: u.internal_id, label: u.name })) },
      { section: "Goal" },
      { key: "type", label: "Kind", type: "select", options: ACHIEVEMENT_TYPES.map(([value, label, hint]) => ({ value, label, hint })) },
      { key: "selected_chore_id", label: "Chore", type: "select", options: [{ value: "", label: "Choose a chore" }, ...m.chores.map((c) => ({ value: c.internal_id, label: c.name }))], show: (v) => v.type === "chore_streak" },
      { key: "target_value", label: "Target", type: "number" },
      { key: "reward_points", label: "Points given", type: "number" },
      { key: "criteria", label: "Notes", type: "text", wide: true },
    ];
    const form = this._formCard({
      key: `achievement:${id}`, fields, init, isNew, noun: "achievement",
      save: async (v) => {
        const data = { ...v, target_value: Number(v.target_value) || 0, reward_points: Number(v.reward_points) || 0 };
        if (data.type !== "chore_streak") data.selected_chore_id = "";
        const r = await this._hass.callWS({ type: "choreops_admin/save", kind: "achievement", item_id: a?.internal_id || null, data });
        return r.errors ? { errors: r.errors } : { id: r.item_id };
      },
      after: (r) => (isNew && r?.id ? this.navigate(`${base}/achievements/${r.id}`, true) : null),
    });
    const side = [];
    if (a) {
      const rows = (a.assigned_user_ids || []).map((uid) => {
        const u = m.user(uid);
        const p = a.progress?.[uid] || {};
        const val = Number(p.current_streak ?? p.current_value ?? p.count ?? 0);
        const target = Number(a.target_value) || 0;
        return u ? h("div", { class: "row", style: "grid-template-columns: minmax(0,1fr)" }, [h("div", null, [
          h("div", { style: "display:flex;justify-content:space-between;gap:8px" }, [h("span", { class: "row__name" }, u.name), UI.Status(p.awarded ? ["ok", "Earned"] : ["off", `${pts(val)} of ${pts(target)}`])]),
          h("div", { class: "progress" }, h("span", { style: `width:${p.awarded ? 100 : target ? Math.min(100, Math.round((val / target) * 100)) : 0}%` })),
        ])]) : null;
      }).filter(Boolean);
      side.push(UI.Card({ title: "Progress", flush: true }, rows.length ? h("div", { class: "rows" }, rows) : h("p", { class: "empty" }, "Nobody has this achievement assigned.")));
      side.push(UI.Card({ title: "Delete", actions: [UI.Button({ label: "Delete achievement", variant: "danger-text", onClick: async () => {
        if (!(await this.confirm({ title: `Delete ${a.name}?`, message: "Points already given for it stay.", confirm: "Delete achievement" }))) return;
        if (await this.run(`Deleted ${a.name}`, () => this._hass.callWS({ type: "choreops_admin/delete", kind: "achievement", item_id: a.internal_id }))) this.navigate(`${base}/badges`, true);
      } })] }, h("p", { class: "lede", style: "margin:0" }, "Removes the achievement and its sensor.")));
    }
    this._frame(isNew ? "New achievement" : a.name, h("div", { class: "columns" }, [h("div", { class: "col" }, form), h("div", { class: "col" }, side)]), { back: `${base}/badges` });
  }

  /* ----- People ----- */

  _roles(u) {
    const r = [];
    if (u.can_be_assigned) r.push("does chores");
    if (u.can_approve) r.push("approves");
    if (u.can_manage) r.push("manages");
    return r.length ? sentence(r.join(", ")) : "No role";
  }

  _buildPeople() {
    const m = this.m();
    const base = this._base();
    const haName = (id) => this._snap.ha_users?.find((x) => x.id === id)?.name;
    const rows = m.users.map((u) => UI.Row({
      ico: u.can_be_assigned ? "mdi:account-child-outline" : "mdi:account-tie-outline",
      title: u.name,
      meta: [this._roles(u), u.ha_user_id ? `signs in as ${haName(u.ha_user_id) || "a Home Assistant user"}` : "not linked to a Home Assistant user"].join(" · "),
      href: `${base}/people/${u.internal_id}`,
      aside: u.can_be_assigned ? h("span", { class: "row__value" }, `${pts(u.points)} pts`) : null,
    }));
    this._frame("People", [
      h("div", { class: "head" }, [h("p", { class: "intro" }, "Everyone in ChoreOps: who does chores and who approves them."), UI.Button({ label: "Add person", ico: "mdi:plus", variant: "filled", href: `${base}/people/new` })]),
      UI.Card({ title: "People", count: rows.length, flush: true }, rows.length ? h("div", { class: "rows" }, rows) : h("p", { class: "empty" }, "There is nobody in ChoreOps yet.")),
    ]);
  }

  _buildPerson(id) {
    const m = this.m();
    const base = this._base();
    const isNew = id === "new";
    const u = isNew ? null : this._snap.users?.[id];
    if (!isNew && !u) return this._missing("Person", `${base}/people`);
    const init = {
      name: u?.name || "",
      ha_user_id: u?.ha_user_id || NONE,
      can_be_assigned: u?.can_be_assigned ?? true,
      enable_chore_workflow: u?.enable_chore_workflow ?? true,
      enable_gamification: u?.enable_gamification ?? true,
      can_approve: u?.can_approve ?? false,
      can_manage: u?.can_manage ?? false,
      associated_user_ids: [...(u?.associated_user_ids || [])],
      mobile_notify_service: u?.mobile_notify_service || NONE,
      notification_priority: u?.notification_priority || "normal",
      dashboard_language: u?.dashboard_language || "en",
      notif_click_url: u?.notif_click_url || "",
      notif_approve_click_url: u?.notif_approve_click_url || "",
      notification_ttl: u?.notification_ttl ?? "",
    };
    const haUsers = (this._snap.ha_users || []).filter((x) => x.is_active).sort((a, b) => a.name.localeCompare(b.name));
    const fields = [
      { section: "Profile" },
      { key: "name", label: "Name", type: "text" },
      { key: "ha_user_id", label: "Home Assistant user", type: "select", options: [{ value: NONE, label: "Not linked" }, ...haUsers.map((x) => ({ value: x.id, label: x.name }))], hint: "Links their Home Assistant sign-in to this profile, for their dashboard and buttons." },
      { key: "dashboard_language", label: "Dashboard language", type: "text", mono: true },
      { section: "Roles" },
      { key: "can_be_assigned", label: "Can be assigned chores", type: "switch" },
      { key: "enable_chore_workflow", label: "Claims and approvals", type: "switch", hint: "Chores are claimed, then approved.", show: (v) => v.can_be_assigned },
      { key: "enable_gamification", label: "Points, rewards and badges", type: "switch", show: (v) => v.can_be_assigned },
      { key: "can_approve", label: "Can approve", type: "switch", hint: "Approves chores and rewards and gets their notifications." },
      { key: "can_manage", label: "Can manage", type: "switch", hint: "Can use the admin dashboard." },
      { key: "associated_user_ids", label: "Approves for", type: "chips", options: m.assignees.filter((x) => x.internal_id !== id).map((x) => ({ value: x.internal_id, label: x.name })), show: (v) => v.can_approve, hint: "Whose claims they are told about." },
      { section: "Notifications" },
      { key: "mobile_notify_service", label: "Phone notifications", type: "select", options: [{ value: NONE, label: "None" }, ...(this._snap.notify_services || []).map((s) => ({ value: s, label: s.replace(/^notify\./, "") }))] },
      { key: "notification_priority", label: "Priority", type: "select", options: optionsFrom(this._snap, "notification_priority", ["normal", "high"]) },
      { key: "notification_ttl", label: "Expire after seconds", type: "text", mono: true, hint: "Empty to keep them until read." },
      { key: "notif_click_url", label: "Open when tapped", type: "text", mono: true, placeholder: "/dashboard-ethan" },
      { key: "notif_approve_click_url", label: "Open when an approval is tapped", type: "text", mono: true, show: (v) => v.can_approve },
    ];
    const form = this._formCard({
      key: `user:${id}`, fields, init, isNew, noun: "person",
      save: async (v) => {
        const data = { ...v };
        if (!data.can_approve) data.associated_user_ids = [];
        if (!data.can_be_assigned) { data.enable_chore_workflow = false; data.enable_gamification = false; }
        const r = await this._hass.callWS({ type: "choreops_admin/save", kind: "user", item_id: u?.internal_id || null, data });
        return r.errors ? { errors: r.errors } : { id: r.item_id };
      },
      after: (r) => (isNew && r?.id ? this.navigate(`${base}/people/${r.id}`, true) : null),
    });

    const side = [];
    let main = form;
    if (u && u.can_be_assigned) {
      const pp = u.point_periods || {};
      const c = choreCounts(m, u);
      side.push(UI.Card({ title: "Points", actions: [
        UI.Button({ label: "Bonus", size: "sm", onClick: () => this.pickBonus(u) }),
        UI.Button({ label: "Penalty", size: "sm", onClick: () => this.pickPenalty(u) }),
        UI.Button({ label: "Adjust", size: "sm", onClick: () => this.adjustPoints(u) }),
      ] }, h("div", { class: "stats" }, [
        UI.Stat("Balance", pts(u.points)),
        UI.Stat("Today", signed(pp.daily?.points_earned || 0)),
        UI.Stat("This week", signed(pp.weekly?.points_earned || 0)),
        UI.Stat("This month", signed(pp.monthly?.points_earned || 0)),
        UI.Stat("All time", pts(pp.all_time?.points_earned || 0)),
        UI.Stat("Multiplier", `${pts(u.points_multiplier ?? 1)}×`),
      ])));
      const assigned = m.chores.filter((ch) => (ch.assigned_user_ids || []).includes(u.internal_id));
      const choreRows = assigned.map((ch) => {
        const st = choreState(u, ch.internal_id, m);
        const tone = bucket(liveOf(m, u.internal_id, ch.internal_id), st);
        return UI.Row({ ico: ch.icon, title: ch.name, meta: schedule(m, ch), href: `${base}/chores/${ch.internal_id}`, tone: tone === "later" ? null : tone, aside: UI.Status(stateOf(st)) });
      });
      const ledger = [...(u.ledger || [])].reverse().slice(0, 25).map((e) => UI.Row({
        ico: { chores: "mdi:broom", rewards: "mdi:gift-outline", bonuses: "mdi:plus-circle-outline", penalties: "mdi:minus-circle-outline", badges: "mdi:medal-outline", achievements: "mdi:trophy-outline", manual: "mdi:pencil-outline" }[e.source] || "mdi:swap-vertical",
        title: e.item_name || sentence(e.source),
        meta: `${sentence(e.source)} · ${when(e.timestamp)} · balance ${pts(e.balance_after)}`,
        aside: h("span", { class: `row__value ${e.amount >= 0 ? "plus" : "minus"}` }, signed(e.amount)),
      }));
      main = [
        UI.Card({ title: "Chores", count: `${c.done} done · ${c.open} to do${c.overdue ? ` · ${c.overdue} overdue` : ""}`, flush: true, aside: UI.Button({ label: u.chores_paused ? "Resume chores" : "Pause chores", size: "sm", onClick: () => this.setPaused(u, !u.chores_paused) }) }, choreRows.length ? h("div", { class: "rows" }, choreRows) : h("p", { class: "empty" }, "No chores are assigned.")),
        UI.Card({ title: "Recent points", flush: true }, ledger.length ? h("div", { class: "rows" }, ledger) : h("p", { class: "empty" }, "No points yet.")),
        ...form,
      ];
    }
    if (u) {
      side.push(UI.Card({ title: "Delete", actions: [UI.Button({ label: "Delete person", variant: "danger-text", onClick: async () => {
        if (!(await this.confirm({ title: `Delete ${u.name}?`, message: "Their points, history and badges are deleted with them, and they are taken off every chore. This cannot be undone.", confirm: "Delete person" }))) return;
        if (await this.run(`Deleted ${u.name}`, () => this._hass.callWS({ type: "choreops_admin/delete", kind: "user", item_id: u.internal_id }))) this.navigate(`${base}/people`, true);
      } })] }, h("p", { class: "lede", style: "margin:0" }, "Removes the profile and everything it has.")));
    }
    this._frame(isNew ? "New person" : u.name, h("div", { class: "columns" }, [h("div", { class: "col" }, main), h("div", { class: "col" }, side)]), { back: `${base}/people` });
  }
}

if (!customElements.get("choreops-admin-panel")) customElements.define("choreops-admin-panel", ChoreOpsAdminPanel);
