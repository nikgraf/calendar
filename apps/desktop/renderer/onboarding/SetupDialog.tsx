import {
  appleCalendarStatusCopy,
  contactsStatusCopy,
  googleAsksCopy,
  remindersStatusCopy,
  useAccounts,
  useAction,
  useBackendMutations,
  useLoaded,
  useSetupNeeded,
  useUpdateOnboarding,
  errorMessage,
} from '@calendar/app-state';
import {
  describeImportSummary,
  isAppleCalendarAccount,
  isAppleRemindersAccount,
  isSignInCancelled,
  type SetupOutcome,
} from '@calendar/core';
import { Fragment, type ReactNode, useEffect, useReducer, useRef, useState } from 'react';
import logo from '../../../../brand/icons/maytide.svg?url';
import { Dialog } from '../Dialog.tsx';
import { ReadCodePanel } from '../settingsCode/ReadCodePanel.tsx';
import { type PendingImport, pickSettingsFile } from '../settingsTransfer.ts';
import { Button } from '../ui/Button.tsx';
import { CalendarIcon, ChevronRightIcon, CloudUpIcon } from '../ui/icons.tsx';
import { COPY_STEP_START, copyStepReducer } from './copyStep.ts';
import { useOnboardingEnabled } from './enabled.ts';
import { onSetupRequested } from './setupRequests.ts';

const SETTINGS_PATH = 'System Settings › Privacy & Security';

/** What "What do you use?" offers; Google Calendar, Tasks and Contacts share a sign-in. */
interface Sources {
  readonly appleCalendar: boolean;
  readonly googleCalendar: boolean;
  readonly googleContacts: boolean;
  readonly googleTasks: boolean;
  readonly reminders: boolean;
}

const DEFAULT_SOURCES: Sources = {
  appleCalendar: true,
  googleCalendar: true,
  googleContacts: true,
  googleTasks: true,
  reminders: false,
};

/** Whether the ticks lead through a Google sign-in. Contacts alone do not: they ride on one. */
const signsInToGoogle = (sources: Sources): boolean =>
  sources.googleCalendar || sources.googleTasks;

type Step = 'appleCalendar' | 'copied' | 'copy' | 'google' | 'reminders' | 'sources' | 'welcome';

/** The steps after "What do you use?", one per ticked source. */
const stepsFor = (sources: Sources): ReadonlyArray<Step> => [
  'sources',
  ...(signsInToGoogle(sources) ? ['google' as const] : []),
  ...(sources.appleCalendar ? ['appleCalendar' as const] : []),
  ...(sources.reminders ? ['reminders' as const] : []),
];

/** Statuses macOS will not ask about again: the step says where to allow, and can move on. */
const BLOCKED = ['denied', 'restricted', 'unavailable', 'writeOnly'];
/** The blocked ones nobody can change in System Settings: asking again is no use. */
const FINAL = ['restricted', 'unavailable'];

const readCalendarStatus = () => window.calendarBridge.appleCalendarStatus();
const readRemindersStatus = () => window.calendarBridge.remindersStatus();
const readContactsStatus = () => window.calendarBridge.contactsStatus();

/**
 * The first run on the Mac: the iPhone's screens as one dialog over the
 * calendar — Welcome, "What do you use?", one step per ticked source,
 * and the copy door (a settings file for now). It opens on its own when
 * the window's first read finds nothing connected and the setup never
 * ran, or on request from the sidebar card's "Add your accounts" row;
 * Skip, Escape and the scrim leave it as skipped, the last step as done.
 * Mounted once, in the calendar window's root, beside the agent approval
 * dialog.
 */
