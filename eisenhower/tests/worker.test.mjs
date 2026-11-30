import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequestHandler } from '../src/worker.js';

const request = (path, options) => new Request(`https://commute.example${path}`, options);
const payload = (direction, now) => ({ status: 'live', sourceTime: now, fetchedAt: now, direction, arrivals: [], vehicles: [], alerts: [] });

test('serves the app and asset types; supports HEAD and conditional requests', async () => {
  const handle = createRequestHandler({ assets: {
    '/index.html': { body: '<h1>Commute</h1>', type: 'text/html; charset=utf-8', etag: '"app1"' },
    '/icon.png': { body: 'aGVsbG8=', encoding: 'base64', type: 'image/png' },
  } });
  const page = await handle(request('/'));
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type'), /text\/html/);
  assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(await page.text(), '<h1>Commute</h1>');
  const head = await handle(request('/', { method: 'HEAD' }));
  assert.equal(await head.text(), '');
  const unchanged = await handle(request('/', { headers: { 'If-None-Match': '"app1"' } }));
  assert.equal(unchanged.status, 304);
  assert.equal(await (await handle(request('/icon.png'))).text(), 'hello');
  assert.equal((await handle(request('/missing'))).status, 404);
});

test('validates directions and never forwards arbitrary paths or writes', async () => {
  let calls = 0;
  const handle = createRequestHandler({ fetchLiveData: async direction => { calls++; return payload(direction, Date.now()); } });
  for (const path of ['/api/live?direction=2', '/api/live?direction=01', '/api/live?direction=1&direction=0', '/api/live?direction=https://other.example']) {
    assert.equal((await handle(request(path))).status, 400);
  }
  assert.equal((await handle(request('/api/anything'))).status, 404);
  assert.equal((await handle(request('/api/live', { method: 'POST' }))).status, 405);
  assert.equal(calls, 0);
  assert.equal((await (await handle(request('/api/live'))).json()).direction, 1);
  assert.equal(calls, 1);
});

test('deduplicates concurrent requests and caches each direction for fifteen seconds', async () => {
  let clock = 1_800_000_000_000;
  let calls = 0;
  const handle = createRequestHandler({ now: () => clock, fetchLiveData: async direction => {
    calls++;
    await new Promise(resolve => setTimeout(resolve, 5));
    return payload(direction, clock);
  } });
  const responses = await Promise.all([handle(request('/api/live?direction=1')), handle(request('/api/live?direction=1'))]);
  assert.equal(calls, 1);
  assert.deepEqual(new Set(responses.map(response => response.headers.get('x-data-cache'))), new Set(['MISS', 'SHARED']));
  const cached = await handle(request('/api/live?direction=1'));
  assert.equal(cached.headers.get('x-data-cache'), 'HIT');
  assert.equal(cached.headers.get('cache-control'), 'no-store');
  await handle(request('/api/live?direction=0'));
  assert.equal(calls, 2);
  clock += 15_001;
  await handle(request('/api/live?direction=1'));
  assert.equal(calls, 3);
});

test('does not keep serving a cached payload when its source becomes stale', async () => {
  let clock = 1_800_000_000_000;
  let calls = 0;
  const handle = createRequestHandler({ now: () => clock, fetchLiveData: async direction => {
    calls++;
    return { ...payload(direction, clock), sourceTime: clock - 119_000 };
  } });
  await handle(request('/api/live'));
  clock += 2000;
  const response = await handle(request('/api/live'));
  assert.equal(calls, 2);
  assert.equal(response.headers.get('x-data-cache'), 'MISS');
});

test('rejects a source that has expired while the upstream request was pending', async () => {
  let clock = 1_800_000_000_000;
  const handle = createRequestHandler({ now: () => clock, fetchLiveData: async direction => {
    const data = payload(direction, clock - 119_000);
    clock += 2000;
    return data;
  } });
  const data = await (await handle(request('/api/live'))).json();
  assert.equal(data.status, 'unavailable');
  assert.deepEqual(data.vehicles, []);
  assert.match(data.error, /stale/);
});

test('returns clear normalized outages and retries unavailable data after five seconds', async () => {
  let clock = 1_800_000_000_000;
  let calls = 0;
  const handle = createRequestHandler({ now: () => clock, fetchLiveData: async () => {
    calls++;
    return { ...payload(1, clock), status: 'unavailable', sourceTime: null };
  } });
  assert.equal((await handle(request('/api/live'))).status, 200);
  clock += 4000;
  await handle(request('/api/live'));
  assert.equal(calls, 1);
  clock += 1001;
  await handle(request('/api/live'));
  assert.equal(calls, 2);
  const failing = createRequestHandler({ fetchLiveData: async () => { throw new Error('network'); } });
  const response = await failing(request('/api/live'));
  assert.equal(response.status, 502);
  const data = await response.json();
  assert.equal(data.status, 'unavailable');
  assert.deepEqual(data.arrivals, []);
  assert.match(data.error, /temporarily unavailable/);
});
