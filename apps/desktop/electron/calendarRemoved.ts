interface RemovedCalendar {
  readonly accountId: string;
  readonly calendarId: string;
}

let handle: (calendar: RemovedCalendar) => void = () => {};

/** The agents' host drops their access to a calendar the user deleted or left. */
export const setCalendarRemovedHandler = (handler: typeof handle): void => {
  handle = handler;
};

export const calendarRemoved = ({ accountId, calendarId }: RemovedCalendar): void =>
  handle({ accountId, calendarId });
