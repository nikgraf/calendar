import {
  SPEECH_MODEL_LANGUAGES,
  SPEECH_MODELS,
  sizeLabel,
  speechModelBytes,
  speechModelCredit,
  speechModelLanguages,
  speechModelName,
} from '@calendar/ai';
import { parakeet, useParakeetState } from '../../parakeetRuntime.ts';
import { CheckRow, Section, SettingsPage } from '../GroupedList.tsx';
import { languageLabel } from './DictationLanguagePage.tsx';

/**
 * Settings › Dictation › Model: which recogniser reads each phrase again,
 * Cohere or Parakeet, each with the languages it knows. Cohere is the one
 * offered, and Parakeet where it knows the language dictation listens in
 * and Cohere does not; a pick here stays. Each is its own download, offered on the
 * page above.
 */
export function SpeechModelPage() {
  const { recogniser } = useParakeetState();
  return (
    <SettingsPage testID="settings-page-speech-model">
      {SPEECH_MODELS.map((model, index) => (
        <Section
          footer={`${speechModelLanguages(model, languageLabel)}. ${speechModelCredit(model)}`}
          header={index === 0 ? 'Reads Each Phrase Again' : undefined}
          key={model}
        >
          <CheckRow
            checked={recogniser === model}
            onPress={() => void parakeet().setRecogniser(model)}
            subtitle={`${String(SPEECH_MODEL_LANGUAGES[model].length)} languages · ${sizeLabel(speechModelBytes(model))}`}
            testID={`speech-model-${model}${recogniser === model ? '-on' : ''}`}
            title={speechModelName(model)}
          />
        </Section>
      ))}
      <Section footer="In our recordings Cohere spelt more places right. Parakeet knows more of Europe’s languages. Each is its own download, and a phrase in a language the model does not know keeps Apple’s words." />
    </SettingsPage>
  );
}
