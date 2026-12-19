import './style.css';
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';

const POLL_MS = 15000;          // Respect public-feed limits; animate locally between snapshots.
const RANGE_KM = 30;
const MAX_TRAIL_POINTS = 9;
const fallback = { lat: 13.1986, lon: 77.7066, name: 'BENGALURU SECTOR' };
let center = { ...fallback }, flights = [], selected = null, hitTargets = [], lastSnapshot = 0;
let audioContext = null, lastAlerted = new Set(), polling = false, pollTimer = null, pollDelay = POLL_MS;
const airports = [
  { name: 'Kempegowda International', code: 'VOBL · BLR', lat: 13.1986, lon: 77.7066 },
  { name: 'HAL Airport', code: 'VOBG · HAL', lat: 12.9496, lon: 77.6682 }
];
const $ = id => document.getElementById(id);
const canvas = $('radar'), ctx = canvas.getContext('2d');
const num = (v, d = 0) => Number.isFinite(Number(v)) ? Number(v).toFixed(d) : '—';
const desktop = !!window.__TAURI_INTERNALS__;

function distance(a, b) {
  const r = 6371, p1 = a.lat * Math.PI / 180, p2 = b.lat * Math.PI / 180;
  const dp = (b.lat - a.lat) * Math.PI / 180, dl = (b.lon - a.lon) * Math.PI / 180;
  const x = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * r * Math.asin(Math.sqrt(x));
}
function bearing(a, b) {
  const p1 = a.lat * Math.PI / 180, p2 = b.lat * Math.PI / 180, dl = (b.lon - a.lon) * Math.PI / 180;
  const y = Math.sin(dl) * Math.cos(p2), x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}
