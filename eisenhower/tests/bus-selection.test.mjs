import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getVehicleContext } from '../public/bus-selection.js';

const now = Date.parse('2026-11-30T19:00:00Z');
const latitude = 38.8;
const longitudeScale = 111_320 * Math.cos(latitude * Math.PI / 180);
const east = {
  originId: 'pickup', destinationId: 'station',
  stops: [{ id: 'pickup', lat: latitude, lon: -77.12 }, { id: 'station', lat: latitude, lon: -77.1 }],
  shape: [[latitude, -77.14], [latitude, -77.13], [latitude, -77.12], [latitude, -77.11], [latitude, -77.1]],
};
const bus = (id, lon, extra = {}) => ({ id, tripId: `trip-${id}`, lat: latitude, lon, recordedAt: now, ...extra });
const arrival = (id, extra = {}) => ({
  vehicleId: id, tripId: `trip-${id}`, predicted: true, recordedAt: now,
  arrivalTime: now + 20 * 60_000, ...extra,
});

test('the next pickup bus stays distinct from a bus already between the commute stops', () => {
  const upstream = bus('0714', -77.13), passed = bus('0209', -77.11);
  const context = getVehicleContext([passed, upstream], arrival('0714'), east, now);
  assert.equal(context.nextVehicle, upstream);
  assert.equal(context.unlocatedNext, false);
  assert.deepEqual(context.vehicles.map(item => [item.vehicle.id, item.role, item.onCommute]), [
    ['0209', 'passed', true], ['0714', 'next', false],
  ]);
  assert.ok(context.vehicles[0].progress > context.vehicles[1].progress);
});

test('a scheduled or unlocated prediction never chooses an arbitrary nearby bus', () => {
  const vehicles = [bus('0209', -77.11), bus('0714', -77.13)];
  const scheduled = getVehicleContext(vehicles, { tripId: 'scheduled', predicted: false }, east, now);
  assert.equal(scheduled.nextVehicle, null);
  assert.equal(scheduled.unlocatedNext, true);
  assert.ok(scheduled.vehicles.every(item => item.role !== 'next'));
  const missing = getVehicleContext(vehicles, arrival('missing'), east, now);
  assert.equal(missing.nextVehicle, null);
  assert.equal(missing.unlocatedNext, true);
  assert.equal(getVehicleContext(vehicles, null, east, now).unlocatedNext, false);
});

test('an old prediction, previous trip, or mismatched trip cannot highlight a vehicle', () => {
  const vehicle = bus('0714', -77.13);
  for (const first of [
    arrival('0714', { progress: 'previous-trip' }),
    arrival('0714', { tripId: 'another-trip' }),
    arrival('0714', { recordedAt: now - 120_001 }),
    arrival('0714', { stale: true }),
  ]) {
    const context = getVehicleContext([vehicle], first, east, now);
    assert.equal(context.nextVehicle, null);
    assert.equal(context.vehicles[0].role, 'other');
    assert.equal(context.unlocatedNext, true);
  }
});

test('return trips use route order, so westward vehicles past pickup are already passed', () => {
  const west = {
    originId: 'station', destinationId: 'home',
    stops: [{ id: 'station', lat: latitude, lon: -77.1 }, { id: 'home', lat: latitude, lon: -77.12 }],
    shape: [[latitude, -77.08], [latitude, -77.1], [latitude, -77.12], [latitude, -77.14]],
  };
  const upstream = bus('0714', -77.09), passed = bus('0209', -77.11), beyond = bus('0202', -77.13);
  const context = getVehicleContext([upstream, passed, beyond], arrival('0714'), west, now);
  assert.equal(context.nextVehicle, upstream);
  assert.deepEqual(context.vehicles.map(item => [item.role, item.onCommute]), [
    ['next', false], ['passed', true], ['passed', false],
  ]);
});

test('small GPS drift past pickup is tolerated, but a bus eighty metres beyond it is not catchable', () => {
  const near = bus('0714', -77.12 + 20 / longitudeScale);
  const far = bus('0714', -77.12 + 80 / longitudeScale);
  assert.equal(getVehicleContext([near], arrival('0714'), east, now).nextVehicle, near);
  const passed = getVehicleContext([far], arrival('0714'), east, now);
  assert.equal(passed.nextVehicle, null);
  assert.equal(passed.vehicles[0].role, 'passed');
  assert.equal(passed.unlocatedNext, true);
});

test('progress interpolates a shape segment rather than snapping to a distant vertex', () => {
  const sparse = {
    originId: 'pickup', destinationId: 'station',
    stops: [{ id: 'pickup', lat: latitude, lon: -77.125 }, { id: 'station', lat: latitude, lon: -77.105 }],
    shape: [[latitude, -77.14], [latitude, -77.1]],
  };
  const near = bus('0714', -77.1245), passed = bus('0209', -77.123);
  const context = getVehicleContext([near, passed], arrival('0714'), sparse, now);
  assert.equal(context.nextVehicle, near);
  assert.equal(context.vehicles[1].role, 'passed');
  assert.ok(Math.abs(context.vehicles[0].progress - .0155 * longitudeScale) < .01);
});

test('stale, excessively future-dated, and invalid GPS observations are excluded', () => {
  const fresh = bus('0714', -77.13);
  const context = getVehicleContext([
    fresh,
    bus('old', -77.13, { recordedAt: now - 120_000 }),
    bus('future', -77.13, { recordedAt: now + 120_001 }),
    bus('missing', -77.13, { lat: null }),
    bus('invalid', -77.13, { lon: Infinity }),
  ], arrival('0714'), east, now);
  assert.deepEqual(context.vehicles.map(item => item.vehicle.id), ['0714']);
  assert.equal(context.nextVehicle, fresh);
});

test('empty or duplicate geometry remains finite and never invents a fallback bus', () => {
  const vehicle = bus('0714', -77.13);
  const unknown = getVehicleContext([vehicle], null, { shape: [[latitude, -77.13], [latitude, -77.13]] }, now);
  assert.equal(unknown.nextVehicle, null);
  assert.equal(unknown.vehicles[0].progress, null);
  assert.equal(unknown.vehicles[0].onCommute, false);
  const stopsOnly = getVehicleContext([vehicle], arrival('0714'), { ...east, shape: null }, now);
  assert.equal(stopsOnly.nextVehicle, vehicle);
  assert.ok(Number.isFinite(stopsOnly.vehicles[0].progress));
});
