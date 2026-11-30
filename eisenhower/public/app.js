import { getDirection, getServiceDay, getSchedule, getUpcomingSchedule, formatClock, formatTime } from './schedule.js';
import { getLiveData } from './tracker.js';
import { getBusDirection, COMMUTE_ENDPOINTS } from './map-direction.js';
import { getVehicleContext } from './bus-selection.js';

const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const paths = {
  bus:'M7 17h10M5 13h14M6 5h12M6 3h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM7 19v2m10-2v2M7 16h.01M17 16h.01M4 7H2v5m18-5h2v5',
  radar:'M12 12l6-6M12 3a9 9 0 1 0 9 9M12 7a5 5 0 1 0 5 5M12 11a1 1 0 1 0 1 1',
  calendar:'M8 2v4m8-4v4M3 9h18M5 4h14a2 2 0 0 1 2 2v14H3V6a2 2 0 0 1 2-2ZM7 13h2m4 0h2m-8 4h2m4 0h2',
  refresh:'M20 7v5h-5M4 17v-5h5M5.5 6a8 8 0 0 1 13 0L20 8M4 16l1.5 2a8 8 0 0 0 13 0',
  'arrow-right':'M4 12h16m-6-6 6 6-6 6',
  'arrow-up-right':'M6 18 18 6M6 6h12v12',
  'arrow-down':'M12 4v16m-6-6 6 6 6-6',
  'arrow-up':'M12 20V4m-6 6 6-6 6 6',
  swap:'M3 7h17m-4-4 4 4-4 4M21 17H4m4-4-4 4 4 4',
  clock:'M12 8v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z',
  stops:'M6 4v16M18 4v16M3 7h6m6 10h6M6 3a1 1 0 1 0 0 2 1 1 0 0 0 0-2Zm12 16a1 1 0 1 0 0 2 1 1 0 0 0 0-2Z',
  walk:'M13 5a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM10 21l2-7-3-3 2-4 3 1 2 4h4M9 7l-3 5H3m8 1 5 4 1 5',
  alert:'m12 3 10 18H2L12 3Zm0 6v5m0 3h.01',
  info:'M12 11v6m0-10h.01M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z',
  'chevron-right':'m9 5 7 7-7 7',
  expand:'M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5',
  locate:'M12 2v3m0 14v3M2 12h3m14 0h3M18 12a6 6 0 1 1-12 0 6 6 0 0 1 12 0ZM12 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z',
  list:'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',
  close:'m6 6 12 12M6 18 18 6',
  map:'m3 6 6-3 6 3 6-3v15l-6 3-6-3-6 3V6Zm6-3v15m6-12v15',
};
const icon = name => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[name] || paths.info}"/></svg>`;
function hydrateIcons(root = document) { root.querySelectorAll('[data-icon]').forEach(el => el.innerHTML = icon(el.dataset.icon)); }
hydrateIcons();

let savedDirection = '1';
try { savedDirection = localStorage.getItem('eisenhower-direction') === '0' ? '0' : '1'; } catch {}
const state = {direction:savedDirection, data:null, live:null, lastSuccess:null, lastAttempt:0, request:0, busy:false, day:getServiceDay().dayKey==='weekend'?(getServiceDay().weekday===0?'sunday':'saturday'):'weekday', view:'live', destinationClosed:true, map:null, mapRoute:null, mapVehicles:null, mapStops:null, selectedVehicle:null, lastMapDirection:null, selectedStop:null, alertSnapshot:true, alertCache:null, alertsVerifiedAt:null, timer:null, vehicleSignature:null, autoFitLive:true, mapCoarse:false, mapInteractive:false};
const HOME = COMMUTE_ENDPOINTS.home;
const snapshotAlerts = [
  {title:'Temporary Bus Stop Closure on Line 32',text:'The bus stop at 5001 Eisenhower Av (4000818) is closed due to nearby construction until further notice.',stopIds:['1_508']},
  {title:'Temporary Stop Closure on Line 32',text:'The eastbound stop at Eisenhower Av + Cameron Parke Ct (4000989) is closed due to nearby construction. Check DASH for reopening.',stopIds:['1_593']},
];
function route() { return getDirection(state.data,state.direction); }
function origin() { return route()?.stops.find(s=>s.id===route().originId); }
function destination() { const r=route(); return r?.stops.find(s=>s.id===(state.direction==='0'&&state.destinationClosed?r.fallbackDestinationId:r.destinationId)); }
function segment() { const r=route(); if(!r)return []; return r.stops.slice(r.stops.indexOf(origin()),r.stops.indexOf(destination())+1); }
function alerts() { return state.alertCache ?? snapshotAlerts; }
function isClosed(stop) { return alerts().some(a=>/clos/i.test(a.title+' '+a.text)&&(a.stopIds?.some(id=>id===`1_${stop.id}`||id===stop.id||id===stop.code)||a.text.includes(stop.code))); }
function navigateUrl(stop) { return `https://www.google.com/maps/dir/?api=1&destination=${stop.lat},${stop.lon}&travelmode=walking`; }
function isLiveFresh() { const age=Date.now()-state.live?.sourceTime; return state.live?.status==='live'&&Number.isFinite(state.live.sourceTime)&&age>=-120_000&&age<120_000; }
function prettyStop(stop) {
  if(!stop)return '';
  return stop.name.replace('Eisenhower Av + ','').replace('Eisenhower Av','Eisenhower').replace('Vola Lawson Animal Shelter','Animal shelter').replace('Cameron Run Regional Park','Cameron Run Park').replace(' (Eisenhower Av Sta)','');
}
function toast(message) { $('#toast').textContent=message;$('#toast').hidden=false;clearTimeout(state.timer);state.timer=setTimeout(()=>$('#toast').hidden=true,3500); }

