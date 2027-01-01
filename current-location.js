(() => {
  const manualLocationKey = 'teamnator-manual-location';
  const savedLocationKey = 'teamnator-last-location';
  const savedPlaceKey = 'teamnator-last-place';

  try {
    if (localStorage.getItem(manualLocationKey) === 'true') return;
  } catch (error) {
    console.warn('The manual location preference could not be checked:', error);
  }

  if (document.getElementById('useMyLocation') || !navigator.geolocation) return;

  async function locateDevice() {
    if (navigator.permissions && navigator.permissions.query) {
      try {
        const permission = await navigator.permissions.query({ name: 'geolocation' });
        if (permission.state === 'denied') return;
      } catch (error) {
        console.warn('Automatic location permission could not be checked:', error);
      }
    }

    navigator.geolocation.getCurrentPosition(position => {
      const latitude = Number(position.coords.latitude);
      const longitude = Number(position.coords.longitude);
      if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
          !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
        console.error('The browser returned invalid current-location coordinates.');
        return;
      }

      const location = {
        name: 'Current location',
        latitude,
        longitude,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
        approximate: false,
        source: 'device'
      };
      try {
        localStorage.setItem(savedLocationKey, JSON.stringify(location));
        localStorage.setItem(savedPlaceKey, 'Current location');
      } catch (error) {
        console.warn('The current location could not be saved:', error);
      }

      window.dispatchEvent(new CustomEvent('teamnator:locationchange', {
        detail: { location, automatic: true }
      }));
      if (typeof window.refreshBanner === 'function') void window.refreshBanner();
    }, error => {
      console.warn('Automatic device location is unavailable:', error.message);
    }, {
      enableHighAccuracy: false,
      maximumAge: 5 * 60 * 1000,
      timeout: 12000
    });
  }

  void locateDevice();
})();
