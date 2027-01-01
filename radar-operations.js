/* Additional live layers for Radar Operations. */
const IEM = 'https://mesonet.agron.iastate.edu';
let stationRadarLayer = null;
let pendingStationRadarLayer = null;
let stationFadeSerial = 0;
let stationFrames = [];
let stationFramesRequestId = 0;
let goesLayer = null;
let countyOutlineLayer = null;
let activeAlerts = [];
const alertLayers = { warning: null, watch: null, advisory: null };
const alertCounts = { warning: 0, watch: 0, advisory: 0 };
const alertPolygonCounts = { warning: 0, watch: 0, advisory: 0 };

const radarSites = {
  MPX: [44.8488, -93.5655], ARX: [43.8228, -91.1911], DMX: [41.7312, -93.7229],
  DVN: [41.6117, -90.5808], FSD: [43.5878, -96.7294], OAX: [41.3203, -96.3668],
  LOT: [41.6044, -88.0847], TLX: [35.3331, -97.2778], OUN: [35.2362, -97.4631],
  DDC: [37.7608, -99.9688], AMA: [35.2333, -101.7093], BMX: [33.1719, -86.7698],
  FFC: [33.3636, -84.5658], JAX: [30.4847, -81.7019], HGX: [29.4719, -95.0792]
};

function radarEscape(value) {
  return String(value || '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[ch]);
}

function playbackFrameCount() {
  return $('radarMode').value === 'station' ? stationFrames.length : frames.length;
}

function stationFrameUrl(site, product, frame) {
  return IEM + '/cache/tile.py/1.0.0/ridge::' + site + '-' + product + '-' + frame.token + '/{z}/{x}/{y}.png';
}

function setStationFrame(index, afterFrame) {
  if (!stationFrames.length || !map) return;
  frameIndex = ((index % stationFrames.length) + stationFrames.length) % stationFrames.length;
  const frame = stationFrames[frameIndex];
  const site = $('station').value;
  const product = $('product').value;
  const serial = ++stationFadeSerial;
  if (pendingStationRadarLayer && map.hasLayer(pendingStationRadarLayer)) {
    map.removeLayer(pendingStationRadarLayer);
  }
  pendingStationRadarLayer = null;
  let loadedTileCount = 0;
  const nextLayer = L.tileLayer(stationFrameUrl(site, product, frame), {
    maxNativeZoom: 10, maxZoom: 18, updateWhenIdle: true, keepBuffer: 1,
    opacity: 0, className: 'radar-layer',
    attribution: 'NEXRAD via Iowa Environmental Mesonet'
  });
  pendingStationRadarLayer = nextLayer;
  nextLayer.on('tileload', () => { loadedTileCount++; });
  nextLayer.once('load', () => {
    if (serial !== stationFadeSerial || pendingStationRadarLayer !== nextLayer) {
      if (map.hasLayer(nextLayer)) map.removeLayer(nextLayer);
      return;
    }
    pendingStationRadarLayer = null;
    if (!loadedTileCount) {
      map.removeLayer(nextLayer);
      $('mapStatus').textContent = site + ' NEXRAD scan tiles unavailable; keeping previous frame';
      return;
    }
    const previousLayer = stationRadarLayer;
    stationRadarLayer = nextLayer;
    requestAnimationFrame(() => {
      nextLayer.setOpacity(Number($('opacity').value) / 100);
      if (previousLayer && previousLayer !== nextLayer) previousLayer.setOpacity(0);
    });
    if (previousLayer && previousLayer !== nextLayer) {
      setTimeout(() => {
        if (map.hasLayer(previousLayer)) map.removeLayer(previousLayer);
      }, 500);
    }
  });
  nextLayer.addTo(map);
  $('timeline').max = stationFrames.length - 1;
  $('timeline').value = frameIndex;
  $('oldest').textContent = stamp(stationFrames[0].time);
  $('newest').textContent = stamp(stationFrames.at(-1).time);
  $('radarTime').textContent = site + ' · ' + product + ' · ' + stamp(frame.time);
  $('mapStatus').textContent = site + ' NEXRAD · ' + product + ' · ' + stamp(frame.time);
  if (afterFrame) setTimeout(afterFrame, 500);
}

async function refreshStationFrames(site, product, preserveSelection = false) {
  const requestId = ++stationFramesRequestId;
  const currentFrame = stationFrames[frameIndex];
  const currentToken = preserveSelection && currentFrame ? currentFrame.token : null;
  const wasAtLatest = !stationFrames.length || frameIndex >= stationFrames.length - 1;
  const end = new Date();
  const start = new Date(end.getTime() - 2 * 60 * 60 * 1000);
  const formatMinute = date => date.toISOString().slice(0, 16) + 'Z';
  const url = new URL(IEM + '/json/radar.py');
  url.searchParams.set('operation', 'list');
  url.searchParams.set('radar', site);
  url.searchParams.set('product', product);
  url.searchParams.set('start', formatMinute(start));
  url.searchParams.set('end', formatMinute(end));

  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error('Station archive returned ' + response.status);
    const data = await response.json();
    if (requestId !== stationFramesRequestId || $('radarMode').value !== 'station' ||
        $('station').value !== site || $('product').value !== product) return;

    const scans = (data.scans || []).map(scan => {
      const timestamp = Date.parse(scan.ts);
      const token = String(scan.ts || '').replace(/\D/g, '').slice(0, 12);
      return { token, time: Math.floor(timestamp / 1000) };
    }).filter(frame => frame.token.length === 12 && Number.isFinite(frame.time));

    if (!scans.length) {
      if (!stationFrames.length) {
        $('timeline').max = 0;
        $('timeline').value = 0;
        $('timeline').disabled = true;
        for (const id of ['play', 'prev', 'next']) $(id).disabled = true;
        $('radarTime').textContent = site + ' · ' + product + ' · station history unavailable';
        $('mapStatus').textContent = 'No recent archived scans; the latest live scan remains available';
      }
      return;
    }

    let selectedIndex = currentToken ? scans.findIndex(frame => frame.token === currentToken) : -1;
    if (selectedIndex < 0) selectedIndex = wasAtLatest ? scans.length - 1 : Math.min(frameIndex, scans.length - 1);
    stationFrames = scans;
    frameIndex = selectedIndex;
    const playable = stationFrames.length > 1;
    $('timeline').disabled = !playable;
    $('play').disabled = !playable;
    $('prev').disabled = !playable;
    $('next').disabled = !playable;
    setStationFrame(frameIndex);
  } catch (error) {
    if (requestId !== stationFramesRequestId || $('radarMode').value !== 'station' ||
        $('station').value !== site || $('product').value !== product) return;
    if (!stationFrames.length) {
      $('timeline').disabled = true;
      for (const id of ['play', 'prev', 'next']) $(id).disabled = true;
      $('radarTime').textContent = site + ' · ' + product + ' · station history unavailable';
      $('mapStatus').textContent = 'Station history unavailable; the latest live scan remains available';
    } else {
      $('mapStatus').textContent = 'Station history refresh failed; loaded scans remain available';
    }
    console.warn('Station radar history unavailable', error);
  }
}

