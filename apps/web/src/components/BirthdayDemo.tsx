import { CakeIcon, PeopleIcon } from './icons.tsx';

function SharedReminders() {
  return (
    <>
      <li>
        <span>On the day</span>
        <time dateTime="09:00">9:00 AM</time>
      </li>
      <li>
        <span>3 days before</span>
        <time dateTime="18:00">6:00 PM</time>
      </li>
    </>
  );
}

export function BirthdayDemo() {
  return (
    <div aria-label="Example birthday reminders" className="birthday-demo" role="group">
      <div className="birthday-card">
        <h3>
          <span className="bg-event-mint text-on-event-mint">
            <PeopleIcon size={22} />
          </span>
          Everyone
        </h3>
        <ul>
          <SharedReminders />
        </ul>
      </div>
      <div className="birthday-card">
        <h3>
          <span className="bg-event-blush text-on-event-blush">
            <CakeIcon size={22} />
          </span>
          Mom’s birthday
        </h3>
        <ul>
          <SharedReminders />
          <li id="mom-extra">
            <span>2 weeks before</span>
            <time dateTime="18:00">6:00 PM</time>
          </li>
        </ul>
        <p hidden>Same as everyone</p>
        <button aria-controls="mom-extra" aria-expanded="true" hidden type="button">
          Use defaults
        </button>
      </div>
    </div>
  );
}
