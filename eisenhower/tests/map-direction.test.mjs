import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getBusDirection } from '../public/map-direction.js';

const east = { shape: [[38.8, -77.12], [38.8, -77.11], [38.8, -77.1]] };
const west = { shape: [...east.shape].reverse() };
const closeTo = (value, expected) => assert.ok(Math.abs(value - expected) < .01, `${value} should be near ${expected}`);

test('northward GPS bearing zero is preserved rather than treated as unavailable', () => {
  const result = getBusDirection({ bearing: 0, direction: 1 }, east, '0');
  assert.equal(result.bearing, 0);
  assert.equal(result.label, 'To station');
  assert.match(result.description, /Eisenhower Avenue station/);
});

test('the vehicle direction selects the return destination for numeric or string zero', () => {
  for (const direction of [0, '0']) {
    const result = getBusDirection({ bearing: 270, direction }, west, '1');
    assert.equal(result.bearing, 270);
    assert.equal(result.label, 'To 4926');
    assert.match(result.description, /4926 Eisenhower Avenue/);
  }
});

test('null GPS bearing follows the forward shape in either direction', () => {
  closeTo(getBusDirection({ bearing: null, lat: 38.8, lon: -77.11 }, east, '1').bearing, 90);
  closeTo(getBusDirection({ bearing: null, lat: 38.8, lon: -77.11 }, west, '0').bearing, 270);
});

test('missing coordinates or geometry use the selected direction without assuming null means north', () => {
  assert.equal(getBusDirection({ bearing: null, lat: null, lon: null }, east, '0').bearing, 270);
  assert.equal(getBusDirection({ lat: 38.8, lon: -77.11 }, null, '1').bearing, 90);
  assert.equal(getBusDirection({ bearing: NaN, lat: Infinity, lon: -77.11 }, east, '0').bearing, 270);
  assert.equal(getBusDirection({ direction: null }, null, '1').label, 'To station');
});

test('duplicate or invalid shape points cannot generate an invalid heading', () => {
  const route = { shape: [[38.8, -77.12], [38.8, -77.12], [null, -77.11], [38.8, -77.11], [38.8, -77.11]] };
  closeTo(getBusDirection({ lat: 38.8, lon: -77.12 }, route, '1').bearing, 90);
  closeTo(getBusDirection({ lat: 38.8, lon: -77.11 }, route, '1').bearing, 90);
  assert.equal(getBusDirection({ lat: 38.8, lon: -77.12 }, { shape: [[38.8, -77.12], [38.8, -77.12]] }, '0').bearing, 270);
});
