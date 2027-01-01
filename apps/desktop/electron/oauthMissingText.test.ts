import { describe, expect, it } from 'vite-plus/test';
import { oauthMissingText } from './oauthMissingText.ts';

describe('oauthMissingText', () => {
  it('sends the person with a packaged app to the download, not to developer files', () => {
    const text = oauthMissingText({ appName: 'Maytide Beta', packaged: true });
    expect(text).toContain("This copy of Maytide Beta can't sign in to Google");
    expect(text).toContain('maytide.app');
    expect(text).not.toContain('GOOGLE_DESKTOP_CLIENT_ID');
    expect(text).not.toContain('.json');
  });

  it('never promises that the download replaces this copy: a hand-built Maytide is not Beta', () => {
    const text = oauthMissingText({ appName: 'Maytide', packaged: true });
    expect(text).toContain('maytide.app');
    expect(text).not.toContain('replace');
  });

  it('names the variables and the file to a developer running from source', () => {
    const text = oauthMissingText({ appName: '@calendar/desktop', packaged: false });
    expect(text).toContain('GOOGLE_DESKTOP_CLIENT_ID');
    expect(text).toContain('apps/desktop/google-oauth.local.json');
  });
});
