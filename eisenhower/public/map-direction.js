const radians = degrees => degrees * Math.PI / 180;
const validPoint = point => Array.isArray(point) && point.length >= 2 &&
  Number.isFinite(point[0]) && Number.isFinite(point[1]) &&
  Math.abs(point[0]) <= 90 && Math.abs(point[1]) <= 180;
const validDirection = value => value === 0 || value === 1 || value === '0' || value === '1';

function pointDistance(a, b) {
  return Math.hypot(a[0] - b[0], (a[1] - b[1]) * Math.cos(radians(a[0])));
}

function bearingBetween(a, b) {
  const lat1 = radians(a[0]), lat2 = radians(b[0]), delta = radians(b[1] - a[1]);
  const angle = Math.atan2(Math.sin(delta) * Math.cos(lat2),
    Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(delta));
  return (angle * 180 / Math.PI + 360) % 360;
}

/** Clockwise bearing from north, plus the commute destination for a bus marker. */
export function getBusDirection(vehicle, route, direction = '1') {
  const selected = validDirection(vehicle?.direction) ? vehicle.direction : direction;
  const westbound = selected === 0 || selected === '0';
  const result = {
    bearing: westbound ? 270 : 90,
    label: westbound ? 'To 4926' : 'To station',
    description: westbound ? 'Heading toward 4926 Eisenhower Avenue' : 'Heading toward Eisenhower Avenue station',
  };
  if (typeof vehicle?.bearing === 'number' && Number.isFinite(vehicle.bearing) && vehicle.bearing >= 0 && vehicle.bearing <= 360) {
    result.bearing = vehicle.bearing % 360;
    return result;
  }

  const location = [vehicle?.lat, vehicle?.lon];
  const points = Array.isArray(route?.shape) ? route.shape.filter(validPoint) : [];
  if (!validPoint(location) || points.length < 2) return result;
  let nearest = 0;
  points.forEach((point, index) => {
    if (pointDistance(location, point) < pointDistance(location, points[nearest])) nearest = index;
  });

  // Use the ordered shape, looking ahead about ten metres to avoid tiny segment noise.
  let next = nearest;
  for (let index = nearest + 1; index < points.length; index++) {
    if (pointDistance(points[nearest], points[index]) === 0) continue;
    next = index;
    if (pointDistance(points[nearest], points[index]) >= .00009) break;
  }
  if (next !== nearest) {
    result.bearing = bearingBetween(points[nearest], points[next]);
    return result;
  }
  // At the route's end, retain the direction of the final nonzero segment.
  for (let index = nearest - 1; index >= 0; index--) {
    if (pointDistance(points[index], points[nearest]) === 0) continue;
    result.bearing = bearingBetween(points[index], points[nearest]);
    break;
  }
  return result;
}