function renderJourney() {
  if(!state.data)return;
  const east=state.direction==='1',o=origin(),d=destination();
  $('#origin-name').textContent=east?o.name:'Eisenhower Avenue station';
  $('#origin-detail').textContent=east?'Eastbound pickup':'Hoffman St · Westbound pickup';
  $('#destination-name').textContent=east?'Eisenhower Avenue station':'4926 Eisenhower Av';
  $('#destination-detail').textContent=east?'Hoffman St · Metro connection':state.destinationClosed?'Warburton St + walk to 4926':'5001 Eisenhower Av · Opposite 4926';
  $('#map-direction').textContent=east?'To station':'To 4926';
  $('#swap').setAttribute('aria-label',east?'Swap direction, go back to 4926 Eisenhower Avenue':'Swap direction, go to Eisenhower Avenue station');
  $('#walk-link').href=navigateUrl(o);
  $('#walk-link').setAttribute('aria-label',`Walking directions to your pickup at ${o.name}`);
  $('#arrival-place').textContent=east?'At station':state.destinationClosed?'At Warburton':'At return stop';
  $('#ride-stops').textContent=`${Math.max(0,segment().filter(s=>!isClosed(s)).length-1)} stops${east?'':state.destinationClosed?' + walk':''}`;
  $('#alert-count').textContent=alerts().length;
  $('#service-notice').hidden=alerts().length===0;
  $('#service-notice-text').textContent=!east&&state.destinationClosed?'Return stop closed. Use Warburton.':alerts().some(a=>a.text.includes('4000989'))?'1 stop skipped · Your pickup is open':`${alerts().length} Route 32 service ${alerts().length===1?'alert':'alerts'}`;
  renderTimeline();renderSchedule();drawMap();
}

