(() => {
  const grid = document.getElementById('camGrid');
  if (!grid) return;

  let controls = document.getElementById('camControls');
  let createdControls = false;
  if (!controls) {
    controls = document.createElement('div');
    controls.id = 'camControls';
    controls.className = 'cam-carousel-controls';
    controls.hidden = true;

    const previous = document.createElement('button');
    previous.type = 'button';
    previous.id = 'camPrev';
    previous.setAttribute('aria-label', 'Previous webcam');
    previous.textContent = '← Previous';

    const label = document.createElement('span');
    label.id = 'camSlideLabel';
    label.setAttribute('aria-live', 'polite');

    const next = document.createElement('button');
    next.type = 'button';
    next.id = 'camNext';
    next.setAttribute('aria-label', 'Next webcam');
    next.textContent = 'Next →';

    controls.append(previous, label, next);
    grid.parentNode.insertBefore(controls, grid);
    createdControls = true;
  }

  const label = document.getElementById('camSlideLabel');
  const mobileQuery = window.matchMedia('(max-width: 760px)');
  const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  let slideIndex = 0;
  let rotationTimer = null;
  let controlsPaused = false;
  let sectionVisible = typeof camSectionVisible === 'undefined';

  function slides() {
    return Array.from(grid.querySelectorAll('.cam-item'));
  }

  function updateRotation() {
    clearInterval(rotationTimer);
    rotationTimer = null;
    if (typeof camCycleTimer !== 'undefined' && camCycleTimer) {
      clearInterval(camCycleTimer);
      camCycleTimer = null;
    }

    const inView = typeof camSectionVisible === 'undefined' ? sectionVisible : camSectionVisible;
    const paused = typeof camRotationPaused === 'undefined' ? controlsPaused : camRotationPaused;
    if (mobileQuery.matches && inView && !document.hidden && !paused && !reducedMotionQuery.matches && slides().length > 1) {
      rotationTimer = setInterval(() => showCamResponsive(slideIndex + 1), 21000);
      if (typeof camCycleTimer !== 'undefined') camCycleTimer = rotationTimer;
    }
  }

  function showCamResponsive(index) {
    const items = slides();
    if (!items.length) {
      controls.hidden = true;
      updateRotation();
      return;
    }

    slideIndex = ((Number.isFinite(index) ? index : 0) % items.length + items.length) % items.length;
    if (typeof camSlideIndex !== 'undefined') camSlideIndex = slideIndex;

    const isMobile = mobileQuery.matches;
    items.forEach((slide, itemIndex) => {
      const active = itemIndex === slideIndex;
      slide.classList.toggle('fade-in', isMobile && active);
      slide.setAttribute('aria-hidden', String(isMobile && !active));

      const frame = slide.querySelector('iframe');
      if (!frame) return;
      const source = frame.dataset.src || frame.getAttribute('src');
      if (source) frame.dataset.src = source;

      if (!isMobile || active) {
        if (source && frame.getAttribute('src') !== source) frame.setAttribute('src', source);
        frame.loading = 'eager';
      } else {
        frame.loading = 'lazy';
        frame.removeAttribute('src');
      }
    });

    controls.hidden = !isMobile || items.length < 2;
    if (label) label.textContent = 'WEBCAM ' + (slideIndex + 1) + ' OF ' + items.length;
    updateRotation();
  }

  if (typeof showCam === 'function') showCam = showCamResponsive;
  if (typeof updateCamRotation === 'function') updateCamRotation = updateRotation;

  if (createdControls) {
    controls.querySelector('#camPrev').addEventListener('click', () => showCamResponsive(slideIndex - 1));
    controls.querySelector('#camNext').addEventListener('click', () => showCamResponsive(slideIndex + 1));
    controls.addEventListener('mouseenter', () => {
      controlsPaused = true;
      updateRotation();
    });
    controls.addEventListener('mouseleave', () => {
      controlsPaused = false;
      updateRotation();
    });
    controls.addEventListener('focusin', () => {
      controlsPaused = true;
      updateRotation();
    });
    controls.addEventListener('focusout', event => {
      if (!controls.contains(event.relatedTarget)) {
        controlsPaused = false;
        updateRotation();
      }
    });
  }

  const section = grid.closest('.cams-card');
  if (typeof camSectionVisible === 'undefined' && 'IntersectionObserver' in window && section) {
    new IntersectionObserver(entries => {
      sectionVisible = entries.some(entry => entry.isIntersecting);
      updateRotation();
    }, { threshold: 0.15 }).observe(section);
  } else if (typeof camSectionVisible === 'undefined') {
    sectionVisible = true;
  }

  const observer = new MutationObserver(() => showCamResponsive(slideIndex));
  observer.observe(grid, { childList: true });

  const handleViewportChange = () => showCamResponsive(slideIndex);
  if (mobileQuery.addEventListener) mobileQuery.addEventListener('change', handleViewportChange);
  else mobileQuery.addListener(handleViewportChange);

  document.addEventListener('visibilitychange', updateRotation);
  showCamResponsive(0);
})();
