import { useBackendMutations, useLoaded } from '@calendar/app-state';
import { googleRequestDayLabel, googleRequestLine, googleRequestsCopy } from '@calendar/core';
import { ActionRow, Footer, Row, Section } from '../GroupedList.tsx';

/**
 * Diagnostics › Google Requests: how many requests from this iPhone
 * Google answered on each of its last days, by API. Every install shares
 * one Google Cloud project's request limits, and this is what one install
 * takes of them. Read as the page opens; a read that failed says so, with
 * Try Again under it.
 */
export function GoogleRequestsSection() {
  const { getGoogleRequestCounts } = useBackendMutations();
  const { error, reload, value: days } = useLoaded(() => getGoogleRequestCounts(undefined));

  return (
    <Section
      footer={
        <>
          {error ? (
            <Footer selectable testID="google-requests-error" tone="danger">
              {error}
            </Footer>
          ) : null}
          <Footer>{googleRequestsCopy('iPhone')}</Footer>
        </>
      }
      header="Google Requests"
      testID="google-requests"
    >
      {(days ?? []).map((day, index) => (
        <Row
          key={day.day}
          subtitle={googleRequestLine(day)}
          subtitleTestID={index === 0 ? 'google-requests-today' : undefined}
          title={googleRequestDayLabel(day.day, index === 0)}
        />
      ))}
      {error ? (
        <ActionRow onPress={() => void reload()} testID="google-requests-retry" title="Try Again" />
      ) : null}
    </Section>
  );
}
