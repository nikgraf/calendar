// The stills work on their own. Load only the chosen clip and only on screen.
(() => {
  const root = document.documentElement;
  const demo = document.querySelector('.hero-demo');
  const video = demo.querySelector('video');
  const controls = demo.querySelector('.hero-controls');
  const toggle = controls.querySelector('[data-play]');
  const label = toggle.querySelector('span');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const animations = demo.getAnimations({ subtree: true });
  let paused = reduced.matches;
  let visible = false;
  let position = 0;
  let failed = false;
  video.muted = true;

  // Let the browser interpolate at display refresh rate. Re-align the Mac
  // and phone with the film on pause, buffering, seek and each loop.
  function sync() {
    if (failed) {
      return;
    }
    const running = !video.paused && !video.seeking && video.readyState >= 3;
    if (video.readyState >= 2 && !video.seeking) {
      position = video.currentTime;
      video.dataset.frame = '';
    }
    for (const animation of animations) {
      animation.currentTime = position * 1000;
      if (running) {
        animation.play();
      } else {
        animation.pause();
      }
    }
  }

  function update() {
    if (failed) {
      return;
    }
    controls.dataset.paused = String(paused);
    label.textContent = paused ? 'Play' : 'Pause';
    const src = root.dataset.theme === 'dark' ? video.dataset.dark : video.dataset.light;
    if (video.hasAttribute('src') && video.getAttribute('src') !== src) {
      video.pause();
      sync();
      delete video.dataset.frame;
      // A paused demo still needs the corresponding frame in the new theme.
      video.preload = 'auto';
      video.src = src;
    }
    if (!visible || document.hidden || paused) {
      video.pause();
      return;
    }
    if (!video.hasAttribute('src')) {
      video.src = src;
    }
    if (video.paused) {
      video.play().catch((error) => {
        // A pause or a new source can interrupt a pending play request.
        if (error.name !== 'AbortError' && video.getAttribute('src') === src) {
          paused = true;
          update();
        }
      });
    }
  }

  video.addEventListener('loadedmetadata', () => {
    if (position) {
      video.currentTime = position;
    }
  });
  for (const event of ['playing', 'waiting', 'pause', 'seeked']) {
    video.addEventListener(event, sync);
  }
  video.addEventListener('error', () => {
    failed = true;
    video.pause();
    delete video.dataset.frame;
    controls.hidden = true;
    for (const animation of animations) {
      animation.pause();
      animation.currentTime = 0;
    }
  });
  toggle.addEventListener('click', () => {
    paused = !paused;
    update();
  });
  controls.querySelector('[data-replay]').addEventListener('click', () => {
    position = 0;
    if (video.readyState) {
      video.currentTime = 0;
    }
    paused = false;
    update();
  });
  reduced.addEventListener('change', () => {
    paused = reduced.matches;
    update();
  });
  document.addEventListener('visibilitychange', update);
  new MutationObserver(update).observe(root, { attributeFilter: ['data-theme'] });
  new IntersectionObserver((entries) => {
    visible = entries.at(-1).isIntersecting;
    update();
  }).observe(demo);
  update();
  controls.hidden = false;
})();