function upcoming() {
  if(!state.data)return [];
  const now=Date.now(), schedule=getUpcomingSchedule(state.data,state.direction,new Date(now),{destinationClosed:state.destinationClosed,limit:6});
  const tracked=(isLiveFresh()?state.live.arrivals:[]).filter(a=>a.arrivalTime>=now-30_000&&(!a.predicted||(a.recordedAt&&now-a.recordedAt<120_000))).map(a=>({...a,boardingTime:a.arrivalTime,kind:a.predicted?'live':'scheduled'}));
  const result=[...tracked];
  for(const row of schedule){
    if(result.some(a=>a.tripId===row.tripId||a.tripId?.endsWith('_'+row.tripId)||Math.abs(a.scheduledTime-row.departureTime)<60_000||Math.abs(a.boardingTime-row.departureTime)<180_000))continue;
    result.push({...row,boardingTime:row.departureTime,kind:'scheduled',fromTimetable:true});
  }
  result.sort((a,b)=>a.boardingTime-b.boardingTime);
  // A live prediction replaces its timetable entry even when it is substantially delayed.
  return Object.assign(result.slice(0,5),{calendarUncertain:schedule.calendarUncertain,expired:schedule.expired,notYetValid:schedule.notYetValid});
}
function tripDuration(arrival) {
  const rows=getSchedule(state.data,state.direction,getServiceDay().dayKey,{destinationClosed:state.destinationClosed});
  const match=rows.find(r=>arrival?.tripId===r.tripId||arrival?.tripId?.endsWith('_'+r.tripId)||(arrival?.scheduledTime&&Math.abs(r.departure-getServiceDay(arrival.scheduledTime).seconds)<60));
  const row=match||rows[0];
  return row?Math.round((row.arrival-row.departure)/60):null;
}
function renderArrivals() {
  if(!state.data)return;
  const items=upcoming(),first=items[0],now=Date.now();
  const connected=isLiveFresh(),live=first?.predicted===true;
  $('#connection-dot').className=`status-dot ${connected?'live':state.lastAttempt?'error':''}`;
  $('#connection-status').textContent=connected?'Connected to DASH':state.lastAttempt?'Timetable available · Tracker offline':'Connecting to DASH';
  $('#arrival-mode').textContent=live?'LIVE ARRIVAL':first?'SCHEDULED':'NO DEPARTURES';
  $('#arrival-mode').classList.toggle('live',live);
  const duration=tripDuration(first);
  $('#ride-duration').textContent=duration?`≈ ${duration} min`:'See timetable';
  $('#ride-arrival').textContent=first&&duration?`≈ ${formatTime(first.boardingTime+duration*60_000)}`:'Unavailable';
  $('#next-bus-identity').textContent=first?.vehicleId?`Bus ${first.vehicleId.replace(/^1_/,'')}`:first?'Scheduled departure':'No upcoming service';
  if(!first){
    $('#next-arrival').innerHTML=`<div class="arrival-time compact"><span>${items.expired?'Timetable expired':'No departures'}</span></div><p class="arrival-caption">${items.expired?'Check DASH for the updated timetable.':items.notYetValid?'The published timetable has not started yet.':'Check the official tracker for service updates.'}</p>`;
    $('#following-arrivals').innerHTML='<p class="arrival-caption">No upcoming trips in the published service calendar.</p>';
  }else{
    const mins=Math.max(0,Math.ceil((first.boardingTime-now)/60000)),sameDate=getServiceDay(first.boardingTime).serviceDate===getServiceDay(now).serviceDate;
    const display=mins<100?(mins===0?'Due':mins):formatTime(first.boardingTime);
    const clockDisplay=mins>=100;
    let caption=`Pickup ${sameDate?'at':'tomorrow at'} <strong>${formatTime(first.boardingTime)}</strong>`;
    if(live&&first.stopsAway!==null&&first.stopsAway!==undefined)caption+=`<span class="arrival-tag">${first.stopsAway===0?'At your pickup':`${first.stopsAway} stops before pickup`}</span>`;
    else if(first.progress==='previous-trip')caption+='<span class="arrival-tag">Finishing previous trip</span>';
    else if(!live)caption+='<span class="arrival-tag">Timetable estimate</span>';
    if(items.calendarUncertain&&!live)caption='<strong>Holiday schedule unconfirmed.</strong> Check official DASH service.';
    $('#next-arrival').innerHTML=`<div class="arrival-time ${clockDisplay?'compact':''}"><span>${escape(display)}</span>${clockDisplay||mins===0?'':'<small>min</small>'}</div><p class="arrival-caption">${caption}</p>`;
    $('#following-arrivals').innerHTML=items.slice(1,3).map(item=>{
      const wait=Math.max(0,Math.ceil((item.boardingTime-now)/60_000));
      const tomorrow=getServiceDay(item.boardingTime).serviceDate!==getServiceDay(now).serviceDate;
      return `<div class="following-row"><span class="mini-route">32</span><span class="following-time">${formatTime(item.boardingTime)}</span><span class="following-type">${tomorrow?'Tomorrow · ':''}${item.predicted?'Live prediction':'Scheduled'}</span><strong>${wait<100?`${wait} min`:tomorrow?'Next day':''}</strong></div>`;
    }).join('')||'<p class="arrival-caption">Last published trip for this service day.</p>';
  }
  const age=state.lastSuccess?Math.max(0,Math.floor((now-state.lastSuccess)/1000)):null;
  $('#updated-at').textContent=connected&&age!==null?`Updated ${age<5?'just now':`${age}s ago`}`:state.busy?'Connecting to DASH…':'Live offline · Scheduled times';
  renderVehicles(items[0]);
}

