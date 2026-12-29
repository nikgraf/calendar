// The rolling release keeps two ZIPs. Resolve the current one only on click,
// so the site stays static and a page visit makes no request to GitHub.
(() => {
  const repo = 'nikgraf/calendar';
  const releases = `https://github.com/${repo}/releases`;
  const page = `${releases}/tag/beta`;
  const zip = /^Maytide-Beta-\d+\.\d+\.\d+-beta\.\d+-arm64\.zip$/u;
  let pending = false;

  async function download(link) {
    pending = true;
    link.setAttribute('aria-busy', 'true');
    let target = page;
    try {
      const response = await fetch(`https://api.github.com/repos/${repo}/releases/tags/beta`, {
        signal: AbortSignal.timeout(5000),
      });
      if (response.ok) {
        const { assets } = await response.json();
        const [latest] = assets
          .filter((asset) => asset.state === 'uploaded' && zip.test(asset.name))
          .map((asset) => asset.name)
          .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
        if (latest) {
          target = `${releases}/download/beta/${latest}`;
        }
      }
    } catch {
      // Fall back to the release page if the lookup fails.
    } finally {
      pending = false;
      link.removeAttribute('aria-busy');
    }
    location.assign(target);
  }

  for (const link of document.querySelectorAll(`a[href="${page}"]`)) {
    link.addEventListener('click', (event) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return;
      }
      event.preventDefault();
      if (!pending) {
        void download(link);
      }
    });
  }
})();
