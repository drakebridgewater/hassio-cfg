/*
 * here-card: the room you're in (proof of concept, 2026-12-17).
 *
 * Follows the signed-in person's Bermuda BLE area sensors and shows that room's
 * Lighting, Scenes, Lights and Media blocks, taken from the room's own page in this
 * dashboard (decluttering `block` cards, by name), so nothing is set up twice. Under
 * them, the media players on the same floor that are playing, or stopped in the last
 * 30 minutes.
 *
 *   type: custom:here-card
 *   dashboard: lovelace-main      # where the room pages are (this dashboard)
 *   trackers:                     # person -> Bermuda area sensors; the newest known room wins
 *     person.drake: [sensor.bermuda_..._area, sensor.garmin_..._area]
 *   rooms:                        # HA area id -> that room's page path
 *     living_room: living-room
 *   blocks: [Lighting, Scenes, Lights, Media]   # which blocks of the page, in this order
 *   countdown: 2                  # seconds of notice before following you to a new room
 *   media_minutes: 30
 *
 * Mode, per device (localStorage): auto (green dot) follows you, with a countdown
 * notice before each move; a touch anywhere during the countdown, or picking a room,
 * switches to manual (orange dot) and stays put. Tap the dot or pick "Follow me" to go
 * back to auto. Areas that aren't in `rooms` (Bermuda's "System") are ignored.
 *
 * After editing, bump ?v= in dashboards/lovelace_resources.yaml (/local is cached).
 */

const STORE = "here-card";
const ACTIVE = ["playing", "paused", "idle", "on", "buffering", "standby"];

const esc = (v) =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

class HereCard extends HTMLElement {
  setConfig(config) {
    if (!config.rooms || !Object.keys(config.rooms).length) throw new Error("Set rooms: (area id: room page path)");
    this._c = {
      dashboard: "lovelace-main",
      blocks: ["Lighting", "Scenes", "Lights", "Media"],
      countdown: 2,
      media_minutes: 30,
      trackers: {},
      ...config,
    };
    try {
      this._state = JSON.parse(localStorage.getItem(STORE)) || { mode: "auto" };
    } catch {
      this._state = { mode: "auto" };
    }
    this._cards = [];
    this._floorCards = [];
    if (!this.shadowRoot) this._build();
  }

  getGridOptions() {
    return { columns: "full" };
  }

  getCardSize() {
    return 12;
  }

  connectedCallback() {
    // "Stopped in the last 30 minutes" expires without any state change, so look again.
    this._tick = setInterval(() => this._hass && this._floorMedia(), 60000);
  }

  disconnectedCallback() {
    clearInterval(this._tick);
    this._cancelCountdown();
  }

  set hass(hass) {
    this._hass = hass;
    for (const c of [...this._cards, ...this._floorCards]) c.hass = hass;
    if (!this._views) {
      this._loadViews();
      return;
    }
    this._follow();
    this._floorMedia();
    this._header();
  }

  /* ---- Data ------------------------------------------------------------ */

  async _loadViews() {
    if (this._loading) return;
    this._loading = true;
    try {
      const cfg = await this._hass.callWS({ type: "lovelace/config", url_path: this._c.dashboard });
      this._views = cfg.views || [];
    } catch (e) {
      this.$room.innerHTML = `<div class="empty">Couldn't read the ${esc(this._c.dashboard)} dashboard: ${esc(e.message)}</div>`;
      return;
    } finally {
      this._loading = false;
    }
    this._fillPicker();
    const start = this._state.mode === "manual" ? this._state.room : this._trackedArea() || this._state.last;
    this._show(this._c.rooms[start] ? start : Object.keys(this._c.rooms)[0]);
    this._header();
  }

  _view(area) {
    return this._views?.find((v) => v.path === this._c.rooms[area]);
  }

  _roomName(area) {
    return this._view(area)?.title || this._hass?.areas?.[area]?.name || area;
  }

  // The signed-in person's tracked room: the most recently changed Bermuda area that is a room.
  _trackedArea() {
    const h = this._hass;
    const person = Object.values(h.states).find(
      (s) => s.entity_id.startsWith("person.") && s.attributes.user_id === h.user?.id
    );
    const sensors = this._c.trackers[person?.entity_id] || [];
    this._tracked = sensors.length > 0;
    const known = sensors
      .map((id) => h.states[id])
      .filter((s) => s && this._c.rooms[s.attributes.area_id])
      .sort((a, b) => new Date(b.last_changed) - new Date(a.last_changed));
    return known[0]?.attributes.area_id || null;
  }

  /* ---- Following ------------------------------------------------------- */

  _follow() {
    const here = this._trackedArea();
    if (this._state.mode !== "auto" || !here) return;
    if (here === this._room) return this._cancelCountdown();
    if (this._pending !== here) this._startCountdown(here);
  }