export function SetupDialog() {
  const enabled = useOnboardingEnabled();
  const due = useSetupNeeded();
  const update = useUpdateOnboarding();
  // Where the dialog is open on, or null: once open it stays until it is
  // finished, though "nothing connected" stops being true as soon as the
  // Google step signs the first account in.
  const [open, setOpen] = useState<Step | null>(null);
  // Whether it opens on its own is decided once per window, from the
  // first read: a Skip is not met again, and the last account removed
  // later (in the Settings window) does not open it mid-session.
  const [decided, setDecided] = useState(false);
  // Opened on its own and still on Welcome, untouched. If accounts arrive
  // some other way meanwhile — the watched settings file is imported a
  // beat after launch, possibly after the first read — there is nothing
  // left to set up: it closes again, recording nothing.
  const [untouched, setUntouched] = useState(false);
  // Render-phase state adjustments (the React "derive from props" pattern).
  if (enabled === true && due !== null && !decided) {
    setDecided(true);
    if (due) {
      setOpen('welcome');
      setUntouched(true);
    }
  }
  if (untouched && due === false) {
    setUntouched(false);
    setOpen(null);
  }
  useEffect(
    () =>
      onSetupRequested(() => {
        setUntouched(false);
        setOpen('sources');
      }),
    [],
  );
  if (open === null) {
    return null;
  }
  const finish = (outcome: SetupOutcome) => {
    setUntouched(false);
    setOpen(null);
    void update({ setup: outcome });
  };
  return (
    <SetupPanel
      initialStep={open}
      key={open}
      onFinish={finish}
      onStepChange={() => setUntouched(false)}
    />
  );
}

function SetupPanel({
  initialStep,
  onFinish,
  onStepChange,
}: {
  initialStep: Step;
  onFinish: (outcome: SetupOutcome) => void;
  /** Any step taken: the dialog is no longer an untouched Welcome. */
  onStepChange: () => void;
}) {
  const [step, showStep] = useState<Step>(initialStep);
  const setStep = (to: Step) => {
    onStepChange();
    showStep(to);
  };
  const [sources, setSources] = useState<Sources>(DEFAULT_SOURCES);
  const [imported, setImported] = useState<PendingImport | null>(null);
  const steps = stepsFor(sources);
  // Ended once: an answer that comes in after Skip (macOS granting access
  // while the ask was still on screen) neither moves on nor turns the
  // skip into done.
  const ended = useRef(false);
  const end = (outcome: SetupOutcome) => {
    if (!ended.current) {
      ended.current = true;
      onFinish(outcome);
    }
  };
  const skip = () => end('skipped');
  const next = (from: Step) => {
    if (ended.current) {
      return;
    }
    const following = steps[steps.indexOf(from) + 1];
    if (following === undefined) {
      end('done');
    } else {
      setStep(following);
    }
  };
  const position = (of: Step) => ({ index: steps.indexOf(of), total: steps.length });

  return (
    <Dialog
      label="Set up Maytide"
      onClose={skip}
      panelClassName="w-[560px] max-h-[85vh] overflow-y-auto rounded-2xl bg-surface p-6 shadow-xl"
      zIndex={40}
    >
      <div data-step={step} data-testid="setup-dialog">
        {step === 'welcome' ? (
          <Welcome
            onCopy={() => setStep('copy')}
            onSkip={skip}
            onStart={() => setStep('sources')}
          />
        ) : step === 'sources' ? (
          <StepFrame
            actions={
              <Button
                data-testid="setup-continue"
                onClick={() => next('sources')}
                variant="primary"
              >
                Continue
              </Button>
            }
            lead="Tick what Maytide should show. One short step for each, then your calendar."
            onSkip={skip}
            step={position('sources')}
            title="What do you use?"
          >
            <SourcesStep onChange={setSources} sources={sources} />
          </StepFrame>
        ) : step === 'google' ? (
          <StepFrame
            actions={
              <Button data-testid="setup-continue" onClick={() => next('google')} variant="primary">
                Continue
              </Button>
            }
            lead="Sign in to each Google account you use. They all show in one calendar."
            onSkip={skip}
            step={position('google')}
            title="Google"
          >
            <GoogleStep contacts={sources.googleContacts} tasks={sources.googleTasks} />
          </StepFrame>
        ) : step === 'appleCalendar' ? (
          // Keyed: the two Apple steps are separate asks, and a refusal
          // on one must not carry over to the other.
          <AppleStep
            key="calendar"
            onNext={() => next('appleCalendar')}
            onSkip={skip}
            provider="calendar"
            step={position('appleCalendar')}
          />
        ) : step === 'reminders' ? (
          <AppleStep
            key="reminders"
            onNext={() => next('reminders')}
            onSkip={skip}
            provider="reminders"
            step={position('reminders')}
          />
        ) : step === 'copy' ? (
          <CopyStep
            onByHand={() => setStep('sources')}
            onImported={(pending) => {
              setImported(pending);
              setStep('copied');
            }}
            onSkip={skip}
          />
        ) : (
          <CopiedStep imported={imported} onFinish={() => end('done')} />
        )}
      </div>
    </Dialog>
  );
}