async function refresh({manual=false}={}) {
  if(!state.data||state.busy)return;
  const request=++state.request,direction=state.direction;
  state.busy=true;state.lastAttempt=Date.now();$('#refresh').classList.add('loading');$('#refresh').disabled=true;
  try{
    const payload=await getLiveData(direction);
    if(request!==state.request||direction!==state.direction)return;
    state.live=payload;
    if(payload.status==='live'||payload.locationsAvailable){
      state.lastSuccess=Date.now();state.alertSnapshot=false;state.alertCache=payload.alerts||[];state.alertsVerifiedAt=Date.now();
      state.destinationClosed=(payload.alerts||[]).some(a=>/clos/i.test(a.title+' '+a.text)&&(a.stopIds?.includes('1_508')||a.text.includes('4000818')||a.text.includes('5001')));
    }
    if(manual)toast(payload.status==='live'?'Arrivals updated from DASH':'DASH arrivals are unavailable. Showing the published timetable.');
    renderJourney();renderArrivals();
  }catch(error){
    if(request!==state.request)return;
    state.live={status:'unavailable',arrivals:[],vehicles:[],alerts:state.live?.alerts||[],locationsAvailable:false};
    if(manual)toast('Could not reach DASH. Scheduled departures are still available.');
    renderArrivals();
  }finally{
    if(request===state.request){state.busy=false;$('#refresh').classList.remove('loading');$('#refresh').disabled=false;}
  }
}

