const MAX_AGE = 120_000;
const PICKUP_TOLERANCE_METERS = 50;
const METERS_PER_DEGREE = 111_320;

const validPoint = point => Number.isFinite(point?.lat) && Number.isFinite(point?.lon) &&
  Math.abs(point.lat) <= 90 && Math.abs(point.lon) <= 180;
const fresh = (timestamp, now) => Number.isFinite(timestamp) &&
  now - timestamp < MAX_AGE && timestamp - now < MAX_AGE;

function routeProjection(route) {
  const shape = Array.isArray(route?.shape) ? route.shape
    .filter(point => Array.isArray(point) && validPoint({ lat: point[0], lon: point[1] }))
    .map(point => ({ lat: point[0], lon: point[1] })) : [];
  const points = shape.length > 1 ? shape : (route?.stops || []).filter(validPoint);
  if (points.length < 2) return () => null;

  const reference = points[0];
  const longitudeScale = METERS_PER_DEGREE * Math.cos(reference.lat * Math.PI / 180);
  const xy = point => ({
    x: (point.lon - reference.lon) * longitudeScale,
    y: (point.lat - reference.lat) * METERS_PER_DEGREE,
  });
  const segments = [];
  let length = 0;
  for (let index = 1; index < points.length; index++) {
    const start = xy(points[index - 1]), end = xy(points[index]);
    const dx = end.x - start.x, dy = end.y - start.y;
    const segmentLength = Math.hypot(dx, dy);
    if (segmentLength === 0) continue;
    segments.push({ start, dx, dy, length: segmentLength, offset: length });
    length += segmentLength;
  }

  // Project onto segments rather than snapping to vertices, so progress remains
  // accurate when a GPS position lies between widely spaced shape points.
  return point => {
    if (!validPoint(point)) return null;
    const position = xy(point);
    let closestDistance = Infinity, progress = null;
    for (const segment of segments) {
      const fraction = Math.max(0, Math.min(1,
        ((position.x - segment.start.x) * segment.dx + (position.y - segment.start.y) * segment.dy) /
        (segment.length * segment.length)));
      const distance = Math.hypot(
        position.x - segment.start.x - fraction * segment.dx,
        position.y - segment.start.y - fraction * segment.dy,
      );
      if (distance < closestDistance) {
        closestDistance = distance;
        progress = segment.offset + fraction * segment.length;
      }
    }
    return progress;
  };
}

/**
 * Identify the vehicle belonging to the next boarding prediction. Other nearby
 * buses never substitute for it: a bus past pickup has already been missed.
 * `progress` is metres along the ordered route, or null when geometry is absent.
 */
export function getVehicleContext(vehicles, firstArrival, route, now = Date.now()) {
  const project = routeProjection(route);
  const stops = route?.stops || [];
  const origin = stops.find(stop => String(stop.id) === String(route?.originId));
  const destination = stops.find(stop => String(stop.id) === String(route?.destinationId));
  const originProgress = project(origin), destinationProgress = project(destination);
  const arrivalTimestamp = firstArrival?.recordedAt;
  const arrivalStale = firstArrival?.stale === true ||
    (arrivalTimestamp !== null && arrivalTimestamp !== undefined && !fresh(arrivalTimestamp, now));
  const canMatch = firstArrival && firstArrival.vehicleId !== null && firstArrival.vehicleId !== undefined &&
    String(firstArrival.vehicleId) !== '' && !arrivalStale &&
    !['previous-trip', 'prevTrip'].includes(firstArrival.progress);

  let nextVehicle = null;
  const contexts = (Array.isArray(vehicles) ? vehicles : [])
    .filter(vehicle => validPoint(vehicle) && fresh(vehicle.recordedAt, now))
    .map(vehicle => {
      const progress = project(vehicle);
      const passed = progress !== null && originProgress !== null &&
        progress > originProgress + PICKUP_TOLERANCE_METERS;
      const onCommute = progress !== null && originProgress !== null && destinationProgress !== null &&
        progress >= originProgress - PICKUP_TOLERANCE_METERS &&
        progress <= destinationProgress + PICKUP_TOLERANCE_METERS;
      const matches = canMatch && !passed && String(vehicle.id) === String(firstArrival.vehicleId) &&
        (!firstArrival.tripId || String(vehicle.tripId) === String(firstArrival.tripId));
      const role = matches && !nextVehicle ? 'next' : passed ? 'passed' : 'other';
      if (role === 'next') nextVehicle = vehicle;
      return { vehicle, role, onCommute, progress };
    });

  return { nextVehicle, vehicles: contexts, unlocatedNext: Boolean(firstArrival && !nextVehicle) };
}
