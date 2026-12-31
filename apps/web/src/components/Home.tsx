import lockupDark from '../../../../brand/logos/lockup-horizontal-dark.svg?url';
import lockupLight from '../../../../brand/logos/lockup-horizontal-light.svg?url';
import { AiDemo } from './AiDemo.tsx';
import { BirthdayDemo } from './BirthdayDemo.tsx';
import { DownloadActions } from './DownloadActions.tsx';
import { HeroShots } from './HeroShots.tsx';
import { AppleIcon, CakeIcon, CloudOffIcon, GlobeIcon, GoogleIcon, LayersIcon } from './icons.tsx';
import { LanguageList } from './LanguageList.tsx';
import { Sources } from './Sources.tsx';
import { ThemePicture } from './ThemePicture.tsx';
import { homeCopy } from '../homeCopy.ts';
import { type Language, pages, releases } from '../links.ts';

const container = 'mx-auto max-w-[1200px] px-6 sm:px-8';
const h2 = 'm-0 text-[clamp(30px,3.2vw,40px)] leading-[1.15] font-semibold tracking-[-0.02em]';
const eyebrow = 'm-0 text-[13px] font-medium tracking-[0.08em] text-ink-secondary uppercase';
const lead = 'm-0 text-[17px] text-ink-secondary text-pretty';
const inlineLink =
  'text-ink underline decoration-hairline-strong underline-offset-[3px] hover:decoration-ink';

