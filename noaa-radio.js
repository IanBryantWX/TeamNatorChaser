(() => {
  const LOCATION_KEY = 'teamnator-last-location';
  const MUTE_KEY = 'teamnator-noaa-radio-muted';
  const STATION_CACHE_KEY = 'teamnator-nwr-stations';
  const STREAM_CACHE_KEY = 'teamnator-nwr-streams';
  const STATION_CACHE_AGE = 24 * 60 * 60 * 1000;
  const STREAM_CACHE_AGE = 5 * 60 * 1000;
  const STATION_DATA_URL = 'https://www.weather.gov/source/nwr/JS/ccl-data.js';
  const STREAM_DATA_URL = 'https://wxradio.org/status-json.xsl';

  const header = document.querySelector('.topright');
  if (!header) return;

  const widget = document.createElement('section');
  widget.className = 'noaa-radio-widget';
  widget.setAttribute('aria-label', 'NOAA Weather Radio');
  widget.innerHTML = `
    <div class="noaa-radio-copy">
      <strong class="noaa-radio-title">NOAA WEATHER RADIO</strong>
      <span class="noaa-radio-station" id="noaaRadioStation" role="status" aria-live="polite">Waiting for a selected location…</span>
      <span class="noaa-radio-note" id="noaaRadioNote"></span>
    </div>
    <div class="noaa-radio-actions">
      <button type="button" class="noaa-radio-button" id="noaaRadioListen" disabled>Listen</button>
      <button type="button" class="noaa-radio-button" id="noaaRadioMute" aria-pressed="false">Mute</button>
      <a class="noaa-radio-details" id="noaaRadioDetails" href="https://www.weather.gov/nwr/station_search" target="_blank" rel="noopener noreferrer">NWS station info</a>
    </div>
    <span class="noaa-radio-playback" id="noaaRadioPlayback" role="status" aria-live="polite"></span>
    <p class="noaa-radio-disclaimer">Do not rely on internet radio for life-safety alerts.</p>
    <audio id="noaaRadioAudio" preload="none"></audio>`;
  header.appendChild(widget);

  const stationLabel = widget.querySelector('#noaaRadioStation');
  const noteLabel = widget.querySelector('#noaaRadioNote');
  const playbackLabel = widget.querySelector('#noaaRadioPlayback');
  const listenButton = widget.querySelector('#noaaRadioListen');
  const muteButton = widget.querySelector('#noaaRadioMute');
  const detailsLink = widget.querySelector('#noaaRadioDetails');
  const audio = widget.querySelector('#noaaRadioAudio');

  let stationPromise;
  let streamPromise;
  let selectionVersion = 0;
  let selectedFeed = null;
  let lastLocationKey = '';
  let nearbyStations = [];
  let nearestTransmitter = null;
  let currentCandidateIndex = 0;
  let playbackRequested = false;
  let playbackAttempt = 0;

  try {
    audio.muted = localStorage.getItem(MUTE_KEY) === 'true';
  } catch (error) {
    console.warn('NOAA radio mute preference could not be read', error);
  }
  updateMuteButton();

  function setPlaybackStatus(message) {
    playbackLabel.textContent = message;
  }

  function updateMuteButton() {
    muteButton.textContent = audio.muted ? 'Unmute' : 'Mute';
    muteButton.setAttribute('aria-pressed', String(audio.muted));
    muteButton.setAttribute('aria-label', audio.muted ? 'Unmute NOAA radio audio' : 'Mute NOAA radio audio');
  }

  function readCache(key, maxAge) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return null;
      const cached = JSON.parse(raw);
      if (!cached || !Number.isFinite(cached.savedAt) || Date.now() - cached.savedAt > maxAge) return null;
      return cached.data || null;
    } catch (error) {
      console.warn('NOAA radio cache could not be read', error);
      return null;
    }
  }

  function writeCache(key, data) {
    try {
      localStorage.setItem(key, JSON.stringify({ savedAt: Date.now(), data }));
    } catch (error) {
      console.warn('NOAA radio data could not be cached', error);
    }
  }

  async function loadStations() {
    const cached = readCache(STATION_CACHE_KEY, STATION_CACHE_AGE);
    if (Array.isArray(cached) && cached.length) return cached;

    const response = await fetch(STATION_DATA_URL, { cache: 'no-cache' });
    if (!response.ok) throw new Error(`NWS transmitter data returned ${response.status}.`);
    const source = await response.text();
    const start = source.indexOf('[');
    const end = source.lastIndexOf(']');
    if (start < 0 || end <= start) throw new Error('NWS transmitter data had an unexpected format.');

    const records = JSON.parse(source.slice(start, end + 1))
      .filter(station => station.callsign && Number.isFinite(Number(station.lat)) && Number.isFinite(Number(station.lon)))
      .map(station => ({
        call: String(station.callsign).toUpperCase(),
        name: String(station.sitename || station.siteloc || 'NOAA transmitter'),
        state: String(station.sitestate || ''),
        latitude: Number(station.lat),
        longitude: Number(station.lon),
        frequency: String(station.freq || ''),
        status: String(station.status || 'Unknown')
      }));
    if (!records.length) throw new Error('NWS transmitter data contained no usable stations.');

    writeCache(STATION_CACHE_KEY, records);
    return records;
  }

  async function loadStreams() {
    const cached = readCache(STREAM_CACHE_KEY, STREAM_CACHE_AGE);
    if (Array.isArray(cached)) return cached;

    const response = await fetch(STREAM_DATA_URL, { cache: 'no-cache' });
    if (!response.ok) throw new Error(`WXRadio stream directory returned ${response.status}.`);
    const data = await response.json();
    const sources = data.icestats && data.icestats.source;
    const entries = Array.isArray(sources) ? sources : sources ? [sources] : [];
    const streams = [];

    for (const entry of entries) {
      if (!entry || typeof entry.listenurl !== 'string') continue;
      let sourceUrl;
      try {
        sourceUrl = new URL(entry.listenurl);
      } catch (error) {
        console.warn('Ignoring a NOAA radio stream with an invalid URL', error);
        continue;
      }
      if (sourceUrl.hostname !== 'wxradio.org') continue;

      const calls = sourceUrl.pathname.match(/[A-Z]{3}\d{2}(?=$|-)/gi);
      if (!calls || !calls.length) continue;
      const mount = sourceUrl.pathname;
      streams.push({
        call: calls[calls.length - 1].toUpperCase(),
        url: `https://wxradio.org${mount}`,
        alternate: /-alt\d*$/i.test(mount)
      });
    }

    if (!streams.length) throw new Error('WXRadio did not list any NWS transmitter streams.');
    writeCache(STREAM_CACHE_KEY, streams);
    return streams;
  }

  function getStoredLocation() {
    try {
      const location = JSON.parse(localStorage.getItem(LOCATION_KEY) || 'null');
      if (!location) return null;
      const latitude = Number(location.latitude);
      const longitude = Number(location.longitude);
      if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
          !Number.isFinite(longitude) || longitude < -180 || longitude > 180) return null;
      return { latitude, longitude };
    } catch (error) {
      console.warn('The saved NOAA radio location could not be read', error);
      return null;
    }
  }

  function milesBetween(latitude1, longitude1, latitude2, longitude2) {
    const radians = degrees => degrees * Math.PI / 180;
    const latitudeDelta = radians(latitude2 - latitude1);
    const longitudeDelta = radians(longitude2 - longitude1);
    const a = Math.sin(latitudeDelta / 2) ** 2 +
      Math.cos(radians(latitude1)) * Math.cos(radians(latitude2)) *
      Math.sin(longitudeDelta / 2) ** 2;
    return 3958.8 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  function formatDistance(distance) {
    return `${distance < 10 ? distance.toFixed(1) : Math.round(distance)} mi`;
  }

  function chooseStation(stations, streams, location) {
    const streamByCall = new Map();
    for (const stream of streams) {
      const existing = streamByCall.get(stream.call);
      if (!existing || (existing.alternate && !stream.alternate)) {
        streamByCall.set(stream.call, stream);
      }
    }

    const nearby = stations
      .map(station => ({
        ...station,
        distance: milesBetween(location.latitude, location.longitude, station.latitude, station.longitude)
      }))
      .sort((a, b) => a.distance - b.distance);
    const nearestTransmitter = nearby[0];
    const onlineStations = nearby
      .filter(station => streamByCall.has(station.call))
      .map(station => ({ ...station, stream: streamByCall.get(station.call) }));
    return {
      nearestTransmitter,
      onlineStations
    };
  }

  function setStationDetails(station, nearestTransmitter) {
    selectedFeed = station ? station.stream : null;
    listenButton.disabled = !selectedFeed;
    detailsLink.href = station
      ? `https://www.weather.gov/nwr/sites?site=${encodeURIComponent(station.call)}`
      : nearestTransmitter
        ? `https://www.weather.gov/nwr/sites?site=${encodeURIComponent(nearestTransmitter.call)}`
        : 'https://www.weather.gov/nwr/station_search';

    if (!station) {
      stationLabel.textContent = 'No online station stream is currently listed.';
      noteLabel.textContent = '';
      return;
    }

    const frequency = station.frequency ? ` · ${station.frequency} MHz` : '';
    const streamLabel = currentCandidateIndex ? 'Backup: ' : '';
    stationLabel.textContent = `${streamLabel}${station.name} (${station.call})${frequency} · ${formatDistance(station.distance)}`;

    if (nearestTransmitter && nearestTransmitter.call !== station.call) {
      noteLabel.textContent = `Closest transmitter: ${nearestTransmitter.name} (${nearestTransmitter.call}) · ${formatDistance(nearestTransmitter.distance)}.`;
    } else if (station.status.toUpperCase() !== 'NORMAL') {
      noteLabel.textContent = `Transmitter status: ${station.status}.`;
    } else {
      noteLabel.textContent = 'Auto-selected for your location.';
    }
  }

  function finishPlaybackFailure(error) {
    console.warn('NOAA radio playback failed', error);
    playbackRequested = false;
    currentCandidateIndex = 0;
    listenButton.textContent = 'Listen';
    setStationDetails(nearbyStations[0] || null, nearestTransmitter);
    setPlaybackStatus('Nearby internet streams could not start. Try again later or check NWS station details.');
  }

  async function playStationAt(index) {
    const maxAttempts = Math.min(nearbyStations.length, 3);
    const station = nearbyStations[index];
    if (!station || index >= maxAttempts) {
      finishPlaybackFailure(new Error('No nearby stream could be played.'));
      return;
    }

    currentCandidateIndex = index;
    setStationDetails(station, nearestTransmitter);
    listenButton.textContent = 'Stop';
    if (audio.src !== station.stream.url) audio.src = station.stream.url;
    setPlaybackStatus(index ? `Trying the next available stream: ${station.name}…` : 'Connecting to the NOAA radio stream…');
    const attempt = ++playbackAttempt;
    try {
      await audio.play();
    } catch (error) {
      if (attempt !== playbackAttempt || !playbackRequested) return;
      console.warn(`NOAA radio stream ${station.call} could not start`, error);
      if (index + 1 < maxAttempts) {
        playStationAt(index + 1);
      } else {
        finishPlaybackFailure(error);
      }
    }
  }

  listenButton.addEventListener('click', () => {
    if (!selectedFeed) return;
    if (playbackRequested) {
      playbackRequested = false;
      playbackAttempt++;
      audio.pause();
      listenButton.textContent = 'Listen';
      setPlaybackStatus('Radio stopped.');
      return;
    }
    playbackRequested = true;
    playStationAt(currentCandidateIndex);
  });

  muteButton.addEventListener('click', () => {
    audio.muted = !audio.muted;
    updateMuteButton();
    try {
      localStorage.setItem(MUTE_KEY, String(audio.muted));
    } catch (error) {
      console.warn('NOAA radio mute preference could not be saved', error);
    }
  });

  audio.addEventListener('playing', () => {
    listenButton.textContent = 'Stop';
    setPlaybackStatus('Live internet audio is playing.');
  });
  audio.addEventListener('pause', () => {
    if (!playbackRequested) listenButton.textContent = 'Listen';
  });
  audio.addEventListener('error', () => {
    if (!playbackRequested) {
      listenButton.textContent = 'Listen';
      setPlaybackStatus('The radio stream is unavailable right now.');
    }
  });

  async function refreshForSavedLocation() {
    const version = ++selectionVersion;
    const location = getStoredLocation();
    if (!location) {
      lastLocationKey = '';
      selectedFeed = null;
      nearbyStations = [];
      nearestTransmitter = null;
      playbackRequested = false;
      playbackAttempt++;
      listenButton.disabled = true;
      stationLabel.textContent = 'Choose a location on Home to find a nearby station.';
      noteLabel.textContent = '';
      if (!audio.paused) audio.pause();
      return;
    }

    const locationKey = `${location.latitude},${location.longitude}`;
    if (locationKey === lastLocationKey && selectedFeed) return;
    lastLocationKey = locationKey;
    stationLabel.textContent = 'Finding nearby NOAA stations…';
    noteLabel.textContent = '';

    try {
      if (!stationPromise) {
        stationPromise = loadStations().catch(error => {
          stationPromise = null;
          throw error;
        });
      }
      if (!streamPromise) {
        streamPromise = loadStreams().catch(error => {
          streamPromise = null;
          throw error;
        });
      }
      const [stations, streams] = await Promise.all([stationPromise, streamPromise]);
      if (version !== selectionVersion) return;
      const result = chooseStation(stations, streams, location);
      const wasPlaying = playbackRequested;
      nearbyStations = result.onlineStations;
      nearestTransmitter = result.nearestTransmitter;
      currentCandidateIndex = 0;
      setStationDetails(nearbyStations[0] || null, nearestTransmitter);

      if (!nearbyStations.length) {
        const nearest = result.nearestTransmitter;
        noteLabel.textContent = nearest
          ? `Closest transmitter: ${nearest.name} (${nearest.call}) · ${formatDistance(nearest.distance)}. No public internet stream is listed.`
          : 'No transmitter locations were returned by the NWS.';
        listenButton.disabled = true;
        playbackRequested = false;
        playbackAttempt++;
        if (!audio.paused) audio.pause();
      } else if (wasPlaying && audio.src !== selectedFeed.url) {
        playbackRequested = true;
        playStationAt(0);
      }
    } catch (error) {
      if (version !== selectionVersion) return;
      console.error('Nearby NOAA radio selection failed', error);
      playbackRequested = false;
      playbackAttempt++;
      if (!audio.paused) audio.pause();
      selectedFeed = null;
      stationLabel.textContent = 'Nearby NOAA radio data is unavailable.';
      noteLabel.textContent = 'Check your connection or use the official NWS station search.';
      detailsLink.href = 'https://www.weather.gov/nwr/station_search';
      listenButton.disabled = true;
    }
  }

  window.addEventListener('teamnator:locationchange', refreshForSavedLocation);
  window.addEventListener('storage', event => {
    if (event.key === LOCATION_KEY) refreshForSavedLocation();
  });
  refreshForSavedLocation();
})();
