import lockupDark from '../../../../brand/logos/lockup-horizontal-dark.svg?url';
import lockupLight from '../../../../brand/logos/lockup-horizontal-light.svg?url';
import { AiDemo } from './AiDemo.tsx';
import { BirthdayDemo } from './BirthdayDemo.tsx';
import { ConnectionDiagram } from './ConnectionDiagram.tsx';
import { DownloadActions } from './DownloadActions.tsx';
import { HeroShots } from './HeroShots.tsx';
import { AppleIcon, CakeIcon, CloudOffIcon, GlobeIcon, GoogleIcon, LayersIcon } from './icons.tsx';
import { LanguageList } from './LanguageList.tsx';
import { Sources } from './Sources.tsx';
import { StatusDot } from './Status.tsx';
import { ThemePicture } from './ThemePicture.tsx';
import { translator } from '../i18n.ts';
import { type Language, pages, releases } from '../links.ts';

const container = 'mx-auto max-w-[1200px] px-6 sm:px-8';
const h2 = 'm-0 text-[clamp(30px,3.2vw,40px)] leading-[1.15] font-semibold tracking-[-0.02em]';
const eyebrow = 'm-0 text-[13px] font-medium tracking-[0.08em] text-ink-secondary uppercase';
const lead = 'm-0 text-[17px] text-ink-secondary text-pretty';
const inlineLink =
  'text-ink underline decoration-hairline-strong underline-offset-[3px] hover:decoration-ink';

