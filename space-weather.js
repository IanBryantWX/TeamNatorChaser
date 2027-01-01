(() => {
  const $ = id => document.getElementById(id);
  const NOAA_SCALES_URL = 'https://services.swpc.noaa.gov/products/noaa-scales.json';
  const GOES_XRAY_URL = 'https://services.swpc.noaa.gov/json/goes/primary/xrays-6-hour.json';
  const NOAA_FORECAST_URL = 'https://services.swpc.noaa.gov/text/3-day-forecast.txt';
  const AURORA_FORECAST_URL = 'https://services.swpc.noaa.gov/json/ovation_aurora_latest.json';
  const ISS_URL = 'https://api.wheretheiss.at/v1/satellites/25544';
  const LAUNCHES_URL = 'https://ll.thespacedevs.com/2.2.0/launch/upcoming/?limit=8&mode=normal&format=json';
  const LAUNCHES_FALLBACK_URL = 'https://fdo.rocketlaunch.live/json/launches/next/5';
  const LAUNCH_CACHE_KEY = 'teamnator.spaceWeather.launches.v2';
  const LAUNCH_CACHE_MAX_AGE = 15 * 60 * 1000;
  const LAUNCH_RETRY_KEY = 'teamnator.spaceWeather.launchAttempt.v1';
  const LAUNCH_RETRY_DELAY = 5 * 60 * 1000;

  let issMap = null;
  let issMarker = null;
  let issTrackLayer = null;
  let issNightLayer = null;
  let issSunMarker = null;
  let issTrack = [];
  let lastIssPosition = null;
  let issRequestActive = false;
  let auroraForecastPoints = null;
  let auroraPeakProbability = null;
  let forecastKpValue = null;
  let launchesRequestActive = false;

  async function request(url, type = 'json') {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 12000);
    try {
      const response = await fetch(url, { signal: controller.signal, cache: 'no-store' });
      if (!response.ok) {
        throw new Error(`Request failed with HTTP ${response.status}`);
      }
      return type === 'text' ? await response.text() : await response.json();
    } catch (error) {
      if (error && error.name === 'AbortError') {
        throw new Error('Request timed out');
      }
      throw error;
    } finally {
      window.clearTimeout(timeout);
    }
  }

  function setText(id, value) {
    const element = $(id);
    if (element) {
      element.textContent = value;
    }
  }

  function numericScale(value) {
    const scale = Number.parseInt(value, 10);
    return Number.isInteger(scale) && scale >= 0 ? scale : null;
  }

  function scaleLabel(prefix, value) {
    return value === null ? '—' : `${prefix}${value}`;
  }

  function scaleDescription(value, description, quietText) {
    if (typeof description === 'string' && description && description.toLowerCase() !== 'none') {
      return description;
    }
    return value === 0 ? quietText : 'Scale details unavailable';
  }

  async function refreshScales() {
    try {
      const data = await request(NOAA_SCALES_URL);
      const current = data && data['0'];
      if (!current || !current.G || !current.S || !current.R) {
        throw new Error('NOAA current-scale data was incomplete');
      }

      const geomagnetic = numericScale(current.G.Scale);
      const radiation = numericScale(current.S.Scale);
      const blackout = numericScale(current.R.Scale);
      setText('gScale', scaleLabel('G', geomagnetic));
      setText('sScale', scaleLabel('S', radiation));
      setText('rScale', scaleLabel('R', blackout));
      setText('gText', scaleDescription(geomagnetic, current.G.Text, 'No geomagnetic storm'));
      setText('sText', scaleDescription(radiation, current.S.Text, 'No radiation storm'));
      setText('rText', scaleDescription(blackout, current.R.Text, 'No radio blackout'));

      const date = String(current.DateStamp || '');
      const time = String(current.TimeStamp || '');
      setText('scaleUpdated', date && time ? `NOAA scales updated ${date} at ${time} UTC` : 'Current NOAA scales loaded');

    } catch (error) {
      setText('scaleUpdated', 'NOAA scale data is temporarily unavailable.');
      console.warn('NOAA space-weather scales unavailable', error);
    }
  }

  function xrayClass(flux) {
    const classes = [
      ['X', 1e-4],
      ['M', 1e-5],
      ['C', 1e-6],
      ['B', 1e-7],
      ['A', 1e-8]
    ];
    const match = classes.find(([, threshold]) => flux >= threshold);
    if (!match) {
      return 'Below A';
    }
    return `${match[0]}${(flux / match[1]).toFixed(1)}`;
  }

  function renderXrayChart(rows) {
    const usable = rows.slice(-240);
    if (!usable.length) {
      throw new Error('No usable GOES X-ray observations');
    }
    const points = usable.map((row, index) => {
      const flux = Math.max(Number(row.flux), 1e-10);
      const logFlux = Math.max(-8, Math.min(-4, Math.log10(flux)));
      const x = 42 + (usable.length === 1 ? 0 : index / (usable.length - 1) * 568);
      const y = 145 - (logFlux + 8) / 4 * 120;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });
    $('xrayLine').setAttribute('points', points.join(' '));
    setText('xrayStart', new Date(usable[0].time_tag).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }));
    setText('xrayEnd', new Date(usable[usable.length - 1].time_tag).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }));
  }

  async function refreshXray() {
    try {
      const data = await request(GOES_XRAY_URL);
      const rows = Array.isArray(data)
        ? data.filter(row => row.energy === '0.1-0.8nm' && Number.isFinite(Number(row.flux)) && Number(row.flux) > 0)
        : [];
      if (!rows.length) {
        throw new Error('GOES feed contained no valid X-ray records');
      }

      const latest = rows[rows.length - 1];
      const flux = Number(latest.flux);
      renderXrayChart(rows);
      setText('xrayClass', xrayClass(flux));
      setText('xrayMeta', `GOES-${latest.satellite || '18'} · ${flux.toExponential(2)} W/m²`);
      setText('xrayStatus', 'LIVE');
      setText('xrayUpdated', `Latest 0.1–0.8 nm observation: ${new Date(latest.time_tag).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })}`);
    } catch (error) {
      setText('xrayStatus', 'UNAVAILABLE');
      setText('xrayUpdated', 'NOAA GOES X-ray observations are temporarily unavailable.');
      console.warn('NOAA GOES X-ray data unavailable', error);
    }
  }

  async function refreshForecast() {
    try {
      const text = await request(NOAA_FORECAST_URL, 'text');
      const expected = text.match(/greatest expected 3 hr Kp for[\s\S]*?\bis\s+([0-9]+(?:\.[0-9]+)?)/i);
      const issued = text.match(/^:Issued:\s*(.+)$/m);
      if (!expected) {
        throw new Error('NOAA forecast did not include a maximum Kp value');
      }

      const forecastKp = Number(expected[1]);
      forecastKpValue = forecastKp;
      const stormText = forecastKp >= 5
        ? `G${Math.min(5, Math.floor(forecastKp) - 4)} storm possible`
        : 'Below storm threshold';
      setText('forecastKp', `${forecastKp.toFixed(1).replace(/\.0$/, '')} Kp`);
      setText('forecastSummary', stormText);
      const issuedTime = issued ? issued[1].trim().replace(/\s+UTC$/i, '') : '';
      setText('forecastUpdated', issuedTime ? `Issued ${issuedTime} UTC` : 'NOAA 3-day forecast loaded');
      updateSpaceWeatherBanner();
    } catch (error) {
      forecastKpValue = null;
      setText('forecastKp', 'Unavailable');
      setText('forecastSummary', 'The NOAA geomagnetic forecast could not be loaded.');
      setText('forecastUpdated', 'Please try refreshing the space-weather data.');
      updateSpaceWeatherBanner();
      console.warn('NOAA geomagnetic forecast unavailable', error);
    }
  }

  function drawAuroraForecast() {
    const canvas = $('auroraCanvas');
    if (!canvas || !auroraForecastPoints) {
      return;
    }
    const bounds = canvas.getBoundingClientRect();
    if (!bounds.width || !bounds.height) {
      return;
    }

    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(bounds.width * pixelRatio);
    canvas.height = Math.round(bounds.height * pixelRatio);
    const context = canvas.getContext('2d');
    if (!context) {
      throw new Error('Aurora forecast canvas is unavailable');
    }
    context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);

    const width = bounds.width;
    const height = bounds.height;
    const centerX = width / 2;
    const centerY = height / 2 + 5;
    const radius = Math.min(width * 0.43, height * 0.43);
    context.clearRect(0, 0, width, height);
    context.save();
    context.beginPath();
    context.arc(centerX, centerY, radius, 0, Math.PI * 2);
    context.clip();
    context.fillStyle = '#09141b';
    context.fillRect(0, 0, width, height);

    context.strokeStyle = '#3a5360';
    context.lineWidth = 0.7;
    for (const latitude of [60, 70, 80]) {
      const gridRadius = radius * (90 - latitude) / 40;
      context.beginPath();
      context.arc(centerX, centerY, gridRadius, 0, Math.PI * 2);
      context.stroke();
    }
    for (let longitude = 0; longitude < 180; longitude += 30) {
      const angle = longitude * Math.PI / 180;
      const x = Math.sin(angle) * radius;
      const y = Math.cos(angle) * radius;
      context.beginPath();
      context.moveTo(centerX - x, centerY - y);
      context.lineTo(centerX + x, centerY + y);
      context.stroke();
    }

    for (const [longitude, latitude, probability] of auroraForecastPoints) {
      const angle = longitude * Math.PI / 180;
      const distance = radius * (90 - latitude) / 40;
      const x = centerX + distance * Math.sin(angle);
      const y = centerY - distance * Math.cos(angle);
      context.beginPath();
      context.arc(x, y, 2.2, 0, Math.PI * 2);
      context.fillStyle = probability < 10
        ? 'rgba(85, 222, 139, 0.68)'
        : probability < 20
          ? 'rgba(105, 228, 204, 0.78)'
          : 'rgba(118, 201, 255, 0.9)';
      context.fill();
    }
    context.restore();
    context.fillStyle = '#b6c9d1';
    context.font = '700 9px system-ui, sans-serif';
    context.textAlign = 'center';
    context.fillText('N', centerX, centerY - radius + 13);
  }

  async function refreshAurora() {
    try {
      const data = await request(AURORA_FORECAST_URL);
      if (!data || !Array.isArray(data.coordinates)) {
        throw new Error('NOAA OVATION forecast did not include probability coordinates');
      }
      auroraForecastPoints = data.coordinates.filter(point =>
        Array.isArray(point) &&
        Number.isFinite(Number(point[0])) &&
        Number.isFinite(Number(point[1])) &&
        Number.isFinite(Number(point[2])) &&
        Number(point[1]) >= 50 &&
        Number(point[1]) <= 90 &&
        Number(point[2]) >= 5
      ).map(point => [Number(point[0]), Number(point[1]), Number(point[2])]);
      if (!auroraForecastPoints.length) {
        throw new Error('NOAA OVATION forecast contained no northern aurora probabilities');
      }

      const peakProbability = Math.max(...auroraForecastPoints.map(point => point[2]));
      const forecastTime = new Date(data['Forecast Time']);
      if (!Number.isFinite(forecastTime.getTime())) {
        throw new Error('NOAA OVATION forecast time was invalid');
      }
      auroraPeakProbability = peakProbability;
      drawAuroraForecast();
      $('auroraCanvas').setAttribute(
        'aria-label',
        `NOAA 30-minute northern aurora probability forecast, with a peak of ${peakProbability} percent`
      );
      setText('auroraStatus', 'LIVE');
      setText('auroraUpdated', `NOAA OVATION · valid ${forecastTime.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })} · peak ${peakProbability}%`);
      updateSpaceWeatherBanner();
    } catch (error) {
      auroraPeakProbability = null;
      setText('auroraStatus', 'UNAVAILABLE');
      setText('auroraUpdated', 'NOAA aurora probability data is temporarily unavailable.');
      updateSpaceWeatherBanner();
      console.warn('NOAA aurora forecast unavailable', error);
    }
  }

  async function refreshSolar() {
    const button = $('refreshSolar');
    button.disabled = true;
    button.textContent = 'Refreshing…';
    await Promise.all([refreshScales(), refreshXray(), refreshForecast(), refreshAurora()]);
    button.disabled = false;
    button.textContent = 'Refresh';
  }

  function formatCoordinate(value, positive, negative) {
    const direction = value >= 0 ? positive : negative;
    return `${Math.abs(value).toFixed(2)}° ${direction}`;
  }

  function normalizeLongitude(longitude) {
    return ((longitude + 540) % 360) - 180;
  }

  function solarSubpoint(date) {
    const yearStart = Date.UTC(date.getUTCFullYear(), 0, 0);
    const dayOfYear = Math.floor((Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) - yearStart) / 86400000);
    const yearLength = new Date(Date.UTC(date.getUTCFullYear(), 1, 29)).getUTCMonth() === 1 ? 366 : 365;
    const utcMinutes = date.getUTCHours() * 60 + date.getUTCMinutes() + date.getUTCSeconds() / 60;
    const gamma = 2 * Math.PI / yearLength * (dayOfYear - 1 + (utcMinutes / 60 - 12) / 24);
    const equationOfTime = 229.18 * (
      0.000075 +
      0.001868 * Math.cos(gamma) -
      0.032077 * Math.sin(gamma) -
      0.014615 * Math.cos(2 * gamma) -
      0.040849 * Math.sin(2 * gamma)
    );
    const declination =
      0.006918 -
      0.399912 * Math.cos(gamma) +
      0.070257 * Math.sin(gamma) -
      0.006758 * Math.cos(2 * gamma) +
      0.000907 * Math.sin(2 * gamma) -
      0.002697 * Math.cos(3 * gamma) +
      0.00148 * Math.sin(3 * gamma);

    return {
      latitude: declination * 180 / Math.PI,
      longitude: normalizeLongitude((720 - utcMinutes - equationOfTime) / 4)
    };
  }

  function updateDayNightOverlay() {
    if (!issNightLayer || !issSunMarker) {
      return;
    }
    const sun = solarSubpoint(new Date());
    const sunPosition = [sun.latitude, sun.longitude];
    issSunMarker.setLatLng(sunPosition);
    issNightLayer.setLatLng([-sun.latitude, normalizeLongitude(sun.longitude + 180)]);
  }

  function initIssMap() {
    if (!window.L) {
      throw new Error('Leaflet did not load');
    }
    issMap = L.map('issMap', { zoomControl: true }).setView([15, -30], 2);
    issMap.attributionControl.setPrefix(false);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      minZoom: 1,
      maxZoom: 19,
      tileSize: 256,
      attribution: '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap contributors</a>'
    }).addTo(issMap);
    issNightLayer = L.circle([0, 180], {
      radius: 10007543,
      color: '#8798fa',
      weight: 1,
      opacity: 0.75,
      dashArray: '4 5',
      fillColor: '#111c43',
      fillOpacity: 0.38,
      interactive: false
    }).addTo(issMap);
    issSunMarker = L.marker([0, 0], {
      icon: L.divIcon({
        className: 'sun-marker-wrap',
        html: '<span class="sun-marker" aria-hidden="true">☀</span>',
        iconSize: [26, 26],
        iconAnchor: [13, 13]
      }),
      keyboard: false,
      interactive: false
    }).addTo(issMap);
    issTrackLayer = L.polyline([], { color: '#c5fa72', weight: 2, opacity: 0.8, interactive: false }).addTo(issMap);
    updateDayNightOverlay();
  }

  function renderIssPosition(data) {
    const latitude = Number(data.latitude);
    const longitude = Number(data.longitude);
    const altitude = Number(data.altitude);
    const velocity = Number(data.velocity);
    const timestamp = Number(data.timestamp);
    if (
      !Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
      !Number.isFinite(longitude) || longitude < -180 || longitude > 180 ||
      !Number.isFinite(altitude) || !Number.isFinite(velocity) || !Number.isFinite(timestamp)
    ) {
      throw new Error('ISS position data was invalid');
    }

    const position = [latitude, longitude];
    if (issMarker) {
      issMarker.setLatLng(position);
    } else {
      issMarker = L.circleMarker(position, {
        radius: 8,
        color: '#09130d',
        weight: 2,
        fillColor: '#c5fa72',
        fillOpacity: 1
      }).addTo(issMap).bindTooltip('International Space Station', { direction: 'top' });
      issMap.setView(position, 2);
    }

    const previous = issTrack[issTrack.length - 1];
    if (previous && Math.abs(previous[1] - longitude) > 180) {
      issTrack = [];
    }
    issTrack.push(position);
    if (issTrack.length > 30) {
      issTrack.shift();
    }
    issTrackLayer.setLatLngs(issTrack);

    const latitudeText = formatCoordinate(latitude, 'N', 'S');
    const longitudeText = formatCoordinate(longitude, 'E', 'W');
    setText('issCoordinates', `${latitudeText} · ${longitudeText}`);
    setText('issAltitude', `${altitude.toFixed(1)} km`);
    setText('issSpeed', `${Math.round(velocity).toLocaleString()} km/h`);
    setText('issVisibility', String(data.visibility || '').toLowerCase() === 'eclipsed' ? 'Earth shadow' : 'Sunlit');
    setText('issUpdate', `Position updated ${new Date(timestamp * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' })}`);
    $('centerIss').disabled = false;
    lastIssPosition = position;
  }

  async function refreshIss() {
    if (issRequestActive) {
      return;
    }
    issRequestActive = true;
    try {
      const data = await request(ISS_URL);
      renderIssPosition(data);
    } catch (error) {
      setText('issUpdate', 'ISS position is temporarily unavailable; retrying shortly.');
      console.warn('ISS position unavailable', error);
    } finally {
      issRequestActive = false;
    }
  }

  function safeLaunchUrl(value) {
    try {
      const url = new URL(value);
      const trustedHosts = ['ll.thespacedevs.com', 'rocketlaunch.live', 'www.rocketlaunch.live'];
      return url.protocol === 'https:' && trustedHosts.includes(url.hostname) ? url.href : null;
    } catch {
      return null;
    }
  }

  function safeYouTubeVideoId(value) {
    try {
      const url = new URL(value);
      if (url.protocol !== 'https:') {
        return null;
      }
      let videoId = null;
      if (url.hostname === 'youtu.be') {
        videoId = url.pathname.split('/')[1];
      } else if (['youtube.com', 'www.youtube.com', 'm.youtube.com'].includes(url.hostname)) {
        if (url.pathname === '/watch') {
          videoId = url.searchParams.get('v');
        } else {
          const match = url.pathname.match(/^\/(?:embed|live)\/([^/]+)/);
          videoId = match ? match[1] : null;
        }
      }
      return videoId && /^[A-Za-z0-9_-]{11}$/.test(videoId) ? videoId : null;
    } catch {
      return null;
    }
  }

  function safeLaunchCoverageUrl(value) {
    try {
      const url = new URL(value);
      const trustedHosts = ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be', 'x.com', 'www.x.com', 'twitter.com', 'www.twitter.com'];
      return url.protocol === 'https:' && trustedHosts.includes(url.hostname) ? url.href : null;
    } catch {
      return null;
    }
  }

  function formatLaunchTime(value, precision) {
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) {
      return 'Launch time to be announced';
    }
    const options = { weekday: 'short', month: 'short', day: 'numeric' };
    if (!['Day', 'Month', 'Year', 'Date'].includes(precision)) {
      options.hour = 'numeric';
      options.minute = '2-digit';
      options.timeZoneName = 'short';
    }
    return date.toLocaleString(undefined, options);
  }

  function normalizeBackupLaunch(launch) {
    const provider = String(launch.provider?.name || 'Provider not listed');
    const vehicle = String(launch.vehicle?.name || '');
    const pad = launch.pad || {};
    const location = pad.location || {};
    const mission = Array.isArray(launch.missions)
      ? launch.missions.find(entry => entry && typeof entry.name === 'string')
      : null;
    const namedLaunch = typeof launch.name === 'string' && launch.name.trim() && !/^tbd$/i.test(launch.name.trim())
      ? launch.name.trim()
      : typeof mission?.name === 'string' && mission.name.trim() && !/^tbd$/i.test(mission.name.trim())
        ? mission.name.trim()
        : null;
    if (!namedLaunch) {
      return null;
    }
    const locationName = [location.name, location.state, location.country]
      .filter(value => typeof value === 'string' && value.trim())
      .filter((value, index, values) => values.indexOf(value) === index)
      .join(', ');
    const sortTimestamp = Number(launch.sort_date);
    const launchTime = launch.win_open || (Number.isFinite(sortTimestamp) ? new Date(sortTimestamp * 1000).toISOString() : '');
    const statusName = typeof launch.status === 'string'
      ? launch.status
      : typeof launch.status?.name === 'string'
        ? launch.status.name
        : '';

    return {
      name: namedLaunch,
      net: launchTime,
      net_precision: { name: 'Minute' },
      status: statusName ? { name: statusName } : null,
      launch_service_provider: { name: [provider, vehicle].filter(Boolean).join(' · ') },
      pad: { name: pad.name || '', location: { name: locationName || 'Launch site not listed' } },
      mission: {
        name: namedLaunch,
        description: launch.mission_description || mission?.description || launch.launch_description || ''
      },
      url: typeof launch.slug === 'string' && launch.slug
        ? `https://www.rocketlaunch.live/launch/${encodeURIComponent(launch.slug)}`
        : null
    };
  }

  function createLaunchCard(launch) {
    const item = document.createElement('article');
    item.className = 'launch-item';

    const head = document.createElement('div');
    head.className = 'launch-item-head';
    const title = document.createElement('h3');
    title.textContent = launch.name || launch.mission?.name || 'Launch details pending';
    head.append(title);

    if (launch.status?.name) {
      const badge = document.createElement('span');
      badge.className = 'launch-badge';
      badge.textContent = launch.status.name;
      const normalizedStatus = launch.status.name.toLowerCase().replace(/[-_]+/g, ' ').trim();
      if (/\bno\s+go\b/.test(normalizedStatus)) {
        badge.classList.add('is-no-go');
      } else if (/\bgo\b/.test(normalizedStatus)) {
        badge.classList.add('is-go');
      }
      head.append(badge);
    }
    item.append(head);

    const provider = launch.launch_service_provider?.name || 'Provider not listed';
    const location = launch.pad?.location?.name || launch.pad?.name || 'Launch site not listed';
    const meta = document.createElement('p');
    meta.className = 'launch-meta';
    meta.textContent = `${formatLaunchTime(launch.net || launch.window_start, launch.net_precision?.name)} · ${provider} · ${location}`;
    item.append(meta);

    if (launch.mission?.description) {
      const summary = document.createElement('p');
      summary.className = 'launch-meta launch-description';
      summary.textContent = launch.mission.description;
      item.append(summary);
    }

    const webcasts = Array.isArray(launch.vidURLs)
      ? launch.vidURLs.filter(video => video && video.type?.name === 'Official Webcast')
      : [];
    const youtubeWebcast = webcasts.find(video => safeYouTubeVideoId(video.url));
    if (youtubeWebcast) {
      const videoId = safeYouTubeVideoId(youtubeWebcast.url);
      const disclosure = document.createElement('details');
      disclosure.className = 'launch-webcast';
      const summary = document.createElement('summary');
      summary.textContent = 'Play official launch coverage';
      disclosure.append(summary);

      const frame = document.createElement('div');
      frame.className = 'launch-webcast-frame';
      const player = document.createElement('iframe');
      player.src = `https://www.youtube-nocookie.com/embed/${videoId}?autoplay=0&controls=1&playsinline=1&rel=0`;
      player.title = `${launch.name || 'Launch'} official webcast`;
      player.loading = 'lazy';
      player.referrerPolicy = 'strict-origin-when-cross-origin';
      player.allow = 'accelerometer; encrypted-media; gyroscope; picture-in-picture; web-share';
      player.allowFullscreen = true;
      frame.append(player);
      disclosure.append(frame);
      const webcastNote = document.createElement('p');
      webcastNote.className = 'launch-meta';
      webcastNote.textContent = 'Press play when the broadcast is available, then unmute in the player controls.';
      disclosure.append(webcastNote);
      const webcastUrl = safeLaunchCoverageUrl(youtubeWebcast.url);
      if (webcastUrl) {
        const link = document.createElement('a');
        link.href = webcastUrl;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = 'Open webcast on YouTube';
        disclosure.append(link);
      }
      item.append(disclosure);
    } else if (webcasts.length) {
      const webcastUrl = safeLaunchCoverageUrl(webcasts[0].url);
      if (webcastUrl) {
        const link = document.createElement('a');
        link.href = webcastUrl;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = 'Open official launch coverage';
        item.append(link);
      }
    }

    const url = safeLaunchUrl(launch.url);
    if (url) {
      const link = document.createElement('a');
      link.href = url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = 'Launch details';
      item.append(link);
    }
    return item;
  }

  async function refreshLaunches() {
    const cached = readLaunchCache();
    if (launchesRequestActive) {
      return;
    }
    launchesRequestActive = true;
    const button = $('refreshLaunches');
    button.disabled = true;
    button.textContent = 'Loading…';
    try {
      const now = Date.now();
      if (cached && now - cached.savedAt < LAUNCH_CACHE_MAX_AGE) {
        renderLaunches(cached.results);
        setText('launchStatus', `Showing saved results from ${cached.source || 'the launch provider'} · ${formatCacheTime(cached.savedAt)}.`);
        return;
      }

      const lastAttempt = readLaunchAttempt();
      if (lastAttempt && now - lastAttempt < LAUNCH_RETRY_DELAY) {
        if (cached) {
          renderLaunches(cached.results);
          setText('launchStatus', `Launch feeds were just checked; showing saved results from ${cached.source || 'the launch provider'} · ${formatCacheTime(cached.savedAt)}.`);
        } else {
          $('launchList').replaceChildren();
          const message = document.createElement('p');
          message.className = 'empty-state';
          message.textContent = `Launch feeds were just checked. Please retry after ${formatCacheTime(lastAttempt + LAUNCH_RETRY_DELAY)}.`;
          $('launchList').append(message);
          setText('launchStatus', 'Waiting before retrying the launch providers.');
        }
        return;
      }

      setText('launchStatus', 'Loading upcoming launches…');
      saveLaunchAttempt(now);
      let launches;
      let source;
      let primaryError;
      try {
        const data = await request(LAUNCHES_URL);
        launches = Array.isArray(data.results) ? data.results : [];
        if (!launches.length) {
          throw new Error('The Space Devs returned no upcoming launches');
        }
        source = 'The Space Devs';
      } catch (error) {
        primaryError = error;
        console.warn('The Space Devs feed unavailable; trying RocketLaunch.Live', error);
        try {
          const backupData = await request(LAUNCHES_FALLBACK_URL);
          const backupResults = Array.isArray(backupData.result) ? backupData.result : [];
          launches = backupResults.map(normalizeBackupLaunch).filter(Boolean);
          if (!launches.length) {
            throw new Error('RocketLaunch.Live returned no upcoming launches');
          }
          source = 'RocketLaunch.Live';
        } catch (backupError) {
          const primaryMessage = primaryError instanceof Error ? primaryError.message : 'primary feed failed';
          const backupMessage = backupError instanceof Error ? backupError.message : 'backup feed failed';
          throw new Error(`The Space Devs: ${primaryMessage}; RocketLaunch.Live: ${backupMessage}`);
        }
      }

      saveLaunchCache(launches, source);
      renderLaunches(launches);
      setText(
        'launchStatus',
        source === 'The Space Devs'
          ? `Showing the next ${Math.min(launches.length, 8)} launches from The Space Devs.`
          : `The Space Devs is unavailable; showing the next ${Math.min(launches.length, 8)} launches from RocketLaunch.Live.`
      );
    } catch (error) {
      if (cached) {
        renderLaunches(cached.results);
        setText('launchStatus', `Both launch feeds are unavailable; showing saved ${cached.source || 'launch'} results from ${formatCacheTime(cached.savedAt)}.`);
      } else {
        $('launchList').replaceChildren();
        const message = document.createElement('p');
        message.className = 'empty-state';
        message.textContent = 'The launch schedule could not be loaded from either provider. Please try again later.';
        $('launchList').append(message);
        setText('launchStatus', 'Both launch data providers are temporarily unavailable.');
      }
      console.warn('Upcoming launch data unavailable', error);
    } finally {
      launchesRequestActive = false;
      button.disabled = false;
      button.textContent = 'Refresh launches';
    }
  }

  function renderLaunches(launches) {
    $('launchList').replaceChildren(...launches.slice(0, 8).map(createLaunchCard));
  }

  function readLaunchCache() {
    try {
      const cached = JSON.parse(localStorage.getItem(LAUNCH_CACHE_KEY) || 'null');
      if (
        cached &&
        Number.isFinite(cached.savedAt) &&
        cached.savedAt <= Date.now() &&
        Array.isArray(cached.results) &&
        cached.results.length
      ) {
        return cached;
      }
    } catch (error) {
      console.warn('Saved launch data could not be read', error);
    }
    return null;
  }

  function saveLaunchCache(results, source) {
    try {
      localStorage.setItem(LAUNCH_CACHE_KEY, JSON.stringify({ savedAt: Date.now(), source, results }));
      localStorage.removeItem(LAUNCH_RETRY_KEY);
    } catch (error) {
      console.warn('Launch data could not be saved for offline use', error);
    }
  }

  function readLaunchAttempt() {
    try {
      const timestamp = Number(localStorage.getItem(LAUNCH_RETRY_KEY));
      return Number.isFinite(timestamp) && timestamp > 0 && timestamp <= Date.now() ? timestamp : 0;
    } catch (error) {
      console.warn('Launch retry time could not be read', error);
      return 0;
    }
  }

  function saveLaunchAttempt(timestamp) {
    try {
      localStorage.setItem(LAUNCH_RETRY_KEY, String(timestamp));
    } catch (error) {
      console.warn('Launch retry time could not be saved', error);
    }
  }

  function formatCacheTime(timestamp) {
    return new Date(timestamp).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' });
  }

  let bannerAlerts = [];
  let bannerAlertIndex = 0;
  let bannerRefreshActive = false;

  function savedBannerLocation() {
    try {
      const saved = JSON.parse(localStorage.getItem('teamnator-last-location') || 'null');
      const latitude = Number(saved?.latitude);
      const longitude = Number(saved?.longitude);
      if (
        saved &&
        Number.isFinite(latitude) && latitude >= -90 && latitude <= 90 &&
        Number.isFinite(longitude) && longitude >= -180 && longitude <= 180
      ) {
        return { ...saved, latitude, longitude };
      }
    } catch (error) {
      console.warn('Saved storm-desk location could not be read', error);
    }
    return null;
  }

  async function resolveBannerLocation() {
    const saved = savedBannerLocation();
    if (saved) {
      return saved;
    }

    let query = 'Oklahoma City';
    try {
      query = localStorage.getItem('teamnator-last-place') || query;
    } catch (error) {
      console.warn('Saved storm-desk place could not be read', error);
    }

    try {
      const data = await request(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(query)}&count=1&language=en&format=json`);
      const place = Array.isArray(data.results) ? data.results[0] : null;
      if (place && Number.isFinite(Number(place.latitude)) && Number.isFinite(Number(place.longitude))) {
        return { ...place, latitude: Number(place.latitude), longitude: Number(place.longitude) };
      }
      throw new Error('No matching location was returned');
    } catch (error) {
      console.warn('Storm-desk location lookup failed; using Oklahoma City', error);
      return { name: 'Oklahoma City', latitude: 35.4676, longitude: -97.5164 };
    }
  }

  function updateSpaceWeatherBanner() {
    const box = $('topSpaceWeatherBox');
    box.classList.remove('chance-red', 'chance-orange', 'chance-yellow', 'chance-green');
    if (!Number.isFinite(auroraPeakProbability)) {
      setText('topSpaceWeatherLabel', 'Aurora probability unavailable');
      setText('topSpaceWeatherMeta', 'NOAA OVATION data will retry');
      $('topSpaceWeatherMeter').style.width = '0%';
      return;
    }

    const rawProbability = Math.max(0, Math.min(100, auroraPeakProbability));
    const probability = Math.round(rawProbability);
    const chanceLevel = rawProbability < 25
      ? 'chance-red'
      : rawProbability < 50
        ? 'chance-orange'
        : rawProbability < 75
          ? 'chance-yellow'
          : 'chance-green';
    const forecast = forecastKpValue === null
      ? '3-day Kp forecast unavailable'
      : `3-day max Kp ${forecastKpValue.toFixed(1).replace(/\.0$/, '')}`;
    box.classList.add(chanceLevel);
    setText('topSpaceWeatherLabel', `${probability}% aurora chance`);
    setText('topSpaceWeatherMeta', `NOAA OVATION peak northern probability · ${forecast}`);
    $('topSpaceWeatherMeter').style.width = `${rawProbability}%`;
  }

  function alertTone(event) {
    const text = String(event || '').toLowerCase();
    return text.includes('warning') || text.includes('emergency')
      ? 'tone-warning'
      : text.includes('watch')
        ? 'tone-watch'
        : text.includes('advisory') || text.includes('statement')
          ? 'tone-advisory'
          : 'tone-watch';
  }

  function renderBannerAlert() {
    const box = $('topAlertBox');
    box.classList.remove('tone-clear', 'tone-watch', 'tone-advisory', 'tone-warning', 'tone-offline');
    if (!bannerAlerts.length) {
      box.classList.add('tone-clear');
      setText('topAlertCycle', 'ALL CLEAR');
      setText('alerttitle', 'No active NWS alerts');
      setText('alerttext', 'No current alerts for this location.');
      return;
    }

    const alert = bannerAlerts[bannerAlertIndex % bannerAlerts.length];
    box.classList.add(alertTone(alert.event));
    setText('topAlertCycle', bannerAlerts.length > 1 ? `ALERT ${bannerAlertIndex + 1} OF ${bannerAlerts.length}` : '1 ACTIVE');
    setText('alerttitle', alert.event);
    setText('alerttext', alert.area);
  }

  async function refreshLocalAlerts(place) {
    try {
      const data = await request(`https://api.weather.gov/alerts/active?point=${place.latitude},${place.longitude}`);
      bannerAlerts = (Array.isArray(data.features) ? data.features : []).map(feature => {
        const properties = feature && feature.properties ? feature.properties : {};
        return {
          event: typeof properties.event === 'string' ? properties.event : 'Weather alert',
          area: String(properties.areaDesc || '').split(';').slice(0, 2).join(' · ')
        };
      });
      bannerAlertIndex = 0;
      renderBannerAlert();
    } catch (error) {
      const box = $('topAlertBox');
      box.classList.remove('tone-clear', 'tone-watch', 'tone-advisory', 'tone-warning');
      box.classList.add('tone-offline');
      setText('topAlertCycle', 'FEED OFFLINE');
      setText('alerttitle', 'Alert feed unavailable');
      setText('alerttext', 'Unable to reach the NWS right now.');
      console.warn('Local NWS alerts unavailable', error);
    }
  }

  async function refreshHeaderBanner() {
    if (bannerRefreshActive) {
      return;
    }
    bannerRefreshActive = true;
    try {
      const place = await resolveBannerLocation();
      await refreshLocalAlerts(place);
    } finally {
      bannerRefreshActive = false;
    }
  }

  function updateClock() {
    setText('clock', new Intl.DateTimeFormat(undefined, {
      weekday: 'long',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      second: '2-digit',
      timeZoneName: 'short'
    }).format(new Date()));
  }

  function start() {
    updateClock();
    window.setInterval(updateClock, 1000);
    try {
      initIssMap();
      $('centerIss').addEventListener('click', () => {
        if (issMap && lastIssPosition) {
          issMap.setView(lastIssPosition, Math.max(issMap.getZoom(), 3));
        }
      });
      void refreshIss();
      window.setInterval(() => {
        if (!document.hidden) {
          void refreshIss();
          updateDayNightOverlay();
        }
      }, 60000);
    } catch (error) {
      setText('issUpdate', 'The ISS map could not be initialized; position details may still load.');
      console.warn('ISS map initialization failed', error);
      void refreshIss();
    }

    $('refreshSolar').addEventListener('click', () => void refreshSolar());
    $('refreshLaunches').addEventListener('click', () => void refreshLaunches());
    window.addEventListener('resize', drawAuroraForecast);
    window.addEventListener('teamnator:locationchange', () => {
      void refreshHeaderBanner();
    });

    void refreshHeaderBanner();
    window.setInterval(() => {
      if (!document.hidden) {
        void refreshHeaderBanner();
      }
    }, 10 * 60 * 1000);
    window.setInterval(() => {
      if (bannerAlerts.length > 1) {
        bannerAlertIndex = (bannerAlertIndex + 1) % bannerAlerts.length;
        renderBannerAlert();
      }
    }, 7000);
    void refreshSolar();
    void refreshLaunches();
    window.setInterval(() => {
      if (!document.hidden) {
        void refreshAurora();
      }
    }, 10 * 60 * 1000);
  }

  start();
})();
