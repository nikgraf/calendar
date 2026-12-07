import type { CaptureSource } from '@calendar/ai';
import { publishMutationNotice } from '@calendar/app-state';
import { extractSettingsCode } from '@calendar/core/settingsCode';
import { File, Paths } from 'expo-file-system';

/** What the share extension left for the app (expo-sharing's `SharePayload`). */
export interface SharePayload {
  readonly mimeType?: string | undefined;
  readonly shareType: 'audio' | 'file' | 'image' | 'text' | 'url' | 'video';
  /** The text itself, or for a file a `file://` URL inside the app-group container. */
  readonly value: string;
}

export interface SharingModule {
  readonly clearSharedPayloads: () => void;
  readonly getSharedPayloads: () => ReadonlyArray<SharePayload>;
}

/**
 * Importing `expo-sharing` resolves its native module at module evaluation
 * and throws on a binary built before the dependency existed (an older dev
 * client under a newer JS bundle), so it is required lazily, inside a try.
 * Only the raw payload getters are used: the hook reads the native store on
 * every render, and the "resolved" variant makes a network request for a
 * URL share.
 */
const loadSharing = (): SharingModule | undefined => {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- see above
    return require('expo-sharing') as SharingModule;
  } catch {
    return undefined;
  }
};

/**
 * The capture source in a share: the image when there is one (a screenshot
 * from Photos often arrives with a text part too), otherwise every text
 * part joined. A web URL alone is nothing to extract from — the page is
 * not fetched — and the activation rule does not offer the extension for
 * one anyway.
 */
export const sourceFromPayloads = (
  payloads: ReadonlyArray<SharePayload>,
): CaptureSource | undefined => {
  const image = payloads.find((payload) => payload.shareType === 'image');
  if (image) {
    return { image: { kind: 'uri', uri: image.value }, kind: 'image' };
  }
  const text = payloads
    .filter((payload) => payload.shareType === 'text')
    .map((payload) => payload.value.trim())
    .filter(Boolean)
    .join('\n\n');
  return text ? { kind: 'text', text } : undefined;
};

/** What the share extension left; `discard` removes any copied files. */
export interface IncomingShare {
  readonly discard: () => void;
  readonly source: CaptureSource;
}

const deleteFile = (file: File | string | undefined): void => {
  try {
    (typeof file === 'string' ? new File(file) : file)?.delete();
  } catch {
    // Already gone, or the OS will reclaim the cached file later.
  }
};

/**
 * Takes what the share extension left, clearing the store so a share is
 * handled once. Clearing also deletes the extension's shared files, so an
 * image is copied into this app's cache first. The caller runs `discard`
 * once capture has ended, whatever its outcome. A failed copy leaves the
 * inbox intact for retry and reports the failure through the usual toast.
 */
export const takeIncomingShare = (
  sharing: SharingModule | undefined = loadSharing(),
): IncomingShare | undefined => {
  if (!sharing) {
    return undefined;
  }
  let retained: File | undefined;
  const discard = () => deleteFile(retained);
  try {
    const payloads = sharing.getSharedPayloads();
    if (payloads.length === 0) {
      return undefined;
    }
    let source = sourceFromPayloads(payloads);
    if (source?.kind === 'image' && source.image.kind === 'uri') {
      const original = new File(source.image.uri);
      retained = new File(
        Paths.cache,
        `incoming-share-${crypto.randomUUID()}${original.extension}`,
      );
      // Complete the copy before clearing; File.copy() is asynchronous.
      original.copySync(retained);
      source = { image: { kind: 'uri', uri: retained.uri }, kind: 'image' };
    }
    sharing.clearSharedPayloads();
    // Older native sharing modules only cleared metadata. Unused originals
    // can go now, while each capture owns its uniquely named retained copy.
    for (const payload of payloads) {
      if (payload.shareType !== 'text' && payload.shareType !== 'url') {
        deleteFile(payload.value);
      }
    }
    return source ? { discard, source } : undefined;
  } catch {
    discard();
    publishMutationNotice({ action: 'read the shared content', detail: 'Try sharing it again.' });
    return undefined;
  }
};

/**
 * The e2e flows' stand-in for a share: `solunivo-dev://capture-fixture?text=…`,
 * fixture model only. `assistant=absent&` may come before the text
 * (`EditorHost` reads it); the text is always last.
 */
export const fixtureShareFromUrl = (url: string): CaptureSource | undefined => {
  const match = /^[a-z-]+:\/\/capture-fixture\?(?:assistant=absent&)?text=(.*)$/i.exec(url);
  if (!match?.[1]) {
    return undefined;
  }
  try {
    return { kind: 'text', text: decodeURIComponent(match[1]) };
  } catch {
    return undefined;
  }
};

/**
 * A settings code in what was shared (the Mac's "Copy as text", sent to
 * Solunivo from Notes or Messages): it goes to the code reader, never to
 * the AI as an event to read.
 */
export const settingsCodeOf = (source: CaptureSource): string | null =>
  source.kind === 'text' ? extractSettingsCode(source.text) : null;
