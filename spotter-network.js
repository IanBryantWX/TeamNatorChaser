(() => {
  const marker = '125617';
  const freshnessLimit = 180 * 60 * 1000;
  const elements = {
    badge: document.getElementById('positionBadge'),
    message: document.getElementById('positionMessage'),
    time: document.getElementById('positionTime'),
    coordinates: document.getElementById('positionCoordinates'),
    refresh: document.getElementById('refreshPosition'),
    mapWrap: document.getElementById('mapWrap'),
    fallback: document.getElementById('mapFallback'),
    chaseState: document.getElementById('chaseState'),
    radarControls: document.getElementById('radarControls'),
    radarTime: document.getElementById('radarTime'),
    radarSlider: document.getElementById('radarSlider'),
    radarOldest: document.getElementById('radarOldest'),
    radarNewest: document.getElementById('radarNewest'),
    radarOpacity: document.getElementById('radarOpacity'),
    radarPlay: document.getElementById('radarPlay'),
    radarPrev: document.getElementById('radarPrev'),
    radarNext: document.getElementById('radarNext')
  };
  let map = null;
  let positionMarker = null;
  let radarLayer = null;
  let radarFrames = [];
  let radarIndex = 0;
  let radarTimer = null;
  let radarRequest = null;
  let lastRadarFetch = 0;
  let lastPosition = null;
  let checking = false;

  function initializeMap() {
    if (map || !window.L) return;
    map = L.map('spotterMap', { scrollWheelZoom: false }).setView([39, -96], 4);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
    }).addTo(map);
    elements.fallback.hidden = true;
  }

  function hideMapAndCoordinates(message) {
    elements.mapWrap.hidden = true;
    elements.coordinates.textContent = message;
    stopRadar();
    if (radarLayer && map) map.removeLayer(radarLayer);
    radarLayer = null;
    radarFrames = [];
    lastRadarFetch = 0;
    elements.radarControls.hidden = true;
    if (positionMarker) {
      positionMarker.remove();
      positionMarker = null;
    }
    if (map) map.setView([39, -96], 4);
  }

  function showStaleChase(message) {
    hideMapAndCoordinates('Hidden — the report is older than three hours.');
    elements.chaseState.hidden = true;
    elements.message.textContent = message;
    elements.chaseState.hidden = false;
  }

  function radarTileUrl(frame) {
    return `${frame.host}${frame.path}/256/{z}/{x}/{y}/2/1_0.png`;
  }

  function formatRadarTime(timestamp) {
    return new Date(timestamp * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }

  function stopRadar() {
    if (radarTimer) {
      window.clearInterval(radarTimer);
      radarTimer = null;
    }
    elements.radarPlay.textContent = '▶ Play';
    elements.radarPlay.setAttribute('aria-label', 'Play radar animation');
  }

  function showRadarFrame(index) {
    if (!map || !radarFrames.length) return;
    radarIndex = Math.max(0, Math.min(index, radarFrames.length - 1));
    const frame = radarFrames[radarIndex];
    elements.radarSlider.value = String(radarIndex);
    elements.radarOldest.textContent = formatRadarTime(radarFrames[0].time);
    elements.radarNewest.textContent = formatRadarTime(radarFrames[radarFrames.length - 1].time);
    elements.radarTime.textContent = `Radar · ${formatRadarTime(frame.time)} · RainViewer`;
    const url = radarTileUrl(frame);
    if (!radarLayer) {
      radarLayer = L.tileLayer(url, {
        opacity: Number(elements.radarOpacity.value) / 100,
        tileSize: 256,
        maxNativeZoom: 7,
        maxZoom: 11,
        updateWhenIdle: true,
        keepBuffer: 1,
        crossOrigin: true,
        className: 'radar-layer',
        attribution: 'Weather radar © <a href="https://www.rainviewer.com/">RainViewer</a>'
      }).addTo(map);
    } else {
      radarLayer.setUrl(url);
    }
  }

  async function refreshRadar(force = false) {
    if (!map || elements.mapWrap.hidden) return;
    if (radarFrames.length && !force && Date.now() - lastRadarFetch < 10 * 60 * 1000) return;
    if (radarRequest) return radarRequest;

    elements.radarControls.hidden = false;
    elements.radarTime.textContent = 'Loading latest RainViewer radar…';
    radarRequest = (async () => {
      try {
        const response = await fetch('https://api.rainviewer.com/public/weather-maps.json', { cache: 'no-cache' });
        if (!response.ok) throw new Error(`RainViewer returned HTTP ${response.status}.`);
        const data = await response.json();
        const frames = Array.isArray(data.radar && data.radar.past) ? data.radar.past : [];
        if (!data.host || !frames.length) throw new Error('RainViewer did not return recent radar frames.');

        radarFrames = frames
          .filter(frame => frame && typeof frame.path === 'string' && Number.isFinite(Number(frame.time)))
          .map(frame => ({ ...frame, host: data.host }));
        if (!radarFrames.length) throw new Error('RainViewer returned no usable radar frames.');
        lastRadarFetch = Date.now();
        radarIndex = radarFrames.length - 1;
        elements.radarSlider.max = String(radarFrames.length - 1);
        elements.radarSlider.disabled = radarFrames.length < 2;
        elements.radarPlay.disabled = radarFrames.length < 2;
        elements.radarPrev.disabled = radarFrames.length < 2;
        elements.radarNext.disabled = radarFrames.length < 2;
        showRadarFrame(radarIndex);
      } catch (error) {
        elements.radarTime.textContent = 'RainViewer radar is unavailable; the position map remains available.';
        console.warn('Spotter map radar could not be refreshed:', error);
      } finally {
        radarRequest = null;
      }
    })();
    return radarRequest;
  }

  function formatElapsed(milliseconds) {
    const minutes = Math.max(0, Math.floor(milliseconds / 60000));
    if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'} ago`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
    const days = Math.floor(hours / 24);
    return `${days} day${days === 1 ? '' : 's'} ago`;
  }

  function parseReportTime(position) {
    if (typeof position.report_at === 'string') {
      const parsed = new Date(`${position.report_at.replace(' ', 'T')}Z`);
      if (Number.isFinite(parsed.getTime())) return parsed;
    }
    const unix = Number(position.unix);
    return Number.isFinite(unix) && unix > 0 ? new Date(unix * 1000) : null;
  }

  function displayPosition(position) {
    const latitude = Number(position.lat);
    const longitude = Number(position.lon);
    if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
        !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
      throw new Error('Spotter Network returned invalid coordinates for this marker.');
    }

    lastPosition = { latitude, longitude, reportedAt: parseReportTime(position) };
    if (lastPosition.reportedAt) {
      elements.time.textContent = new Intl.DateTimeFormat(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        timeZone: 'UTC',
        timeZoneName: 'short'
      }).format(lastPosition.reportedAt);
    } else {
      elements.time.textContent = 'Time unavailable';
    }

    const age = lastPosition.reportedAt ? Date.now() - lastPosition.reportedAt.getTime() : null;
    if (age === null || age < 0) {
      elements.chaseState.hidden = true;
      elements.badge.dataset.state = 'stale';
      elements.badge.textContent = age === null ? 'TIME UNKNOWN' : 'CHECK TIME';
      elements.message.textContent = age === null
        ? 'Position time could not be verified; location remains hidden.'
        : 'The report timestamp is in the future; location remains hidden.';
      hideMapAndCoordinates('Hidden until the report time can be verified.');
    } else if (age < freshnessLimit) {
      const point = [latitude, longitude];
      const coordinates = `${latitude.toFixed(4)}, ${longitude.toFixed(4)}`;
      elements.chaseState.hidden = true;
      initializeMap();
      elements.mapWrap.hidden = false;
      elements.coordinates.textContent = coordinates;
      elements.badge.dataset.state = 'recent';
      elements.badge.textContent = 'RECENT';
      elements.message.textContent = `Last shared ${formatElapsed(age)}.`;
      if (!map) {
        elements.fallback.hidden = false;
        elements.fallback.textContent = 'The map could not load. The recent report coordinates are listed above.';
      } else {
        map.invalidateSize();
        if (!positionMarker) {
          positionMarker = L.circleMarker(point, {
            radius: 9,
            color: '#edf4f4',
            weight: 2,
            fillColor: '#e84cb2',
            fillOpacity: 1
          }).addTo(map);
        } else {
          positionMarker.setLatLng(point);
        }
        positionMarker.bindPopup(`Team Nator Chaser<br>${coordinates}`);
        map.setView(point, 9);
        void refreshRadar();
        elements.radarControls.hidden = false;
        if (!radarFrames.length && !radarRequest) {
          elements.radarTime.textContent = 'Loading latest RainViewer radar…';
        }
      }
    } else {
      showStaleChase(`Last shared ${formatElapsed(age)}; location hidden until a report is under three hours old.`);
      elements.badge.dataset.state = 'stale';
      elements.badge.textContent = 'STALE';
    }
  }

  function showNoPosition() {
    lastPosition = null;
    hideMapAndCoordinates('No recent position to display.');
    elements.chaseState.hidden = true;
    elements.badge.dataset.state = 'empty';
    elements.badge.textContent = 'NO REPORT';
    elements.message.textContent = 'No saved position was returned for this public marker.';
    elements.time.textContent = 'No report available';
  }

  function showRefreshError(error) {
    console.error('Unable to refresh the Spotter Network position:', error);
    const age = lastPosition && lastPosition.reportedAt
      ? Date.now() - lastPosition.reportedAt.getTime()
      : null;
    if (age === null || age < 0 || age >= freshnessLimit) {
      if (lastPosition && age !== null && age >= freshnessLimit) {
        showStaleChase(`Last shared ${formatElapsed(age)}; location hidden until a report is under three hours old.`);
      } else {
        hideMapAndCoordinates('Hidden unless a report is under three hours old.');
        elements.chaseState.hidden = true;
      }
    }
    elements.badge.dataset.state = 'error';
    elements.badge.textContent = 'UPDATE FAILED';
    elements.message.textContent = age !== null && age >= 0 && age < freshnessLimit
      ? `Refresh failed; showing the recent report from ${formatElapsed(age)}.`
      : 'Unable to load a recent position. Any stale location remains hidden.';
  }

  function expireOldPosition() {
    if (!lastPosition || !lastPosition.reportedAt) return;
    const age = Date.now() - lastPosition.reportedAt.getTime();
    if (age >= freshnessLimit && !elements.mapWrap.hidden) {
      showStaleChase(`Last shared ${formatElapsed(age)}; location hidden until a report is under three hours old.`);
      elements.badge.dataset.state = 'stale';
      elements.badge.textContent = 'STALE';
    }
  }

  async function refreshPosition() {
    if (checking) return;
    checking = true;
    elements.refresh.disabled = true;
    try {
      const response = await fetch('https://www.spotternetwork.org/positions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ markers: [Number(marker)] })
      });
      if (!response.ok) throw new Error(`Spotter Network returned HTTP ${response.status}.`);
      const data = await response.json();
      if (!data || !Array.isArray(data.positions)) {
        throw new Error('Spotter Network returned an unexpected position response.');
      }
      const position = data.positions.find(item => String(item.marker) === marker);
      if (!position) {
        showNoPosition();
      } else {
        displayPosition(position);
      }
    } catch (error) {
      showRefreshError(error);
    } finally {
      checking = false;
      elements.refresh.disabled = false;
    }
  }

  let clockZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  try {
    const savedLocation = JSON.parse(localStorage.getItem('teamnator-last-location') || 'null');
    if (savedLocation && savedLocation.timezone) clockZone = savedLocation.timezone;
  } catch (error) {
    console.warn('The saved local time zone could not be read:', error);
  }

  function updateClock() {
    const clock = document.getElementById('clock');
    try {
      clock.textContent = new Intl.DateTimeFormat(undefined, {
        weekday: 'long',
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        second: '2-digit',
        timeZoneName: 'short',
        timeZone: clockZone
      }).format(new Date());
    } catch (error) {
      console.warn('The local clock could not use the saved time zone:', error);
      clock.textContent = new Date().toLocaleString();
    }
  }

  let bannerRequestId = 0;

  function savedBannerLocation() {
    try {
      const place = JSON.parse(localStorage.getItem('teamnator-last-location') || 'null');
      if (!place) return null;
      const latitude = Number(place && place.latitude);
      const longitude = Number(place && place.longitude);
      if (Number.isFinite(latitude) && latitude >= -90 && latitude <= 90 &&
          Number.isFinite(longitude) && longitude >= -180 && longitude <= 180) {
        return { latitude, longitude };
      }
    } catch (error) {
      console.warn('The banner could not read the saved location:', error);
    }
    return null;
  }

  function bannerWeatherText(code) {
    if (code >= 95) return 'Thunderstorms';
    if (code >= 71 && code <= 77 || code === 85 || code === 86) return 'Snow possible';
    if (code >= 80 && code <= 82) return 'Rain showers';
    if (code >= 61 && code <= 67) return 'Rain';
    if (code >= 51 && code <= 57) return 'Drizzle';
    if (code === 45 || code === 48) return 'Fog';
    if (code >= 1 && code <= 3) return 'Cloudy';
    return 'Clear sky';
  }

  async function refreshBannerOutlook(location, requestId) {
    const url = new URL('https://api.open-meteo.com/v1/forecast');
    url.search = new URLSearchParams({
      latitude: String(location.latitude),
      longitude: String(location.longitude),
      current: 'temperature_2m,weather_code,wind_gusts_10m',
      hourly: 'precipitation_probability',
      timezone: 'auto',
      forecast_days: '1'
    }).toString();

    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`Weather forecast returned HTTP ${response.status}.`);
      const forecast = await response.json();
      const current = forecast.current;
      if (!current || !forecast.hourly) throw new Error('Weather forecast is missing current conditions.');
      if (requestId !== bannerRequestId) return;

      const times = forecast.hourly.time || [];
      const currentHour = Math.max(0, times.findIndex(time => time >= String(current.time).slice(0, 13)));
      const rain = (forecast.hourly.precipitation_probability || [])
        .slice(currentHour, currentHour + 12)
        .map(Number)
        .filter(Number.isFinite);
      const rainChance = rain.length ? Math.max(...rain) : 0;
      const code = Number(current.weather_code) || 0;
      const gusts = Number(current.wind_gusts_10m) || 0;
      const score = Math.min(99, Math.round(
        rainChance * 0.48 + (gusts > 35 ? 25 : 0) +
        (code >= 95 ? 38 : code >= 80 ? 18 : code >= 61 ? 10 : 0)
      ));
      const box = document.getElementById('topOutlookBox');
      box.classList.remove('risk-low', 'risk-watch', 'risk-high');
      box.classList.add(score > 60 ? 'risk-high' : score > 30 ? 'risk-watch' : 'risk-low');
      document.getElementById('topRiskLabel').textContent =
        score > 60 ? 'Higher storm potential' : score > 30 ? 'Storms possible' : 'Low storm chance';
      document.getElementById('topRiskMeta').textContent =
        `${Math.round(rainChance)}% rain chance · ${bannerWeatherText(code)} · gusts ${Math.round(gusts)} mph`;
      document.getElementById('topRiskMeter').style.width = `${Math.max(4, score)}%`;
    } catch (error) {
      if (requestId !== bannerRequestId) return;
      console.error('The Spotter page storm outlook could not be refreshed:', error);
      document.getElementById('topRiskLabel').textContent = 'Outlook unavailable';
      document.getElementById('topRiskMeta').textContent = 'Weather feed will retry';
    }
  }

  function bannerAlertTone(event) {
    const value = String(event || '').toLowerCase();
    if (value.includes('warning') || value.includes('emergency')) return 'tone-warning';
    if (value.includes('watch')) return 'tone-watch';
    if (value.includes('advisory') || value.includes('statement')) return 'tone-advisory';
    return 'tone-watch';
  }

  async function refreshBannerAlerts(location, requestId) {
    try {
      const response = await fetch(
        `https://api.weather.gov/alerts/active?point=${location.latitude},${location.longitude}`,
        { headers: { Accept: 'application/geo+json' } }
      );
      if (!response.ok) throw new Error(`NWS alerts returned HTTP ${response.status}.`);
      const data = await response.json();
      if (requestId !== bannerRequestId) return;

      const alerts = Array.isArray(data.features) ? data.features : [];
      const box = document.getElementById('topAlertBox');
      box.classList.remove('tone-clear', 'tone-watch', 'tone-advisory', 'tone-warning');
      if (!alerts.length) {
        box.classList.add('tone-clear');
        document.getElementById('topAlertCycle').textContent = 'ALL CLEAR';
        document.getElementById('alerttitle').textContent = 'No active NWS alerts';
        document.getElementById('alerttext').textContent = 'No current alerts for this location.';
        return;
      }

      const properties = alerts[0].properties || {};
      box.classList.add(bannerAlertTone(properties.event));
      document.getElementById('topAlertCycle').textContent =
        alerts.length > 1 ? `${alerts.length} ACTIVE` : '1 ACTIVE';
      document.getElementById('alerttitle').textContent = properties.event || 'Weather alert';
      document.getElementById('alerttext').textContent =
        String(properties.areaDesc || 'Area details unavailable').split(';').slice(0, 2).join(' · ');
    } catch (error) {
      if (requestId !== bannerRequestId) return;
      console.error('The Spotter page local NWS alerts could not be refreshed:', error);
      document.getElementById('topAlertCycle').textContent = 'FEED OFFLINE';
      document.getElementById('alerttitle').textContent = 'Alert feed unavailable';
      document.getElementById('alerttext').textContent = 'Unable to reach the NWS right now.';
    }
  }

  function refreshBannerStatus() {
    const requestId = ++bannerRequestId;
    const location = savedBannerLocation();
    if (!location) {
      document.getElementById('topRiskLabel').textContent = 'Waiting for location';
      document.getElementById('topRiskMeta').textContent = 'Allow location access or choose a place on Home';
      document.getElementById('topAlertCycle').textContent = 'WAITING';
      document.getElementById('alerttitle').textContent = 'Local alerts need a location';
      document.getElementById('alerttext').textContent = 'Location stays on this device.';
      return;
    }

    void refreshBannerOutlook(location, requestId);
    void refreshBannerAlerts(location, requestId);
  }

  elements.radarPlay.addEventListener('click', () => {
    if (!radarFrames.length) return;
    if (radarTimer) {
      stopRadar();
      return;
    }
    if (radarIndex >= radarFrames.length - 1) showRadarFrame(0);
    elements.radarPlay.textContent = '❚❚ Pause';
    elements.radarPlay.setAttribute('aria-label', 'Pause radar animation');
    radarTimer = window.setInterval(() => showRadarFrame((radarIndex + 1) % radarFrames.length), 500);
  });
  elements.radarPrev.addEventListener('click', () => {
    stopRadar();
    showRadarFrame((radarIndex - 1 + radarFrames.length) % radarFrames.length);
  });
  elements.radarNext.addEventListener('click', () => {
    stopRadar();
    showRadarFrame((radarIndex + 1) % radarFrames.length);
  });
  elements.radarSlider.addEventListener('input', event => {
    stopRadar();
    showRadarFrame(Number(event.currentTarget.value));
  });
  elements.radarOpacity.addEventListener('input', event => {
    if (radarLayer) radarLayer.setOpacity(Number(event.currentTarget.value) / 100);
  });
  window.addEventListener('teamnator:locationchange', event => {
    const place = event.detail && event.detail.location;
    if (place && place.timezone) clockZone = place.timezone;
    updateClock();
    refreshBannerStatus();
  });

  elements.refresh.addEventListener('click', refreshPosition);
  updateClock();
  refreshBannerStatus();
  refreshPosition();
  window.setInterval(updateClock, 1000);
  window.setInterval(refreshBannerStatus, 10 * 60 * 1000);
  window.setInterval(expireOldPosition, 60 * 1000);
  window.setInterval(refreshPosition, 5 * 60 * 1000);
  window.setInterval(() => {
    if (!elements.mapWrap.hidden) void refreshRadar(true);
  }, 10 * 60 * 1000);
})();
