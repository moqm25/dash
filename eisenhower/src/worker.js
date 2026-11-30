import { getLiveData } from './tracker.js';

// The build replaces this object with the public/ directory. The source remains
// directly importable by the dev server and request-handler tests.
const STATIC_ASSETS = /*__EMBEDDED_ASSETS__*/ {};
const LIVE_TTL = 15_000;
const FAILURE_TTL = 5_000;
const SOURCE_MAX_AGE = 120_000;

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' https: data: blob:; connect-src 'self' https://tracker.dashbus.com; base-uri 'self'; form-action 'self'; object-src 'none'",
};

function jsonResponse(value, status = 200, extra = {}, head = false) {
  return new Response(head ? null : JSON.stringify(value), {
    status,
    headers: {
      ...SECURITY_HEADERS,
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extra,
    },
  });
}

function decodeAsset(asset) {
  if (asset.encoding !== 'base64') return asset.body;
  const decoded = atob(asset.body);
  const bytes = new Uint8Array(decoded.length);
  for (let index = 0; index < decoded.length; index++) bytes[index] = decoded.charCodeAt(index);
  return bytes;
}

/** Shared by the deployed Worker, local dev server, and integration tests. */
export function createRequestHandler({ assets = STATIC_ASSETS, getAsset, fetchLiveData = getLiveData, now = Date.now } = {}) {
  const cache = new Map();
  const pending = new Map();

  async function live(direction) {
    const current = now();
    const cached = cache.get(direction);
    const ttl = cached?.data.status === 'live' ? LIVE_TTL : FAILURE_TTL;
    const sourceFresh = cached?.data.status !== 'live' || (
      Number.isFinite(cached.data.sourceTime) &&
      current - cached.data.sourceTime < SOURCE_MAX_AGE &&
      cached.data.sourceTime - current < SOURCE_MAX_AGE
    );
    if (cached && current >= cached.time && current - cached.time < ttl && sourceFresh) {
      return { data: cached.data, cacheState: 'HIT' };
    }
    if (pending.has(direction)) return { data: await pending.get(direction), cacheState: 'SHARED' };
    const request = Promise.resolve().then(() => fetchLiveData(direction, current)).then(data => {
      const receivedAt = now();
      if (data.status === 'live' && (!Number.isFinite(data.sourceTime) || receivedAt - data.sourceTime >= SOURCE_MAX_AGE || data.sourceTime - receivedAt >= SOURCE_MAX_AGE)) {
        data = {
          ...data, status: 'unavailable', arrivals: [], vehicles: [], locationsAvailable: false,
          error: 'DASH Tracker returned stale data. Check the timetable and try again shortly.',
        };
      }
      cache.set(direction, { time: receivedAt, data });
      return data;
    }).finally(() => pending.delete(direction));
    pending.set(direction, request);
    return { data: await request, cacheState: 'MISS' };
  }

  return async function handleRequest(request) {
    const head = request.method === 'HEAD';
    if (request.method !== 'GET' && !head) {
      return jsonResponse({ error: 'Use GET or HEAD.' }, 405, { Allow: 'GET, HEAD' });
    }
    let url;
    let path;
    try {
      url = new URL(request.url);
      path = decodeURIComponent(url.pathname);
    } catch {
      return jsonResponse({ error: 'Invalid URL.' }, 400, {}, head);
    }
    if (path.includes('\0') || path.includes('\\') || path.split('/').includes('..')) {
      return jsonResponse({ error: 'Invalid path.' }, 400, {}, head);
    }
    if (path === '/api/live') {
      const direction = url.searchParams.get('direction') ?? '1';
      if (!['0', '1'].includes(direction) || url.searchParams.getAll('direction').length > 1) {
        return jsonResponse({ error: 'direction must be 0 or 1.' }, 400, {}, head);
      }
      try {
        const result = await live(Number(direction));
        return jsonResponse(result.data, 200, { 'X-Data-Cache': result.cacheState }, head);
      } catch {
        return jsonResponse({
          fetchedAt: now(), sourceTime: null, status: 'unavailable',
          arrivals: [], vehicles: [], alerts: [],
          error: 'DASH Tracker is temporarily unavailable. Please try again shortly.',
        }, 502, {}, head);
      }
    }
    if (path.startsWith('/api/')) return jsonResponse({ error: 'API endpoint not found.' }, 404, {}, head);

    const assetPath = path === '/' ? '/index.html' : path;
    const asset = getAsset ? await getAsset(assetPath) : assets[assetPath];
    if (!asset) return new Response(head ? null : 'Page not found.', {
      status: 404,
      headers: { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
    });
    const headers = {
      ...SECURITY_HEADERS,
      'Content-Type': asset.type || 'application/octet-stream',
      'Cache-Control': 'public, max-age=0, must-revalidate',
      ...(asset.etag ? { ETag: asset.etag } : {}),
    };
    if (asset.etag && request.headers.get('If-None-Match') === asset.etag) return new Response(null, { status: 304, headers });
    return new Response(head ? null : decodeAsset(asset), { headers });
  };
}

const handleRequest = createRequestHandler();
export default { fetch: handleRequest };