function renderSchedule(){
  if(!state.data)return;
  const rows=getSchedule(state.data,state.direction,state.day,{destinationClosed:state.destinationClosed}),today=getServiceDay(),dayMatches=state.day===today.dayKey||(today.dayKey==='weekend'&&state.day===(today.weekday===0?'sunday':'saturday'));
  const actual=getUpcomingSchedule(state.data,state.direction,new Date(),{destinationClosed:state.destinationClosed,limit:1});
  const nextIndex=dayMatches&&!actual.expired&&!actual.notYetValid&&!actual.calendarUncertain&&actual[0]?.serviceDate===today.serviceDate?rows.findIndex(r=>r.tripId===actual[0].tripId):-1;
  $('#schedule-description').textContent=actual.expired?'This published timetable has expired. Check DASH for current service.':actual.notYetValid?'This timetable has not started yet. Check DASH for current service.':actual.calendarUncertain?'Holiday service needs confirmation. Check DASH before travelling.':'Scheduled departures at your boarding stop. All times Eastern.';
  $$('[data-day]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.day===state.day)));
  const first=rows[0],last=rows.at(-1),intervals=rows.slice(1).map((r,i)=>(r.departure-rows[i].departure)/60),freq=intervals.length?Math.round(intervals.sort((a,b)=>a-b)[Math.floor(intervals.length/2)]):null;
  $('#schedule-summary').innerHTML=[['First departure',first?formatClock(first.departure):'Unavailable'],['Last departure',last?formatClock(last.departure):'Unavailable'],['Typical frequency',freq?`${freq} <small>minutes</small>`:'Unavailable'],['Fare','Free <small>on every DASH bus</small>']].map(([label,value])=>`<div class="summary-stat"><span>${label}</span><strong>${value}</strong></div>`).join('');
  $('#timetable-label').textContent=`${state.direction==='1'?'4926 Eisenhower Av':'Hoffman St (westbound)'} → ${state.direction==='1'?'Eisenhower Avenue station':state.destinationClosed?'Warburton St + walk to 4926':'5001 Eisenhower Av'}`;
  $('#timetable-body').innerHTML=rows.map((row,index)=>`<tr class="${index===nextIndex?'next-trip':dayMatches&&row.departure<today.seconds?'past-trip':''}" ${index===nextIndex?'id="next-scheduled-trip"':''}><td>${formatClock(row.departure)}${index===nextIndex?'<span class="next-label">NEXT</span>':''}</td><td>${formatClock(row.arrival)}</td><td>≈ ${Math.round((row.arrival-row.departure)/60)} min</td><td>Route 32 · ${row.departureEstimated?'Estimated stop time':'Scheduled'}</td></tr>`).join('');
  $('#jump-next').disabled=nextIndex<0;
}

function initMap(){
  if(!window.L){$('#map-fallback').hidden=false;$('#map-fit').disabled=true;$('#map-interact').disabled=true;return;}
  state.mapCoarse=matchMedia('(pointer: coarse), (max-width:620px)').matches;
  state.mapViewportWidth=window.innerWidth;
  state.map=L.map('map',{zoomControl:true,scrollWheelZoom:false,attributionControl:true,dragging:!state.mapCoarse,touchZoom:!state.mapCoarse,doubleClickZoom:!state.mapCoarse,boxZoom:!state.mapCoarse}).setView([38.803,-77.096],13);
  let tileErrors=0;
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{attribution:'&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors',maxZoom:19}).on('tileerror',()=>{if(++tileErrors>5)$('#map-live-label').textContent='Route overlay';}).addTo(state.map);
  state.mapRoute=L.layerGroup().addTo(state.map);state.mapStops=L.layerGroup().addTo(state.map);state.mapVehicles=L.layerGroup().addTo(state.map);
  setMapInteraction(false);
}
function setMapInteraction(enabled){
  if(!state.map)return;
  state.mapInteractive=state.mapCoarse?Boolean(enabled):true;
  for(const handler of ['dragging','touchZoom','doubleClickZoom','boxZoom'])state.map[handler]?.[state.mapInteractive?'enable':'disable']?.();
  $('#map-panel').classList.toggle('is-interacting',state.mapInteractive);
  $('#map-interact').setAttribute('aria-pressed',String(state.mapCoarse&&state.mapInteractive));
  $('#map-interact').setAttribute('aria-label',state.mapInteractive?'Finish moving map':'Move map');
  $('#map-interact').innerHTML=`${icon('map')}<span>${state.mapCoarse&&state.mapInteractive?'Done':'Move map'}</span>`;
}
const distance=(a,b)=>Math.hypot((a.lat-b.lat)*111_320,(a.lon-b.lon)*86_750);
function nearestIndex(points,stop){let index=0,best=Infinity;points.forEach((p,i)=>{const d=Math.hypot(p[0]-stop.lat,p[1]-stop.lon);if(d<best){index=i;best=d;}});return index;}
function popupStop(stop){return `<strong>${escape(stop.name)}</strong><br><small>Stop ${escape(stop.code)} · ${state.direction==='1'?'Eastbound':'Westbound'}${isClosed(stop)?' · Currently closed':''}</small><br><a href="${navigateUrl(stop)}" target="_blank" rel="noopener noreferrer">Walking directions ↗</a>`;}
function drawMap(){
  if(!state.map||!route())return;
  state.mapRoute.clearLayers();state.mapStops.clearLayers();
  const r=route(),o=origin(),d=destination(),pts=r.shape;
  L.polyline(pts,{color:'#8b967a',weight:4,opacity:.65}).addTo(state.mapRoute);
  const start=nearestIndex(pts,o),end=nearestIndex(pts,d),ride=pts.slice(Math.min(start,end),Math.max(start,end)+1);
  L.polyline(ride,{color:'#ffffff',weight:12,opacity:1,interactive:false}).addTo(state.mapRoute);
  L.polyline(ride,{color:'#4d6421',weight:7,opacity:1}).addTo(state.mapRoute);
  const selected=new Set(segment().map(s=>s.id));
  for(const stop of r.stops){
    if(stop.id===o.id||stop.id===d.id||!selected.has(stop.id))continue;
    const closed=isClosed(stop),active=selected.has(stop.id);
    L.circleMarker([stop.lat,stop.lon],{radius:active?4:2.5,color:closed?'#9c6828':active?'#637729':'#969d91',weight:active?1.8:1,fillColor:closed?'#eedcc3':'white',fillOpacity:1}).bindPopup(popupStop(stop)).bindTooltip(escape(prettyStop(stop)),{direction:'top'}).addTo(state.mapStops);
  }
  [o,d].forEach((stop,i)=>{
    const name=state.direction==='1'?(i?'Station':'4926'):(i?(state.destinationClosed?'Warburton':'4926'):'Station');
    const side=name==='Station'?'right':name==='4926'?'left':'top';
    const offset=side==='right'?[12,0]:side==='left'?[-12,0]:[0,-12];
    L.marker([stop.lat,stop.lon],{icon:L.divIcon({className:'endpoint-wrapper',html:`<span class="endpoint-marker ${i?'end':''}">${i?'B':'A'}</span>`,iconSize:[25,25],iconAnchor:[12,12]}),title:name}).bindPopup(popupStop(stop)).bindTooltip(name,{permanent:true,direction:side,offset,className:'endpoint-label'}).addTo(state.mapStops);
  });
  if(state.direction==='0'&&state.destinationClosed){
    L.polyline([[d.lat,d.lon],[HOME.lat,HOME.lon]],{color:'#637729',weight:3,dashArray:'4 7'}).bindTooltip('Walking connection to 4926 (route not measured)').addTo(state.mapRoute);
    L.circleMarker([HOME.lat,HOME.lon],{radius:5,color:'#637729',weight:2,fillColor:'white',fillOpacity:1}).bindPopup(`<strong>4926 Eisenhower Av</strong><br><small>Your final destination</small><br><a href="${navigateUrl(HOME)}" target="_blank" rel="noopener noreferrer">Walking directions ↗</a>`).bindTooltip('4926',{permanent:true,direction:'left',offset:[-12,0],className:'endpoint-label'}).addTo(state.mapStops);
  }
  if(state.lastMapDirection!==state.direction){fitJourney();state.lastMapDirection=state.direction;}
}
function fitJourney(){if(!state.map||!origin())return;setMapInteraction(false);const stops=[...segment()];if(state.direction==='0'&&state.destinationClosed)stops.push(HOME);if(state.selectedVehicle)stops.push(state.selectedVehicle);state.map.invalidateSize();state.map.fitBounds(L.latLngBounds(stops.map(s=>[s.lat,s.lon])),{paddingTopLeft:[60,60],paddingBottomRight:[70,60],maxZoom:15,animate:!matchMedia('(prefers-reduced-motion: reduce)').matches});}
function closestStop(vehicle){const stops=route().stops;return stops.reduce((closest,stop)=>distance(stop,vehicle)<distance(closest,vehicle)?stop:closest,stops[0]);}
function renderVehicles(firstArrival){
  const now=Date.now(),context=getVehicleContext(state.live?.vehicles||[],firstArrival,route(),now);
  state.selectedVehicle=context.nextVehicle;
  const vehicles=context.vehicles;
  const signature=JSON.stringify([state.direction,context.nextVehicle?.id,vehicles.map(({vehicle:v,role})=>[v.id,v.lat,v.lon,v.direction,v.recordedAt,role])]);
  if(state.mapVehicles&&state.vehicleSignature!==signature){
  state.mapVehicles.clearLayers();
  for(const {vehicle:v,role,onCommute} of vehicles){
    const markerSize=role==='next'?40:32;
    const r=route(),nearby=closestStop(v),heading=getBusDirection(v,state.direction);
    const description=onCommute?heading.description:`Heading toward ${r.headsign}`;
    const busId=v.id.replace(/^1_/,'');
    const roleLabel=role==='next'?`Your next bus · ${busId}`:role==='passed'?`Bus ${busId} · Passed pickup`:`Bus ${busId} · Other Route 32 bus`;
    const directionBadge=onCommute?`<span class="bus-direction" aria-hidden="true"><span class="bus-heading-arrow" style="--bus-heading:${heading.bearing}deg">${icon('arrow-up')}</span><span class="bus-direction-label">${escape(heading.label)}</span></span>`:'';
    const identity=role==='next'?`<span class="bus-identity bus-identity--next">Next · ${escape(busId)}</span>`:role==='passed'&&onCommute?'<span class="bus-identity">Passed pickup</span>':'';
    L.marker([v.lat,v.lon],{icon:L.divIcon({className:`bus-wrapper bus-wrapper--${role}`,html:`${directionBadge}<span class="bus-marker bus-marker--${role}">${icon('bus')}</span>${identity}`,iconSize:[markerSize,markerSize],iconAnchor:[markerSize/2,markerSize/2]}),title:`${roleLabel} · ${description}`,zIndexOffset:role==='next'?700:400}).bindPopup(`<strong>${escape(roleLabel)}</strong><br>${escape(description)}<br>Near ${escape(prettyStop(nearby))}<br><small>GPS updated ${Math.max(0,Math.floor((now-v.recordedAt)/1000))}s ago</small>`).addTo(state.mapVehicles);
  }
  state.vehicleSignature=signature;
  }
  const v=state.selectedVehicle;
  if(v&&state.autoFitLive&&state.view==='live'){fitJourney();state.autoFitLive=false;}
  $('#map-live-label').textContent=vehicles.length?`${vehicles.length} ${vehicles.length===1?'bus':'buses'} live`:'Route map';
  $('#map-live-label').classList.toggle('live',vehicles.length>0);
  $('#follow-bus').disabled=!v||!state.map;
  $('#follow-bus').hidden=!v||!state.map;
  if(v){
    const nearby=closestStop(v),age=Math.max(0,Math.floor((now-v.recordedAt)/1000));
    $('#vehicle-title').textContent=`Your next bus · ${v.id.replace(/^1_/,'')}`;
    $('#vehicle-subtitle').textContent=`Near ${prettyStop(nearby)} · GPS ${age<5?'just updated':`${age}s ago`}`;
  }else{
    $('#vehicle-title').textContent=firstArrival?.vehicleId?`Bus ${firstArrival.vehicleId.replace(/^1_/,'')} · Location pending`:firstArrival?'Next bus location unconfirmed':'No upcoming bus located';
    $('#vehicle-subtitle').textContent=vehicles.length?`${vehicles.length} other ${vehicles.length===1?'bus':'buses'} on route · Waiting for next bus GPS`:'Your route is shown. Live GPS is temporarily unavailable.';
  }
  renderTimeline();
}

