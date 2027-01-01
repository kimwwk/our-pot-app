# Architecture & Design Decisions

## [2027-01-01] Two members of a pot can't get the same name

**Context**: Two people called "Sarah" in one pot can't be told apart on Home, and the AI finds who paid
by name (BUG-008). Nothing stopped a second one from being added.

**Decision**: The form that adds and renames members refuses a name that another member of the pot has.
- Extra spaces, upper or lower case, and another way to write the same letters (an accent stored on its
  own, full-width "Ｋｉｍ") make no difference. Only the comparison ignores them: a name is stored as typed.
- "The Pot" is taken too. People who were removed from the pot and members of other pots don't count.
- A member can always keep their own name. So in a pot that already has two Sarahs, both still work.
- The rule is `isMemberNameTaken` (`lib/data/member-name.ts`), used by `MemberSheet`. That form is the
  only place where a person's name is typed. The AI has no tool for members.
- The form sends a name once. Two quick taps on "Add Member" used to add the person twice.

**Alternatives considered**:
- *A UNIQUE constraint in the database*, as BUG-008 suggests: rejected. It needs a migration that would
  fail on pots that already have two people with one name, and restoring their backups would fail.
- *The same check in `MemberRepository`*: rejected for now, as the form is the only one that would use it.

**Consequences**: A new way to add or rename members has to call `isMemberNameTaken` itself.

## [2026-12-30] Yen totals add up the entries as they are shown

**Context**: A pot that switched to yen can hold amounts with a fraction, such as ¥1,000.40. The list
shows ¥1,000, but totals added up the exact amounts and rounded the result: two of those and a ¥500
top-up read "+¥2,501" above entries that make ¥2,500. More entries can be more yen off.

**Decision**: In a currency without decimals (yen, won), every total adds up each entry as it is shown.
- In SQL with `shownAmountSql` (`TransactionRepository.ts`), in the month bar with `shown`
  (`member-balances.ts`). That covers Home, the list of pots, Transactions and a member's sheet.
- Nothing stored changes, also not the balance the triggers keep. `AccountRepository` corrects that
  balance when it reads a pot. Back in a currency with decimals, a pot shows its exact amounts again.
- Pots in other currencies run the same queries as before.

**Alternatives considered**:
- *Round the stored amounts once*: rejected. It changes the user's records and cannot be undone.
- *Show the fraction for these entries*: rejected. Yen has none.

**Consequences**: A total can differ from the exact stored sum by up to half a yen per entry with a
fraction. A new total has to use one of the two functions.

## [2026-12-30] Dollar signs are those of 2.1.1 again

**Context**: #16 gave every currency its short sign, so a pot in US dollars and
one in Canadian dollars both showed "$" in the list of pots, and yen and yuan
both showed "¥". 2.1.1 told them apart, and the screens of 2.1.1 are the design.

**Decision**: every place shows the sign 2.1.1 showed there.

| Where | USD | CAD | AUD |
|---|---|---|---|
| Amounts, on every screen | US$ | CA$ | A$ |
| Typing an amount: the amount itself, the quick amounts, "Add", "Save" and the message after adding a contribution | $ | CAD | AUD |
| Currency picker | $ | C$ | A$ |

GBP and EUR never changed. The currencies added after 2.1.1 keep their short
sign (¥, $, kr) on the screens of one pot. In the list of pots they show Intl's
full sign (JP¥, CN¥, HK$, SEK), so no two currencies look the same there. The
line that says what an amount becomes when a pot's currency changes does the
same: "JP¥1,500 becomes CN¥1,500".

The longer sign made the balance on Home smaller, because amounts shrink to fit
their box. The rule now counts its cents as half, as they are drawn at half the
size: US$1,200.00 is 46.9px at 360px wide, not 40.5px (49.5px with "$" and the
old rule, and always 60px in 2.1.1).

**Alternatives**: the full sign everywhere for every currency is less code, but
a yen pot would show JP¥ on every screen, which no version ever did.

**Consequences**: a pot in a currency added after 2.1.1 can show one sign in the
list (JP¥) and a shorter one on its own screens (¥).

## [2026-12-30] An emulator test fails when the app crashed, even if the test went on

**Context**: The emulator tests look for the app's page again when Android rebuilt or closed the app (see
2026-12-19). After a real crash of the app they do the same, so a test could pass and hide the crash.

**Decision**: After each test, `failOnCrashAndSaveDiagnostics()` (`e2e/android/diagnostics.ts`) reads Android's own
log. Android writes one event for each crash (`am_crash`) and for each time an app stopped responding (`am_anr`),
with the name of the app. A test with such an event for our app fails, with those lines and the stack trace in the
message. `watch-for-crashes.ts` empties that log before the first test and reads it once more after the last one.

**Alternatives**: `dumpsys activity exit-info` also lists crashes, but Android 10 does not have it, and Android
forgets the list when the app is uninstalled, which most tests do. One check at the end of the run would be enough
to fail it, but would not say in which test the app crashed.

**Consequences**:
- Crashes of other apps, and Android closing our app for another reason (`DEPENDENCY DIED`, low memory), do not
  fail a test.
- In the upgrade check, a crash of the old version is only attached to the report: the new version cannot fix it,
  and it would block a beta. It only fails the check when the test cannot go on after it.
- A new spec must call `failOnCrashAndSaveDiagnostics()` after each test. If it does not, a crash still fails the
  run at the end.

## [2026-12-25] A slow backup does not hold up the app, and there is one at a time

**Context**: On Android 10 and older the app copies a backup to the place the user chose (see 2026-12-19).
It did that on the one thread that Capacitor has for all plugins, the database too. With a slow cloud app,
nothing could be read or saved until the copy ended. That also kept a second backup from replacing the
temporary file that the first one was still being copied from.

**Decision**:
- `SaveFilePlugin` copies on a thread of its own. Only the answer goes through Capacitor's thread.
- One backup at a time (`backup-progress.ts`). While one is being made, the Backup screen shows "Creating
  backup...", also after the user went to another tab and came back, and then how that backup ended.
- A copy can outlive the page that asked for it: Android can close the app behind the save screen. So a page
  that starts asks the plugin to say when no copy is running (`waitForCopy`), and makes no backup before that.
- A backup that ends while the Backup screen is closed is told in a message, also when it was saved but not
  checked. A new backup takes that message away, or it would seem to be about the new one. This is the same
  after Android closed the app: the Backup screen never opens by itself.

**Alternatives considered**:
- *A temporary file with another name for each backup*: rejected. Two backups could then run at once, with
  messages that do not say which one they are about, and files left behind would add up.
- *Open the Backup screen with the result after Android closed the app*, as before: rejected. The app no longer
  stands still until the result comes, so the user can be in a form by then. The screen opened under it, unseen,
  and took the taps.

**Consequences**:
- With a place that never answers, the button stays on "Creating backup..." until Android ends the app, and the
  app does not say so. There is no time limit, because a copy that was given up could still be writing.
- The Android 10 test stops the process behind "Downloads" for a moment to play a slow cloud app.

## [2026-12-22] The page ends where the phone's keyboard starts

**Context**: The keyboard covered the text box in use (BUG-001). The app draws behind the status bar: the
status bar plugin asks for it, and since Android 15 every app does. Android then no longer makes the page
smaller for the keyboard. Capacitor 8 does that itself only on Android 15 and newer, and only for a page with
`viewport-fit=cover`.

**Decision**: `MainActivity` makes the page end above the keyboard, on every Android version. The bottom bar is
hidden while the keyboard is open. It was behind the keyboard before, and would now cover the text box. A sheet scrolls
as a whole while the keyboard is open, or a narrow phone has no room left for the form.

**Alternatives considered**:
- *`viewport-fit=cover`*: rejected. It moves the header down while the keyboard is closed, and does nothing
  before Android 15.
- *`overlaysWebView: false`*: rejected. It changes how the top of every screen looks, and does nothing since
  Android 15.
- *The Capacitor Keyboard plugin*: rejected. One more dependency for the few lines this takes.

**Consequences**: A bar at the bottom of a screen needs the same rule as `BottomNav` (`keyboard:hidden`). `e2e/android/keyboard.spec.ts`
checks the text boxes with the real keyboard on Android 10, 14 and 16.

## [2026-12-20] The design of 2.1.1 is back, and a change that users see needs a reason

**Context**: The 2.1.2 betas changed screens that nobody had asked to change: the members on Home, their
words, the way to add people, and one person's sheet. The owner thought those screens through for 2.1.1,
and finds the new ones worse.

**Decision**: 2.1.1 is the design. A difference that users see stays only for a concrete reason: a bug, or
something the owner asked for.
- Home shows the members as before: what each one topped up, a bar to compare, and a card marked "Low" with
  "Needs to top up". The words "Total Balance" and "remaining" are back.
- The Members page is gone. "Manage Members" in Settings opens the list of people, and a tap there opens the
  person's sheet with "Contributed", "To Reimburse" and the last five entries.
- Fixed bugs stay fixed. "Low" means that the balance is below zero (`lib/data/member-balances.ts`), not that
  the top-ups are under half the average. A member the pot owes reads "To be paid back", not "Owes".
- The month bar shows six months before this one and five after it, as before, and more when an entry is
  further away.
- The list of pots says how many people each pot has, as before. The number is counted in the database when the
  list opens: 2.1.1 only knew the members of the open pot, and counted The Pot itself as one.

**Alternatives considered**:
- *Keep the Members page and put only Home back*: rejected. It says the same thing in other words and numbers.
- *Build 2.1.1's screens again without the fixes*: rejected. Home said that people owed money the pot owed them.

**Consequences**: How the numbers are worked out is no longer explained in the app. A pull request that changes
how a screen looks says why.

## [2026-12-20] Members is a page that Home and Settings open, not a fifth tab

**Replaced** by "The design of 2.1.1 is back" (2026-12-20): the page is gone. Still true: the bottom bar has four tabs.

**Context**: The 2.1.2 betas had Members as a fifth tab. The owner does not want a fifth tab: some of it
belongs on Home, and the details behind Settings. 2.1.1 has four tabs.

**Decision**:
- The bottom bar is the one of 2.1.1 again: Home, Transactions, Agent, Settings.
- The Members page keeps its content. It opens from the Members block on Home ("View Details", or a tap on a
  person) and from the row "Members" in Settings. No tab is marked while it is open.
- The back arrow on the page goes one step back in the history, as Android's back button does, so both return
  to the screen the page was opened from.
- Adding, renaming and removing people is behind "Add or Edit" on the Members page. It is the sheet that
  "Manage Members" in Settings opened before. That row is gone: Settings has one row for members.

**Alternatives considered**:
- *Keep "Manage Members" next to "Members" in Settings*: rejected. The two rows look the same, and nobody can
  tell which one to tap.
- *Put add, rename and remove on each person's card*: not done. The card already opens the person's entries.

