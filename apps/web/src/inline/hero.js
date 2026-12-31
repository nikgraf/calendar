// The stills work on their own. Start the first download on screen.
(() => {
  const root = document.documentElement;
  const demo = document.querySelector('.hero-demo');
  const video = demo.querySelector('video');
  const controls = demo.querySelector('.hero-controls');
  const toggle = controls.querySelector('[data-play]');
  const label = toggle.querySelector('span');
  const playLabel = label.textContent;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const animations = demo.getAnimations({ subtree: true });
  let paused = reduced.matches;
  let visible = false;
  let position = 0;
  let failed = false;
  let clip;
  video.muted = true;

  // Let the browser interpolate at display refresh rate. Re-align the Mac
  // and phone with the film on pause, buffering, seek and each loop.
  function sync() {
    if (failed) {
      return;
    }
    const hasFrame = video.readyState >= 2 && !video.seeking;
    // Keep a seek's destination for a theme change even before the frame arrives.
    if (hasFrame || video.seeking) {
      position = video.currentTime;
    }
    if (hasFrame) {
      video.dataset.frame = '';
    }
    for (const animation of animations) {
      // Hold the last drawn frame until the seek completes.
      if (hasFrame) {
        animation.currentTime = position * 1000;
      }
      if (hasFrame && !video.paused && video.readyState >= 3) {
        animation.play();
      } else {
        animation.pause();
      }
    }
  }

  function release() {
    clip?.controller.abort();
    if (clip?.url) {
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(clip.url);
    }
  }

  function fallback() {
    failed = true;
    video.pause();
    release();
    delete video.dataset.frame;
    controls.hidden = true;
    for (const animation of animations) {
      animation.pause();
      animation.currentTime = 0;
    }
  }

  // The static host can return the whole MP4 for a byte-range request.
  // A local URL keeps the clip seekable when changing themes or replaying.
  async function load(next) {
    const { signal } = next.controller;
    try {
      const response = await fetch(next.src, { signal });
      if (!response.ok) {
        throw new Error('Video unavailable');
      }
      const file = await response.blob();
      if (signal.aborted) {
        return;
      }
      next.url = URL.createObjectURL(file);
      video.preload = 'auto';
      video.src = next.url;
    } catch {
      if (!signal.aborted) {
        fallback();
      }
      return;
    }
    update();
  }

  function update() {
    if (failed) {
      return;
    }
    controls.dataset.paused = String(paused);
    label.textContent = paused ? playLabel : 'Pause';
    const src = root.dataset.theme === 'dark' ? video.dataset.dark : video.dataset.light;
    const play = visible && !document.hidden && !paused;
    if (!play || clip?.src !== src) {
      video.pause();
    }
    // Once started, even a paused demo needs the frame in the chosen theme.
    if (clip?.src !== src && (clip || play)) {
      if (clip) {
        sync();
        release();
        delete video.dataset.frame;
      }
      clip = { controller: new AbortController(), src };
      void load(clip);
      return;
    }
    if (play && clip?.url && video.paused) {
      const playing = clip;
      video.play().catch((error) => {
        // A pause or a new source can interrupt a pending play request.
        if (error.name !== 'AbortError' && playing === clip) {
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
  for (const event of ['loadeddata', 'playing', 'waiting', 'pause', 'seeked']) {
    video.addEventListener(event, sync);
  }
  video.addEventListener('error', fallback);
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
