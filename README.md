# Hook checks

**191 of 191 files with React state are checked at their current version.** Updated 2026-12-30 15:22 UTC.

Each is modelled with react-tla and the real code run against the model, within stated bounds ([how](https://github.com/nikgraf/calendar/blob/main/.agents/skills/verify-hook/SKILL.md)). A file whose code changes goes back in the queue, unless its pull request checked it.

## Running now

- **091**: `AllDayLane.tsx`, `TimedEventBlock.tsx`, `MonthView.tsx` (since 2026-12-30 13:51 UTC)

## Pull requests waiting for you

- [#622](https://github.com/nikgraf/calendar/pull/622) A double click in the Mac's calendar acts once (draft)
- [#620](https://github.com/nikgraf/calendar/pull/620) Tab leaves the Mac's all-day events on their days (draft)

## Rare bugs and open questions, your call

- `draftThread.ts`: With several drafts open, tell the Assistant to change one and press Save before it has answered: the draft is saved as it was, and the words are gone without a message. The fix is to answer in the field that the draft was already saved, so the words can be sent again. ([report](reports/003.md))
- `draftThread.ts`: Have free slots offered in the Assistant view, then change the primary time zone: the slots keep their old clock times, and picking one can put the event over something else. The time is on show before Save. The fix is to let the slots go on a new zone, with a message of its own. ([report](reports/003.md))
- `draftThread.ts`: Set a repeat or a place by hand in a new event, then say a first phrase with "just once" or "no location": what was set stays. The form shows it before Save. The fix is an answer from the Assistant that tells "none" from "not mentioned". ([report](reports/003.md))
- `threadEditor.ts`: In a repeating event at “All events”, pick another calendar, choose “This event”, then step back and forward again: the form shows the other calendar, but Save leaves the event where it was and says nothing. Choosing “All events” again before Save moves it. #606, open now, ends this by making the choice a step of its own. ([report](reports/086.md))
- `editorModel.ts`: The time zone changes while an event is open for editing (after a flight, or in Settings): the form keeps its hours and reads them in the new zone. Change only the end time and Save, and the start moves too; for all events the whole series moves. The fix is to keep the zone the form opened in until it closes, or to convert its hours when the zone changes. ([report](reports/068.md))
- `editorModel.ts`: Pick a place from the suggestions and press Save, or page to another draft and back, before Apple Maps has answered: the event keeps the right location text but not the exact map pin, so the map later goes by the text. A fix would make Save wait briefly for the answer, with a limit for a slow or missing connection, and hand a late answer to the draft it was picked for. ([report](reports/068.md))
- `editorModel.ts`: Answer an invitation when the app cannot store the answer: an error shows, but the reply you pressed stays marked as if it were given. Pressing it again retries. The fix is to go back to the stored reply when the last answer fails. ([report](reports/068.md))
- `editorModel.ts`: Make a repeating event all-day, give it another last day and move it to another calendar, all in one Save for all events. If only the move fails, the rest is already saved, and pressing Save again is refused with “An all-day repeating event moves one occurrence at a time”. Nothing is lost: close the editor and move the event from there. The fix is to compare with what the first Save wrote. ([report](reports/068.md))
- `taskEditorModel.ts`: Switching an event whose repeat end day was emptied to a reminder shows "Never" there, so Save would write a repeat without an end. The form shows it. The fix is to carry the typed repeat fields over with the kind. ([report](reports/008.md))
- `EditorHost.tsx`: Scan a settings code while a sheet is open and tap something on the calendar in the half second the sheet slides away: the code is dropped, or its reader opens on top of what was tapped. Scanning again helps. The fix is one slot for what waits behind a closing sheet, which a later tap clears. ([report](reports/027.md))
- `EditorHost.tsx`: Share something over an edited editor, press Keep Editing, then tap an invitation and discard: the shared events open over the invitation's card. Nothing is lost, the card is there once they are closed. The fix is new state that tells the host how long an invitation is being looked at. ([report](reports/027.md))
- `SettingsContext.tsx`: Contacts fails to connect in Settings, then a lesson opened from there connects it: Settings keeps the old red line until the next action or until it closes. Nothing is lost. The fix is to clear that failure when the lesson's connect is told to Settings. ([report](reports/070.md))
- `SettingsContext.tsx`: Google refuses a change on a calendar's page and the sign-in offered there fails: that page does not say so, only the account's page one step back does. The fix is to show the failure on the calendar's page too. ([report](reports/070.md))
- `useMonthScroll.ts`: In a window too short for six weeks (about 480 px high or less), the month view opens on the month's first week, so a day late in the month, today included, can be below the edge until you press Today. From reading the code. The fix is to open as Today does, one call. ([report](reports/006.md))
- `useMonthScroll.ts`: In such a short window, change its height and then save a new event in a week the change hid or uncovered: the list may not move to it, or moves without need. From reading the code. The fix is to say the weeks on screen after a resize too. ([report](reports/006.md))
- `useMonthScroll.ts`: Save a new event for another month while the list is still scrolling, and a scroll lands in the same few milliseconds: the list can go to the month scrolled past instead. The event is saved. Seen in the model only. The fix is to commit the day and the jump in one step. ([report](reports/006.md))
- `CalendarApp.tsx`: Press Save, leave the editor before the write has answered, and the write is refused. The changes are gone without a message. The fix would keep the editor's words until the write is through. ([report](reports/069.md))
- `CalendarApp.tsx`: Change a to-do, click its own row, press Save, then Discard Changes before the editor closes. It reopens with its old values, and moving it to another list from there writes them back. The fix is new state that hides the question once a save starts. ([report](reports/069.md))
- `CalendarApp.tsx`: Click a reminder in Notification Center, then another reminder or an event on the grid before the first one is found: the first one can open over the second. Nothing is lost, an editor with changes asks first. The fix is to drop an answer once something else was opened. ([report](reports/069.md))
- `CalendarApp.tsx`: Leave a birthday's dialog open and click a reminder: its event opens behind the dialog, and shows once that is closed. The fix is one line that closes the dialog, as a paste's dialog already does. ([report](reports/069.md))
- `MonthGrid.tsx`: Start the app in the month view on one of a month's last days with an invitation waiting. The list is placed for today first and the invitation card arrives after it, so on most iPhones today's week can end up mostly below the edge until a small scroll or Today. The fix would place the list again when its height changes before anyone has scrolled. ([report](reports/088.md))
- `MonthGrid.tsx`: Press the next arrow and the previous one (or Today) almost at once, before the list has begun to move. The second press is lost and the view ends on the next month; pressing again helps. The fix is to not take the list for being there already while a scroll is on its way, and it also has to cover iOS ignoring a scroll to where the list still is. ([report](reports/088.md))
- `MonthGrid.tsx`: Flick the month and tap Show day on the invitation card while the list still coasts, for a day already on screen. The list coasts on, and if it reaches another month the shown day is lost; tapping again helps. The fix is to stop the list on its week when the day is on screen. ([report](reports/088.md))
- `AskScreen.tsx`: In the Ask lesson, with a short screen or the keyboard up, Skip or opening the row takes the banner away and the answer's first line can end up under the header. A small scroll shows it. The fix is to follow the answer's new place when the layout moves it. ([report](reports/010.md))
- `AskScreen.tsx`: Ask a follow-up, go to the Calendar tab and open the Ask lesson before the answer is in: once the lesson is answered, the old question shows as "Looking…" until its own answer comes. Nothing is lost. The fix is to tell the bar that its question was let go of. ([report](reports/010.md))
- `EventEditSheet.tsx`: Someone makes a shared calendar read-only for you while its event is open on the Assistant: the form that replaces it is invisible, and a microphone that was on has no stop button. Cancel and opening the event again helps. A fix would move the switch to the form and end the dictation when the Assistant goes. ([report](reports/071.md))
- `EventEditSheet.tsx`: Tap Save, then Cancel before the write has answered, and the write is refused: the edits are gone without a message. A fix would show the failure as a toast once the editor is gone. ([report](reports/071.md))
- `useViewSwitch.ts`: Tap the way back in the instant a switch between Assistant and Form ends, before the screen has caught up: the form then folds or rises by a small fixed step instead of from the card's title. It still ends in the right view and nothing is lost. The fix is to measure whenever no run is under way, one condition in `flip`. ([report](reports/012.md))
- `useViewSwitch.ts`: From reading, not run: a saved event is open on the Assistant and a sync makes its calendar read-only. The Assistant goes and the form in its place stays invisible, so the editor is empty below its header until it is closed and opened again. The fix is to snap to the form, or show it at full opacity, when the Assistant goes. ([report](reports/012.md))
- `SearchPanel.tsx`: Scroll the results, type on, and open a result or Ask within a fifth of a second: back in the search, the new results start scrolled partway down. Scrolling up helps. The fix is to reset the kept scroll where the search lives, not in the panel. ([report](reports/013.md))
- `AssistantView.tsx`: Escape that cancels a Japanese or Chinese conversion also leaves the editor (it asks first when there are changes). The fix is a guard in the window's own Escape handler and in the other fields that read Return. ([report](reports/014.md))
- `SlidingColumn.tsx`: Open Today, the panel or the sidebar and close it again in the very moment its slide ends (about a sixtieth of a second, a quarter of a second after the first click): the column slides shut empty instead of with its content. Nothing is lost. The same happens when it closes while the window is hidden and the window then shows again. For the first, the fix is one condition: ignore the end of a slide when another one is already on its way. ([report](reports/015.md))
- `DayTimeline.tsx`: Today (or a tapped day or view) pressed within about 0.2 s of releasing a swipe, while it settles, ends one page past it. Pressing again helps; nothing is lost. Fix: pass the count of jumps to the timeline, as the Mac does since #530, and drop a swipe's late page change. ([report](reports/016.md))
- `DayTimeline.tsx`: From reading, not run: after Show day the invitation stays shown, so going to Month or Agenda and opening another day opens the grid at the invitation's hour instead of 7:30. Fix: let go of it when the view changes, in CalendarScreen.tsx. ([report](reports/016.md))
- `BirthdayReminderList.tsx`: ⌘R while a reminder time is half typed saves the time and closes the window instead of reloading it. Opening the window again helps. The fix would have to tell a reload from a close, which the page cannot. ([report](reports/017.md))
- `BirthdayReminderList.tsx`: Logging out or restarting the Mac while a time is half typed probably stops the logout once (from reading, not run). Nothing is lost. The fix is to save each typed time in the main process instead of holding the window. ([report](reports/017.md))
- `EditorPanel.tsx`: With a model server chosen that does not respond and no model of the Mac's own, press ⌘N and type to the Assistant within about four seconds of starting the app: when the check gives up, the editor jumps to Form in the middle of the sentence. What was typed is still under the Assistant tab, and closing asks first; keys pressed after the jump are lost. The fix is one condition: stay on the Assistant, which says why it cannot answer, when its field holds words. The field turns off either way. ([report](reports/072.md))
- `AgentsSection.tsx`: Change an agent's access when the app cannot save it (a full disk, say): the message shows, but the menu keeps the new choice until the access editor is opened again, so it can show less access than the agent has. The fix is to take the edit back when its save fails, a few lines. ([report](reports/021.md))
- `WeekView.tsx`: With the keyboard, Tab also goes to the two days on each side of the week, which are off screen: the focus is out of sight for those steps, and Return on such a day opens a new event for it. Closing it helps. The fix is to leave those days out of the Tab order while they are off screen. ([report](reports/089.md))
- `BirthdayDetail.tsx`: Leave the birthday dialog open past midnight: its countdown ("In 3 days") stays at yesterday's number until it is opened again. The fix is to hand it the app's current day, one prop. ([report](reports/076.md))
- `TaskInbox.tsx`: Turning the mouse wheel in the middle of a task drag, or a sync that moves the rows just then, leaves the drop line where it was. The task then lands under the pointer, not at the line, until the pointer moves again. The fix is to draw the line again when the list scrolls or changes. ([report](reports/022.md))
- `TaskInbox.tsx`: A double click on a task's checkbox can also complete the next task, which moves up under the pointer. Read from the code, not tried. The fix is to ignore a second click just after the rows moved. ([report](reports/022.md))
- `assistantModel.ts`: A model server wakes up in the few seconds while the app is still checking it, and you ask it something in that time. It answers, but then the older check gives up, and the app says for up to 30 seconds that the server cannot be reached. Nothing you wrote is lost, and the next check puts it right. The fix is to drop a check's result when a newer one has already come in (createServerWatch, shared with the iPhone). ([report](reports/023.md))
- `DiagnosticsPage.tsx`: Add a list in Reminders while Diagnostics is open and come back: the count of lists stays the old one until the page is opened again. The fix is to ask again when the app comes back, a few lines. ([report](reports/065.md))
- `DiagnosticsPage.tsx`: From reading the code: with both a dictation and a render error kept, a double tap on Clear under the first also clears the second, unread, as it moves up into its place. The fix is to ignore a second tap just after the page moved. ([report](reports/065.md))
- `MirrorPage.tsx`: Move a mirror to another calendar, which can take minutes, press Cancel while the save runs and open its editor again: when the move is through, that editor closes with what was typed in it. After leaving the mirror's page in between, it stays open on the old calendar instead, and saving it moves the mirror back. The fix is to turn Cancel off while a save runs, as on the Mac, in MirrorEditSheet.tsx, which is still to be checked. ([report](reports/024.md))
- `MirrorPage.tsx`: Delete a mirror, leave its page, and the deletion fails: nothing says so, and the mirror is still in the list. The fix is to keep running deletions above the page, which is new shared state. ([report](reports/024.md))
- `AskPanel.tsx`: Ask a follow-up and open the Ask lesson before the answer is in: once the lesson is answered, the old question shows as "Looking…" until its own answer comes. Nothing is lost. The fix is to tell the field that its question was let go of. ([report](reports/025.md))
- `AskPanel.tsx`: Ask something, go back, and ask something else while the model server does not answer: the panel shows the earlier question and answer, not the new question, until the server is back. The fix is in SearchOrAsk.tsx: start the new thread at once and show the question that waits. ([report](reports/025.md))
- `MirrorsPage.tsx`: Save a new mirror, press Cancel and then Add Mirror again before the save is through: the finished save closes the second editor, with anything typed in it. A new mirror is saved on the iPhone alone, normally well before anyone gets that far. The fix is to close only the editor that was saved, one line in this file, or to turn Cancel off while a save runs in MirrorEditSheet.tsx, which is still to be checked. ([report](reports/026.md))
- `SpeechSpikePage.tsx`: Internal measuring page: dictate a phrase elsewhere in the app while a run is transcribing. The recordings after it are read without the run's names, and the result does not say so: its count of names written right is too low. Running again helps. The fix is one condition in parakeetRuntime.ts: dictation hands over no names while a run holds the model. ([report](reports/073.md))
- `SpeechSpikePage.tsx`: Internal measuring page: leave the app in the moment dictation's model is let go, or the iPhone's names are read, just before a model loads. The load still begins, and its result is thrown away; the page then says the app left. The wait is lost, no data. The fix is to look once more, before each load, whether the app has left. ([report](reports/073.md))
- `TimeZonePickerSheet.tsx`: Holds as long as iOS passes no tap to a sheet that is sliding away, which was not tried on a device. Otherwise a double tap on a zone would add a second one, the first of the full list. Swiping left removes it, and the fix would be to ignore taps once the sheet is closed. ([report](reports/026.md))
- `AdvancedPage.tsx`: Clear Location Cache says nothing when it fails: the row just comes back. That takes a local database that cannot be written, and pressing it again retries. The Mac does the same. The fix is to show the error under the row, a few lines in each app. ([report](reports/033.md))
- `ModelSection.tsx`: Words typed while a save is still being stored are replaced by what was saved. That takes milliseconds, unless macOS asks about the keychain meanwhile. The fix is to keep a field that changed since Save was pressed. ([report](reports/034.md))
- `ModelSection.tsx`: Press Test without the API key, then type and save the key before a slow server answers: the refusal of that first test stands beside the saved key until Test is pressed again. The fix is to drop a test's answer once its key was replaced. ([report](reports/034.md))
- `useQrCamera.ts`: A camera unplugged while it is reading leaves its last picture and "Hold the iPhone's code up to the camera". Pasting works, and so does closing and opening the reader. The fix is to listen for the end of the stream. ([report](reports/035.md))
- `useQrCamera.ts`: On a Mac without a camera where camera access was refused, the reader says to allow it in System Settings, which does not help. Pasting works. The fix is to look for a camera first, and has to be tried on a Mac with one. ([report](reports/035.md))
- `CodeImportDialog.tsx`: In Settings, when an import fails while the iPhone's code is still in front of the camera, the message is gone after a moment and the preview is back. Nothing is lost, and Import can be pressed again. The fix is to leave the failed code alone, as the setup dialog does with a declined one. ([report](reports/035.md))
- `CodeImportDialog.tsx`: Escape while an import runs closes the dialog, and a failure after that is not shown. An import is normally done at once. The fix is to keep the dialog until it ends. ([report](reports/035.md))
- `CodeImportDialog.tsx`: Two codes pasted on the calendar before the first preview is up: a preview can open again after it was closed, or the older code can be the one shown. The preview says what it would import. The fix is to keep only the newest paste. ([report](reports/035.md))
- `assistantRuntime.ts`: The same bug as on the Mac (job 023): a model server wakes up in the few seconds while the app is still checking it, and you ask it something in that time. It answers, but then the older check gives up, and the app says for up to 30 seconds that the server cannot be reached. Nothing you wrote is lost, and the next check puts it right. One fix in createServerWatch covers both: drop a check's result when a newer one has already come in. ([report](reports/037.md))
- `settingsCodeInbox.ts`: Open a second settings code while the first one's "Import settings?" is up, tap Import, and leave the screen in the instant the import is saving: nothing reads the second code until Read Code is opened again, and then its question comes up. It is never imported without a yes, and scanning it again helps. The fix is to look for a reader again when the last one goes away with a code still waiting. ([report](reports/037.md))
- `useSlotDrag.ts`: Press on a free hour, turn the page with an arrow key and let go, all without moving the mouse: a new event's form opens for the day that left the screen. Closing it helps. The fix is to drop the click when its day is off screen, kept as it is because a click during a swipe counts on it. ([report](reports/038.md))
- `ConflictBanner.tsx`: Double-click Keep mine on the only conflict: the banner goes, and the second click opens a new event behind it. Nothing is lost, Escape closes it. The fix would have to reach every view behind the banner, or keep the banner a moment longer. ([report](reports/038.md))
- `ConflictBanner.tsx`: A change queued earlier that conflicts just as you click, or a slow Take theirs that lands just before an impatient second click, puts another conflict under the pointer, and the click settles that one unread. The fix is to ignore clicks for a moment after the banner changes. ([report](reports/038.md))
- `modelChoice.ts`: When the iPhone's storage is so full that the small settings note cannot be written, Settings › Assistant still says Saved, and the choice is gone at the next launch: the app asks the model or server chosen before again, or its own. The code keeps the choice for that launch on purpose, but says nothing. The fix is to report the failed write as the change's failure, as #574 does on the Mac. ([report](reports/040.md))
- `editorUnsaved.ts`: On a new event, look at Reminder and go back, add only a guest or a place, tap Reminder and agree to drop it, then tap Event: it is still there, but closing no longer asks and it is gone. A fix would read a form's opening again only when nothing was ever put in. ([report](reports/039.md))
- `DictationSection.tsx`: If the Mac's helper is down as Settings opens, the language lists hold only Automatic, Off and what was picked before, and nothing says so. Opening Settings again helps. The fix is a load that shows its error and can be tried again. ([report](reports/074.md))
- `CaptureHint.tsx`: A double click on Keep hidden opens an empty new event behind the hint. Nothing is lost, Escape closes it. The fix would keep the hint up a moment after its answer, where a recording could then show it. ([report](reports/041.md))
- `DictationLanguagePage.tsx`: Go to the Settings app from Settings › Dictation, add a keyboard and come back: Automatic's second language still shows the one from before until the page is opened again. Dictation itself uses the new one. The fix is to ask again when the app comes back, a few lines. ([report](reports/042.md))
- `ModelSpikePage.tsx`: Internal measuring page: press Load while the Assistant's model is in memory and leave the app in the moment that model is being let go. The load still begins behind the screen, where iOS may end the app. Nothing is lost. The fix is to look once more, before the load, whether the app has left. ([report](reports/042.md))
- `ModelSpikePage.tsx`: Internal measuring page: if a question reaches the Assistant in that same moment, both models are loaded, which can be more memory than iOS allows the app. The fix is in llamaOwner.ts: one hand-over at a time. ([report](reports/042.md))
- `ModelSpikePage.tsx`: Internal measuring page, from reading the code: a double tap on Download or on Run also presses the Stop that comes up in its place. Pressing it again helps. The fix is to ignore a second tap just after the row changed. ([report](reports/042.md))
- `CalendarColorButton.tsx`: A double click on a color swatch also reaches the row behind the picker and can untick another calendar, whose events then disappear from the calendar. One click on its checkbox brings them back. The fix would keep the second click of a double click from what lies behind a popover that just closed. ([report](reports/044.md))
- `SettingsFileSection.tsx`: When Create settings file fails and the file then appears another way, the old failure stays under "Watching ~/.maytide/maytide.jsonc" until Settings is opened again. Nothing is lost. The fix is to show the failure only while there is no file. ([report](reports/044.md))
- `FocusTrap.tsx`: A popover or dialog that closes by itself under an agent's request (a sync removes the event it asks about) leaves the keyboard focus on the page once the request is answered, not where it was. Nothing is lost; a click or Tab goes on. The fix is to hand the closed one's opener on to the one above it. ([report](reports/045.md))
- `parakeetRuntime.ts`: While the speech model downloads on Wi-Fi only, the iPhone drops to mobile data and is back on Wi-Fi within an instant. The download can then say it waits for Wi-Fi while on Wi-Fi, until the network changes again, the app is restarted or mobile data is allowed. The fix is to look at the network once more when the phone stopped a download, and start it again if Wi-Fi is there. ([report](reports/046.md))
- `parakeetRuntime.ts`: Delete the speech model while it is still being loaded (up to half a minute after its download), press Delete again because nothing seems to happen, then Download: the first delete can take the new download's files, and it ends in "did not finish" with Try Again. The fix is to ignore a second Delete while one is out, or to show that it is being deleted. ([report](reports/046.md))
- `TaskFoldPopover.tsx`: In the list of overdue to-dos, tick one due before the days on screen and untick it: its row is gone for about 20 ms, and with the keyboard the focus moves from its checkbox to the list. Nothing is lost, Tab goes back. The fix is to keep the rows until both of the calendar's reads are back. ([report](reports/049.md))
- `SetupContext.tsx`: Two quick taps on Continue pass over the next page: the second lands on that page's own Continue. Nothing is lost, and swiping back brings it up. The fix is to ignore presses until a page has finished sliding in. ([report](reports/082.md))
- `SetupContext.tsx`: Allow Calendar or Reminders, then swipe back while the button still says Asking iOS: the next step opens by itself over the page you went back to, or the setup closes if that was the last step. Nothing is lost. The fix is to go on only while the asking page is in front (SetupApple.tsx). ([report](reports/082.md))
- `useStepKeys.ts`: In an editor with steps, type into an empty field, delete it all, type something else and press ⌘Z twice: the second press shows the step before instead of bringing back the deleted text. ⇧⌘Z returns to the newest step. The fix is to count the field's edits instead of comparing its text with where the typing began. ([report](reports/053.md))
- `LessonPanel.tsx`: Try something in a lesson, leave its panel open, press Start Over in Settings and try something there again: the lesson stays unticked, also after Done. Opening it anew and trying it ticks it. The fix is to give each opening of a lesson its own key, as the editors have, or to let the panel tick again after a reset. ([report](reports/053.md))
- `AssistantView.tsx`: In the Create lesson's demo, with the smallest text on the largest iPhone: undo the first step, open "How it works", put the step back. Its card is not scrolled into view; scrolling helps. The fix is to drop the hold when the conversation changes. ([report](reports/052.md))
- `TuckAway.tsx`: Scroll the form so the pills go away, tap the title, close the keyboard: the pills fade out once more, almost all of it behind the keyboard. Nothing is lost. The fix is one line: start hidden when tucked. ([report](reports/052.md))
- `DraggableEventBlock.tsx`: Drag an event while a sync changes that same event's time: the block jumps to its new time, and if the finger lifts without moving again, the event is saved at a time (and day) other than the one shown. Nothing else is lost; it can be dragged back. A fix would hold the block's old time until the drag ends. ([report](reports/090.md))
- `DraggableEventBlock.tsx`: On a crowded day, hold a long event by its title and touch its line with a second finger: the drag ends there, nothing is saved, and the event stays drawn where it was dragged until it is dragged again or redrawn. Replayed on the code, not tried on a phone. The fix is for each of the two pans to end only its own drag. ([report](reports/090.md))
- `TaskCheck.tsx`: Tick a task with a quick tap: its release arrives after the task is done and stopped the box's pop. The release now leaves the pop alone. ([report](reports/054.md))
- `TaskDetailSheet.tsx`: Press Mark as Done or Delete, close the sheet at once, and the write fails: nothing says so. The task stays as it was. A fix would show the failure outside the sheet. ([report](reports/054.md))
- `AgentApprovalDialog.tsx`: An approved change that then cannot be written (the event changed meanwhile, say) closes the dialog like one that worked. Only Settings › Agents, and the agent, say that it failed. A fix would show a notice for a failed answer. ([report](reports/056.md))
- `AgentApprovalDialog.tsx`: An answer the app cannot store (a full disk) turns the buttons back on without a word. A fix would show a line in the dialog. ([report](reports/056.md))
- `AgentApprovalDialog.tsx`: A drag that begins beside the dialog just as it comes up, and ends after 0.7 seconds, puts the request aside unread. It still waits in Settings › Agents. A fix would remember when the press began. ([report](reports/056.md))
- `AgentApprovalDialog.tsx`: Escape held down on the last request also closes the panel behind the dialog. Typed text is asked about first. A fix is a line in the calendar's own keys. ([report](reports/056.md))
- `AssistantSessionsSection.tsx`: When Keep Assistant Sessions cannot be written to disk (a full disk), the box goes back and nothing says why. The fix is to run it like Export and Delete All, which say so. ([report](reports/057.md))
- `AssistantSessionsSection.tsx`: When Export and then Delete All both fail, only the export's reason shows, and it stays after a later deletion works. The fix is a line for each. ([report](reports/057.md))
- `TimeZonesSection.tsx`: A double click on a zone in the list that adds one can press "Add time zone" again, which comes up near it: the list opens once more. Cancel closes it. From reading the code. The fix is to ignore the second click there too. ([report](reports/057.md))
- `DictationPage.tsx`: While the speech model's download waits for Wi-Fi and the page stays open, a switch straight between Low Data Mode Wi-Fi and mobile data keeps the old wording. "Download Now" can then fetch 712 MB over mobile data without saying so; the other way round, the page says it waits for Wi-Fi while on Wi-Fi. Opening the page again puts it right. The fix is to read the network as a subscription, or to have the store announce such a change. ([report](reports/059.md))
- `AllDayLane.tsx`: A double click acted on what its first click had brought under the pointer: the next to-do was ticked too, or a new event was made on another day. ([report](reports/091.md))
- `AllDayLane.tsx`: Rare: with a folded list of two to-dos, tick one, untick it, press Escape: the focus goes to the page, not the chip. ([report](reports/091.md))
- `TimedEventBlock.tsx`: A double click acted on what its first click had brought under the pointer: in a narrow window another day's event opened. ([report](reports/091.md))
- `TimedEventBlock.tsx`: Rare: a click without a press (as VoiceOver sends) on a timed event opens a new event instead of it; Return opens it. A fix gives the block a click handler for that case. ([report](reports/091.md))
- `TimedEventBlock.tsx`: Rare: on a crowded day, dragging a long event over midnight leaves its title on the other day until it is let go; nothing is lost. ([report](reports/091.md))
- `ReadCodePanel.tsx`: Paste a settings code that cannot be read, then a text that is no code, then the first code again: the message stays "That isn’t a Maytide code" instead of saying the code is damaged. In the same way, a good code whose preview failed for a passing reason is not tried again when pasted again, only after closing and opening the reader. Nothing is lost. The fix is to let a paste always read, and keep only the camera from trying the same code twice. ([report](reports/061.md))
- `SettingsCodeCard.tsx`: If the app cannot read its own settings when Show Code is pressed, the card says "Reading these settings…" with no error and no way to try again, until a setting changes or the read is made anew. The fix is to hand the failure on from useSettingsCode (packages/app-state/src/settingsCode.ts, shared with the iPhone) and show it with Try again. ([report](reports/061.md))
- `EventInspector.tsx`: A reply or a delete that could not be stored shows a message, and it stays after the next try worked, until the panel is closed. Nothing is lost. The fix is to clear the message when a new try starts, in editorModel.ts, two lines. ([report](reports/063.md))
- `LocationsSection.tsx`: Clear location cache says nothing when it fails: the button just comes back. That takes a local database that cannot be written, and pressing it again retries. The fix is to show the error under the button, a few lines. ([report](reports/066.md))
- `LessonBanner.tsx`: In the Create lesson, after the phrases model's download failed and with the speech model never asked for, a double tap on Try Again can also press Download Speech Model, which comes up partly in the same place: 712 MB are then fetched, over Wi-Fi only. Turning the speech model off in Settings › Dictation stops it. The fix is to ignore a tap in that button's first half second, as #604 does for mobile data. ([report](reports/067.md))
- `calendarNavigation.ts`: iPhone, week view, on another week than today's: swipe and press Today within about 0.2 s, while the swipe still settles. The calendar can go back to the week swiped to, and "+" then starts on a day that is not on screen. Pressing Today again helps. The fix is to keep the focused day and the week's first day in one state, and to drop a swipe's late page change, as noted for DayTimeline.tsx. ([report](reports/075.md))
- `Copyable.tsx`: Press Copy again while it says Copied, and the word goes away two seconds after the first press; if the text changes meanwhile, Copied stands over a text that was not copied. Nothing is lost. The fix is one timer that starts over, and a Copied that remembers its text. ([report](reports/077.md))
- `GroupedList.tsx`: Open the app offline with no kept copy of the account's photo: the account button shows the initial until the app is started again, also once online. Nothing else is affected. The fix is to try the photo again when the app comes back to the front. ([report](reports/080.md))
- `BirthdayDetail.tsx`: Leave a birthday's sheet open past midnight: its countdown ("In 3 days") can stay at yesterday's number until it is opened again. The fix is one line, the app's current day (`useToday`), as on the Mac. ([report](reports/080.md))
- `CodeScanner.tsx`: With the camera on, paste a settings code and cancel or fail its import, then hold the same code before the camera: nothing happens, and there is no button to start over until the page is left and opened again. Pasting it again works. The fix is to stop the camera when a code from elsewhere is read, so Scan is a fresh start. ([report](reports/081.md))
- `SettingsCodePanel.tsx`: If the iPhone cannot read its own settings, the page says "Reading these settings…" with no error and no way to try again. From reading the code; the Mac's card does the same. The fix is to hand the failure on from useSettingsCode (packages/app-state/src/settingsCode.ts) and show it with Try again. ([report](reports/081.md))
- `GettingStartedCard.tsx`: Leave the Getting started card's menu open, take the card away in the Settings window (or tick its last lesson) and bring it back there: the menu is open again by itself. A click beside it closes it. The fix is to keep the menu's state in the open card, so that it goes with it. ([report](reports/083.md))
- `tasks.tsx`: Left open, elsewhere: in the all-day lane and the month view, a day's only late or undated task moves below the others when ticked, so a double tap can tick a second one. Read in the code, not tried. Unticking helps. The fix is the same guard on those checkboxes and titles. ([report](reports/085.md))
- `useTaskDrag.ts`: A second finger that taps another task during a drag hides the drag's ghost and stops the scrolling at the edge; the first drag still lands. The fix is for each pan to track whether the drag is its own, as useLaneDraft does. ([report](reports/087.md))
- `MonthView.tsx`: A double click acted on what its first click had brought under the pointer: a double click on a day opened it and a new event with it, and one on a checkbox ticked the next to-do. ([report](reports/091.md))

## Checked (191)

| File | Result | Checked | Code | PR |
| --- | --- | --- | --- | --- |
| `packages/app-state/src/threadEditor.ts` | checked by its PR | | | [#606](https://github.com/nikgraf/calendar/pull/606) |
| `apps/ios/src/ui/EditorHost.tsx` | checked by its PR | | | [#606](https://github.com/nikgraf/calendar/pull/606) |
| `apps/desktop/renderer/calendar/useEventDrag.ts` | checked by its PR | | | [#612](https://github.com/nikgraf/calendar/pull/612) |
| `packages/app-state/src/draftThread.ts` | checked by its PR | | | [#606](https://github.com/nikgraf/calendar/pull/606) |
| `apps/desktop/renderer/calendar/CalendarApp.tsx` | checked by its PR | | | [#616](https://github.com/nikgraf/calendar/pull/616) |
| `apps/desktop/renderer/calendar/useMonthScroll.ts` | [fixed](reports/006.md) | 2026-12-26 | `2a8373f6` | [#547](https://github.com/nikgraf/calendar/pull/547) |
| `apps/ios/src/ui/MonthGrid.tsx` | [rare bug](reports/088.md) | 2026-12-30 | `8f3110d5` |  |
| `apps/desktop/renderer/calendar/useWheelPan.ts` | fixed | 2026-12-24 | `2d97e5b9` | [#530](https://github.com/nikgraf/calendar/pull/530) |
| `packages/app-state/src/hooks.ts` | checked by its PR | | | [#599](https://github.com/nikgraf/calendar/pull/599) |
| `apps/desktop/renderer/onboarding/SetupDialog.tsx` | checked by its PR | | | [#587](https://github.com/nikgraf/calendar/pull/587) |
| `apps/ios/src/ui/AskScreen.tsx` | checked by its PR | | | [#564](https://github.com/nikgraf/calendar/pull/564) |
| `apps/ios/src/ui/EventEditSheet.tsx` | checked by its PR | | | [#606](https://github.com/nikgraf/calendar/pull/606) |
| `apps/desktop/renderer/calendar/panel/useViewSwitch.ts` | fixed | 2026-12-23 | `90a4395b` | [#514](https://github.com/nikgraf/calendar/pull/514) |
| `apps/desktop/renderer/calendar/panel/SearchPanel.tsx` | [fixed](reports/013.md) | 2026-12-26 | `9f6fd778` | [#553](https://github.com/nikgraf/calendar/pull/553) |
| `apps/ios/src/ui/settings/SettingsContext.tsx` | [fixed](reports/070.md) | 2026-12-29 | `b2e75820` | [#610](https://github.com/nikgraf/calendar/pull/610) |
| `apps/ios/src/ui/assistant/useViewSwitch.ts` | [rare bug](reports/012.md) | 2026-12-26 | `92a46e7b` |  |
| `apps/ios/src/ui/settings/useSettingsTransfer.ts` | [correct](reports/032.md) | 2026-12-28 | `9193e479` |  |
| `apps/desktop/renderer/calendar/assistant/AssistantView.tsx` | [fixed](reports/014.md) | 2026-12-26 | `200bc2ca` | [#554](https://github.com/nikgraf/calendar/pull/554) |
| `apps/desktop/renderer/ui/SlidingColumn.tsx` | [rare bug](reports/015.md) | 2026-12-26 | `2d6766ef` |  |
| `packages/app-state/src/findTimeModel.ts` | fixed | 2026-12-23 | `345d7f92` | [#519](https://github.com/nikgraf/calendar/pull/519) |
| `apps/desktop/renderer/BirthdayReminderList.tsx` | checked by its PR | | | [#599](https://github.com/nikgraf/calendar/pull/599) |
| `apps/ios/src/ui/DayTimeline.tsx` | [fixed](reports/016.md) | 2026-12-26 | `473e814d` | [#556](https://github.com/nikgraf/calendar/pull/556) |
| `apps/desktop/renderer/calendar/panel/EditorPanel.tsx` | checked by its PR | | | [#613](https://github.com/nikgraf/calendar/pull/613) |
| `apps/desktop/renderer/calendar/panel/TaskInbox.tsx` | checked by its PR | | | [#617](https://github.com/nikgraf/calendar/pull/617) |
| `apps/desktop/renderer/calendar/WeekView.tsx` | [fixed](reports/089.md) | 2026-12-30 | `29300dd4` | [#620](https://github.com/nikgraf/calendar/pull/620) |
| `apps/desktop/renderer/agents/AgentsSection.tsx` | checked by its PR | | | [#596](https://github.com/nikgraf/calendar/pull/596) |
| `apps/desktop/renderer/MirrorsSection.tsx` | checked by its PR | | | [#565](https://github.com/nikgraf/calendar/pull/565) |
| `packages/app-state/src/notices.ts` | checked by its PR | | | [#545](https://github.com/nikgraf/calendar/pull/545) |
| `apps/desktop/renderer/ai/assistantModel.ts` | [rare bug](reports/023.md) | 2026-12-27 | `c12b7e90` |  |
| `apps/ios/src/ui/settings/DiagnosticsPage.tsx` | [fixed](reports/065.md) | 2026-12-29 | `602f4494` | [#604](https://github.com/nikgraf/calendar/pull/604) |
| `apps/desktop/renderer/calendar/panel/AskPanel.tsx` | [fixed](reports/025.md) | 2026-12-27 | `ad612e8a` | [#564](https://github.com/nikgraf/calendar/pull/564) |
| `apps/desktop/renderer/calendar/useSlotDrag.ts` | [fixed](reports/038.md) | 2026-12-28 | `f105b7b4` | [#576](https://github.com/nikgraf/calendar/pull/576) |
| `apps/ios/src/ui/settings/SpeechSpikePage.tsx` | [rare bug](reports/073.md) | 2026-12-30 | `fe32306b` |  |
| `apps/desktop/renderer/ModelSection.tsx` | [fixed](reports/034.md) | 2026-12-28 | `f84b8c34` | [#574](https://github.com/nikgraf/calendar/pull/574) |
| `apps/desktop/renderer/settingsCode/useQrCamera.ts` | [fixed](reports/035.md) | 2026-12-28 | `4ed22196` | [#575](https://github.com/nikgraf/calendar/pull/575) |
| `packages/app-state/src/createdItem.ts` | [correct](reports/036.md) | 2026-12-28 | `9193e479` |  |
| `packages/app-state/src/editorKinds.ts` | checked by its PR | | | [#606](https://github.com/nikgraf/calendar/pull/606) |
| `apps/ios/src/assistantRuntime.ts` | [rare bug](reports/037.md) | 2026-12-28 | `9193e479` |  |
| `apps/ios/src/ui/settings/DictationLanguagePage.tsx` | checked by its PR | | | [#601](https://github.com/nikgraf/calendar/pull/601) |
| `apps/ios/src/ui/settings/MirrorEditSheet.tsx` | checked by its PR | | | [#565](https://github.com/nikgraf/calendar/pull/565) |
| `apps/ios/src/ui/settings/ModelChoiceSection.tsx` | [fixed](reports/043.md) | 2026-12-28 | `62be3293` | [#580](https://github.com/nikgraf/calendar/pull/580) |
| `packages/app-state/src/askThread.ts` | fixed | 2026-12-23 | `58aa0c63` | [#518](https://github.com/nikgraf/calendar/pull/518) |
| `apps/ios/src/modelChoice.ts` | [rare bug](reports/040.md) | 2026-12-28 | `9193e479` |  |
| `packages/app-state/src/inviteeField.ts` | fixed | 2026-12-24 | `5005262f` | [#524](https://github.com/nikgraf/calendar/pull/524) |
| `apps/desktop/renderer/DictationSection.tsx` | [rare bug](reports/074.md) | 2026-12-30 | `fe32306b` |  |
| `apps/ios/src/ui/CalendarScreen.tsx` | [fixed](reports/051.md) | 2026-12-28 | `ea258a40` | [#586](https://github.com/nikgraf/calendar/pull/586) |
| `apps/desktop/renderer/calendars/CalendarDialogs.tsx` | checked by its PR | | | [#565](https://github.com/nikgraf/calendar/pull/565) |
| `apps/desktop/renderer/SettingsFileSection.tsx` | [rare bug](reports/044.md) | 2026-12-28 | `3a6f0f4e` | [#581](https://github.com/nikgraf/calendar/pull/581) |
| `apps/desktop/renderer/ui/Popover.tsx` | [correct](reports/045.md) | 2026-12-28 | `33ea2b8c` | [#582](https://github.com/nikgraf/calendar/pull/582) |
| `apps/ios/src/parakeetRuntime.ts` | checked by its PR | | | [#601](https://github.com/nikgraf/calendar/pull/601) |
| `apps/ios/src/ui/settingsCode/useCodeReader.ts` | fixed | 2026-12-24 | `1b2ce902` | [#523](https://github.com/nikgraf/calendar/pull/523) |
| `packages/app-state/src/loaded.ts` | [correct](reports/047.md) | 2026-12-28 | `cceb4c09` |  |
| `apps/desktop/renderer/calendar/assistant/MicButton.tsx` | [fixed](reports/048.md) | 2026-12-28 | `64f034b4` | [#584](https://github.com/nikgraf/calendar/pull/584) |
| `apps/desktop/renderer/calendar/TaskFoldPopover.tsx` | [rare bug](reports/049.md) | 2026-12-28 | `b20f97a1` | [#583](https://github.com/nikgraf/calendar/pull/583) |
| `packages/app-state/src/quickAddModel.ts` | checked by its PR | | | [#541](https://github.com/nikgraf/calendar/pull/541) |
| `apps/ios/src/ui/assistant/AssistantView.tsx` | [fixed](reports/052.md) | 2026-12-28 | `7d63d19f` | [#590](https://github.com/nikgraf/calendar/pull/590) |
| `apps/ios/src/ui/TaskCheck.tsx` | [fixed](reports/054.md) | 2026-12-29 | `2b9d37c3` | [#593](https://github.com/nikgraf/calendar/pull/593) |
| `apps/desktop/renderer/calendar/useLaneDrag.ts` | [correct](reports/049.md) | 2026-12-28 | `b20f97a1` | [#583](https://github.com/nikgraf/calendar/pull/583) |
| `apps/desktop/renderer/ContactsSection.tsx` | checked by its PR | | | [#587](https://github.com/nikgraf/calendar/pull/587) |
| `apps/ios/src/ui/RouteFade.tsx` | [correct](reports/051.md) | 2026-12-28 | `ea258a40` | [#586](https://github.com/nikgraf/calendar/pull/586) |
| `apps/ios/src/ui/SearchScreen.tsx` | checked by its PR | | | [#537](https://github.com/nikgraf/calendar/pull/537) |
| `packages/app-state/src/draftAtoms.ts` | [correct](reports/047.md) | 2026-12-28 | `cceb4c09` |  |
| `apps/desktop/renderer/CaptureHint.tsx` | [rare bug](reports/041.md) | 2026-12-28 | `a353c9bb` | [#578](https://github.com/nikgraf/calendar/pull/578) |
| `apps/desktop/renderer/PrivacySection.tsx` | [fixed](reports/044.md) | 2026-12-28 | `3a6f0f4e` | [#581](https://github.com/nikgraf/calendar/pull/581) |
| `apps/ios/src/ui/assistant/AssistantBar.tsx` | [correct](reports/052.md) | 2026-12-28 | `7d63d19f` | [#590](https://github.com/nikgraf/calendar/pull/590) |
| `apps/ios/src/ui/settings/ModelSpikePage.tsx` | [rare bug](reports/042.md) | 2026-12-28 | `cd82b06e` | [#579](https://github.com/nikgraf/calendar/pull/579) |
| `apps/desktop/renderer/calendar/panel/useStepKeys.ts` | [rare bug](reports/053.md) | 2026-12-28 | `40cecb30` |  |
| `apps/ios/src/ui/DraggableEventBlock.tsx` | [rare bug](reports/090.md) | 2026-12-30 | `cea56346` |  |
| `apps/ios/src/ui/setup/SetupCopied.tsx` | checked by its PR | | | [#610](https://github.com/nikgraf/calendar/pull/610) |
| `packages/app-state/src/captureModel.ts` | [correct](reports/055.md) | 2026-12-29 | `36b1428a` | [#592](https://github.com/nikgraf/calendar/pull/592) |
| `packages/app-state/src/editorModel.ts` | checked by its PR | | | [#606](https://github.com/nikgraf/calendar/pull/606) |
| `packages/app-state/src/invitations.ts` | checked by its PR | | | [#598](https://github.com/nikgraf/calendar/pull/598) |
| `apps/desktop/renderer/calendar/panel/LessonPanel.tsx` | [rare bug](reports/053.md) | 2026-12-28 | `40cecb30` |  |
| `packages/app-state/src/oneWrite.ts` | [correct](reports/055.md) | 2026-12-29 | `36b1428a` | [#592](https://github.com/nikgraf/calendar/pull/592) |
| `apps/desktop/renderer/agents/AgentApprovalDialog.tsx` | [fixed](reports/056.md) | 2026-12-29 | `ba75a014` | [#596](https://github.com/nikgraf/calendar/pull/596) |
| `apps/desktop/renderer/calendar/ConflictBanner.tsx` | [fixed](reports/038.md) | 2026-12-28 | `f105b7b4` | [#576](https://github.com/nikgraf/calendar/pull/576) |
| `apps/ios/src/ui/settings/NotificationSettings.tsx` | [correct](reports/043.md) | 2026-12-28 | `62be3293` | [#580](https://github.com/nikgraf/calendar/pull/580) |
| `packages/app-state/src/search.ts` | checked by its PR | | | [#550](https://github.com/nikgraf/calendar/pull/550) |
| `apps/desktop/renderer/ai/parakeetModel.ts` | checked by its PR | | | [#594](https://github.com/nikgraf/calendar/pull/594) |
| `apps/desktop/renderer/AssistantSessionsSection.tsx` | [rare bug](reports/057.md) | 2026-12-29 | `aa45f2c6` | [#595](https://github.com/nikgraf/calendar/pull/595) |
| `apps/desktop/renderer/calendar/AllDayLane.tsx` | [fixed](reports/091.md) | 2026-12-30 | `4831fde1` | [#622](https://github.com/nikgraf/calendar/pull/622) |
| `apps/desktop/renderer/AccountsView.tsx` | checked by its PR | | | [#565](https://github.com/nikgraf/calendar/pull/565) |
| `apps/desktop/renderer/AppleCalendarSection.tsx` | [fixed](reports/057.md) | 2026-12-29 | `aa45f2c6` | [#595](https://github.com/nikgraf/calendar/pull/595) |
| `apps/desktop/renderer/calendar/TimedEventBlock.tsx` | [fixed](reports/091.md) | 2026-12-30 | `4831fde1` | [#622](https://github.com/nikgraf/calendar/pull/622) |
| `apps/desktop/renderer/RemindersSection.tsx` | [fixed](reports/057.md) | 2026-12-29 | `aa45f2c6` | [#595](https://github.com/nikgraf/calendar/pull/595) |
| `apps/desktop/renderer/settingsCode/CodeImportDialog.tsx` | [rare bug](reports/035.md) | 2026-12-28 | `4ed22196` | [#575](https://github.com/nikgraf/calendar/pull/575) |
| `apps/desktop/renderer/ui/FocusTrap.tsx` | [fixed](reports/045.md) | 2026-12-28 | `33ea2b8c` | [#582](https://github.com/nikgraf/calendar/pull/582) |
| `apps/ios/src/settingsCodeInbox.ts` | [rare bug](reports/037.md) | 2026-12-28 | `9193e479` |  |
| `apps/ios/src/ui/EventDetailSheet.tsx` | checked by its PR | | | [#606](https://github.com/nikgraf/calendar/pull/606) |
| `apps/desktop/renderer/calendar/panel/SearchOrAsk.tsx` | checked by its PR | | | [#564](https://github.com/nikgraf/calendar/pull/564) |
| `apps/desktop/renderer/onboarding/enabled.ts` | [correct](reports/060.md) | 2026-12-29 | `8fee748d` |  |
| `apps/desktop/renderer/settingsCode/ReadCodePanel.tsx` | [rare bug](reports/061.md) | 2026-12-29 | `8fee748d` |  |
| `apps/ios/src/ui/settings/MirrorPage.tsx` | [fixed](reports/024.md) | 2026-12-27 | `c8d66241` | [#563](https://github.com/nikgraf/calendar/pull/563) |
| `apps/ios/src/ui/TaskDetailSheet.tsx` | [rare bug](reports/054.md) | 2026-12-29 | `2b9d37c3` | [#593](https://github.com/nikgraf/calendar/pull/593) |
| `packages/app-state/src/latest.ts` | [correct](reports/036.md) | 2026-12-28 | `9193e479` |  |
| `packages/app-state/src/locationField.ts` | [fixed](reports/039.md) | 2026-12-28 | `e472b718` | [#577](https://github.com/nikgraf/calendar/pull/577) |
| `apps/desktop/renderer/calendar/DeleteConfirm.tsx` | [correct](reports/058.md) | 2026-12-29 | `2c88171e` | [#597](https://github.com/nikgraf/calendar/pull/597) |
| `apps/desktop/renderer/calendar/panel/EventInspector.tsx` | [fixed](reports/063.md) | 2026-12-29 | `81b6256d` | [#598](https://github.com/nikgraf/calendar/pull/598) |
| `apps/desktop/renderer/SettingsWindow.tsx` | [correct](reports/066.md) | 2026-12-29 | `950ce455` | [#605](https://github.com/nikgraf/calendar/pull/605) |
| `apps/ios/src/ui/lesson/LessonFrame.tsx` | [correct](reports/067.md) | 2026-12-29 | `3d869da8` |  |
| `packages/app-state/src/action.ts` | [correct](reports/075.md) | 2026-12-30 | `fe32306b` |  |
| `packages/app-state/src/calendarNavigation.ts` | [rare bug](reports/075.md) | 2026-12-30 | `fe32306b` |  |
| `apps/desktop/renderer/BirthdayRemindersSection.tsx` | [fixed](reports/066.md) | 2026-12-29 | `950ce455` | [#605](https://github.com/nikgraf/calendar/pull/605) |
| `apps/desktop/renderer/calendar/assistant/PlaceMap.tsx` | [correct](reports/048.md) | 2026-12-28 | `64f034b4` | [#584](https://github.com/nikgraf/calendar/pull/584) |
| `apps/desktop/renderer/NoticeStack.tsx` | checked by its PR | | | [#545](https://github.com/nikgraf/calendar/pull/545) |
| `apps/ios/src/ui/settings/CalendarPage.tsx` | checked by its PR | | | [#565](https://github.com/nikgraf/calendar/pull/565) |
| `apps/ios/src/ui/settings/DictationPage.tsx` | checked by its PR | | | [#601](https://github.com/nikgraf/calendar/pull/601) |
| `apps/desktop/renderer/calendar/assistant/AssistantGuide.tsx` | [nothing to model](reports/048.md) | 2026-12-28 | `64f034b4` | [#584](https://github.com/nikgraf/calendar/pull/584) |
| `apps/desktop/renderer/calendar/InviteeCombobox.tsx` | [fixed](reports/076.md) | 2026-12-30 | `c90f315e` | [#612](https://github.com/nikgraf/calendar/pull/612) |
| `apps/desktop/renderer/calendar/sidebar/CalendarList.tsx` | [fixed](reports/083.md) | 2026-12-30 | `9866c494` | [#616](https://github.com/nikgraf/calendar/pull/616) |
| `apps/desktop/renderer/ui/Copyable.tsx` | [rare bug](reports/077.md) | 2026-12-30 | `d89d443e` | [#613](https://github.com/nikgraf/calendar/pull/613) |
| `apps/ios/app/_layout.tsx` | [correct](reports/078.md) | 2026-12-30 | `fe32306b` |  |
| `apps/ios/src/ui/assistant/MicHalo.tsx` | [correct](reports/079.md) | 2026-12-30 | `fe32306b` |  |
| `apps/ios/src/ui/CaptureBanner.tsx` | [correct](reports/080.md) | 2026-12-30 | `fe32306b` |  |
| `apps/ios/src/ui/settingsCode/SettingsCodePanel.tsx` | [rare bug](reports/081.md) | 2026-12-30 | `0694612b` | [#614](https://github.com/nikgraf/calendar/pull/614) |
| `apps/ios/src/ui/setup/SetupContext.tsx` | [rare bug](reports/082.md) | 2026-12-30 | `fe32306b` |  |
| `apps/ios/src/ui/Toast.tsx` | checked by its PR | | | [#545](https://github.com/nikgraf/calendar/pull/545) |
| `apps/desktop/renderer/ai/assistantSessions.ts` | [correct](reports/023.md) | 2026-12-27 | `c12b7e90` |  |
| `apps/desktop/renderer/Dialog.tsx` | checked by its PR | | | [#596](https://github.com/nikgraf/calendar/pull/596) |
| `apps/ios/src/ui/settingsCode/CodeScanner.tsx` | [rare bug](reports/081.md) | 2026-12-30 | `0694612b` | [#614](https://github.com/nikgraf/calendar/pull/614) |
| `packages/app-state/src/taskEditorModel.ts` | checked by its PR | | | [#606](https://github.com/nikgraf/calendar/pull/606) |
| `apps/desktop/renderer/calendar/TaskDoneToggle.tsx` | [fixed](reports/049.md) | 2026-12-28 | `b20f97a1` | [#583](https://github.com/nikgraf/calendar/pull/583) |
| `apps/ios/src/ui/settings/NewCalendarRow.tsx` | checked by its PR | | | [#565](https://github.com/nikgraf/calendar/pull/565) |
| `apps/desktop/renderer/calendar/gridAnchor.ts` | [correct](reports/058.md) | 2026-12-29 | `2c88171e` | [#597](https://github.com/nikgraf/calendar/pull/597) |
| `apps/desktop/renderer/calendar/MonthView.tsx` | [fixed](reports/091.md) | 2026-12-30 | `4831fde1` | [#622](https://github.com/nikgraf/calendar/pull/622) |
| `apps/desktop/renderer/TimeZonesSection.tsx` | checked by its PR | | | [#605](https://github.com/nikgraf/calendar/pull/605) |
| `apps/ios/src/ui/assistant/SwitchCapsule.tsx` | [correct](reports/079.md) | 2026-12-30 | `fe32306b` |  |
| `apps/ios/src/ui/assistant/useKeyboardInset.ts` | [correct](reports/079.md) | 2026-12-30 | `fe32306b` |  |
| `apps/ios/src/ui/GroupedList.tsx` | [rare bug](reports/080.md) | 2026-12-30 | `fe32306b` |  |
| `apps/ios/src/ui/settings/PrPreviewPage.tsx` | [correct](reports/026.md) | 2026-12-27 | `c12b7e90` |  |
| `apps/ios/src/ui/settings/TimeZonePickerSheet.tsx` | [correct](reports/026.md) | 2026-12-27 | `c12b7e90` |  |
| `apps/ios/src/ui/settings/TimeZonesPage.tsx` | [correct](reports/033.md) | 2026-12-28 | `9193e479` |  |
| `apps/ios/src/ui/settings/UnsyncedPage.tsx` | checked by its PR | | | [#545](https://github.com/nikgraf/calendar/pull/545) |
| `apps/desktop/renderer/calendar/BirthdayDetail.tsx` | [rare bug](reports/076.md) | 2026-12-30 | `c90f315e` | [#612](https://github.com/nikgraf/calendar/pull/612) |
| `apps/desktop/renderer/calendar/sidebar/SyncFooter.tsx` | checked by its PR | | | [#576](https://github.com/nikgraf/calendar/pull/576) |
| `apps/desktop/renderer/calendar/TimedTaskBlock.tsx` | [fixed](reports/076.md) | 2026-12-30 | `c90f315e` | [#612](https://github.com/nikgraf/calendar/pull/612) |
| `apps/desktop/renderer/calendar/usePinnedLane.ts` | [correct](reports/076.md) | 2026-12-30 | `c90f315e` | [#612](https://github.com/nikgraf/calendar/pull/612) |
| `apps/desktop/renderer/EventNotificationsSection.tsx` | [fixed](reports/066.md) | 2026-12-29 | `950ce455` | [#605](https://github.com/nikgraf/calendar/pull/605) |
| `apps/desktop/renderer/LocationsSection.tsx` | [rare bug](reports/066.md) | 2026-12-29 | `950ce455` | [#605](https://github.com/nikgraf/calendar/pull/605) |
| `apps/desktop/renderer/notificationRefusal.ts` | checked by its PR | | | [#605](https://github.com/nikgraf/calendar/pull/605) |
| `apps/desktop/renderer/TaskNotificationsSection.tsx` | [fixed](reports/066.md) | 2026-12-29 | `950ce455` | [#605](https://github.com/nikgraf/calendar/pull/605) |
| `apps/desktop/renderer/theme.ts` | [nothing to model](reports/066.md) | 2026-12-29 | `950ce455` | [#605](https://github.com/nikgraf/calendar/pull/605) |
| `apps/desktop/renderer/update.ts` | [nothing to model](reports/066.md) | 2026-12-29 | `950ce455` | [#605](https://github.com/nikgraf/calendar/pull/605) |
| `apps/desktop/renderer/useMediaQuery.ts` | [correct](reports/074.md) | 2026-12-30 | `fe32306b` |  |
| `apps/ios/app/editor.tsx` | [correct](reports/078.md) | 2026-12-30 | `fe32306b` |  |
| `apps/ios/app/setup/_layout.tsx` | checked by its PR | | | [#537](https://github.com/nikgraf/calendar/pull/537) |
| `apps/ios/src/onboarding.ts` | [nothing to model](reports/040.md) | 2026-12-28 | `9193e479` |  |
| `apps/ios/src/ui/assistant/TuckAway.tsx` | [rare bug](reports/052.md) | 2026-12-28 | `7d63d19f` | [#590](https://github.com/nikgraf/calendar/pull/590) |
| `apps/ios/src/ui/BirthdayDetail.tsx` | [rare bug](reports/080.md) | 2026-12-30 | `fe32306b` |  |
| `apps/ios/src/ui/FlashView.tsx` | [correct](reports/080.md) | 2026-12-30 | `fe32306b` |  |
| `apps/ios/src/ui/invitation/invitationRequests.ts` | [fixed](reports/084.md) | 2026-12-30 | `842fef5f` | [#615](https://github.com/nikgraf/calendar/pull/615) |
| `apps/ios/src/ui/InviteeField.tsx` | [correct](reports/080.md) | 2026-12-30 | `fe32306b` |  |
| `apps/ios/src/ui/LoadingOrb.tsx` | [nothing to model](reports/080.md) | 2026-12-30 | `fe32306b` |  |
| `apps/ios/src/ui/searchHandoff.ts` | [correct](reports/080.md) | 2026-12-30 | `fe32306b` |  |
| `apps/ios/src/ui/settings/AdvancedPage.tsx` | [rare bug](reports/033.md) | 2026-12-28 | `9193e479` |  |
| `apps/ios/src/ui/settings/BirthdayPersonPage.tsx` | checked by its PR | | | [#599](https://github.com/nikgraf/calendar/pull/599) |
| `apps/ios/src/ui/setup/SetupWelcome.tsx` | checked by its PR | | | [#566](https://github.com/nikgraf/calendar/pull/566) |
| `apps/desktop/renderer/agents/CommandLinkLine.tsx` | [correct](reports/056.md) | 2026-12-29 | `ba75a014` | [#596](https://github.com/nikgraf/calendar/pull/596) |
| `apps/desktop/renderer/agents/useAgentsState.ts` | [correct](reports/056.md) | 2026-12-29 | `ba75a014` | [#596](https://github.com/nikgraf/calendar/pull/596) |
| `apps/desktop/renderer/calendar/panel/SearchTokenField.tsx` | [fixed](reports/022.md) | 2026-12-27 | `ff3d3b64` | [#562](https://github.com/nikgraf/calendar/pull/562) |
| `apps/desktop/renderer/calendar/sidebar/UpdateCard.tsx` | [nothing to model](reports/083.md) | 2026-12-30 | `9866c494` | [#616](https://github.com/nikgraf/calendar/pull/616) |
| `apps/desktop/renderer/GoogleRequestsSection.tsx` | checked by its PR | | | [#591](https://github.com/nikgraf/calendar/pull/591) |
| `apps/desktop/renderer/ui/LoadFailed.tsx` | [nothing to model](reports/045.md) | 2026-12-28 | `33ea2b8c` | [#582](https://github.com/nikgraf/calendar/pull/582) |
| `apps/ios/src/ui/settings/GoogleRequestsSection.tsx` | checked by its PR | | | [#591](https://github.com/nikgraf/calendar/pull/591) |
| `apps/ios/src/ui/StartupFailure.tsx` | [correct](reports/080.md) | 2026-12-30 | `fe32306b` |  |
| `apps/desktop/renderer/calendar/sidebar/unsyncedList.ts` | checked by its PR | | | [#545](https://github.com/nikgraf/calendar/pull/545) |
| `apps/desktop/renderer/TimeZonePicker.tsx` | [fixed](reports/066.md) | 2026-12-29 | `950ce455` | [#605](https://github.com/nikgraf/calendar/pull/605) |
| `apps/ios/app/(tabs)/tasks.tsx` | [fixed](reports/085.md) | 2026-12-30 | `98951562` | [#617](https://github.com/nikgraf/calendar/pull/617) |
| `apps/ios/src/ui/assistant/QuestionCard.tsx` | [correct](reports/079.md) | 2026-12-30 | `fe32306b` |  |
| `apps/ios/src/ui/LocationSheet.tsx` | [correct](reports/051.md) | 2026-12-28 | `ea258a40` | [#586](https://github.com/nikgraf/calendar/pull/586) |
| `apps/ios/src/ui/settings/BirthdaysPage.tsx` | checked by its PR | | | [#599](https://github.com/nikgraf/calendar/pull/599) |
| `apps/ios/src/ui/settingsCode/CodePasteField.tsx` | [fixed](reports/081.md) | 2026-12-30 | `0694612b` | [#614](https://github.com/nikgraf/calendar/pull/614) |
| `packages/app-state/src/editorUnsaved.ts` | [rare bug](reports/039.md) | 2026-12-28 | `e472b718` | [#577](https://github.com/nikgraf/calendar/pull/577) |
| `apps/desktop/renderer/calendar/sidebar/GettingStartedCard.tsx` | [rare bug](reports/083.md) | 2026-12-30 | `9866c494` | [#616](https://github.com/nikgraf/calendar/pull/616) |
| `apps/desktop/renderer/CalendarColorButton.tsx` | [fixed](reports/044.md) | 2026-12-28 | `3a6f0f4e` | [#581](https://github.com/nikgraf/calendar/pull/581) |
| `apps/desktop/renderer/onboarding/LessonBanner.tsx` | [correct](reports/060.md) | 2026-12-29 | `8fee748d` |  |
| `apps/desktop/renderer/settingsCode/SettingsCodeCard.tsx` | [rare bug](reports/061.md) | 2026-12-29 | `8fee748d` |  |
| `apps/desktop/renderer/settingsCode/SettingsCodeSection.tsx` | [correct](reports/061.md) | 2026-12-29 | `8fee748d` |  |
| `apps/ios/src/ui/AgendaView.tsx` | checked by its PR | | | [#617](https://github.com/nikgraf/calendar/pull/617) |
| `apps/ios/src/ui/assistant/PlaceMap.tsx` | [correct](reports/079.md) | 2026-12-30 | `fe32306b` |  |
| `apps/ios/src/ui/BirthdayReminderRows.tsx` | checked by its PR | | | [#599](https://github.com/nikgraf/calendar/pull/599) |
| `apps/ios/src/ui/DayColumn.tsx` | [correct](reports/090.md) | 2026-12-30 | `cea56346` |  |
| `apps/ios/src/ui/lesson/LessonBanner.tsx` | [rare bug](reports/067.md) | 2026-12-29 | `3d869da8` |  |
| `apps/ios/src/ui/LocationField.tsx` | [nothing to model](reports/087.md) | 2026-12-30 | `73812782` | [#619](https://github.com/nikgraf/calendar/pull/619) |
| `apps/ios/src/ui/SearchFiltersSheet.tsx` | [correct](reports/087.md) | 2026-12-30 | `73812782` | [#619](https://github.com/nikgraf/calendar/pull/619) |
| `apps/ios/src/ui/settings/MirrorsPage.tsx` | [rare bug](reports/026.md) | 2026-12-27 | `c12b7e90` |  |
| `apps/ios/src/ui/settings/ReadCodePage.tsx` | [correct](reports/033.md) | 2026-12-28 | `9193e479` |  |
| `apps/ios/src/ui/useLaneDraft.ts` | [correct](reports/087.md) | 2026-12-30 | `73812782` | [#619](https://github.com/nikgraf/calendar/pull/619) |
| `apps/ios/src/ui/useTaskDrag.ts` | [fixed](reports/087.md) | 2026-12-30 | `73812782` | [#619](https://github.com/nikgraf/calendar/pull/619) |
| `packages/app-state/src/latched.ts` | [correct](reports/036.md) | 2026-12-28 | `9193e479` |  |
| `packages/app-state/src/searchField.ts` | checked by its PR | | | [#562](https://github.com/nikgraf/calendar/pull/562) |

## Still to check (0), riskiest first

| File | Risk | |
| --- | --- | --- |