/** A step's shell: the dots and Skip along the top, the title and lead, the content, the actions. */
function StepFrame({
  actions,
  children,
  lead,
  onSkip,
  step,
  title,
}: {
  actions: ReactNode;
  children: ReactNode;
  lead: string;
  onSkip?: (() => void) | undefined;
  step?: { readonly index: number; readonly total: number } | undefined;
  title: string;
}) {
  return (
    <div className="flex flex-col gap-4">
      <div className="flex h-6 items-center justify-between">
        {step ? (
          <div
            aria-label={`Step ${String(step.index + 1)} of ${String(step.total)}`}
            className="flex items-center gap-1.5"
            role="img"
          >
            {Array.from({ length: step.total }, (_, index) => (
              <span
                className={`h-1.5 rounded-full ${
                  index === step.index ? 'w-6 bg-primary' : 'w-1.5 bg-hairline-strong'
                }`}
                key={index}
              />
            ))}
          </div>
        ) : (
          <span />
        )}
        {onSkip ? (
          <Button data-testid="setup-skip" onClick={onSkip} size="sm">
            Skip
          </Button>
        ) : null}
      </div>
      <div>
        <h2 className="text-xl font-semibold tracking-tight">{title}</h2>
        <p className="mt-1 text-sm text-ink-secondary">{lead}</p>
      </div>
      {children}
      <div className="flex justify-end gap-2 pt-1">{actions}</div>
    </div>
  );
}

function Welcome({
  onCopy,
  onSkip,
  onStart,
}: {
  onCopy: () => void;
  onSkip: () => void;
  onStart: () => void;
}) {
  return (
    <div className="flex flex-col gap-5" data-testid="setup-welcome">
      <div className="flex h-6 items-center justify-end">
        <Button data-testid="setup-skip" onClick={onSkip} size="sm">
          Skip
        </Button>
      </div>
      <div className="flex flex-col gap-2">
        {/* Pulled left by the icon's own margin, so its paper lines up with the title. */}
        <img
          alt=""
          className="mb-1 -ml-1 size-14"
          data-testid="setup-logo"
          draggable={false}
          src={logo}
        />
        <h2 className="text-2xl font-semibold tracking-tight">Welcome to Maytide</h2>
        <p className="text-sm text-ink-secondary">
          Your Google calendars, Apple Calendar and Reminders, side by side. Everything stays on
          this Mac — there is no Maytide server.
        </p>
      </div>
      <div className="flex flex-col gap-2">
        <button
          // The dialog's first focus: the way forward, not Skip.
          autoFocus
          className="flex items-center gap-3 rounded-xl bg-primary px-4 py-3 text-left text-on-primary hover:bg-primary-hover"
          data-testid="setup-start"
          onClick={onStart}
          type="button"
        >
          <CalendarIcon size={22} />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="font-medium">Set up</span>
            <span className="text-sm opacity-80">
              Pick what you use, connect it, done in a minute
            </span>
          </span>
          <ChevronRightIcon size={16} />
        </button>
        <button
          className="flex items-center gap-3 rounded-xl bg-fill px-4 py-3 text-left hover:bg-hairline"
          data-testid="setup-copy"
          onClick={onCopy}
          type="button"
        >
          <CloudUpIcon size={22} />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="font-medium">Copy from your iPhone</span>
            <span className="text-sm text-ink-secondary">
              Already using Maytide there? Read its code and skip the setup
            </span>
          </span>
          <ChevronRightIcon className="text-ink-secondary" size={16} />
        </button>
      </div>
      <p className="text-center text-xs text-ink-secondary">
        Skip goes straight to the calendar. Everything here can be done later from Getting started.
      </p>
    </div>
  );
}

