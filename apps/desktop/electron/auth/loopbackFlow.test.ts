import { TokenSet } from '@calendar/core';
import {
  CONTACTS_SCOPES,
  grantsContacts,
  SignInFailedError,
  signInRefused,
  TASKS_SCOPE,
  TokenManager,
  type TokenManagerShape,
} from '@calendar/google';
import { Cause, Effect, Exit, Layer, Option, Schema } from 'effect';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';

// The system browser is the test: it reads the auth URL Google would get.
const opened: Array<string> = [];
/** What opening it fails with, when a test sets it. */
let refusal: { readonly reason: unknown } | undefined;
vi.mock('electron', () => ({
  shell: {
    openExternal: (url: string) => {
      opened.push(url);
      return refusal === undefined ? Promise.resolve() : Promise.reject(refusal.reason);
    },
  },
}));

const { cancelGoogleSignIn, runGoogleSignIn } = await import('./loopbackFlow.ts');

const tokens = TokenSet.make({
  accessToken: 'access',
  expiresAt: 0,
  refreshToken: 'refresh',
  scopes: [],
});

const tokenManager = (exchange: TokenManagerShape['exchangeCode']) =>
  Layer.succeed(TokenManager, {
    exchangeCode: exchange,
    getAccessToken: () => Effect.die('not used'),
    invalidateAccessToken: () => Effect.void,
    removeTokens: () => Effect.die('not used'),
    storeTokens: () => Effect.die('not used'),
  });

const exchangeOk: TokenManagerShape['exchangeCode'] = () =>
  Effect.succeed({ profile: { email: 'nik@example.com' }, tokens });

/** Starts a sign-in and waits for the browser to be sent to Google. */
const start = async (
  exchange: TokenManagerShape['exchangeCode'] = exchangeOk,
  options: {
    readonly contacts?: boolean;
    readonly loginHint?: string;
    readonly tasks?: boolean;
  } = {},
) => {
  opened.length = 0;
  const outcome = Effect.runPromiseExit(
    runGoogleSignIn('client-id', options).pipe(Effect.provide(tokenManager(exchange))),
  );
  await vi.waitFor(() => expect(opened).toHaveLength(1));
  const auth = new URL(opened[0]!);
  const callback = (params: Record<string, string>) =>
    fetch(
      `${auth.searchParams.get('redirect_uri')}?${new URLSearchParams(params).toString()}`,
    ).then((response) => response.text());
  return { auth, callback, outcome, state: auth.searchParams.get('state')! };
};

/** What a sign-in failed with: the words for the user, and the log's. */
const failureOf = (exit: Exit.Exit<unknown, unknown>) => {
  const error = Exit.isFailure(exit)
    ? Option.getOrUndefined(Cause.findErrorOption(exit.cause))
    : undefined;
  if (!Schema.is(SignInFailedError)(error)) {
    throw new Error(`not a failed sign-in: ${JSON.stringify(exit)}`);
  }
  return { detail: error.detail, message: error.message };
};

afterEach(() => {
  refusal = undefined;
  cancelGoogleSignIn();
});

