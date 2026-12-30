import { links, releases as published } from '../links.ts';
import { ButtonLink } from './Button.tsx';

type Platform = 'android' | 'ios' | 'linux' | 'mac' | 'windows';
type Releases = { readonly iphone?: string | undefined; readonly mac?: string | undefined };
type Target = { href: string | undefined; label: string };

/**
 * One group per platform; the stylesheet shows the one matching
 * `data-platform` on <html>, which the inline script sets from the user
 * agent, and the macOS group without it. Platforms the apps are not on yet
 * are told so and offered the nearest one to try.
 */
const groupsFor = (
  releases: Releases,
): ReadonlyArray<{
  platform: Platform;
  primary: Target;
  secondary: Target;
  /** A platform on the roadmap, not served yet: named in a note above the buttons. */
  upcoming?: string;
}> => {
  const mac = { href: releases.mac, label: 'Download Mac beta' };
  const iphone = {
    href: releases.iphone,
    label: releases.iphone ? 'Get it for iPhone' : 'iPhone details',
  };
  return [
    { platform: 'mac', primary: mac, secondary: iphone },
    { platform: 'ios', primary: iphone, secondary: mac },
    {
      platform: 'windows',
      primary: mac,
      secondary: iphone,
      upcoming: 'Windows',
    },
    {
      platform: 'linux',
      primary: mac,
      secondary: iphone,
      upcoming: 'Linux',
    },
    {
      platform: 'android',
      primary: iphone,
      secondary: mac,
      upcoming: 'Android',
    },
  ];
};

/**
 * An app with no public link yet leads to the download section, which says
 * so; inside that section (`inverted`) it gets no button, since its link
 * would lead to the section itself.
 */
export function DownloadActions({
  releases = published,
  tone = 'default',
}: {
  releases?: Releases;
  tone?: 'default' | 'inverted';
}) {
  const inverted = tone === 'inverted';
  const primary = inverted ? 'inverted' : 'primary';
  const muted = inverted ? 'text-on-primary/70' : 'text-ink-secondary';
  const actions = groupsFor(releases).map((group) => (
    <div
      className="cta-group flex-col items-start gap-3"
      data-for={group.platform}
      key={group.platform}
    >
      {group.upcoming ? (
        <p className={`m-0 text-[15px] ${muted}`}>
          {`${group.upcoming} is `}
          <a
            className={
              inverted
                ? 'text-on-primary underline decoration-on-primary/40 underline-offset-[3px] hover:decoration-on-primary'
                : 'text-ink underline decoration-hairline-strong underline-offset-[3px] hover:decoration-ink'
            }
            href="/#roadmap"
          >
            on the roadmap
          </a>
          .
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 @max-[375px]:gap-x-3.5 @max-[325px]:gap-x-2">
        {[group.primary, group.secondary]
          .filter((target) => target.href || !inverted)
          .map((target, index) => (
            <ButtonLink
              href={target.href ?? links.download}
              key={target.label}
              variant={index === 0 ? primary : 'secondary'}
            >
              {target.label}
            </ButtonLink>
          ))}
      </div>
    </div>
  ));

  return (
    <ol
      aria-label="Pricing"
      className={`download-steps @container m-0 w-full list-none p-0 ${inverted ? 'max-w-[390px]' : ''}`}
    >
      <li className="relative flex flex-col gap-3 pb-[22px] pl-7">
        <strong className="font-semibold">Free during beta</strong>
        {actions}
      </li>
      <li className="relative pl-7">
        <strong className="font-semibold">Pay once per app after beta</strong>
        <p className={`m-0 mt-[3px] text-sm @max-[375px]:text-[13px] ${muted}`}>
          About €35 for Mac and €15 for iPhone.
        </p>
      </li>
    </ol>
  );
}