function interpolate(a, b, t) { return a + (b - a) * Math.max(0, Math.min(1, t)); }
function positionAt(f, now = performance.now()) {
  const t = f.animationDuration ? (now - f.animationStart) / f.animationDuration : 1;
  return { lat: interpolate(f.fromLat, f.lat, t), lon: interpolate(f.fromLon, f.lon, t) };
}
function project(point, radius) {
  const d = distance(center, point);
  const angle = bearing(center, point) * Math.PI / 180 - Math.PI / 2;
  const r = radius * d / RANGE_KM;
  return { x: Math.cos(angle) * r, y: Math.sin(angle) * r, distance: d };
}
function resizeRadar() {
  const rect = canvas.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(rect.width * dpr); canvas.height = Math.round(rect.height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
function drawRadar(now = performance.now()) {
  const w = canvas.clientWidth, h = canvas.clientHeight, cx = w / 2, cy = h / 2, R = Math.min(w, h) * .455;
  if (!w || !h) return;
  ctx.clearRect(0, 0, w, h); ctx.save(); ctx.translate(cx, cy);
  // Concentric range rings and radial bearings.
  [1 / 3, 2 / 3, 1].forEach((fraction, i) => {
    ctx.beginPath(); ctx.arc(0, 0, R * fraction, 0, Math.PI * 2);
    ctx.strokeStyle = i === 2 ? '#3d8758' : '#24583a'; ctx.lineWidth = i === 2 ? 1.4 : 1;
    ctx.setLineDash(i === 2 ? [] : [3, 5]); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = '#80ae8f'; ctx.font = '9px monospace'; ctx.textAlign = 'left';
    ctx.fillText(`${(i + 1) * 10} KM`, 7, -R * fraction + 12);
  });
  for (let deg = 0; deg < 360; deg += 30) {
    const a = (deg - 90) * Math.PI / 180;
    ctx.beginPath(); ctx.moveTo(Math.cos(a) * R * .92, Math.sin(a) * R * .92); ctx.lineTo(Math.cos(a) * R, Math.sin(a) * R);
    ctx.strokeStyle = '#34784d'; ctx.stroke(); ctx.fillStyle = '#78a98a'; ctx.font = '8px monospace'; ctx.textAlign = 'center';
    ctx.fillText(String(deg).padStart(3, '0'), Math.cos(a) * (R + 13), Math.sin(a) * (R + 13) + 3);
  }
  ctx.beginPath(); ctx.moveTo(-R, 0); ctx.lineTo(R, 0); ctx.moveTo(0, -R); ctx.lineTo(0, R);
  ctx.strokeStyle = '#1b472e'; ctx.lineWidth = .7; ctx.stroke();

  // A subtle rotating phosphor sweep and fading echo sector.
  const sweepAngle = (now / 5500 * Math.PI * 2) % (Math.PI * 2) - Math.PI / 2;
  ctx.save(); ctx.rotate(sweepAngle);
  const sweep = ctx.createRadialGradient(0, 0, 0, 0, 0, R);
  sweep.addColorStop(0, '#45ff8b00'); sweep.addColorStop(.82, '#45ff8b00'); sweep.addColorStop(1, '#45ff8b20');
  ctx.fillStyle = sweep; ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, R, -.22, .015); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = '#6cff9b80'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(R, 0); ctx.stroke(); ctx.restore();

  // Nearby aerodromes.
  if ($('airportsToggle').checked) airports.forEach(a => {
    const p = project(a, R); if (p.distance > RANGE_KM) return;
    ctx.save(); ctx.translate(p.x, p.y); ctx.strokeStyle = '#e8b965'; ctx.fillStyle = '#e8b965'; ctx.lineWidth = 1.3;
    ctx.beginPath(); ctx.rect(-4, -4, 8, 8); ctx.stroke(); ctx.font = '8px monospace'; ctx.textAlign = 'left'; ctx.fillText(a.code.split(' ')[0], 7, 3); ctx.restore();
  });

  hitTargets = [];
  flights.forEach(f => {
    const pos = positionAt(f, now), p = project(pos, R); if (p.distance > RANGE_KM) return;
    // Track history is plotted oldest-to-newest, with a gentle fading tail.
    if ($('trailsToggle').checked && f.trail.length > 1) {
      ctx.save(); ctx.beginPath();
      f.trail.forEach((sample, index) => { const q = project(sample, R); if (index === 0) ctx.moveTo(q.x, q.y); else ctx.lineTo(q.x, q.y); });
      ctx.lineTo(p.x, p.y); ctx.lineWidth = 1.5; ctx.strokeStyle = '#45c77b75'; ctx.shadowColor = '#45c77b'; ctx.shadowBlur = 5; ctx.stroke(); ctx.restore();
    }
    ctx.save(); ctx.translate(p.x, p.y); ctx.rotate((Number(f.heading) || 0) * Math.PI / 180);
    const isSelected = selected?.icao === f.icao;
    ctx.shadowColor = isSelected ? '#ffffff' : '#53f59b'; ctx.shadowBlur = isSelected ? 18 : 10;
    ctx.fillStyle = isSelected ? '#ffffff' : '#65ff9e'; ctx.beginPath();
    ctx.moveTo(0, -7); ctx.lineTo(4, 5); ctx.lineTo(0, 3); ctx.lineTo(-4, 5); ctx.closePath(); ctx.fill(); ctx.shadowBlur = 0;
    if ($('labelsToggle').checked) { ctx.rotate(-(Number(f.heading) || 0) * Math.PI / 180); ctx.fillStyle = '#b9f5cc'; ctx.font = '9px monospace'; ctx.textAlign = 'left'; ctx.fillText(f.callsign, 8, -6); }
    ctx.restore(); hitTargets.push({ x: cx + p.x, y: cy + p.y, f });
  });
  // Own position marker.
  ctx.beginPath(); ctx.arc(0, 0, 4, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.shadowColor = '#fff'; ctx.shadowBlur = 12; ctx.fill(); ctx.shadowBlur = 0;
  ctx.beginPath(); ctx.arc(0, 0, 10, 0, Math.PI * 2); ctx.strokeStyle = '#a5ffc1'; ctx.stroke(); ctx.restore();
}
function animate() { drawRadar(); requestAnimationFrame(animate); }
function renderAirports() {
  $('airportList').innerHTML = airports.filter(a => distance(center, a) <= RANGE_KM).map(a =>
    `<div class="airport"><div class="airport-icon">✈</div><div><b>${a.name}</b><small>${a.code} · ${num(distance(center, a), 1)} KM</small></div></div>`
  ).join('') || '<div class="empty-state">No configured aerodromes in range.</div>';
}
function renderFlights() {
  $('aircraftCount').textContent = String(flights.length).padStart(2, '0'); $('trackCount').textContent = `${String(flights.length).padStart(2, '0')} TRACKS`;
  const alts = flights.filter(f => Number.isFinite(f.alt)).map(f => f.alt * 3.28084), speeds = flights.filter(f => Number.isFinite(f.velocity)).map(f => f.velocity * 1.94384);
  $('avgAltitude').textContent = alts.length ? `${Math.round(alts.reduce((a,b)=>a+b,0)/alts.length).toLocaleString()}` : '—';
  $('avgSpeed').textContent = speeds.length ? `${Math.round(speeds.reduce((a,b)=>a+b,0))}` : '—';
  $('flightList').innerHTML = flights.length ? [...flights].sort((a,b)=>(b.alt||0)-(a.alt||0)).map(f =>
    `<div class="flight ${selected?.icao === f.icao ? 'selected' : ''}" data-id="${f.icao}"><div class="flight-main"><span class="callsign">${escapeHtml(f.callsign)}</span><span class="flight-alt">${Math.round((f.alt||0)*3.28084).toLocaleString()} FT</span></div><div class="flight-country">${escapeHtml(f.country || 'Unknown operator')}</div><div class="flight-meta"><span>${f.onground ? 'GROUND' : 'AIRBORNE'}</span><span>${Math.round((f.velocity||0)*1.94384)} KT</span></div></div>`
  ).join('') : '<div class="empty-state">No aircraft detected within 30 km.<br>ADS-B coverage may be limited.</div>';
  document.querySelectorAll('.flight').forEach(el => el.addEventListener('click', () => { const f = flights.find(x => x.icao === el.dataset.id); if (f) selectFlight(f, true); }));
  if (selected) { const fresh = flights.find(f => f.icao === selected.icao); if (fresh) renderInspector(fresh); else { selected = null; showInspectorEmpty(); } }
}
function escapeHtml(value) { return String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function showInspectorEmpty() { $('inspector').innerHTML = '<div class="inspector-empty"><div class="inspector-symbol">✈</div><div class="section-label">FLIGHT INSPECTOR</div><p>Select an aircraft track to inspect available telemetry.</p></div>'; }
function renderInspector(f) {
  $('inspector').innerHTML = `<div class="detail"><div class="detail-head"><div><h2>${escapeHtml(f.callsign)}</h2><p>${escapeHtml(f.country || 'Unknown country')} · ${f.icao.toUpperCase()}</p></div><button class="close-btn" id="closeInspector">✕</button></div><div class="status-box"><div><small>TRACK STATUS</small><b>${f.onground ? 'ON GROUND' : 'AIRBORNE'}</b></div><div style="text-align:right"><small>TRANSPONDER</small><b>${f.squawk || '—'}</b></div></div><div class="section-label">FLIGHT TELEMETRY</div><div class="metrics"><div class="metric"><span>Altitude</span><b>${num((f.alt||0)*3.28084,0)} FT</b></div><div class="metric"><span>Ground speed</span><b>${num((f.velocity||0)*1.94384,0)} KT</b></div><div class="metric"><span>Heading</span><b>${num(f.heading,0)}°</b></div><div class="metric"><span>Vertical rate</span><b>${num(f.vertical,1)} M/S</b></div><div class="metric"><span>Latitude</span><b>${num(positionAt(f).lat,4)}°</b></div><div class="metric"><span>Longitude</span><b>${num(positionAt(f).lon,4)}°</b></div></div><div class="detail-foot">ICAO24: ${f.icao}<br>POSITION SOURCE: OPENSKY NETWORK<br>DATA AGE: ${Math.max(0,Math.round((Date.now()-lastSnapshot)/1000))} SEC</div></div>`;
  $('closeInspector').onclick = () => { selected = null; showInspectorEmpty(); renderFlights(); };
}
function selectFlight(f, sound = false) { selected = f; renderFlights(); renderInspector(f); if (sound) playTone(720, .055, .035); }
function playTone(frequency = 620, duration = .07, volume = .025) {
  if (!$('soundToggle').checked) return;
  try { audioContext ||= new (window.AudioContext || window.webkitAudioContext)(); if (audioContext.state === 'suspended') audioContext.resume();
    const osc = audioContext.createOscillator(), gain = audioContext.createGain(); osc.type = 'sine'; osc.frequency.value = frequency;
    gain.gain.setValueAtTime(volume, audioContext.currentTime); gain.gain.exponentialRampToValueAtTime(.0001, audioContext.currentTime + duration);
    osc.connect(gain); gain.connect(audioContext.destination); osc.start(); osc.stop(audioContext.currentTime + duration);
  } catch (_) { /* Audio is optional; some webviews block it until user interaction. */ }
}
async function requestFlightData() {
  if (polling) return; polling = true; $('connection').textContent = 'POLLING';
  try {
    const latDelta = RANGE_KM / 110.574, lonDelta = RANGE_KM / (111.320 * Math.max(.15, Math.cos(center.lat * Math.PI / 180)));
    let data;
    if (desktop) data = await invoke('get_flights', { lamin: center.lat-latDelta, lomin: center.lon-lonDelta, lamax: center.lat+latDelta, lomax: center.lon+lonDelta });
    else { const url = `http://127.0.0.1:8000/api/flights?lamin=${center.lat-latDelta}&lamax=${center.lat+latDelta}&lomin=${center.lon-lonDelta}&lomax=${center.lon+lonDelta}`; const response = await fetch(url); if (!response.ok) throw new Error(`API ${response.status}`); data = await response.json(); }
    const raw = data.states || [], now = performance.now(), next = [];
    for (const s of raw) {
      if (!Number.isFinite(s[5]) || !Number.isFinite(s[6])) continue;
      const f = { icao:s[0], callsign:(s[1]||'').trim()||s[0], country:s[2], lon:s[5], lat:s[6], alt:s[7], onground:s[8], velocity:s[9], heading:s[10], vertical:s[11], squawk:s[14], category:s[17] };
      if (distance(center, f) > RANGE_KM) continue;
      const old = flights.find(x => x.icao === f.icao);
      if (old) {
        const oldPos = positionAt(old, now); f.fromLat = oldPos.lat; f.fromLon = oldPos.lon;
        f.trail = old.trail || []; const moved = distance({lat:f.trail.at(-1)?.lat ?? old.lat,lon:f.trail.at(-1)?.lon ?? old.lon}, f);
        if (moved > .015) { f.trail = [...f.trail, {lat:old.lat,lon:old.lon}].slice(-MAX_TRAIL_POINTS); }
      } else { f.fromLat = f.lat; f.fromLon = f.lon; f.trail = [{lat:f.lat,lon:f.lon}]; }
      f.animationStart = now; f.animationDuration = POLL_MS; next.push(f);
    }
    const newTracks = next.filter(f => !lastAlerted.has(f.icao));
    if (lastSnapshot && newTracks.length) newTracks.slice(0,3).forEach((_,i)=>playTone(660+i*90,.08,.018));
    lastAlerted = new Set(next.map(f=>f.icao)); flights = next; lastSnapshot = Date.now(); pollDelay = POLL_MS; renderFlights();
    $('connection').textContent = 'LIVE FEED'; $('feedDot').style.background = 'var(--green)'; $('systemStatus').innerHTML = `OpenSky connection established.<br>${raw.length} state vectors received.<br>${flights.length} aircraft inside 30 km.`;
    $('lastUpdate').textContent = `LAST UPDATE / ${new Date().toLocaleTimeString()}`;
  } catch (error) {
    $('connection').textContent = 'FEED OFFLINE'; $('feedDot').style.background = 'var(--red)';
    pollDelay = Math.min(120000, Math.max(POLL_MS, pollDelay * 2));
    $('systemStatus').textContent = `Aircraft feed unavailable: ${error?.message || error}. Retry in ${Math.round(pollDelay/1000)} sec.`;
  } finally { polling = false; clearTimeout(pollTimer); pollTimer = setTimeout(requestFlightData, pollDelay); }
}
function getLocation() {
  if (!navigator.geolocation) { $('systemStatus').textContent = 'Location unavailable. Using Bengaluru fallback.'; requestFlightData(); return; }
  $('systemStatus').textContent = 'Requesting current location permission…';
  navigator.geolocation.getCurrentPosition(pos => {
    center = { lat:pos.coords.latitude, lon:pos.coords.longitude, name:'LOCAL SECTOR' }; $('sectorName').textContent = center.name;
    $('coordinates').textContent = `${num(center.lat,4)}° N / ${num(center.lon,4)}° E`; renderAirports(); requestFlightData();
  }, () => { $('systemStatus').textContent = 'Location permission unavailable. Using Bengaluru reference position.'; $('sectorName').textContent = fallback.name; $('coordinates').textContent = `${num(center.lat,4)}° N / ${num(center.lon,4)}° E`; renderAirports(); requestFlightData(); }, { enableHighAccuracy:true, timeout:10000, maximumAge:60000 });
}
function updateClocks() { const d = new Date(); $('utcClock').textContent = `UTC ${d.toISOString().slice(11,19)}`; $('localClock').textContent = `LOCAL ${d.toLocaleTimeString()}`; }
canvas.addEventListener('click', e => { const r = canvas.getBoundingClientRect(), x = e.clientX-r.left, y = e.clientY-r.top; let best=null, min=19; hitTargets.forEach(t=>{const d=Math.hypot(t.x-x,t.y-y);if(d<min){best=t.f;min=d;}}); if(best) selectFlight(best,true); });
$('labelsToggle').addEventListener('change', () => {}); $('airportsToggle').addEventListener('change', renderAirports); $('refreshBtn').addEventListener('click', requestFlightData); $('locateBtn').addEventListener('click', getLocation);
$('soundToggle').addEventListener('change', () => { if ($('soundToggle').checked) { playTone(780,.06,.025); } });
$('fullscreenBtn').addEventListener('click', async () => { try { if (desktop) { const win = getCurrentWindow(); await win.setFullscreen(!(await win.isFullscreen())); } else if (!document.fullscreenElement) await document.documentElement.requestFullscreen(); else await document.exitFullscreen(); } catch (_) { $('systemStatus').textContent = 'Fullscreen is not available in this window manager.'; } });
window.addEventListener('resize', resizeRadar);
resizeRadar(); renderAirports(); updateClocks(); setInterval(updateClocks, 1000); requestAnimationFrame(animate); getLocation();