function setRadarSource(preserveView = false) {
  if (!map) return;
  stop();
  stationFadeSerial++;
  if (pendingStationRadarLayer && map.hasLayer(pendingStationRadarLayer)) {
    map.removeLayer(pendingStationRadarLayer);
  }
  pendingStationRadarLayer = null;
  stationFramesRequestId++;
  stationFrames = [];
  const singleStation = $('radarMode').value === 'station';
  $('station').disabled = !singleStation;
  $('product').disabled = !singleStation;
  for (const id of ['play', 'prev', 'next', 'timeline']) $(id).disabled = singleStation || !frames.length;

  if (radarLayer && map.hasLayer(radarLayer)) map.removeLayer(radarLayer);
  radarLayer = null;
  if (stationRadarLayer && map.hasLayer(stationRadarLayer)) map.removeLayer(stationRadarLayer);
  stationRadarLayer = null;

  if (!singleStation) {
    if (frames.length) setFrame(frameIndex);
    $('radarTime').textContent = frames.length ? stamp(frames[frameIndex].time) + ' · RainViewer national reflectivity' : 'Loading national radar…';
    $('mapStatus').textContent = 'National radar mosaic · RainViewer';
    return;
  }

  const site = $('station').value;
  const product = $('product').value;
  if (radarSites[site] && !preserveView) map.setView(radarSites[site], 6);
  const stationLayer = L.tileLayer(
    IEM + '/cache/tile.py/1.0.0/ridge::' + site + '-' + product + '-0/{z}/{x}/{y}.png',
    {
      maxNativeZoom: 10, maxZoom: 18, updateWhenIdle: true, keepBuffer: 1,
      opacity: Number($('opacity').value) / 100,
      className: 'radar-layer',
      attribution: 'NEXRAD via Iowa Environmental Mesonet'
    }
  );
  stationRadarLayer = stationLayer;
  stationLayer.on('tileerror', () => {
    if (stationRadarLayer !== stationLayer || stationFrames.length) return;
    $('mapStatus').textContent = site + ' NEXRAD tile unavailable; retrying';
  });
  stationLayer.on('tileload', () => {
    if (stationRadarLayer !== stationLayer || stationFrames.length) return;
    $('mapStatus').textContent = site + ' NEXRAD · ' + product + ' · current scan';
  });
  stationLayer.addTo(map);
  $('radarTime').textContent = site + ' · ' + product + ' · loading station history…';
  $('mapStatus').textContent = site + ' NEXRAD · loading recent scans…';
  refreshStationFrames(site, product);
}