export function HomePage({ lang }: { lang: Language }) {
  const t = translator(lang);
  const features = [
    {
      body: t('home.appleBody'),
      icon: AppleIcon,
      title: t('home.appleTitle'),
    },
    {
      body: t('home.googleBody'),
      icon: GoogleIcon,
      title: t('home.googleTitle'),
    },
    {
      body: t('home.otherBody'),
      icon: LayersIcon,
      link: { href: pages.accounts[lang], label: t('home.otherLink') },
      title: t('home.otherTitle'),
    },
    {
      body: t('home.offlineBody'),
      icon: CloudOffIcon,
      title: t('home.offlineTitle'),
    },
    {
      body: t('home.zonesBody'),
      icon: GlobeIcon,
      title: t('home.zonesTitle'),
    },
    {
      body: t('home.birthdayBody'),
      icon: CakeIcon,
      link: { href: '#birthdays', label: t('home.birthdayLink') },
      title: t('home.birthdayTitle'),
    },
  ];

  /** Planned, from the platform and account items in todo.md. */
  const roadmap = [
    {
      items: [
        {
          body: t('home.outlookBody'),
          title: t('home.outlookTitle'),
        },
        {
          body: t('home.jmapBody'),
          title: t('home.jmapTitle'),
        },
      ],
      title: t('home.accountsTitle'),
    },
    {
      items: [
        { body: t('home.androidBody'), title: 'Android' },
        { body: t('home.windowsBody'), title: 'Windows' },
        { body: t('home.linuxBody'), title: 'Linux' },
      ],
      title: t('home.platformsTitle'),
    },
  ];

  const aiPoints = [
    {
      body: t('home.eventBody'),
      title: t('home.eventTitle'),
    },
    {
      body: t('home.editBody'),
      title: t('home.editTitle'),
    },
    {
      body: t('home.captureBody'),
      title: t('home.captureTitle'),
    },
  ];

  const otherAccounts = [
    {
      body: t('accounts.homeWorksBody'),
      status: 'works',
      title: t('accounts.homeWorksTitle'),
    },
    {
      body: t('accounts.homeAppleBody'),
      status: 'apple',
      title: t('accounts.homeAppleTitle'),
    },
    {
      body: t('accounts.homeSoonBody'),
      status: undefined,
      title: t('accounts.homeSoonTitle'),
    },
  ] as const;

  const privacyPoints = [
    {
      body: t('home.localBody'),
      title: t('home.localTitle'),
    },
    {
      body: t('home.sharingBody'),
      title: t('home.sharingTitle'),
    },
    {
      body: t('home.modelBody'),
      title: t('home.modelTitle'),
    },
  ];

  return (
    <>
      <section
        className={`${container} hero flex flex-wrap items-center gap-x-16 gap-y-12 pt-16 pb-20 sm:pt-20`}
      >
        <div className="flex max-w-[760px] min-w-0 flex-[1_1_380px] flex-col gap-6">
          <h1 className="m-0 text-[clamp(40px,4vw,52px)] leading-[1.04] font-semibold tracking-[-0.03em] text-balance">
            {t('home.headline')}
          </h1>
          <p className="m-0 max-w-[640px] text-lg text-ink-secondary text-pretty">
            {t('home.intro')}
          </p>
          <DownloadActions lang={lang} />
          <Sources lang={lang} />
        </div>
        <HeroShots lang={lang} />
      </section>

      <section className="border-y border-hairline bg-surface-subtle" id="ai">
        <div className={`${container} flex flex-wrap items-center gap-x-20 gap-y-12 py-24`}>
          <div className="flex min-w-0 flex-[1_1_380px] flex-col gap-6">
            <p className={eyebrow}>{t('home.aiLabel')}</p>
            <h2 className={`${h2} text-balance`}>{t('home.aiTitle')}</h2>
            <p className={lead}>{t('home.aiIntro')}</p>
            <LanguageList lang={lang} />
            <ul className="m-0 flex list-none flex-col gap-4 p-0">
              {aiPoints.map((point) => (
                <li className="flex flex-col gap-0.5" key={point.title}>
                  <strong className="font-semibold">{point.title}</strong>
                  <span className="text-[15px] text-ink-secondary">{point.body}</span>
                </li>
              ))}
            </ul>
            <p className="m-0 text-sm text-ink-secondary">{t('home.aiNote')}</p>
          </div>
          <div className="flex min-w-0 flex-[1_1_380px] justify-center">
            <AiDemo lang={lang} />
          </div>
        </div>
      </section>

      <section className={`${container} flex flex-col gap-10 py-24`} id="features">
        <div className="flex max-w-[640px] flex-col gap-3">
          <h2 className={h2}>{t('home.featuresTitle')}</h2>
          <p className={lead}>{t('home.featuresIntro')}</p>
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

      <section aria-labelledby="accounts-title" className={container} id="accounts">
        <div className="flex flex-col gap-10 border-t border-hairline py-12 sm:py-20">
          <div className="flex max-w-[720px] flex-col gap-3">
            <p className={eyebrow}>{t('accounts.homeLabel')}</p>
            <h2 className={`${h2} text-balance`} id="accounts-title">
              {t('accounts.homeTitle')}
            </h2>
            <p className={lead}>{t('accounts.homeIntro')}</p>
          </div>
          <ConnectionDiagram lang={lang} />
          <ul className="m-0 grid list-none grid-cols-[repeat(auto-fit,minmax(min(260px,100%),1fr))] gap-x-10 gap-y-6 p-0">
            {otherAccounts.map((point) => (
              <li className="flex items-start gap-3" key={point.title}>
                <StatusDot status={point.status} />
                <span className="flex flex-col gap-0.5">
                  <strong className="font-semibold">{point.title}</strong>
                  <span className="text-[15px] text-ink-secondary">{point.body}</span>
                </span>
              </li>
            ))}
          </ul>
          <a
            className="self-start font-medium underline decoration-hairline-strong underline-offset-[3px] hover:decoration-ink"
            href={pages.accounts[lang]}
          >
            {t('accounts.linkLabel')}
          </a>
        </div>
      </section>

      <section aria-labelledby="birthdays-title" className={container} id="birthdays">
        <div className="flex flex-wrap items-center gap-x-12 gap-y-8 border-t border-hairline py-12 sm:py-20">
          <div className="flex min-w-0 flex-[1_1_360px] flex-col gap-5">
            <p className={eyebrow}>{t('home.birthdaysLabel')}</p>
            <h2 className={`${h2} text-balance`} id="birthdays-title">
              {t('home.birthdaysTitle')}
            </h2>
            <p className={lead}>{t('home.birthdaysIntro')}</p>
            <p className={lead}>{t('home.birthdaysExample')}</p>
          </div>
          <BirthdayDemo lang={lang} />
        </div>
      </section>

      <section className="border-y border-hairline bg-surface-subtle" id="privacy">
        <div className={`${container} flex flex-col gap-10 py-24`}>
          <div className="flex max-w-[640px] flex-col gap-3">
            <h2 className={h2}>{t('home.privacyTitle')}</h2>
            <p className={lead}>{t('home.privacyIntro')}</p>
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
            {t('home.privacyLink')}
          </a>
        </div>
      </section>

      <section className={`${container} flex flex-col gap-10 py-24`} id="roadmap">
        <div className="flex max-w-[640px] flex-col gap-3">
          <h2 className={h2}>{t('home.roadmapTitle')}</h2>
          <p className={lead}>{t('home.roadmapIntro')}</p>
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
        <p className="m-0 text-sm text-ink-secondary">{t('home.roadmapNote')}</p>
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
              {t('home.downloadTitle')}
            </h2>
            <p className="m-0 text-on-primary/70">{t('home.requirements')}</p>
            <p className="m-0 text-on-primary/70">{t('home.verification')}</p>
            {!releases.iphone && <p className="m-0 text-on-primary/70">{t('home.iphone')}</p>}
          </div>
          <DownloadActions lang={lang} tone="inverted" />
        </div>
      </section>
    </>
  );
}
