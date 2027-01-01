(() => {
  const currentLocationKey = 'teamnator-last-location';
  const placeInput = document.getElementById('placeInput');
  const locationButton = document.getElementById('useMyLocation');
  const rightNow = document.getElementById('rightNow');
  if (!placeInput || !locationButton || !rightNow) return;

  const card = document.createElement('article');
  card.className = 'card weather-advice';
  card.setAttribute('aria-live', 'polite');
  card.innerHTML = `
    <div class="cardhead"><h2>What to wear</h2><span class="tag">OUTDOOR CONDITIONS</span></div>
    <p class="weather-advice-summary">Checking local weather…</p>
    <div class="weather-advice-items" aria-label="Clothing recommendations"></div>
    <div class="weather-advice-umbrella">
      <span class="weather-advice-umbrella-icon" aria-hidden="true">
        <svg viewBox="0 0 48 48"><path d="M5 23a19 19 0 0 1 38 0c-3 0-5-2-7-2s-4 2-7 2-5-2-7-2-4 2-7 2-5-2-10-2Z"/><path d="M24 22v16a5 5 0 0 0 10 0v-2"/></svg>
      </span>
      <span>Umbrella chance</span>
      <span class="weather-advice-meter" aria-hidden="true"><span></span></span>
      <strong>—%</strong>
    </div>
    <p class="weather-advice-source">NWS and Open-Meteo forecast</p>
    <p class="weather-advice-alert" hidden></p>`;
  rightNow.insertAdjacentElement('afterend', card);

  const advice = card.querySelector('.weather-advice-summary');
  const clothingItems = card.querySelector('.weather-advice-items');
  const meter = card.querySelector('.weather-advice-meter span');
  const chanceLabel = card.querySelector('.weather-advice-umbrella strong');
  const sourceLabel = card.querySelector('.weather-advice-source');
  const alertLabel = card.querySelector('.weather-advice-alert');
  let requestId = 0;

  function currentLocation() {
    try {
      const location = JSON.parse(localStorage.getItem(currentLocationKey) || 'null');
      const latitude = Number(location && location.latitude);
      const longitude = Number(location && location.longitude);
      if (Number.isFinite(latitude) && latitude >= -90 && latitude <= 90 &&
          Number.isFinite(longitude) && longitude >= -180 && longitude <= 180) {
        return { latitude, longitude };
      }
    } catch (error) {
      console.warn('Weather advice could not read the saved location:', error);
    }
    return null;
  }

  async function nwsRainChance(latitude, longitude) {
    const pointResponse = await fetch(`https://api.weather.gov/points/${latitude},${longitude}`, {
      headers: { Accept: 'application/geo+json' }
    });
    if (!pointResponse.ok) throw new Error(`NWS forecast lookup returned ${pointResponse.status}.`);
    const pointData = await pointResponse.json();
    const hourlyUrl = pointData.properties && pointData.properties.forecastHourly;
    if (!hourlyUrl) throw new Error('NWS did not provide an hourly forecast for this location.');

    const forecastResponse = await fetch(hourlyUrl, { headers: { Accept: 'application/geo+json' } });
    if (!forecastResponse.ok) throw new Error(`NWS hourly forecast returned ${forecastResponse.status}.`);
    const forecast = await forecastResponse.json();
    const periods = forecast.properties && forecast.properties.periods;
    if (!Array.isArray(periods) || !periods.length) throw new Error('NWS hourly forecast contained no periods.');

    const chances = periods.slice(0, 12)
      .map(period => period.probabilityOfPrecipitation && period.probabilityOfPrecipitation.value)
      .filter(value => Number.isFinite(value));
    if (!chances.length) throw new Error('NWS hourly forecast contained no precipitation probabilities.');
    return Math.max(...chances);
  }

  const clothingIcons = {
    coat: '<path d="m16 12 5-4h6l5 4 7 9-5 3-4-5v21H18V19l-4 5-5-3 7-9Z"/><path d="M21 8a3 3 0 0 0 6 0M24 13v27"/>',
    hat: '<path d="M10 27c1-9 6-16 14-16s13 7 14 16H10Z"/><path d="M7 27h34v6H7z"/>',
    gloves: '<path d="M13 24V13a2.5 2.5 0 0 1 5 0v7-11a2.5 2.5 0 0 1 5 0v10-9a2.5 2.5 0 0 1 5 0v10-6a2.5 2.5 0 0 1 5 0v14l-5 9H17l-6-9v-6a2.5 2.5 0 0 1 5 0Z"/><path d="M35 28h5v10h-5"/>',
    jacket: '<path d="m16 12 5-4h6l5 4 7 9-5 3-4-5v21H18V19l-4 5-5-3 7-9Z"/><path d="M21 8v7l3 3 3-3V8"/>',
    layers: '<path d="M24 8 39 17 24 26 9 17 24 8Z"/><path d="m9 24 15 9 15-9M9 31l15 9 15-9"/>',
    breathable: '<path d="M9 28c5 0 5-8 10-8 6 0 6 8 12 8 3 0 5-2 8-5M9 37c5 0 5-7 10-7 6 0 6 7 12 7 3 0 5-2 8-4"/><path d="M9 13h23"/>',
    boots: '<path d="M13 9h13v17l7 5 7 2v7H9v-5l4-5V9Z"/><path d="M13 27h13M10 35h27"/>',
    raincoat: '<path d="m16 12 5-4h6l5 4 7 9-5 3-4-5v21H18V19l-4 5-5-3 7-9Z"/><path d="M21 8a3 3 0 0 0 6 0M21 22l3 3 3-3M24 25v9"/>',
    wind: '<path d="M7 17h23a5 5 0 1 0-5-5M7 24h31a4 4 0 1 1-4 4M7 31h20a5 5 0 1 1-5 5"/>',
    sun: '<circle cx="24" cy="24" r="8"/><path d="M24 5v5m0 28v5M5 24h5m28 0h5M10.5 10.5l3.5 3.5m20 20 3.5 3.5m0-27-3.5 3.5m-20 20-3.5 3.5"/>'
  };

  function renderClothing(items) {
    clothingItems.replaceChildren();
    for (const item of items) {
      const tile = document.createElement('div');
      tile.className = 'weather-advice-item';
      const icon = document.createElement('span');
      icon.className = 'weather-advice-icon';
      icon.setAttribute('aria-hidden', 'true');
      icon.innerHTML = `<svg viewBox="0 0 48 48">${clothingIcons[item.icon]}</svg>`;
      const label = document.createElement('span');
      label.textContent = item.label;
      tile.append(icon, label);
      clothingItems.appendChild(tile);
    }
  }

  function outfitSuggestion(current, high, low, weatherCode, gusts) {
    const feelsLike = Number(current.apparent_temperature);
    const temperature = Number.isFinite(feelsLike) ? feelsLike : Number(current.temperature_2m);
    const code = Number(weatherCode);
    const clothes = [];

    if (temperature <= 10) clothes.push(
      { icon: 'coat', label: 'Winter coat' },
      { icon: 'hat', label: 'Warm hat' },
      { icon: 'gloves', label: 'Gloves' }
    );
    else if (temperature <= 32) clothes.push(
      { icon: 'coat', label: 'Warm coat' },
      { icon: 'hat', label: 'Hat' },
      { icon: 'gloves', label: 'Gloves' }
    );
    else if (temperature <= 50) clothes.push(
      { icon: 'jacket', label: 'Jacket' },
      { icon: 'layers', label: 'Warm layers' }
    );
    else if (temperature <= 65) clothes.push(
      { icon: 'jacket', label: 'Light jacket' },
      { icon: 'layers', label: 'Layers' }
    );
    else if (temperature >= 85) clothes.push(
      { icon: 'breathable', label: 'Light clothes' },
      { icon: 'sun', label: 'Sun protection' }
    );
    else clothes.push({ icon: 'layers', label: 'Everyday clothes' });

    if (code >= 71 && code <= 86) clothes.push({ icon: 'boots', label: 'Waterproof boots' });
    if (code >= 51 && code <= 67 || code >= 80 && code <= 82) clothes.push({ icon: 'raincoat', label: 'Rain jacket' });
    if (gusts >= 30) clothes.push({ icon: 'wind', label: 'Wind layer' });
    if (Number.isFinite(high) && Number.isFinite(low) && high - low >= 20) {
      clothes.push({ icon: 'layers', label: 'Extra layer' });
    }

    return { temperature, clothes };
  }

  async function updateAdvice() {
    const location = currentLocation();
    if (!location) return;
    const request = ++requestId;
    advice.textContent = 'Checking local weather…';
    alertLabel.hidden = true;

    const url = new URL('https://api.open-meteo.com/v1/forecast');
    url.search = new URLSearchParams({
      latitude: String(location.latitude),
      longitude: String(location.longitude),
      current: 'temperature_2m,apparent_temperature,weather_code,wind_gusts_10m',
      hourly: 'precipitation_probability',
      daily: 'temperature_2m_max,temperature_2m_min,precipitation_probability_max',
      temperature_unit: 'fahrenheit',
      wind_speed_unit: 'mph',
      timezone: 'auto',
      forecast_days: '1'
    }).toString();

    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`Weather forecast returned ${response.status}.`);
      const forecast = await response.json();
      const current = forecast.current;
      if (!current || !forecast.daily || !forecast.hourly) throw new Error('Weather forecast is missing current or daily conditions.');
      if (request !== requestId) return;

      const recommendation = outfitSuggestion(
        current,
        Number(forecast.daily.temperature_2m_max && forecast.daily.temperature_2m_max[0]),
        Number(forecast.daily.temperature_2m_min && forecast.daily.temperature_2m_min[0]),
        current.weather_code,
        Number(current.wind_gusts_10m) || 0
      );
      advice.textContent = `Feels like ${Math.round(recommendation.temperature)}°F.`;
      renderClothing(recommendation.clothes);

      const hourlyTimes = forecast.hourly.time || [];
      const currentHour = hourlyTimes.findIndex(time => time >= String(current.time).slice(0, 13));
      const nextHours = (forecast.hourly.precipitation_probability || [])
        .slice(Math.max(0, currentHour), Math.max(0, currentHour) + 12)
        .map(value => Number(value) || 0);
      const openMeteoChance = nextHours.length
        ? Math.max(...nextHours)
        : Number(forecast.daily.precipitation_probability_max && forecast.daily.precipitation_probability_max[0]) || 0;
      let nwsChance;
      try {
        nwsChance = await nwsRainChance(location.latitude, location.longitude);
      } catch (error) {
        if (request !== requestId) return;
        console.warn('NWS umbrella probability is unavailable:', error.message);
      }
      if (request !== requestId) return;

      const umbrellaChance = Math.round(nwsChance === undefined ? openMeteoChance : Math.max(nwsChance, openMeteoChance));
      chanceLabel.textContent = `${umbrellaChance}%`;
      meter.style.width = `${umbrellaChance}%`;
      sourceLabel.textContent = nwsChance === undefined
        ? `Next 12 hours · Open-Meteo ${Math.round(openMeteoChance)}% · NWS unavailable`
        : `Next 12 hours · NWS ${Math.round(nwsChance)}% · Open-Meteo ${Math.round(openMeteoChance)}%`;

      if (umbrellaChance >= 50) {
        alertLabel.textContent = 'Bring an umbrella.';
        alertLabel.hidden = false;
      }
    } catch (error) {
      if (request !== requestId) return;
      advice.textContent = 'Weather-based clothing advice is unavailable right now.';
      sourceLabel.textContent = 'Unable to load current forecast data.';
      console.error('Weather advice could not be updated:', error);
    }
  }

  function browserLocation() {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) {
        reject(new Error('This browser does not support device location.'));
        return;
      }
      navigator.geolocation.getCurrentPosition(
        position => resolve({
          name: 'Current location',
          admin1: '',
          country: '',
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          approximate: false
        }),
        reject,
        { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 }
      );
    });
  }

  locationButton.addEventListener('click', async event => {
    event.preventDefault();
    event.stopImmediatePropagation();
    const errorBox = document.getElementById('err');
    try {
      localStorage.removeItem('teamnator-manual-location');
    } catch (error) {
      console.warn('The manual location preference could not be cleared:', error);
    }
    locationButton.disabled = true;
    locationButton.textContent = 'Finding your location…';
    errorBox.style.display = 'none';

    try {
      let place;
      let fallbackMessage = '';
      try {
        place = await browserLocation();
      } catch (error) {
        console.warn('Device location unavailable; trying an approximate network location:', error.message);
        place = await window.approximateLocationFromIP();
        fallbackMessage = 'Using an approximate network location. Allow browser location access for a more accurate result.';
      }

      const query = place.approximate ? [place.name, place.admin1].filter(Boolean).join(', ') : 'Current location';
      placeInput.value = query;
      const loading = window.load(query, place);
      if (fallbackMessage) {
        errorBox.textContent = fallbackMessage;
        errorBox.style.display = 'block';
      }
      loading.catch(error => console.error('Current-location weather could not be loaded:', error));
    } catch (error) {
      errorBox.textContent = `Could not determine your location: ${error.message || 'location access failed'}. Search by city or ZIP instead.`;
      errorBox.style.display = 'block';
    } finally {
      locationButton.disabled = false;
      locationButton.textContent = '◎ Use my location';
    }
  }, true);

  window.addEventListener('teamnator:locationchange', updateAdvice);

  let shouldLocateAutomatically = true;
  try {
    shouldLocateAutomatically = localStorage.getItem('teamnator-manual-location') !== 'true';
  } catch (error) {
    console.warn('The automatic location preference could not be read:', error);
  }
  if (shouldLocateAutomatically) window.setTimeout(() => locationButton.click(), 0);
})();
