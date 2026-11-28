
/* ==========================================================================
   Home Deck - Home Assistant proxy
   Cloudflare Access Service Token support
   ========================================================================== */

const crypto = require('crypto');

const SERVICE_DOMAINS = new Set([
  'light', 'switch', 'fan', 'climate', 'scene', 'script',
  'media_player', 'remote', 'homeassistant',
]);

function isAllowed(method, path) {
  if (path === 'states') return method === 'GET';
  if (path === 'template') return method === 'POST';

  const m = /^services\/([a-z_]+)\/([a-z_]+)$/.exec(path);
  return method === 'POST' && !!m && SERVICE_DOMAINS.has(m[1]);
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

  if (!isAllowed(req.method, path)) {
    return res.status(403).json({
      error: 'Not allowed'
    });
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
          ? JSON.stringify(req.body ?? {})
          : undefined,
      }
    );

    const text = await upstream.text();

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
