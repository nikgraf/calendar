import { Effect, Schema } from 'effect';
import { failureText, SignInCancelledError } from '@calendar/core';
import { AuthRequest, type AuthRequestConfig } from 'expo-auth-session';

export class OAuthNotConfiguredError extends Schema.TaggedError<
  OAuthNotConfiguredError,
  { readonly brand: unique symbol }
>()('OAuthNotConfiguredError', { message: Schema.String }) {}

const DISCOVERY = {
  authorizationEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
  tokenEndpoint: 'https://oauth2.googleapis.com/token',
};

import { googleScopes } from '@calendar/google';

/** iOS OAuth clients redirect to the reversed client id scheme. */
const redirectUriFor = (clientId: string): string => {
  const prefix = clientId.replace('.apps.googleusercontent.com', '');
  return `com.googleusercontent.apps.${prefix}:/oauth2redirect`;
};

export interface AuthGrant {
  readonly code: string;
  readonly codeVerifier: string;
  readonly redirectUri: string;
}

/**
 * Runs the expo-auth-session PKCE flow (ASWebAuthenticationSession) and
 * returns the authorization code; the shared TokenManager does the exchange.
 * A dismissed sheet or a refused consent fails with SignInCancelledError, which
 * the UI does not show as an error. `loginHint` (a reconnect) opens Google
 * on that account rather than the chooser; `tasks: false` (the setup's
 * Tasks box unticked) leaves the tasks scope off the consent screen.
 */
export const signInWithGoogle = (
  clientId: string,
  {
    loginHint,
    tasks = true,
  }: { readonly loginHint?: string | undefined; readonly tasks?: boolean | undefined } = {},
): Effect.Effect<AuthGrant, SignInCancelledError | OAuthNotConfiguredError> =>
  Effect.gen(function* () {
    const redirectUri = redirectUriFor(clientId);
    const config: AuthRequestConfig = {
      clientId,
      extraParams: {
        access_type: 'offline',
        ...(loginHint ? { login_hint: loginHint } : {}),
        prompt: loginHint ? 'consent' : 'consent select_account',
      },
      redirectUri,
      scopes: [...googleScopes({ tasks })],
      usePKCE: true,
    };
    const { request, result } = yield* Effect.tryPromise({
      catch: (error) => OAuthNotConfiguredError.make({ message: failureText(error) }),
      try: async () => {
        const request = new AuthRequest(config);
        return { request, result: await request.promptAsync(DISCOVERY) };
      },
    });

    if (
      result.type === 'cancel' ||
      result.type === 'dismiss' ||
      (result.type === 'error' && result.params['error'] === 'access_denied')
    ) {
      return yield* SignInCancelledError.make({ message: `sign-in ${result.type}` });
    }
    if (result.type !== 'success') {
      return yield* OAuthNotConfiguredError.make({ message: `sign-in ${result.type}` });
    }
    const code = result.params['code'];
    if (!code || !request.codeVerifier) {
      return yield* OAuthNotConfiguredError.make({
        message: 'missing authorization code or PKCE verifier',
      });
    }
    return { code, codeVerifier: request.codeVerifier, redirectUri };
  });
