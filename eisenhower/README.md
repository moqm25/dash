# Eisenhower · DASH 32

Your commute in one compact view: arrivals, bus GPS positions, the route, nearby stops, walking directions, service alerts, and a full timetable. The default trip is 4926 Eisenhower Av to Eisenhower Av + Hoffman St (Eisenhower Av Sta). The large swap control selects the correct stop on the opposite side of the street, and remembers the last direction on your device.

## Host on GitHub Pages

The dashboard is a static HTML/CSS/JavaScript app. The repository-root `index.html` redirects to `eisenhower/public/` on the same site. Relative asset and timetable URLs work under a GitHub project path such as `/dash/`. The `.nojekyll` file at the repository root enables direct static serving.

In the GitHub repository, select **Settings → Pages → Deploy from a branch**, choose the branch containing these files, and select **/ (root)**. No build step, backend, ChatGPT account, or other hosting service is needed. Live arrivals are fetched directly from DASH, whose public endpoints allow cross-origin browser requests.

## Run locally

Requires Node.js 18 or newer. There are no npm dependencies.

```sh
npm run dev
```

Open http://127.0.0.1:4173. This serves the static frontend for development. Any static HTTP server also works; for example, run `python3 -m http.server 8000` from the repository root and open http://localhost:8000. Use HTTP rather than opening a `file://` URL so browsers can load JavaScript modules and timetable JSON.

## Data and accuracy

- Live arrivals, vehicle positions, and alerts come directly from DASH Tracker’s public SIRI endpoints using credential-free CORS requests in the browser. The browser refreshes every 20 seconds while visible. Responses and individual predictions older than two minutes are not displayed as live. The same adapter is shared with the optional local API, but GitHub Pages does not use that API.
- A vendored Leaflet map displays official GTFS route geometry and stop coordinates over OpenStreetMap tiles. Tap stops for their IDs and Google Maps walking directions. The countdown, highlighted marker, and location summary refer to the same bus, matched by vehicle and trip ID before pickup. Other buses that have passed pickup are muted and labeled; an unlocated next bus never borrows another bus's GPS. Destination arrows point directly toward the named commute endpoint.
- On phones, the location summary sits above the map. Choose **Move map** for deliberate panning, then **My trip** to recenter and return to normal page scrolling. Important text and controls are larger, and the walking link sits beside the pickup details. Small screens can still scroll; the layout preserves readable text and useful map space.
- The timetable is extracted from [DASH’s official GTFS feed](https://www.dashbus.com/google_transit.zip), version S1000245, valid November 15, 2026 through November 14, 2027. Intermediate stop times are interpolated estimates. Scheduled times are always labeled separately from live predictions.
- The GTFS holiday exceptions conflict with DASH’s posted holiday policy. The app flags affected dates for confirmation and does not label a typical timetable departure as a confirmed next trip on those dates. It also rejects expired timetable data for upcoming departures.
- As verified November 30, 2026, the return stop at 5001 Eisenhower Av is closed. While the live closure remains active, the app uses Warburton St as a nearby alighting option and supplies a walking link to 4926. The map’s dashed walking connection is schematic, not a measured walking route. Current alerts determine whether to keep this alternative. A dated alert snapshot is available when the tracker cannot be reached.
- Destination arrival times combine the boarding estimate and the published ride duration. They are estimates, not live predictions for the destination.

Data sources: [DASH Tracker](https://tracker.dashbus.com/tracker/m/?q=1_32), [official Route 32 PDF](https://www.dashbus.com/wp-content/uploads/Time-Tables_11-15_Line-32.pdf), [DASH Ride Guide](https://www.dashbus.com/rideguide).

## Validate

```sh
npm test
```

GitHub Pages serves the source files directly. There is no required build or install step. `npm run build` remains available only for the optional legacy Cloudflare Worker hosting target and is not used by GitHub Pages.

The tests cover GitHub project paths, direct browser requests, Eastern service days and DST, schedules and closures, stale data, vehicle identity, passed-pickup filtering, touch-map interaction, responsive resizing, endpoint labels, and the optional server API. The mobile update was visually checked in native Firefox at 390 × 844, 375 × 812, and 320 × 568 browser viewports, including live data, the return direction, map controls, narrow-screen scrolling, and the timetable. Desktop layout was also inspected. This does not replace testing on a physical iPhone.

## Refresh the timetable

Download a fresh GTFS archive, then extract and inspect the changes before committing them:

```sh
curl -fL https://www.dashbus.com/google_transit.zip -o /tmp/dash-latest.zip
python3 scripts/extract-gtfs.py /tmp/dash-latest.zip public/route-data.json
npm test
```

The extractor intentionally fails if the route’s stop order no longer matches the commute assumptions. Check current stop IDs, closures, calendar policy, and the official PDF URL when refreshing.

## Third-party assets

Leaflet 1.9.4 is vendored under its BSD 2-Clause license in `public/vendor/LEAFLET-LICENSE.txt`. OpenStreetMap attribution remains visible on the map. DM Sans is loaded from Google Fonts with a local system font fallback. No bus data, API keys, or user location are fabricated or stored in the frontend.
