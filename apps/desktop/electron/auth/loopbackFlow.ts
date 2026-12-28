import { createServer } from 'node:http';
import { failureText, SignInCancelledError } from '@calendar/core';
import {
  generatePkcePair,
  generateStateToken,
  signInFailed,
  type SignInFailedError,
  signInRefused,
  TokenManager,
  type CodeExchangeResult,
} from '@calendar/google';
import { shell } from 'electron';
import { Cause, Deferred, Effect, Exit, Schema } from 'effect';

const AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';

import { googleScopes } from '@calendar/google';

const escapeHtml = (text: string): string =>
  text.replaceAll(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

/** The page the browser tab shows once the sign-in's outcome is known. */
const closingPage = (message: string): string => `<!doctype html><meta charset="utf-8">
<title>Maytide</title>
<body style="font-family: system-ui; display: grid; place-items: center; height: 90vh">
  <p>${escapeHtml(message)}</p>
  <script>setTimeout(() => window.close(), 1500)</script>
</body>`;

const SIGNED_IN = 'Signed in — you can close this tab and return to Maytide.';
const CANCELLED = 'Sign-in cancelled — you can close this tab.';
const FOREIGN =
  'This answer does not belong to the sign-in Maytide started. You can close this tab.';
const failed = (why: string) => `Sign-in failed: ${why}. Return to Maytide and try again.`;

const FLOW_TIMEOUT_MS = 5 * 60 * 1000;

const isCancelled = (exit: Exit.Exit<unknown, unknown>): boolean =>
  Exit.isFailure(exit) &&
  exit.cause.reasons.some(
    (reason) => Cause.isFailReason(reason) && Schema.is(SignInCancelledError)(reason.error),
  );

/** Google's answer on the loopback, held open until the outcome is known. */
interface Callback {
  readonly answer: (message: string) => void;
  readonly code: string;
  readonly redirectUri: string;
}

let cancelCurrent: (() => void) | undefined;

/**
 * The Accounts pane's Cancel while the browser is open (`auth:cancel`):
 * the flow ends as a SignInCancelledError instead of waiting out its five
 * minutes for a tab the user closed.
 */
export const cancelGoogleSignIn = (): void => {
  cancelCurrent?.();
};

/**
 * A sign-in whose browser tab is never answered, for the Google fixture's
 * `waits`: like the real flow it ends on Cancel or when the next one
 * starts, and in no other way.
 */
export const unansweredSignIn: Effect.Effect<never, SignInCancelledError> = Effect.gen(
  function* () {
    cancelGoogleSignIn();
    const pending = yield* Deferred.make<never, SignInCancelledError>();
    cancelCurrent = () => {
      Deferred.doneUnsafe(
        pending,
        Effect.fail(SignInCancelledError.make({ message: 'sign-in cancelled' })),
      );
    };
    return yield* Deferred.await(pending);
  },
);

/**
 * RFC 8252 loopback flow: one-shot HTTP server on 127.0.0.1:<random port>,
 * system browser via shell.openExternal (Google blocks embedded webviews),
 * PKCE + state validation, then code→token exchange via the TokenManager.
 *
 * The browser tab is answered only once the outcome is known — after the
 * code exchange. It used to say "Signed in" before a single check, over a
 * refused consent, a forged state or a failed exchange alike.
 * `loginHint` (a reconnect) opens Google on that account rather than the
 * account chooser; `tasks: false` and `contacts: false` (the setup's Tasks
 * or Contacts box unticked) leave those scopes off the consent screen.
 */
export const runGoogleSignIn = (
  clientId: string,
  options: {
    readonly contacts?: boolean | undefined;
    readonly loginHint?: string | undefined;
    readonly tasks?: boolean | undefined;
  } = {},
): Effect.Effect<CodeExchangeResult, SignInCancelledError | SignInFailedError, TokenManager> =>
  Effect.gen(function* () {
    const tokenManager = yield* TokenManager;
    const pkce = yield* generatePkcePair;
    const state = generateStateToken();
    // One flow at a time: a new one ends the one still waiting.
    cancelGoogleSignIn();

    const pending = yield* Deferred.make<Callback, SignInCancelledError | SignInFailedError>();
    const finish = (outcome: Effect.Effect<Callback, SignInCancelledError | SignInFailedError>) => {
      Deferred.doneUnsafe(pending, outcome);
    };
    const cancel = () =>
      finish(Effect.fail(SignInCancelledError.make({ message: 'sign-in cancelled' })));
    const callback = yield* Effect.acquireUseRelease(
      Effect.sync(() => {
        let port = 0;

        const server = createServer((request, response) => {
          // Null for a path that is no URL (`//`): any local process can send one.
          const url = URL.parse(request.url ?? '/', `http://127.0.0.1:${port}`);
          if (url?.pathname !== '/callback' || Deferred.isDoneUnsafe(pending)) {
            response.writeHead(404).end();
            return;
          }
          const answer = (message: string, status = 200) => {
            response
              .writeHead(status, { 'content-type': 'text/html; charset=utf-8' })
              .end(closingPage(message));
          };
          const error = url.searchParams.get('error');
          const code = url.searchParams.get('code');
          // State first: a callback this flow did not start changes nothing.
          // Any page or local process can send one, so the flow keeps
          // waiting for Google's own answer.
          if (url.searchParams.get('state') !== state) {
            answer(FOREIGN, 400);
          } else if (error === 'access_denied') {
            answer(CANCELLED);
            cancel();
          } else if (error) {
            answer(failed(`Google returned ${error}`));
            finish(Effect.fail(signInRefused(error)));
          } else if (!code) {
            answer(failed('Google sent no authorization code'));
            finish(Effect.fail(signInFailed('incomplete', 'missing authorization code')));
          } else {
            finish(
              Effect.succeed({ answer, code, redirectUri: `http://127.0.0.1:${port}/callback` }),
            );
          }
        });

        cancelCurrent = cancel;

        server.once('error', (error) =>
          finish(Effect.fail(signInFailed('listener', error.message))),
        );
        server.listen(0, '127.0.0.1', () => {
          if (Deferred.isDoneUnsafe(pending) || cancelCurrent !== cancel) {
            server.close();
            return;
          }
          const address = server.address();
          // Listening on a TCP port, the server always has one.
          if (address === null || typeof address === 'string') {
            finish(Effect.fail(signInFailed('listener', 'the loopback server has no port')));
            return;
          }
          port = address.port;
          const authUrl = new URL(AUTH_ENDPOINT);
          authUrl.search = new URLSearchParams({
            access_type: 'offline',
            client_id: clientId,
            code_challenge: pkce.challenge,
            code_challenge_method: 'S256',
            ...(options.loginHint ? { login_hint: options.loginHint } : {}),
            // A reconnect skips the chooser; consent still returns a refresh token.
            prompt: options.loginHint ? 'consent' : 'consent select_account',
            redirect_uri: `http://127.0.0.1:${port}/callback`,
            response_type: 'code',
            scope: googleScopes({
              contacts: options.contacts ?? true,
              tasks: options.tasks ?? true,
            }).join(' '),
            state,
          }).toString();
          void shell
            .openExternal(authUrl.toString())
            .catch((error: unknown) =>
              finish(Effect.fail(signInFailed('browser', failureText(error)))),
            );
        });
        return { cancel, server };
      }),
      () => Deferred.await(pending),
      ({ cancel, server }) =>
        Effect.sync(() => {
          if (cancelCurrent === cancel) {
            cancelCurrent = undefined;
          }
          server.close();
        }),
    ).pipe(
      Effect.timeoutOrElse({
        duration: FLOW_TIMEOUT_MS,
        orElse: () =>
          Effect.fail(signInFailed('timeout', `no answer within ${FLOW_TIMEOUT_MS / 60_000} min`)),
      }),
    );

    // Cancel stays in force through the code exchange — Accounts still
    // offers it, and a slow token endpoint must not add the account after
    // it was pressed: the exchange races the Cancel.
    const cancelled = yield* Deferred.make<void>();
    const cancelExchange = () => {
      Deferred.doneUnsafe(cancelled, Effect.void);
    };
    cancelCurrent = cancelExchange;
    const exchange = tokenManager.exchangeCode({
      code: callback.code,
      codeVerifier: pkce.verifier,
      redirectUri: callback.redirectUri,
    });
    return yield* Effect.raceFirst(
      exchange,
      Effect.andThen(
        Deferred.await(cancelled),
        Effect.fail(SignInCancelledError.make({ message: 'sign-in cancelled' })),
      ),
    ).pipe(
      Effect.onExit((exit) =>
        Effect.sync(() => {
          if (cancelCurrent === cancelExchange) {
            cancelCurrent = undefined;
          }
          callback.answer(
            Exit.isSuccess(exit)
              ? SIGNED_IN
              : isCancelled(exit)
                ? CANCELLED
                : failed('the sign-in could not be completed'),
          );
        }),
      ),
    );
  });
