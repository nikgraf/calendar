import {
  AUTOMATIC,
  OFF,
  parakeetCopy,
  secondLanguageNow,
  sizeLabel,
  speechModelCredit,
  speechModelGap,
  speechModelName,
} from '@calendar/ai';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { Alert, AppState } from 'react-native';
import { type MicrophoneMode, loadSpeechModule } from '../../../modules/maytide-speech/index.ts';
import { parakeet, useParakeetState } from '../../parakeetRuntime.ts';
import { voiceProcessing } from '../../voiceProcessing.ts';
import {
  ActionRow,
  Footer,
  NavRow,
  Row,
  Section,
  SettingsPage,
  SwitchRow,
} from '../GroupedList.tsx';
import {
  languageLabel,
  useDictationLocale,
  useSecondLanguage,
  useSpeechLanguages,
} from './DictationLanguagePage.tsx';

const MODE_LABELS: Record<MicrophoneMode, string> = {
  standard: 'Standard',
  voiceIsolation: 'Voice Isolation',
  wideSpectrum: 'Wide Spectrum',
};

/**
 * The Mic Mode picked for the app, read again whenever the app comes back:
 * it is chosen in Control Center, so a change arrives with no event.
 */
const useMicrophoneMode = (): MicrophoneMode | undefined => {
  const native = loadSpeechModule();
  const [mode, setMode] = useState(() => native?.microphoneMode?.());
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        setMode(loadSpeechModule()?.microphoneMode?.());
      }
    });
    return () => subscription.remove();
  }, []);
  return mode;
};

/**
 * What Second Language shows: Off, the language it comes to, None; and
 * nothing while that is not known yet (`known`: the language listened
 * in, and for Automatic the second it comes to).
 */
const secondValue = (
  chosen: string,
  second: string | undefined,
  known: boolean,
): string | undefined => {
  if (chosen === OFF) {
    return 'Off';
  }
  if (!known) {
    return undefined;
  }
  return second === undefined ? 'None' : languageLabel(second);
};

/** Asks before the files go (`bytes` of them): getting them back is the download again. */
const confirmDelete = (bytes: number) => {
  Alert.alert(
    'Delete the Speech Model?',
    `Its ${sizeLabel(bytes)} leave this iPhone. Dictation uses Apple’s words as they are until you download it again.`,
    [
      { style: 'cancel', text: 'Cancel' },
      { onPress: () => void parakeet().remove(), style: 'destructive', text: 'Delete' },
    ],
  );
};

/**
 * The speech model: the switch (on from the start), named after the
 * recogniser that reads; which one that is (Model, where the build has
 * both); where its files stand, and the one action that state offers
 * (download, mobile data, try again), with Delete once it is here. Nothing
 * while this build has none. `locale`: the language dictation listens in,
 * said when the recogniser does not know it; nothing is said of it while
 * it is Automatic and that is not known yet.
 */
function ParakeetSection({ locale }: { locale: string | undefined }) {
  const { files, on, recogniser } = useParakeetState();
  if (files.kind === 'unsupported') {
    return null;
  }
  const gap = locale === undefined ? undefined : speechModelGap(recogniser, locale, languageLabel);
  const copy = parakeetCopy(files, {
    device: 'iPhone',
    network: parakeet().network(),
    recogniser,
  });
  const act = () => {
    const store = parakeet();
    switch (copy.action?.kind) {
      case 'download':
        void store.download('wifi');
        return;
      case 'mobile':
        void store.allowMobileData();
        return;
      case 'retry':
        void store.retry();
        return;
      case undefined:
        return;
    }
  };
  return (
    <Section
      footer={
        <>
          <Footer testID="parakeet-status">{copy.line}</Footer>
          {gap === undefined ? null : <Footer testID="speech-model-gap">{gap}</Footer>}
          <Footer>
            The speech model listens to each phrase again on this iPhone and spells the people and
            places from your calendar and contacts. Off, or until it is downloaded, Apple’s words go
            as they are. {speechModelCredit(recogniser)}
          </Footer>
        </>
      }
      header="Speech Model"
    >
      <SwitchRow
        onValueChange={(next) => void parakeet().setOn(next)}
        switchTestID="read-with-parakeet"
        title={`Read With ${speechModelName(recogniser)}`}
        value={on}
      />
      {parakeet().canChoose ? (
        <NavRow
          href="/settings/speech-model"
          testID="dictation-speech-model"
          title="Model"
          value={speechModelName(recogniser)}
          valueTestID="dictation-speech-model-value"
        />
      ) : null}
      {copy.action === undefined ? null : (
        <ActionRow onPress={act} testID="parakeet-action" title={copy.action.label} />
      )}
      {files.kind === 'ready' ? (
        <ActionRow
          onPress={() => confirmDelete(files.bytes)}
          testID="parakeet-delete"
          title="Delete Speech Model"
          tone="destructive"
        />
      ) : null}
      <NavRow
        href="/settings/assistant"
        testID="dictation-how-assistant-works"
        title="How the Assistant Works"
      />
    </Section>
  );
}

