import test from 'node:test';
import assert from 'node:assert/strict';
import { getLiveData } from '../public/tracker.js';
import { getLiveData as serverGetLiveData } from '../src/tracker.js';

const NOW = Date.parse('2026-11-30T12:00:00-05:00');
const iso = delta => new Date(NOW + delta).toISOString();

function journey(direction = 1, overrides = {}) {
  return {
    LineRef: '1_32', DirectionRef: String(direction), Monitored: true,
    VehicleRef: '1_0209', DestinationName: 'King St-Old Town Station',
    FramedVehicleJourneyRef: { DatedVehicleJourneyRef: '1_1595020' },
    ProgressRate: 'normalProgress',
    VehicleLocation: { Latitude: '38.8025', Longitude: '-77.1219' },
    Bearing: '47.5',
    MonitoredCall: {
      StopPointRef: direction === 1 ? '1_506' : '1_280',
      StopPointName: direction === 1 ? '4926 Eisenhower Av' : 'Eisenhower Av + Hoffman St',
      AimedArrivalTime: iso(300_000), ExpectedArrivalTime: iso(360_000),
      AimedDepartureTime: iso(305_000), ExpectedDepartureTime: iso(365_000),
      Extensions: { Distances: { StopsFromCall: '2', DistanceFromCall: '934.92' } },
    },
    ...overrides,
  };
}

function deliveries({ direction = 1, stopJourneys = [journey(direction)], vehicleJourneys = [journey(direction)], sourceAge = 0, recordAge = 20_000, alert = true } = {}) {
  const common = {
    ResponseTimestamp: iso(-sourceAge),
    ...(alert ? { SituationExchangeDelivery: [{ Situations: { PtSituationElement: [{
      Summary: { value: 'Return stop closure' }, Description: { value: '5001 Eisenhower Av (4000818) is closed.' },
      Affects: { VehicleJourneys: { AffectedVehicleJourney: { LineRef: '1_32' } }, StopPoints: { AffectedStopPoint: { StopPointRef: '1_508' } } },
    }] } }] } : {}),
  };
  return {
    stop: { Siri: { ServiceDelivery: { ...common, StopMonitoringDelivery: [{ MonitoredStopVisit: stopJourneys.map(MonitoredVehicleJourney => ({ RecordedAtTime: iso(-recordAge), MonitoredVehicleJourney })) }] } } },
    vehicle: { Siri: { ServiceDelivery: { ...common, VehicleMonitoringDelivery: [{ VehicleActivity: vehicleJourneys.map(MonitoredVehicleJourney => ({ RecordedAtTime: iso(-recordAge), MonitoredVehicleJourney })) }] } } },
  };
}

function mockFeed(t, feed, inspect) {
  t.mock.method(globalThis, 'fetch', async (input, options) => {
    const url = new URL(input);
    inspect?.(url, options);
    return new Response(JSON.stringify(url.pathname.endsWith('/stop-monitoring.json') ? feed.stop : feed.vehicle), { headers: { 'Content-Type': 'application/json' } });
  });
}

test('browser and optional server share the same public adapter', () => {
  assert.equal(serverGetLiveData, getLiveData);
});

test('GitHub Pages fetches public DASH endpoints using credential-free CORS requests', async t => {
  const requests = [];
  mockFeed(t, deliveries(), (url, options) => {
    requests.push(url);
    assert.equal(url.origin, 'https://tracker.dashbus.com');
    assert.equal(url.searchParams.get('key'), 'OBAKEY');
    assert.equal(url.searchParams.get('OperatorRef'), '1');
    assert.equal(url.searchParams.get('LineRef'), '32');
    assert.equal(options.mode, 'cors');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.cache, 'no-store');
    assert.deepEqual(options.headers, { Accept: 'application/json' });
    assert.ok(options.signal instanceof AbortSignal);
    assert.equal('cf' in options, false);
  });
  const result = await getLiveData('1', NOW);
  assert.equal(result.status, 'live');
  assert.equal(requests.length, 2);
  assert.equal(requests.find(url => url.pathname.endsWith('/stop-monitoring.json')).searchParams.get('MonitoringRef'), '506');
  assert.equal(requests.find(url => url.pathname.endsWith('/vehicle-monitoring.json')).searchParams.get('ShowRawLocation'), 'true');
  assert.deepEqual(result.arrivals[0], {
    tripId: '1_1595020', vehicleId: '1_0209', predicted: true,
    arrivalTime: NOW + 360_000, scheduledTime: NOW + 300_000, departureTime: NOW + 365_000,
    destination: 'King St-Old Town Station', delaySeconds: 60, stopsAway: 2,
    distanceMeters: 934.92, recordedAt: NOW - 20_000,
    progress: 'normalProgress', stale: false,
  });
  assert.equal(result.vehicles[0].lat, 38.8025);
  assert.equal(result.vehicles[0].lon, -77.1219);
  assert.deepEqual(result.alerts, [{ title: 'Return stop closure', text: '5001 Eisenhower Av (4000818) is closed.', stopIds: ['1_508'] }]);
});

