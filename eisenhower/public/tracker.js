/** Public DASH Tracker SIRI adapter, shared by browsers and the optional server. */
const ROOT = 'https://tracker.dashbus.com/onebusaway-api-webapp/siri/';
const ROUTE = '1_32';
const ORIGINS = { 1: '1_506', 0: '1_280' };
const MAX_AGE = 120_000;
const TIMEOUT = 12_000;

const list = value => Array.isArray(value) ? value : value ? [value] : [];
const epoch = value => {
  if (!value) return null;
  const time = typeof value === 'number' ? value : Date.parse(value);
  return Number.isFinite(time) ? time : null;
};
const num = value => value === null || value === undefined || value === '' ? null : Number.isFinite(Number(value)) ? Number(value) : null;
const label = value => typeof value === 'string' ? value : value?.value || '';
const fresh = (time, now) => time !== null && now - time <= MAX_AGE && time - now < MAX_AGE;

async function fetchSiri(endpoint, params) {
  const url = new URL(endpoint, ROOT);
  url.search = new URLSearchParams({ key: 'OBAKEY', OperatorRef: '1', LineRef: '32', ...params });
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TIMEOUT);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
      // DASH permits browser access with Access-Control-Allow-Origin: *.
      mode: 'cors',
      credentials: 'omit',
      cache: 'no-store',
    });
    if (!response.ok) throw new Error(`DASH Tracker returned HTTP ${response.status}`);
    const json = await response.json();
    const delivery = json?.Siri?.ServiceDelivery;
    if (!delivery) throw new Error('DASH Tracker returned an unexpected response');
    return delivery;
  } finally {
    clearTimeout(timeout);
  }
}

function parseAlerts(deliveries) {
  const unique = new Map();
  for (const delivery of deliveries.filter(Boolean)) {
    for (const exchange of list(delivery.SituationExchangeDelivery)) {
      for (const alert of list(exchange?.Situations?.PtSituationElement)) {
        const routes = list(alert?.Affects?.VehicleJourneys?.AffectedVehicleJourney).map(item => label(item.LineRef));
        if (routes.length && !routes.includes(ROUTE)) continue;
        const title = label(alert.Summary);
        const text = label(alert.Description);
        if (!title && !text) continue;
        const stopIds = list(alert?.Affects?.StopPoints?.AffectedStopPoint).map(item => label(item.StopPointRef)).filter(Boolean);
        unique.set(`${title}|${text}`, { title, text, stopIds });
      }
    }
  }
  return [...unique.values()];
}

/**
 * direction 1: 4926 Eisenhower Av → Eisenhower station.
 * direction 0: Hoffman St westbound → Eisenhower Av westbound.
 * A successful empty feed is distinct from an unavailable or stale source.
 */
