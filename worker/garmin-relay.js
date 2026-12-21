// Cloudflare Worker: relay for the Garmin Connect Personal API, because Garmin does not allow calls
// straight from a browser (CORS). It only passes requests from the app on to Garmin and back.
// Nothing is stored or logged. Each user's own key or token travels in the Authorization header.
// Allowed: the token request (POST) and read requests (GET) to Garmin's *-service paths.
const APP_ORIGINS = ['https://mats-sr.github.io'];
const GARMIN = 'https://personal.connectapi.garmin.com';
const TOKEN = '/personalapitoken-service/personal-api/personal-api-key/token';

export default {
  async fetch(req) {
    const origin = req.headers.get('Origin') || '';
    const ok = APP_ORIGINS.includes(origin) || /^http:\/\/localhost(:\d+)?$/.test(origin);
    const cors = ok ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Allow-Headers': 'Authorization', 'Access-Control-Max-Age': '86400', Vary: 'Origin' } : {};
    if (req.method === 'OPTIONS') return new Response(null, { status: ok ? 204 : 403, headers: cors });
    if (!ok) return new Response('Nur für die Athletic-Performance-App.', { status: 403 });
    const url = new URL(req.url);
    const allowed = req.method === 'POST' ? url.pathname === TOKEN : req.method === 'GET' && /^\/[a-z0-9-]+-service\/[\w\-\/.]*$/i.test(url.pathname);
    if (!allowed) return new Response('Nicht erlaubt.', { status: 405, headers: cors });
    const auth = req.headers.get('Authorization') || '';
    if (!/^(ApiKey|Bearer) \S+$/.test(auth)) return new Response('Kein Schlüssel.', { status: 401, headers: cors });
    const r = await fetch(GARMIN + url.pathname + url.search, { method: req.method, headers: { Authorization: auth, Accept: 'application/json, */*' } });
    const h = new Headers(cors);
    h.set('Content-Type', r.headers.get('Content-Type') || 'application/octet-stream');
    h.set('Cache-Control', 'no-store');
    return new Response(r.body, { status: r.status, headers: h });
  },
};