const SOURCE_ROWS: ReadonlyArray<{
  readonly key: keyof Sources;
  readonly subtitle: string;
  readonly title: string;
}> = [
  {
    key: 'googleCalendar',
    subtitle: 'Events from every Google account, in one calendar',
    title: 'Google Calendar',
  },
  {
    key: 'googleTasks',
    subtitle: 'Same sign-in as Google Calendar, one more permission',
    title: 'Google Tasks',
  },
  {
    key: 'googleContacts',
    subtitle: 'Same sign-in again, for guest suggestions and birthdays',
    title: 'Google Contacts',
  },
  {
    key: 'appleCalendar',
    subtitle: 'The Calendar app’s calendars: iCloud, Exchange, subscriptions',
    title: 'Apple Calendar',
  },
  { key: 'reminders', subtitle: 'Your lists as tasks, both ways', title: 'Apple Reminders' },
];

function SourcesStep({
  onChange,
  sources,
}: {
  onChange: (sources: Sources) => void;
  sources: Sources;
}) {
  return (
    <>
      <div className="flex flex-col divide-y divide-hairline rounded-xl bg-surface-subtle">
        {SOURCE_ROWS.map((row) => {
          // Contacts come with a Google sign-in: no sign-in, nothing to tick.
          const offered = row.key !== 'googleContacts' || signsInToGoogle(sources);
          return (
            <label
              className={`flex items-center gap-3 px-4 py-3 ${offered ? 'cursor-pointer' : 'opacity-50'}`}
              key={row.key}
            >
              <input
                checked={offered && sources[row.key]}
                data-testid={`setup-source-${row.key}`}
                disabled={!offered}
                onChange={(change) => onChange({ ...sources, [row.key]: change.target.checked })}
                type="checkbox"
              />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="text-sm font-medium">{row.title}</span>
                <span className="text-xs text-ink-secondary">{row.subtitle}</span>
              </span>
            </label>
          );
        })}
      </div>
      <p className="text-xs text-ink-secondary">
        Nothing ticked? Continue goes straight to the calendar; Getting started in the sidebar
        brings you back here.
      </p>
    </>
  );
}

