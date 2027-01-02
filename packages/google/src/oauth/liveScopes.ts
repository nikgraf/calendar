import { GOOGLE_SCOPES } from './scopes.ts';

/** Google returns the canonical URLs for the two OpenID shorthand scopes. */
export const requireLiveScopes = (scope: unknown): void => {
  const granted = new Set(
    (typeof scope === 'string' ? scope.trim().split(/\s+/) : []).map((name) =>
      name.replace(/^https:\/\/www\.googleapis\.com\/auth\/userinfo\.(email|profile)$/, '$1'),
    ),
  );
  if (granted.size !== GOOGLE_SCOPES.length || GOOGLE_SCOPES.some((name) => !granted.has(name))) {
    throw new Error(
      'Live Google grant differs from the full app scopes. Reconnect the test account and grant all requested permissions.',
    );
  }
};