export async function getLiveData(direction, now = Date.now()) {
  const selectedDirection = Number(direction) === 0 ? 0 : 1;
  const stopId = ORIGINS[selectedDirection];
  const [stopResult, vehicleResult] = await Promise.allSettled([
    fetchSiri('stop-monitoring.json', { MonitoringRef: stopId.split('_')[1] }),
    fetchSiri('vehicle-monitoring.json', { ShowRawLocation: 'true' }),
  ]);
  const stopData = stopResult.status === 'fulfilled' ? stopResult.value : null;
  const vehicleData = vehicleResult.status === 'fulfilled' ? vehicleResult.value : null;
  const sourceTime = epoch(stopData?.ResponseTimestamp ?? vehicleData?.ResponseTimestamp);
  const stopDeliveries = list(stopData?.StopMonitoringDelivery);
  const vehicleDeliveries = list(vehicleData?.VehicleMonitoringDelivery);
  const stopUsable = stopData && stopDeliveries.length > 0 && !stopDeliveries.some(item => item.Status === false) && fresh(epoch(stopData.ResponseTimestamp), now);
  const vehiclesUsable = vehicleData && vehicleDeliveries.length > 0 && !vehicleDeliveries.some(item => item.Status === false) && fresh(epoch(vehicleData.ResponseTimestamp), now);
  const arrivals = [];
  const vehicles = [];

  if (stopUsable) {
    for (const delivery of stopDeliveries) {
      for (const visit of list(delivery.MonitoredStopVisit)) {
        const journey = visit.MonitoredVehicleJourney;
        const call = journey?.MonitoredCall;
        if (!journey || journey.LineRef !== ROUTE || Number(journey.DirectionRef) !== selectedDirection || call?.StopPointRef !== stopId) continue;
        const recordedAt = epoch(visit.RecordedAtTime);
        const scheduledTime = epoch(call.AimedArrivalTime);
        const expectedTime = epoch(call.ExpectedArrivalTime);
        const predicted = journey.Monitored === true && expectedTime !== null && fresh(recordedAt, now);
        const arrivalTime = predicted ? expectedTime : scheduledTime;
        if (arrivalTime === null || arrivalTime < now - 60_000) continue;
        const departureEstimate = predicted ? epoch(call.ExpectedDepartureTime) : epoch(call.AimedDepartureTime);
        const previousTrip = journey.ProgressStatus === 'prevTrip';
        const stopsFromCall = num(call.Extensions?.Distances?.StopsFromCall);
        arrivals.push({
          tripId: label(journey.FramedVehicleJourneyRef?.DatedVehicleJourneyRef),
          vehicleId: label(journey.VehicleRef),
          predicted,
          arrivalTime,
          scheduledTime,
          departureTime: departureEstimate !== null && departureEstimate >= arrivalTime - 60_000 ? departureEstimate : arrivalTime,
          destination: label(journey.DestinationName),
          delaySeconds: predicted && scheduledTime !== null ? Math.round((arrivalTime - scheduledTime) / 1000) : null,
          stopsAway: !previousTrip && stopsFromCall !== null && stopsFromCall >= 0 ? stopsFromCall : null,
          distanceMeters: !previousTrip ? num(call.Extensions?.Distances?.DistanceFromCall) : null,
          recordedAt,
          progress: previousTrip ? 'previous-trip' : label(journey.ProgressRate),
          stale: journey.Monitored === true && !fresh(recordedAt, now),
        });
      }
    }
  }

  if (vehiclesUsable) {
    for (const delivery of vehicleDeliveries) {
      for (const activity of list(delivery.VehicleActivity)) {
        const journey = activity.MonitoredVehicleJourney;
        if (!journey || journey.LineRef !== ROUTE || Number(journey.DirectionRef) !== selectedDirection || journey.Monitored !== true || journey.ProgressRate === 'unknown') continue;
        const recordedAt = epoch(activity.RecordedAtTime);
        const lat = num(journey.VehicleLocation?.Latitude);
        const lon = num(journey.VehicleLocation?.Longitude);
        if (!fresh(recordedAt, now) || lat === null || lon === null || lat < -90 || lat > 90 || lon < -180 || lon > 180) continue;
        vehicles.push({
          id: label(journey.VehicleRef),
          lat,
          lon,
          bearing: num(journey.Bearing),
          direction: selectedDirection,
          tripId: label(journey.FramedVehicleJourneyRef?.DatedVehicleJourneyRef),
          recordedAt,
          stopId: label(journey.MonitoredCall?.StopPointRef),
          stopName: label(journey.MonitoredCall?.StopPointName),
          progress: label(journey.ProgressRate),
          destination: label(journey.DestinationName),
        });
      }
    }
  }

  arrivals.sort((a, b) => a.arrivalTime - b.arrivalTime);
  const errors = [];
  if (!stopUsable) errors.push(stopResult.status === 'rejected' ? 'Arrival predictions could not be reached.' : 'Arrival predictions are stale or temporarily unavailable.');
  if (!vehiclesUsable) errors.push(vehicleResult.status === 'rejected' ? 'Vehicle locations could not be reached.' : 'Vehicle locations are stale or temporarily unavailable.');
  return {
    fetchedAt: Date.now(),
    sourceTime,
    status: stopUsable ? 'live' : 'unavailable',
    arrivals,
    vehicles,
    alerts: parseAlerts([stopData, vehicleData]),
    stopId,
    direction: selectedDirection,
    locationsAvailable: Boolean(vehiclesUsable),
    ...(errors.length ? { error: errors.join(' ') } : {}),
  };
}