describe('runGoogleSignIn', () => {
  it('says "Signed in" only once the code exchange went through', async () => {
    const flow = await start();
    const page = await flow.callback({ code: 'the-code', state: flow.state });
    expect(page).toContain('Signed in');
    // The icon is on the page itself: nothing answers a second request.
    const icon = /src="data:image\/svg\+xml;base64,([^"]+)"/.exec(page)?.[1] ?? '';
    expect(Buffer.from(icon, 'base64').toString()).toContain('<svg');
    expect(Exit.isSuccess(await flow.outcome)).toBe(true);

    const failing = await start(() => Effect.fail(signInRefused('invalid_grant')));
    const failedPage = await failing.callback({ code: 'the-code', state: failing.state });
    expect(failedPage).not.toContain('Signed in');
    expect(failedPage).toContain('Sign-in failed');
    expect(failureOf(await failing.outcome).message).toBe(
      "Google didn't accept the sign-in (invalid_grant). Try again.",
    );
  });

  it('reads a refused consent as cancelled', async () => {
    const refused = await start();
    expect(await refused.callback({ error: 'access_denied', state: refused.state })).toContain(
      'Sign-in cancelled',
    );
    const refusedExit = await refused.outcome;
    expect(Exit.isFailure(refusedExit) && JSON.stringify(refusedExit.cause)).toContain(
      'SignInCancelledError',
    );
  });

  it('a request that is not Google’s answer leaves the sign-in waiting for it', async () => {
    const codes: Array<string> = [];
    const flow = await start((options) => {
      codes.push(options.code);
      return exchangeOk(options);
    });
    for (const forged of [
      { code: 'stolen', state: 'not-ours' },
      { error: 'access_denied', state: 'not-ours' },
      { code: 'stolen' },
    ]) {
      expect(await flow.callback(forged)).toContain('does not belong to the sign-in');
    }
    // A path that is no URL at all.
    const { port } = new URL(flow.auth.searchParams.get('redirect_uri')!);
    expect((await fetch(`http://127.0.0.1:${port}//`)).status).toBe(404);

    expect(await flow.callback({ code: 'the-code', state: flow.state })).toContain('Signed in');
    expect(Exit.isSuccess(await flow.outcome)).toBe(true);
    expect(codes).toEqual(['the-code']);
  });

  it("says what Google's page answered when it is no code", async () => {
    const refused = await start();
    // The page quotes what it was sent, as text.
    const page = await refused.callback({ error: '<b>server_error', state: refused.state });
    expect(page).toContain('Google returned &#60;b&#62;server_error.');
    expect(failureOf(await refused.outcome).message).toBe(
      "Google didn't accept the sign-in (<b>server_error). Try again.",
    );

    const empty = await start();
    await empty.callback({ state: empty.state });
    expect(failureOf(await empty.outcome).message).toBe(
      "Google's answer was incomplete. Try again.",
    );
  });

  it('gives up after five minutes and says so', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const flow = await start();
      await vi.advanceTimersByTimeAsync(5 * 60 * 1000);
      expect(failureOf(await flow.outcome).message).toBe('The sign-in took too long. Try again.');
    } finally {
      vi.useRealTimers();
    }
  });

  it('ends as cancelled on Cancel, without waiting for the browser', async () => {
    const flow = await start();
    cancelGoogleSignIn();
    const exit = await flow.outcome;
    expect(Exit.isFailure(exit) && JSON.stringify(exit.cause)).toContain('SignInCancelledError');
  });

  it('points at the default browser when none opens, and logs why, an Error or not', async () => {
    refusal = { reason: { code: 'no-browser' } };
    const object = failureOf(await (await start()).outcome);
    expect(object.message).toBe(
      "Maytide couldn't open your browser. Check your default browser in System Settings, then try again.",
    );
    expect(object.detail).toContain('no-browser');

    refusal = { reason: new Error('no application knows how to open it') };
    expect(failureOf(await (await start()).outcome).detail).toBe(
      'Error: no application knows how to open it',
    );
  });

  it('Cancel still works while the code exchange is pending', async () => {
    // Google's token endpoint is slow: the UI still offers Cancel, and the
    // account must not be added after it was pressed.
    let exchanging = false;
    const flow = await start(() =>
      Effect.suspend(() => {
        exchanging = true;
        return Effect.never;
      }),
    );
    const page = flow.callback({ code: 'the-code', state: flow.state });
    await vi.waitFor(() => expect(exchanging).toBe(true));
    cancelGoogleSignIn();
    const exit = await flow.outcome;
    expect(Exit.isFailure(exit) && JSON.stringify(exit.cause)).toContain('SignInCancelledError');
    expect(await page).toContain('Sign-in cancelled');
  });

  it('opens a reconnect on its account instead of the chooser', async () => {
    const reconnect = await start(exchangeOk, { loginHint: 'nik@example.com' });
    expect(reconnect.auth.searchParams.get('login_hint')).toBe('nik@example.com');
    expect(reconnect.auth.searchParams.get('prompt')).toBe('consent');
    cancelGoogleSignIn();
    await reconnect.outcome;

    const add = await start();
    expect(add.auth.searchParams.get('login_hint')).toBeNull();
    expect(add.auth.searchParams.get('prompt')).toBe('consent select_account');
  });

  it('asks for the tasks scope unless the setup unticked Google Tasks', async () => {
    const withTasks = await start();
    expect(withTasks.auth.searchParams.get('scope')).toContain(TASKS_SCOPE);
    cancelGoogleSignIn();
    await withTasks.outcome;

    const withoutTasks = await start(exchangeOk, { tasks: false });
    const scope = withoutTasks.auth.searchParams.get('scope') ?? '';
    expect(scope).not.toContain(TASKS_SCOPE);
    expect(scope.split(' ')).toContain('https://www.googleapis.com/auth/calendar');
  });

  it('asks for the contacts scopes unless the setup unticked Google Contacts', async () => {
    const withContacts = await start();
    expect(grantsContacts((withContacts.auth.searchParams.get('scope') ?? '').split(' '))).toBe(
      true,
    );
    cancelGoogleSignIn();
    await withContacts.outcome;

    const withoutContacts = await start(exchangeOk, { contacts: false });
    const scopes = (withoutContacts.auth.searchParams.get('scope') ?? '').split(' ');
    expect(scopes.filter((scope) => CONTACTS_SCOPES.includes(scope))).toEqual([]);
    expect(scopes).toContain(TASKS_SCOPE);
    expect(scopes).toContain('https://www.googleapis.com/auth/calendar');
  });
});
