# Dashboards Architecture

## Overview

`lovelace-main` ("My Home") is a YAML-mode dashboard built from small include files. The GUI (storage)
dashboards under `.storage/lovelace.*` are where UI ideas are prototyped; they are ported here, never
the other way around, and are never edited from YAML work.

Guiding rules:
- **Every view is a native sections view** (`type: sections`): on Home the header puts the alert
  ticker at the very top (no other page shows it); Home's first section is the status card
  (`frame/status-section.yaml`); the last section holds the pop-ups, the ambient edge glow (`cards/ambient-glow.yaml`) and the navbar, which
  render nothing in place. There is no sidebar: its cards are sections on Home.
- **No sideways scrolling, nothing spilling out of its box**, on phone, tablet or desktop. Size text
  inside a card with container units (`cqi`), never `vw`.
  A view file only adds its content areas.
- **Like controls look alike**: switches and lights render through shared decluttering templates.
- **Small files**: use `!include_dir_list` directories instead of long lists; one card per file.
- **Pop-ups only where they can open**: the whole dashboard is sent to the browser at once, so a
  card in the shared frame is paid for once per view (once per view). See [Pop-up placement](#pop-up-placement).

## Folder structure

```
dashboards/
├── lovelace-main.yaml          # Entry point: templates + views
├── lovelace-admin.yaml         # Admin dashboard (views/admin)
├── lovelace_resources.yaml     # Frontend resources (shared with the GUI dashboards)
├── decluttering-templates/     # Shared card templates (controls, navbar, air quality, TV remote)
├── frame/                      # footer.yaml / footer-home.yaml: last section of every view
├── navigation/                 # navbar.yaml: the one navbar, on every view
├── layouts/                    # header.yaml (alert ticker)
├── views/default/              # One file per view, NN-name.yaml
├── sections/
│   ├── banner/                 # Alert ticker (the header card) and status card
│   ├── sidebar/                # Home sections: warnings, timers, Shawna's day
│   ├── sidebar/          # Home sections: calendars, chores, media, batteries
│   ├── tablet/                 # The one-card tablet landing page (10-hero.yaml)
│   ├── footer/                 # Ambient glow + popup/ (every view)
│   ├── spaces-cards/           # Room cards on Home: upstairs/, downstairs/, other/
│   ├── rooms/<room>/           # Room content, one card per GUI section; shown by the room pages
│   ├── pages/<page>/colN/      # Content for pages ported from the GUI
│   └── climate/                # Temperatures, hvac, air quality, spaces, trends (Climate tabs + room pages)
├── popup/                      # Bubble pop-ups on every view (hash navigation)
├── popup_home/                 # Bubble pop-ups on Home only (frame/footer-home.yaml)
├── cards/                      # Standalone cards
├── visibility/                 # Reusable visibility conditions
├── button-card-templates/      # active/ is loaded (hero_pill, status_tile, close_up); the rest is legacy
└── unused/                     # Retired configs
```

## Views

Every view is a native sections view. Home is the only tab, so the header shows the dashboard's
title, not a tab row; every other view (Tablet included) is a subview with
`back_path: /lovelace-main/home` (Tablet has none), reached through the navbar, the More page or
room cards. Only Home has the alert ticker header.

```yaml
title: Security
path: security
subview: true
back_path: /lovelace-main/home
type: sections
max_columns: 4
sections:
  - type: grid
    cards: !include_dir_list ../../sections/pages/security/col1
  - type: grid
    cards: !include_dir_list ../../sections/pages/security/col2
  - type: grid                               # last: pop-ups, glow, navbar
    cards:
      - !include ../../frame/footer.yaml
      - !include ../../navigation/navbar.yaml
```

- Each old column folder (`colN/`) is a section. Full-width pages (calendar, music, camera events,
  doorbell) use one section with `column_span: 4`.
- Room pages follow one layout; see [Room pages](#room-pages).
- The status card (`sections/banner/10-status-card.yaml`, below) replaces the old view badges:
  presence and alarm (while disarmed or for listed users), garage, front door, doors/windows
  (only while open), thermostat, lights, wall switches, motion, packages, guest mode and power.

### Home and Tablet

- Home (`00-home.yaml`): a status section (today's events, Shawna's day, warnings, timers,
  one section per floor of room cards, Today (calendar, chores, birthdays), media and batteries.
  Weather and who's away are in the status card.
- Tablet (`01-tablet.yaml`, `/lovelace-main/tablet`): the landing page for wall tablets, modelled on
  the satellite kiosk screensaver. Everything is inside one `custom:button-card`
  (`sections/tablet/10-hero.yaml`) sized to the screen, so it never scrolls: alarm and alert ticker
  on top with the entry pills (`hero_pill`) right under them, today's calendar left, clock and date
  centre, upstairs and downstairs room cards right, weather along the bottom. The sky follows
  `weather.pirateweather`, `sun.sun` and `sensor.airnow_aqi` (`variables.sky`, from the shared `sky`
  button-card template in `button-card-templates/active/sky.yaml`): colours, sun, stars,
  AQI haze (from 51, smoke bands and an orange sun above 150) and an `fx` layer. `cloud_coverage`
  sets how many seeded three-puff clouds there are (plus a veil past 60%) and dims the sun and
  stars, whatever the condition. The moon (`custom_fields.moon`) is an SVG worked out in `variables.sky` for
  the home's latitude and longitude (SunCalc's formulas): shown only while it's above the horizon
  (by day only when a sixth or more is lit), placed by azimuth (east left, west right) and altitude
  (squeezed into the band above the clock),
  at its real phase, and turned so the lit side faces the sun. After dark the outside weather block
  shows how much of it is lit and the phase, or the next moonrise while it's down. Clouds, fog
  and lightning are CSS; rain, snow and wind streaks are a canvas particle loop (`this._heroFx`) with
  depth, size and speed variation, slanted and drifted by wind speed, bearing and gusts.
  `--hero-glass` (Today, Coming up, What to wear, weather, grocery) is a dark tint so white text reads on bright skies; at night it is white. Under 900px it stacks and grows. The ticker sits in a
  fixed 110px row right above the clock, top-aligned with the calendar and rooms, so alerts never move the layout and the clock sits just under the pills; anything but disarmed turns the alarm into a
  pulsing red pill; the AQI pill opens `#aqi-overview`.
- Weather pop-up (`popup/weather.yaml`, `#weather`, opened by the what-to-wear kid and the outside
  weather block on Tablet): the kid, every reading the sky and weather block use (the dense
  `weather_details` button-card template, on the same `sky` template; each cell opens its source), the Wireless Tag's outside
  temperature over 24 hours, the daily forecast and the what-to-wear cutoffs.
- Scroll lock: `cards/scroll-lock.yaml` is an invisible button-card in the last section of the
  full-screen pages. It starts one page-level watcher that turns off page scrolling while the URL
  is one of its pages and the window is wide enough (tablet 900px, music 1300px; narrower, their
  panels stack and the page scrolls). button-card templates get a proxied `window`, so it uses
  `document.defaultView`. Add a page by including the card and adding it to `pages`.
- Cleaning (`33-cleaning.yaml`): a full-screen vacuum page, no header or status card, two
  sections (`max_columns: 2`). Left: the vacuum's state in words (`cleaning/col1/10-status.yaml`),
  `action_tile` buttons that say what each one does (Start, Keep cleaning and Pause swap with
  the state), and "Clean one room", one tile per room calling `vacuum.clean_area` (the
  vacuum's rooms are mapped to HA areas in its entity options, set through the websocket
  `config/entity_registry/update`; its "Hall" is mapped to Entryway). Right: the live map,
  filling the screen height from 768px. Scrolling is locked from 900px.
- Help (`99-help.yaml`): for anyone who isn't Drake; no status card. "Tell the house"
  (`help`): a canned-message dropdown (`input_select.broadcast_canned`, sent the moment
  it's picked) and the free-text broadcast, then the grocery list (`todo.kitchen_mealie_grocery`)
  and printing it. "Something's not working" (`help`): one `action_tile` per thing that
  goes wrong, saying what's happening now; tapping the tile is the fix where there is one
  (pause ad blocking 10 minutes, every room back on automatic, reconnect Google / Apple
  TV, open or close the garage, Ask Drake: a high-priority note to Drake's phone). A tile lights
  up while its problem is happening. "How the house works" (`help`): the colour key, the
  wall switch buttons, what the house does on its own. Scripts and the canned list live in
  `packages/help.yaml`.
- Security (`11-security.yaml`, two sections): quiet when all is well. Left: a status banner
  (`05-status.yaml`: "All secure" or only what is wrong, red/amber), the panic card (only during a
  panic), the Alarmo card (buttons only), a Cameras link and the four latest outdoor Frigate
  snapshots. Right: doors and locks as `status_tile`s (`20-doors.yaml`; its list matches the
  banner's), smoke/CO (only while the monitor is offline or CO > 35 ppm), the cars on the
  driveway pad (`40-cars.yaml`, `packages/cars.yaml`) and the last-hour feed (`50-last-hour.yaml`:
  a logbook of the alarm, lock, garage, doors, packages, smoke and leak sensors, and a button to
  the Activity panel filtered to the same entities; keep the two lists in sync). Anything about
  the house's own health (sensors not reporting, water leaks, Frigate) is on Maintenance.
- Cameras: the only camera page (the sidebar Cameras dashboard was removed 2026-12-18). One
  subview per camera (`10-cameras*.yaml`: `cameras` = driveway, `cameras-front-door`,
  `cameras-entryway`, `cameras-garage`, `cameras-backyard`) plus Events (`13-camera-events.yaml`,
  Frigate clips), switched by `cards/camera-tabs.yaml` (`page_tab`, like the Climate tabs). New
  camera: add a view file and a tab.
- Maintenance (`98-maintenance.yaml`, `/lovelace-main/maintenance`; Drake only, a tile on
  the More page, lit while something needs attention, and a badge on the navbar's More button): batteries to buy (Battery Notes), AdGuard, critical sensors, security sensors
  not reporting, water leak sensors and Frigate. Each section shows only while its count in
  `packages/maintenance.yaml` is above 0. "Show everything" opens `98-maintenance-all.yaml`
  (`/maintenance-all`), the same section files unconditionally plus every battery; it's a
  view, not a helper, so the switch stays in the UI. Lists are bubble-card rows built by
  auto-entities templates; headers are bubble separators with count chips.
- Lights pop-up (`popup/light.yaml`, `#lights`, opened by the Lights tile): the lights that
  are on, grouped by floor (Upstairs = HA floor `main`, Downstairs = `basement`, Outside, then
  Other for anything without a floor), a heading per room (HA area), two to a row, each through
  the control template its colour modes call for. The room name is trimmed off the light's name.
  The card list is built server-side by `lights_popup()` in `custom_templates/lights.jinja`,
  returned to an auto-entities `filter.template` (it keeps non-entity cards in order). The
  button on top shows or hides the lights that are off (`input_boolean.lights_popup_show_off`,
  shared by every screen, back off after 10 minutes; `packages/lights_popup.yaml`). The same
  file's `light_skip()` leaves out groups, status LEDs, LED rings and screens, both here and in
  `sensor.lights_on_count` (the tile's count; `lights_off` attribute for the button). After
  editing the .jinja, reload custom templates, then template entities.
- Holiday pop-up (`popup_home/holiday.yaml`, `#holiday`, opened by the Holiday Lights room card
  on Home), opened to adjust the lights: one countdown line (next holiday, next birthday; tap
  for `#birthdays`), the Holiday season switch (`input_boolean.holiday_mode`), then the lights: all of them
  (`light.holiday_lights`, a group helper of the four below; skipped by `light_skip()`),
  one-tap looks (`script.holiday_lights_look`: Christmas runs the presets saved on each WLED,
  Warm white, Candy cane and Multicolor set effect, palette and colour), then Outside (the
  Twinkly roof as a native tile, the QuinLED Dig-Octa "Yard Lights" on `tile_wled`) and Inside (the living room
  Christmas tree, WLED `light.living_room_wled`, on `tile_wled`,
  the Bluetooth mirror twinkle lights in the master bathroom), and last the outdoor schedule:
  the lighting mode (`cards/lighting-mode/outdoor.yaml`) and the weekday/weekend times
  (`cards/holiday/schedule.yaml`, `packages/holiday_lights.yaml`). One card per light
  in `cards/holiday/`, also used by the Outdoors, Living Room and Master Bedroom pages. The
  holiday, birthday and pop culture lists are in the Coming up pop-up (`popup/birthdays.yaml`,
  `#birthdays`).
- Garage pop-up (`popup/garage.yaml`, `#garage`, opened by the Garage tile and the tablet hero's
  garage pill): the garage as a room, built from the shared cards in `cards/garage/` (door
  status, door controls, room tiles, lights). The door buttons use the `garage_door_button`
  button-card template. The big door's state and since
  when, and when the ratgdo's safety sensors are blocked (`binary_sensor.ratgdov2_925f17_obstruction`)
  what to check; Open, Stop, Close and a position slider right under it, with no confirmation
  (opening the pop-up is the deliberate step), so the door is two taps from Home; while the door
  isn't closed, a "Remind me while it's open" switch (`input_boolean.garage_door_notify`, see
  `packages/garage_door.yaml`) to silence the open-door reminders; the camera;
  temperature, whether anyone is in there and the walk-through door; the lighting mode, garage
  lights and opener light; and Abby's outside switch. The tiles show "Blocked" with
  `mdi:garage-alert-variant`, and `close_up.yaml` pulses strong orange while the door is open
  and blocked.
- Garage page (`30-garage.yaml`): the lighting mode full width, then four two-column sections
  from the same `cards/garage/` files: Garage door (status, Open/Stop/Close, position,
  reminder switch), In the garage (temperature, someone there, entry door, lights, Abby),
  Camera (`advanced-camera-card` with recordings) and Fridges and freezers. A tablet shows them
  two by two; a phone stacks them. The old house-wide chips and single-column stack are in
  `dashboard_unused/garage-*.yaml`.
- Fridges and freezers (`cards/refrigeration.yaml`, `packages/refrigeration.yaml`): the freezer,
  mini fridge, kegerator (garage) and wine fridge (laundry room), each with its temperature,
  power draw and, only while it's on, a problem chip worded by the package's `summary` attribute
  (too warm or cold, outlet offline, running nonstop); then 24 hours of temperatures. On the
  Garage page and in the `#fridges` pop-up (`popup/fridges.yaml`), which the orange Fridges
  status tile and the alert ticker open while `sensor.refrigeration_problems` is above 0.
- Who's home pop-up (`popup/people_overview.yaml`, `#people_overview`, opened by the Who's away
  tile): a live map of the grown-ups, then one `person_tile` row each: picture with a green ring
  while home, where they are and since when (or miles from home and heading home or away), and
  a detail line with today's work or school, the drive home while at work ("18 min home via
  SE 32nd Ave Milwaukie", amber with the minutes over usual when it's at least 8 min and 30%
  slower), the street when away, moving or not, and phone battery (amber under 20%). Ethan and
  Abby read their school and daycare sensors; tapping Ethan's row opens the Ethan page
  (`/lovelace-main/ethan`, see Person pages). Guest mode last.
  The drive comes from `packages/drive_home.yaml`: `sensor.drake_drive_home` and
  `sensor.shawna_drive_home` wrap the Waze Travel Time sensors (Siemens -> Home, Aspire Dental)
  with `at_work` (from the work zone's persons list, since both zones are named Work), `usual`
  (`sensor.*_usual_drive_home`: median Waze time for the current half hour over the last 10
  workdays, so the evening rush is compared with past evening rushes), `delay`, `delayed`,
  `route` and `summary`. Shawna's drive home reads `sensor.shawna_work_to_home` once that
  Waze entry exists; until then her home -> Aspire Dental entry stands in.
  On Shawna's work mornings (home, `sensor.shawna_work_today` working, 5:30-7:20)
  `binary_sensor.shawna_leave_for_work` adds "Leave by 7:12 · 18 min drive" to her row: 7:20
  minus the live home -> Aspire Dental drive, amber from 10 minutes before, "Leave now · there
  by 7:36" after.
- Music: one page since 2026-12-17, when the entryway speaker (Music Assistant) replaced the
  Echos; the Echo tab, its tabs row and Quick play were deleted 2026-12-18.
  - Music Assistant (`80-music.yaml`, `/music`): left, the player + queue + players + library
    `mass-player-card` (`sections/pages/music/10-player.yaml`); right (two columns,
    `sections/pages/music/right/50-playlists.yaml`), every playlist starred in MA as covers
    (`sensor.music_favorite_playlists`, refreshed every 15 minutes): a tap plays it on the speaker
    picked in its pill row, kept in step with the left card (`mpc-player-sync`); Party adds LedFx
    to the Whole House group. The card is one window tall and only the covers scroll. MA players are listed once in
    `sections/pages/music/players.yaml`. From 1300px scrolling is
    locked and card-mod sizes both cards to the window (`--page-vh` from the scroll lock, minus
    what sits above them and the card's 56px tab bar); narrower, the sections stack and scroll.
- TV: four tabs across the top (`cards/tv-tabs.yaml`), each its own subview. Living room,
  Family room and Garage (`83-85-tv-*.yaml`) are Apple TV remotes; `/tv` (`82-tv.yaml`) opens
  whichever is playing (`cards/tv-auto-room.yaml`).
  - Kids (`86-tv-kids.yaml`, `/tv-kids`, cards in `cards/kids-tv/`, `packages/kids_tv.yaml`):
    pick a screen (Kitchen display, Kitchen tablet, Ethan's display) and a time, then tap a
    show poster for random episodes until the time is up, or a movie or short that fits.
    Surprise me picks a movie that fits. The poster grids are `auto-entities` templates that
    emit `kids_tv_poster` button-cards into a `layout-card` grid, from the catalog sensors
    `sensor.kids_tv_shows` / `sensor.kids_tv_movies` (Jellyfin, read as Ethan's user).
- Calendar (`55-calendar.yaml`): no header or badges; the skylight card spans the section
  (`grid_options: columns: full`) and `compact_height` fits it to the screen.
  Templates in its nested cards run in the hero's context (`entity` is `sensor.time`), so they
  name their entities explicitly; the parent's `triggers_update` lists them.

### Adding a page

1. Create `sections/pages/<page>/col1/` (and `col2`, `col3` as needed), one card per file.
2. Add `views/default/NN-<page>.yaml` using the snippet above, one section per column.
3. Add an `action_tile` for it to the right group in `sections/pages/more/`, and its path to the More
   button's `selected` regex in `navigation/navbar.yaml`. The navbar itself doesn't grow.

## Navigation

One navbar on every view of lovelace-main, `navigation/navbar.yaml` (on the `navbar`
decluttering template, `decluttering-templates/navbar.yaml`): a fixed bar at the bottom on phones
and a floating bar from 768px. It never changes between pages; only which button is lit and the
More badge do. Never give a page its own bar.

| Button | Goes to |
|---|---|
| Home | The home page made for the device (Tablet from 768px wide, Home on phones). On Home or Tablet a tap switches to the other one (a `custom-js-action`). |
| Rooms | The room pages menu (`rooms-popup.yaml`); lit on a room page |
| TV | `/tv`, which opens the TV that's playing (TV tabs) |
| Music | `/music` (Music tabs) |
| More | The More page (`90-more.yaml`); lit on every page it links to, badged for Drake with `sensor.maintenance_issues` |
| Tablet | Kitchen tablet only (`tablet-route.yaml`) |

The More page (`/lovelace-main/more`) is the landing page for everything else, one section per
group (`sections/pages/more/`), one `action_tile` per page with a line of live state where there is
one (garage door, alarm, thermostat, vacuum, maintenance): Places (Garage, Greenhouse, Bathrooms),
Security (Security, Cameras), House (Climate, Cleaning, Chores, Maintenance for
Drake), Planning (Calendar, Scheduling, Gardening), Other (Misc, Help).

The Ethan dashboard keeps its own bar (`navigation/ethan.yaml`): Home, Morning, then Room,
Automations, Schedules, Chores (his tab row's pages).

While a media player is playing (or paused for under 10 minutes), the navbar shows a media bar
above it with the title, play/pause and next; several at once become a swipeable carousel. The
players it watches are listed in `navigation/media-players.yaml`.

## Control templates

Loaded with `decluttering_templates: !include_dir_merge_named decluttering-templates/`. File order
does not matter; templates layer by nesting a `custom:decluttering-card` that points at the base.

| Template | Use for | Notes |
|---|---|---|
| `bubble_control` | Base, not used directly | Icon tap → more-info, power button on the right → toggle, one slider |
| `bubble_switch` | `switch.*`, on/off lights | Card body tap toggles |
| `bubble_light` | Dimmers, light groups | Brightness slider |
| `bubble_light_temp` | Tunable-white lights | `slider: brightness` (default) or `white_temp` |
| `bubble_light_color` | Color lights | `slider: brightness` (default), `hue` or `white_temp` |
| `bubble_wled` | WLED strips | Own card, not on `bubble_control`. Takes `device` (the light's object id, e.g. `wled_candles`). Brightness slider, effect as attribute, then an effect / palette / preset row and a color / speed / intensity row |
| `tile_wled` | WLED lights whose settings get changed often (holiday lights) | Native tiles, every control labelled: the light (brightness, effect, colour favourites), then palette and preset dropdowns and speed / intensity sliders named by what each end does, no raw 0-255 numbers. Takes `device`, `name`, `icon` |
| `aq_metric` | Air quality readings | Icon amber at `good`, red at `bad` |
| `room_card` | Home room cards | See Rooms |
| `bubble_chips` | Chip rows | Bubble sub-buttons; replaces `mushroom-chips-card` |

### Chips

Chip rows are Bubble sub-buttons, never `mushroom-chips-card`:

```yaml
type: custom:decluttering-card
template: bubble_chips
variables:
  - align: center              # optional: start (default) | center | end
  - chips:
      - entity: binary_sensor.kitchen_door
        name: Door
        show_name: true
        icon: mdi:door
        show_state: true
        state_background: true   # highlight while on/open
        fill_width: false        # chip-sized, not stretched
```

Bubble lays a group out on one line, anchored to the bottom of a 56px card, so a long row used to run
sideways over the next section. The template's `styles` wrap the chips inside the card's own width
and let the card grow; any chip card written as a plain Bubble sub-buttons card (the room pages'
`00-chips.yaml`) carries the same four rules.

Hide a chip with sub-button `visibility`. Chips that need JS `styles` (dynamic text, icons or colors)
can't use the template, because decluttering-card breaks on multi-line string variables. Write the
same sub-buttons card directly instead: `sections/banner/20-status-chips.yaml` and
`sections/rooms/outdoors/10-overview.yaml`. `styles` targets chips as `.bubble-sub-button-N`.

**One slider per card.** Never add extra slider sub-buttons below a light.

```yaml
- type: custom:decluttering-card
  template: bubble_light_color
  variables:
    - entity: light.corner_couch_lamp
    - name: Corner Lamp        # optional; defaults to the friendly name
    - slider: hue              # optional
```

Pick the light template from the entity's `supported_color_modes`: any of `hs/rgb/rgbw/rgbww/xy` →
color, only `color_temp` → temp, `brightness` → light, `onoff` → switch.

## Header and Home sections

- `sections/banner/01-alert-ticker.yaml`: Home's header card (inside the hero on Tablet); no other page has it.
  Hides itself when nothing needs attention.
- `sections/banner/10-status-card.yaml`: the status card, the first section of every view with
  the shared header (`frame/status-section.yaml`, `column_span: 4`; not in the header, which caps
  its card at 700px). It replaced the view badges (retired to `dashboard_unused/layout-badges.yaml`). A
  transparent `stack-in-card` (tiles float on the page) with the tiles from `status-tiles.yaml`
  in one layout-card grid (4 columns on phones, 3 from 768px, 6 from 1280px, dense packing).
  layout-card ignores `visibility`, so tiles that come and go are `conditional` cards. Each is a
  `status_tile` (`button-card-templates/active/`): a tinted rounded-square button filling its
  cell (stack-in-card strips its background, shadow and radius, so the template re-applies them
  with `!important`), coloured by role through the `tone` variable (`ok` green, `attention` amber,
  `failed` orange, `alarm` red, `warm` lights, `heat`/`cool` thermostat, `info` guests and
  motion); anything but `ok`/`neutral` glows, and `pulse` pulses it (alarm triggered or entry
  delay; the garage, front lock, doors and windows when `close_up` says they should be shut, the
  same rules the tablet's entry pills use). Phones show one or two plain words under the icon; from 768px
  the tile turns sideways with its `name` above the state, and label spans with class `more`
  add detail (who's home, the temperature inside and what the HVAC is doing), while class
  `phone` spans hide. The thermostat tile shows the set point: one temperature in heat or cool,
  the range in heat/cool.
  Doors, windows, wall switches and guest mode appear only while on; motion only from 768px.
  The daylight lamp shows on phones only, 6:30 AM-7 PM or while on (tap for its controls);
  the wall switches tile is hidden there meanwhile, and holding Lights opens its pop-up.
  The who's away tile shows the pictures of whoever is out in place of its icon (Ethan and Abby
  from their school/daycare sensors, otherwise with the grown-ups; from 768px a grown-up at work
  adds their drive home, "(18 min home)", amber when slow; tap for `#people_overview`); on
  Shawna's work mornings a "Shawna to work" tile ("Leave 7:12", amber when it's time) appears
  while `binary_sensor.shawna_leave_for_work` is on;
  the weather tile shows the condition and temperature, and from 768px today's high and low and
  the chance of rain (`sensor.daily_weather_forecast`; tap for the forecast); the next birthday
  tile reads `calendar.birthdays` (first name on phones, full name, days away and date from
  768px; glows from 7 days out; tap for the Coming up pop-up, `popup/birthdays.yaml`: birthdays,
  holidays and pop culture holidays). The power tile spans two columns
  (`view_layout: grid-column: span 2`): sending or buying in words, a bar for how much of the
  house solar covers, and the solar and house figures; tap for Energy. Under the grid: a
  package row (`binary_sensor.package_delivered`, a Frigate package seen for 2 minutes; tap for
  the front door camera). Every icon keeps its old badge's tap and hold. Never
  set `width` in a button-card's `styles.card`: button-card then sizes the card to its content.
- `cards` and `cards`: the former sidebar cards, now included one by
  one into Home's sections. Weather and who's away moved into the status card (the old cards are
  in `dashboard_unused/`).

## Rooms

### Home room cards (`sections/spaces-cards/`)

Home groups the rooms like the GUI dashboard: a Bubble separator and a two-column grid for each of
`upstairs/`, `downstairs/` and `other/` (one card per file, `NN-name.yaml` sets the order). Spaces
set `popup` to their room page (`/lovelace-main/<room>`), a related page, or a pop-up hash (holiday).

Every room card is one `custom:decluttering-card` using `room_card`: a single Bubble button row per
room, modelled on the stock area card, so all rooms look and behave alike. There is no collapsed or
expanded state; tapping anywhere opens the room page, where the room's controls live. A room file
only supplies data:

| Variable | Use |
|---|---|
| `name`, `icon`, `color` | Header; `color` is the `r, g, b` card tint |
| `popup` | Room page path (or pop-up hash) opened by a tap |
| `entity` | Occupancy sensor |
| `temp`, `humid`, `extra` | Readings shown under the name (`temp · humid`); use the area's sensors |
| `zone` | LED zone (`main_area`, `office_room`, ...): a faint ring around the icon in the room's wall switch LED 4 colour from `sensor.lighting_mode_<zone>` (green automatic, orange manual, yellow blinking when the motion automation is off) |
| `badges` | Bubble badges on the icon (below) |

A parent can resize the cards through `--room-card-*` custom properties (the tablet hero does).
Bubble fixes the name's line height at 18px, so a bigger `--room-card-name-size` also needs
`--room-card-name-line` (the hero uses 1.3) or the descenders are clipped.

Badges go in this order and style so every card reads the same way (only four show at once):

| Alert | Icon | Color | Animation |
|---|---|---|---|
| Door open | `mdi:door-open` | red | pulse |
| Window open (`condition: or` for several) | `mdi:window-open-variant` | red | pulse |
| Water leak | `mdi:water-alert` | blue | shake |
| Air quality poor (any reading above the tile's `high`) | `mdi:smog` | red | pulse |
| Air quality high (above `mod`, none above `high`) | `mdi:weather-dust` | orange | glow |
| Air quality moderate (above `good`, none above `mod`) | `mdi:weather-dust` | yellow | none |
| Too warm / too cold (> 72 / < 69 indoors) | `mdi:fire` / `mdi:snowflake-alert` | orange / cyan | glow |
| Occupied | `mdi:motion-sensor` | green | none |

### Room pages

Each room page opens with all of its chips in one card that wraps, `sections/rooms/<room>/00-chips.yaml`:
first the alerts (the room card's badges with a label, the same icon and colour, shown only while the
badge's condition holds), then the status chips (motion, windows, temperature, blinds...). The styles
colour the alerts by position (`.bubble-sub-button-N`), so new alerts go at the top and renumber; new
status chips go at the end. The file is kept by hand: it replaced the separate `00-badges.yaml`,
`01-alerts.yaml` and in-section chip rows, which overlapped the next sections. Control rows (the
kitchen's synced lights, the front door camera header) stay in their sections.
`tools/gen_room_alerts.py` still writes the old `01-alerts.yaml` and no longer finds the room cards'
badges; copy anything it would add into `00-chips.yaml`.

Each room is a subview (`views/default/21-living-room.yaml` … `27-outdoors.yaml`, plus `20-ethan.yaml`).
Paths: `living-room`, `kitchen`, `dining`, `master-bedroom`, `family-room`, `office`, `outdoors`,
`ethan`, `entry`. Holiday is still a pop-up (`#holiday`).

#### Room layout

Every room page has the same shape, in this order, and leaves out what the room doesn't have.
Each block is a decluttering `block` (`decluttering-templates/block.yaml`): an expander-card whose
heading (button-card `block_head`) looks like a Bubble separator and carries a short live status
on the right. Tap the heading or chevron to fold the block; each device remembers what it folded
(`storage-id: block-<page>-<name>`); everything starts open. The expander stacks its cards in one
column, so tiles meant to sit two to a row go in a native `grid` card (`columns: 2`).

| Block | Icon | Status (`kind`) | What's in it |
|---|---|---|---|
| (top, `column_span: 4`) | | | `00-chips.yaml` (status chips), then the Lighting and Scenes blocks |
| Lighting | `mdi:motion-sensor` | `mode`: Automatic / Manual / Motion off / Whole house manual, with its colour | the lighting mode (`cards/lighting-mode/`): just the Automatic and Manual buttons |
| Scenes | `mdi:palette-outline` | `scene`: the active scene | `cards/scenes/<room>.yaml`: rectangular scene tiles |
| Lights | `mdi:lightbulb-group-outline` | `lights`: "3 of 8 on" in the HA area (groups and `exclude` don't count) | All lights: a native `area` card, `display_type: compact`, named "All lights", with the `area-controls` feature for `light`. Indicator lights without an entity category (air monitors' RGB LEDs, the tag reader, the kitchen tablet's screen) go in its `exclude_entities` and the block's `exclude`. Then the Wall Switch (`bubble_light`), then `custom:expander-card` "Individual lights", collapsed, remembered per device (`storage-id: <room>-lights`) |
| (a zone with its own scenes) | | `scene` | Same shape as Lights: the living room's Entertainment Center |
| Camera | `mdi:cctv` | `camera`: Recording / "2 of 3 recording" / Offline | A native `tile` per camera, no picture; tap opens the live view |
| Media | `mdi:play-box-multiple-outline` | `media`: what's playing, else Paused / On / Off | One full-width row per player (two to a row was too dense for the controls and long titles): a native `tile` with `media-player-playback` (speakers also `media-player-volume-slider`); an Apple TV taps through to its TV tab |
| Power | `mdi:power-plug-outline` | `on`: "1 of 2 on" for the switches | Power strips and smart plugs |
| Climate | `mdi:thermometer` | `state`: temperature · humidity | Air quality and temperatures |
| Anything else | its own | usually `state` | One block each (the refrigerator, alarms, weather, garbage...) |

No grey sentences under headings: the status says what matters, and the Automatic and Manual
buttons and the highlighted scene show the rest. Status kinds are documented in
`button-card-templates/active/block_head.yaml`; `triggers_update: all` keeps them live.

Files a block includes hold only its cards; the page adds the heading. Garage and Entry keep their
own door-centred layouts.

One look for every heading and card, on every page but Home and Tablet:
- Headings look like Bubble separators (icon, name, line). Room pages, Entry, Bathrooms and Garage
  use `block` headings (with status, collapsible); More, Scheduling, Ethan and Greenhouse use plain
  Bubble separators (Scheduling's motion lighting sections also use `block` headings, one per
  lighting zone, each with a `motion_status` line and its lighting mode card). No native `heading` cards on these pages. The lighting mode and Scenes cards
  have no heading of their own.
- Corners are HA's card radius (12px). `bubble_control` gives Bubble controls that radius on every
  page except Home and Tablet, whose pop-ups keep Bubble's pill shape. Scene tiles use it too.

Entry (`28-entry.yaml`, room card under Other) is the doors into the house, one section each, both
the same shape: separator, the door's controls as full-width tiles (the lock with lock/unlock, the
garage door with open/close; the front door section has the doorbell camera first), the lighting
mode (Stairs: the front door turns on the stairs light; Upstairs Hallway: the garage entry door
turns on the hallway light), then that light. The Daylight lamp section holds the
lamp, its schedule and its ramps (`packages/daylight_lamp.yaml`). The last section, Media, holds the Entryway speaker
(Music Assistant, the house's announcement speaker). Bathrooms (`32-bathrooms.yaml`) is one section per
bathroom: separator (temperature and humidity on it), lighting mode, Wall Switch, then its sensors
as tiles. Greenhouse is one section per growing spot. Outdoors opens with the Outdoor lighting mode
(porch and deck switches, holiday lights).

#### Scenes

In the Scenes block under the Lighting block (both full width),
`cards/scenes/<room>.yaml` (`custom:scene-rooms-card`, `www/scene-rooms.js`) shows the room's favourite
Scene Presets as rectangular tiles (thumbnail and name, the height and corners of the other controls). The kitchen, dining room, living room and entryway are one scene room,
`main` (the same card on all three pages); the entertainment center's TV lights are their own,
`entertainment`, in the living room's Entertainment Center section, and a scene there pauses the Apple
TV lighting automation through `input_boolean.lighting_automation_blocker_entertainment_center`. While any of the room's colour lights is on, a brightness slider under
the tiles sets them all to one brightness, keeping their colours (`pyscript.scene_room_brightness`). Tapping one applies it to the room's colour lights only
(wall switches, white-only bulbs and status LEDs are skipped) and turns on the room's lighting
blockers, so the room shows Manual until the alarm next changes; then the blockers go off and any
dynamic scene stops. Automatic on the room page ends the scene early. "Edit scenes" opens the Scene
Presets panel at `/scene_presets?room=<room>` with the room's lights targeted and its favourites
loaded; stars toggled there are saved to the room. The room map (areas, blockers, excluded lights)
lives in `pyscript/scene_rooms.py`; favourites are in `configs/scene_rooms.json`. A scene from the
panel, voice or an automation pauses the rooms its lights are in the same way. WLED strips (kitchen
cabinets, office candles) get three of the scene's colours in their colour slots with the "Color
Gradient" palette, so their effect keeps moving in the scene's colours (a strip on Solid switches to
Aurora).

Pop-ups use Bubble Card's standalone format (v3.2+): the `pop-up` card is the top-level card and
holds its content in `cards:`. Never wrap a pop-up in a `vertical-stack`; Bubble treats that as legacy.

### Pop-up placement

A pop-up only opens on a view that contains it, and every card in the shared footer is repeated in
every view of the config the browser downloads. Place each pop-up by where its hash is linked from:

| Linked from | Folder | Included by |
|---|---|---|
| Badges, Home sections, room pages | `popup/` | `frame/footer.yaml` (every view) |
| Home/Tablet only (room cards, notification URLs like `home#main_floor_security`), or nothing yet | `popup_home/` | `frame/footer-home.yaml` (Home, Tablet) |

The TV remotes (`#living_room_remote`, `#family_room_remote`) share `decluttering-templates/tv_remote.yaml`.

### Porting GUI room pages

Room page content is generated from the GUI dashboard's room pages (the GUI is where rooms are
designed). Edit the room in the GUI, then run:

```
docker exec Home-Assistant-Core python3 /config/dashboards/tools/port_gui_rooms.py [room ...]
touch /mnt/user/appdata/Home-Assistant-Core/dashboards/lovelace-main.yaml
```

The script writes one file per GUI section to `sections/rooms/<room>/` (`00-badges.yaml` for the
page badges) and converts cards on the way: headings become Bubble separators (heading badges become
sub-buttons), badges and Mushroom chips become `bubble_chips`, and simple Bubble light/switch/fan
buttons become the control templates (the light template is picked from the registry's
`supported_color_modes`). Everything else is copied. Generated files carry a header marker and are
replaced on every run; don't edit them. Files without the marker, such as `90-air-quality.yaml`,
are kept. `--dry-run` reports without writing; the report lists skipped sub-buttons and entities
missing from the registry.

The YAML room pages have since been edited by hand and the GUI pages have drifted: a full run on
2026-10-25 rewrote most room folders and deleted Ethan's morning and evening sections, so port one
room at a time and check `git diff` before keeping anything. The port still writes page badges to
`00-badges.yaml` and chips into section files; move those chips into the room's `00-chips.yaml`.

A room's air-quality card is pulled in by a one-line file in its room directory,
e.g. `sections/rooms/master-bedroom/90-air-quality.yaml`:
`!include ../../climate/air-quality/30-master-bedroom.yaml`.

Ethan's GUI page is not re-ported: his room (`views/default/29-ethans-room.yaml`) is hand-built in
the room layout. His School mornings card, `cards/ethan-school-morning.yaml` (the switch, the three
times and the playlist of `packages/ethan_school_morning.yaml`: music on the Echos, then Bluey on the
kitchen display), and `cards/ethan-chore-reminder.yaml` are on the Ethan page (`20-ethan.yaml`);
Scheduling links there instead of repeating them.

### Person pages

Since 2026-12-17 a person has two pages instead of a tab row (the `person_tabs` and
`person_schedules` templates are gone). For Ethan:

| Page | Address | View |
|---|---|---|
| Ethan | `/lovelace-main/ethan` | `20-ethan.yaml`: links to his room, his chores (`/choreops/kid/ethan/chores`) and his morning screen, then Morning (routine, School mornings), Bedtime, chore reminders, his room's motion lighting hours (`packages/motion_lighting_hours.yaml`) and `calendar.ethans_calendar`, each block opening with a separator |
| Ethan's Room | `/lovelace-main/ethans-room` | `29-ethans-room.yaml`: only what is physically in his room, in the room layout |

The Rooms menu and his Home room card open his room; his row in the people pop-up and the More page
(Planning) open the Ethan page, which lights More in the nav bar. The Ethan dashboard's bar
(`navigation/ethan.yaml`) links Room, Routines (the Ethan page) and Chores. For another person, copy
`20-ethan.yaml` with their routines, schedules and calendar.

### Here (proof of concept)

`views/default/05-here.yaml` (`/lovelace-main/here`, a tile on More under House) shows the room
you're in. `www/here-card.js` finds the signed-in person (`person.*` whose `user_id` is yours),
reads their Bermuda area sensors (`trackers`; the most recently changed one that maps to a room
wins) and shows that room's Lighting, Scenes, Lights, In the garage, Entertainment Center and
Media blocks, read from the room's own page through `lovelace/config`, so room-page edits show
up here too. Under them: the media players on the same HA floor (not the room's own) that are
playing or stopped in the last 30 minutes. Auto mode (green dot) moves with you after a
2-second notice; a touch anywhere during the notice, or picking a room in the dropdown, switches
to manual (orange); the dot or "Follow me" goes back. The mode is per device (localStorage).
Areas not in `rooms` (Bermuda's "System", hallways, bathrooms) are ignored: the page stays put.

## Climate

Three tabs, each its own subview so the address says which one is open; `cards/climate-tabs.yaml`
(the `page_tab` button-card template, as on Music and TV) sits at the top of all three.

- **Temperatures** (`40-climate.yaml`, `/climate`): one card per floor
  (`sections/climate/temperatures/`): a `stack-in-card` holding the `floor_temps` button-card header
  (name, average and spread) over a tile per room (decluttering `temp_tile`, built on the
  `temp_tile` button-card template). A tile shows the reading, how it compares with the
  thermostat's current setting (blue a degree or more below the heat setting, orange above the cool
  setting) and a 24-hour mini-graph; tapping it opens more-info. Upstairs and downstairs sit side by
  side (layout-card `auto-fit`); "Outside and unheated" has no average and no comparison
  (`compare: false`). Then the temperature and humidity trends and the attic and crawl space
  histories.
- **HVAC** (`41-climate-hvac.yaml`, `/climate-hvac`): the Bubble climate bar
  (`sections/climate/hvac/10-thermostat.yaml`), pausing the schedule (`20-pause-schedule.yaml`,
  `packages/hvac_pause.yaml`) and the schedule's bands (`30-bands.yaml`, `custom:hvac-bands-card`).
  The thermostat status tile and Help's heating tile open this tab.
- **Air quality** (`42-climate-aqi.yaml`, `/climate-aqi`): the three room monitors
  (`sections/climate/air-quality/`) side by side, then outdoor AQI. `#aqi-overview` opens this tab.

### HVAC bands

The HVAC Schedule automation (`automations.yaml`, id `1782243414971`) picks a band by today's
forecast high and a setpoint within it by the alarm state. The bands live in
`configs/hvac_bands.json`; `pyscript/hvac_bands.py` publishes them as `pyscript.hvac_bands` and
validates saves (`pyscript.hvac_bands_save`); `www/hvac-bands-card.js` edits them (change a band's
upper limit, mode and five setpoints, split a band, delete one; nothing is written until Save).
A band runs from the previous band's limit up to its own, not including it; the last has
`max: null`. Saving changes the entity's attributes, which re-runs the automation, so a change to
today's band reaches the thermostat straight away (unless the schedule is paused or the house
isn't sealed). The card works out "today" the same way the automation does; keep the two in step.

Cards sit side by side with `grid_options.columns`; a section's grid has 12 columns per column it
spans, so in a `column_span: 4` section 12 is a quarter and 24 a half, and they wrap to halves
on narrower screens. The air-quality cards are also included by the room pages and `#aqi-overview`.

## Status chip header cards

A status chip that opens a page or pop-up gets a Bubble header card there, styled like the thermostat
card: the group entity with its state, and related readings as `sub_button.bottom`.

| Chip | Header card |
|---|---|
| Thermostat | `sections/climate/hvac/10-thermostat.yaml` |
| Alarm | `sections/pages/security/col1/00-alarm.yaml` (more-info only, no arm/disarm buttons) |
| Doors / Windows | first card in `popup/doors.yaml` / `popup/windows.yaml` |
| Wall switches | first card in `popup/wall_switches.yaml` (`bubble_light`) |

## YAML includes

- `!include file.yaml`: one file, path relative to the including file.
- `!include_dir_list dir`: every file in `dir` as a list item, ordered by filename (`NN-name.yaml`).
- `!include_dir_merge_named dir`: merge every file's top-level keys into one mapping (templates).

## Validation and testing

- Parse with HA's loader (resolves includes):
  `docker exec Home-Assistant-Core python3 -c "from homeassistant.util.yaml import load_yaml; load_yaml('/config/dashboards/lovelace-main.yaml')"`
- HA caches a YAML dashboard until `lovelace-main.yaml` itself changes; editing an included file is
  not enough. `touch dashboards/lovelace-main.yaml`, then refresh the browser. No restart needed.
- Test in the browser with screenshots only. Bubble pop-ups animate in, and clicks can land on cards
  behind them and toggle real devices.

## Custom cards used

Bubble Card (+ modules in `/config/bubble_card/modules`), decluttering-card, navbar-card, layout-card,
mushroom (template/entity cards only; chips are Bubble), stack-in-card, card-mod, calendar-card-pro, skylight-calendar-card, advanced-camera-card,
alarmo-card, mini-graph-card, auto-entities, fold-entity-row, scheduler-card, mass-player-card.

### Tap the tile, see the thing

Where a status tile leads, the thing it shows comes first: the alarm tile opens Security, which
starts with the Alarmo card (state and arm buttons, `sections/pages/security/col1/20-alarm.yaml`,
after the panic card that only shows during a panic); the thermostat tile opens the Climate page's HVAC tab, which
starts with the thermostat. Pop-ups (doors, windows, wall switches, people) open with their own
status card. Keep it that way when adding a tile or reordering a page.

### Lighting mode: one colour everywhere

A room's lighting mode shows in the same colour on its wall switches (LED 4,
`custom_templates/led_status.jinja` `mode_table`), on its room card ring and at the top of its
room page: green automatic, orange manual, yellow blinking when the motion automation is off.
All three read `sensor.lighting_mode_<zone>` (UI template helpers). Main Area is manual when
any of `main_area`, `kitchen`, `living_room` or `dining_room` blockers is on, because those
rooms' motion automations each read their own blocker.

Each room page starts with `cards/lighting-mode/<zone>.yaml` (button-card template
`lighting_mode`): Automatic and Manual segments, the current one filled in its colour, both
running `script.lighting_set_zone_mode` (`packages/lighting_mode.yaml`), which flips the zone's
blockers (Main Area flips all four) and, for Automatic, turns its motion automations back on.
It replaced the per-room "Automation" chips the port script had generated; re-running
`tools/port_gui_rooms.py` brings them back.