  _startCountdown(area) {
    this._cancelCountdown();
    this._pending = area;
    let left = this._c.countdown;
    this.$notice.innerHTML = `<div class="nt"><span>Moving to <b>${esc(this._roomName(area))}</b></span>
      <span class="sec">${left}</span></div><div class="ns">Tap anywhere to stay here</div><div class="bar"><i></i></div>`;
    this.$notice.hidden = false;
    const bar = this.$notice.querySelector(".bar i");
    bar.style.transitionDuration = `${left}s`;
    requestAnimationFrame(() => requestAnimationFrame(() => (bar.style.width = "0%")));
    // Any touch while the notice is up keeps this room: manual mode.
    this._onTouch = () => {
      this._cancelCountdown();
      this._setMode({ mode: "manual", room: this._room });
    };
    window.addEventListener("pointerdown", this._onTouch, { capture: true });
    this._timer = setInterval(() => {
      left -= 1;
      if (left > 0) {
        this.$notice.querySelector(".sec").textContent = left;
        return;
      }
      const to = this._pending;
      this._cancelCountdown();
      this._show(to);
    }, 1000);
  }

  _cancelCountdown() {
    clearInterval(this._timer);
    if (this._onTouch) window.removeEventListener("pointerdown", this._onTouch, { capture: true });
    this._onTouch = null;
    this._pending = null;
    if (this.$notice) this.$notice.hidden = true;
  }

  _setMode(state) {
    this._state = { ...state, last: this._room };
    localStorage.setItem(STORE, JSON.stringify(this._state));
    this._header();
  }

  /* ---- Rendering ------------------------------------------------------- */

  async _show(area) {
    if (!area) return;
    this._room = area;
    this._state.last = area;
    localStorage.setItem(STORE, JSON.stringify(this._state));
    const token = (this._token = {});
    const view = this._view(area);
    const want = this._c.blocks;
    const blocks = [];
    for (const sec of view?.sections || []) {
      for (const card of sec.cards || []) {
        if (card.type !== "custom:decluttering-card" || card.template !== "block") continue;
        const name = Object.assign({}, ...(card.variables || [])).name;
        if (want.includes(name)) blocks.push([want.indexOf(name), card]);
      }
    }
    blocks.sort((a, b) => a[0] - b[0]);
    this._roomPlayers = new Set(JSON.stringify(blocks.map((b) => b[1])).match(/media_player\.\w+/g) || []);
    const helpers = await window.loadCardHelpers();
    if (token !== this._token) return;
    this._cards = blocks.map(([, cfg]) => {
      const el = helpers.createCardElement(cfg);
      el.hass = this._hass;
      return el;
    });
    this.$room.replaceChildren(...this._cards);
    if (!this._cards.length) this.$room.innerHTML = `<div class="empty">${esc(this._roomName(area))} has no ${want.join(", ")} blocks.</div>`;
    this._floorSig = null;
    this._floorMedia();
    this._header();
  }

  // Players on this room's floor (not the room's own) that play now or stopped within the window.
  async _floorMedia() {
    const h = this._hass;
    const floor = h.areas?.[this._room]?.floor_id;
    const cutoff = Date.now() - this._c.media_minutes * 60000;
    const list = floor
      ? Object.keys(h.states)
          .filter((id) => id.startsWith("media_player.") && !this._roomPlayers?.has(id))
          .filter((id) => {
            const e = h.entities?.[id];
            if (!e || e.hidden || e.entity_category) return false;
            const area = e.area_id || h.devices?.[e.device_id]?.area_id;
            if (h.areas?.[area]?.floor_id !== floor) return false;
            const s = h.states[id];
            return s.state === "playing" || (ACTIVE.includes(s.state) && new Date(s.last_changed).getTime() >= cutoff);
          })
          .sort((a, b) => (h.states[b].state === "playing") - (h.states[a].state === "playing")
            || new Date(h.states[b].last_changed) - new Date(h.states[a].last_changed))
      : [];
    const sig = `${floor}|${list.join(",")}`;
    if (sig === this._floorSig) return;
    this._floorSig = sig;
    const helpers = await window.loadCardHelpers();
    if (sig !== this._floorSig) return;
    const floorName = h.floors?.[floor]?.name;
    const el = helpers.createCardElement({
      type: "custom:decluttering-card",
      template: "block",
      variables: [
        { name: floorName ? `Media on the ${floorName.toLowerCase()} floor` : "Media nearby" },
        { icon: "mdi:speaker-multiple" },
        { id: "block-here-floor-media" },
        { kind: "media" },
        { entities: list },
        {
          cards: list.map((id) => ({
            type: "tile",
            entity: id,
            features_position: "bottom",
            features: [{ type: "media-player-playback" }],
          })),
        },
      ],
    });
    el.hass = h;
    this._floorCards = [el];
    this.$floor.replaceChildren(el);
  }

  _fillPicker() {
    const opts = Object.keys(this._c.rooms)
      .filter((a) => this._view(a))
      .map((a) => `<option value="${esc(a)}">${esc(this._roomName(a))}</option>`)
      .join("");
    this.$pick.innerHTML = `<option value="">Follow me</option>${opts}`;
  }

