/** Pure timetable helpers. All service dates and displayed times use Alexandria time. */
const ZONE = 'America/New_York';
const PARTS = new Intl.DateTimeFormat('en-US', {
  timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});
const CLOCK = new Intl.DateTimeFormat('en-US', {
  timeZone: ZONE, hour: 'numeric', minute: '2-digit',
});
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const HOLIDAY_NOTE = 'Holiday service needs confirmation: the GTFS exception uses a different service pattern from DASH’s posted holiday policy.';

const compact = value => String(value || '').replaceAll('-', '');
const iso = value => {
  const text = compact(value);
  return text.length === 8 ? `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6)}` : null;
};
const parseSeconds = value => {
  if (typeof value === 'number') return value;
  const parts = String(value).split(':').map(Number);
  return parts.length >= 2 && parts.every(Number.isFinite)
    ? parts[0] * 3600 + parts[1] * 60 + (parts[2] || 0) : NaN;
};

export function getDirection(data, direction = '1') {
  const aliases = {
    outbound: '1', eastbound: '1', 'to-station': '1', station: '1',
    inbound: '0', westbound: '0', home: '0', 'to-home': '0',
  };
  return data?.directions?.[aliases[direction] ?? String(direction)];
}

export function getServiceDay(date = new Date()) {
  const value = date instanceof Date ? date : new Date(date);
  if (!Number.isFinite(value.getTime())) throw new RangeError('Invalid date');
  const fields = Object.fromEntries(PARTS.formatToParts(value).map(p => [p.type, p.value]));
  const serviceDate = `${fields.year}-${fields.month}-${fields.day}`;
  const weekday = new Date(`${serviceDate}T12:00:00Z`).getUTCDay();
  return {
    date: serviceDate, serviceDate, weekday, weekdayName: DAYS[weekday],
    seconds: Number(fields.hour) * 3600 + Number(fields.minute) * 60 + Number(fields.second),
    dayKey: weekday === 0 || weekday === 6 ? 'weekend' : 'weekday',
  };
}

/** A typical service-day timetable, without calendar exceptions. */
export function getSchedule(data, direction, dayKey, { destinationClosed = false } = {}) {
  const route = getDirection(data, direction);
  if (!route) return [];
  const group = ['saturday', 'sunday', '2'].includes(String(dayKey)) ? 'weekend'
    : ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', '1'].includes(String(dayKey)) ? 'weekday' : dayKey;
  const fallback = destinationClosed && route.fallbackDestinationId;
  const destinationId = fallback || route.destinationId;
  return (route.schedules?.[group] || []).map(row => ({
    tripId: row.id,
    serviceId: row.serviceId || (group === 'weekday' ? '1' : '2'),
    departure: parseSeconds(row.departure),
    arrival: parseSeconds(fallback && row.fallbackArrival ? row.fallbackArrival : row.arrival),
    stopTimes: row.times?.map(parseSeconds),
    originId: route.originId, destinationId,
    destinationClosed: Boolean(fallback),
    departureEstimated: route.stops?.find(s => s.id === route.originId)?.timepoint !== 1,
    arrivalEstimated: route.stops?.find(s => s.id === destinationId)?.timepoint !== 1,
  })).filter(row => Number.isFinite(row.departure) && Number.isFinite(row.arrival))
    .sort((a, b) => a.departure - b.departure);
}