/**
 * Dictation: how the microphone records (voice processing, on by default,
 * and iOS's Mic Mode on top of it, shown but chosen in Control Center while
 * dictating, where iOS offers it), and the two languages: the one it
 * listens in and the second a phrase is read in for places, each
 * Automatic until picked (`DictationLanguagePage`). A binary built before
 * the module could list its languages shows the language only.
 */
export function DictationPage() {
  const reduceNoise = useSyncExternalStore(voiceProcessing.subscribe, voiceProcessing.get);
  const mode = useMicrophoneMode();
  const native = loadSpeechModule();
  const locale = useDictationLocale();
  const chosenSecond = useSecondLanguage();
  const languages = useSpeechLanguages(locale);
  const second =
    locale === undefined
      ? undefined
      : secondLanguageNow(chosenSecond, languages?.automatic, locale);
  const secondKnown =
    locale !== undefined && (chosenSecond !== AUTOMATIC || languages?.settled === true);
  // Automatic's language is known a moment after the page opens.
  const language = locale === undefined ? undefined : languageLabel(locale);

  return (
    <SettingsPage testID="settings-page-dictation">
      <Section
        footer={
          <>
            <Footer>Filters out background noise and echo while you dictate.</Footer>
            {reduceNoise && mode !== undefined ? (
              <Footer>
                Voice Isolation also keeps out other voices, such as someone talking next to you. To
                choose it, open Control Center while you dictate and tap Mic Mode.
              </Footer>
            ) : null}
          </>
        }
      >
        <SwitchRow
          onValueChange={voiceProcessing.set}
          switchTestID="reduce-background-noise"
          title="Reduce Background Noise"
          value={reduceNoise}
        />
        {/* Mic Mode applies only to audio recorded through voice processing. */}
        {reduceNoise && mode !== undefined ? (
          <Row
            testID="dictation-mic-mode"
            title="Mic Mode"
            value={MODE_LABELS[mode]}
            valueTestID="dictation-mic-mode-value"
          />
        ) : null}
      </Section>
      {native?.languages === undefined ? (
        <Section footer="Dictation listens in this iPhone’s language. Change it in the Settings app, under General › Language & Region.">
          <Row testID="dictation-language" title="Language" value={language} />
        </Section>
      ) : (
        <Section footer="Dictation listens in the language. Each phrase is read in the second language too, so a place said that language’s way is found, such as a German place in an English sentence.">
          <NavRow
            href="/settings/dictation-language"
            testID="dictation-language"
            title="Language"
            value={language}
            valueTestID="dictation-language-value"
          />
          <NavRow
            href="/settings/dictation-second-language"
            testID="dictation-second-language"
            title="Second Language"
            value={secondValue(chosenSecond, second, secondKnown)}
            valueTestID="dictation-second-language-value"
          />
        </Section>
      )}
      <ParakeetSection locale={locale} />
    </SettingsPage>
  );
}