function setGoesLayer() {
  if (goesLayer && map.hasLayer(goesLayer)) map.removeLayer(goesLayer);
  goesLayer = null;
  const selectedChannel = $('satellite').value;
  if (selectedChannel === 'off') return;
  const channel = selectedChannel.padStart(2, '0');
  const label = { '02': 'visible imagery · daytime', '13': 'infrared imagery', '09': 'water vapor imagery' }[channel];
  goesLayer = L.tileLayer(
    IEM + '/cache/tile.py/1.0.0/goes_east_conus_ch' + channel + '/{z}/{x}/{y}.png',
    { maxNativeZoom: 10, maxZoom: 18, opacity: .67, attribution: 'GOES East imagery © NOAA / Iowa Environmental Mesonet' }
  ).addTo(map);
  if (radarLayer) radarLayer.bringToFront();
  if (stationRadarLayer) stationRadarLayer.bringToFront();
  for (const key of ['warning', 'watch', 'advisory']) if (alertLayers[key]) alertLayers[key].bringToFront();
  $('mapStatus').textContent = 'GOES East ' + label;
}

function alertCategory(event) {
  const text = String(event || '').toLowerCase();
  if (text.includes('watch')) return 'watch';
  if (text.includes('advisory') || text.includes('statement')) return 'advisory';
  if (text.includes('warning') || text.includes('emergency')) return 'warning';
  return '';
}

function alertStyle(category) {
  if (category === 'warning') return { color: '#ff534a', weight: 2, opacity: .95, fillColor: '#ff352a', fillOpacity: .23 };
  if (category === 'watch') return { color: '#ffc247', weight: 2, opacity: .95, fillColor: '#ffbf38', fillOpacity: .2 };
  return { color: '#71d7ed', weight: 1.8, opacity: .95, fillColor: '#3ebbd4', fillOpacity: .19 };
}

function redrawAlerts() {
  for (const category of ['warning', 'watch', 'advisory']) {
    if (alertLayers[category] && map.hasLayer(alertLayers[category])) map.removeLayer(alertLayers[category]);
    alertLayers[category] = null;
    const controlId = category === 'warning' ? 'warningToggle' : category === 'watch' ? 'watchToggle' : 'advisoryToggle';
    const features = activeAlerts.filter(f => alertCategory(f.properties?.event) === category && f.geometry);
    if (!$ (controlId).checked || !features.length) continue;
    alertLayers[category] = L.geoJSON({ type: 'FeatureCollection', features }, {
      style: () => alertStyle(category),
      onEachFeature: (feature, layer) => {
        const p = feature.properties || {};
        const expires = p.expires ? new Date(p.expires).toLocaleString() : 'not listed';
        layer.bindPopup('<strong>' + radarEscape(p.event || 'NWS alert') + '</strong><br>' +
          radarEscape(p.headline || p.areaDesc || '') + '<br><small>Expires ' + radarEscape(expires) + '</small>', { className: 'nws-alert-popup' });
      }
    }).addTo(map);
  }
}

