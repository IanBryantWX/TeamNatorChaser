(() => {
  const input = document.getElementById('placeInput');
  const sourceList = document.getElementById('locationOptions');
  if (!input || !sourceList) return;

  const wrapper = document.createElement('div');
  wrapper.className = 'location-autocomplete';
  input.parentNode.insertBefore(wrapper, input);
  wrapper.appendChild(input);

  const popup = document.createElement('div');
  popup.className = 'location-suggestions';
  popup.id = 'locationSuggestions';
  popup.hidden = true;

  const status = document.createElement('div');
  status.className = 'location-suggestions-status';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');

  const options = document.createElement('div');
  options.className = 'location-suggestions-options';
  options.id = 'locationSuggestionOptions';
  options.setAttribute('role', 'listbox');
  options.setAttribute('aria-label', 'Suggested locations');

  popup.append(status, options);
  wrapper.appendChild(popup);

  input.removeAttribute('list');
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-controls', options.id);
  input.setAttribute('aria-expanded', 'false');

  let activeIndex = -1;
  let awaitingResults = false;
  let selectedSuggestion = false;
  let blurTimer = null;

  function setOpen(open) {
    popup.hidden = !open;
    input.setAttribute('aria-expanded', String(open));
    if (!open) {
      activeIndex = -1;
      input.removeAttribute('aria-activedescendant');
    }
  }

  function showStatus(message) {
    status.textContent = message;
    options.replaceChildren();
    setOpen(true);
  }

  function renderOptions() {
    if (awaitingResults || document.activeElement !== input || input.value.trim().length < 2) return;

    const seen = new Set();
    const values = Array.from(sourceList.options, option => option.value)
      .filter(value => {
        const key = value.toLocaleLowerCase();
        if (!value || seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    const visibleValues = values.slice(0, 8);

    options.replaceChildren();
    activeIndex = -1;
    input.removeAttribute('aria-activedescendant');

    if (!visibleValues.length) {
      status.textContent = 'No matching places found. Press Enter to search anyway.';
      setOpen(true);
      return;
    }

    for (const value of visibleValues) {
      const place = locationSuggestionsCache.get(value);
      if (!place) continue;

      const option = document.createElement('button');
      option.type = 'button';
      option.className = 'location-suggestion';
      option.id = 'locationSuggestion-' + options.children.length;
      option.dataset.locationValue = value;
      option.tabIndex = -1;
      option.setAttribute('role', 'option');
      option.setAttribute('aria-selected', 'false');

      const name = document.createElement('span');
      name.className = 'location-suggestion-name';
      name.textContent = place.name || value;
      option.appendChild(name);

      const details = [place.admin1 || place.state, place.country].filter(Boolean);
      if (place.fuzzy) details.push('Possible match');
      if (details.length) {
        const detail = document.createElement('span');
        detail.className = 'location-suggestion-detail';
        detail.textContent = details.join(' · ');
        option.appendChild(detail);
      }

      options.appendChild(option);
    }

    const count = options.children.length;
    status.textContent = count
      ? (values.length > count ? `Showing ${count} of ${values.length} possible locations.` : `${count} possible ${count === 1 ? 'location' : 'locations'}.`)
      : 'No matching places found. Press Enter to search anyway.';
    setOpen(true);
  }

  function chooseOption(option) {
    const value = option.dataset.locationValue;
    if (!value || (popup.hidden && input.value === value)) return;
    const place = locationSuggestionsCache.get(value);
    if (!place) return;

    input.value = value;
    selectedSuggestion = true;
    setOpen(false);
    searchLocation(value, place);
  }

  const renderLocationSuggestionsOriginal = renderLocationSuggestions;
  renderLocationSuggestions = places => {
    renderLocationSuggestionsOriginal(places);
    awaitingResults = false;
    renderOptions();
  };

  function setActiveOption(index) {
    const items = Array.from(options.querySelectorAll('[role="option"]'));
    if (!items.length) return false;
    activeIndex = (index + items.length) % items.length;
    items.forEach((item, itemIndex) => {
      const active = itemIndex === activeIndex;
      item.setAttribute('aria-selected', String(active));
      if (active) {
        input.setAttribute('aria-activedescendant', item.id);
        item.scrollIntoView({ block: 'nearest' });
      }
    });
    return true;
  }

  input.addEventListener('input', () => {
    clearTimeout(blurTimer);
    selectedSuggestion = false;
    if (input.value.trim().length < 2) {
      awaitingResults = false;
      setOpen(false);
      return;
    }
    awaitingResults = true;
    showStatus('Searching for possible locations…');
  });

  input.addEventListener('focus', () => {
    clearTimeout(blurTimer);
    if (!awaitingResults) renderOptions();
  });

  input.addEventListener('blur', () => {
    blurTimer = setTimeout(() => {
      setOpen(false);
      selectedSuggestion = false;
    }, 150);
  });

  input.addEventListener('change', event => {
    if (!selectedSuggestion) return;
    event.stopImmediatePropagation();
    selectedSuggestion = false;
  }, true);

  input.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !popup.hidden) {
      event.preventDefault();
      setOpen(false);
      return;
    }

    if (event.key === 'ArrowDown' && !popup.hidden && setActiveOption(activeIndex + 1)) {
      event.preventDefault();
    } else if (event.key === 'ArrowUp' && !popup.hidden && setActiveOption(activeIndex < 0 ? options.children.length - 1 : activeIndex - 1)) {
      event.preventDefault();
    } else if (event.key === 'Enter' && !popup.hidden && activeIndex >= 0) {
      const active = options.querySelectorAll('[role="option"]')[activeIndex];
      if (active) {
        event.preventDefault();
        chooseOption(active);
      }
    } else if (event.key === 'Enter' && !popup.hidden && options.children.length === 1) {
      const onlyOption = options.querySelector('[role="option"]');
      const value = onlyOption && onlyOption.dataset.locationValue;
      const place = value && locationSuggestionsCache.get(value);
      if (onlyOption && place && place.fuzzy) {
        event.preventDefault();
        chooseOption(onlyOption);
      }
    }
  });

  options.addEventListener('pointerdown', event => {
    const option = event.target.closest('[data-location-value]');
    if (!option) return;
    event.preventDefault();
    chooseOption(option);
  });

  options.addEventListener('click', event => {
    const option = event.target.closest('[data-location-value]');
    if (option) chooseOption(option);
  });

})();