export function HomePage({ lang }: { lang: Language }) {
  const copy = homeCopy[lang];
  const features = [
    {
      body: copy.appleBody,
      icon: AppleIcon,
      title: copy.appleTitle,
    },
    {
      body: copy.googleBody,
      icon: GoogleIcon,
      title: copy.googleTitle,
    },
    {
      body: copy.otherBody,
      icon: LayersIcon,
      link: { href: '#roadmap', label: copy.otherLink },
      title: copy.otherTitle,
    },
    {
      body: copy.offlineBody,
      icon: CloudOffIcon,
      title: copy.offlineTitle,
    },
    {
      body: copy.zonesBody,
      icon: GlobeIcon,
      title: copy.zonesTitle,
    },
    {
      body: copy.birthdayBody,
      icon: CakeIcon,
      link: { href: '#birthdays', label: copy.birthdayLink },
      title: copy.birthdayTitle,
    },
  ];

  /** Planned, from the platform and account items in todo.md. */
  const roadmap = [
    {
      items: [
        {
          body: copy.outlookBody,
          title: copy.outlookTitle,
        },
        {
          body: copy.jmapBody,
          title: copy.jmapTitle,
        },
      ],
      title: copy.accountsTitle,
    },
    {
      items: [
        { body: copy.androidBody, title: 'Android' },
        { body: copy.windowsBody, title: 'Windows' },
        { body: copy.linuxBody, title: 'Linux' },
      ],
      title: copy.platformsTitle,
    },
  ];

  const aiPoints = [
    {
      body: copy.eventBody,
      title: copy.eventTitle,
    },
    {
      body: copy.editBody,
      title: copy.editTitle,
    },
    {
      body: copy.captureBody,
      title: copy.captureTitle,
    },
  ];

  const privacyPoints = [
    {
      body: copy.localBody,
      title: copy.localTitle,
    },
    {
      body: copy.sharingBody,
      title: copy.sharingTitle,
    },
    {
      body: copy.modelBody,
      title: copy.modelTitle,
    },
  ];

  return (
    <>
      <section
        className={`${container} hero flex flex-wrap items-center gap-x-16 gap-y-12 pt-16 pb-20 sm:pt-20`}
      >
        <div className="flex max-w-[760px] min-w-0 flex-[1_1_380px] flex-col gap-6">
          <h1 className="m-0 text-[clamp(40px,4vw,52px)] leading-[1.04] font-semibold tracking-[-0.03em] text-balance">
            {copy.headline}
          </h1>
          <p className="m-0 max-w-[640px] text-lg text-ink-secondary text-pretty">{copy.intro}</p>
          <DownloadActions lang={lang} />
          <Sources lang={lang} />
        </div>
        <HeroShots lang={lang} />
      </section>

      <section className="border-y border-hairline bg-surface-subtle" id="ai">
        <div className={`${container} flex flex-wrap items-center gap-x-20 gap-y-12 py-24`}>
          <div className="flex min-w-0 flex-[1_1_380px] flex-col gap-6">
            <p className={eyebrow}>{copy.aiLabel}</p>
            <h2 className={`${h2} text-balance`}>{copy.aiTitle}</h2>
            <p className={lead}>{copy.aiIntro}</p>
            <LanguageList lang={lang} />
            <ul className="m-0 flex list-none flex-col gap-4 p-0">
              {aiPoints.map((point) => (
                <li className="flex flex-col gap-0.5" key={point.title}>
                  <strong className="font-semibold">{point.title}</strong>
                  <span className="text-[15px] text-ink-secondary">{point.body}</span>
                </li>
              ))}
            </ul>
            <p className="m-0 text-sm text-ink-secondary">{copy.aiNote}</p>
          </div>
          <div className="flex min-w-0 flex-[1_1_380px] justify-center">
            <AiDemo lang={lang} />
          </div>
        </div>
      </section>

      <section className={`${container} flex flex-col gap-10 py-24`} id="features">
        <div className="flex max-w-[640px] flex-col gap-3">
          <h2 className={h2}>{copy.featuresTitle}</h2>
          <p className={lead}>{copy.featuresIntro}</p>
        </div>
        <ul className="features m-0 grid list-none gap-4 p-0">
          {features.map((feature) => (
            <li
              className="flex flex-col gap-3 rounded-popover border border-hairline bg-surface p-6"
              key={feature.title}
            >
              <feature.icon className="text-ink" />
              <h3 className="m-0 text-lg font-semibold">{feature.title}</h3>
              <p className="m-0 text-[15px] text-ink-secondary">
                {feature.body}
                {feature.link && (
                  <>
                    {' '}
                    <a className={inlineLink} href={feature.link.href}>
                      {feature.link.label}
                    </a>
                    .
                  </>
                )}
              </p>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="birthdays-title" className={container} id="birthdays">
        <div className="flex flex-wrap items-center gap-x-12 gap-y-8 border-t border-hairline py-12 sm:py-20">
          <div className="flex min-w-0 flex-[1_1_360px] flex-col gap-5">
            <p className={eyebrow}>{copy.birthdaysLabel}</p>
            <h2 className={`${h2} text-balance`} id="birthdays-title">
              {copy.birthdaysTitle}
            </h2>
            <p className={lead}>{copy.birthdaysIntro}</p>
            <p className={lead}>{copy.birthdaysExample}</p>
          </div>
          <BirthdayDemo lang={lang} />
        </div>
      </section>

      <section className="border-y border-hairline bg-surface-subtle" id="privacy">
        <div className={`${container} flex flex-col gap-10 py-24`}>
          <div className="flex max-w-[640px] flex-col gap-3">
            <h2 className={h2}>{copy.privacyTitle}</h2>
            <p className={lead}>{copy.privacyIntro}</p>
          </div>
          <ul className="m-0 grid list-none grid-cols-[repeat(auto-fit,minmax(min(260px,100%),1fr))] gap-x-10 gap-y-8 p-0">
            {privacyPoints.map((point) => (
              <li className="flex flex-col gap-2 border-t-2 border-primary pt-4" key={point.title}>
                <strong className="font-semibold">{point.title}</strong>
                <span className="text-[15px] text-ink-secondary">{point.body}</span>
              </li>
            ))}
          </ul>
          <a
            className="self-start font-medium underline decoration-hairline-strong underline-offset-[3px] hover:decoration-ink"
            href={pages.privacy[lang]}
          >
            {copy.privacyLink}
          </a>
        </div>
      </section>

      <section className={`${container} flex flex-col gap-10 py-24`} id="roadmap">
        <div className="flex max-w-[640px] flex-col gap-3">
          <h2 className={h2}>{copy.roadmapTitle}</h2>
          <p className={lead}>{copy.roadmapIntro}</p>
        </div>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(320px,100%),1fr))] gap-10">
          {roadmap.map((group) => (
            <div className="flex flex-col gap-4" key={group.title}>
              <h3 className="m-0 text-lg font-semibold">{group.title}</h3>
              <ul className="m-0 flex list-none flex-col gap-4 p-0">
                {group.items.map((item) => (
                  <li
                    className="flex flex-col gap-1 border-t border-dashed border-hairline-strong pt-4"
                    key={item.title}
                  >
                    <strong className="font-semibold">{item.title}</strong>
                    <span className="text-[15px] text-ink-secondary">{item.body}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <p className="m-0 text-sm text-ink-secondary">{copy.roadmapNote}</p>
      </section>

      <section className="bg-primary text-on-primary" id="download">
        <div className={`${container} flex flex-wrap items-center justify-between gap-8 py-20`}>
          <div className="flex max-w-[680px] min-w-0 flex-[1_1_520px] flex-col gap-2.5">
            {/* The band inverts with the scheme, so its lockup swaps the other way. */}
            <ThemePicture
              alt=""
              className="block h-9 w-auto self-start"
              dark={lockupLight}
              height={36}
              light={lockupDark}
              loading="lazy"
              width={153}
            />
            <h2 className="m-0 text-[clamp(26px,2.8vw,34px)] leading-[1.15] font-semibold tracking-[-0.02em]">
              {copy.downloadTitle}
            </h2>
            <p className="m-0 text-on-primary/70">{copy.requirements}</p>
            <p className="m-0 text-on-primary/70">{copy.verification}</p>
            {!releases.iphone && <p className="m-0 text-on-primary/70">{copy.iphone}</p>}
          </div>
          <DownloadActions lang={lang} tone="inverted" />
        </div>
      </section>
    </>
  );
}
