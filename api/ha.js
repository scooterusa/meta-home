/* ==========================================================================
   Home Deck - Home Assistant proxy
   Cloudflare Access Service Token support

   Only the services listed in ALLOWED_SERVICES can be called, and every call
   must name explicit entity_ids that belong to the service's own domain.
   Locks, covers other than via cover.*, and anything else are unreachable.
   ========================================================================== */

const crypto = require('crypto');

const ONOFF = ['turn_on', 'turn_off', 'toggle'];

const ALLOWED_SERVICES = {
  light: ONOFF,
  switch: ONOFF,
  fan: ONOFF,
  cover: ['open_cover', 'close_cover', 'stop_cover', 'set_cover_position', 'toggle'],
  input_boolean: ONOFF,
  button: ['press'],
  input_button: ['press'],
  climate: ['turn_on', 'turn_off', 'set_temperature', 'set_hvac_mode', 'set_fan_mode', 'set_preset_mode'],
  alarm_control_panel: [
    'alarm_disarm',
    'alarm_arm_home',
    'alarm_arm_away',
    'alarm_arm_night',
    'alarm_arm_vacation',
    'alarm_arm_custom_bypass',
  ], // no alarm_trigger
  scene: ['turn_on'],
  script: ['turn_on'],
  media_player: [
    'toggle', 'turn_on', 'turn_off',
    'volume_up', 'volume_down', 'volume_mute',
    'media_play_pause', 'media_play', 'media_pause',
  ],
  remote: ['send_command'],
};

// Service data keys that would let a call target something other than the named entities.
const BLOCKED_TARGET_KEYS = ['area_id', 'device_id', 'floor_id', 'label_id', 'target'];

function entityIdsOf(body) {
  const raw = body && body.entity_id;
  if (typeof raw === 'string') return raw.split(',').map((s) => s.trim()).filter(Boolean);
  if (Array.isArray(raw)) return raw.map((s) => String(s).trim()).filter(Boolean);
  return [];
}

// Returns null when the request is allowed, otherwise a short reason it was blocked.
function blockReason(method, path, body) {
  if (path === 'states') return method === 'GET' ? null : 'states is read-only';
  if (path === 'template') return method === 'POST' ? null : 'template needs POST';

  const m = /^services\/([a-z_]+)\/([a-z_]+)$/.exec(path);
  if (method !== 'POST' || !m) return `Blocked: ${method} ${path || '(no path)'}`;

  const [, domain, service] = m;
  if (!(ALLOWED_SERVICES[domain] || []).includes(service)) return `Blocked: ${domain}.${service} is not on the allowlist`;

  const data = body && typeof body === 'object' ? body : {};
  const bad = BLOCKED_TARGET_KEYS.find((k) => k in data);
  if (bad) return `Blocked: "${bad}" targeting is not allowed`;

  const ids = entityIdsOf(data);
  if (!ids.length) return `Blocked: ${domain}.${service} needs an entity_id`;
  const wrong = ids.find((id) => !id.startsWith(`${domain}.`));
  if (wrong) return `Blocked: ${wrong} is not a ${domain} entity`;
  return null;
}

function keyMatches(given, expected) {
  const a = Buffer.from(String(given || ''));
  const b = Buffer.from(String(expected || ''));

  return a.length > 0 &&
    a.length === b.length &&
    crypto.timingSafeEqual(a, b);
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');

  const {
    NABU_CASA_URL,
    HA_TOKEN,
    APP_KEY,
    CF_ACCESS_CLIENT_ID,
    CF_ACCESS_CLIENT_SECRET,
  } = process.env;

  if (!NABU_CASA_URL || !HA_TOKEN || !APP_KEY) {
    return res.status(500).json({
      error: 'Server setup incomplete'
    });
  }

  if (!CF_ACCESS_CLIENT_ID || !CF_ACCESS_CLIENT_SECRET) {
    return res.status(500).json({
      error: 'Cloudflare credentials missing'
    });
  }

  if (!keyMatches(req.headers['x-app-key'], APP_KEY)) {
    return res.status(401).json({
      error: 'App key missing or wrong'
    });
  }

  const path = String(req.query.path || '');

  // Vercel parses JSON bodies, but accept a raw string too.
  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { body = {}; }
  }

  const reason = blockReason(req.method, path, body);
  if (reason) {
    return res.status(403).json({ error: reason });
  }

  try {
    const upstream = await fetch(
      `${NABU_CASA_URL.replace(/\/+$/, '')}/api/${path}`,
      {
        method: req.method,
        headers: {
          Authorization: `Bearer ${HA_TOKEN}`,
          'Content-Type': 'application/json',

          // Cloudflare Zero Trust authentication
          'CF-Access-Client-Id': CF_ACCESS_CLIENT_ID,
          'CF-Access-Client-Secret': CF_ACCESS_CLIENT_SECRET,
        },
        body: req.method === 'POST'
          ? JSON.stringify(body ?? {})
          : undefined,
      }
    );

    const text = await upstream.text();

    if (upstream.status === 403) {
      return res.status(502).json({
        error: 'Cloudflare or Home Assistant refused the request (403)'
      });
    }

    if (upstream.status === 401) {
      return res.status(502).json({
        error: 'Home Assistant rejected the token'
      });
    }

    res.status(upstream.status);

    res.setHeader(
      'Content-Type',
      upstream.headers.get('content-type') || 'application/json'
    );

    return res.send(text);

  } catch (err) {
    return res.status(502).json({
      error: 'Can’t reach Home Assistant'
    });
  }
};