function addDays(serviceDate, amount) {
  const date = new Date(`${serviceDate}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
}

/** Convert local service seconds to epoch time, including DST and GTFS times above 24h. */
function easternEpoch(serviceDate, seconds) {
  const target = Date.parse(`${serviceDate}T00:00:00Z`) + seconds * 1000;
  let guess = target;
  for (let iteration = 0; iteration < 4; iteration++) {
    const local = getServiceDay(new Date(guess));
    const represented = Date.parse(`${local.serviceDate}T00:00:00Z`) + local.seconds * 1000;
    const correction = target - represented;
    guess += correction;
    if (correction === 0) break;
  }
  return guess;
}

function activeServices(data, serviceDate) {
  const dateKey = compact(serviceDate);
  const weekday = DAYS[new Date(`${serviceDate}T12:00:00Z`).getUTCDay()];
  const services = new Set((data.calendar || []).filter(row =>
    dateKey >= compact(row.start_date) && dateKey <= compact(row.end_date) && row[weekday] === '1'
  ).map(row => String(row.service_id)));
  const exceptions = (data.exceptions || []).filter(row => compact(row.date) === dateKey);
  for (const row of exceptions) {
    if (String(row.exception_type) === '1') services.add(String(row.service_id));
    if (String(row.exception_type) === '2') services.delete(String(row.service_id));
  }
  return { services, uncertain: exceptions.length > 0 };
}

/**
 * Upcoming scheduled trips, using the producer's calendar and exact exceptions.
 * Each entry is explicitly predicted:false. Array metadata also covers empty results.
 * calendarUncertain flags dates with the producer's conflicting holiday exceptions.
 */
export function getUpcomingSchedule(data, direction, now = new Date(), { destinationClosed = false, limit = 5 } = {}) {
  const instant = now instanceof Date ? now : new Date(now);
  const today = getServiceDay(instant);
  const result = [];
  const start = iso(data?.feed?.feed_start_date);
  const end = iso(data?.feed?.feed_end_date);
  const route = getDirection(data, direction);
  const count = Math.max(0, Math.floor(Number(limit) || 0));
  const expired = Boolean(end && today.serviceDate > end);
  const notYetValid = Boolean(start && today.serviceDate < start);
  const todayUncertain = (data?.exceptions || []).some(row => compact(row.date) === compact(today.serviceDate));
  Object.assign(result, {
    expired, notYetValid, available: Boolean(route && !expired && !notYetValid),
    validFrom: start, validUntil: end,
    calendarUncertain: todayUncertain,
    calendarNote: todayUncertain ? HOLIDAY_NOTE : null,
  });
  if (!route || expired || notYetValid || count === 0) return result;

  // Include yesterday for feeds with after-midnight times belonging to the previous service day.
  for (let offset = -1; offset <= 14; offset++) {
    const serviceDate = addDays(today.serviceDate, offset);
    if ((start && serviceDate < start) || (end && serviceDate > end)) continue;
    const { services, uncertain } = activeServices(data, serviceDate);
    const rows = ['weekday', 'weekend'].flatMap(key => getSchedule(data, direction, key, { destinationClosed }));
    for (const row of rows) {
      if (!services.has(String(row.serviceId))) continue;
      const departureTime = easternEpoch(serviceDate, row.departure);
      if (departureTime < instant.getTime()) continue;
      const arrivalSeconds = row.arrival < row.departure ? row.arrival + 86400 : row.arrival;
      result.push({
        ...row, departureTime, arrivalTime: easternEpoch(serviceDate, arrivalSeconds),
        predicted: false, serviceDate,
        calendarUncertain: uncertain, calendarNote: uncertain ? HOLIDAY_NOTE : null,
      });
    }
    if (result.length >= count) break;
  }
  result.sort((a, b) => a.departureTime - b.departureTime);
  result.splice(count);
  if (result.some(row => row.calendarUncertain)) {
    result.calendarUncertain = true;
    result.calendarNote = HOLIDAY_NOTE;
  }
  return result;
}

export function formatClock(seconds) {
  if (!Number.isFinite(Number(seconds))) return '—';
  const value = ((Math.floor(Number(seconds)) % 86400) + 86400) % 86400;
  const hour = Math.floor(value / 3600);
  const minute = Math.floor(value / 60) % 60;
  return `${hour % 12 || 12}:${String(minute).padStart(2, '0')} ${hour >= 12 ? 'PM' : 'AM'}`;
}

export function formatTime(epochMs) {
  const value = new Date(epochMs);
  return Number.isFinite(value.getTime()) ? CLOCK.format(value) : '—';
}
