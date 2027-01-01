# Data-safety tests

These tests guard the owner's data. They run the app's own data code
(repositories, migrations, the ChangeSet context, the backup importer)
against a real SQLite database, not mocks. Run them with `npx jest lib/data/__tests__`.
CI runs them on every pull request (`.github/workflows/ci.yml`).

| File | What it proves |
| --- | --- |
| [upgrade-from-v2.1.1.test.ts](./upgrade-from-v2.1.1.test.ts) | A database left by the live v2.1.1 app keeps every record of every table, unchanged, after the current migrations run, on both the Android and the web migration paths. Balances still match transactions, a restart changes nothing, and the upgraded schema equals a fresh install's (catches edits to migrations that already shipped). Android and web build the same schema (catches statements the Android SQL splitter drops). |
| [first-start.test.ts](./first-start.test.ts) | A first start that is closed after any one of its statements is finished by the next start, with the same database as a first start that was not disturbed. The same holds for phones v2.1.1 left half done. A later migration that stops half way leaves every row and the schema as they were, and the next start applies it. Records the user made, changed or removed stay as they are, and a removed category or member does not come back. A pot that does not look exactly like a cut-off start is not changed at all. |
| [ledger.test.ts](./ledger.test.ts) | An expense entered by hand is stored field for field and lowers the pot balance by its amount. The balance stays equal to the transactions through deposits, edits, soft deletes, reimbursements, several pots and a long mix of changes. |
| [ai-proposal-approval.test.ts](./ai-proposal-approval.test.ts) | With the AI replaced by scripted tool calls: nothing reaches the ledger while a proposal is built or reviewed; approving applies exactly the proposal; discarding leaves the ledger unchanged and keeps the proposal; asking for changes keeps the first proposal and applies only the revised one; a proposal is applied at most once; a proposal that fails part-way changes nothing. An expense paid by a member is shown on the proposal card as "Pot will reimburse" and, once approved, is owed back to them like hand entry, also after edits; one paid by the pot stays completed. A change to a proposed expense through its `temp-` id ("actually Ken paid") is merged into it, so approving writes one expense with the change and the new payer's status; payers who are not live members of the pot are refused on create and update. After approval, a change or removal by the old `temp-` id reaches the row that was written instead of adding a second expense, and an id that leads nowhere is refused without suggesting a new one. The pot is listed by getMembers, so "the pot paid" can be set on an update. An approved temp- id of another pot or of a deleted row is refused. An expense in a category proposed in the same changeset, before or after it, is written with the category's ledger id. A payer change on a ledger expense keeps its status, and the AI is told whether the new payer is owed. Two AI changes to the same ledger row or draft are both applied, also when they come in one AI step; a removal is not undone by a later update. When the AI makes changes and asks for approval in one step, the card, the saved proposal and what approval writes are the same rows; a change, a reset or a second request for approval after asking, in the same step, is refused. A failed save is reported as one, and the next request saves everything. In the second after the user approves or discards, changes are refused, and a draft started after a reset there is not cleared with the decided proposal; a fix confirmed soon after a failed approval stays waiting for the user. |
| [activity-by-month.test.ts](./activity-by-month.test.ts) | The Transactions tab reads each month from the database when it is shown: a month holds exactly the entries dated from its first to its last day (New Year included), all of them when there are more than 200, never deleted entries or another pot's; the slider reaches back to the oldest entry, also when some row has a blank or malformed date or a month 00 or 13; with several thousand entries each one is in exactly one month; a late reply for a month the user has left is dropped; switching pots goes back to this month. Time zones are in `lib/utils/__tests__/months.test.ts`, which works out months in a Node process set to Tokyo, Honolulu and Auckland. |
| [member-balances.test.ts](./member-balances.test.ts) | The numbers of the Members block on Home, from the rows the screens write: paid in, equal share and balance for each member, with every balance together equal to the cash in the pot, and the cash less what members paid themselves and is not marked as paid back equal to the balance the triggers keep. Yen shares that do not divide evenly are whole yen, the leftover yen go to the members added first and stay with them after a rename; members with no entries owe their share; removed members without entries are left out and those with entries stay in, marked removed, also after they are paid back; a pot with only pot-paid expenses is in the red by what the members owe; paying a member back lowers their paid in and the cash; member-paid rows marked completed count as their own pocket, with their total kept apart, and setting Paid by to the pot corrects them; deleted entries and other pots' entries are left out; switching pots never shows the other pot's numbers or an error; a pot that cannot be read gives an error and no numbers. What Home says on screen is in `components/features/dashboard/__tests__/MemberContributionsCard.test.tsx`. |
| [member-position.test.ts](./member-position.test.ts) | A member's look on screen comes from the order they were added to their pot. That order stays the same after a rename and after another member is removed, and is counted for each pot on its own. |
| [member-name.test.ts](./member-name.test.ts) | A name that another member of the pot has, or The Pot itself, is taken, whatever the extra spaces, upper or lower case, and way the letters are stored. Members of other pots and removed members don't count. A member can keep their own name, also when two already have the same one. What the form says and saves is in `components/sheets/__tests__/manage-members-sheet.test.tsx`. |
| [backup-restore.test.ts](./backup-restore.test.ts) | Files that are not a backup, and backups that are cut short, newer, incomplete or damaged, are each refused with their own sentence before the database or a file is touched. A good backup replaces the data with exactly its rows and right balances, also when its own balances are wrong or two members of a pot have the same name, and so does a backup made after any earlier migration. The preview does not count removed records. Closed after any one of its steps, a restore or an undo leaves all of the old data or all of the new at the next start, and undo goes back to what belongs to it. A restore that fails changes nothing and keeps the earlier undo. Undo brings back exactly the data from before, also after trying several backups and after an app update, and only one safety copy is kept. What the user is told about the older copy is what happens to it. A copy that cannot be read stops a restore unless the user was told it will be lost; one that is missing, as after a move to another phone, does not. What the screen says is in `components/sheets/__tests__/restore-sheet.test.tsx`. |

## How the database is made real

[helpers/node-sqlite.ts](./helpers/node-sqlite.ts) wraps sql.js (the SQLite
build the web app uses through jeep-sqlite) in the shape of the plugin's
`SQLiteDBConnection`. It copies the plugin behaviour the app depends on:
foreign keys on after open, `undefined` bound as NULL, `run`/`execute`/`executeSet`
in a transaction that rolls back on error, and one statement per `executeSet`
entry with anything after the first `;` ignored (as on Android). `closeAppAfter(n)`
acts as if Android closes the app after `n` statements.
[helpers/phone-files.ts](./helpers/phone-files.ts) is the app's own file storage in
memory; there a file that was being written is left half done. The emulator smoke
test checks on the real plugins that a failed `executeSet` leaves nothing behind, and
that a restore killed in the middle leaves the old data.

The plugin's own JSON export is not reimplemented here. The full backup and
restore through the real plugin belongs to the end-to-end tests.

## The v2.1.1 fixture

`fixtures/v2.1.1/` holds the migration SQL exactly as shipped in tag `v2.1.1`
and real-looking data written the way v2.1.1 writes it. Never edit these files:
they stand for data already on phones.

When a release that adds a migration ships, add `fixtures/<version>/` the same
way (copy the migrations from that tag, add data that uses the new columns)
and run the upgrade test from it too.
