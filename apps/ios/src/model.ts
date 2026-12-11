import {
  fixtureTextRecognizer,
  makeFixtureLanguageModel,
  type LanguageModel,
  type TextRecognizer,
} from '@calendar/ai';
import { iosTextRecognizer } from './textRecognizer.ts';

/**
 * The test doubles the e2e bundle swaps in, like the Google fixture:
 * `EXPO_PUBLIC_CALENDAR_MODEL=fixture` answers with the deterministic
 * model and text recognizer from @calendar/ai, so a flow can feed text in
 * the fixture grammar and assert the events. A JS-level fake, not a
 * bridge off switch: iOS has none of those on purpose.
 */
export const modelFixture = process.env['EXPO_PUBLIC_CALENDAR_MODEL'] === 'fixture';

/** The fixture model, in place of every model the Assistant asks (its own and a server); none outside e2e. */
export const fixtureModel: LanguageModel | undefined = modelFixture
  ? makeFixtureLanguageModel()
  : undefined;

/** Vision's text recognition, or the fixture's. */
export const textRecognizer: TextRecognizer = modelFixture
  ? fixtureTextRecognizer
  : iosTextRecognizer;
