import { SignInCancelledError } from '@calendar/core';
import { GOOGLE_SCOPES, grantsContacts, SignInFailedError, TASKS_SCOPE } from '@calendar/google';
import { Effect } from 'effect';
import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';

const prompt = vi.hoisted(() => vi.fn<() => Promise<unknown>>());
/** The scopes of every request made, oldest first. */
const asked = vi.hoisted((): Array<ReadonlyArray<string>> => []);
vi.mock('expo-auth-session', () => ({
  AuthRequest: class {
    constructor(config: { readonly scopes: ReadonlyArray<string> }) {
      asked.push(config.scopes);
    }
    readonly codeVerifier = 'verifier';
    readonly promptAsync = prompt;
  },
}));

const { signInWithGoogle } = await import('./googleAuth.ts');

const signIn = (options?: { readonly contacts?: boolean; readonly tasks?: boolean }) =>
  Effect.runPromise(signInWithGoogle('id.apps.googleusercontent.com', options));

const failure = () =>
  Effect.runPromise(Effect.flip(signInWithGoogle('id.apps.googleusercontent.com')));

beforeEach(() => {
  asked.length = 0;
  prompt.mockReset();
});

describe('signInWithGoogle', () => {
  it('hands on the code and its verifier', async () => {
    prompt.mockResolvedValue({ params: { code: 'the-code' }, type: 'success' });
    await expect(
      Effect.runPromise(signInWithGoogle('id.apps.googleusercontent.com')),
    ).resolves.toMatchObject({ code: 'the-code', codeVerifier: 'verifier' });
  });

  it('asks for everything, and leaves out what the setup unticked', async () => {
    prompt.mockResolvedValue({ params: { code: 'the-code' }, type: 'success' });
    await signIn();
    await signIn({ contacts: false });
    await signIn({ tasks: false });
    expect(asked[0]).toEqual(GOOGLE_SCOPES);
    expect(grantsContacts(asked[1] ?? [])).toBe(false);
    expect(asked[1]).toContain(TASKS_SCOPE);
    expect(grantsContacts(asked[2] ?? [])).toBe(true);
    expect(asked[2]).not.toContain(TASKS_SCOPE);
  });

  it.each([
    { type: 'cancel' },
    { type: 'dismiss' },
    { error: { code: 'access_denied' }, params: { error: 'access_denied' }, type: 'error' },
  ])('reads %j as cancelled', async (result) => {
    prompt.mockResolvedValue(result);
    expect(await failure()).toBeInstanceOf(SignInCancelledError);
  });

  it.each([
    [
      { error: { code: 'server_error' }, params: { error: 'server_error' }, type: 'error' },
      "Google didn't accept the sign-in (server_error). Try again.",
    ],
    [
      { error: { code: 'state_mismatch' }, params: {}, type: 'error' },
      "Google's answer belongs to another sign-in. Try again.",
    ],
    [{ type: 'locked' }, "The Google sign-in sheet didn't open. Try again."],
    [{ params: {}, type: 'success' }, "Google's answer was incomplete. Try again."],
  ])('says why %j failed', async (result, message) => {
    prompt.mockResolvedValue(result);
    const error = await failure();
    expect(error).toBeInstanceOf(SignInFailedError);
    expect(error.message).toBe(message);
  });

  it('keeps what a sheet that did not open said for the log', async () => {
    prompt.mockRejectedValue(new Error('no window'));
    expect(await failure()).toMatchObject({
      detail: 'Error: no window',
      message: "The Google sign-in sheet didn't open. Try again.",
    });
  });
});