function renderTimeline(){
  if(!route())return;
  const stops=segment(),v=state.selectedVehicle,nearby=v?closestStop(v):null,currentIndex=nearby?route().stops.indexOf(nearby):-1;
  $('#stop-timeline').innerHTML=stops.map((s,i)=>{
    const index=route().stops.indexOf(s),closed=isClosed(s),status=closed?'Closed':i===0?'Board here':i===stops.length-1?state.direction==='0'&&state.destinationClosed?'Alight + walk':'Alight here':currentIndex>index?'Bus passed':currentIndex===index?'Bus nearby':'';
    return `<button class="timeline-stop ${i===0?'first':''} ${i===stops.length-1?'last':''} ${closed?'closed':''} ${v&&currentIndex>index?'passed':''} ${v&&currentIndex===index?'current':''}" data-stop-id="${s.id}" title="${escape(s.name)}${status?' · '+status:''}"><span class="timeline-dot"></span><span class="stop-short">${escape(i===0?state.direction==='1'?'4926 Eisenhower':'Hoffman St':i===stops.length-1?state.direction==='1'?'Eisenhower station':state.destinationClosed?'Warburton St':'5001 Eisenhower':prettyStop(s))}</span><small>${status||'Bus stop'}</small></button>`;
  }).join('');
  $('#stop-progress-label').textContent=v?`Bus ${v.id.replace(/^1_/,'')} is near ${prettyStop(nearby)}`:'Your boarding stop to your destination';
  $$('#stop-timeline [data-stop-id]').forEach(b=>b.addEventListener('click',()=>showStop(b.dataset.stopId)));
}
function showStop(id){
  const stop=route().stops.find(s=>s.id===id);if(!stop)return;
  if(state.map){state.map.setView([stop.lat,stop.lon],16,{animate:!matchMedia('(prefers-reduced-motion: reduce)').matches});L.popup().setLatLng([stop.lat,stop.lon]).setContent(popupStop(stop)).openOn(state.map);}
}
function showDialog(type){
  const content=$('#dialog-content');
  if(type==='stops'){
    $('#dialog-title').textContent='Your stops, in order';
    content.innerHTML=(state.direction==='0'&&state.destinationClosed?`<p class="dialog-note">5001 Eisenhower Av is closed. Warburton St is a nearby alighting option, about 260 m from 4926 in a straight line. Use walking directions for the actual route.</p>`:'')+segment().map((s,i)=>`<div class="dialog-stop"><span class="stop-symbol ${i===segment().length-1?'destination-symbol':''}"></span><div><strong>${escape(s.name)}</strong><small>Stop ${s.code} · ${isClosed(s)?'Closed, bus does not stop':i===0?'Board here':i===segment().length-1?'Alight here':'On your route'}</small></div><a href="${navigateUrl(s)}" target="_blank" rel="noopener noreferrer" aria-label="Walking directions to ${escape(s.name)}">Directions ↗</a></div>`).join('');
  }else{
    $('#dialog-title').textContent='Service alerts';
    content.innerHTML=(state.alertSnapshot?'<p class="dialog-note">Live alerts are unavailable. These closures were last verified on November 30, 2026. Check DASH before travelling.</p>':!isLiveFresh()?`<p class="dialog-note">Last checked at ${formatTime(state.alertsVerifiedAt)}. Live alerts are currently unavailable; verify with DASH before travelling.</p>`:'')+(alerts().length?alerts().map(a=>`<article class="alert-item"><h3>${escape(a.title)}</h3><p>${escape(a.text)}</p></article>`).join(''):'<p class="dialog-note">DASH is reporting no service alerts for Route 32.</p>')+`<a class="dialog-source" href="https://tracker.dashbus.com/tracker/m/?q=1_32" target="_blank" rel="noopener noreferrer">Check the official tracker ${icon('arrow-up-right')}</a>`;
  }
  $('#details-dialog').showModal();
}

