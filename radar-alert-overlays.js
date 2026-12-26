(() => {
  const toolbar = document.querySelector('.spc-map-toolbar');
  const tropicalButton = toolbar && toolbar.querySelector('[data-spc-tropical]');
  const winterButton = toolbar && toolbar.querySelector('[data-winter-alerts]');
  const clearButton = document.getElementById('spcMapOff');
  const statusRegion = document.getElementById('spcMapStatus');
  if (!toolbar || !tropicalButton || !winterButton || !clearButton || !statusRegion) {
    console.error('Radar alert controls could not be initialized.');
    return;
  }
  const toolbarLabel = toolbar.querySelector('span');
  if (toolbarLabel) toolbarLabel.textContent = 'MAP LAYERS';
  statusRegion.setAttribute('role', 'status');
  statusRegion.setAttribute('aria-live', 'polite');
  statusRegion.setAttribute('aria-atomic', 'true');
  function secureExternalLinks(root) {
    if (!root || typeof root.querySelectorAll !== 'function') return;
    const links = [...root.querySelectorAll('a[target="_blank"]')];
    if (root.nodeType === 1 && root.matches('a[target="_blank"]')) links.push(root);
    for (const link of links) {
      const rel = new Set(link.rel.split(/\s+/).filter(Boolean));
      rel.add('noopener');
      rel.add('noreferrer');
      link.rel = [...rel].join(' ');
    }
  }
  secureExternalLinks(document);
  const radarMapContainer = document.getElementById('radarMap');
  if (radarMapContainer) {
    const externalLinkObserver = new MutationObserver(mutations => {
      for (const mutation of mutations) {
        for (const node of mutation.addedNodes) secureExternalLinks(node);
      }
    });
    externalLinkObserver.observe(radarMapContainer, { childList: true, subtree: true });
  }

  const categories = [
    { key: 'warning', label: 'Warnings', singular: 'warning', color: '#ff534a' },
    { key: 'watch', label: 'Watches', singular: 'watch', color: '#ffc247' },
    { key: 'advisory', label: 'Advisories', singular: 'advisory', color: '#71d7ed' },
    { key: 'statement', label: 'Statements', singular: 'statement', color: '#c29aff' }
  ];
  const buttons = new Map();
  const layers = new Map();
  const selected = new Set();
  let cachedFeatures = null;
  let cacheUpdatedAt = 0;
  let alertRequest = null;

  function setSelected(button, isSelected) {
    button.classList.toggle('active', isSelected);
    button.setAttribute('aria-pressed', String(isSelected));
  }

  function alertCategory(event) {
    const text = String(event || '').toLowerCase();
    if (text.includes('watch')) return 'watch';
    if (text.includes('advisory')) return 'advisory';
    if (text.includes('statement')) return 'statement';
    if (text.includes('warning') || text.includes('emergency')) return 'warning';
    return '';
  }

  function removeCategoryLayer(category) {
    const layer = layers.get(category);
    if (!layer) return;
    layer.eachLayer(shape => {
      shape.unbindTooltip();
      shape.unbindPopup();
    });
    if (radarMap && radarMap.hasLayer(layer)) radarMap.removeLayer(layer);
    layers.delete(category);
  }

  async function getActiveAlerts() {
    if (cachedFeatures && Date.now() - cacheUpdatedAt < 120000) return cachedFeatures;
    if (!alertRequest) {
      alertRequest = (async () => {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 10000);
        try {
          const response = await fetch('https://api.weather.gov/alerts/active', {
            headers: { Accept: 'application/geo+json' },
            signal: controller.signal
          });
          if (!response.ok) throw new Error('NWS alerts returned ' + response.status);
          const data = await response.json();
          if (!Array.isArray(data.features)) throw new Error('NWS alert feed returned invalid data');
          cachedFeatures = data.features;
          cacheUpdatedAt = Date.now();
          return cachedFeatures;
        } finally {
          clearTimeout(timeout);
        }
      })().finally(() => { alertRequest = null; });
    }
    return alertRequest;
  }

  async function toggleCategory(category, button) {
    if (!radarMap) {
      setRadarOverlayStatus('Radar map is still loading.');
      return;
    }
    const config = categories.find(item => item.key === category);
    if (selected.has(category)) {
      selected.delete(category);
      removeCategoryLayer(category);
      setSelected(button, false);
      setRadarOverlayStatus('NWS ' + config.label.toLowerCase() + ' hidden.');
      return;
    }

    selected.add(category);
    setSelected(button, true);
    setRadarOverlayStatus('Loading active NWS ' + config.label.toLowerCase() + '…');
    try {
      const features = await getActiveAlerts();
      if (!selected.has(category)) return;
      const matchingAlerts = features.filter(feature =>
        feature && alertCategory(feature.properties && feature.properties.event) === category
      );
      if (!matchingAlerts.length) {
        setRadarOverlayStatus('No active NWS ' + config.label.toLowerCase() + ' are currently posted.');
        return;
      }
      const matchingFeatures = matchingAlerts.filter(feature => feature.geometry);
      if (!matchingFeatures.length) {
        const noun = matchingAlerts.length === 1 ? 'alert has' : 'alerts have';
        setRadarOverlayStatus(matchingAlerts.length + ' active NWS ' + config.singular +
          ' ' + noun + ' no map geometry. Check official NWS alerts.');
        return;
      }

      const layer = L.geoJSON({ type: 'FeatureCollection', features: matchingFeatures }, {
        pane: 'spcPane',
        style: () => ({
          color: config.color,
          weight: 2,
          opacity: .95,
          fillColor: config.color,
          fillOpacity: .23
        }),
        onEachFeature: (feature, shape) => {
          const properties = feature.properties || {};
          shape.bindPopup(
            '<strong>' + escapeCam(properties.headline || properties.event || config.label) +
            '</strong><br>' + escapeCam(properties.areaDesc || 'Area not specified')
          );
        }
      }).addTo(radarMap);
      layers.set(category, layer);
      if (matchingFeatures.length === matchingAlerts.length) {
        setRadarOverlayStatus(matchingFeatures.length + ' active NWS ' +
          config.singular + (matchingFeatures.length === 1 ? ' area' : ' areas') +
          ' highlighted on radar.');
      } else {
        setRadarOverlayStatus(matchingFeatures.length + ' of ' + matchingAlerts.length +
          ' active NWS ' + config.label.toLowerCase() + ' mapped; ' +
          (matchingAlerts.length - matchingFeatures.length) + ' have no map geometry.');
      }
    } catch (error) {
      if (selected.delete(category)) {
        setSelected(button, false);
        setRadarOverlayStatus('NWS ' + config.label.toLowerCase() + ' unavailable right now.');
      }
      console.warn('NWS ' + config.label.toLowerCase() + ' unavailable', error);
    }
  }

  for (const config of categories) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.nwsAlertCategory = config.key;
    button.textContent = config.label;
    button.setAttribute('aria-label', 'Toggle NWS ' + config.label.toLowerCase());
    button.setAttribute('aria-pressed', 'false');
    button.addEventListener('click', () => toggleCategory(config.key, button));
    buttons.set(config.key, button);
    tropicalButton.before(button);
  }
  tropicalButton.remove();
  winterButton.remove();

  clearButton.addEventListener('click', () => {
    for (const config of categories) {
      removeCategoryLayer(config.key);
      selected.delete(config.key);
      setSelected(buttons.get(config.key), false);
    }
    setRadarOverlayStatus('Radar outlook and alert overlays cleared.');
  });
})();