  _header() {
    if (!this._hass || !this._room) return;
    const auto = this._state.mode === "auto";
    const here = this._trackedArea();
    const floor = this._hass.floors?.[this._hass.areas?.[this._room]?.floor_id]?.name;
    this.$name.textContent = this._roomName(this._room);
    this.$sub.textContent = [
      !auto ? "Manual" : !this._tracked ? "No room tracking for you" : here ? "Following you" : "Waiting for your location",
      floor,
    ].filter(Boolean).join(" · ");
    this.$dot.className = `dot ${!auto ? "manual" : this._tracked ? "auto" : "off"}`;
    this.$dot.title = auto ? "Following you" : "Manual: tap to follow you again";
    this.$pick.value = auto ? "" : this._room;
  }

  _build() {
    this.attachShadow({ mode: "open" });
    this.shadowRoot.innerHTML = `${STYLE}
      <div class="head">
        <div class="where"><div class="name"></div><div class="sub"></div></div>
        <div class="mode">
          <button class="dot" aria-label="Mode"></button>
          <select aria-label="Room"></select>
        </div>
      </div>
      <div class="notice" role="status" hidden></div>
      <div class="room"></div>
      <div class="floor"></div>`;
    const $ = (s) => this.shadowRoot.querySelector(s);
    [this.$name, this.$sub, this.$dot, this.$pick, this.$notice, this.$room, this.$floor] =
      [".name", ".sub", ".dot", "select", ".notice", ".room", ".floor"].map($);
    this.$pick.addEventListener("change", () => {
      const v = this.$pick.value;
      this._cancelCountdown();
      if (!v) {
        this._setMode({ mode: "auto" });
        const here = this._trackedArea();
        if (here && here !== this._room) this._show(here);
      } else {
        this._setMode({ mode: "manual", room: v });
        this._show(v);
      }
    });
    this.$dot.addEventListener("click", () => {
      if (this._state.mode === "auto") return;
      this._setMode({ mode: "auto" });
      const here = this._trackedArea();
      if (here && here !== this._room) this._show(here);
    });
  }
}

const STYLE = `<style>
  :host { display: block; }
  .head { display: flex; align-items: center; gap: 12px; padding: 4px 8px 12px; }
  .where { flex: 1; min-width: 0; }
  .name { font-size: 24px; font-weight: 600; color: var(--primary-text-color);
          white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .sub { font-size: 13px; color: var(--secondary-text-color); }
  .mode { display: flex; align-items: center; gap: 10px; flex: none; }
  .dot { all: unset; width: 12px; height: 12px; border-radius: 50%; cursor: pointer; background: var(--disabled-color, #888); }
  .dot.auto { background: var(--green-color); cursor: default; }
  .dot.manual { background: var(--orange-color); }
  .dot:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 3px; }
  select { appearance: none; -webkit-appearance: none; font: inherit; font-size: 14px; color: var(--primary-text-color);
           border: none; border-radius: var(--ha-card-border-radius, 12px); padding: 8px 32px 8px 12px; cursor: pointer;
           background: color-mix(in srgb, var(--primary-text-color) 8%, transparent)
             url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='8'%3E%3Cpath d='M1 1l5 5 5-5' fill='none' stroke='%23999' stroke-width='2'/%3E%3C/svg%3E")
             no-repeat right 12px center; }
  select option { color: initial; }
  .notice { margin: 0 0 12px; padding: 10px 14px 0; border-radius: var(--ha-card-border-radius, 12px); overflow: hidden;
            background: color-mix(in srgb, var(--primary-color) 18%, transparent); color: var(--primary-text-color); }
  .notice[hidden] { display: none; }
  .nt { display: flex; align-items: center; justify-content: space-between; gap: 12px; font-size: 15px; }
  .sec { font-size: 20px; font-weight: 600; font-variant-numeric: tabular-nums; }
  .ns { font-size: 12px; color: var(--secondary-text-color); margin: 2px 0 10px; }
  .bar { height: 3px; margin: 0 -14px; background: color-mix(in srgb, var(--primary-color) 25%, transparent); }
  .bar i { display: block; height: 100%; width: 100%; background: var(--primary-color); transition: width linear; }
  /* Blocks in columns on wide screens, one column on a phone; 8px gaps like a section. */
  .room, .floor { display: grid; gap: 8px 16px; align-items: start;
                  grid-template-columns: repeat(auto-fill, minmax(min(100%, 380px), 1fr)); }
  .floor { margin-top: 16px; }
  .empty { padding: 16px 8px; color: var(--secondary-text-color); font-size: 14px; }
</style>`;

if (!customElements.get("here-card")) {
  customElements.define("here-card", HereCard);
  window.customCards = window.customCards || [];
  window.customCards.push({
    type: "here-card",
    name: "Here",
    description: "The room you're in: its lighting and media, following you through the house.",
  });
}
