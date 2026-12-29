import {
  errorMessage,
  useBackendMutations,
  useDeviceZone,
  useLessonTried,
  useSettingsEditor,
  useTimeZoneSettings,
} from '@calendar/app-state';
import {
  DEVICE_ONLY_SETTING_COPY,
  isDeviceZone,
  MAX_TIME_ZONES,
  withPrimary,
  withZoneAdded,
  withZoneRemoved,
  zoneCity,
  zoneSlug,
} from '@calendar/core';
import { useState } from 'react';
import { TimeZonePicker } from './TimeZonePicker.tsx';
import { firstClick } from './ui/firstClick.ts';
import { LocationIcon } from './ui/icons.tsx';
import { Button } from './ui/Button.tsx';

/**
 * The zones this device draws: the primary one is what the grid, "today"
 * and the editors use; the others annotate the hour gutter, tall event
 * blocks and the editor. The first row is the Mac's own zone, resolved
 * against the OS so it moves when the Mac travels; it is never removed.
 * Every change sends the whole struct through the core editors so
 * `primary` and `zones` never drift apart. A removed zone's row gives its
 * place to the next one: a double click on Remove takes one zone. A picked
 * zone's gives way to the Add button, which a double click must not press.
 */
export function TimeZonesSection() {
  const { setTimeZoneSettings } = useBackendMutations();
  const [settings, persist] = useSettingsEditor(
    'timeZoneSettings',
    useTimeZoneSettings(),
    setTimeZoneSettings,
  );
  const deviceZone = useDeviceZone();
  const [picking, setPicking] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const tried = useLessonTried();

  if (!settings) {
    return null;
  }
  const full = settings.zones.length >= MAX_TIME_ZONES;
  const save = (next: typeof settings) =>
    void persist(next).then(
      () => {
        tried();
        setNotice(null);
      },
      (error: unknown) => setNotice(errorMessage(error)),
    );

  return (
    <section className="rounded-popover bg-surface-subtle p-4" data-testid="time-zones">
      <p className="text-sm text-ink-secondary">
        The calendar is drawn in the primary zone; the others appear under each hour and on events.
        The first zone is this Mac&apos;s own and follows it when you travel.
      </p>
      <ul className="mt-3 flex flex-col gap-2">
        {settings.zones.map((zone) => {
          const primary = zone === settings.primary;
          const device = isDeviceZone(zone);
          const city = zoneCity(device ? deviceZone : zone);
          const name = device ? "this Mac's zone" : city;
          return (
            <li
              className="flex items-center gap-2 text-sm"
              data-primary={primary ? 'true' : undefined}
              data-testid={`time-zone-row-${device ? 'device' : zoneSlug(zone)}`}
              key={zone}
            >
              {device ? (
                <LocationIcon className="shrink-0 text-primary" size={14} />
              ) : (
                <span className="w-3.5 shrink-0" />
              )}
              {/* In the lesson's narrow panel the zone goes under its city, and is cut before a button is. */}
              <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2">
                <span className="max-w-full truncate font-medium" data-testid="time-zone-city">
                  {city}
                </span>
                <span className="max-w-full truncate text-xs text-ink-secondary">
                  {device ? 'Current time zone' : zone}
                </span>
              </span>
              {primary ? (
                <span className="rounded-full bg-fill px-2 py-0.5 text-xs text-ink-secondary">
                  Primary
                </span>
              ) : (
                <Button
                  aria-label={`Make ${name} primary`}
                  onClick={() => save(withPrimary(settings, zone))}
                  size="xs"
                >
                  Make primary
                </Button>
              )}
              {device ? null : (
                <Button
                  aria-label={`Remove ${city}`}
                  onClick={firstClick(() => save(withZoneRemoved(settings, zone)))}
                  size="xs"
                  variant="danger"
                >
                  Remove
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      {picking ? (
        <TimeZonePicker
          exclude={settings.zones}
          onCancel={() => setPicking(false)}
          onPick={(zone) => {
            setPicking(false);
            save(withZoneAdded(settings, zone));
          }}
        />
      ) : (
        <Button
          aria-label="Add time zone"
          className="mt-3"
          disabled={full}
          onClick={firstClick(() => setPicking(true))}
          title={full ? `Up to ${MAX_TIME_ZONES} time zones.` : undefined}
        >
          Add time zone…
        </Button>
      )}
      {notice ? (
        <p className="mt-3 text-sm text-warning" data-testid="time-zones-notice" role="status">
          {notice}
        </p>
      ) : null}
      <p className="mt-3 text-xs text-ink-secondary" data-testid="time-zones-device-only">
        {DEVICE_ONLY_SETTING_COPY}
      </p>
    </section>
  );
}
