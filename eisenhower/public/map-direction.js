export const COMMUTE_ENDPOINTS = {
  home: { lat: 38.802525, lon: -77.121925 },
  station: { lat: 38.801170, lon: -77.071393 },
};

const validDirection = value => value === 0 || value === 1 || value === '0' || value === '1';
const validPoint = point => Number.isFinite(point?.lat) && Number.isFinite(point?.lon) &&
  Math.abs(point.lat) <= 90 && Math.abs(point.lon) <= 180;
const mercatorY = latitude => {
  const clamped = Math.max(-85.05112878, Math.min(85.05112878, latitude));
  return Math.log(Math.tan(Math.PI / 4 + clamped * Math.PI / 360));
};

/** Point at the named destination on the north-up map, independent of GPS heading. */
export function getBusDirection(vehicle, direction = '1') {
  const selected = validDirection(vehicle?.direction) ? vehicle.direction : direction;
  const westbound = selected === 0 || selected === '0';
  const target = westbound ? COMMUTE_ENDPOINTS.home : COMMUTE_ENDPOINTS.station;
  const result = {
    bearing: westbound ? 270 : 90,
    label: westbound ? 'To 4926' : 'To station',
    description: westbound ? 'Heading toward 4926 Eisenhower Avenue' : 'Heading toward Eisenhower Avenue station',
  };
  if (!validPoint(vehicle)) return result;

  // Match Leaflet's Mercator projection so the arrow aims at the visible stop.
  const dx = (target.lon - vehicle.lon) * Math.PI / 180;
  const dy = mercatorY(target.lat) - mercatorY(vehicle.lat);
  if (Math.abs(dx) + Math.abs(dy) > 1e-12) {
    result.bearing = (Math.atan2(dx, dy) * 180 / Math.PI + 360) % 360;
  }
  return result;
}
