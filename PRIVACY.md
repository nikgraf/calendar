# Privacy Policy

_Last updated: December 29, 2026_

Maytide has no server of its own. The app talks directly from your device to Google and Apple.
We do not collect, sell, share or transfer your personal data. The app has no
analytics, crash reporting or ads. The website counts visits without cookies, as
described under [The website](#the-website).

## What Maytide can access

When you connect Google, Maytide asks for access to:

- **Calendar:** list, create, rename, recolor and delete calendars, unsubscribe from them, view and edit events, move or delete them, and suggest guests. Google's one permission for this also covers sharing settings, which Maytide never changes.
- **Tasks, if selected:** view and edit task lists and tasks.
- **Contacts and other contacts, if selected:** read names, email addresses and birthdays for guest suggestions and birthday reminders. Maytide cannot edit your contacts.
- **Profile:** show your name, email address and picture so you can identify the account.

With your permission, Maytide also reads and edits Apple Calendar events and
Reminders and reads your address book for guest suggestions and birthdays.

## Storage and sync

Maytide caches Google events, tasks and contacts and Apple reminders on your
device. It reads Apple events from the system calendar and keeps address book
contacts in memory. Sign-in tokens stay outside the database. iOS stores them
in Keychain. The Mac app encrypts them with a key in Keychain.

The Mac app keeps a log of warnings and errors in its data folder, about 2 MB
at most. A line can hold what a failed request named, such as a calendar's
ID, which can be an email address. Maytide sends the log nowhere.

Google changes go to your Google account. Apple Calendar and Reminders save
changes to the system stores, which can sync with iCloud or another account
such as Exchange or CalDAV. Moving an item between accounts copies its data
to the destination.

Place search and maps use Apple Maps. When you choose a place for a Google
event, Maytide saves its coordinates in private fields on that event. If you
open Google Maps for directions, it receives the address or coordinates,
even for Apple events.

## Assistant, dictation and search

The Assistant runs on your device unless you choose a model server (below). It
interprets speech and text, finds times, answers questions and extracts events
from text and images. Apple processes
dictation and recognizes text on the device. If you download the speech model
(Cohere Transcribe; or Parakeet where it alone knows the language you dictate
in, you choose it in Settings → Dictation or you downloaded it earlier), it
also processes speech locally, using names and places from your contacts and
calendar.
Search uses a local index, not an AI model.

**Check event notes before saving.** Maytide adds text from a paste, share or
screenshot to the event notes. You can edit or remove it. Saved notes sync to
the calendar, and guests on a Google event can read them.

**A model server you choose:** In Settings → Assistant on iPhone or Settings →
AI Model on Mac, you can have the Assistant ask Ollama or a compatible server
instead of its own model. That server then receives, with today's date and
your time zone:

- What you type or say to the Assistant, with the item as it stands (guest addresses and short notes included) and your calendar and list names.
- The sentences you type into Find a time, and your questions to Ask your calendar.
- Text you paste or share, or that is read from a screenshot: up to 24,000 characters, in pieces of up to 4,000.

If you choose a remote server, this information leaves your device. An API key
stays encrypted on the device (the Keychain on iPhone) and goes only to that
server. Dictation and text recognition never use it. While the server cannot
answer and the Assistant's own model is on the device, the own model answers
instead, on the device, and what you say, type or share is not sent to the
server.

### Optional session history

**Keep Assistant Sessions** is off by default. Find it in Settings → Advanced →
Diagnostics on iOS or Settings → AI Model on Mac. If enabled, it keeps up to
200 recent conversations on the device, including:

- Typed text and speech transcripts, but no audio.
- Model input and replies, including item details, guest addresses, short notes, calendar and list names, and matched contacts and places.
- What you edited, saved or discarded, and the app and model versions.

The file may be included in device backups. You can export it or use
**Delete All** to remove the local history.

## Sharing you control

- **Mirrors:** Settings → Mirrors copies items to a Google or Apple calendar you choose, even across providers. Anyone with access to that calendar can see the details you select, such as “Busy” or the title and place. A code on each copy lets Maytide find it again without naming the source.
- **Agents on Mac:** Settings → Agents lets you grant another program access to specific calendars and lists. No agent has access by default. The agent and its provider control how they use the data they receive.
- **Settings:** An exported file or settings code can include account email addresses and calendar names, but not passwords or sign-in tokens. The Mac can also keep a settings file in your home folder.

## Downloads and updates

Download services see file requests and network information such as your IP
address, not your calendar, contacts, audio, images or pasted text.

- Maytide asks before downloading the Assistant model from GitHub (about 800 MB) or the speech model from Hugging Face (Cohere Transcribe, about 600 MB; or Parakeet, about 700 MB, where it alone knows the language you dictate in, you chose it or you downloaded it earlier). On iPhone, both use Wi-Fi unless you allow mobile data. You can disable or delete the speech model in Settings → Dictation.
- The Mac app checks GitHub for updates about a minute after launch, then hourly and when the Mac wakes. Updates download in the background and install when you quit or restart the app.
- The iOS app gets updates from Expo's update service.

## The website

Cloudflare hosts maytide.app and sees the network information that comes with
every request, such as your IP address.

When you click Download Mac beta, your browser contacts GitHub for the current
release and GitHub sees your IP address.

We use Cloudflare Web Analytics to count visits. It reports the page, the site
that linked to it, your country, browser, operating system and device type, and
how fast the page loaded. It sets no cookies, stores nothing in your browser and
does not fingerprint you. We see totals, not individual visitors, and nothing
connects a visit to the app.

If you pick a color scheme in the footer, your browser remembers it. That
choice is not sent to us.

## Google API data

Maytide's use and transfer of information received from Google APIs
adheres to the
[Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy),
including the Limited Use requirements. Google data is used only to
provide the calendar, task and contact features described above.

## Removing your data

Disconnect an account in Settings to delete its cached data and tokens from
that device. You can also [revoke Google access](https://myaccount.google.com/permissions).
Disconnecting does not delete items already saved to your calendars or copies
in exports or backups. Delete those separately. It also leaves the Mac's log
as it is: older lines go as newer ones fill it. On Mac, deleting the app alone
leaves its data folder in `~/Library/Application Support/`.

## Contact

We are Naisho GmbH, Zollergasse 2/18, 1070 Vienna, Austria. We are responsible for
any personal data we process, as the controller under the GDPR.

Questions? Email [maytide@naisho.org](mailto:maytide@naisho.org).
