import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getBusDirection, COMMUTE_ENDPOINTS } from '../public/map-direction.js';

const midway = { lat: 38.802, lon: -77.096 };
const near = (value, expected) => assert.ok(Math.abs(value - expected) < .01);

test('a bus between the stops points toward the station regardless of reported GPS heading', () => {
  const east = getBusDirection({ ...midway, direction: 1, bearing: 270 });
  assert.ok(east.bearing > 90 && east.bearing < 100);
  assert.equal(east.label, 'To station');
  assert.match(east.description, /Eisenhower Avenue station/);
  assert.equal(east.bearing, getBusDirection({ ...midway, direction: 1, bearing: 0 }).bearing);
});

test('numeric and string return directions point directly toward 4926', () => {
  for (const direction of [0, '0']) {
    const result = getBusDirection({ ...midway, direction, bearing: 90 }, '1');
    assert.ok(result.bearing > 270 && result.bearing < 280);
    assert.equal(result.label, 'To 4926');
    assert.match(result.description, /4926 Eisenhower Avenue/);
  }
});

test('the arrow follows the endpoint position rather than a fixed east/west orientation', () => {
  const station = COMMUTE_ENDPOINTS.station;
  const home = COMMUTE_ENDPOINTS.home;
  near(getBusDirection({ lat: station.lat - .01, lon: station.lon, bearing: 180 }, '1').bearing, 0);
  near(getBusDirection({ lat: home.lat + .01, lon: home.lon, bearing: 0 }, '0').bearing, 180);
});

test('missing vehicle direction uses the selected journey destination', () => {
  assert.equal(getBusDirection(midway, '0').label, 'To 4926');
  assert.equal(getBusDirection(midway, '1').label, 'To station');
});

test('invalid or coincident coordinates retain a finite direction toward the selected endpoint', () => {
  for (const vehicle of [null, {}, { lat: null, lon: null }, { lat: Infinity, lon: -77.1 }, { lat: 91, lon: 0 }]) {
    assert.equal(getBusDirection(vehicle, '1').bearing, 90);
    assert.equal(getBusDirection(vehicle, '0').bearing, 270);
  }
  assert.equal(getBusDirection(COMMUTE_ENDPOINTS.station, '1').bearing, 90);
  assert.equal(getBusDirection(COMMUTE_ENDPOINTS.home, '0').bearing, 270);
});
