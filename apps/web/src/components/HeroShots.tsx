import { translator } from '../i18n.ts';
import clipDark from '../screenshots/add-event-dark.mp4?url';
import clipLight from '../screenshots/add-event-light.mp4?url';
import desktopDark from '../screenshots/desktop-dark.webp?url';
import desktopLight from '../screenshots/desktop-light.webp?url';
import dinnerDark from '../screenshots/dinner-dark.webp?url';
import dinnerLight from '../screenshots/dinner-light.webp?url';
import iphoneDark from '../screenshots/iphone-dark.webp?url';
import iphoneLight from '../screenshots/iphone-light.webp?url';
import { ThemePicture } from './ThemePicture.tsx';
import type { Language } from '../links.ts';

/** The stills are the opening frame, including when playback is unavailable. */
export function HeroShots({ lang }: { lang: Language }) {
  const t = translator(lang);
  return (
    <div className="hero-demo">
      <div aria-label={t('hero.description')} className="hero-shots" role="img">
        <div className="hero-mac">
          <ThemePicture
            alt=""
            dark={desktopDark}
            fetchPriority="high"
            height={1500}
            light={desktopLight}
            width={2400}
          />
          <ThemePicture
            alt=""
            className="hero-dinner"
            dark={dinnerDark}
            height={86}
            light={dinnerLight}
            width={186}
          />
        </div>
        <div className="hero-phone">
          <ThemePicture alt="" dark={iphoneDark} height={1748} light={iphoneLight} width={804} />
          <video
            aria-hidden="true"
            data-dark={clipDark}
            data-light={clipLight}
            height={1748}
            loop
            muted
            playsInline
            preload="none"
            width={804}
          />
        </div>
      </div>
      <div className="hero-controls" hidden>
        <button
          aria-label={t('hero.replayLabel')}
          data-replay=""
          title={t('hero.replay')}
          type="button"
        >
          <svg
            aria-hidden="true"
            fill="none"
            height="16"
            stroke="currentColor"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="1.7"
            viewBox="0 0 24 24"
            width="16"
          >
            <path d="M4 10a8 8 0 1 1 1 7M4 4v6h6" />
          </svg>
        </button>
        <button data-pause={t('hero.pause')} data-play={t('hero.play')} type="button">
          <svg aria-hidden="true" fill="currentColor" height="14" viewBox="0 0 24 24" width="14">
            <path d="M4 3h6v18H4zM14 3h6v18h-6z" data-pause-icon="" />
            <path d="M5 3l15 9-15 9z" data-play-icon="" />
          </svg>
          <span>{t('hero.play')}</span>
        </button>
      </div>
    </div>
  );
}
