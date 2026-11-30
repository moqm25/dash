import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// This is a DOM contract test, not a layout or browser substitute. Keep the fake
// surface small: selectors, events, attributes, and rendered text only.
const appUrl = new URL('../public/app.js', import.meta.url);
const appSource = await readFile(appUrl, 'utf8');
const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
const routeData = JSON.parse(await readFile(new URL('../public/route-data.json', import.meta.url), 'utf8'));
let moduleNumber = 0;

class Element {
  constructor(dataset = {}) {
    this.dataset = dataset;
    this.attributes = new Map();
    this.listeners = new Map();
    this.textContent = '';
    this.innerHTML = '';
    this.hidden = false;
    this.disabled = false;
    this.style = {};
    this.classes = new Set();
    this.classList = {
      add: name => this.classes.add(name),
      remove: name => this.classes.delete(name),
      toggle: (name, force) => {
        const enabled = force ?? !this.classes.has(name);
        enabled ? this.classes.add(name) : this.classes.delete(name);
        return enabled;
      },
    };
  }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  removeAttribute(name) { this.attributes.delete(name); }
  getAttribute(name) { return this.attributes.get(name); }
  addEventListener(name, listener) { this.listeners.set(name, listener); }
  querySelectorAll() { return []; }
  showModal() { this.open = true; }
  close() { this.open = false; }
  scrollIntoView() { this.scrolledIntoView = true; }
}

