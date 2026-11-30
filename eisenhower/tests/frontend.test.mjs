import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// These test DOM and map-command contracts, not layout or browser rendering.
// The fake surface models the events, labels, and map state used by the commute.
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
      contains: name => this.classes.has(name),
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

function makeLeaflet(env) {
  const handler = enabled => ({
    value: enabled,
    enable() { this.value = true; return this; },
    disable() { this.value = false; return this; },
    enabled() { return this.value; },
  });
  const layer = (kind, coords, options = {}) => ({
    kind, coords, options, active: false, listeners: new Map(),
    addTo(target) { this.active = true; target.layers?.push(this); return this; },
    bindPopup(content) { this.popup = content; return this; },
    bindTooltip(content, tooltipOptions) { this.tooltip = content; this.tooltipOptions = tooltipOptions; return this; },
    setLatLng(coords) { this.coords = coords; return this; },
    setIcon(icon) { this.options.icon = icon; return this; },
    on(name, callback) { this.listeners.set(name, callback); return this; },
    remove() { this.active = false; return this; },
  });
  return {
    map(id, options) {
      const map = {
        options, layers: [], container: new Element(),
        dragging: handler(options.dragging !== false),
        touchZoom: handler(options.touchZoom !== false),
        doubleClickZoom: handler(options.doubleClickZoom !== false),
        scrollWheelZoom: handler(options.scrollWheelZoom !== false),
        boxZoom: handler(options.boxZoom !== false),
        keyboard: handler(options.keyboard !== false),
        tap: handler(true),
        setView(position, zoom) { this.position = position; this.zoom = zoom; return this; },
        invalidateSize() { return this; },
        fitBounds(bounds, options) { env.fits.push({ bounds, options }); return this; },
        on(name, callback) { env.mapEvents.set(name, callback); return this; },
        getContainer() { return this.container; },
        getSize() { return { x: 390, y: 230 }; },
        getZoom() { return this.zoom || 13; },
        zoomIn() { this.zoom = this.getZoom() + 1; return this; },
        zoomOut() { this.zoom = this.getZoom() - 1; return this; },
      };
      env.map = map;
      return map;
    },
    layerGroup() {
      return {
        layers: [],
        addTo(map) { map.layers.push(this); return this; },
        clearLayers() { this.layers.forEach(item => { item.active = false; }); this.layers = []; return this; },
      };
    },
    tileLayer: (url, options) => layer('tile', url, options),
    polyline: (coords, options) => layer('line', coords, options),
    circleMarker: (coords, options) => layer('circle', coords, options),
    marker(coords, options) {
      const marker = layer('marker', coords, options);
      env.markers.push(marker);
      return marker;
    },
    divIcon: options => options,
    latLngBounds(points) {
      return {
        points: [...points],
        extend(point) { this.points.push(point); return this; },
        pad() { return this; },
        isValid() { return this.points.length > 0; },
        getCenter() { return { lat: this.points[0]?.[0] || 0, lng: this.points[0]?.[1] || 0 }; },
      };
    },
    popup() {
      return { setLatLng() { return this; }, setContent() { return this; }, openOn() { return this; } };
    },
  };
}

