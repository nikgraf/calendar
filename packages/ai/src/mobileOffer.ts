/**
 * How long "Use Mobile Data" (or "Download Now", in Low Data Mode) takes no
 * tap after it came up. On mobile data it stands where Download was a moment
 * before, and the second tap of a double tap there would fetch hundreds of
 * megabytes nobody agreed to.
 */
export const MOBILE_OFFER_MS = 500;

export interface MobileOffer {
  /** The download's state changed: whether it waits for Wi-Fi now, which is when mobile data is offered. */
  readonly shown: (waitsForWifi: boolean) => void;
  /** Whether a tap can be meant for the offer: false only just after it came up. */
  readonly takesTap: () => boolean;
}

/** When a model's download came to offer mobile data, for its store to ask as the offer is tapped. */
export const createMobileOffer = (): MobileOffer => {
  let since: number | undefined;
  return {
    shown: (waitsForWifi) => {
      since = waitsForWifi ? (since ?? performance.now()) : undefined;
    },
    takesTap: () => since === undefined || performance.now() - since >= MOBILE_OFFER_MS,
  };
};