function setView(){
  state.view=location.hash==='#schedule'?'schedule':'live';
  $('#live-view').hidden=state.view!=='live';$('#schedule-view').hidden=state.view!=='schedule';
  $('#view-title').textContent=state.view==='live'?'A little less waiting.':'Know before you go.';
  $$('.nav-link').forEach(a=>{a.classList.toggle('active',a.dataset.view===state.view);if(a.dataset.view===state.view)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current');});
  if(state.view==='live')requestAnimationFrame(()=>{if(state.map){state.map.invalidateSize();fitJourney();}});
  if(state.view==='schedule')renderSchedule();
}
$('#refresh').addEventListener('click',()=>refresh({manual:true}));
$('#swap').addEventListener('click',()=>{
  if(!state.data)return;
  state.request++;state.busy=false;state.direction=state.direction==='1'?'0':'1';state.live=null;state.selectedVehicle=null;state.lastSuccess=null;state.autoFitLive=true;state.vehicleSignature=null;
  try{localStorage.setItem('eisenhower-direction',state.direction);}catch{}
  state.mapVehicles?.clearLayers();renderJourney();renderArrivals();refresh();
  toast(state.direction==='0'?'Heading back toward 4926 Eisenhower':'Heading to Eisenhower Avenue station');
});
$$('[data-day]').forEach(b=>b.addEventListener('click',()=>{state.day=b.dataset.day;renderSchedule();}));
$('#jump-next').addEventListener('click',()=>$('#next-scheduled-trip')?.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth',block:'nearest'}));
$('#show-stops').addEventListener('click',()=>showDialog('stops'));
$('#show-alerts').addEventListener('click',()=>showDialog('alerts'));
$('#notice-details').addEventListener('click',()=>showDialog('alerts'));
$('#close-dialog').addEventListener('click',()=>$('#details-dialog').close());
$('#details-dialog').addEventListener('click',e=>{if(e.target===$('#details-dialog')){const r=e.target.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)e.target.close();}});
$('#map-fit').addEventListener('click',fitJourney);
$('#map-interact').addEventListener('click',()=>setMapInteraction(!state.mapInteractive));
$('#follow-bus').addEventListener('click',()=>{const v=state.selectedVehicle;if(v&&state.map){setMapInteraction(false);const b=L.latLngBounds([[origin().lat,origin().lon],[v.lat,v.lon]]);state.map.fitBounds(b,{paddingTopLeft:[45,60],paddingBottomRight:[45,70],maxZoom:15});}});
window.addEventListener('hashchange',setView);
window.addEventListener('online',()=>refresh());
document.addEventListener('visibilitychange',()=>{if(!document.hidden){renderArrivals();if(Date.now()-state.lastAttempt>15_000)refresh();}});
window.addEventListener('resize',()=>{
  if(!state.map)return;
  const coarse=matchMedia('(pointer: coarse), (max-width:620px)').matches;
  const widthChanged=Number.isFinite(window.innerWidth)&&Math.abs(window.innerWidth-state.mapViewportWidth)>20;
  const modeChanged=coarse!==state.mapCoarse;
  state.mapCoarse=coarse;state.mapViewportWidth=window.innerWidth;
  state.map.invalidateSize();
  if(modeChanged||widthChanged)requestAnimationFrame(fitJourney);
});
$('#local-date').textContent=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',weekday:'short',month:'short',day:'numeric'}).format(new Date());
setView();
try{
  const response=await fetch('./route-data.json');if(!response.ok)throw new Error('Timetable unavailable');state.data=await response.json();
  initMap();renderJourney();renderArrivals();refresh();
  setInterval(()=>{if(document.hidden)return;const age=Date.now()-state.lastAttempt;$('#refresh-progress').style.transform=`scaleX(${Math.max(0,1-age/20_000)})`;if(age>=20_000)refresh();renderArrivals();},1000);
}catch(error){
  $('#next-arrival').innerHTML='<div class="arrival-time compact"><span>Connection needed</span></div><p class="arrival-caption">Reload this page to try again, or open the official DASH tracker below.</p>';
  $('#connection-status').textContent='Timetable could not load';$('#arrival-mode').textContent='OFFLINE';
  $('#vehicle-title').textContent='Route information unavailable';$('#vehicle-subtitle').textContent='Please reload this page';
  toast('Could not load route data. Please reload the page.');
}
