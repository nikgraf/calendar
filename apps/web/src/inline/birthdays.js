// The two schedules are readable without the script. Play the comparison
// once, when Mom's schedule reaches the viewport. A click always takes over.
(() => {
  const demo = document.querySelector('.birthday-demo');
  const extra = demo.querySelector('#mom-extra');
  const shared = demo.querySelector('p');
  const button = demo.querySelector('button');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let observer;
  let timer;

  function customize(custom) {
    extra.hidden = !custom;
    shared.hidden = custom;
    button.setAttribute('aria-expanded', String(custom));
    button.textContent = custom ? 'Use defaults' : 'Add 2-week reminder';
  }

  function stop() {
    observer?.disconnect();
    observer = undefined;
    clearTimeout(timer);
    delete demo.dataset.play;
  }

  button.addEventListener('click', () => {
    stop();
    customize(extra.hidden);
  });
  button.hidden = false;

  if (!reduced.matches && typeof IntersectionObserver !== 'undefined') {
    customize(false);
    observer = new IntersectionObserver((entries) => {
      if (!observer || !entries.at(-1).isIntersecting) {
        return;
      }
      observer.disconnect();
      demo.dataset.play = '';
      timer = setTimeout(() => customize(true), 1200);
    });
    observer.observe(shared);
    reduced.addEventListener(
      'change',
      () => {
        if (observer) {
          stop();
          customize(true);
        }
      },
      { once: true },
    );
  }
})();