async function setup({ now = '2026-11-30T10:10:00Z', mode = 'fresh', recordedAge = 0 } = {}) {
  const keys = ['document', 'window', 'location', 'localStorage', 'matchMedia',
    'requestAnimationFrame', 'fetch', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'Date', 'L'];
  const originals = new Map(keys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const RealDate = Date;
  const env = {
    now: RealDate.parse(now),
    mode, requests: [], intervals: [],
    documentListeners: new Map(), windowListeners: new Map(),
  };
  const elements = new Map([...html.matchAll(/\bid="([^"]+)"/g)].map(match => [match[1], new Element()]));
  for (const match of html.matchAll(/<[^>]*\bid="([^"]+)"[^>]*\bhidden\b[^>]*>/g)) {
    elements.get(match[1]).hidden = true;
  }
  const days = ['weekday', 'saturday', 'sunday'].map(day => new Element({ day }));
  const links = ['live', 'schedule'].map(view => new Element({ view }));
  const document = {
    hidden: false,
    querySelector: selector => selector.startsWith('#') ? elements.get(selector.slice(1)) : null,
    querySelectorAll: selector => selector === '[data-day]' ? days : selector === '.nav-link' ? links : [],
    addEventListener: (name, listener) => env.documentListeners.set(name, listener),
  };
  class TestDate extends RealDate {
    constructor(...args) { super(...(args.length ? args : [env.now])); }
    static now() { return env.now; }
  }
  const fakeFetch = async input => {
    const url = String(input);
    env.requests.push(url);
    if (url === './route-data.json') return { ok: true, json: async () => routeData };
    if (env.mode === 'pending') return new Promise(() => {});
    if (env.mode === 'unavailable') throw new TypeError('DASH unavailable');
    assert.match(url, /^https:\/\/tracker\.dashbus\.com\//);
    const endpoint = new URL(url);
    const stamp = value => new RealDate(value).toISOString();
    const journey = direction => ({
      LineRef: '1_32', DirectionRef: String(direction), Monitored: true,
      VehicleRef: '1_900', ProgressRate: 'normalProgress',
      FramedVehicleJourneyRef: { DatedVehicleJourneyRef: `1_${routeData.directions[direction].schedules.weekday[0].id}` },
      VehicleLocation: { Latitude: 38.802525, Longitude: -77.121925 },
      MonitoredCall: {
        StopPointRef: direction === '0' ? '1_280' : '1_506',
        AimedArrivalTime: stamp(env.now + 20 * 60_000),
        ExpectedArrivalTime: stamp(env.now + 20 * 60_000),
        Extensions: { Distances: { StopsFromCall: 2 } },
      },
    });
    const direction = endpoint.searchParams.get('MonitoringRef') === '280' ? '0' : '1';
    const delivery = { ResponseTimestamp: stamp(env.now) };
    if (endpoint.pathname.endsWith('/stop-monitoring.json')) {
      delivery.StopMonitoringDelivery = [{ MonitoredStopVisit: [{
        RecordedAtTime: stamp(env.now - recordedAge), MonitoredVehicleJourney: journey(direction),
      }] }];
    } else {
      delivery.VehicleMonitoringDelivery = [{ VehicleActivity: ['1', '0'].map(direction => ({
        RecordedAtTime: stamp(env.now), MonitoredVehicleJourney: journey(direction),
      })) }];
    }
    return { ok: true, json: async () => ({ Siri: { ServiceDelivery: delivery } }) };
  };
  const globals = {
    document, window: { addEventListener: (name, listener) => env.windowListeners.set(name, listener) },
    location: { hash: '' }, localStorage: { getItem: () => null, setItem: () => {} },
    matchMedia: () => ({ matches: true }), requestAnimationFrame: callback => callback(),
    fetch: fakeFetch, Date: TestDate, L: undefined,
    setInterval: callback => { env.intervals.push(callback); return env.intervals.length; },
    clearInterval: () => {}, setTimeout: () => 1, clearTimeout: () => {},
  };
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, writable: true, configurable: true });
  env.restore = () => {
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  };
  env.element = id => elements.get(id);
  env.day = day => days.find(button => button.dataset.day === day);
  env.click = id => elements.get(id).listeners.get('click')?.();
  env.flush = async () => { for (let index = 0; index < 24; index++) await Promise.resolve(); };
  const source = appSource
    .replace("'./schedule.js'", JSON.stringify(new URL('../public/schedule.js', import.meta.url).href))
    .replace("'./tracker.js'", JSON.stringify(new URL('../public/tracker.js', import.meta.url).href))
    .replace("'./map-direction.js'", JSON.stringify(new URL('../public/map-direction.js', import.meta.url).href));
  try {
    await import(`data:text/javascript;base64,${Buffer.from(`${source}\n// DOM test ${++moduleNumber}`).toString('base64')}`);
    await env.flush();
    return env;
  } catch (error) {
    env.restore();
    throw error;
  }
}

test('live arrivals survive a Leaflet/library outage', async () => {
  const env = await setup();
  try {
    assert.equal(env.element('map-fallback').hidden, false);
    assert.equal(env.element('arrival-mode').textContent, 'LIVE ARRIVAL');
    assert.match(env.element('connection-status').textContent, /Connected to DASH/);
    assert.match(env.element('vehicle-title').textContent, /900/);
  } finally { env.restore(); }
});

test('visibility resume immediately removes stale predictions while refresh is pending', async () => {
  const env = await setup();
  try {
    assert.equal(env.element('arrival-mode').textContent, 'LIVE ARRIVAL');
    env.now += 10 * 60_000;
    env.mode = 'pending';
    env.documentListeners.get('visibilitychange')();
    assert.notEqual(env.element('arrival-mode').textContent, 'LIVE ARRIVAL');
    assert.doesNotMatch(env.element('connection-status').textContent, /^Connected/);
  } finally { env.restore(); }
});

test('a fresh response never promotes an old individual prediction to LIVE', async () => {
  const env = await setup({ recordedAge: 5 * 60_000 });
  try {
    assert.equal(env.element('arrival-mode').textContent, 'SCHEDULED');
    assert.match(env.element('connection-status').textContent, /Connected to DASH/);
  } finally { env.restore(); }
});

test('swap resets the previous direction before its new response arrives', async () => {
  const env = await setup();
  try {
    assert.equal(env.element('arrival-mode').textContent, 'LIVE ARRIVAL');
    env.mode = 'pending';
    env.click('swap');
    assert.equal(env.element('origin-name').textContent, 'Eisenhower Avenue station');
    assert.equal(env.element('destination-name').textContent, '4926 Eisenhower Av');
    assert.notEqual(env.element('arrival-mode').textContent, 'LIVE ARRIVAL');
    assert.ok(env.requests.some(url => url.includes('MonitoringRef=280')));
    assert.match(env.element('walk-link').href, /38\.801434,-77\.071732/);
  } finally { env.restore(); }
});

test('typical-day controls update the table and only mark next for today’s day type', async () => {
  const env = await setup();
  try {
    assert.match(env.element('timetable-body').innerHTML, /5:23 AM/);
    assert.match(env.element('timetable-body').innerHTML, /id="next-scheduled-trip"/);
    env.day('saturday').listeners.get('click')();
    assert.equal(env.day('saturday').getAttribute('aria-pressed'), 'true');
    assert.equal(env.day('weekday').getAttribute('aria-pressed'), 'false');
    assert.match(env.element('timetable-body').innerHTML, /7:35 AM/);
    assert.doesNotMatch(env.element('timetable-body').innerHTML, /next-scheduled-trip/);
    assert.equal(env.element('jump-next').disabled, true);
  } finally { env.restore(); }
});

test('an expired typical timetable does not claim a current NEXT departure', async () => {
  const env = await setup({ now: '2027-11-15T10:10:00Z', mode: 'unavailable' });
  try {
    assert.doesNotMatch(env.element('timetable-body').innerHTML, /next-scheduled-trip/);
    assert.equal(env.element('jump-next').disabled, true);
  } finally { env.restore(); }
});

test('a conflicting holiday calendar does not claim a confirmed NEXT departure', async () => {
  const env = await setup({ now: '2026-12-25T10:10:00Z', mode: 'unavailable' });
  try {
    assert.doesNotMatch(env.element('timetable-body').innerHTML, /next-scheduled-trip/);
    assert.equal(env.element('jump-next').disabled, true);
  } finally { env.restore(); }
});
