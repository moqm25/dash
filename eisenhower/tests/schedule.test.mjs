import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { getServiceDay, getDirection, getSchedule, getUpcomingSchedule, formatClock, formatTime } from '../public/schedule.js';

const data = JSON.parse(await readFile(new URL('../public/route-data.json', import.meta.url)));

test('service date follows Eastern midnight regardless of host timezone', () => {
  const before = getServiceDay(new Date('2026-11-30T04:59:59Z'));
  assert.equal(before.serviceDate, '2026-11-29');
  assert.equal(before.dayKey, 'weekend');
  assert.equal(before.seconds, 86399);
  const after = getServiceDay(new Date('2026-11-30T05:00:00Z'));
  assert.equal(after.serviceDate, '2026-11-30');
  assert.equal(after.dayKey, 'weekday');
  assert.equal(after.seconds, 0);
});

test('weekend and weekday timetables use actual extracted trips', () => {
  assert.equal(getSchedule(data, '1', 'weekday').length, 35);
  assert.equal(getSchedule(data, '1', 'saturday').length, 29);
  assert.equal(getSchedule(data, '1', 'sunday')[0].departure, 7 * 3600 + 35 * 60 + 30);
  assert.equal(getDirection(data, 'home').originId, '280');
});

test('return closure uses the preceding open Warburton stop and its stop time', () => {
  const standard = getSchedule(data, '0', 'weekday')[0];
  const fallback = getSchedule(data, '0', 'weekday', { destinationClosed: true })[0];
  assert.equal(standard.destinationId, '508');
  assert.equal(fallback.destinationId, '432');
  assert.equal(fallback.arrival, standard.arrival - 23);
  assert.equal(fallback.arrivalEstimated, true);
});

test('upcoming times are real epoch times and never represented as predictions', () => {
  const rows = getUpcomingSchedule(data, '1', new Date('2026-11-30T10:24:00Z'), { limit: 2 });
  assert.equal(rows.length, 2);
  assert.equal(rows[0].departureTime, Date.parse('2026-11-30T10:53:30Z'));
  assert.equal(rows[0].arrivalTime, Date.parse('2026-11-30T11:01:00Z'));
  assert.equal(rows[0].predicted, false);
  assert.equal(rows[0].serviceDate, '2026-11-30');
});

test('DST changes the UTC offset while keeping the same local schedule', () => {
  const summer = getUpcomingSchedule(data, '1', new Date('2027-06-01T09:00:00Z'), { limit: 1 });
  assert.equal(summer[0].departureTime, Date.parse('2027-06-01T09:23:30Z'));
  assert.equal(formatTime(summer[0].departureTime), '5:23 AM');
});

test('after the last trip, upcoming rows roll over to the next Eastern service date', () => {
  const rows = getUpcomingSchedule(data, '1', new Date('2026-12-01T03:30:00Z'), { limit: 1 });
  assert.equal(rows[0].serviceDate, '2026-12-01');
  assert.equal(rows[0].departureTime, Date.parse('2026-12-01T10:23:30Z'));
});

test('expired or future feeds do not invent upcoming trips', () => {
  const expired = getUpcomingSchedule(data, '1', new Date('2027-11-15T15:00:00Z'));
  assert.equal(expired.length, 0);
  assert.equal(expired.expired, true);
  const future = getUpcomingSchedule(data, '1', new Date('2026-11-14T15:00:00Z'));
  assert.equal(future.length, 0);
  assert.equal(future.notYetValid, true);
});

test('holiday exceptions are honored and prominently marked uncertain', () => {
  const christmas = getUpcomingSchedule(data, '1', new Date('2026-12-25T10:00:00Z'), { limit: 1 });
  // The producer explicitly adds service 1, despite DASH's posted weekend policy.
  assert.equal(christmas[0].departure, 5 * 3600 + 23 * 60 + 30);
  assert.equal(christmas[0].calendarUncertain, true);
  assert.match(christmas[0].calendarNote, /holiday/i);
  assert.equal(christmas.calendarUncertain, true);
});

test('formats wrap GTFS hours above 24 and handle invalid input', () => {
  assert.equal(formatClock(25 * 3600 + 5 * 60), '1:05 AM');
  assert.equal(formatClock(NaN), '—');
  assert.equal(formatTime(NaN), '—');
});