async function setup({ now = '2026-11-30T10:10:00Z', mode = 'fresh', recordedAge = 0,
  withMap = false, coarsePointer = true, viewportWidth = 390, viewportHeight = 844,
  vehicles = null, arrivalVehicleId = '1_900' } = {}) {
  const keys = ['document', 'window', 'location', 'localStorage', 'matchMedia',
    'requestAnimationFrame', 'fetch', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'Date', 'L'];
  const originals = new Map(keys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const RealDate = Date;
  const env = {
    now: RealDate.parse(now),
    mode, coarsePointer, viewportWidth, viewportHeight,
    requests: [], intervals: [], markers: [], fits: [], mapEvents: new Map(),
    documentListeners: new Map(), windowListeners: new Map(),
  };
  const elements = new Map([...html.matchAll(/\bid="([^"]+)"/g)].map(match => [match[1], new Element()]));
  for (const match of html.matchAll(/<[^>]*\bid="([^"]+)"[^>]*>/g)) {
    const element = elements.get(match[1]);
    element.hidden = /\bhidden\b/.test(match[0]);
    element.disabled = /\bdisabled\b/.test(match[0]);
    for (const attribute of match[0].matchAll(/\b(aria-[\w-]+)="([^"]*)"/g)) {
      element.setAttribute(attribute[1], attribute[2]);
    }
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
      VehicleRef: arrivalVehicleId, ProgressRate: 'normalProgress',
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
      delivery.VehicleMonitoringDelivery = [{ VehicleActivity: vehicles ? vehicles.map(vehicle => {
        const direction = String(vehicle.direction ?? '1');
        return {
          RecordedAtTime: stamp(env.now - (vehicle.recordedAge || 0)),
          MonitoredVehicleJourney: {
            ...journey(direction), VehicleRef: vehicle.id,
            FramedVehicleJourneyRef: { DatedVehicleJourneyRef: vehicle.tripId || `1_${routeData.directions[direction].schedules.weekday[0].id}` },
            VehicleLocation: { Latitude: vehicle.lat, Longitude: vehicle.lon },
          },
        };
      }) : ['1', '0'].map(direction => ({
        RecordedAtTime: stamp(env.now), MonitoredVehicleJourney: journey(direction),
      })) }];
    }
    return { ok: true, json: async () => ({ Siri: { ServiceDelivery: delivery } }) };
  };
  const leaflet = withMap ? makeLeaflet(env) : undefined;
  const matchesMedia = query => query.split(',').some(part => {
    if (/pointer:\s*coarse|hover:\s*none/.test(part)) return env.coarsePointer;
    if (/pointer:\s*fine|hover:\s*hover/.test(part)) return !env.coarsePointer;
    const maximum = part.match(/max-width:\s*(\d+)px/);
    if (maximum) return env.viewportWidth <= Number(maximum[1]);
    const minimum = part.match(/min-width:\s*(\d+)px/);
    if (minimum) return env.viewportWidth >= Number(minimum[1]);
    return true;
  });
  const globals = {
    document, window: { L: leaflet, innerWidth: viewportWidth, innerHeight: viewportHeight,
      addEventListener: (name, listener) => env.windowListeners.set(name, listener) },
    location: { hash: '' }, localStorage: { getItem: () => null, setItem: () => {} },
    matchMedia: query => ({
      matches: matchesMedia(query),
      addEventListener() {}, removeEventListener() {},
    }), requestAnimationFrame: callback => callback(),
    fetch: fakeFetch, Date: TestDate, L: leaflet,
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
  env.resize = (width, height, { coarse = env.coarsePointer } = {}) => {
    env.coarsePointer = coarse;
    env.viewportWidth = width;
    env.viewportHeight = height;
    window.innerWidth = width;
    window.innerHeight = height;
    env.windowListeners.get('resize')?.();
  };
  env.busMarkers = () => env.markers.filter(marker => marker.active && marker.options.icon?.className?.includes('bus-wrapper'));
  env.flush = async () => { for (let index = 0; index < 24; index++) await Promise.resolve(); };
  const source = appSource
    .replace("'./schedule.js'", JSON.stringify(new URL('../public/schedule.js', import.meta.url).href))
    .replace("'./tracker.js'", JSON.stringify(new URL('../public/tracker.js', import.meta.url).href))
    .replace("'./map-direction.js'", JSON.stringify(new URL('../public/map-direction.js', import.meta.url).href))
    .replace("'./bus-selection.js'", JSON.stringify(new URL('../public/bus-selection.js', import.meta.url).href));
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

const upstreamBus = { id: '1_0714', direction: 1, lat: 38.80157, lon: -77.1255 };
const passedBus = { id: '1_0977', tripId: '1_other-trip', direction: 1, lat: 38.804, lon: -77.10 };
const markerText = marker => `${marker.options.icon?.html || ''} ${marker.options.title || ''} ${marker.popup || ''}`;

test('the countdown, highlighted marker, and location strip identify the same next catchable bus', async () => {
  const env = await setup({ withMap: true, arrivalVehicleId: upstreamBus.id, vehicles: [upstreamBus, passedBus] });
  try {
    assert.match(env.element('next-bus-identity').textContent, /0714/);
    assert.match(env.element('vehicle-title').textContent, /0714/);
    assert.doesNotMatch(env.element('vehicle-title').textContent, /0977/);
    assert.equal(env.element('follow-bus').disabled, false);
    const next = env.busMarkers().filter(marker => marker.options.icon.html.includes('bus-marker--next'));
    assert.equal(next.length, 1);
    assert.match(markerText(next[0]), /0714/);
    const passed = env.busMarkers().find(marker => marker.options.icon.html.includes('bus-marker--passed'));
    assert.ok(passed, 'The bus already between the commute endpoints needs a separate passed role');
    assert.match(markerText(passed), /0977/);
    assert.match(markerText(passed), /passed pickup/i);
  } finally { env.restore(); }
});

test('an unlocated upcoming bus never borrows the location of a bus that already passed pickup', async () => {
  const env = await setup({ withMap: true, arrivalVehicleId: upstreamBus.id, vehicles: [passedBus] });
  try {
    assert.match(env.element('next-bus-identity').textContent, /0714/);
    assert.equal(env.element('follow-bus').disabled, true);
    assert.ok(env.busMarkers().every(marker => !marker.options.icon.html.includes('bus-marker--next')));
    assert.doesNotMatch(env.element('vehicle-title').textContent, /0977/);
  } finally { env.restore(); }
});

test('a touch map requires intentional panning and My trip restores a scroll-friendly map', async () => {
  const env = await setup({ withMap: true, coarsePointer: true });
  try {
    assert.equal(env.map.dragging.enabled(), false);
    assert.equal(env.element('map-interact').getAttribute('aria-pressed'), 'false');
    env.click('map-interact');
    assert.equal(env.map.dragging.enabled(), true);
    assert.equal(env.element('map-interact').getAttribute('aria-pressed'), 'true');
    const before = env.fits.length;
    env.click('map-fit');
    assert.ok(env.fits.length > before);
    assert.equal(env.map.dragging.enabled(), false);
    assert.equal(env.element('map-interact').getAttribute('aria-pressed'), 'false');
  } finally { env.restore(); }
});

test('desktop-to-mobile resizing resets the map while height-only browser changes preserve manual panning', async () => {
  const env = await setup({ withMap: true, coarsePointer: false, viewportWidth: 1280, viewportHeight: 900 });
  try {
    assert.equal(env.map.dragging.enabled(), true);
    const desktopFits = env.fits.length;
    env.resize(1280, 780);
    assert.equal(env.fits.length, desktopFits, 'A height-only resize should preserve the camera');

    env.resize(390, 844, { coarse: true });
    assert.ok(env.fits.length > desktopFits, 'Switching to the phone viewport should fit the journey again');
    assert.equal(env.map.dragging.enabled(), false);
    assert.equal(env.element('map-interact').getAttribute('aria-pressed'), 'false');

    env.click('map-interact');
    assert.equal(env.map.dragging.enabled(), true);
    const manuallyPannedFits = env.fits.length;
    env.resize(390, 740);
    assert.equal(env.fits.length, manuallyPannedFits, 'Safari toolbar height changes must not recenter the map');
    assert.equal(env.map.dragging.enabled(), true);
    assert.equal(env.element('map-interact').getAttribute('aria-pressed'), 'true');

    env.resize(430, 740);
    assert.ok(env.fits.length > manuallyPannedFits, 'A substantial width change should restore the fitted journey');
    assert.equal(env.map.dragging.enabled(), false);
  } finally { env.restore(); }
});

test('the journey endpoints remain named on the map when their header scrolls out of view', async () => {
  const env = await setup({ withMap: true });
  try {
    const labels = env.markers.filter(marker => marker.active && marker.tooltipOptions?.permanent).map(marker => marker.tooltip);
    assert.ok(labels.some(label => /4926/.test(label)));
    assert.ok(labels.some(label => /station/i.test(label)));
  } finally { env.restore(); }
});

test('changing direction clears the previous bus identity while the next request is pending', async () => {
  const env = await setup({ arrivalVehicleId: upstreamBus.id, vehicles: [upstreamBus, passedBus] });
  try {
    assert.match(env.element('next-bus-identity').textContent, /0714/);
    env.mode = 'pending';
    env.click('swap');
    assert.doesNotMatch(env.element('next-bus-identity').textContent, /0714/);
    assert.equal(env.element('follow-bus').disabled, true);
  } finally { env.restore(); }
});
