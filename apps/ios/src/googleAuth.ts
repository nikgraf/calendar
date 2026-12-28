import { Effect } from 'effect';
import { failureText, SignInCancelledError } from '@calendar/core';
import {
  googleScopes,
  signInFailed,
  type SignInFailedError,
  signInRefused,
} from '@calendar/google';
import { AuthRequest, type AuthRequestConfig } from 'expo-auth-session';

const DISCOVERY = {
  authorizationEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
  tokenEndpoint: 'https://oauth2.googleapis.com/token',
};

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
 * on that account rather than the chooser; `tasks: false` and
 * `contacts: false` (the setup's Tasks or Contacts box unticked) leave
 * those scopes off the consent screen.
 */
export const signInWithGoogle = (
  clientId: string,
  {
    contacts = true,
    loginHint,
    tasks = true,
  }: {
    readonly contacts?: boolean | undefined;
    readonly loginHint?: string | undefined;
    readonly tasks?: boolean | undefined;
  } = {},
): Effect.Effect<AuthGrant, SignInCancelledError | SignInFailedError> =>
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
      scopes: [...googleScopes({ contacts, tasks })],
      usePKCE: true,
    };
    const { request, result } = yield* Effect.tryPromise({
      catch: (error) => signInFailed('sheet', failureText(error)),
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
    if (result.type === 'error') {
      // The library's own code for an answer with another request's state.
      const code = result.error?.code ?? 'no code given';
      return yield* code === 'state_mismatch'
        ? signInFailed('foreignAnswer', code)
        : signInRefused(code);
    }
    if (result.type !== 'success') {
      return yield* signInFailed('sheet', `sign-in ${result.type}`);
    }
    const code = result.params['code'];
    if (!code || !request.codeVerifier) {
      return yield* signInFailed('incomplete', 'missing authorization code or PKCE verifier');
    }
    return { code, codeVerifier: request.codeVerifier, redirectUri };
  });
