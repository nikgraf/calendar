import { useBackendMutations } from '@calendar/app-state';
import { useState } from 'react';
import { loadParakeet } from '../../../modules/maytide-speech/index.ts';
import { loadOpenModelRuntime } from '../../openModel.ts';
import { parakeet, useParakeetState } from '../../parakeetRuntime.ts';
import { ActionRow, Footer, NavRow, Section, SettingsPage, SwitchRow } from '../GroupedList.tsx';

/**
 * Advanced: the location cache, as on the Mac, then troubleshooting a
 * build — Diagnostics and PR Preview. The settings file has its own page
 * (SettingsFilePage). Model Spike is listed where the binary can run a
 * model of its own: both variants since llama.rn is linked in both, so a
 * TestFlight build measures too, as PR Preview loads a pull request there.
 * Speech Spike likewise where the binary has Parakeet (`maytide-speech`).
 * Read With Cohere is an experiment: another recogniser in Parakeet's
 * place, where the binary has it.
 */
export function AdvancedPage() {
  const { clearLocationCache } = useBackendMutations();
  const [cache, setCache] = useState<'busy' | 'cleared' | 'idle'>('idle');
  const speech = useParakeetState();

  const clearCache = async () => {
    setCache('busy');
    try {
      await clearLocationCache(undefined);
      setCache('cleared');
    } catch {
      setCache('idle');
    }
  };

  return (
    <SettingsPage testID="settings-page-advanced">
      <Section
        footer={
          <>
            <Footer>
              Event locations are looked up on this iPhone with Apple Maps and remembered so the
              editor map opens instantly. Remembered places refresh every two weeks.
            </Footer>
            {cache === 'cleared' ? (
              <Footer testID="location-cache-cleared">
                Cleared — places are looked up again the next time an event opens.
              </Footer>
            ) : null}
          </>
        }
        header="Locations"
        testID="locations-section"
      >
        <ActionRow
          disabled={cache === 'busy'}
          onPress={() => void clearCache()}
          testID="clear-location-cache"
          title="Clear Location Cache"
        />
      </Section>
      {parakeet().canChoose && speech.files.kind !== 'unsupported' ? (
        <Section
          footer="An experiment. Cohere Transcribe 2.0 Nano reads each dictated phrase in place of Parakeet. In our recordings it spelt more places right. It knows 14 languages, fewer than Parakeet, and is its own download, offered in Dictation."
          header="Speech Model"
          testID="speech-experiment-section"
        >
          <SwitchRow
            onValueChange={(next) => void parakeet().setRecogniser(next ? 'cohere' : 'parakeet')}
            switchTestID="read-with-cohere"
            title="Read With Cohere"
            value={speech.recogniser === 'cohere'}
          />
          <NavRow
            href="/settings/dictation"
            testID="speech-experiment-dictation"
            title="Dictation"
          />
        </Section>
      ) : null}
      <Section
        footer="PR Preview loads a pull request’s update into a TestFlight build."
        header="Troubleshooting"
      >
        <NavRow
          href="/settings/diagnostics"
          testID="settings-row-diagnostics"
          title="Diagnostics"
        />
        <NavRow href="/settings/pr-preview" testID="settings-row-pr-preview" title="PR Preview" />
        {loadOpenModelRuntime() ? (
          <NavRow
            href="/settings/model-spike"
            testID="settings-row-model-spike"
            title="Model Spike"
          />
        ) : null}
        {loadParakeet() ? (
          <NavRow
            href="/settings/speech-spike"
            testID="settings-row-speech-spike"
            title="Speech Spike"
          />
        ) : null}
      </Section>
    </SettingsPage>
  );
}