test('return direction selects Hoffman boarding and filters other routes and directions', async t => {
  const west = journey(0);
  const feed = deliveries({ direction: 0,
    stopJourneys: [west, journey(1), journey(0, { LineRef: '1_31' })],
    vehicleJourneys: [west, journey(1), journey(0, { LineRef: '1_31' })],
  });
  mockFeed(t, feed, url => {
    if (url.pathname.endsWith('/stop-monitoring.json')) assert.equal(url.searchParams.get('MonitoringRef'), '280');
  });
  const result = await getLiveData('0', NOW);
  assert.equal(result.direction, 0);
  assert.equal(result.stopId, '1_280');
  assert.equal(result.arrivals.length, 1);
  assert.equal(result.vehicles.length, 1);
  assert.equal(result.vehicles[0].direction, 0);
});

test('previous-trip predictions never claim that the bus is already at the boarding stop', async t => {
  const j = journey(1, { ProgressStatus: 'prevTrip' });
  j.MonitoredCall.Extensions.Distances = { StopsFromCall: '-1', DistanceFromCall: '-1' };
  mockFeed(t, deliveries({ stopJourneys: [j] }));
  const result = await getLiveData(1, NOW);
  assert.equal(result.arrivals[0].predicted, true);
  assert.equal(result.arrivals[0].progress, 'previous-trip');
  assert.equal(result.arrivals[0].stopsAway, null);
  assert.equal(result.arrivals[0].distanceMeters, null);
});

test('stale source data is unavailable, while an old individual record falls back to schedule', async t => {
  const stale = deliveries({ sourceAge: 120_001 });
  mockFeed(t, stale);
  const result = await getLiveData(1, NOW);
  assert.equal(result.status, 'unavailable');
  assert.equal(result.locationsAvailable, false);
  assert.deepEqual(result.arrivals, []);
  assert.deepEqual(result.vehicles, []);
  assert.match(result.error, /stale/);

  t.mock.restoreAll();
  mockFeed(t, deliveries({ recordAge: 120_001 }));
  const oldRecord = await getLiveData(1, NOW);
  assert.equal(oldRecord.status, 'live');
  assert.equal(oldRecord.arrivals[0].predicted, false);
  assert.equal(oldRecord.arrivals[0].arrivalTime, NOW + 300_000);
  assert.equal(oldRecord.arrivals[0].stale, true);
  assert.deepEqual(oldRecord.vehicles, []);
});

test('a valid empty feed remains distinct from network or malformed-response failures', async t => {
  mockFeed(t, deliveries({ stopJourneys: [], vehicleJourneys: [], alert: false }));
  const empty = await getLiveData(1, NOW);
  assert.equal(empty.status, 'live');
  assert.equal(empty.locationsAvailable, true);
  assert.deepEqual(empty.arrivals, []);
  assert.deepEqual(empty.alerts, []);

  t.mock.restoreAll();
  t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('Failed to fetch'); });
  const offline = await getLiveData(1, NOW);
  assert.equal(offline.status, 'unavailable');
  assert.deepEqual(offline.arrivals, []);
  assert.deepEqual(offline.vehicles, []);
  assert.match(offline.error, /could not be reached/);

  t.mock.restoreAll();
  t.mock.method(globalThis, 'fetch', async () => new Response('{}'));
  assert.equal((await getLiveData(1, NOW)).status, 'unavailable');
});