/** The Google step: the accounts signed in so far, "Add another account", the waiting row. */
function GoogleStep({ contacts, tasks }: { contacts: boolean; tasks: boolean }) {
  const accounts = useAccounts();
  const google = accounts.filter((account) => account.provider === 'google');
  const mutations = useBackendMutations();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const addAccount = async () => {
    setBusy(true);
    setError(null);
    try {
      await mutations.addAccount({ contacts, tasks });
    } catch (error) {
      // Cancelled in the browser or here: nothing went wrong.
      if (!isSignInCancelled(error)) {
        setError(errorMessage(error));
      }
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <ul className="flex flex-col gap-1.5 text-sm">
        <Point>Every account in one calendar</Point>
        {tasks ? <Point>Tasks beside your events, with due dates</Point> : null}
        {contacts ? <Point>Invite people by name, and see their birthdays</Point> : null}
      </ul>
      <div className="flex flex-col divide-y divide-hairline rounded-xl bg-surface-subtle">
        {google.map((account) => (
          <div
            className="flex items-center gap-3 px-4 py-2.5"
            data-testid={`setup-account-${account.id}`}
            key={account.id}
          >
            <span className="flex size-7 items-center justify-center rounded-full bg-event-blue text-xs font-semibold text-on-event-blue">
              {(account.displayName ?? account.email).charAt(0).toUpperCase()}
            </span>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-sm font-medium">{account.email}</span>
              <span className="text-xs text-ink-secondary">
                {googleAsksCopy({ contacts: account.contactsEnabled, tasks: account.tasksEnabled })}
              </span>
            </span>
            <span className="text-xs text-ink-secondary">Signed in</span>
          </div>
        ))}
        <div className="flex items-center justify-between gap-3 px-4 py-2.5">
          {busy ? (
            <>
              <span className="text-sm text-ink-secondary" data-testid="setup-google-waiting">
                Waiting for Google in your browser…
              </span>
              <Button
                data-testid="setup-cancel-google"
                onClick={() => void window.calendarBridge.authCancel()}
                size="sm"
              >
                Cancel
              </Button>
            </>
          ) : (
            <Button data-testid="setup-add-google" onClick={() => void addAccount()} size="sm">
              {google.length > 0 ? 'Add another account…' : 'Add a Google account…'}
            </Button>
          )}
        </div>
      </div>
      {error ? (
        <p
          className="rounded-control bg-fill p-3 text-sm whitespace-pre-wrap text-danger select-text"
          data-testid="setup-google-error"
        >
          {error}
        </p>
      ) : null}
      <p className="text-xs text-ink-secondary">
        “Add another account” opens your browser. Google asks for{' '}
        {googleAsksCopy({ contacts, tasks })}. Nothing leaves this Mac except to Google.
      </p>
    </>
  );
}

function Point({ children }: { children: string }) {
  return (
    <li className="flex items-start gap-2.5">
      <span className="mt-2 size-1.5 shrink-0 rounded-full bg-primary" />
      <span>{children}</span>
    </li>
  );
}

/**
 * The Apple Calendar and Reminders steps, one shape: a preview of what
 * arrives, three points, the note about the one-time prompt, the ask. A
 * grant moves on by itself; "Not now" moves on without one; a refusal says
 * where to allow it and can be tried again from there, since only an ask
 * connects the account; a Mac without the bridge says so and leaves
 * Continue; an ask that failed says why and can be made again.
 */
function AppleStep({
  onNext,
  onSkip,
  provider,
  step,
}: {
  onNext: () => void;
  onSkip: () => void;
  provider: 'calendar' | 'reminders';
  step: { readonly index: number; readonly total: number };
}) {
  // Read as the step opens, and after an ask that brought no access. A
  // change in System Settings is not noticed here: "Try again" finds it.
  const {
    error,
    reload,
    value: status,
  } = useLoaded(provider === 'calendar' ? readCalendarStatus : readRemindersStatus);
  const { connectAppleCalendar, connectReminders } = useBackendMutations();
  // Done with whether macOS granted it.
  const ask = useAction<boolean>();
  const refused = ask.state.kind === 'done' && !ask.state.value;
  const name = provider === 'calendar' ? 'Calendar' : 'Reminders';
  const blocked = refused || (status !== null && BLOCKED.includes(status));
  const connect = () =>
    ask.run(async () => {
      let granted = false;
      try {
        ({ granted } = await (provider === 'calendar' ? connectAppleCalendar : connectReminders)(
          undefined,
        ));
      } finally {
        // The note says what the permission is now, after a refusal and
        // after an ask that failed.
        if (!granted) {
          await reload();
        }
      }
      if (granted) {
        onNext();
      }
      return granted;
    });
  const permission =
    status === null
      ? ''
      : provider === 'calendar'
        ? appleCalendarStatusCopy(status, SETTINGS_PATH)
        : remindersStatusCopy(status, SETTINGS_PATH);
  // What failed last comes first: a read that failed keeps the status from
  // before it, which may not be true any more. A failed ask says why, with
  // the refusal it met, if any.
  const note =
    error ??
    (status === null
      ? ''
      : blocked
        ? `${ask.error === null ? '' : `${ask.error}\n`}${name}: ${permission}`
        : (ask.error ??
          'macOS asks once. Change your mind any time in Maytide’s Settings › Accounts.'));
  const preview =
    provider === 'calendar'
      ? [
          { detail: 'iCloud', tint: 'bg-event-blue-edge', title: 'Home' },
          { detail: 'Exchange', tint: 'bg-event-mint-edge', title: 'Work' },
          { detail: 'Subscribed', tint: 'bg-event-blush-edge', title: 'Holidays' },
        ]
      : [
          { detail: 'Tomorrow', tint: 'bg-event-blue-edge', title: 'Olive oil' },
          { detail: '', tint: 'bg-event-blue-edge', title: 'Call the dentist' },
          { detail: 'Fri', tint: 'bg-event-blue-edge', title: 'Return the library books' },
        ];
  return (
    <StepFrame
      actions={
        // Keyed: the button pressed is off while macOS is asked, which drops its
        // focus. Once it is gone, FocusTrap takes the focus back into the dialog.
        <Fragment key={ask.busy ? 'asking' : blocked ? 'blocked' : 'open'}>
          {blocked ? (
            <>
              {status !== null && FINAL.includes(status) ? null : (
                <Button
                  data-testid={`setup-allow-${provider}`}
                  disabled={ask.busy}
                  onClick={() => void connect()}
                >
                  {ask.busy ? 'Asking macOS…' : 'Try again'}
                </Button>
              )}
              <Button
                data-testid="setup-continue"
                disabled={ask.busy}
                onClick={onNext}
                variant="primary"
              >
                Continue
              </Button>
            </>
          ) : (
            <>
              <Button data-testid="setup-not-now" disabled={ask.busy} onClick={onNext}>
                Not now
              </Button>
              <Button
                data-testid={`setup-allow-${provider}`}
                disabled={ask.busy || (status === null && error === null)}
                onClick={() => void connect()}
                variant="primary"
              >
                {ask.busy ? 'Asking macOS…' : `Allow access to ${name}`}
              </Button>
            </>
          )}
        </Fragment>
      }
      lead={
        provider === 'calendar'
          ? 'The calendars in this Mac’s Calendar app, beside your Google ones.'
          : 'Your Reminders lists as task lists, edited from either app.'
      }
      onSkip={onSkip}
      step={step}
      title={provider === 'calendar' ? 'Apple Calendar' : 'Reminders'}
    >
      <div className="flex flex-col gap-2 rounded-xl bg-surface-subtle px-4 py-3 text-sm">
        {provider === 'reminders' ? (
          <span className="text-xs font-medium text-ink-secondary">Groceries · Reminders</span>
        ) : null}
        {preview.map((row) => (
          <div className="flex items-center gap-2.5" key={row.title}>
            <span className={`size-2.5 rounded-full ${row.tint}`} />
            <span className="flex-1">{row.title}</span>
            <span className="text-xs text-ink-secondary">{row.detail}</span>
          </div>
        ))}
      </div>
      <ul className="flex flex-col gap-1.5 text-sm">
        {provider === 'calendar' ? (
          <>
            <Point>iCloud, Exchange and subscribed calendars appear as they are</Point>
            <Point>Edits here write back to the Calendar app</Point>
            <Point>Read on this Mac; nothing is copied or uploaded</Point>
          </>
        ) : (
          <>
            <Point>Each list becomes a task list</Point>
            <Point>Due dates land on the calendar</Point>
            <Point>Done here is done in Reminders, and the other way round</Point>
          </>
        )}
      </ul>
      <p className="text-xs whitespace-pre-line text-ink-secondary" data-testid="setup-apple-note">
        {note}
      </p>
    </StepFrame>
  );
}

/**
 * The copy door: the iPhone's settings code, read by this Mac's camera or
 * pasted (a settings file still imports), previewed before it applies.
 */
function CopyStep({
  onByHand,
  onImported,
  onSkip,
}: {
  onByHand: () => void;
  onImported: (pending: PendingImport) => void;
  onSkip: () => void;
}) {
  const mutations = useBackendMutations();
  const [{ busy, declined, notice, preview }, dispatch] = useReducer(
    copyStepReducer,
    COPY_STEP_START,
  );
  const pending = preview?.pending;
  const pick = async () => {
    dispatch({ type: 'started' });
    try {
      dispatch({ pending: await pickSettingsFile(mutations), type: 'picked' });
    } catch (error) {
      dispatch({ message: errorMessage(error), type: 'failed' });
    }
  };
  const confirm = async (current: PendingImport) => {
    dispatch({ type: 'started' });
    try {
      const summary = await mutations.importSettings({ document: current.document });
      // The next step replaces this one.
      onImported({ ...current, summary });
    } catch (error) {
      dispatch({ message: errorMessage(error), type: 'failed' });
    }
  };
  return (
    <StepFrame
      actions={
        pending ? (
          <>
            <Button
              data-testid="setup-import-cancel"
              disabled={busy}
              onClick={() => dispatch({ type: 'cancelled' })}
            >
              Cancel
            </Button>
            <Button
              data-testid="setup-import-confirm"
              disabled={busy}
              onClick={() => void confirm(pending)}
              variant="primary"
            >
              Copy these settings
            </Button>
          </>
        ) : (
          <>
            <Button data-testid="setup-by-hand" onClick={onByHand}>
              Set up by hand instead
            </Button>
            <Button data-testid="setup-import-file" disabled={busy} onClick={() => void pick()}>
              Import a settings file…
            </Button>
          </>
        )
      }
      lead="Show the code on the iPhone — Maytide › Settings › Settings File › Show Code for Your Mac — and hold it up to this Mac’s camera, or paste it."
      onSkip={onSkip}
      title="Copy from your iPhone"
    >
      {pending ? (
        <div data-testid="setup-import-preview">
          <h3 className="text-sm font-medium">Copy {pending.source}?</h3>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-ink-secondary">
            {describeImportSummary(pending.summary).map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-ink-secondary">Nothing is removed by an import.</p>
        </div>
      ) : (
        <>
          <ReadCodePanel
            camera
            declined={declined}
            onRead={(next, code) => dispatch({ code, pending: next, type: 'codeRead' })}
          />
          <p className="text-xs text-ink-secondary">
            What comes over: accounts as a sign-in list, which calendars and lists are shown, time
            zones, alerts and birthday reminders. Never passwords or sign-in tokens: each Google
            account signs in once here.
          </p>
        </>
      )}
      {notice ? (
        <p className="text-sm text-danger" data-testid="setup-copy-notice">
          {notice}
        </p>
      ) : null}
    </StepFrame>
  );
}

/**
 * After the copy: what the code (or file) set is listed as done; what is this
 * Mac's own stays to do — a sign-in per Google account, the Apple
 * permissions the file says were on, Contacts. "Open the calendar" ends
 * the setup with them done or not.
 */
function CopiedStep({
  imported,
  onFinish,
}: {
  imported: PendingImport | null;
  onFinish: () => void;
}) {
  const accounts = useAccounts();
  const mutations = useBackendMutations();
  // What is under way, each on its own: a sign-in waits in the browser
  // while macOS asks about something else.
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  // A status that could not be read keeps its row, which says so: Allow
  // asks, then reads it again.
  const calendarLoad = useLoaded(readCalendarStatus);
  const remindersLoad = useLoaded(readRemindersStatus);
  const contactsLoad = useLoaded(readContactsStatus);
  const calendarStatus = calendarLoad.value;
  const remindersStatus = remindersLoad.value;
  const contactsStatus = contactsLoad.value;
  const google = accounts.filter((account) => account.provider === 'google');
  const pendingApple = (kind: 'apple-calendar' | 'apple-reminders') =>
    imported?.summary.appleAccountsPending.some((entry) => entry.kind === kind) === true;
  const run = async (what: string, action: () => Promise<unknown>) => {
    setBusy((running) => new Set([...running, what]));
    setError(null);
    try {
      await action();
    } catch (error) {
      if (!isSignInCancelled(error)) {
        setError(errorMessage(error));
      }
    } finally {
      setBusy((running) => new Set([...running].filter((other) => other !== what)));
    }
  };
  const allow = (what: string, connect: () => Promise<unknown>, reload: () => Promise<void>) =>
    void run(what, async () => {
      try {
        await connect();
      } finally {
        await reload();
      }
    });
  const allowRows: Array<ReactNode> = [];
  if (pendingApple('apple-calendar') && !accounts.some(isAppleCalendarAccount)) {
    allowRows.push(
      <AllowRow
        busy={busy.has('calendar')}
        key="calendar"
        onAllow={() =>
          allow('calendar', () => mutations.connectAppleCalendar(undefined), calendarLoad.reload)
        }
        subtitle={
          calendarLoad.error ??
          (calendarStatus === 'notDetermined' || calendarStatus === null
            ? 'Your iPhone shows Apple calendars; matched by name here'
            : appleCalendarStatusCopy(calendarStatus, SETTINGS_PATH))
        }
        testId="setup-copied-allow-calendar"
        title="Calendar"
      />,
    );
  }
  if (pendingApple('apple-reminders') && !accounts.some(isAppleRemindersAccount)) {
    allowRows.push(
      <AllowRow
        busy={busy.has('reminders')}
        key="reminders"
        onAllow={() =>
          allow('reminders', () => mutations.connectReminders(undefined), remindersLoad.reload)
        }
        subtitle={
          remindersLoad.error ??
          (remindersStatus === 'notDetermined' || remindersStatus === null
            ? 'Your lists as task lists, as on the iPhone'
            : remindersStatusCopy(remindersStatus, SETTINGS_PATH))
        }
        testId="setup-copied-allow-reminders"
        title="Reminders"
      />,
    );
  }
  // Nothing in the copied settings asks for Contacts: offered while macOS
  // would still ask, or while nobody knows.
  const contactsLine =
    contactsLoad.error ??
    (contactsStatus === 'notDetermined' ? contactsStatusCopy(contactsStatus, SETTINGS_PATH) : null);
  if (contactsLine !== null) {
    allowRows.push(
      <AllowRow
        busy={busy.has('contacts')}
        key="contacts"
        onAllow={() =>
          allow('contacts', () => mutations.connectContacts(undefined), contactsLoad.reload)
        }
        subtitle={contactsLine}
        testId="setup-copied-allow-contacts"
        title="Contacts"
      />,
    );
  }
  return (
    <StepFrame
      actions={
        <Button data-testid="setup-finish" onClick={onFinish} variant="primary">
          Open the calendar
        </Button>
      }
      lead="Calendars, zones and alerts are set like on your iPhone. What is left is this Mac’s own: sign in, and allow."
      title="Settings copied"
    >
      {google.length > 0 ? (
        <div className="flex flex-col divide-y divide-hairline rounded-xl bg-surface-subtle">
          {google.map((account) => {
            const pending = account.status === 'reauth_required';
            return (
              <div className="flex items-center gap-3 px-4 py-2.5" key={account.id}>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-sm font-medium">{account.email}</span>
                  <span className="text-xs text-ink-secondary">
                    {pending ? 'Waits for the sign-in' : 'Signed in'}
                  </span>
                </span>
                {pending ? (
                  <Button
                    data-testid={`setup-copied-sign-in-${account.id}`}
                    disabled={busy.has('google')}
                    onClick={() =>
                      void run('google', () => mutations.addAccount({ loginHint: account.email }))
                    }
                    size="sm"
                    variant="primary"
                  >
                    {busy.has('google') ? 'Waiting…' : 'Sign in'}
                  </Button>
                ) : null}
              </div>
            );
          })}
          {busy.has('google') ? (
            <div className="flex items-center justify-between gap-3 px-4 py-2.5">
              <span className="text-sm text-ink-secondary">
                Waiting for Google in your browser…
              </span>
              <Button
                data-testid="setup-copied-cancel-google"
                onClick={() => void window.calendarBridge.authCancel()}
                size="sm"
              >
                Cancel
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}
      {allowRows.length > 0 ? (
        <div className="flex flex-col divide-y divide-hairline rounded-xl bg-surface-subtle">
          {allowRows}
        </div>
      ) : null}
      {error ? (
        <p
          className="rounded-control bg-fill p-3 text-sm whitespace-pre-wrap text-danger select-text"
          data-testid="setup-copied-error"
        >
          {error}
        </p>
      ) : null}
      {imported ? (
        <div>
          <h3 className="text-xs font-semibold text-ink-secondary uppercase">Already applied</h3>
          <ul className="mt-1.5 flex flex-col gap-1 text-sm text-ink-secondary">
            {describeImportSummary(imported.summary).map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </StepFrame>
  );
}

function AllowRow({
  busy,
  onAllow,
  subtitle,
  testId,
  title,
}: {
  busy: boolean;
  onAllow: () => void;
  subtitle: string;
  testId: string;
  title: string;
}) {
  return (
    <div className="flex items-center gap-3 px-4 py-2.5">
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-sm font-medium">{title}</span>
        <span className="text-xs text-ink-secondary">{subtitle}</span>
      </span>
      <Button data-testid={testId} disabled={busy} onClick={onAllow} size="sm">
        {busy ? 'Asking…' : 'Allow'}
      </Button>
    </div>
  );
}
