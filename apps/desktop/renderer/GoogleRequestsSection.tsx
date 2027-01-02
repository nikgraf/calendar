import { useBackendMutations, useLoaded } from '@calendar/app-state';
import { googleRequestCells, googleRequestDayLabel, googleRequestsCopy } from '@calendar/core';
import { Button } from './ui/Button.tsx';

/**
 * Settings › Advanced › Google Requests: how many requests from this Mac
 * Google answered on each of its last days, by API. Installs in the same
 * Google Cloud project share request limits, and this is what one install
 * takes of them. Read when the window opens and on Refresh: the pane stays
 * mounted, and a count changes with every answer.
 */
export function GoogleRequestsSection() {
  const { getGoogleRequestCounts } = useBackendMutations();
  const { error, reload, value: days } = useLoaded(() => getGoogleRequestCounts(undefined));

  return (
    <section className="rounded-popover bg-surface-subtle p-4" data-testid="google-requests">
      <h2 className="font-medium">Google Requests</h2>
      <p className="mt-1 text-sm text-ink-secondary">{googleRequestsCopy('Mac')}</p>
      {days ? (
        <table className="mt-3 w-full text-left text-sm tabular-nums">
          <thead>
            <tr className="text-xs text-ink-secondary">
              <th className="pb-1 font-medium" scope="col">
                Day
              </th>
              <th className="pb-1 text-right font-medium" scope="col">
                Calendar
              </th>
              <th className="pb-1 text-right font-medium" scope="col">
                Tasks
              </th>
              <th className="pb-1 text-right font-medium" scope="col">
                Contacts
              </th>
            </tr>
          </thead>
          <tbody>
            {days.map((day, index) => {
              const [calendar, tasks, contacts] = googleRequestCells(day);
              return (
                <tr data-testid="google-requests-day" key={day.day}>
                  <th className="py-0.5 font-normal" scope="row">
                    {googleRequestDayLabel(day.day, index === 0)}
                  </th>
                  <td className="py-0.5 text-right" data-testid="google-requests-calendar">
                    {calendar}
                  </td>
                  <td className="py-0.5 text-right" data-testid="google-requests-tasks">
                    {tasks}
                  </td>
                  <td className="py-0.5 text-right" data-testid="google-requests-contacts">
                    {contacts}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : null}
      {error ? (
        <p className="mt-2 text-xs text-danger" data-testid="google-requests-error">
          {error}
        </p>
      ) : null}
      <Button className="mt-3" data-testid="google-requests-refresh" onClick={() => void reload()}>
        Refresh
      </Button>
    </section>
  );
}
