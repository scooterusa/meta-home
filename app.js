/* ==========================================================================
   Home Deck — Home Assistant dashboard for 600×600 smart-glasses displays

   Shows lights, switches, garage doors (cover), heating / air conditioning
   (climate) and the Alarmo alarm panel (status + arm / disarm), grouped by
   Home Assistant area and in quick-access groups on the home screen.
   A Samsung TV remote is kept as before.

   Talks to Home Assistant through the /api/ha proxy (api/ha.js on Vercel), so
   the HA token never reaches the browser. Open once with ?key=YOUR_APP_KEY;
   the key is then remembered on that device.
   Add ?demo to the URL (or open the file locally) for mock data.

   Input model: focus-first spatial navigation. Neural band gestures should
   arrive as directional + select + back events; map them in CONFIG.keys.
   ========================================================================== */
(() => {
  'use strict';

  const PROXY = '/api/ha';
  const KEY_STORE = 'homedeck-app-key';
  const params = new URLSearchParams(location.search);
  const DEMO = params.has('demo') || location.protocol === 'file:';

  // App key: taken from ?key= once, then kept in this device's storage.
  const APP_KEY = (() => {
    const fromUrl = params.get('key');
    let key = fromUrl || '';
    try {
      if (fromUrl) localStorage.setItem(KEY_STORE, fromUrl);
      else key = localStorage.getItem(KEY_STORE) || '';
    } catch { /* storage unavailable: key lasts for this session only */ }
    if (fromUrl) history.replaceState(null, '', location.pathname); // hide it from the address bar
    return key;
  })();

  const CONFIG = {
    pollMs: 5000,
    tvMediaPlayer: null, // e.g. 'media_player.samsung_tv' — null = auto-detect
    tvRemote: null,      // e.g. 'remote.samsung_tv'
    showTv: false,       // true = show the TV Remote tile on Home

    // Which kinds of entity to show. Add 'fan', 'scene' or 'script' back if you want them
    // (the proxy in api/ha.js already allows them).
    domains: ['light', 'switch', 'cover', 'climate', 'alarm_control_panel'],
    // Extra kinds of entity that can appear ONLY in rooms that have a rule in ROOMS below
    // (buttons, helper toggles, and read-only sensors such as occupancy).
    extraDomains: ['button', 'input_button', 'input_boolean', 'binary_sensor', 'sensor'],

    showGroups: true,          // quick-access tiles on Home: Alarm, Garage, Climate, All Lights, All Switches
    dimmableOpensDetail: true, // false = dimmable lights simply toggle like switches
    brightnessStep: 5,         // % per left/right press
    adjustSendDelay: 350,      // ms of no input before a new value is sent to HA

    // Covers: null = show every cover. Or restrict, e.g. ['garage', 'gate'] (HA device_class).
    coverClasses: null,
    coverStep: 10,             // % per + / - press on a cover (garage door) position slider

    // Only used for fallback limits when a thermostat doesn't report min/max/step: 'F' or 'C'.
    tempUnit: 'F',

    maxCodeLength: 8,   // alarm keypad
    repeatDelay: 380,   // ms before hold-to-repeat starts
    repeatRate: 150,    // ms between repeats
    wheelVolume: true,  // scroll/wheel adjusts volume on the TV screen
    // Adjust these if your glasses' runtime emits different key values.
    keys: {
      up: ['ArrowUp'],
      down: ['ArrowDown'],
      left: ['ArrowLeft'],
      right: ['ArrowRight'],
      select: ['Enter', ' ', 'NumpadEnter', 'Select'],
      back: ['Escape', 'Backspace', 'GoBack', 'BrowserBack'],
    },
  };

  /* ---------------------------------------------------------------------
     Room rules — control exactly what each room shows.

     A room is matched by its Home Assistant area name (case-insensitive).
       hide: true     remove the room entirely
       show: [...]    ONLY entities matching one of these are shown, in this order.
                      Each item is a regex tested against "entity_id friendly name"
                      (lower-case, underscores as spaces, e.g. "light.bedroom light bedroom light"),
                      or an array of regexes that must ALL match.
       hideMatch      regexes that remove an entity even if it matched show
       add: [ids]     entities from other areas to include in this room
       allLights      adds an "All Lights" tile that switches every light in the room together
     Rooms with no rule (e.g. "Wall Switch - Living room") show lights, switches, covers,
     climate and alarm entities as normal.
     --------------------------------------------------------------------- */
  const HIDE_EVERYWHERE = [/an?thom/, /rf ?ir\b/, /human presence/, /led indicat/, /espresence/, /ibeacon/];

  const LIGHT = /^light\./;
  const ROOMS = [
    { area: /^bedroom[ -]?[12]$/, hide: true },
    { area: /^living[ -]?room[ -]?[12]$/, hide: true },
    { area: /^back[ -]?yard$/, hide: true },
    { area: /^laundry/, hide: true },
    { area: /^back ?yard\b.*zone ?4$/, hide: true },

    { area: /^bathroom$/,
      show: [LIGHT, /occupancy|motion/], hideMatch: [/illuminance|lux|battery|identi|temperature/] },
    { area: /^bedroom$/,
      show: [LIGHT, /echo show.*power/, /^switch\..*echo show/, /xeno ?assist.*mute/, /xeno ?assist.*refresh/] },
    { area: /^computer ?room$/, hide: true }, // replaced by the custom Computer Room below
    { area: /^front ?yard$/,
      show: [/flood/] },
    { area: /^garage$/,
      // The door itself lives under "Garage Doors" on Home, so it is hidden here.
      show: [/^cover\./, /light/], hideMatch: [/^cover\./, /dry contact/] },
    { area: /^hallway$/,
      show: [/^climate\./, LIGHT, /^sensor\.bathroom motion sensor temperature/],
      add: ['sensor.bathroom_motion_sensor_temperature'] }, // lives in another area, so add it explicitly
    { area: /^kitchen$/,
      show: [LIGHT] },
    { area: /^living ?room$/, allLights: true,
      show: [
        [LIGHT, /front.*right|right.*front/],
        [LIGHT, /back.*right|right.*back/],
        [LIGHT, /front.*left|left.*front/],
        /echo show.*power/, /^switch\..*echo show/,
        /xeno ?assist.*mute/, /xeno ?assist.*refresh/,
      ] },
  ];

  /* Custom rooms: tiles built from entity IDs you choose.
       exclusive: true  these entities are hidden everywhere else (other rooms and the All groups)
       feature: true    the tile sits with the quick-access tiles at the top of Home
       item.window      pressing opens a toggle window with `title`
       item.flood       pressing opens the flood-light screen (On/Off status + %, bar, Turn Off / Turn On) */
  const CUSTOM_ROOMS = [
    {
      id: 'computer_room', name: 'Computer Room', exclusive: true,
      items: [
        { entity: 'switch.computer_room_light_switch_switch_2', name: 'Computer Light', icon: 'bulb' },
        { entity: 'input_boolean.computer_room_light_automation_override', name: 'Light Override', icon: 'plug',
          window: true, title: 'Computer Room Light Override' },
      ],
    },
    {
      id: 'floodlights', name: 'Floodlights', icon: 'bulb', feature: true,
      items: [
        { entity: 'light.0x001788010cc19bf1', name: 'Zone 1', icon: 'bulb', flood: true, title: 'Flood light Zone 1' },
      ],
    },
  ];
  const EXCLUSIVE_IDS = new Set(CUSTOM_ROOMS.filter((r) => r.exclusive).flatMap((r) => r.items.map((i) => i.entity)));
  const FLOOD_IDS = new Set(CUSTOM_ROOMS.flatMap((r) => r.items.filter((i) => i.flood).map((i) => i.entity)));

  // Extra read-only entries shown under the Climate tile (name comes from NAME_OVERRIDES).
  const CLIMATE_EXTRAS = ['sensor.garage_temperature_sensor_temperature', 'sensor.living_room_temperature'];

  // Friendly-name replacements. An entity matches when every `all` regex matches and no `none` regex does.
  const NAME_OVERRIDES = [
    { all: [/^cover\./, /ratgdo/], name: 'Garage Door' },
    { all: [/^light\./, /ratgdo/], none: [/dry contact/], name: 'Garage Light' },
    { all: [/^sensor\.garage temperature sensor temperature/], name: 'Outside Temp Sensor' },
    { all: [/^sensor\.bathroom motion sensor temperature/], name: 'Bathroom Temp Sensor' },
    { all: [/^sensor\.living room temperature( |$)/], name: 'Livingroom Temp Sensor' },
  ];

  // On/off for these lights goes through a wall switch instead; brightness still goes to the light.
  // area: room the light is in (area name regex). light: matches the light (entity text).
  // via: matches the wall switch entity (or set `entity: 'switch.your_id'` to pin it).
  const ONOFF_VIA = [
    {
      area: /^living ?room$/,
      light: [/^light\./, /back.*right|right.*back/],
      lightNot: [/wall switch/],
      via: [/wall switch/, /back.*right|right.*back/],
      entity: null,
    },
  ];

  const ALL_DOMAINS = [...CONFIG.domains, ...CONFIG.extraDomains];

  /* "Device Location" category: one tile per tracked device; pressing it shows the room it is in.
     The room comes from the ESPresence / iBeacon entity whose id or name contains `match`.
     If the wrong entity is picked, set `entity: 'sensor.your_entity_id'` to pin it. */
  const DEVICES = [
    { name: 'Galaxy Tab A9+',    icon: 'tablet', match: /ccd7f9a0/ },
    { name: 'Pixel 11 Pro',      icon: 'phone',  match: /6f1a750b/ },
    { name: 'Galaxy Watch Ultra', icon: 'watch', match: /6355ab20/ },
  ];
  const DEVICE_SKIP = /distance|rssi|battery|max|variance|tx power|mac|ssid/;
  const DEVICE_GROUP = { id: '_devices', kind: 'devices', name: 'Device Location', icon: 'pin', group: true, entities: [], devices: DEVICES };

  // Samsung TV: prefer media_player services, fall back to remote KEY_* codes.
  const TV_ACTIONS = {
    power:    { svc: ['media_player', 'toggle'], key: 'KEY_POWER' },
    vol_up:   { svc: ['media_player', 'volume_up'], key: 'KEY_VOLUP' },
    vol_down: { svc: ['media_player', 'volume_down'], key: 'KEY_VOLDOWN' },
    mute:     { svc: 'mute', key: 'KEY_MUTE' },
    play:     { svc: ['media_player', 'media_play_pause'], key: 'KEY_PLAY' },
    up:       { key: 'KEY_UP' },
    down:     { key: 'KEY_DOWN' },
    left:     { key: 'KEY_LEFT' },
    right:    { key: 'KEY_RIGHT' },
    ok:       { key: 'KEY_ENTER' },
    back:     { key: 'KEY_RETURN' },
    home:     { key: 'KEY_HOME' },
    source:   { key: 'KEY_SOURCE' },
    menu:     { key: 'KEY_MENU' },
    rew:      { key: 'KEY_REWIND' },
    ffw:      { key: 'KEY_FF' },
  };

  const DOMAIN_ICON = {
    light: 'bulb', switch: 'plug', fan: 'fan', climate: 'thermo',
    scene: 'scene', script: 'run', cover: 'blinds', alarm_control_panel: 'shield',
    button: 'touch', input_button: 'touch', input_boolean: 'plug', binary_sensor: 'motion', sensor: 'motion',
  };
  const TOGGLEABLE = ['light', 'switch', 'fan', 'input_boolean'];

  // Quick-access groups on the Home screen (each is built from every entity of one domain).
  const GROUPS = [
    { id: '_alarm',    kind: 'alarm',    name: 'Alarm',        domain: 'alarm_control_panel', icon: 'shield' },
    { id: '_garage',   kind: 'garage',   name: 'Garage Doors', domain: 'cover',               icon: 'garage' },
    { id: '_climate',  kind: 'climate',  name: 'Climate',      domain: 'climate',             icon: 'thermo' },
    { id: '_lights',   kind: 'lights',   name: 'All Lights',   domain: 'light',               icon: 'bulb', curated: true },
    { id: '_switches', kind: 'switches', name: 'All Switches', domain: 'switch',              icon: 'plug', curated: true },
  ];

  const HVAC_LABEL = {
    off: 'Off', heat: 'Heat', cool: 'Cool', heat_cool: 'Auto', auto: 'Auto', dry: 'Dry', fan_only: 'Fan',
  };

  // Alarm states as reported by HA / Alarmo.
  const ALARM_STATES = {
    disarmed:            { label: 'Disarmed',     short: 'Disarmed',    tone: 'ok' },
    armed_home:          { label: 'Armed Home',   short: 'Armed Home',  tone: 'armed' },
    armed_away:          { label: 'Armed Away',   short: 'Armed Away',  tone: 'armed' },
    armed_night:         { label: 'Armed Night',  short: 'Armed Night', tone: 'armed' },
    armed_vacation:      { label: 'Armed Vacation', short: 'Vacation',  tone: 'armed' },
    armed_custom_bypass: { label: 'Armed Custom', short: 'Armed Custom', tone: 'armed' },
    arming:              { label: 'Arming…',      short: 'Arming…',     tone: 'busy' },
    disarming:           { label: 'Disarming…',   short: 'Disarming…',  tone: 'busy' },
    pending:             { label: 'Entry Delay',  short: 'Entry delay', tone: 'alert' },
    triggered:           { label: 'TRIGGERED',    short: 'TRIGGERED',   tone: 'alert' },
  };
  const ALARM_SERVICE = {
    disarm: 'alarm_disarm',
    arm_home: 'alarm_arm_home',
    arm_away: 'alarm_arm_away',
    arm_night: 'alarm_arm_night',
  };
  const ALARM_VERB = { disarm: 'disarm', arm_home: 'arm home', arm_away: 'arm away', arm_night: 'arm night' };
  // HA alarm_control_panel supported_features bits
  const ALARM_FEATURE = { arm_home: 1, arm_away: 2, arm_night: 4 };

  // One REST call returns every area with its relevant entities.
  const AREA_TEMPLATE =
    `{% set ns = namespace(out=[]) %}` +
    `{% for a in areas() %}` +
    `{% set e = area_entities(a) | select('match', '(${ALL_DOMAINS.join('|')})[.]') | list %}` +
    `{% if e | count > 0 %}{% set ns.out = ns.out + [{'id': a, 'name': area_name(a), 'entities': e}] %}{% endif %}` +
    `{% endfor %}{{ ns.out | tojson }}`;

  const $ = (sel) => document.querySelector(sel);
  const dom = {
    title: $('#viewTitle'),
    sub: $('#viewSub'),
    back: $('#backBtn'),
    dot: $('#statusDot'),
    statusText: $('#statusText'),
    clock: $('#clock'),
    homeGrid: $('#homeGrid'),
    roomGrid: $('#roomGrid'),
    toast: $('#toast'),
    views: {
      home: $('#view-home'), room: $('#view-room'), detail: $('#view-detail'),
      alarm: $('#view-alarm'), code: $('#view-code'), where: $('#view-where'), toggle: $('#view-toggle'), tv: $('#view-tv'),
    },
    detail: {
      root: $('#detail'),
      readout: $('#detailReadout'),
      value: $('#detailValue'),
      unit: $('#detailUnit'),
      caption: $('#detailCaption'),
      adjust: $('#adjust'),
      fill: $('#meterFill'),
      power: $('#detailPower'),
      powerLabel: $('#detailPowerLabel'),
      name: $('#detailName'),
      statusWord: $('#detailStatusWord'),
      statusPct: $('#detailStatusPct'),
      floodOff: $('#detailFloodOff'),
      floodOn: $('#detailFloodOn'),
      stop: $('#detailStop'),
      mode: $('#detailMode'),
      modeLabel: $('#detailModeLabel'),
      fan: $('#detailFan'),
      fanLabel: $('#detailFanLabel'),
    },
    alarm: {
      root: $('#alarm'),
      state: $('#alarmState'),
      caption: $('#alarmCaption'),
      buttons: [...document.querySelectorAll('[data-alarm]')],
    },
    toggle: { title: $('#toggleTitle'), status: $('#toggleStatus'), sw: $('#toggleSwitch') },
    where: { icon: $('#whereIcon'), device: $('#whereDevice'), room: $('#whereRoom') },
    code: {
      display: $('#codeDisplay'),
      caption: $('#codeCaption'),
    },
  };

  const state = {
    areas: [],
    virtual: [],
    entities: new Map(),
    view: 'home',
    room: null,
    tv: { player: null, remote: null },
    homeFocus: null,
    lastError: '',
    detail: null,   // { id, model, value, lockUntil, timer }
    alarm: null,    // { id, from: 'home' | 'room' }
    codeFor: null,  // { action }
    code: '',
    where: null,    // { name, icon, key, text() } — what the read-only info window shows
    toggle: null,   // { id, title } — entity shown in the toggle window
      };

  /* ---------------------------------------------------------------------
     Home Assistant API
     --------------------------------------------------------------------- */
  async function ha(path, method = 'GET', body) {
    const res = await fetch(`${PROXY}?path=${encodeURIComponent(path)}`, {
      method,
      headers: { 'X-App-Key': APP_KEY, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let data;
    try { data = JSON.parse(text); } catch { data = text; }
    if (!res.ok) {
      const err = new Error(data?.error || data?.message || `Request failed (${res.status})`);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  function callService(domain, service, data) {
    if (DEMO) return demo.service(domain, service, data);
    return ha(`services/${domain}/${service}`, 'POST', data);
  }

  async function fetchStates() {
    const list = DEMO ? demo.states() : await ha('states');
    state.entities = new Map(list.map((s) => [s.entity_id, s]));
  }

  const entText = (id) =>
    `${id} ${state.entities.get(id)?.attributes?.friendly_name || ''}`.toLowerCase().replace(/_/g, ' ');
  const hiddenEverywhere = (id) => EXCLUSIVE_IDS.has(id) || HIDE_EVERYWHERE.some((re) => re.test(entText(id)));
  const ruleHit = (item, text) => (Array.isArray(item) ? item.every((re) => re.test(text)) : item.test(text));
  const roomRule = (name) => {
    const n = String(name || '').trim().toLowerCase().replace(/\s+/g, ' ');
    return ROOMS.find((r) => r.area.test(n));
  };

  // Wall switch that controls on/off for a light (see ONOFF_VIA), or null.
  function viaSwitch(id) {
    if (domainOf(id) !== 'light') return null;
    const t = entText(id);
    for (const r of ONOFF_VIA) {
      if (!r.light.every((re) => re.test(t)) || (r.lightNot || []).some((re) => re.test(t))) continue;
      if (!state.areas.some((ar) => r.area.test(String(ar.name).trim().toLowerCase()) && ar.entities.includes(id))) continue;
      if (r.entity && state.entities.has(r.entity)) return r.entity;
      const hit = [...state.entities.keys()].find((k) =>
        k !== id && ['switch', 'light', 'fan', 'input_boolean'].includes(domainOf(k)) &&
        r.via.every((re) => re.test(entText(k))) && !/^light\..*living room back right$/.test(entText(k)));
      if (hit) return hit;
    }
    return null;
  }

  // Effective on/off for a light: a wall switch that is off means the light is off.
  function lightOn(id) {
    const via = viaSwitch(id);
    if (via && state.entities.get(via)?.state === 'off') return false;
    return state.entities.get(id)?.state === 'on';
  }

  function powerCall(id, turnOn) {
    const target = viaSwitch(id) || id;
    return [domainOf(target), turnOn ? 'turn_on' : 'turn_off', { entity_id: target }];
  }

  function setOptimisticPower(id, on) {
    const via = viaSwitch(id);
    const sw = via && state.entities.get(via);
    if (sw) sw.state = on ? 'on' : 'off';
    const s = state.entities.get(id);
    if (s && s.state !== 'unavailable') s.state = on ? 'on' : 'off';
  }

  // Entities allowed outside rule rooms: configured domains (and cover classes), minus hidden ones.
  function isShown(id) {
    if (!CONFIG.domains.includes(domainOf(id)) || hiddenEverywhere(id)) return false;
    if (domainOf(id) === 'cover' && CONFIG.coverClasses) {
      return CONFIG.coverClasses.includes(state.entities.get(id)?.attributes?.device_class);
    }
    return true;
  }

  // Apply the room rules: drop hidden rooms, whitelist entities in ruled rooms, order as listed.
  function normalizeAreas(areas) {
    const out = [];
    for (const a of areas) {
      const rule = roomRule(a.name);
      if (rule?.hide) continue;
      let ents = a.entities.filter((id) => state.entities.has(id) && ALL_DOMAINS.includes(domainOf(id)) && !hiddenEverywhere(id));
      if (rule) {
        const rank = (id) => (rule.show || []).findIndex((it) => ruleHit(it, entText(id)));
        ents = ents
          .filter((id) => rank(id) >= 0 && !(rule.hideMatch || []).some((re) => re.test(entText(id))))
          .sort((x, y) => rank(x) - rank(y) || displayName(x).localeCompare(displayName(y)));
        for (const id of rule.add || []) if (state.entities.has(id) && !ents.includes(id)) ents.push(id);
      } else {
        ents = ents.filter(isShown);
      }
      if (!ents.length) continue;
      const lights = ents.filter((id) => domainOf(id) === 'light');
      out.push({ ...a, entities: ents, allLights: !!rule?.allLights && lights.length > 1 });
    }
    for (const cr of CUSTOM_ROOMS) {
      out.push({
        id: `_c_${cr.id}`, name: cr.name, custom: true, feature: !!cr.feature, icon: cr.icon,
        items: cr.items, entities: cr.items.map((i) => i.entity),
      });
    }
    out.sort((x, y) => x.name.localeCompare(y.name, undefined, { sensitivity: 'base' }));
    return out;
  }

  async function fetchAreas() {
    if (DEMO) return normalizeAreas(demo.areas());
    try {
      const res = await ha('template', 'POST', { template: AREA_TEMPLATE });
      const areas = typeof res === 'string' ? JSON.parse(res) : res;
      const usable = Array.isArray(areas) ? normalizeAreas(areas) : [];
      if (usable.length) return usable;
    } catch (err) {
      console.warn('Area lookup failed; grouping by device type instead.', err);
    }
    return fallbackAreas();
  }

  function fallbackAreas() {
    const labels = {
      light: 'Lights', switch: 'Switches', fan: 'Fans', scene: 'Scenes', script: 'Scripts',
      cover: 'Garage & Covers', climate: 'Climate', alarm_control_panel: 'Alarm',
    };
    const ids = [...state.entities.keys()].filter(isShown);
    return CONFIG.domains
      .map((d) => ({ id: `_${d}`, name: labels[d] || d, fallback: true, entities: ids.filter((id) => id.startsWith(`${d}.`)) }))
      .filter((a) => a.entities.length);
  }

  // Quick-access groups built from every matching entity, whether or not it has an area.
  function buildGroups() {
    return [...buildEntityGroups(), DEVICE_GROUP];
  }

  function buildEntityGroups() {
    if (!CONFIG.showGroups || state.areas.some((a) => a.fallback)) return [];
    const ids = [...state.entities.keys()].filter(isShown);
    const displayed = new Set(state.areas.flatMap((a) => a.entities)); // lights/switches: only what rooms show
    return GROUPS
      .filter((g) => CONFIG.domains.includes(g.domain))
      .map((g) => ({
        id: g.id, kind: g.kind, name: g.name, icon: g.icon, group: true,
        entities: ids
          .filter((id) => domainOf(id) === g.domain && (!g.curated || displayed.has(id)))
          .sort((a, b) => displayName(a).localeCompare(displayName(b))),
      }))
      .map((g) => (g.kind === 'climate' ? { ...g, entities: [...g.entities, ...CLIMATE_EXTRAS] } : g))
      .filter((g) => g.entities.length);
  }

  function detectTv() {
    const ids = [...state.entities.keys()];
    const looksLikeTv = (id) => {
      const name = state.entities.get(id)?.attributes?.friendly_name || '';
      return /samsung|(^|[\s._])tv($|[\s._])|television/i.test(`${id} ${name}`);
    };
    const find = (domain) => ids.find((id) => id.startsWith(`${domain}.`) && looksLikeTv(id));

    const player = CONFIG.tvMediaPlayer || find('media_player') || null;
    let remote = CONFIG.tvRemote || null;
    if (!remote && player) {
      const twin = `remote.${player.split('.')[1]}`;
      if (state.entities.has(twin)) remote = twin;
    }
    if (!remote) remote = find('remote') || null;
    state.tv = { player, remote };
  }

  /* ---------------------------------------------------------------------
     Entity helpers
     --------------------------------------------------------------------- */
  const domainOf = (id) => id.split('.')[0];
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const fmtNum = (v) => (v == null || Number.isNaN(+v) ? '--' : String(Math.round(v * 10) / 10));
  const fmt1 = (v) => (v == null || Number.isNaN(+v) ? '--' : (+v).toFixed(1));
  const isTempSensor = (s) =>
    s?.attributes?.device_class === 'temperature' || ['°C', '°F', 'K'].includes(s?.attributes?.unit_of_measurement);
  // Temperature sensors always display in Fahrenheit with one decimal place.
  function tempText(s) {
    let v = parseFloat(s.state);
    if (!Number.isFinite(v)) return String(s.state);
    const u = s.attributes?.unit_of_measurement;
    if (u === '°C') v = (v * 9) / 5 + 32;
    else if (u === 'K') v = ((v - 273.15) * 9) / 5 + 32;
    return `${v.toFixed(1)}°F`;
  }
  const isHallwayThermostat = (id) =>
    domainOf(id) === 'climate' &&
    (/hallway/.test(entText(id)) ||
      state.areas.some((ar) => /^hallway$/i.test(String(ar.name).trim()) && ar.entities.includes(id)));
  const cap = (s) => (s ? String(s).charAt(0).toUpperCase() + String(s).slice(1).replace(/_/g, ' ') : '');
  const isOffline = (s) => !s || s.state === 'unavailable' || s.state === 'unknown';

  function isDimmable(id) {
    if (domainOf(id) !== 'light') return false;
    const a = state.entities.get(id)?.attributes || {};
    if (a.brightness != null) return true;
    return Array.isArray(a.supported_color_modes) && a.supported_color_modes.some((m) => m !== 'onoff');
  }

  const hasDetail = (id) =>
    FLOOD_IDS.has(id) || domainOf(id) === 'climate' || domainOf(id) === 'alarm_control_panel' || domainOf(id) === 'cover' ||
    (CONFIG.dimmableOpensDetail && isDimmable(id));

  const icon = (name, cls = '') =>
    `<svg class="ico ${cls}" aria-hidden="true"><use href="#i-${name}"/></svg>`;

  function iconFor(id) {
    if (domainOf(id) === 'cover') {
      const dc = state.entities.get(id)?.attributes?.device_class;
      return !dc || ['garage', 'gate', 'door'].includes(dc) ? 'garage' : 'blinds';
    }
    if (domainOf(id) === 'sensor' && isTempSensor(state.entities.get(id))) return 'thermo';
    return DOMAIN_ICON[domainOf(id)] || 'bulb';
  }

  function displayName(id, areaName) {
    const t = entText(id);
    const forced = NAME_OVERRIDES.find((o) => o.all.every((re) => re.test(t)) && !(o.none || []).some((re) => re.test(t)));
    if (forced) return forced.name;
    const s = state.entities.get(id);
    let name = s?.attributes?.friendly_name || id.split('.')[1].replace(/_/g, ' ');
    if (areaName && name.toLowerCase().startsWith(`${areaName.toLowerCase()} `)) {
      const rest = name.slice(areaName.length).trim();
      if (rest) name = rest.charAt(0).toUpperCase() + rest.slice(1);
    }
    return name;
  }

  function alarmInfo(s) {
    if (isOffline(s)) return { label: 'Offline', short: 'Offline', tone: 'na' };
    return ALARM_STATES[s.state] || { label: cap(s.state), short: cap(s.state), tone: 'busy' };
  }

  function targetText(a, f = fmtNum) {
    if (a.temperature == null && a.target_temp_low != null && a.target_temp_high != null) {
      return `${f(a.target_temp_low)}–${f(a.target_temp_high)}`;
    }
    return f(a.temperature);
  }

  function entityStatus(id) {
    const s = state.entities.get(id);
    const d = domainOf(id);
    if (d === 'light' && viaSwitch(id) && !lightOn(id) && state.entities.get(viaSwitch(id))?.state === 'off') {
      return { text: 'Off', on: false };
    }
    if (d === 'button' || d === 'input_button') { // buttons report "unknown" until pressed
      return s?.state === 'unavailable' || !s ? { text: 'Offline', on: false, na: true } : { text: 'Press', on: false };
    }
    if (isOffline(s)) return { text: 'Offline', on: false, na: true };
    if (d === 'binary_sensor') {
      const words = {
        occupancy: ['Occupied', 'Clear'], motion: ['Motion', 'Clear'], presence: ['Present', 'Away'],
        door: ['Open', 'Closed'], window: ['Open', 'Closed'], garage_door: ['Open', 'Closed'],
      }[s.attributes?.device_class] || ['On', 'Off'];
      return { text: s.state === 'on' ? words[0] : words[1], on: s.state === 'on' };
    }
    if (d === 'sensor') {
      if (isTempSensor(s)) return { text: tempText(s), on: false };
      const unit = s.attributes?.unit_of_measurement;
      return { text: `${s.state}${unit ? ` ${unit}` : ''}`, on: false };
    }
    if (d === 'scene') return { text: 'Activate', on: false };
    if (d === 'script') return { text: s.state === 'on' ? 'Running' : 'Run', on: s.state === 'on' };

    if (d === 'climate') {
      const a = s.attributes || {};
      const one = !isHallwayThermostat(id); // the hallway thermostat keeps its original format
      const f = one ? fmt1 : fmtNum;
      const u = one ? '°F' : '°';
      const cur = f(a.current_temperature);
      if (s.state === 'off') return { text: `Off · ${cur}${u}`, on: false };
      const range = a.temperature == null && a.target_temp_low != null;
      return {
        text: range ? `${targetText(a, f)}${u} · ${cur}${u}` : `${HVAC_LABEL[s.state] || cap(s.state)} ${cur}→${targetText(a, f)}${u}`,
        on: true,
      };
    }

    if (d === 'cover') {
      const text = { open: 'Open', closed: 'Closed', opening: 'Opening…', closing: 'Closing…' }[s.state] || cap(s.state);
      return { text, on: s.state !== 'closed' };
    }

    if (d === 'alarm_control_panel') {
      const info = alarmInfo(s);
      return { text: info.short, on: info.tone === 'armed' || info.tone === 'busy', alert: info.tone === 'alert' };
    }

    const on = d === 'light' ? lightOn(id) : s.state === 'on';
    if (d === 'light' && on && s.attributes?.brightness != null) {
      return { text: `On · ${Math.round(s.attributes.brightness / 2.55)}%`, on };
    }
    return { text: on ? 'On' : 'Off', on };
  }

  // Summary line + state for a room tile or a quick-access group tile.
  function areaSummary(area) {
    if (area.kind === 'devices') return { text: `${area.devices.length} devices`, on: 0, alert: false };
    const ents = area.entities;
    const sts = ents.map(entityStatus);

    if (area.kind === 'alarm') {
      if (ents.length === 1) return { text: sts[0].text, on: sts[0].on ? 1 : 0, alert: !!sts[0].alert };
      return { text: `${ents.length} zones`, on: sts.filter((s) => s.on).length, alert: sts.some((s) => s.alert) };
    }
    if (area.kind === 'garage') {
      const open = ents.filter((id) => {
        const st = state.entities.get(id)?.state;
        return st && st !== 'closed' && st !== 'unavailable' && st !== 'unknown';
      }).length;
      return { text: open ? `${open} open` : 'All closed', on: open, alert: false };
    }
    if (area.kind === 'climate') {
      const cs = ents.filter((id) => domainOf(id) === 'climate').map(entityStatus);
      if (cs.length === 1) return { text: cs[0].text, on: cs[0].on ? 1 : 0 };
      const active = cs.filter((s) => s.on).length;
      return { text: active ? `${active} of ${cs.length} on` : 'All off', on: active };
    }

    const items = ents.filter((id) => [...TOGGLEABLE, 'cover'].includes(domainOf(id)));
    const alert = ents.some((id) => domainOf(id) === 'alarm_control_panel' && entityStatus(id).alert);
    if (!items.length) return { text: `${ents.length} ${ents.length === 1 ? 'device' : 'devices'}`, on: 0, alert };
    const on = items.filter((id) => entityStatus(id).on).length;
    return { text: on ? `${on} of ${items.length} on` : 'All off', on, alert };
  }

  function tvSummary() {
    const s = state.entities.get(state.tv.player);
    if (!state.tv.player && !state.tv.remote) return 'Not found';
    if (!s) return 'Ready';
    if (s.state === 'off' || s.state === 'standby') return 'Off';
    if (s.state === 'unavailable') return 'Offline';
    const vol = s.attributes?.volume_level;
    const muted = s.attributes?.is_volume_muted;
    return `On${vol != null ? ` · Vol ${Math.round(vol * 100)}` : ''}${muted ? ' · Muted' : ''}`;
  }

  /* ---------------------------------------------------------------------
     Rendering
     --------------------------------------------------------------------- */
  function makeTile({ key, name, meta, iconName, extraClass = '', more = false, onSelect }) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `tile focusable ${extraClass}`.trim();
    b.dataset.key = key;
    b.innerHTML =
      (more ? `<span class="tile-more">${icon('chev', 'rot-90')}</span>` : '') +
      `<span class="tile-icon">${icon(iconName)}</span>` +
      `<span class="tile-text"><span class="tile-name"></span><span class="tile-meta"></span></span>`;
    b.querySelector('.tile-name').textContent = name; // textContent: names are user data
    b.querySelector('.tile-meta').textContent = meta;
    b._select = onSelect;
    return b;
  }

  function renderHome() {
    state.virtual = buildGroups();
    const tiles = [
      ...state.virtual.map((g) => makeTile({
        key: `grp:${g.id}`, name: g.name, meta: areaSummary(g).text, iconName: g.icon,
        extraClass: 'tile-feature', more: g.kind === 'alarm' && g.entities.length === 1,
        onSelect: () => openGroup(g),
      })),
      ...state.areas.filter((a) => a.feature).map((area) => makeTile({
        key: `area:${area.id}`, name: area.name, meta: areaSummary(area).text,
        iconName: area.icon || 'door', extraClass: 'tile-feature', onSelect: () => openRoom(area),
      })),
      ...(CONFIG.showTv ? [makeTile({
        key: 'tv', name: 'TV Remote', meta: tvSummary(), iconName: 'tv',
        extraClass: 'tile-feature', onSelect: () => openView('tv'),
      })] : []),
      ...state.areas.filter((a) => !a.feature).map((area) => makeTile({
        key: `area:${area.id}`, name: area.name, meta: areaSummary(area).text,
        iconName: 'door', onSelect: () => openRoom(area),
      })),
    ];
    dom.homeGrid.replaceChildren(...tiles);
    if (!state.areas.length) {
      const p = document.createElement('p');
      p.className = 'empty';
      p.textContent = state.lastError || 'No rooms found yet';
      dom.homeGrid.append(p);
    }
    refreshVisible();
  }

  function renderRoom(area) {
    if (area.items) {
      dom.roomGrid.replaceChildren(...area.items.map((it) => makeTile({
        key: it.entity, name: it.name, meta: '', iconName: it.icon || iconFor(it.entity),
        more: !!it.window || hasDetail(it.entity) || domainOf(it.entity) === 'sensor',
        onSelect: () => selectItem(it),
      })));
      refreshVisible();
      return;
    }
    if (area.kind === 'devices') {
      dom.roomGrid.replaceChildren(...area.devices.map((dev, i) => makeTile({
        key: `dev:${i}`, name: dev.name, meta: 'Tap to locate', iconName: dev.icon,
        onSelect: () => openWhere(dev, `dev:${i}`),
      })));
      refreshVisible();
      return;
    }
    const tiles = area.entities.map((id) => makeTile({
      key: id,
      name: displayName(id, area.group ? '' : area.name),
      meta: '',
      iconName: iconFor(id),
      more: hasDetail(id) || domainOf(id) === 'sensor',
      onSelect: () => selectEntity(id, 'room'),
    }));
    if (area.allLights) {
      tiles.unshift(makeTile({
        key: '__all', name: 'All Lights', meta: '', iconName: 'bulb',
        extraClass: 'tile-feature', onSelect: toggleRoomLights,
      }));
    }
    dom.roomGrid.replaceChildren(...tiles);
    refreshVisible();
  }

  function setTileStatus(tile, text, on, na, alert) {
    tile.querySelector('.tile-meta').textContent = text;
    tile.classList.toggle('is-on', !!on);
    tile.classList.toggle('is-unavailable', !!na);
    tile.classList.toggle('is-alert', !!alert);
  }

  // Update text/classes in place so focus is never lost during polling.
  function refreshVisible() {
    for (const tile of dom.homeGrid.querySelectorAll('.tile')) {
      const key = tile.dataset.key;
      if (key === 'tv') {
        tile.querySelector('.tile-meta').textContent = tvSummary();
      } else if (key.startsWith('grp:')) {
        const g = state.virtual.find((x) => `grp:${x.id}` === key);
        if (g) { const s = areaSummary(g); setTileStatus(tile, s.text, s.on > 0, false, s.alert); }
      } else {
        const area = state.areas.find((a) => `area:${a.id}` === key);
        if (area) { const s = areaSummary(area); setTileStatus(tile, s.text, s.on > 0, false, s.alert); }
      }
    }
    for (const tile of dom.roomGrid.querySelectorAll('.tile')) {
      if (tile.dataset.key.startsWith('dev:')) continue;
      if (tile.dataset.key === '__all') {
        const s = roomLightsStatus();
        setTileStatus(tile, s.text, s.on, false, false);
        continue;
      }
      const s = entityStatus(tile.dataset.key);
      setTileStatus(tile, s.text, s.on, s.na, s.alert);
    }
    const player = state.entities.get(state.tv.player);
    document.querySelector('[data-tv="mute"]').classList.toggle('is-on', !!player?.attributes?.is_volume_muted);
    if (state.view === 'detail') renderDetail();
    if (state.view === 'alarm') renderAlarm();
    if (state.view === 'where') paintWhere();
    if (state.view === 'toggle') paintToggle();
    updateHud();
  }

  function updateHud() {
    if (state.view === 'home') {
      dom.sub.textContent = state.areas.length ? `${state.areas.length} rooms` : '';
    } else if (state.view === 'room' && state.room) {
      dom.sub.textContent = areaSummary(state.room).text;
    } else if (state.view === 'detail') {
      dom.sub.textContent = state.room?.group || state.room?.custom ? '' : (state.room?.name || '');
    } else if (state.view === 'alarm' && state.alarm) {
      dom.sub.textContent = alarmInfo(state.entities.get(state.alarm.id)).short;
    } else if (state.view === 'code' || state.view === 'where' || state.view === 'toggle') {
      dom.sub.textContent = '';
    } else if (state.view === 'tv') {
      dom.sub.textContent = tvSummary();
    }
  }

  /* ---------------------------------------------------------------------
     Views & navigation
     --------------------------------------------------------------------- */
  function openView(name, title, focusTarget) {
    if (state.view === 'home' && name !== 'home') state.homeFocus = document.activeElement;
    for (const [key, el] of Object.entries(dom.views)) el.hidden = key !== name;
    state.view = name;
    dom.title.textContent = title || dom.views[name].dataset.title;
    dom.title.style.fontSize = dom.title.textContent.length > 16 ? '17px' : '';
    dom.back.hidden = name === 'home';
    if (!focusTarget) dom.views[name].scrollTop = 0;
    updateHud();

    const restore = name === 'home' && state.homeFocus?.isConnected ? state.homeFocus : null;
    focusEl(focusTarget || restore || firstFocusable(name));
  }

  function openRoom(area) {
    state.room = area;
    renderRoom(area);
    openView('room', area.name);
  }

  // Home tiles for quick-access groups: a lone alarm panel opens straight to its arm/disarm screen.
  function openGroup(g) {
    if (g.kind === 'alarm' && g.entities.length === 1) openAlarm(g.entities[0], 'home');
    else openRoom(g);
  }

  function selectEntity(id) {
    const d = domainOf(id);
    if (d === 'alarm_control_panel') return openAlarm(id, 'room');
    if (d === 'sensor') {
      return openInfo({
        name: displayName(id, ''), icon: iconFor(id), key: id,
        text: () => ({ text: entityStatus(id).text, away: false }),
      });
    }
    if (hasDetail(id)) return openDetail(id);
    if (d === 'button' || d === 'input_button') return pressButton(id);
    if (d === 'binary_sensor') {
      toast(`${displayName(id, state.room?.group ? '' : state.room?.name)}: ${entityStatus(id).text}`);
      return;
    }
    return toggleEntity(id);
  }

  // A tile in a custom room (see CUSTOM_ROOMS).
  function selectItem(it) {
    if (it.window) return openToggle(it.entity, it.title || it.name);
    if (it.flood) return openDetail(it.entity, it.title || it.name);
    return selectEntity(it.entity);
  }

  function roomTile(id) {
    return id ? dom.roomGrid.querySelector(`[data-key="${CSS.escape(id)}"]`) : null;
  }

  function goBack() {
    if (state.view === 'code') {
      state.code = '';
      openView('alarm', displayName(state.alarm.id));
    } else if (state.view === 'alarm') {
      if (state.alarm?.from === 'room' && state.room) openView('room', state.room.name, roomTile(state.alarm.id));
      else openView('home');
    } else if ((state.view === 'where' || state.view === 'toggle') && state.room) {
      openView('room', state.room.name, roomTile(state.view === 'where' ? state.where?.key : state.toggle?.id));
    } else if (state.view === 'detail' && state.room) {
      const id = state.detail?.id;
      flushAdjust();
      openView('room', state.room.name, roomTile(id));
    } else if (state.view !== 'home') {
      openView('home');
    } else {
      bump(document.activeElement);
    }
  }

  const isVisible = (el) => el && !el.hidden && !el.disabled && el.offsetParent !== null;

  function focusables() {
    return [...document.querySelectorAll(
      `#view-${state.view} .focusable, .hud .focusable`
    )].filter(isVisible);
  }

  function firstFocusable(view) {
    const root = dom.views[view];
    const auto = [...root.querySelectorAll('[data-autofocus]')].find(isVisible);
    return auto || [...root.querySelectorAll('.focusable')].find(isVisible) || null;
  }

  function focusEl(el) {
    if (!el) return;
    el.focus({ preventScroll: true });
    el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  // Geometric spatial navigation: nearest element in the pressed direction.
  function move(dir) {
    const items = focusables();
    const cur = document.activeElement;
    if (!items.includes(cur)) { focusEl(items[0]); return; }

    const r = cur.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    let best = null;
    let bestScore = Infinity;

    for (const el of items) {
      if (el === cur) continue;
      const b = el.getBoundingClientRect();
      const dx = b.left + b.width / 2 - cx;
      const dy = b.top + b.height / 2 - cy;
      const along = { up: -dy, down: dy, left: -dx, right: dx }[dir];
      const across = dir === 'up' || dir === 'down' ? Math.abs(dx) : Math.abs(dy);
      if (along <= 1) continue;
      const score = along + across * 2;
      if (score < bestScore) { bestScore = score; best = el; }
    }
    if (best) focusEl(best);
    else bump(cur);
  }

  function activate(el) {
    if (!el || el.disabled || typeof el._select !== 'function') return;
    pressFx(el);
    el._select();
  }

  /* ---------------------------------------------------------------------
     Actions: lights, switches (and fans / scenes / scripts if enabled)
     --------------------------------------------------------------------- */
  async function toggleEntity(id) {
    const d = domainOf(id);
    const s = state.entities.get(id);
    if (d === 'light' && viaSwitch(id)) {
      const turnOn = !lightOn(id);
      setOptimisticPower(id, turnOn);
      refreshVisible();
      await safely(() => callService(...powerCall(id, turnOn)));
      schedulePoll(700);
      return;
    }
    if (isOffline(s) && s) { toast('Device offline', true); return; }

    if (d === 'scene' || d === 'script') {
      await safely(() => callService(d, 'turn_on', { entity_id: id }));
      toast(`${displayName(id, state.room?.name)} ✓`);
      return;
    }
    if (s) { s.state = s.state === 'on' ? 'off' : 'on'; refreshVisible(); } // optimistic
    await safely(() => callService(d, 'toggle', { entity_id: id }));
    schedulePoll(700);
  }

  async function pressButton(id) {
    const s = state.entities.get(id);
    if (!s || s.state === 'unavailable') { toast('Device offline', true); return; }
    const res = await safely(() => callService(domainOf(id), 'press', { entity_id: id }));
    if (res !== null) toast(`${displayName(id, state.room?.group ? '' : state.room?.name)} ✓`);
    schedulePoll(900);
  }

  // The "All Lights" tile in a room: any light on → turn all off, otherwise turn all on.
  const roomLights = () => (state.room?.entities || []).filter((id) =>
    domainOf(id) === 'light' && (!isOffline(state.entities.get(id)) || viaSwitch(id)));

  function roomLightsStatus() {
    const lights = roomLights();
    const on = lights.filter(lightOn).length;
    return { text: on ? `${on} of ${lights.length} on` : 'All off', on: on > 0 };
  }

  async function toggleRoomLights() {
    const lights = roomLights();
    if (!lights.length) { toast('Lights offline', true); return; }
    const turnOn = !lights.some(lightOn);
    const groups = new Map(); // "domain.service" -> entity ids (wall-switch lights go to their switch)
    for (const id of lights) {
      const [dom, svc, data] = powerCall(id, turnOn);
      const k = `${dom}.${svc}`;
      groups.set(k, [...(groups.get(k) || []), data.entity_id]);
    }
    for (const id of lights) setOptimisticPower(id, turnOn);
    refreshVisible();
    await Promise.all([...groups].map(([k, ids]) => {
      const [dom, svc] = k.split('.');
      return safely(() => callService(dom, svc, { entity_id: ids }));
    }));
    schedulePoll(700);
  }

  /* ---------------------------------------------------------------------
     Covers (garage doors) use the adjust screen: - / + and a position slider (see below)
     --------------------------------------------------------------------- */
  const COVER_POSITION = 4; // HA cover supported_features bits
  const COVER_STOP = 8;
  let coverBusy = false;

  async function moveCover(svc) {
    const det = state.detail;
    if (!det || coverBusy) return;
    coverBusy = true;
    try {
      await safely(() => callService('cover', svc, { entity_id: det.id }));
    } finally {
      coverBusy = false;
    }
    schedulePoll(700);
  }

  async function detailStop() {
    const det = state.detail;
    if (!det) return;
    await safely(() => callService('cover', 'stop_cover', { entity_id: det.id }));
    schedulePoll(500);
  }

  /* ---------------------------------------------------------------------
     Detail / adjust mode: ◀ ▶ change brightness or target temperature
     (climate also gets a Mode button and a Fan button)
     --------------------------------------------------------------------- */
  const climateModes = (a) => (a.hvac_modes || []).filter((m) => m !== 'off');

  function detailModel(id) {
    const s = state.entities.get(id);
    const kind = domainOf(id) === 'climate' ? 'climate' : domainOf(id) === 'cover' ? 'cover' : 'light';
    if (kind === 'light' && viaSwitch(id) && state.entities.get(viaSwitch(id))?.state === 'off') {
      return {
        kind, on: false, viaOff: true, value: 0,
        min: CONFIG.brightnessStep, max: 100, meterMin: 0, meterMax: 100,
        step: CONFIG.brightnessStep, unit: '%', caption: 'Off · + to turn on', modes: [], fanModes: [],
      };
    }
    if (isOffline(s)) {
      return {
        kind, unavailable: true, on: false, value: 0, min: 0, max: 100, meterMin: 0, meterMax: 100,
        step: 1, unit: '', caption: 'Offline', modes: [], fanModes: [],
      };
    }
    const a = s.attributes || {};
    if (kind === 'light') {
      const on = lightOn(id);
      const value = on && a.brightness != null ? Math.round(a.brightness / 2.55) : on ? 100 : 0;
      return {
        kind, on, value,
        min: CONFIG.brightnessStep, max: 100, meterMin: 0, meterMax: 100,
        step: CONFIG.brightnessStep, unit: '%',
        caption: on ? 'Brightness · − + adjust' : 'Off · + to turn on',
        modes: [], fanModes: [],
      };
    }
    if (kind === 'cover') {
      const pos = a.current_position;
      const hasPos = pos != null || !!((a.supported_features ?? 0) & COVER_POSITION);
      const status = { open: 'Open', closed: 'Closed', opening: 'Opening', closing: 'Closing' }[s.state] || cap(s.state);
      return {
        kind, on: s.state !== 'closed', hasPos, status,
        canStop: !!((a.supported_features ?? 0) & COVER_STOP),
        value: pos ?? (s.state === 'closed' ? 0 : 100),
        min: 0, max: 100, meterMin: 0, meterMax: 100, step: CONFIG.coverStep, unit: '%',
        caption: `Status: ${status}`, modes: [], fanModes: [],
      };
    }
    const F = CONFIG.tempUnit === 'F';
    const range = a.temperature == null && a.target_temp_low != null && a.target_temp_high != null;
    const span = range ? a.target_temp_high - a.target_temp_low : 0;
    const min = a.min_temp ?? (F ? 45 : 7);
    const max = a.max_temp ?? (F ? 95 : 35);
    return {
      kind,
      on: s.state !== 'off',
      range, span,
      value: range ? a.target_temp_low : (a.temperature ?? a.current_temperature ?? min),
      min, max, meterMin: min, meterMax: max - span,
      step: a.target_temp_step ?? (F ? 1 : 0.5),
      oneDec: !isHallwayThermostat(id),
      unit: isHallwayThermostat(id) ? '°' : '°F',
      caption: `Now ${isHallwayThermostat(id) ? fmtNum(a.current_temperature) + '°' : fmt1(a.current_temperature) + '°F'} · ${a.hvac_action || HVAC_LABEL[s.state] || s.state}`,
      mode: s.state,
      modes: climateModes(a),
      fanModes: a.fan_modes || [],
      fan: a.fan_mode,
    };
  }

  function openDetail(id, title) {
    state.detail = { id, title, model: null, value: null, lockUntil: 0, timer: null };
    renderDetail(true);
    openView('detail', title || displayName(id, state.room?.group ? '' : state.room?.name));
  }

  // Polls refresh the readout, except just after local input (so it doesn't jump back).
  function renderDetail(force = false) {
    const det = state.detail;
    if (!det) return;
    det.model = detailModel(det.id);
    if (force || performance.now() > det.lockUntil) det.value = det.model.value;
    paintDetail();
  }

  function paintDetail() {
    const { model: m, value } = state.detail;
    const off = !m.on && m.kind === 'light';
    const d = dom.detail;
    d.root.dataset.kind = FLOOD_IDS.has(state.detail.id) ? 'flood' : m.kind;
    const coverWord = m.kind === 'cover' && !m.hasPos;
    d.value.textContent = m.unavailable ? '--' : off ? 'Off' : coverWord ? m.status
      : m.range ? `${(m.oneDec ? fmt1 : fmtNum)(value)}–${(m.oneDec ? fmt1 : fmtNum)(value + m.span)}` : (m.oneDec ? fmt1 : fmtNum)(value);
    d.unit.textContent = off || m.unavailable || coverWord ? '' : m.unit;
    d.readout.classList.toggle('is-word', coverWord);
    d.readout.classList.toggle('is-off', !m.on);
    d.readout.classList.toggle('is-range', !!m.range);
    d.caption.textContent = m.caption;

    const denom = m.meterMax - m.meterMin;
    const pct = off || denom <= 0 ? 0 : ((value - m.meterMin) / denom) * 100;
    d.fill.style.width = `${clamp(pct, 0, 100)}%`;
    d.adjust.setAttribute('aria-valuemin', m.min);
    d.adjust.setAttribute('aria-valuemax', m.max);
    d.adjust.setAttribute('aria-valuenow', off ? 0 : value);
    if (m.kind === 'cover') {
      d.powerLabel.textContent = m.status === 'Closed' || m.status === 'Closing' ? 'Open' : 'Close';
    } else {
      d.powerLabel.textContent = m.on ? 'Turn off' : 'Turn on';
    }
    d.power.classList.toggle('is-on', m.on && m.kind !== 'cover');
    d.stop.hidden = !(m.kind === 'cover' && m.canStop && !m.unavailable);

    const climate = m.kind === 'climate' && !m.unavailable;
    d.mode.hidden = !(climate && m.modes.length > 1);
    d.fan.hidden = !(climate && m.fanModes.length > 1);
    d.modeLabel.textContent = `Mode: ${m.mode === 'off' ? '—' : HVAC_LABEL[m.mode] || cap(m.mode)}`;
    d.fanLabel.textContent = `Fan: ${cap(m.fan) || '—'}`;

    // Flood-light layout: "On 75%" status line and Turn Off / Turn On buttons
    d.statusWord.textContent = m.unavailable ? 'Offline' : m.on ? 'On' : 'Off';
    d.statusPct.textContent = m.on && !m.unavailable ? `${fmtNum(value)}%` : '';
    d.statusWord.classList.toggle('is-on', m.on && !m.unavailable);
    d.name.textContent = state.detail.title || '';
  }

  async function floodPower(on) {
    const det = state.detail;
    if (!det) return;
    flushAdjust();
    det.lockUntil = 0;
    const s = state.entities.get(det.id);
    if (!s || isOffline(s)) { toast('Device offline', true); return; }
    s.state = on ? 'on' : 'off'; // optimistic
    refreshVisible();
    // Plain light.turn_on / turn_off work with the MQTT (Zigbee2MQTT) Hue light; turn_on restores its last brightness.
    await safely(() => callService('light', on ? 'turn_on' : 'turn_off', { entity_id: det.id }));
    schedulePoll(700);
  }

  function adjustBy(dir) {
    const det = state.detail;
    if (!det?.model) return;
    const m = det.model;
    if (m.unavailable) { toast('Device offline', true); return; }

    if (m.kind === 'cover' && !m.hasPos) { // no position support: + opens, - closes
      moveCover(dir > 0 ? 'open_cover' : 'close_cover');
      return;
    }

    let v;
    if (m.kind === 'light') {
      if (!m.on && dir < 0) { bump(dom.detail.adjust); return; }
      const base = m.on ? det.value : 0;
      v = clamp(Math.round(base / m.step) * m.step + dir * m.step, m.min, m.max);
    } else if (m.kind === 'cover') {
      v = clamp(Math.round(det.value / m.step) * m.step + dir * m.step, 0, 100);
    } else {
      v = clamp(Math.round((det.value + dir * m.step) / m.step) * m.step, m.min, m.max - m.span);
      v = Math.round(v * 10) / 10;
    }
    if (v === det.value && (m.on || m.kind === 'cover')) { bump(dom.detail.adjust); return; }

    det.value = v;
    det.lockUntil = performance.now() + 2500;

    // Optimistic local update so tiles and readout respond instantly.
    const s = state.entities.get(det.id);
    if (s) {
      if (m.kind === 'light') {
        s.state = 'on';
        s.attributes.brightness = Math.round(v * 2.55);
        if (m.viaOff) { det.needSwitchOn = true; setOptimisticPower(det.id, true); }
      }
      else if (m.kind === 'cover') s.attributes.current_position = v;
      else if (m.range) { s.attributes.target_temp_low = v; s.attributes.target_temp_high = Math.round((v + m.span) * 10) / 10; }
      else s.attributes.temperature = v;
    }
    refreshVisible();

    clearTimeout(det.timer);
    det.timer = setTimeout(sendAdjust, CONFIG.adjustSendDelay);
  }

  function sendAdjust() {
    const det = state.detail;
    if (!det) return;
    clearTimeout(det.timer);
    det.timer = null;
    const { id, value } = det;
    const m = det.model;
    const needOn = det.needSwitchOn;
    det.needSwitchOn = false;
    safely(async () => {
      if (m.kind === 'cover') return callService('cover', 'set_cover_position', { entity_id: id, position: value });
      if (m.kind === 'light') {
        const via = needOn && viaSwitch(id);
        if (via) { // power the light via its wall switch first, then give it a moment to come online
          await callService(domainOf(via), 'turn_on', { entity_id: via });
          await new Promise((r) => setTimeout(r, 1500));
        }
        return callService('light', 'turn_on', { entity_id: id, brightness_pct: value });
      }
      if (m.range) {
        return callService('climate', 'set_temperature', {
          entity_id: id, target_temp_low: value, target_temp_high: Math.round((value + m.span) * 10) / 10,
        });
      }
      return callService('climate', 'set_temperature', { entity_id: id, temperature: value });
    }).then(() => schedulePoll(800));
  }

  function flushAdjust() {
    if (state.detail?.timer) sendAdjust();
  }

  async function detailPower() {
    const det = state.detail;
    if (!det?.model || det.model.unavailable) return;
    flushAdjust();
    const { id, model: m } = det;
    const s = state.entities.get(id);
    det.lockUntil = 0;

    if (m.kind === 'cover') {
      const opening = m.status === 'Closed' || m.status === 'Closing';
      if (s) s.state = opening ? 'opening' : 'closing'; // optimistic
      refreshVisible();
      await safely(() => callService('cover', opening ? 'open_cover' : 'close_cover', { entity_id: id }));
      schedulePoll(800);
      return;
    }

    if (m.kind === 'light') {
      setOptimisticPower(id, !m.on);
      refreshVisible();
      await safely(() => callService(...powerCall(id, !m.on)));
    } else {
      if (s) s.state = m.on ? 'off' : climateModes(s.attributes || {})[0] || 'heat';
      refreshVisible();
      await safely(() => callService('climate', m.on ? 'turn_off' : 'turn_on', { entity_id: id }));
    }
    schedulePoll(700);
  }

  // Cycle heat → cool → auto … (whatever the thermostat supports).
  async function detailMode() {
    const det = state.detail;
    const s = det && state.entities.get(det.id);
    if (!s || isOffline(s)) return;
    const modes = climateModes(s.attributes || {});
    if (modes.length < 2) return;
    flushAdjust();
    const next = modes[(modes.indexOf(s.state) + 1) % modes.length]; // from "off" this picks the first mode
    det.lockUntil = 0;
    s.state = next;
    refreshVisible();
    await safely(() => callService('climate', 'set_hvac_mode', { entity_id: det.id, hvac_mode: next }));
    schedulePoll(900);
  }

  async function detailFan() {
    const det = state.detail;
    const s = det && state.entities.get(det.id);
    if (!s || isOffline(s)) return;
    const modes = s.attributes?.fan_modes || [];
    if (modes.length < 2) return;
    const next = modes[(modes.indexOf(s.attributes.fan_mode) + 1) % modes.length];
    s.attributes.fan_mode = next;
    refreshVisible();
    await safely(() => callService('climate', 'set_fan_mode', { entity_id: det.id, fan_mode: next }));
    schedulePoll(900);
  }

  /* ---------------------------------------------------------------------
     Alarmo / alarm panel: status, arm home / away / night, disarm.
     If the panel has a code (code_format set), a numeric keypad is shown.
     --------------------------------------------------------------------- */
  function openAlarm(id, from) {
    state.alarm = { id, from };
    renderAlarm();
    openView('alarm', displayName(id));
  }

  function renderAlarm() {
    if (!state.alarm) return;
    const s = state.entities.get(state.alarm.id);
    const info = alarmInfo(s);
    const a = s?.attributes || {};
    const d = dom.alarm;

    d.root.dataset.tone = info.tone;
    d.state.textContent = info.label;

    const bits = [];
    if (a.changed_by) bits.push(`By ${a.changed_by}`);
    const open = a.open_sensors && typeof a.open_sensors === 'object' ? Object.keys(a.open_sensors).length : 0;
    if (open) bits.push(`${open} open sensor${open > 1 ? 's' : ''}`);
    const bypassed = Array.isArray(a.bypassed_sensors) ? a.bypassed_sensors.length : 0;
    if (bypassed) bits.push(`${bypassed} bypassed`);
    if (a.code_format) bits.push('Code required');
    d.caption.textContent = bits.join(' · ');

    // Disarmed: offer the arm modes the panel supports. Anything else: offer Disarm.
    const disarmed = s?.state === 'disarmed';
    const features = a.supported_features;
    for (const btn of d.buttons) {
      const act = btn.dataset.alarm;
      let show;
      if (info.tone === 'na') show = false;
      else if (act === 'disarm') show = !disarmed;
      else show = disarmed && (features == null || (features & ALARM_FEATURE[act]));
      btn.hidden = !show;
    }

    if (state.view === 'alarm' && !focusables().includes(document.activeElement)) {
      focusEl(firstFocusable('alarm'));
    }
  }

  function alarmNeedsCode(s, action) {
    const a = s?.attributes || {};
    if (!a.code_format) return false;
    return action === 'disarm' ? true : a.code_arm_required !== false;
  }

  function alarmPress(action) {
    const s = state.entities.get(state.alarm?.id);
    if (isOffline(s)) { toast('Alarm offline', true); return; }
    if (alarmNeedsCode(s, action)) { openCode(action); return; }
    sendAlarm(action, null);
  }

  async function sendAlarm(action, code) {
    const data = { entity_id: state.alarm.id };
    if (code) data.code = code;
    const res = await safely(() => callService('alarm_control_panel', ALARM_SERVICE[action], data));
    if (res !== null) {
      toast(`Alarm: ${ALARM_VERB[action]} sent ✓`);
      schedulePoll(600);
    }
    return res;
  }

  function openCode(action) {
    state.codeFor = { action };
    state.code = '';
    dom.code.caption.textContent = `Code to ${ALARM_VERB[action]}`;
    paintCode();
    openView('code', 'Enter code');
    const s = state.entities.get(state.alarm.id);
    if (s?.attributes?.code_format === 'text') toast('This panel uses a text code; keypad is numeric', true);
  }

  function paintCode() {
    dom.code.display.textContent = state.code ? '●'.repeat(state.code.length) : '– – – –';
    dom.code.display.classList.toggle('is-empty', !state.code);
  }

  function codeKey(k) {
    if (k === 'ok') { submitCode(); return; }
    if (k === 'clear') state.code = state.code.slice(0, -1);
    else if (state.code.length < CONFIG.maxCodeLength) state.code += k;
    paintCode();
  }

  async function submitCode() {
    if (!state.code) { bump(dom.code.display); return; }
    const { action } = state.codeFor;
    const code = state.code;
    state.code = '';
    paintCode();
    const res = await sendAlarm(action, code);
    if (res !== null) openView('alarm', displayName(state.alarm.id)); // wrong code: stay here and retry
  }

  /* ---------------------------------------------------------------------
     Device Location: which room a tracked device (ESPresence iBeacon) is in
     --------------------------------------------------------------------- */
  function resolveDevice(dev) {
    if (dev.entity && state.entities.has(dev.entity)) return dev.entity;
    const rank = (id) => { const i = ['sensor', 'device_tracker'].indexOf(domainOf(id)); return i < 0 ? 2 : i; };
    return [...state.entities.keys()]
      .filter((id) => dev.match.test(entText(id)) && !DEVICE_SKIP.test(entText(id)))
      .sort((x, y) => rank(x) - rank(y) || x.length - y.length)[0] || null;
  }

  const titleCase = (s) => String(s).replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

  function deviceRoom(dev) {
    const s = state.entities.get(resolveDevice(dev));
    if (!s) return { text: 'Not found', away: true };
    if (s.state === 'unavailable' || s.state === 'unknown') return { text: 'Unknown', away: true };
    let v = s.state;
    if (domainOf(s.entity_id) === 'device_tracker') v = s.attributes?.room || s.attributes?.location || s.state;
    if (v === 'not_home') return { text: 'Away', away: true };
    if (v === 'home') return { text: 'Home', away: false };
    return { text: titleCase(v), away: false };
  }

  function openWhere(dev, key) {
    openInfo({ name: dev.name, icon: dev.icon, key, text: () => deviceRoom(dev) });
  }

  // A read-only window: an icon, a name, and a big value underneath (device room, sensor temperature…).
  function openInfo(info) {
    state.where = info;
    paintWhere();
    openView('where', info.name);
  }

  function paintWhere() {
    const w = state.where;
    if (!w) return;
    const r = w.text();
    dom.where.icon.querySelector('use').setAttribute('href', `#i-${w.icon}`);
    dom.where.device.textContent = w.name;
    dom.where.room.textContent = r.text;
    dom.where.room.classList.toggle('is-away', !!r.away);
  }

  /* ---------------------------------------------------------------------
     Toggle window: a status (On / Off) and an On / Off switch for one entity
     --------------------------------------------------------------------- */
  function openToggle(id, title) {
    state.toggle = { id, title };
    paintToggle();
    openView('toggle', title);
  }

  function paintToggle() {
    if (!state.toggle) return;
    const s = state.entities.get(state.toggle.id);
    const offline = isOffline(s);
    const on = s?.state === 'on';
    dom.toggle.title.textContent = state.toggle.title || '';
    dom.toggle.status.textContent = offline ? 'Offline' : on ? 'On' : 'Off';
    dom.toggle.status.classList.toggle('is-on', on && !offline);
    dom.toggle.sw.classList.toggle('is-on', on && !offline);
    dom.toggle.sw.setAttribute('aria-checked', String(on && !offline));
  }

  async function setToggle(on) {
    const id = state.toggle?.id;
    const s = state.entities.get(id);
    if (!s || isOffline(s)) { toast('Device offline', true); return; }
    if ((s.state === 'on') === on) { bump(dom.toggle.sw); return; }
    s.state = on ? 'on' : 'off'; // optimistic
    refreshVisible();
    await safely(() => callService(domainOf(id), on ? 'turn_on' : 'turn_off', { entity_id: id }));
    schedulePoll(600);
  }

  /* ---------------------------------------------------------------------
     Samsung TV
     --------------------------------------------------------------------- */
  const tvBusy = new Set();
  async function runTv(name) {
    const action = TV_ACTIONS[name];
    if (!action || tvBusy.has(name)) return; // drop repeats while a call is in flight
    const { player, remote } = state.tv;
    tvBusy.add(name);
    try {
      await safely(async () => {
        if (action.svc && player) {
          if (action.svc === 'mute') {
            const muted = !!state.entities.get(player)?.attributes?.is_volume_muted;
            return callService('media_player', 'volume_mute', { entity_id: player, is_volume_muted: !muted });
          }
          return callService(action.svc[0], action.svc[1], { entity_id: player });
        }
        if (action.key && remote) {
          return callService('remote', 'send_command', { entity_id: remote, command: action.key });
        }
        throw new Error(remote ? 'No TV media player found' : 'No TV remote entity found');
      });
    } finally {
      tvBusy.delete(name);
    }
    schedulePoll(500);
  }

  async function safely(fn) {
    try {
      return await fn();
    } catch (err) {
      console.error(err);
      toast(friendlyError(err), true);
      schedulePoll(300);
      return null;
    }
  }

  function friendlyError(err) {
    if (err?.status === 401) return APP_KEY ? 'App key is wrong' : 'Open with ?key=… to connect';
    if (err?.status === 403) {
      // Old proxy builds only say "Not allowed"; current ones say exactly what was blocked.
      return err.message === 'Not allowed' ? 'Proxy is out of date: redeploy api/ha.js' : err.message;
    }
    if (err instanceof TypeError) return 'Can’t reach Home Assistant';
    return err?.message || 'Something went wrong';
  }

  /* ---------------------------------------------------------------------
     Polling & status
     --------------------------------------------------------------------- */
  let polling = false;
  let pollTimer = null;

  async function poll() {
    if (polling || document.hidden) return;
    polling = true;
    try {
      await fetchStates();
      state.lastError = '';
      if (!state.areas.length) {
        state.areas = await fetchAreas();
        detectTv();
        renderHome();
        if (state.view === 'home') focusEl(firstFocusable('home'));
      }
      refreshVisible();
      setStatus(DEMO ? 'demo' : 'online');
    } catch (err) {
      console.error(err);
      setStatus('offline');
    } finally {
      polling = false;
    }
  }

  function schedulePoll(ms) {
    clearTimeout(pollTimer);
    pollTimer = setTimeout(poll, ms);
  }

  function setStatus(mode) {
    const label = { online: 'Online', offline: 'Offline', demo: 'Demo', connecting: 'Linking' }[mode];
    dom.dot.dataset.status = mode;
    dom.statusText.textContent = label;
  }

  /* ---------------------------------------------------------------------
     Feedback
     --------------------------------------------------------------------- */
  function pressFx(el) {
    el.classList.remove('is-pressed');
    void el.offsetWidth;
    el.classList.add('is-pressed');
    setTimeout(() => el.classList.remove('is-pressed'), 150);
  }

  function bump(el) {
    if (!el?.classList) return;
    el.classList.remove('is-bump');
    void el.offsetWidth;
    el.classList.add('is-bump');
  }

  let toastTimer = null;
  function toast(msg, isError = false) {
    dom.toast.textContent = msg;
    dom.toast.classList.toggle('is-error', isError);
    dom.toast.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => dom.toast.classList.remove('is-visible'), 2200);
  }

  function startClock() {
    const tick = () => {
      dom.clock.textContent = new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
    };
    tick();
    setInterval(tick, 10000);
  }

  /* ---------------------------------------------------------------------
     Input: gestures / keys / pointer / wheel
     --------------------------------------------------------------------- */
  function bindInput() {
    const keyMap = new Map();
    for (const [action, keys] of Object.entries(CONFIG.keys)) keys.forEach((k) => keyMap.set(k, action));
    let lastRepeat = 0;

    document.addEventListener('keydown', (e) => {
      // A physical / Bluetooth keyboard can type the alarm code directly.
      if (state.view === 'code' && /^[0-9]$/.test(e.key)) {
        e.preventDefault();
        codeKey(e.key);
        return;
      }

      const action = keyMap.get(e.key);
      if (!action) return;
      e.preventDefault();

      if (action === 'back') { if (!e.repeat) goBack(); return; }

      // Toggle switch: left = Off, right = On
      if ((action === 'left' || action === 'right') && document.activeElement === dom.toggle.sw) {
        setToggle(action === 'right');
        return;
      }

      // Adjust mode: left/right change the value instead of moving focus (key repeat = hold).
      if ((action === 'left' || action === 'right') && document.activeElement === dom.detail.adjust) {
        adjustBy(action === 'right' ? 1 : -1);
        return;
      }

      if (action === 'select') {
        const el = document.activeElement;
        if (!el?.classList?.contains('focusable')) { focusEl(firstFocusable(state.view)); return; }
        if (e.repeat) {
          const now = performance.now();
          if (el.dataset.repeat !== undefined && now - lastRepeat >= CONFIG.repeatRate) {
            lastRepeat = now;
            activate(el);
          }
          return;
        }
        activate(el);
        return;
      }
      move(action);
    });
    // Stop Space from firing a second native click on keyup.
    document.addEventListener('keyup', (e) => { if (e.key === ' ') e.preventDefault(); });

    // Pointer / touch / pinch-click
    document.addEventListener('click', (e) => {
      const el = e.target.closest('.focusable');
      if (el) activate(el);
    });

    // Hold-to-repeat for volume, D-pad and seek
    let holdTimer = null;
    let holdInterval = null;
    const stopHold = () => { clearTimeout(holdTimer); clearInterval(holdInterval); };
    document.addEventListener('pointerdown', (e) => {
      const el = e.target.closest('[data-repeat]');
      if (!el) return;
      stopHold();
      holdTimer = setTimeout(() => {
        holdInterval = setInterval(() => activate(el), CONFIG.repeatRate);
      }, CONFIG.repeatDelay);
    });
    document.addEventListener('pointerup', stopHold);
    document.addEventListener('pointercancel', stopHold);
    window.addEventListener('blur', stopHold);

    // Wheel/scroll → value on the adjust screen, volume on the TV screen
    let wheelAt = 0;
    document.addEventListener('wheel', (e) => {
      if (!CONFIG.wheelVolume || (state.view !== 'tv' && state.view !== 'detail')) return;
      e.preventDefault();
      const now = performance.now();
      if (now - wheelAt < (state.view === 'detail' ? 120 : 180)) return;
      wheelAt = now;
      if (state.view === 'detail') { adjustBy(e.deltaY < 0 ? 1 : -1); return; }
      const name = e.deltaY < 0 ? 'vol_up' : 'vol_down';
      pressFx(document.querySelector(`[data-tv="${name}"]`));
      runTv(name);
    }, { passive: false });

    dom.back._select = goBack;

    // Adjust bar: select confirms and returns; tapping its ends (touch/mouse) steps the value.
    dom.detail.adjust._select = goBack;
    dom.detail.adjust.addEventListener('click', (e) => {
      const r = dom.detail.adjust.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width;
      if (e.detail === 0 || (x > 0.25 && x < 0.75)) return; // keyboard or middle: let it confirm
      e.stopPropagation();
      pressFx(dom.detail.adjust);
      adjustBy(x >= 0.75 ? 1 : -1);
    });
    dom.detail.power._select = detailPower;
    dom.detail.stop._select = detailStop;
    dom.detail.floodOff._select = () => floodPower(false);
    dom.detail.floodOn._select = () => floodPower(true);
    dom.toggle.sw._select = () => setToggle(state.entities.get(state.toggle?.id)?.state !== 'on');
    dom.detail.mode._select = detailMode;
    dom.detail.fan._select = detailFan;
  }

  function bindRemote() {
    for (const btn of document.querySelectorAll('[data-tv]')) {
      const name = btn.dataset.tv;
      btn._select = () => runTv(name);
    }
  }

  function bindAlarm() {
    for (const btn of dom.alarm.buttons) {
      const act = btn.dataset.alarm;
      btn._select = () => alarmPress(act);
    }
    for (const btn of document.querySelectorAll('[data-code]')) {
      const k = btn.dataset.code;
      btn._select = () => codeKey(k);
    }
  }

  /* ---------------------------------------------------------------------
     Demo mode (no env.js) — mock data for designing in a desktop browser.
     Demo alarm code: 1234
     --------------------------------------------------------------------- */
  const demo = (() => {
    const DEMO_CODE = '1234';
    const AREAS = [
      { id: 'bathroom', name: 'Bathroom', entities: ['light.bathroom_light', 'light.bathroom_anthom_rf_ir', 'switch.bathroom_motion_sensor_led_indication', 'binary_sensor.bathroom_motion_sensor_occupancy', 'button.bathroom_motion_sensor_identity', 'sensor.bathroom_motion_sensor_temperature'] },
      { id: 'bedroom', name: 'Bedroom', entities: ['light.bedroom_light', 'light.bedroom_human_presence', 'switch.bedroom_echo_show_power', 'button.xenoassist_bedroom_mute', 'button.xenoassist_bedroom_refresh', 'switch.bedroom_fan'] },
      { id: 'bedroom1', name: 'Bedroom1', entities: ['light.bedroom1_light'] },
      { id: 'computer_room', name: 'Computer Room', entities: ['light.computer_room_light', 'switch.computer_room_light_override', 'light.computer_room_anthom_rf_ir'] },
      { id: 'front_yard', name: 'Front Yard', entities: ['switch.front_yard_flood_lamp', 'light.front_yard_porch'] },
      { id: 'garage', name: 'Garage', entities: ['cover.ratgdov2_5i_f9ed18_door', 'light.ratgdov2_5i_f9ed18_light', 'light.ratgdov2_5i_f9ed18_dry_contact_light', 'switch.garage_freezer'] },
      { id: 'hallway', name: 'Hallway', entities: ['climate.hallway_thermostat', 'light.hallway_light', 'alarm_control_panel.alarmo', 'light.hallway_porch'] },
      { id: 'kitchen', name: 'Kitchen', entities: ['light.kitchen_light', 'light.kitchen_spots', 'switch.kitchen_coffee_machine'] },
      { id: 'laundry', name: 'Laundry Room', entities: ['light.laundry_room_light'] },
      { id: 'living_room', name: 'Living Room', entities: ['light.living_room_front_right', 'light.living_room_back_right', 'light.living_room_front_left', 'light.living_room_back_left', 'switch.living_room_echo_show_power', 'button.xenoassist_living_room_mute', 'button.xenoassist_living_room_refresh'] },
      { id: 'wall_switch', name: 'Wall Switch - Living room', entities: ['light.wall_switch_living_room_main', 'switch.wall_switch_living_room_fan', 'switch.wall_switch_living_room_back_right'] },
      { id: 'lr1', name: 'LIVING-ROOM1', entities: ['light.lr1_node_light'] },
      { id: 'lr2', name: 'LIVING-ROOM2', entities: ['light.lr2_node_light'] },
      { id: 'br2', name: 'Bedroom2', entities: ['light.br2_node_light'] },
      { id: 'backyard', name: 'Back Yard', entities: ['light.back_yard_light'] },
      { id: 'zone4', name: 'Back Yard - Zone 4', entities: ['switch.back_yard_zone_4'] },
    ];
    const NAMES = {
      'cover.ratgdov2_5i_f9ed18_door': 'ratgdov2.5i f9ed18 Door',
      'light.ratgdov2_5i_f9ed18_light': 'ratgdov2.5i f9ed18 Light',
      'light.ratgdov2_5i_f9ed18_dry_contact_light': 'ratgdov2.5i f9ed18 Dry Contact Light',
    };
    const title = (id) => NAMES[id] || id.split('.')[1].split('_').map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
    const db = new Map();
    const ONOFF_ONLY = ['light.hallway_porch'];

    AREAS.flatMap((a) => a.entities).forEach((id, i) => {
      const d = domainOf(id);
      const attributes = { friendly_name: title(id) };
      let st;
      if (d === 'climate') {
        const multi = id === 'climate.hallway_thermostat';
        st = multi ? 'heat_cool' : 'heat';
        Object.assign(attributes, {
          current_temperature: 67, min_temp: 45, max_temp: 85, target_temp_step: 1,
          hvac_modes: multi ? ['off', 'heat', 'cool', 'heat_cool'] : ['off', 'heat'],
          hvac_action: multi ? 'idle' : 'heating',
        });
        if (multi) {
          Object.assign(attributes, {
            temperature: null, target_temp_low: 66, target_temp_high: 72,
            fan_modes: ['auto', 'low', 'high'], fan_mode: 'auto',
          });
        } else {
          attributes.temperature = 68;
        }
      } else if (d === 'cover') {
        st = 'closed';
        Object.assign(attributes, { device_class: 'garage', supported_features: 15, current_position: 0 });
      } else if (d === 'alarm_control_panel') {
        st = 'disarmed';
        Object.assign(attributes, {
          friendly_name: 'Alarmo', code_format: 'number', code_arm_required: false,
          supported_features: 7, changed_by: 'Scooter', open_sensors: null,
        });
      } else if (d === 'button') {
        st = 'unknown';
      } else if (d === 'binary_sensor') {
        st = 'off';
        attributes.device_class = 'occupancy';
      } else {
        const on = TOGGLEABLE.includes(d) && i % 3 === 0;
        st = on ? 'on' : 'off';
        if (d === 'light') {
          const dimmable = !ONOFF_ONLY.includes(id);
          attributes.supported_color_modes = dimmable ? ['brightness'] : ['onoff'];
          if (on && dimmable) attributes.brightness = 204;
        }
      }
      db.set(id, { entity_id: id, state: st, attributes });
    });
    const beacons = {
      'ccd7f9a0_be2d_42f0_9511_418120a2a97a': 'living_room',
      '6f1a750b_3955_4933_8e6a_812be09412ac': 'bedroom',
      '6355ab20_626c_40e6_9ade_a1bc4bd77ade': 'not_home',
    };
    for (const [u, room] of Object.entries(beacons)) {
      const id = `sensor.ibeacon_${u}_100_40004`;
      db.set(id, { entity_id: id, state: room, attributes: { friendly_name: `iBeacon:${u.replace(/_/g, '-')}-100-40004` } });
      const dist = `sensor.ibeacon_${u}_100_40004_distance`;
      db.set(dist, { entity_id: dist, state: '2.4', attributes: { friendly_name: `iBeacon:${u}-distance`, unit_of_measurement: 'm' } });
    }
    const put = (id, st, attributes) => db.set(id, { entity_id: id, state: st, attributes });
    put('switch.computer_room_light_switch_switch_2', 'off', { friendly_name: 'Computer Room Light Switch' });
    put('input_boolean.computer_room_light_automation_override', 'on', { friendly_name: 'Computer Room Light Automation Override' });
    put('light.0x001788010cc19bf1', 'on', { friendly_name: '0x001788010cc19bf1', brightness: 191, supported_color_modes: ['color_temp', 'xy'] });
    put('sensor.garage_temperature_sensor_temperature', '21.3', { friendly_name: 'Garage Temperature Sensor Temperature', unit_of_measurement: '°C', device_class: 'temperature' });
    put('sensor.bathroom_motion_sensor_temperature', '22.5', { friendly_name: 'Bathroom Motion Sensor Temperature', unit_of_measurement: '°C', device_class: 'temperature' });
    put('sensor.living_room_temperature', '71.96', { friendly_name: 'Living Room Temperature', unit_of_measurement: '°F', device_class: 'temperature' });
    db.set('media_player.samsung_tv', {
      entity_id: 'media_player.samsung_tv', state: 'on',
      attributes: { friendly_name: 'Samsung TV', volume_level: 0.18, is_volume_muted: false },
    });
    db.set('remote.samsung_tv', { entity_id: 'remote.samsung_tv', state: 'on', attributes: { friendly_name: 'Samsung TV' } });

    function service(domain, svc, data = {}) {
      let error = null;
      for (const id of [].concat(data.entity_id || [])) {
        const s = db.get(id);
        if (!s) continue;
        const a = s.attributes;
        if (domain === 'media_player') {
          if (svc === 'toggle') s.state = s.state === 'on' ? 'off' : 'on';
          if (svc === 'volume_up') a.volume_level = Math.min(1, +(a.volume_level + 0.02).toFixed(2));
          if (svc === 'volume_down') a.volume_level = Math.max(0, +(a.volume_level - 0.02).toFixed(2));
          if (svc === 'volume_mute') a.is_volume_muted = data.is_volume_muted;
        } else if (domain === 'remote') {
          toast(`TV ← ${data.command}`);
        } else if (domain === 'button' || domain === 'input_button') {
          toast(`Pressed ${title(id)}`);
        } else if (domain === 'cover') {
          const go = (target) => {
            s.state = target > (a.current_position ?? 0) ? 'opening' : 'closing';
            setTimeout(() => { a.current_position = target; s.state = target === 0 ? 'closed' : 'open'; }, 2500);
          };
          if (svc === 'open_cover') go(100);
          if (svc === 'close_cover') go(0);
          if (svc === 'set_cover_position') go(data.position);
        } else if (domain === 'alarm_control_panel') {
          if (svc === 'alarm_disarm') {
            if (a.code_format && data.code !== DEMO_CODE) error = new Error('Invalid alarm code provided');
            else s.state = 'disarmed';
          } else {
            const target = svc.replace('alarm_', '').replace('arm_', 'armed_');
            s.state = 'arming';
            setTimeout(() => { s.state = target; }, 2000);
          }
        } else if (domain === 'climate') {
          if (svc === 'set_temperature') {
            if (data.temperature != null) a.temperature = data.temperature;
            if (data.target_temp_low != null) { a.target_temp_low = data.target_temp_low; a.target_temp_high = data.target_temp_high; }
          }
          if (svc === 'set_hvac_mode') {
            s.state = data.hvac_mode;
            a.hvac_action = data.hvac_mode === 'cool' ? 'cooling' : data.hvac_mode === 'heat' ? 'heating' : 'idle';
            if (data.hvac_mode === 'heat_cool') a.temperature = null;
            else if (a.temperature == null) a.temperature = 68;
          }
          if (svc === 'set_fan_mode') a.fan_mode = data.fan_mode;
          if (svc === 'turn_on') { s.state = (a.hvac_modes || []).find((x) => x !== 'off') || 'heat'; a.hvac_action = 'heating'; }
          if (svc === 'turn_off') { s.state = 'off'; a.hvac_action = 'off'; }
        } else {
          const dimmable = domainOf(id) === 'light' && !ONOFF_ONLY.includes(id);
          if (svc === 'toggle') s.state = s.state === 'on' ? 'off' : 'on';
          if (svc === 'turn_on') s.state = 'on';
          if (svc === 'turn_off') s.state = 'off';
          if (dimmable) {
            if (data.brightness_pct != null) a.brightness = Math.round(data.brightness_pct * 2.55);
            else if (s.state === 'on' && a.brightness == null) a.brightness = 204;
            if (s.state === 'off') delete a.brightness;
          }
        }
      }
      return new Promise((resolve, reject) => setTimeout(() => (error ? reject(error) : resolve([])), 120));
    }

    return {
      areas: () => structuredClone(AREAS),
      states: () => structuredClone([...db.values()]),
      service,
    };
  })();

  /* ---------------------------------------------------------------------
     Boot
     --------------------------------------------------------------------- */
  async function init() {
    startClock();
    bindInput();
    bindRemote();
    bindAlarm();
    setStatus(DEMO ? 'demo' : 'connecting');

    try {
      await fetchStates();
      state.areas = await fetchAreas();
      detectTv();
      setStatus(DEMO ? 'demo' : 'online');
    } catch (err) {
      console.error(err);
      state.lastError = friendlyError(err);
      setStatus('offline');
      toast(state.lastError, true);
    }

    renderHome();
    openView('home');
    setInterval(poll, CONFIG.pollMs);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });
    if (DEMO) toast('Demo mode — alarm code 1234');
  }

  init();
})();
