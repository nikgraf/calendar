import icon from '../../../../brand/icons/maytide.svg?url';
import { AppleIcon, GoogleIcon, LayersIcon } from './icons.tsx';
import { translator } from '../i18n.ts';
import type { Language } from '../links.ts';

const node = 'flex items-center gap-4 rounded-popover border p-5 md:min-h-28';
const plain = 'border-hairline bg-surface';

/** A two-way arrow: down the page on a phone, across it from `md` up. */
function Arrow({ className = '' }: { className?: string }) {
  return (
    <span aria-hidden="true" className={`connection-arrow text-ink-tertiary ${className}`}>
      <span />
    </span>
  );
}

/**
 * How accounts reach Maytide: Google directly, every other one through
 * Apple Calendar. Real text in boxes, so it wraps, translates and is read
 * out in order. On a phone it is one column with Maytide between the two ways in.
 */
export function ConnectionDiagram({ lang }: { lang: Language }) {
  const t = translator(lang);
  return (
    <figure className="m-0 flex flex-col gap-4 rounded-window bg-surface-subtle p-4 sm:p-8">
      <div className="connections grid">
        <div className={`${node} ${plain}`}>
          <LayersIcon className="shrink-0" />
          <span className="flex min-w-0 flex-col">
            <strong className="font-semibold">{t('accounts.diagramOthers')}</strong>
            <span className="text-sm text-ink-secondary">{t('accounts.diagramOthersList')}</span>
          </span>
        </div>
        <Arrow />
        <div className={`${node} border-event-lilac-edge bg-event-lilac text-on-event-lilac`}>
          <AppleIcon className="shrink-0" />
          <span className="flex min-w-0 flex-col">
            <strong className="font-semibold">{t('accounts.diagramApple')}</strong>
            <span className="text-sm">{t('accounts.diagramAppleNote')}</span>
          </span>
        </div>
        <Arrow />
        <div className={`connection-maytide ${node} ${plain}`}>
          <img alt="" className="size-10 shrink-0" height={40} src={icon} width={40} />
          <span className="flex min-w-0 flex-col">
            <strong className="font-semibold">{t('accounts.diagramMaytide')}</strong>
            <span className="text-sm text-ink-secondary">{t('accounts.diagramMaytideNote')}</span>
          </span>
        </div>
        <Arrow className="connection-direct" />
        <div className={`connection-google ${node} ${plain}`}>
          <GoogleIcon className="shrink-0" />
          <span className="flex min-w-0 flex-col">
            <strong className="font-semibold">{t('accounts.diagramGoogle')}</strong>
            <span className="text-sm text-ink-secondary">{t('accounts.diagramGoogleNote')}</span>
          </span>
        </div>
      </div>
      <figcaption className="text-sm text-ink-secondary">{t('accounts.diagramCaption')}</figcaption>
    </figure>
  );
}
