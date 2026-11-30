#!/usr/bin/env python3
"""Extract public DASH Route 32 GTFS into a browser-friendly JSON file.

Usage: python3 extract-dash-route32.py [input.zip] [output.json]
If input.zip is omitted, the current official DASH feed is downloaded.
Stop times marked timepoint=0 are interpolated schedule estimates, not live ETAs.
Raw calendar exceptions are retained without correction; see calendarNote.
"""
import csv
import io
import json
import sys
import urllib.request
import zipfile
from collections import defaultdict
from pathlib import Path

SOURCE = 'https://www.dashbus.com/google_transit.zip'
input_path = Path(sys.argv[1]) if len(sys.argv) > 1 else Path('/tmp/dash-gtfs.zip')
output_path = Path(sys.argv[2]) if len(sys.argv) > 2 else Path('/tmp/dash-route32-data.json')
if not input_path.exists():
    urllib.request.urlretrieve(SOURCE, input_path)
with zipfile.ZipFile(input_path) as z:
    def read(name):
        file = next(n for n in z.namelist() if n.endswith('/'+name) or n == name)
        return list(csv.DictReader(io.TextIOWrapper(z.open(file), encoding='utf-8-sig')))
    trips = {r['trip_id']:r for r in read('trips.txt') if r['route_id']=='32'}
    stops = {r['stop_id']:r for r in read('stops.txt')}
    times = defaultdict(list)
    for r in read('stop_times.txt'):
        if r['trip_id'] in trips:
            times[r['trip_id']].append(r)
    for a in times.values():
        a.sort(key=lambda x:int(x['stop_sequence']))
    shapes = defaultdict(list)
    shape_ids = {t['shape_id'] for t in trips.values()}
    for r in read('shapes.txt'):
        if r['shape_id'] in shape_ids:
            shapes[r['shape_id']].append(r)
    result = {
        'source':SOURCE,
        'scheduleUrl':'https://www.dashbus.com/wp-content/uploads/Time-Tables_11-15_Line-32.pdf',
        'alertsUrl':'https://tracker.dashbus.com/tracker/m/?q=1_32',
        'timezone':'America/New_York',
        'route':next(r for r in read('routes.txt') if r['route_id']=='32'),
        'feed':read('feed_info.txt')[0],
        'calendar':read('calendar.txt'),
        'exceptions':read('calendar_dates.txt'),
        'calendarNote':'The producer calendar_dates adds weekday service and removes weekend service on listed federal holidays. This conflicts with the official DASH Ride Guide weekend-holiday policy; retain the source exceptions for transparency and verify holiday service with DASH.',
        'timeNote':'Intermediate timepoint=0 stop times are interpolated scheduled estimates. They are not live arrivals.',
        'directions':{}
    }
    for d in ['1','0']:
        tt = [t for t in trips.values() if t['direction_id']==d]
        exemplar = tt[0]
        seq = times[exemplar['trip_id']]
        stopseq = [
            {'id':s['stop_id'],'code':stops[s['stop_id']]['stop_code'],
             'name':stops[s['stop_id']]['stop_name'],
             'lat':float(stops[s['stop_id']]['stop_lat']),
             'lon':float(stops[s['stop_id']]['stop_lon']),
             'sequence':int(s['stop_sequence']), 'timepoint':int(s['timepoint'])}
            for s in seq
        ]
        canonical_ids = [s['id'] for s in stopseq]
        for t in tt:
            if [s['stop_id'] for s in times[t['trip_id']]] != canonical_ids:
                raise ValueError('Route variant detected; do not align times by index: '+t['trip_id'])
        origin = '506' if d=='1' else '280'
        destination = '786' if d=='1' else '508'
        fallback = None if d=='1' else '432'
        i = canonical_ids.index(origin)
        j = canonical_ids.index(destination)
        k = canonical_ids.index(fallback) if fallback else None
        schedules = {}
        for service in ['1','2']:
            rows = []
            for t in tt:
                if t['service_id'] != service:
                    continue
                st = times[t['trip_id']]
                row = {'id':t['trip_id'],'block':t['block_id'],
                       'times':[s['departure_time'] for s in st],
                       'departure':st[i]['departure_time'],
                       'arrival':st[j]['arrival_time']}
                if k is not None:
                    row['fallbackArrival'] = st[k]['arrival_time']
                rows.append(row)
            schedules['weekday' if service=='1' else 'weekend'] = sorted(rows,key=lambda x:x['times'][0])
        coords = [[float(s['shape_pt_lat']),float(s['shape_pt_lon'])]
                  for s in sorted(shapes[exemplar['shape_id']],key=lambda x:int(x['shape_pt_sequence']))]
        result['directions'][d] = {
            'headsign':exemplar['trip_headsign'],'shapeId':exemplar['shape_id'],
            'originId':origin,'destinationId':destination,
            'fallbackDestinationId':fallback,
            'fallbackNote':None if d=='1' else '5001 Eisenhower Av (4000818) is listed closed on the tracker. Warburton St (4000723), the preceding westbound stop, is about 260 m from 4926 Eisenhower Av. Verify closure status from live alerts.',
            'stops':stopseq,'shape':coords,'schedules':schedules,
            'dayServices':{'monday':'weekday','tuesday':'weekday','wednesday':'weekday','thursday':'weekday','friday':'weekday','saturday':'weekend','sunday':'weekend'}
        }
output_path.write_text(json.dumps(result,separators=(',',':')))
print(f'Wrote {output_path} ({output_path.stat().st_size:,} bytes), {len(trips)} trips')