**Consequences**: Adding a person from Settings takes one tap more than in 2.1.1.

## [2026-12-20] The store listing and What's new are files in this repository

**Context**: The production release sent no release notes, so Google Play showed developer notes. The
listing could only be changed by typing and uploading in Play Console, with no record of what was there
before.

**Decision**: The texts and pictures are in `google-play/`.
- Release Production sends `google-play/whats-new/X.Y.Z.txt`. It takes it from the `develop` commit that
  started the run, because the beta's commit may be older than the file. It shows the text before the owner
  approves.
- The workflow Play listing compares `google-play/listing` with Google Play, and sends it only after the
  owner approves. It uses one Play edit, and commits it only if reading it back gives exactly the files.
- A send fails while Google reviews something else (`ERROR_IF_IN_REVIEW`). Google's own default would
  [cancel that review](https://developers.google.com/android-publisher/api-ref/rest/v3/edits/commit), for
  example the one of a release.
- `play-status.mjs` and `play-listing.mjs` share `play-api.mjs`, so the code that keeps the key out of the
  public logs exists once.

**Alternatives considered**:
- *fastlane supply*: rejected. It can do this, but brings Ruby and many packages into a job that holds the
  production key.
- *Send the listing together with the release*: rejected. A listing change would then need a release, and a
  mistake in one would block the other.

**Consequences**:
- Every production version needs its What's new file before the release starts.
- The production key also needs the permission "Manage store presence".
- Alternative texts of pictures must still be typed in Play Console: the API has no field for them.
- What was live before is kept for 90 days, as an artifact of the run that replaced it.

## [2026-12-19] Restore replaces the data in one transaction, and keeps a safety copy for undo

**Context**: A restore replaced the data without keeping a copy, in separate steps: the SQLite
plugin's import dropped the tables and filled them again, and then the app corrected the
balances. Android closes the app at random moments. Between those steps that left empty tables
or wrong balances. A backup from a newer version, or one without needed columns, was accepted.
After restoring a backup from another phone, the old pot stayed on screen.

**Decision**:
- The app no longer uses the plugin's import. It replaces every row, corrects the balances and
  raises a restore number in one `executeSet` call, which is one transaction. Cut off anywhere,
  SQLite undoes all of it at the next start, so there is nothing to repair. The tables
  themselves stay as they are, so an old backup needs no migration after a restore.
- Before that, the current data is saved in the app's own storage, in
  `safety-copy/before-restore-<number>.json`, and read back. No copy, no restore. The copy that
  counts is the one with the database's own number, so the two can never disagree. Undo restores
  that copy, and can itself be undone. Other copies are deleted.
- Someone who tries one backup after another keeps the copy of their own data, as long as they
  changed nothing in between. Otherwise the second restore would replace it with data that is
  also in the first backup file. If something did change, the older copy goes, and the last step
  before the restore says so, with its date. The screen and the restore use the same check
  (`staysAtNextRestore`). For it, the copy holds a SHA-256 of what the restore put there.
- A copy that is there but cannot be read does not block a restore for good. The last step says that
  it will be deleted, and the user chooses. If reading fails only after they agreed, the restore
  stops, and tells them when they pick the file again. Only a missing file, or one that is not
  valid JSON, counts as no copy.
- A backup is checked completely before anything is touched, and refused with one plain
  sentence. Every column must be there, except those a later migration added (`addedColumns` in
  `migrate.ts`). Wrong balances are not a reason to refuse: they are corrected.
- After a restore every screen starts again, as after a restart.
- The copy is left out of Android's cloud backup and phone-to-phone transfer. The new phone then has
  the data and the restore number but no copy, so undo is not offered until its next restore.
- The plugin's export writes the text "null" as an empty value. A required text is never empty, so
  it is read back as that word. In an optional text it stays empty.

**Alternatives considered**:
- *Keep the plugin's import and repair at the next start*: rejected. It needs a record of how far
  the restore came, and a repair that can itself be cut off.
- *Restore into a second database file and swap the files*: rejected. The swap is several steps,
  and the plugin has the database open.
- *Save the copy as a table in the database*: rejected. It needs a migration, and the copy would
  be in every backup.
- *Keep more than one copy*: rejected. The user would have to choose between dates, and the copies
  take more and more space.

**Consequences**:
- The restore number is SQLite's `PRAGMA user_version`. Nothing else in the app may use it. This
  replaces "Restore resets the database version number and checks the result" (2026-12-19). A
  restore by an older version left it at 1, without a copy, so there is then nothing to undo.
- A migration that adds a column must list it in `addedColumns`. A test fails if it does not.
- The safety copy takes about as much space as a backup file.

## [2026-12-19] The AI hears the decision of a user who left its tab, and rejections are saved

**Context**: The proposal and its card live above the tabs, in `ChangeSetContext`. The conversation
with the AI lived in the Agent tab and was gone when the user opened another tab. The card was still
there when they came back, but nobody was left to tell the AI what they decided. Tests with the real
AI SDK showed, for a user who left and came back:
- *Request Changes*: the card went away, the AI never got the message, "Proposing" stayed, and the
  old suggestion came back on the next card.
- *Approve and Reject*: the entry was saved or left alone as it should be, but the AI was not told.
- *Leaving while the AI was still working*: the same, and the tab looked as if nothing was going on.

Also, a proposal the user rejected stayed saved as `pending_approval`.

**Decision**:
- A conversation is an object of its own, `AgentChat` (`lib/ai/agent-chat.ts`): the AI SDK's chat and
  the request for approval that waits for an answer. `ChangeSetContext` keeps it next to the proposal.
- The Agent tab goes on with the kept conversation if it is unfinished: the AI is working, or there is
  a proposal that is not approved or rejected. Otherwise a visit to the tab starts a new conversation,
  as before.
- A conversation is about the pot that was open when the user wrote the note, also if they open
  another pot while the card waits. A note written in another pot starts a new conversation.
- Reject and Request Changes save the proposal as `rejected` with the time, and for Request Changes
  what the user asked for in `rejection_reason`. Close on a card with nothing left to approve is also
  saved as `rejected`, but the AI is told that nothing was left to change.
- While an approval is being saved, the proposal is `executing` and the card's buttons are off.
- "Proposing" and "Fixing" show only while the AI is working. If it stops without a new card, the tab
  says so. It says only what the app knows: what became of the user's last decision, and that nothing
  is waiting for approval.
- After Approve, Reject or Close the tab says only what became of the changes, until the AI has
  something new. The AI still answers the decision, but the user does not have to wait for that: it
  cannot be stopped, an error is not shown, and a note the user writes ends it.
- An approval that could not be saved is always said, whatever the AI does next: it can correct the
  suggestion, drop it, or keep failing. This stays until the user approves again or does something else,
  also if they were in another tab when it failed. It is said only in one pot: the first one where they
  can see it. That is where they tapped Approve, or the pot they opened while it was being saved.
- "Couldn't draft that, try rephrasing" does not show after a decision that was carried out: what the
  user decided on was drafted.
- While the AI works on anything else there is a Stop button, because a request can hang for as long as
  the connection does, and leaving the tab no longer ends it. After Stop the app does not ask the AI
  again by itself, also if the whole answer was already there.
- A request that failed is shown as "The AI could not be reached.", whatever the reason. The technical
  text is not shown.
- When the user stops a request or it fails, what they typed is kept. A note the AI has not begun to
  answer goes back to the text field, and sending it replaces the unanswered one. Anything else, such
  as what they asked to change, is shown with a Send again button, which goes on with the same
  conversation and draft.
- What the AI had only half said when its answer broke off is taken out of the conversation: the AI
  service can refuse half a thought. Its whole tool calls stay, because they are already in the draft.

**Alternatives**:
- *Keep the chat in the root layout, with `useChat` there*: rejected. The AI SDK, about 420 kB of code,
  would then load at every start of the app, also for users who never open the Agent tab.
- *Keep one conversation until the app closes*: rejected. Each request sends the whole conversation, so
  every new note would cost more.
- *Save the conversation in the database*: not needed for this. A restart still drops a waiting card
  and its conversation, as before.
- *A time limit on requests instead of Stop*: rejected. A slow answer can still be a good one.
- *Put every stopped note back in the text field and undo what the AI did with it*: rejected. The
  draft would have to be undone as well, and a mistake there could bring back an approved change.
- *Tell the AI the decision in a new conversation*: rejected. It would not know what it had suggested,
  or what the user had written.

**Consequences**:
- No database change: the columns were already there. Proposals rejected in older versions stay
  `pending_approval`, because what the user decided was not saved.
- After a request that failed, the AI gets what the user asked to change with Send again or with their
  next note, also after leaving the tab. An approval or rejection it did not hear goes with the next
  note: if the user leaves the tab first, the next visit is a new conversation.
- An unfinished conversation has no limit: it grows with every note until the user approves or rejects.

## [2026-12-19] No advertising ID

**Context**: The app shows no ads, but the Firebase Analytics library adds three advertising
permissions to the built app and reads the phone's advertising ID. Every release from 2.1.0 to
2.1.2-beta.7 has both. On Google Play, collecting the ID has to be shown to users (Data safety), and
using it has to be declared to Google on a separate page.

**Decision**, all in `android/app/src/main/AndroidManifest.xml`:
- `AD_ID` is [removed from the built app](https://developers.google.com/android/reference/com/google/android/gms/ads/identifier/AdvertisingIdClient.Info).
  So are `ACCESS_ADSERVICES_AD_ID` and `ACCESS_ADSERVICES_ATTRIBUTION`, which only give access to
  Android's own [advertising ID](https://developer.android.com/reference/android/adservices/common/AdServicesPermissions)
  and [ad attribution](https://developer.android.com/reference/androidx/privacysandbox/ads/adservices/java/measurement/MeasurementManagerFutures).
- Analytics does not read the advertising ID, and marks what it sends as not for personalised ads
  ([two settings](https://firebase.google.com/docs/analytics/android/configure-data-collection)).
- The Android smoke test reads the permissions of the APK it built and fails if an advertising
  permission is there. A library update can bring one back without any change in our own manifest.
  Release Beta and Release Production run the same check on the AAB, before the upload to Google Play.

**Alternatives considered**:
- *Only remove the permission*: rejected. The library would still ask for the ID and get zeros.
- *Only turn the collection off*: rejected. The permission stays, and Google Play looks at that.
- *Also set the consent settings `ad_storage` and `ad_user_data`*: not done. The advertising ID is
  already off without them. They can also be set in the manifest, but their effect on the numbers was
  not tested.

**Consequences**:
- Events and screens are the same. Users are counted by the app instance ID, which an update keeps.
- Age, gender and interests stay empty in Firebase for versions with this change: Google works them out
  [from the advertising ID](https://support.google.com/analytics/answer/12948931). Country stays.
- The answers on Google Play cover every version that is still live there, so they change only when no
  live version has the advertising ID any more.
- Showing or measuring ads later means undoing this and declaring it on Google Play first.

## [2026-12-19] On Android 10 and older, the user chooses where a backup goes

**Context**: Making a backup failed on Android 10 and older, in every release so far. The app saves the
file in the phone's Documents folder. Until Android 10 that needs a storage permission, and the app
does not have one. The app can be installed from Android 7.

**Decision**:
- There, "Create Backup" opens Android's own save screen
  ([`ACTION_CREATE_DOCUMENT`](https://developer.android.com/training/data-storage/shared/documents-files#create-file)).
  The user picks a folder on the phone or an app such as Google Drive. This needs no permission.
- The screen says "Backup created" only after the app wrote the whole file, read it back and found the
  same content. A cloud app may not allow that, or may give the new content only later. Then the screen
  says that the file was saved but not checked. On the phone itself, other content means a bad file.
- Without a file the screen says that no backup was made, and why. It only calls a file incomplete, by its
  name, when the app had started to write to it: another file the user sees may be a good backup.
- Android can close the app while its save screen is open. Android then still hands the file to the app when
  it starts again, and the app tells the result in a message (`BackupAfterRestart.tsx`).
- Capacitor has no plugin for the save screen, so the app has a small one of its own
  (`SaveFilePlugin.java`). It copies the file from the app's cache, and the app then deletes that copy.
- Nothing changes on Android 11 and newer. The file plugin itself tells the app whether it may write to
  Documents (`userChoosesBackupPlace`).

**Alternatives considered**:
- *Ask for the storage permission*: rejected. It gives access to all files of the user, for one file.
- *Write to the cache and open the share screen*: rejected. Android only tells the app which app was
  picked, not whether that app kept the file. Someone who then cancels in Google Drive would have no
  backup, and the screen could not say so. A phone may also have no app that saves a shared file.
  For a file on the phone, the save screen has no such doubt. For a cloud app it has a smaller one, see below.
- *The app's own folder on the shared storage*: rejected. Android deletes it with the app.
- *The save screen on every Android version*: not done now. It would be one way instead of two, but it
  changes what people on Android 11 and newer are used to.

**Consequences**:
- A cloud app such as Google Drive uploads the file after the app has handed it over
  ([Android's guide for such apps](https://developer.android.com/guide/topics/providers/create-document-provider)).
  Our Pot cannot see whether that upload works, so the screen asks the user to check it in that app.
- A pull request also runs the backup test on Android 10. It does not block merging.
- The emulator of Android 10 has a WebView from 2019, which cannot run the app. The test first installs
  the one of Android 14 (`e2e/android/update-webview.sh`). Real phones get a new one from the Play Store.

## [2026-12-19] Members tab and Home say "left" and "needs to put in"

**Replaced** by "The design of 2.1.1 is back" (2026-12-20): the page and these words are gone.

**Context**: The owner used the Members tab and could not understand it. It used
accounting words: fair share, balance, ahead, owes, own pocket, rounding.

**Decision**:
- Each person is shown like a prepaid card: put in − used = left. The first thing on
  a card is one line, "¥35,839 left" or "Needs to put in ¥13,760". The calculation in
  `lib/data/member-balances.ts` did not change, only the words: "put in" is paid in,
  "used" is the share, "left" is the balance.
- Home and the Members tab show that line with the same component (`MemberLeft`) from
  the same hook (`useMemberBalances`). Home's "Low" label, the top-up amounts beside
  each name and the bar that compared them are gone: they were other numbers than the
  ones on the Members tab.
- "Left in the pot" is Home's total, on both screens. People's amounts add up to the
  money in the pot now. The two differ by what people paid with their own money and is
  not marked as paid back, so the card then says "¥72,718 in the pot now − ¥36,000
  people paid with their own money". It does not say "still to pay back": that amount
  includes expenses marked completed, which the pot may have paid back already. A pot
  below zero says why: "More was used than put in." or "People paid more with their own
  money than the pot has now."
- On Home, "To be paid back ¥23,600, already counted" stands under the line of everyone
  who waits for money, in the same words for all, so that nobody adds the two amounts.
- A removed person who still has entries is marked "No longer in this pot". Below zero
  their card says "Used ¥2,000 more than they put in", without amber: they cannot put
  in any more, so nothing is asked of them. Home leaves removed people out.
- Other cases: "¥0 left, nothing to put in", "Nothing put in yet", "No entries yet. Use
  Add Funds or Expense on Home to start."
- What a reader does not need at first is behind "How this is worked out": money people
  paid themselves counts as put in until the pot pays it back, someone who joined late or
  was removed is counted for the whole time, who used a coin more, and what "marked
  completed" does. "Who owes whom" is gone: each card already says it.
- A tap on a person lists all their entries, not only the last five. The first 20 show
  at once, the rest after "Show all 34 entries". Closing the sheet forgets that choice,
  because a long list is slow to open.

**Alternatives**:
- Show the money in the pot now (¥72,718) as "Left in the pot": people's amounts add up
  to it, but Home would show another number for the same words.
- Change Home's total to the money in the pot now: changes a number people already know.
- Keep Home's top-up amounts with a label: a third number per person, and "put in" on the
  Members tab is a different one.

**Consequences**:
- New text about a person's money uses these words. The test "uses no accounting words"
  fails if an old one comes back on the Members tab.
- The sheet of one person still says "Reimburse", as the entries and the expense form do.

## [2026-12-19] The SQLite plugin's encryption setting is off

**Context**: `androidIsEncryption` was `true` in `capacitor.config.ts`, although the app has always
opened its database unencrypted. With that setting the plugin makes an encrypted settings file at
every start. Android backs the file up, but its key never leaves the phone. After a reinstall, or on
a new phone, Android puts the file back, the plugin cannot read it and does not start, and the app
never opens. Every release up to 2.1.2-beta.6 has this.

**Decision**:
- `androidIsEncryption` is `false`. The plugin then never touches the file, so a phone that is
  already stuck opens again after the update.
- The file is left out of Android's cloud backup and phone-to-phone transfer, as AndroidX asks for
  such files: `backup_rules.xml` for Android 11 and older, `data_extraction_rules.xml` for Android 12
  and newer. Phones that had an older version still have the file.

**Alternatives considered**:
- *Only leave the file out of the backups*: rejected. Phones that are stuck now, and backups made by
  older versions, already hold it.
- *Turn Android's backup off (`allowBackup`)*: not decided here. It is the only copy outside the
  phone for anyone who never made a backup file.

**Consequences**: The setting must be on again, with a way to survive a restored backup, before the
app can encrypt its database. The Android smoke test fails if it is turned on. Backup files made in
the app are not affected: they were never encrypted.

## [2026-12-19] One set of line icons for categories, members and pots

**Context**: Categories and pots showed emoji, which every phone draws in its own
style, and members showed one grey letter, so Mina and Mika looked the same.

**Decision**:
- `lib/constants/icon-sets.ts` holds both sets: 27 category icons and 16 pot icons,
  from Lucide, compiled into the app. Each belongs to a family that sets its colour.
- A picked icon is stored as `lucide:<name>` in the column that held the emoji
  (`categories.icon`, `accounts.emoji`). Nothing stored before is changed: an emoji
  the old pickers offered is shown as its matching icon, any other emoji is shown as
  it is, and text that is neither, or an emoji with words, is shown as the default icon.
- Editing a category or a pot saves an icon only when the user picked one.
- Screens draw icons only through `CategoryIcon`, `PotIcon` and `MemberAvatar`, so
  the stored text never reaches the screen.
- Members have no column for an icon. Their look comes from the order they were added
  to the pot (`Member.position`, worked out in the query, removed members counted):
  8 colours and 7 shapes, plus two letters of the name. A Chinese, Japanese or Korean
  name gives its last two characters, because a family shares the first. The Pot is a
  solid green square with the cat in a pot from the app icon.
- The AI's `getCategories` no longer returns the icon.

**Alternatives**:
- Rewrite the stored emoji: changes the user's records for a change in looks.
- Add a column for members: needs a migration, and nobody has asked to choose.
- A look worked out from the member's name or id: two people in a small pot could get
  the same one, and a look from the name changes with a rename.
- Colour alone to tell members apart: fails for colour-blind users.

**Consequences**:
- A member keeps the same look after a rename or after someone else is removed. The
  order and length of the colour and shape lists in `MemberAvatar.tsx` must not change:
  that would give everybody a new look.
- The colour picker shows only for a category whose emoji is not in the set. A colour
  chosen earlier stays stored, but an icon in the set shows its family's colour.
- A backup made by this version and restored on an older one shows `lucide:...` as
  text there.
- Renaming or removing an entry in `icon-sets.ts` turns stored choices into the
  default icon. Add new ones instead.

## [2026-12-19] Restore resets the database version number and checks the result

**Context**: The SQLite plugin (7.0.2) skips an import, without an error, when the database
already has the version number in the backup file. Backups are always version 1, and the first
restore sets the database to 1. Every later restore on that phone imported nothing and still
said it had worked, in every release since backups were added (v1.1.0).

**Decision**: Before the import, set the database's version number back to 0, the number it has
on a fresh install. After the import, compare every row of every table with the file, and report
success only if they are the same. A pot's balance and `updated_at` are not compared, because
importing changes them. The balances are recalculated before the comparison, so they are right
even if it fails.

**Alternatives considered**:
- *The plugin's `overwrite` option*: rejected. It deletes the database file before it opens the
  new one. Setting the number changes nothing else, so the old data stays until the import starts.
- *A higher version number in every restore*: rejected. The number would mean nothing, and it
  would differ between phones.

**Consequences**: Nothing else in the app may use the database's version number
(`PRAGMA user_version`). Migrations already use the `schema_migrations` table.

## [2026-12-19] The first start is all or nothing, and finishes what 2.1.1 left half done

**Context**: Android can rebuild or close the app seconds after an install. Up to
2.1.1 the first start saved its work in separate steps: a migration, then the
record that it ran; the pot, then "The Pot" member, then each category. Closed
after migration 2 but before its record, every later start failed with "duplicate
column name" and showed a grey placeholder. Closed while the starting data was
written, the rest stayed missing, because a later start skips it once a pot
exists. A test that closes the app after every statement left 8 of the 28 points
broken.

**Decision**:
- A migration and its record are one transaction, and so is all starting data.
  Each is one `executeSet` call. On Android the plugin opens, runs and commits it
  inside that call, so no transaction is left open if the screen is rebuilt
  between two calls. Table changes are undone with the rest. `PRAGMA foreign_keys`
  does nothing inside a transaction, but the plugin already turns it on when it
  opens the database. The emulator smoke test checks this on the real plugin.
- If migration 2's column is there without its record, only the record is added.
- A pot without some of its starting data gets the rest at the next start. A row
  that was never written can be told from a removed one: nothing in any release
  deletes a member or category row, removing only sets `deleted_at`, and starting
  rows share the pot's `created_at`. The rows must be the first ones of the list,
  in the order 2.1.1 wrote them. Any other pot is left alone.
- If the user has made or removed a category with the name of a missing one, ours
  is added as already removed: they see no second one, and the next start finds
  nothing missing, whatever they rename later.
- When the database cannot open, every tab shows "Our Pot couldn't open your data.
  Close the app and open it again. Don't uninstall the app: that deletes your
  records." Reinstalling is the next thing a user would try.

**Alternatives**:
- `beginTransaction` and `commitTransaction` around several calls: a rebuild
  between the calls would leave the transaction open and the database locked.
- A migration 3 that adds the missing rows once: every phone would get a new
  record, also those with nothing to repair.
- Count the starting rows only: the v2.1.1 test data has a pot with five of them
  that was never cut off.

**Consequences**:
- A phone that works today gets no write it did not get before.
- The list of starting categories must not change: pots already on phones are
  compared with it. The tests fail if it does.
- A pot made with "Create New Pot" is still written in separate steps, but a start
  now finishes it the same way.

## [2026-12-19] Fonts are part of the app

**Context**: The interface icons are a font that the app loaded from Google each time
it started. Without internet they could show as words ("settings", "check"). The text
fonts were downloaded from Google during the build (`next/font/google`), and a failed
download has broken a CI build.

**Decision**:
- Both text fonts and the icon font are in `app/fonts/` with their licences and
  sources, and are loaded with `next/font/local`.
- They draw exactly what the app drew before: the same versions and weights, and a
  `unicode-range` with the characters Google serves.
- The icon font uses `display: block`, so an icon is blank until its font is ready
  instead of showing its name.
- `app/__tests__/fonts.test.tsx` fails if the app's source asks Google for a font, and
  `e2e/web/fonts.spec.ts` fails if the built app asks any other server for anything.

**Alternatives**:
- Only the icons in use (a few KB instead of 1.1 MB): an icon added later and missing
  from the file shows as its name, which is the problem being fixed.
- Lucide for every icon: changes how the whole app looks.
- Keep Google's link and cache it on the phone: the first start still needs internet,
  and the phone can drop the cache.

**Consequences**:
- The app is about 1.3 MB larger.
- A new version of a font has to be brought in by hand (`app/fonts/README.md`).

## [2026-12-19] A reload opens the pot chosen last, and a proposal is decided once

**Context**: Saving an approved AI proposal takes a moment, and the user can keep
tapping. Two things went wrong:
- **Switching pots.** A reload loaded the pot that was on screen when it was asked
  for, and made it the open pot again. A user who switched pots while an approval
  was being saved could end on the pot they had left, and add the next expense there.
- **Tapping twice.** A second tap on Approve, Discard or Request Changes ran a
  second decision. The AI could be told that a saved approval had failed, propose
  the same entry again, and a second approval put the money in the ledger twice.

**Decision**:
- `AccountContext` remembers the pot the user chose last, from the moment they tap
  it. `reloadAccount()` loads that pot, and a late result for any other pot is
  ignored. If the new pot cannot be read, the pot on screen stays the open one.
- `ChangeSetContext` keeps the id of the proposal the user decided on. The first tap
  on Approve, Discard or Request Changes takes the decision (`takeDecision`), before
  anything else runs. Later taps on the same proposal do nothing.
- `ChangeSetRepository` also marks a proposal `executing` only while it is
  `pending_approval`, stops if no row changed, and never overwrites `approved`.

**Alternatives**:
- Keep the decision in the Agent tab: lost when the user leaves the tab and comes
  back during a save, while the card is still there.
- Only disable the buttons: that takes effect on the next render, so a quick second
  tap still gets through.
- Only guard the database record: the AI would still be told that a saved approval
  failed.

**Consequences**:
- Every way to change an entry can call `reloadAccount()` without checking which pot
  is open.
- A proposal cannot be decided again, also after its approval failed. The AI
  corrects it and asks again, which makes a new proposal with a new id.
- Every approval depends on the number of changed rows the database plugin returns.
  The emulator smoke test approves a proposal on the real Android plugin.

## [2026-12-19] Emulator tests wait for installs to finish, and run without Play services

**Context**: The emulator tests failed at random, with "Target page, context or
browser has been closed" or "the app never finished starting", and passed on a
re-run. Nothing saved Android's log, so nobody could say whether the app
crashed. Repeating the smoke test on 12 fresh boots failed 5 times. The logs
showed no crash, and two causes:
- **Android rebuilt the app's screen.** The tests opened the app as soon as the
  install command returned. Android tells its own services about a new app after
  that, on a busy emulator up to 25 seconds later. One of them then refreshes the
  app's resource paths, and Android rebuilds the screen if it is already open.
  The page the test was using closed, or Playwright hung while attaching to it.
- **Play services restarted.** About 85 seconds after some boots, Play services
  load new modules and restart. Android's WebView uses their fonts for about 30
  seconds after each app start, and Android closes an app that is using another
  app's provider when that provider's process ends (exit reason
  `DEPENDENCY DIED`).

**Decision**:
- When a test fails, it saves Android's log, its crash buffer, why each process
  of the app ended, the process list, the WebView version, the memory use and the
  screen (`e2e/android/diagnostics.ts`). The artifact is public: the emulator has
  no account, the app holds test data, and these workflows use no secrets.
- `install()` waits until Android has finished with the installation
  (`am wait-for-broadcast-barrier`).
- The emulator uses the plain Android image (`default`) instead of `google_apis`.

**Alternatives**: Retrying failed tests would hide a real crash. Turning off
AndroidX's own emoji font in the app was tried: the WebView still uses the
provider for just as long, so the app was still closed. Saving the emulator after
Play services have settled only works until their next update.

**Consequences**:
- The emulator tests no longer run beside Play services. Nothing they check needs
  them: analytics is off in test builds, and a beta on the owner's phone covers it.
- The smoke test passed on 20 of 20 fresh boots, with no rebuild and no forced
  close, against 7 of 12 before. It also runs in about 40 seconds instead of 95.
- Both events can happen on a phone: the app reopens on Home, or closes, and a
  form that was not saved is lost. Saved entries are safe: an entry, or an
  approved AI change, is written in one SQLite transaction. After one forced
  rebuild and nine forced closes, the saved rows and balances were unchanged.

## [2026-12-19] Home: "Low" means the member owes the pot, and "To be paid back" is not "Pot owes"

**In use again** since "The design of 2.1.1 is back" (2026-12-20). The Members
tab is gone: where this says "Members tab", read the balance in `lib/data/member-balances.ts`.

**Context**: Home marked a member "Low" when their top-ups were under half the
average, or less than what they were waiting to be paid back. It ignored their
share, so Home could say "Needs to top up" about someone the Members tab said
the pot owes. Home also said "Owes ¥5,000" beside a member the pot owes.

**Decision**:
- "Low" means one thing: the member's balance on the Members tab is below
  zero. The card says "Needs to top up" with that same amount. Less than half
  a coin counts as even, as on the Members tab.
- Home reads the Members tab's own calculation (`loadPotBalances`). There is
  no second one.
- An expense waiting to be paid back reads "To be paid back ¥X", not "Pot owes
  ¥X". On the Members tab "owes" is about the whole balance, and a member can
  owe the pot overall while one of their expenses waits to be paid back.
- When both apply, the "Low" card adds "After taking off ¥4,000 they paid"
  instead: the balance already includes it, and the pot would not hand money
  to someone who owes it.
- The "Nudge" button is gone, because it did nothing.

**Alternatives**:
- Never mark a member "Low" while they wait to be paid back: hides that they
  owe the pot, and still disagrees with the Members tab when little is spent.
- Keep the average of top-ups and fix single cases: two rules for one question.

**Consequences**:
- A member with few or no top-ups is not "Low" while the pot owes them or they
  are even, for example before anything is spent.
- Paying a member back raises what they need to top up by the same amount, as
  it already lowers their balance on the Members tab.

## [2026-12-19] Members tab: paid in, equal share and balance from today's rows

**Changed** by "The design of 2.1.1 is back" (2026-12-20): the tab is gone. Home uses the same calculation.

**Context**: The product brief of 2026-12-19 (section 4, roadmap Now 3) asks
for a Members tab: for each member of the current pot, what they paid in,
their share and their balance, who owes whom, and the check that all balances
together equal the cash in the pot. It must be worked out on the phone from
today's data, with no migration. The members page existed, with its totals
fixed at 0 and no way to reach it.

**Decision**:
- Members is a tab in the bottom bar, between Transactions and Agent.
- `lib/data/member-balances.ts` works out every number from the pot's live
  transactions summed by payer, type and status (one query), and its members,
  removed ones included. Today's rows map onto the brief's formulas like this:

| Row today | Paid in (the payer) | Spent | Cash in the pot |
|---|---|---|---|
| `DEPOSIT` by a member | + amount | | + amount |
| `DEPOSIT` by the pot itself (only if the AI changed a deposit's payer) | none: shown apart as "not from a member" | | + amount |
| `EXPENSE` paid by the pot, any status | | + amount | − amount |
| `EXPENSE` paid by a member, `pending_reimbursement` | + amount (own pocket) | + amount | |
| `EXPENSE` paid by a member, `completed` (AI rows from before #23, or a payer changed from the pot) | + amount (own pocket) | + amount | |
| `EXPENSE` paid by a member, `reimbursed` | + amount − amount = 0 (own pocket, then paid back) | + amount | − amount (the payback) |

- Share: everything spent, split equally between the live members and any
  removed member who still has entries. Shares are whole coins (whole yen,
  whole cents); the coins left over go one each to members in the order they
  were added (`created_at`, then `id`), so the shares add up to what was spent
  exactly. A member who carries one more coin sees "+¥1 rounding". A yen amount
  saved with decimals before its pot switched to yen counts as it is shown (see
  "Yen totals add up the entries as they are shown", 2026-12-30).
- Balance = paid in − share. A plus is what the pot owes them; a minus is what
  they owe it. Who owes whom lists each member against the pot, as in the
  brief's screen 01. It says "The pot owes Ken", not "holds for Ken", because
  the cash can be 0. Less than half a coin shows as even.
- All balances together, plus any deposit not from a member, equal the cash in
  the pot (top-ups, less what the pot paid and paid back). The tab shows that
  sum next to the formula.
- Home's Total Balance is the cash less the expenses members paid themselves
  that are not marked as paid back, because the triggers subtract every
  expense. When the two differ, the tab says so in one line with both numbers.
- There are no periods yet, so every live entry counts. The tab says "All
  entries since" the oldest entry's date, and that everyone shares all
  spending equally, including from before they joined.
- The app cannot know whether the pot paid back a member-paid `completed` row.
  When there are any, the tab shows their total, says it counts as the members'
  own money, and how to correct it: set Paid by to The Pot.

**Alternatives**:
- Count only top-ups as paid in and show what the pot owes apart: balances
  would add up to Home's balance, not the cash, against the brief's check.
- Count a member-paid `completed` row as not theirs (#28 tells the AI it is
  "not counted as owed"): the member's money would leave the balances, the N-1
  problem again. The brief counts these as owed until the owner reviews them.
  In the formula, "owed back" and "counts as my top-up" give the same paid in,
  so nothing has to be chosen for them yet.
- Leave a removed member with entries out of the split: their money is still
  in the cash, and the check would no longer add up.
- Use `created_at` as the date a member joined and share only later spending:
  it is the date they were added to the app, which may be long after they
  joined the pot.

**Consequences**:
- No migration and no new column; the tab writes nothing.
- Until periods and share weights land (roadmap Now 4 and Next 1): a member
  added late takes an equal share of all spending since the pot began, shares
  cannot be set to a ratio, and a member-paid `completed` row counts as their
  own pocket even if the pot paid them back outside the app.
- Today a member can be removed only when they have no live entries, so
  removed members are normally left out. One who still has entries (for
  example from an old backup) stays in the split, marked "removed", also once
  the pot has paid them back.
- The tab's three totals share one card: in separate tiles at 360px, an
  amount as long as €50,000,000.00 did not fit.
- The bottom bar has five equal tabs. Below 360px (a 360px phone with a larger
  display size) their names are 10px instead of 11px, so they do not touch.

## [2026-12-19] The proposal card shows the entry itself, and approval writes only what it shows

**Context**: Approval is the app's main promise, but the card showed only the new values of the
fields that change. An edit read "Transaction, Uncategorized, 5.50", a deletion "Transaction,
Uncategorized, 0.00", and a new entry had no date. Approval did not look at the entry either. While
a card waits, the user can change the entry in another tab. In tests with the old code:
- *Entry changed, then an edit approved*: the AI's value replaced the user's, and nothing said so.
- *Entry changed, then a deletion approved*: whatever the entry had become was deleted.
- *Entry deleted, then an edit or a deletion approved*: the deleted row was written, nothing the
  user can see changed, and the app said "Changes applied successfully".

**Decision**:
- The card reads each entry from the records when it opens (`lib/data/proposal-review.ts`). An edit
  shows the entry as it is now and each field that will be different, old and new. A deletion shows
  the whole entry. Each says in words what will happen: "Will be added", "Will be changed", "Will be
  deleted". A screen reader gets one sentence for each.
- If the entry is not what it was when the AI proposed the change, the card says so and starts from
  the entry as it is now.
- If the entry is already deleted, or already as the AI wants it, the card says "Nothing will
  change". With nothing else on the card there is no Approve button, only Close.
- The button that throws the proposal away is a cross with the word "Reject", not a bin. Under "Will
  be deleted", a bin looks like the button that deletes the entry.
- Approve appears once the entries are on screen, and hands `applyChangeSet` the entries as shown.
  It reads them again just before it writes. If one is different, it writes nothing and the AI is
  told the entry was modified. A deleted entry is left alone.
- Approval saves the entry as it was shown in the proposal's `current_data`, if that had changed. So
  a kept proposal can be read later without looking at what its entries have become.
- The AI can add, change and delete entries, and add categories. The app refuses anything else, so
  the card covers no changes to categories, members or pots.

**Alternatives**:
- *Show the copy saved with the proposal*: rejected. It is out of date as soon as the user edits.
- *Refuse every entry that changed since*: rejected. The user would have to ask the AI again, which
  costs another AI call, although the card can simply show the entry as it is.
- *Refuse the whole proposal when one entry is deleted*: rejected. The AI has no way to take one
  change to a saved entry out of a proposal.

**Consequences**:
- No database change. What the AI is told is the same, except when an entry on the card was already
  deleted: then it hears that this change did nothing.
- No screen lists past proposals yet. Everything one would need to show is kept, except that a
  proposal the user threw away is still stored as `pending_approval`, as before.

## [2026-12-19] The AI cannot reset a proposal the user is deciding on

**Context**: The review of #29 found one way around its rule that a proposal
cannot change from `confirmChangeSet` until the user decides: `resetChangeSet`.
It called `clearBuffer`, which had no check. After [confirmChangeSet,
resetChangeSet] in one step, the card was gone while the saved proposal stayed
pending. The user could not approve, discard or ask for changes, so the
confirm call never got a result. The review also found that a refused confirm
reached the AI as "Failed to persist changeset: …", which reads like a storage
error, and that the delayed clear and the 1 s window after a decision had no
tests.

**Decision**:
- The AI's reset goes through a new context action, `resetChangeSet`. It is
  refused while a proposal waits for the user, with the same "waiting for the
  user's decision" reason as other changes. `clearBuffer` is no longer handed
  to the AI; only the context's own delayed clear uses it.
- A reset in the second after approve or discard is still allowed: the
  proposal is decided, and the buffer is about to be cleared anyway.
- Refusals are a `ProposalClosedError`. `executeConfirmChangeSet` passes its
  message on as it is, and keeps "Failed to persist changeset:" for real
  storage errors.

**Alternatives**:
- Put the check in `clearBuffer` itself: the delayed clear after approve or
  discard calls it, and the check would refuse that.
- Refuse a reset in the second after a decision too: nothing is lost by
  allowing it, and the AI would only have to send it again.

**Consequences**:
- From `confirmChangeSet` until the user decides, the AI cannot change or
  remove the proposal in any way, so the card stays until the user acts.
- Tests now cover the 1 s window, the delayed clears, the move back after a
  failed approval, and a failed save.

## [2026-12-18] One AI step: the card and approval show the same rows

**Context**: The re-check of #28 found that, within one AI step, the request
for approval (`confirmChangeSet`) saved the buffer as it was before the step.
AgentTab reads the ChangeSet context when a tool call starts, and React may not
render between two calls of one step, so `getBufferAsArray` and
`transitionToPendingApproval` read an old copy. The card reads the buffer after
the step has rendered. So [change the payer to Ken, confirm] showed "Paid by
Ken" on the card while approval wrote "paid by the pot"; [add Coffee, confirm]
after an earlier Lunch showed both and wrote only Lunch; and [add, add, confirm]
with nothing before was told "No changes to confirm". These depend on timing:
in the web build the browser rendered between the two calls, so they did not
show there, but nothing makes that render happen in time. A change made after
`confirmChangeSet` in the same step does not depend on timing, and showed in
the web build: the card listed two expenses, and approving wrote one.

**Decision**:
- The ChangeSet context keeps the buffer and the status in refs that every
  action updates at once, before the state update that renders them. Adding,
  merging, removing and clearing work out the new buffer from the ref.
  `getBufferAsArray`, `transitionToPendingApproval` and the next execution order
  read the ref, so every call of a step sees the calls before it. The card still
  gets a new `getBufferAsArray` on each rendered change, so it updates as before.
- From `confirmChangeSet` until the user decides, the proposal cannot change:
  an add, update, removal or a second `confirmChangeSet` is refused, and the AI
  is told the proposal is waiting for the user's decision. Request changes
  opens it again. This also holds in the second after approve or discard, before
  the buffer is cleared; changes there used to be wiped with it.
- The delayed clear after approve or discard, and the move back to building
  after a failed approval, happen only if nothing has changed the status since.
- The card shows only its latest row lookup, not one that finished late.

**Alternatives**:
- Make AgentTab wait for a render between tool calls: depends on AI SDK
  internals and still leaves the context's readers out of date.
- Let `confirmChangeSet` save the buffer after the step's other calls: the
  calls after it are not known when it runs.
- Accept changes after `confirmChangeSet` and save them into the proposal too:
  the card would change under the user while they review it.

**Consequences**:
- What the card shows and what approval writes are the same rows, also when
  the AI changes and confirms in one step.
- An AI that adds a change after asking for approval in the same step gets an
  error, and has to make it after the user's decision.

## [2026-12-18] Follow-ups to AI changes and dates after #25 and #26

**Context**: The re-review of #25 and #26 listed follow-ups, none blocking.
- An expense in a category proposed in the same changeset failed at approval
  with a foreign key error. The category row got its ledger id, but the expense
  still pointed at the category's `temp-` id.
- A payer change on an expense already in the ledger keeps its status. The tool
  result did not say so, so the AI could tell the user Ken is owed when he is
  not.
- Two AI updates to the same ledger row in one changeset kept only the second.
- An AI create with `date: ""` was refused, where it used to mean today.
- Edit Expense saved a bad stored date again without a word.
- `getDateRange` accepted months 00 and 13.

**Decision**:
- `applyChangeSet` works out every proposal's ledger id first, then uses it for
  `id` and for every `*_id` column that holds a `temp-` id. A `temp-` id from an
  earlier approved proposal maps to its kept ULID.
- `applyChangeSet` writes new categories (and any other new record that is not
  a transaction) before every transaction statement. A change keeps its place
  in the order when it is changed again, so "put the lunch in a new category"
  after a "Request changes" puts the expense before its category, and inserting
  it first failed its foreign key.
- For a payer change on a ledger expense, the update executor reads the row and
  tells the AI what follows from the kept status. A completed expense is not
  counted as owed to the new payer. One still waiting to be reimbursed is now
  owed to the new payer. One already reimbursed stays reimbursed. A deposit gets
  no such sentence.
- An update is merged into what the buffer already holds for that row: a
  proposed create, or an earlier update. A removal wins over a later update, and
  the AI is told its update was not added. The merge (`mergeChangeRequest`) runs
  inside the ChangeSet context's state update, which always sees the latest
  buffer. AgentTab reads the context when a tool call starts, and React may not
  render between two calls of one AI step, so a merge done against that copy
  could drop the first of two changes made in the same step. Execution order is
  worked out from the buffer in the same way.
- On create, an empty AI date means today, like no date. On update, an empty
  date is still refused, because there it would clear the date.
- Edit Expense works like Edit Contribution: it saves only a real YYYY-MM-DD
  date, opens its date field and says "Please pick a date" when the stored one
  is not valid. This replaces its silent fallback to the stored date.
- `getDateRange` also requires a month from 01 to 12.

**Alternatives**: Making a payer change from the pot to a person mark the
expense as owed would change the #23 rule that edits never change the status;
that is the owner's call, so the AI is only told the truth for now.

**Consequences**:
- No migration. Rows with bad dates are untouched until someone edits them.
- Clearing the date in Edit Expense now blocks saving instead of keeping the
  stored date.

## [2026-12-18] Settings links to the privacy policy, opened in the phone's browser

**Context**: Google Play's User Data policy asks apps that handle personal or
financial data to link their privacy policy inside the app, not only in Play
Console. No build of the app had one. The policy is on the marketing site at
https://our-pot-site.kivov-digital.workers.dev/privacy.

**Decision**: Settings has a new "About" group, just above the app icon and
version, with one row, "Privacy Policy" (title case, like the other rows). It
opens the page in the phone's browser. The address is one constant,
`PRIVACY_POLICY_URL` in `lib/constants/links.ts`, so a new domain is a one-line
change. The row is a plain link (`<a target="_blank" rel="noopener noreferrer">`).
On Android, Capacitor sends any navigation to a host other than the app's own
(`https://localhost`) to the system as a VIEW intent (`Bridge.launchIntent`;
Capacitor's config docs: "By default, all external URLs are opened in the
external browser"), so the page opens in the user's browser and the app stays on
Settings. On the web build it opens a new tab. The row ends in an "open in new"
icon instead of a chevron and says "Opens in your browser". The Android smoke
test taps it on the emulator and checks that Android logged a VIEW intent for
the policy's host and that the app did not leave Settings.

**Alternatives**: `@capacitor/browser` (Custom Tabs) would keep the page looking
part of the app, but adds a native plugin, a `cap sync` and a Gradle change for
one link, and nothing else in the app opens outside pages. Loading the page
inside the app's WebView would need `server.allowNavigation`, which Capacitor
says is not for production, and would leave only the back gesture to return.

**Consequences**:
- No new dependency and no native change.
- If `server.allowNavigation` ever lists the site's host, the link would open
  inside the app instead; the smoke test would then fail.
- The README's support address is now ourpot.inquery@gmail.com
  (support@our-pot.com no longer works). The app itself shows no support
  contact; this change did not add one.
- When the site moves to its own domain, change `PRIVACY_POLICY_URL` and the
  Play Console listing together.

## [2026-12-18] Entries are saved only with a real YYYY-MM-DD date

**Context**: The review of #24 found that Add Expense, Add Contribution and
Edit Contribution saved the date field as it was, and the date picker's Clear
button gives `''`. AI dates were only checked for being in the future, so
`2026-3-02` got through. The activity list finds a month's entries by
comparing YYYY-MM-DD dates as text, so such rows show in no month.

**Decision**: `isCalendarDate` (`lib/utils.ts`) accepts only a real day written
YYYY-MM-DD. The three screens will not save without one and say "Please pick a
date"; Edit Contribution opens its date field when a stored date is not valid.
AI creates and updates are refused with a message that shows the expected
form and asks for today's date to be sent for today (`Today is 2026-12-18: for
today, send "2026-12-18".`). It does not say "leave it out", because leaving
the date out of an update keeps the old date, so a fix to "that was today"
would succeed and change nothing. An empty AI date is refused
too; on create, leaving the date out still means today. AI updates now also
refuse future dates, like creates.

**Alternatives**: Falling back to today when the date is blank, as Edit Expense
falls back to the stored date, would save a date the user did not choose. A
migration to repair or constrain existing rows is not needed for new entries,
and existing rows are left as they are.

**Consequences**:
- No migration; rows already saved with a bad date are untouched and still show
  in no month until edited.
- Edit Expense keeps its fallback to the stored date when the field is cleared.

## [2026-12-18] Changing a proposed AI expense changes the proposal, not the ledger

**Context**: The review of #23 found that an AI change to an expense still in
its proposal was lost. The AI is told to use the proposal's `temp-` id to
change it, but an update with that id replaced the proposed create in the
buffer. Approval then ran `UPDATE … WHERE id = 'temp-…'`, matched no row and
reported success: the user approved an expense that was never written. After
#23, "actually Ken paid" is the natural follow-up, so this would hit often.
Separately, AI updates did not check `memberId`: an unknown member failed only
at approval, and a deleted one was accepted.

**Decision**: An update whose id starts with `temp-` is merged into the
proposed create (`addToBuffer` in `lib/ai/transformation.ts`), so it stays one
new expense with every change in it. The update executor checks a new payer
the same way as create (live member of this pot, the pot itself included).
When the payer of a proposed expense changes, its status is worked out again
with `statusForNewExpense`; an expense already in the ledger keeps its status,
as Edit Expense does.

After approval the AI is told only that the changes were applied, so the
`temp-` id is still the only id it knows for that expense. Approval therefore
keeps the proposal's ULID: `temp-01J…` is written as `01J…`
(`lib/data/proposal-ids.ts`). An update or removal by the old `temp-` id goes
to that row, and the AI is told its ledger id. A `temp-` id that is neither in
the proposal nor in the ledger (discarded, removed, or approved before this
change) is refused with "nothing was changed", a pointer to
`searchTransactions()`, and "ask the user before proposing it again". It never
suggests creating the expense again, which would add it twice.

`getMembers` lists the pot as "The Pot" (`isPot: true`). On an update, leaving
`memberId` out keeps the payer, so "the pot paid" needs the pot's id, and the
AI had no way to learn it.

**Alternatives**: Telling the AI to delete and create again would leave the
same trap for the next model that follows the tool result's advice. Rewriting
`temp-` ids at approval time would keep two requests for one expense and make
the proposal card show an update of a row that does not exist. Keeping a map
from `temp-` ids to new ids in memory would be lost when the app restarts and
needs more wiring than keeping the id. A special `memberId` value meaning "the
pot" would need a change to the tool schema in the API.

**Consequences**:
- The proposal card shows the merged expense, with its new payer.
- An AI change of payer on an expense already in the ledger still does not
  make it owed (or stop it being owed); the 2026-12-18 decision on AI expenses
  paid by a member covers that gap. This now includes "actually Ken paid" said
  after approving: the expense moves to Ken but keeps its status.
- AI-created rows get an id made when they were proposed rather than when they
  were approved. Both are ULIDs, and nothing sorts by id.
- A change sent in the second after approval, before the proposal is cleared,
  is still lost, as before. The AI only acts on the user's next message.

## [2026-12-18] The activity list loads one month at a time, and the slider reaches the oldest entry

**Changed** by "The design of 2.1.1 is back" (2026-12-20): the slider also shows six months before this one and five after it.

**Context**: The product brief of 2026-12-19 (N-2) found that big pots look
empty. The Transactions tab loaded the newest 200 rows and filtered them by
month in memory, so once a pot had more than 200 entries, older months showed
nothing, and the month slider only went 6 months back. The owner keeps a
large, long-running yen pot.

**Decision**: `useMonthTransactions` asks the database for the month on screen
each time it is shown (`TransactionRepository.getInDateRange`: dates from the
1st of the month, inclusive, to the 1st of the next, exclusive), and for the
dates of the oldest and newest entries (`getDateRange`). The slider shows every
month from the oldest entry to this month (or to the newest entry, if one is
dated later), empty months included. Months are worked out from the phone's
calendar (`lib/utils/months.ts`), as the `date` column already is, and compared
as text, never through UTC. When the list of months changes the slider jumps to
the selected month instead of gliding past every month. The hook also holds the
selected month and goes back to this month when the user switches pots, because
the old pot's month may not be in the new pot's list. The arrows move by date,
so they still reach the nearest month when the selected one is not in the list.

**Alternatives**: Raising the 200-row limit only moves the cliff. Paging the
whole history would still filter in memory and load rows the user is not
looking at. Showing only the months that have entries would hide gaps, which
the slider has always shown. A composite index on `(account_id, date)` would
need a migration and is not needed: on 8,000 entries in sql.js (WASM, slower
than the phone's native SQLite) a month loads in about 5 ms and the date range
in about 1 ms, where the old 200-row query took about 14 ms because it sorted
every row. The existing `idx_transactions_accountId` index is used.

**Consequences**:
- No migration and no index; the upgrade check is unchanged.
- `getDateRange` only looks at dates shaped YYYY-MM-DD. A row with a blank or
  malformed date (the date picker's Clear button can save `''`) would otherwise
  sort first and shrink the slider to this month. Such rows still show in no
  month, as before.
- The slider no longer shows the 5 empty months after this one, and a new pot
  shows only this month until older entries exist.
- Search on the Transactions tab still searches the month on screen, as before.
- While a month loads, the previous month's rows stay on screen for a moment
  instead of a loading message.

## [2026-12-18] An AI expense paid by a member is owed back, like one entered by hand

**Context**: The product brief of 2026-12-19 (N-1) found that an AI entry such
as "Ken paid 25 for lunch" lowered the pot balance but never showed as owed to
Ken. Hand entry sets `pending_reimbursement` when a person pays ("Pot will
reimburse"), but AI proposals never set a status, so approved rows took the
column default `completed`. Ken's money left the books.

**Decision**: `statusForNewExpense` (`lib/data/expense-status.ts`) decides the
status of a new expense from its payer: the pot gives `completed`, a person
gives `pending_reimbursement`. Both Add Expense screens and the AI's
`createTransactionChangeRequest` use it, so the status is in the proposal the
user approves, not added afterwards. The executor now looks the payer up and
refuses a member that is not in the pot, because it cannot pick a status
without one. The proposal card shows "Paid by Ken · Pot will reimburse" before
approval, and the tool result tells the AI the same. Edits never change the
status, whether by hand or by the AI.

**Alternatives**: Setting the status at approval time in `applyChangeSet` would
write something the user did not see on the card. Changing the column default
needs a migration and would also change rows that hand entry writes on purpose.
Reclassifying existing AI rows marked `completed` would rewrite data the owner
already has; the brief leaves those for the owner to decide one by one.

**Consequences**:
- Existing AI rows paid by a member stay `completed` until that review exists.
- Changing the payer of an existing expense, by hand or by the AI, keeps its
  old status. That matches Edit Expense today; a payer change from the pot to
  a person is not counted as owed.
- An AI proposal naming an unknown or deleted member now fails at once with a
  message telling the AI to call `getMembers()`, instead of failing at approval.

## [2026-12-18] Read-only Play status workflow with the beta key

**Context**: Release Beta reported 2.1.2-beta.2 as uploaded to internal testing,
but the owner's phone saw no update, and nobody but the owner can open Play
Console. We need to see what Play has for each beta without it.

**Decision**: `play-status.yml`, run by hand from `develop` in the `play-beta`
environment, runs `.github/scripts/play-status.mjs`. The script signs a JWT with
the beta service account key using Node's own crypto and calls the Play
Developer API with plain `fetch`. It opens an edit, lists every track and the
testers of each testing track, deletes the edit without committing, and reads
each track's review state with `tracks.releases.list`. A failed call is
reported and the rest still run. The job shares Release Beta's concurrency
group (`release-beta`). The key comes in only through the step's
environment. The output is scrubbed of the account's email and key id, and
lists only how many tester Google Groups each track has, because this repo's
run logs are public.

**Alternatives**: `googleapis` or `google-auth-library` would add an install
step and a dependency to pin, for a few HTTP calls. A separate read-only service
account would need the owner to create a key and grant it access; the beta key
can already open edits, and any call it may not make is reported, not fatal.
Putting the key in a file for a CLI tool would leave it on disk.

**Consequences**:
- Play allows one open edit per app per service account: opening one ends any
  other open edit made with the same key. A status run during a Release Beta
  upload would make the upload fail after its beta tag is pushed, and a beta
  upload during a status run would end the status edit. Sharing the
  `release-beta` concurrency group keeps them apart. GitHub keeps one pending
  run per group, so starting Play status while a second beta is queued replaces
  that queued beta.
- Release Production uses a separate service account (the production key), so
  its edits are not affected. If one account were ever used for both keys, a
  status run could end a production upload's edit too.
- Email-list testers cannot be read through the API, so the workflow cannot show
  whether the owner's account is on the internal testers list.

## [2026-12-18] The app stops resending to the AI after 3 failed tool rounds in a row

**Context**: When an AI tool call fails (for example a yen amount with
decimals), the app sends the error back to the AI on its own so it can correct
it (`sendAutomaticallyWhen` in `AgentTab.tsx`). The API's step limit applies to
one request, and every resend is a new request, so a model that kept making the
same mistake would loop forever, paying for one AI call per round. The likeliest
case is a new app talking to an API that does not tell the AI the pot's
currency yet.

**Decision**:
- `lib/ai/tool-error-rounds.ts` counts the rounds at the end of the AI's reply
  in which at least one tool call failed. After 3 in a row the app stops
  resending and shows "Couldn't draft that, try rephrasing" in place of the
  agent state.
- A round in which every tool call worked starts the count again, and so does
  a new message from the user: rephrasing gives the AI 3 more tries.
- A round that carries the user's approval or rejection of a proposal
  (`confirmChangeSet`) also ends the count, so that decision always goes back
  to the AI, even when another tool call in the same round failed.

**Alternatives**:
- Counting only rounds in which every tool call failed: a model that gets one
  item right and one wrong every time would still loop.
- A cap on all automatic resends, failed or not: a long list legitimately
  takes many rounds of successful tool calls.

**Consequences**:
- At most 3 AI calls are spent on one unfixable mistake.
- Proposals the AI made before giving up stay in the draft; if the user
  rephrases, the AI can still see and build on them.

## [2026-12-18] The AI is told the pot's currency and the phone's date

**Context**: The AI drafted every amount as a 2-decimal number ("42.50") and
did not know what day it was, so in a yen pot it could propose 1500.50, and it
could not resolve "yesterday" itself.

**Decision**:
- Every chat request carries `potContext: { currency, today }` in its body:
  the open pot's currency code and the phone's local date (YYYY-MM-DD). It is
  set on the chat transport (`lib/ai/pot-context.ts`, `AgentTab.tsx`), so the
  automatic resends after tool outputs carry it too.
- The API (our-pot-api, `src/lib/ai/pot-context.ts`) validates both fields and
  adds a `<pot>` section to the system prompt in its own words: the currency,
  that yen has no decimals, today's date and weekday. A missing or malformed
  field is left out, so old apps and the new API (and the reverse) still work.
- The app checks AI amounts against the pot's currency: a yen amount with
  decimals (or any amount with more than 2) is returned to the AI as a tool
  error ("JPY amounts must be whole numbers") for it to correct, never stored.

**Alternatives**:
- Sending the context only with the first message (`sendMessage` options):
  the AI SDK drops it on the automatic resends after tool outputs, which make
  up most of the AI's steps.
- Rounding AI amounts silently: the AI would never learn, and the user would
  approve an amount that differs from the one the AI described.
- Sending the date from the API's clock: a UTC Worker gets the day wrong for
  hours in most time zones; the phone knows the user's day.

**Consequences**:
- The currency code and the date reach OpenAI in the system prompt. Neither
  is financial data, and the API does not log them.
- The tool executors take an optional currency (GBP when absent), so callers
  that don't pass one keep the 2-decimal rule.

## [2026-12-18] Currencies use their own decimals and symbol; amounts stay stored in hundredths

**Context**: Pots could only be kept in GBP, USD, EUR, CAD or AUD, every
amount showed 2 decimals, and the amount input knew symbols only for £ $ €.
The owner keeps their pot in yen (stock-take F-5, F-18).

**Decision**:
- 19 currencies (`lib/constants/pot.ts`): the 5 before plus NZD, JPY, CNY,
  HKD, TWD, KRW, SGD, INR, CHF, SEK, NOK, DKK, MXN, BRL.
- Storage does not change: every amount is an integer number of hundredths of
  the main unit, whatever the currency (¥1,500 is 150000). No migration;
  existing pots keep their currency and every stored number.
- Display and input use the currency's own decimals and symbol from Intl
  (`lib/utils/format.ts`): en-GB number style, `narrowSymbol` (¥, $, €, ₩, kr),
  decimals from Intl capped at 2 (JPY and KRW have none). Typed amounts are
  rounded to the currency's decimals when stored (`toStoredAmount`,
  `parseCurrency`); yen gets no decimal point key.
- A pot's name, icon and currency can be changed in Settings → Name &
  Currency. Changing the currency relabels the pot: amounts keep their
  numbers ($1,500 becomes ¥1,500), nothing is converted. This is how a pot
  that already holds yen amounts under another currency becomes a yen pot.
- Contribution shortcuts are round sums per currency (¥10,000 / ¥30,000 /
  ¥50,000 / ¥100,000 rather than ¥50).

**Alternatives**:
- Storing yen in whole units (minor units per currency) would need a data
  migration of every amount and of the AI's conversion, for no gain: hundredths
  hold any currency with at most 2 decimals, and JavaScript integers hold far
  more than any household amount.
- `currencyDisplay: 'symbol'` shows US$, CA$, JP¥; one pot has one currency,
  so the shorter local symbol reads better, and the picker shows the code.
- Converting amounts when the currency changes would need exchange rates and
  would not be what the owner wants (their numbers are already yen).

**Consequences**:
- USD, CAD, AUD and other dollar pots now show "$" instead of "US$", "CA$",
  "A$"; pots in different dollar currencies look alike in the pot switcher.
  (Undone on 2026-12-30: see "Dollar signs are those of 2.1.1 again".)
- A yen amount stored with a fraction (typed under a 2-decimal currency
  before switching) shows rounded (¥1,234.56 shows ¥1,235). It is stored
  rounded only when someone changes that amount; saving an edit to anything
  else (note, category, date) keeps the stored amount as it is.
- Currencies with 3 decimals (e.g. KWD) would show 2; none is offered.

## [2026-12-18] Large amounts shrink to fit their box instead of wrapping

**Context**: A pot kept in yen reaches tens of millions. The home balance was a
fixed 60px line that ran off a 360px screen past about 1,500,000, and other
totals (Spending Insight, the transactions month bar, member cards, the amount
input) wrapped, overlapped or left their cards.

**Decision**: Amounts always show in full, on one line:
- Where an amount has a box of its own (the balance, the amount input, stat
  tiles, the month bar), `components/common/FitText.tsx` shrinks it to fit.
  Pure CSS: the box is a size container and the font size is
  `min(max, width / (characters x 0.7))` (`lib/utils/fit-text.ts`), 0.7 being
  the widest digit's width in Plus Jakarta Sans as a share of the font size.
  The balance on Home counts its half-size cents as half (since 2026-12-30).
  Android's WebView multiplies every font size by the phone's font size setting,
  so the size that fits is first divided by it (`--text-zoom`, since 2026-12-30).
  It also draws nothing under 8px before it multiplies, so MainActivity.java
  lowers that limit by as much.
  Checked at 1, 1.3 and 2 on the emulator (`e2e/android/large-font.spec.ts`), on
  Android 14 and 16.
- Where an amount shares a row with a label (lists, member cards, the AI
  review), the amount keeps its width (`shrink-0 whitespace-nowrap`) and the
  label truncates, except in the AI review, where it wraps: people must be
  able to read what they approve.
- The amount input groups thousands (98,765,432.00) and takes at most 10 whole
  digits.
`e2e/web/large-amounts.spec.ts` opens every screen with money on it at 360px
and 412px with yen, euro and Canadian dollar pots in the tens of millions, and fails if a long
number wraps, leaves the screen, or leaves any box around it.

**Alternatives**: Abbreviating (¥98.8M) loses the exact figure people check
against their bank; it may still suit tight summaries later. Measuring the text
in JavaScript and scaling it fits more tightly but re-renders on every resize
and font load; the CSS estimate is at most about 20% smaller than needed.

**Consequences**: Very large two-decimal amounts get small in the narrowest
places (about 9px for -€100,000,000.00 in the month bar at 360px). New screens
that show money should use FitText or the shrink-0 pattern; the e2e test only
covers the screens it visits.

## [2026-12-18] End-to-end tests drive the web build with Playwright

**Context**: The core flows (adding an expense, approving or rejecting an AI
proposal, backup and restore) cross the UI, the AI chat transport and the
database. Unit tests cannot show that the buttons the owner presses do the
right thing.

**Decision**: Playwright tests in `e2e/web/` run the static export in Chromium,
where the same UI and data code runs on jeep-sqlite. The AI API is mocked at
the network level: each test answers `/api/chat` with a scripted AI SDK stream
of tool calls, so the real transport, tool handling and review widget run.
The tests read the database through the app's own SQLite element.
`.github/workflows/e2e-web.yml` runs them on every pull request into develop
and main. Shared screen actions live in `e2e/ui.ts` so the Android emulator
tests can use them too.

**Alternatives**: Calling the real AI API would cost money and give different
answers each run. Cypress or a component-level harness would not reach the
Android WebView, which Playwright can drive with the same code.

**Consequences**:
- Every PR builds the web app twice (once for the production URL in CI, once
  pointing the AI calls at the test server).
- A test that is expected to fail (`test.fail()`) marks a known gap; it turns
  red when the gap is fixed so the marker gets removed.

## [2026-12-18] Data-safety tests run the app's data code on a real SQLite engine

**Context**: The owner runs betas on their phone with real data, and a release
cannot be pulled back from a phone. The app had three unit test files, all with
mocked databases, so a migration, balance trigger or restore bug could ship
unnoticed.

**Decision**: Jest tests in `lib/data/__tests__/` run repositories, migrations,
the ChangeSet context and the backup importer against sql.js (already a
dependency; the same SQLite build the web app uses), wrapped to behave like the
Capacitor SQLite plugin where the app relies on it. Upgrades are tested from a
frozen copy of the v2.1.1 schema plus real-looking data, record for record, on
both the Android (`executeSet`) and web (`execute`) migration paths. The AI is
replaced by scripted tool calls. CI (`.github/workflows/ci.yml`) runs lint,
these tests and a production build on every pull request into develop and main.

**Alternatives**: Mocked database calls (what existed) cannot catch SQL,
trigger or migration bugs. better-sqlite3 would add a native dependency.
Generating the v2.1.1 fixture from git at test time would need full history in
CI and would silently change if the tag moved.

**Consequences**:
- Each release that adds a migration should add a frozen fixture for that
  version (see `lib/data/__tests__/README.md`).
- The plugin's own JSON export/import is not covered by these tests; the
  end-to-end tests cover the full backup round trip.

## [2026-12-18] Android emulator checks: smoke test on every PR, upgrade check before each release

**Context**: The data tests run the app's code on sql.js, not on the phone's
native SQLite plugin, and nothing checked that the installed app starts, keeps
its data across a restart, or survives being updated over the version on the
owner's phone. A build on the phone cannot be pulled back.

**Decision**: Playwright drives the debug app's WebView on an Android emulator
(API 34, google_apis, x86_64) in GitHub Actions. `android-smoke.yml` runs on
every pull request: fresh install, add an expense through the UI, kill and
relaunch, check the row and the balance, and run the plugin's JSON export and
import (the format of the app's backups) into a scratch database.
`android-upgrade-check.yml` is started by hand before each beta and each
production release: it builds the baseline tag and the candidate with the same
debug key, installs the baseline, adds an expense through the UI plus the
v2.1.1 test fixture data, and installs the candidate over it with
`adb install -r`. Once the candidate has run its newest migration, it compares
every row of every table, then compares the schema with a fresh install of the
candidate.
CI builds use the application id `com.ourpot.app.dev` and turn Firebase
Analytics collection off, so test runs never mix with the owner's app or
analytics.

**Alternatives**: Running the emulator on the developer machine overloads it.
Espresso or Appium would need Java test code or another server to drive a UI
that is a web page. Firebase Test Lab costs money and needs a service account.
Testing the upgrade with the release AABs would need the signing keys in a
workflow anyone can start.

**Consequences**:
- The smoke test adds about 4 minutes of wall time to each PR, in parallel with
  the other checks.
- The upgrade check proves the data survives; it does not test Play's own
  update path or the release signing key.
- `baseline_ref` must be set to the version being upgraded from: the owner's
  beta before a beta, the production version before a production release (see
  `docs/RELEASING.md`).
- The atomic apply of a ChangeSet is tested on sql.js; that the native plugin
  rolls back a failed `executeSet` is assumed, not tested on a device.
- No test runs the app's own restore screen on Android (the system file picker
  cannot be driven); the smoke test covers the plugin's export and import, and
  the web tests cover the restore screen.

## [2026-12-18] Beta channel on Play internal testing, production rebuilt from the approved beta

**Context**: The owner's phone runs the Play build with real data, and a build on
a phone can't be pulled back. We want every change to reach that phone as a beta
first, talking to a beta API (`our-pot-api-beta.kivov-digital.workers.dev`), and
only an approved beta to go to production. Releases used to be built by pushing a
`v*` tag (`build-android.yml`) and uploaded to Play by hand. The versionCode was
`MAJOR*10000 + MINOR*100 + PATCH`, which leaves no room for betas below the
production build of the same version.

**Decision**: Two hand-run workflows (details and owner setup in
[RELEASING.md](./RELEASING.md)):
- **Release Beta** (from `develop` only) runs the tests, builds `com.ourpot.app`
  with the same upload key and the beta API as `X.Y.Z-beta.N`, tags the commit
  `vX.Y.Z-beta.N`, and uploads to the Play internal testing track. Without its Play
  key it still builds, keeps the AAB as an artifact and reports the upload as
  skipped.
- **Release Production** (from `develop` only, approved by the owner in GitHub)
  takes an approved beta tag and refuses it unless it is the newest beta of its
  version, is on `develop`, came from a successful Release Beta run and is newer
  than the latest production release. It rebuilds that commit with the production
  API as `X.Y.Z`, uploads to the production track, then tags `vX.Y.Z` and creates
  the GitHub release. Without its Play key it stops before building. It has no
  push, tag or schedule trigger.
- **Two Play keys, two environments**: the beta service account can only release
  to testing tracks and lives in the `play-beta` environment
  (`PLAY_BETA_SERVICE_ACCOUNT_JSON`). The production one lives in
  `play-production` (`PLAY_PRODUCTION_SERVICE_ACCOUNT_JSON`), which needs the
  owner's approval. Both environments accept only `develop`, so no other branch
  can read either key, and an edited beta workflow cannot reach production.

New versionCode scheme in `android/app/build.gradle`:
`MAJOR*1000000 + MINOR*10000 + PATCH*100 + BUILD`, where BUILD is the beta number
(1-98) or 99 for production. Beta numbers come from the existing beta tags.
`build-android.yml` (tag-triggered release) is removed: Release Production replaces
it, and a second path creating `vX.Y.Z` tags would conflict with it.

**Alternatives**:
- *Separate beta app id* (like `com.ourpot.app.dev`): rejected; it installs
  next to the real app instead of upgrading it, so betas never see real data.
- *Promote the beta AAB itself to production*: rejected; the API address is baked
  in at build time, so the beta binary talks to the beta API. Rebuilding the same
  commit changes only the API address and the version.
- *One Play key as a repository secret*: rejected; every branch's workflows can
  read repository secrets, and a key with the production permission in the beta
  workflow is one edit away from publishing betas to production.
- *versionCode from the run number or a timestamp*: rejected; it can't guarantee
  that production of a version outranks its betas while the next version's betas
  outrank that production build.

**Consequences**:
- versionCode jumps from `20101` (2.1.1) to seven digits (`2010201` for
  `2.1.2-beta.1`, `2010299` for `2.1.2`); every new code is higher than every old
  one. Limits: MINOR and PATCH at most 99, 98 betas per version.
- Betas refuse to build a version that is already released: bump `package.json`
  on `develop` before the first beta of a release.
- Each version can go to production once (the `vX.Y.Z` tag check).
- `develop` is the default branch (so the workflows can be dispatched) and is
  protected. `main` stays production and is synced after each production release
  through a PR from the `vX.Y.Z` commit, by the owner or the coordinator.
- A tag ruleset keeps `v*` tags from being moved or deleted, so a beta tag always
  points at the commit the owner tested.
- Betas and production share the on-device database and the Firebase app, so beta
  migrations run on real data and beta analytics mix with production (filter by
  app version).

## [2026-06-04] Migrate workers to the kivov-digital Cloudflare account (v2.1.1)

**Context**: The backend API and landing page moved to a new Cloudflare account.
The old `*.our-pot-backend-production.workers.dev` domain no longer resolves, so
released builds (v2.1.0 and earlier) cannot reach the API at all.

**Decision**: All references now use the new worker URLs:
- API: `https://our-pot-api.kivov-digital.workers.dev`
- Landing page: `https://our-pot-site.kivov-digital.workers.dev`

`NEXT_PUBLIC_BACKEND_URL` was updated in all three Android CI workflows
(`build-android.yml`, `build-android-release-test.yml`, `build-android-dev.yml`),
the version bumped to 2.1.1 (versionCode 20101), and a new signed AAB released
via the `v2.1.1` tag for the Google Play update. The corp-website product link
and our-pot-api README were updated in their own repos.

**Alternatives**: Keeping a stable custom domain (e.g. `api.ourpot.app`) in front
of the worker was considered out of scope for this fix, but would decouple shipped
app binaries from the workers.dev subdomain.

**Consequences**:
- `NEXT_PUBLIC_BACKEND_URL` is baked into the static export at build time, so any
  future backend URL change requires a rebuild **and** a Play Store update.
- v2.1.0 and earlier installs are broken (dead API domain) until users update to
  2.1.1 — rollout should not be delayed.

## [2026-05-30] Firebase Analytics via native Capacitor plugin (v2.1.0)

**Context**: We wanted product analytics for the Android app. The app is a Next.js
static export packaged with Capacitor, whose WebView serves content from
`https://localhost`. A GA4 *Web* data stream rejects `localhost` as the site URL,
and web `gtag.js` reports awkward `localhost` page paths from inside the WebView.

**Decision**: Use Firebase Analytics through the `@capacitor-firebase/analytics`
plugin (an **App** data stream keyed on the package name `com.ourpot.app`, not a
URL). Analytics is wrapped in `lib/utils/analytics.ts` and screen views are
reported from `components/common/AnalyticsTracker.tsx` on every route change.

Two implementation notes:
- The wrapper registers the native bridge directly with
  `registerPlugin<FirebaseAnalyticsPlugin>("FirebaseAnalytics")` and imports the
  plugin interface **type-only**. Importing the package's default export would
  pull in its web implementation, which statically imports the heavy `firebase`
  JS SDK and breaks the Turbopack static-export build. Registering directly keeps
  `firebase` out of the bundle entirely (it is an optional peer dep we don't need
  on Android).
- Every call is guarded by `Capacitor.isNativePlatform()` and wrapped in
  try/catch, so analytics is a silent no-op in the browser/dev/Jest and an
  analytics failure can never break a user action.

**Alternatives considered**:
- *GA4 web (`@next/third-parties`)*: rejected — GA4 Web streams reject `localhost`,
  and WebView page paths report as `localhost`. Initially chosen, then switched
  after hitting the localhost validation error.
- *Manual `firebase-analytics` Gradle dependency* (per the Firebase console's
  "Add SDK" instructions): rejected — the Capacitor plugin pulls in a current
  `firebase-analytics` automatically via `cap sync`; the console suggested an
  outdated `17.4.1` and would risk a version conflict. The project's Gradle was
  already wired (`google-services` classpath + conditional plugin apply).

**Consequences**:
- A valid `google-services.json` (project `ourpot`, package `com.ourpot.app`) lives
  at `android/app/google-services.json`. It is **not** gitignored and is committed
  so CI builds include it. Its client API key is a normal client-side identifier,
  not a secret.
- The `google-services` Gradle plugin now applies to **all** build variants. The
  dev workflow (`build-android-dev.yml`) rewrites `applicationId` to
  `com.ourpot.app.dev`, which is registered as a **second Android app** in the
  `ourpot` Firebase project. So `google-services.json` contains both clients
  (`com.ourpot.app` and `com.ourpot.app.dev`) and every variant resolves a match.

## [2026-05-30] Disable the "View Debug Logs" button for release (v2.1.0)

**Context**: Settings exposed a "Developer Tools → View Debug Logs" button (behind a
5-tap gesture). We want it out of the shipped release.

**Decision**: Comment out the Developer Tools group, its `handleShowDebugLogs`
handler, and drop the now-unused `getDebugLogs` import in
`components/features/settings/SettingsTab.tsx`. The debug-logs modal markup is left
in place (now unreachable) so the feature can be re-enabled by uncommenting.

**Consequences**: No behavior change for users; the entry point is gone. Lint/build
stay green (no unused symbols introduced).