async function refreshAlerts() {
  try {
    const response = await fetch('https://api.weather.gov/alerts/active', { headers: { Accept: 'application/geo+json' } });
    if (!response.ok) throw new Error('NWS returned ' + response.status);
    const data = await response.json();
    activeAlerts = data.features || [];
    for (const key of ['warning', 'watch', 'advisory']) { alertCounts[key] = 0; alertPolygonCounts[key] = 0; }
    for (const feature of activeAlerts) {
      const key = alertCategory(feature.properties?.event);
      if (key) { alertCounts[key]++; if (feature.geometry) alertPolygonCounts[key]++; }
    }
    redrawAlerts();
    const total = activeAlerts.length;
    $('layerStatus').textContent = alertPolygonCounts.warning + ' warning · ' + alertPolygonCounts.watch + ' watch · ' + alertPolygonCounts.advisory + ' advisory polygons · county outlines on';
  } catch (error) {
    $('layerStatus').textContent = 'Alert feed unavailable; radar layers remain available.';
    console.warn('NWS alerts unavailable', error);
  }
}

countyOutlineLayer = L.tileLayer(IEM + '/c/tile.py/1.0.0/uscounties/{z}/{x}/{y}.png', {
  opacity: .55, maxZoom: 18, attribution: 'County outlines © Iowa Environmental Mesonet'
}).addTo(map);
setGoesLayer();
setRadarSource();
refreshAlerts();
setInterval(refreshAlerts, 60000);
setInterval(() => {
  if ($('radarMode').value === 'station' && !playing) {
    refreshStationFrames($('station').value, $('product').value, true);
  }
}, 300000);
let radarClockTimezone = undefined;
let localBannerAlerts = [];
let localBannerAlertIndex = 0;
function updateRadarClock() {
  const options = { weekday: 'long', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit', timeZoneName: 'short' };
  if (radarClockTimezone) options.timeZone = radarClockTimezone;
  try { $('clock').textContent = new Intl.DateTimeFormat(undefined, options).format(new Date()); }
  catch { $('clock').textContent = new Date().toLocaleString(); }
}
function renderLocalBannerAlert() {
  const total = localBannerAlerts.length;
  const box = $('topAlertBox');
  box.classList.remove('tone-clear', 'tone-watch', 'tone-advisory', 'tone-warning');
  if (!total) {
    box.classList.add('tone-clear'); $('topAlertCycle').textContent = 'ALL CLEAR';
    $('alerttitle').textContent = 'No active NWS alerts'; $('alerttext').textContent = 'No current alerts for this location.';
    return;
  }
  const item = localBannerAlerts[localBannerAlertIndex % total];
  const type = alertCategory(item.event);
  box.classList.add(type === 'warning' ? 'tone-warning' : type === 'watch' ? 'tone-watch' : 'tone-advisory');
  $('topAlertCycle').textContent = total > 1 ? 'ALERT ' + (localBannerAlertIndex + 1) + ' OF ' + total : '1 ACTIVE';
  $('alerttitle').textContent = item.event;
  $('alerttext').textContent = item.area || item.severity || 'Active National Weather Service alert';
}
async function geocodeRadarPlace(query) {
  const geoUrl = 'https://geocoding-api.open-meteo.com/v1/search?name=' + encodeURIComponent(query) + '&count=25&language=en&format=json';
  const response = await fetch(geoUrl);
  if (response.ok) {
    const data = await response.json();
    const place = (data.results || []).find(item => item.country_code === 'US') || (data.results || [])[0];
    if (place) return place;
  }
  const countyMatch = query.match(/^(.+?)\s+(?:county|parish|borough|census area)\b/i);
  if (!countyMatch) return null;
  const countyUrl = new URL('https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/State_County/MapServer/23/query');
  countyUrl.searchParams.set('where', "BASENAME LIKE '%" + countyMatch[1].replace(/'/g, "''") + "%'");
  countyUrl.searchParams.set('outFields', 'NAME,INTPTLAT,INTPTLON,CENTLAT,CENTLON');
  countyUrl.searchParams.set('returnGeometry', 'false'); countyUrl.searchParams.set('f', 'json');
  const countyResponse = await fetch(countyUrl);
  if (!countyResponse.ok) return null;
  const countyData = await countyResponse.json();
  const stateHint = query.slice(countyMatch[0].length).trim().toLowerCase();
  const attributes = (countyData.features || []).map(item => item.attributes || {}).sort((a, b) =>
    Number(String(b.NAME || '').toLowerCase().includes(stateHint)) - Number(String(a.NAME || '').toLowerCase().includes(stateHint)))[0];
  if (!attributes) return null;
  return { name: attributes.NAME, latitude: Number(attributes.INTPTLAT || attributes.CENTLAT), longitude: Number(attributes.INTPTLON || attributes.CENTLON), country: 'United States' };
}
async function refreshHomeBanner() {
  let query = 'Oklahoma City';
  try { query = localStorage.getItem('teamnator-last-place') || query; } catch {}
  let place = null;
  try {
    const saved = JSON.parse(localStorage.getItem('teamnator-last-location') || 'null');
    if (saved && Number.isFinite(Number(saved.latitude)) && Number.isFinite(Number(saved.longitude))) place = saved;
  } catch {}
  if (!place) {
    try { place = await geocodeRadarPlace(query); }
    catch (error) { console.warn('Location lookup unavailable', error); }
  }
  if (!place) {
    $('topRiskLabel').textContent = 'Location unavailable';
    $('topRiskMeta').textContent = 'Check a city, town, county, or ZIP on Home';
    $('topAlertCycle').textContent = 'LOCATION NEEDED';
    $('alerttitle').textContent = 'Choose a location on Home';
    $('alerttext').textContent = 'Local NWS alerts will appear here.';
    return;
  }
  $('clockLabel').textContent = 'LOCAL TIME · ' + [place.name, place.admin1].filter(Boolean).join(', ').toUpperCase();
  try {
    const forecastUrl = 'https://api.open-meteo.com/v1/forecast?latitude=' + place.latitude + '&longitude=' + place.longitude + '&current=temperature_2m,weather_code,wind_gusts_10m&hourly=precipitation_probability&timezone=auto&forecast_days=1';
    const response = await fetch(forecastUrl);
    if (!response.ok) throw new Error('Weather feed returned ' + response.status);
    const weather = await response.json(), current = weather.current;
    radarClockTimezone = weather.timezone || undefined;
    $('clockLabel').textContent = 'LOCAL TIME · ' + [place.name, place.admin1].filter(Boolean).join(', ').toUpperCase();
    updateRadarClock();
    const hourIndex = (weather.hourly.time || []).findIndex(time => time >= String(current.time).slice(0, 13));
    const rain = weather.hourly.precipitation_probability?.[Math.max(0, hourIndex)] ?? 0;
    const code = current.weather_code || 0;
    const condition = code >= 95 ? 'Thunderstorms' : code >= 71 ? 'Snow possible' : code >= 61 ? 'Rain' : code >= 51 ? 'Showers' : code >= 45 ? 'Fog' : code >= 3 ? 'Cloudy' : 'Clear sky';
    const score = Math.min(99, Math.round(rain * .48 + (current.wind_gusts_10m > 35 ? 25 : 0) + (code >= 95 ? 38 : code >= 80 ? 18 : code >= 61 ? 10 : 0)));
    const level = score > 60 ? 'risk-high' : score > 30 ? 'risk-watch' : 'risk-low';
    const outlook = $('topOutlookBox'); outlook.classList.remove('risk-low', 'risk-watch', 'risk-high'); outlook.classList.add(level);
    $('topRiskLabel').textContent = score > 60 ? 'Higher storm potential' : score > 30 ? 'Storms possible' : 'Low storm chance';
    $('topRiskMeta').textContent = rain + '% rain chance · ' + condition + ' · gusts ' + Math.round(current.wind_gusts_10m || 0) + ' mph';
    $('topRiskMeter').style.width = Math.max(4, score) + '%';
  } catch (error) {
    $('topRiskLabel').textContent = 'Outlook unavailable';
    $('topRiskMeta').textContent = 'Weather feed will retry';
    console.warn('Radar banner forecast unavailable', error);
  }
  try {
    const alertResponse = await fetch('https://api.weather.gov/alerts/active?point=' + place.latitude + ',' + place.longitude, { headers: { Accept: 'application/geo+json' } });
    if (!alertResponse.ok) throw new Error('NWS alerts returned ' + alertResponse.status);
    const alertData = await alertResponse.json();
    localBannerAlerts = (alertData.features || []).map(feature => {
      const props = feature.properties || {};
      return { event: props.event || 'Weather alert', area: String(props.areaDesc || '').split(';').slice(0, 2).join(' · '), severity: props.severity || '' };
    });
    localBannerAlertIndex = 0; renderLocalBannerAlert();
  } catch (error) {
    $('topAlertCycle').textContent = 'FEED OFFLINE';
    $('alerttitle').textContent = 'Alert feed unavailable';
    $('alerttext').textContent = 'Unable to reach the NWS right now; retrying.';
    console.warn('Radar banner alert unavailable', error);
  }
}
updateRadarClock(); setInterval(updateRadarClock, 1000);
refreshHomeBanner(); setInterval(refreshHomeBanner, 600000);
setInterval(() => { if (localBannerAlerts.length > 1) { localBannerAlertIndex = (localBannerAlertIndex + 1) % localBannerAlerts.length; renderLocalBannerAlert(); } }, 7000);
window.addEventListener('teamnator:locationchange', event => {
  const place = event.detail && event.detail.location;
  if (place && map) map.setView([place.latitude, place.longitude], Math.max(map.getZoom(), 6));
  void refreshHomeBanner();
});

$('radarMode').addEventListener('change', () => setRadarSource());
$('station').addEventListener('change', () => setRadarSource());
$('product').addEventListener('change', () => setRadarSource(true));
$('satellite').addEventListener('change', setGoesLayer);
$('opacity').addEventListener('input', event => {
  const opacity = Number(event.target.value) / 100;
  if (radarLayer) radarLayer.setOpacity(opacity);
  if (stationRadarLayer) stationRadarLayer.setOpacity(opacity);
});
for (const id of ['warningToggle', 'watchToggle', 'advisoryToggle']) $(id).addEventListener('change', redrawAlerts);
document.querySelector('.page-menu').addEventListener('click', event => {
  if (event.target.closest('a')) document.querySelector('.page-menu').open = false;
});

// Keep the previous frame visible until the next tile set is ready, then dissolve between them.
let radarFadeSerial = 0;
let pendingRadarFadeLayer = null;
function setFrameSmooth(index, afterFade) {
  if (!map) return;
  if ($('radarMode').value === 'station') {
    setStationFrame(index, afterFade);
    return;
  }
  if (!frames.length) return;
  const nextIndex = (index + frames.length) % frames.length;
  frameIndex = nextIndex;
  const serial = ++radarFadeSerial;
  if (pendingRadarFadeLayer && map.hasLayer(pendingRadarFadeLayer)) map.removeLayer(pendingRadarFadeLayer);
  pendingRadarFadeLayer = null;

  const opacity = Number($('opacity').value) / 100;
  const nextLayer = L.tileLayer(tileUrl(nextIndex), {
    opacity: 0, tileSize: 256, maxNativeZoom: 7, maxZoom: 11,
    updateWhenIdle: true, keepBuffer: 1, crossOrigin: true, className: 'radar-layer',
    attribution: 'Weather radar © RainViewer'
  });
  pendingRadarFadeLayer = nextLayer;
  nextLayer.once('load', () => {
    if (serial !== radarFadeSerial || pendingRadarFadeLayer !== nextLayer) {
      if (map.hasLayer(nextLayer)) map.removeLayer(nextLayer);
      return;
    }
    const previous = radarLayer;
    pendingRadarFadeLayer = null;
    radarLayer = nextLayer;
    requestAnimationFrame(() => {
      nextLayer.setOpacity(opacity);
      if (previous && previous !== nextLayer) previous.setOpacity(0);
    });
    if (previous && previous !== nextLayer) setTimeout(() => {
      if (map.hasLayer(previous)) map.removeLayer(previous);
    }, 500);
    $('timeline').value = nextIndex;
    $('oldest').textContent = stamp(frames[0].time);
    $('newest').textContent = stamp(frames.at(-1).time);
    $('radarTime').textContent = stamp(frames[nextIndex].time) + ' · RainViewer reflectivity';
    $('mapStatus').textContent = 'Radar · ' + stamp(frames[nextIndex].time);
    if (afterFade) setTimeout(afterFade, 500);
  });
  nextLayer.addTo(map);
}

setFrame = setFrameSmooth;
tick = function smoothPlaybackTick() {
  if (!playing) return;
  setFrameSmooth(frameIndex + 1, () => {
    if (playing) playTimer = setTimeout(smoothPlaybackTick, 120);
  });
};

const setRadarSourceBeforeFade = setRadarSource;
setRadarSource = function stopFadeBeforeSourceChange(preserveView = false) {
  radarFadeSerial++;
  if (pendingRadarFadeLayer && map && map.hasLayer(pendingRadarFadeLayer)) map.removeLayer(pendingRadarFadeLayer);
  pendingRadarFadeLayer = null;
  setRadarSourceBeforeFade(preserveView);
};
