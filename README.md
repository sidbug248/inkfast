# Inkfast™

Put it in ink.

Every piece of AI work gets a receipt: its sources, its risk tier, who approved it, what it cost, what it produced and what happens next. Inkfast is a free, open-source governance desk for the people in a business who use AI every day, and it runs on your own computer.

Inkfast is a tool, not legal or financial advice.

## Trust model

- **Tamper-evident.** When a receipt is signed, every field is hashed with its own random salt, and one fingerprint covers them all. That shows whether a receipt changed after it was signed. It can't show who sealed it: anyone with a copy of the desk's file could change a receipt and seal it again.
- **"Signed" means a named person approved it at the desk.** There are no logins, so the signer is the name picked in "Who is signing". Nothing proves who pressed the button.
- **An AI agent's name is what the agent reports.** Anything on this computer that can reach the MCP server or the drop folder can file a draft under any name. A person reviews every draft, and no agent can sign.
- **What a link you were sent proves.** A verify link copied from the desk pins the fingerprint, and the chain of things added since. Opened later, it says No if the receipt was rewritten, or if something added after signing, like a withdrawal, was taken away. Nothing can catch a brand new link made by someone who controls the computer.
- **Where links open.** On this computer, or on your network when sharing is on. Nobody outside your office can open them yet.

The details, and what this version can't prove, are under [How a verify link can be trusted](#how-a-verify-link-can-be-trusted).

## Start it

You need [Node.js 24 or newer](https://nodejs.org).

On Windows, double-click `start-inkfast.cmd`. Anywhere else:

```bash
npm start
```

Windows PowerShell blocks `npm` by default with a "running scripts is disabled" error. Use `npm.cmd start` there, which needs no change to your security settings.

The first run installs what it needs into this folder and takes about a minute. Then Inkfast opens on an empty desk at http://localhost:3000, with two doors: make your first receipt, or look around Larkmoor, a made-up company with a week of work on its desk. Nothing is sent anywhere. Keep the window open while you use it, and close it to stop Inkfast. If port 3000 is held by a program that isn't Inkfast, it tells you which one and leaves it alone.

Press `?` on the desk for keyboard shortcuts.

### Formerly Receipts

Inkfast was called Receipts until November 2026. What was set up under the old name keeps working: `start-receipts.cmd`, settings named `RECEIPTS_...` (each is `INKFAST_...` now, and the new name wins if both are set), and an agent connected under the name `receipts`. The desk's data stays in `desk-data`. The tags inside every seal keep the original name, so every receipt signed before the rename still rechecks.

## What it does

- **A receipt for each piece of work.** Paste or drop the work, say where it came from and fill in what you know. Only its name and kind are required. Whatever's blank shows as missing, and the form is the receipt itself.
- **A Test kind.** File a receipt as Test to try Inkfast, or to check an agent's connection. It's low risk in every policy and labelled Test everywhere. History leaves it out unless you turn on "Show test receipts", and so do exports, cost per outcome and the desk's alerts. It can be signed, but never stamped onto a PDF, an email or a badge, and its verify page says it's a test.
- **Policy sets the risk tier.** No receipt, agent or import can set or lower its own. An AI agent that files a draft can say it's riskier than policy thinks, and the tier rises to match; it can never say less. Light, Standard or Strict: you pick one in Setup, and it decides who has to sign what.
- **A real stamp.** A named approver signs, and either names who owns what happens next or marks the work finished. After that, the receipt doesn't change. Updates, and anything that was blank when it was signed, are added later, dated and labelled as added later.
- **Signed work can be withdrawn, and replaced.** It takes a name and a reason. What was signed stays on record, and every link to it says No, including links already sent. A withdrawn receipt offers "Make its replacement". The new receipt records what it replaces, and once it's signed, the old link points to it. The withdrawn receipt itself is never changed.
- **Nothing withdrawn disappears.** Work taken back before anyone signed it stays on This week for the week it was withdrawn in. If it had already gone out unsigned, the week's answer still says so: withdrawing it afterwards doesn't turn the answer back to yes.
- **Verify links.** Anyone you send one can check a receipt, with no account. Private details are hidden, and the server still rechecks them. Signed work with no sources or checks on record never gets a plain yes: its verify page, the receipt and This week all say what's missing.
- **History.** One tab with everything that happened on the desk, a week at a time, newest first: who made, changed, signed or withdrew what, people and policy changes, pilot rescues, sharing and restores. Filter by who and what, step back a week, or download it as a spreadsheet. Each receipt ends with its own short history. It's read from the desk's log, which can't be changed, and nothing on it changes anything. Private values never appear in it.
- **Every check has a label.** Pass, Fail, Approved exception, Not applicable or Unknown, each with a word and a shape, worked out on every read and never stored. A check counts as a pass only with evidence attached; marked passed with nothing behind it, or not run, it's unknown, never a pass. The verify page counts them the same way.
- **Evidence is private unless you say otherwise.** On a verify page, private evidence shows only as "Evidence attached (private)", with who attached it and when. It still counts toward a pass, and the seal still covers it. Whoever attached a piece can make it public, or private again, while the work is open. Once signed, the choice is sealed. Evidence an AI agent sends is always private.
- **Exceptions expire.** A signer can approve a check that's Fail or Unknown as an exception, with a reason and a last day, up to a year away, both sealed with the signature. A failed check, or one not run yet, then no longer stops the signature; anything else in the way still does. After its last day the check counts as a fail, the receipt's rail says so, and its verify page stops giving a plain yes, until someone who could sign it renews the exception. This week names it too, however long ago it was signed. A renewal is a dated, named note chained to the seal. What was signed never changes.
- **Alerts.** Work that has stalled and work over budget, worked out from the data and the policy in force.
- **Cost per outcome.** What AI work cost and what it bought, in whole cents. A missing cost is never counted as $0, and hours are never turned into dollars.
- **Pilot rescue.** Bring in what a stalled AI pilot left behind. Inkfast rebuilds its trail as receipts, shows every place it broke, and lays out four weeks to a clear go or no-go.
- **People.** Add the people on your desk in Setup. A name can be fixed while only open, unsigned work names it, and that work takes the fixed name too. Once something signed, withdrawn or rescued names it, the name is on record: to change it, add the new name and mark the old one as no longer here: they stop being offered for new work and signatures, stay on everything they made or signed, and can be brought back. Nobody is deleted.
- **Receipts travel with the work.** On a signed receipt, "Stamp it onto a PDF or an email" adds a small seal, a few plain lines and a QR code to the verify link in new room below the PDF's last page, so nothing on the page is covered, and puts the receipt's id and fingerprint in the PDF's own document information. It also gives an email footer and a markdown badge to copy. Whoever receives the PDF can drop it on the verify page's "Check a file": it says, in their own browser and without uploading anything, whether it's the very file that was stamped or was changed after. While sharing is off, the panel says the link only opens on this computer.
- **The ground moved.** A source that's a file on this computer (type its full path, like `C:\Finance\q3.xlsx`) is fingerprinted when the receipt is signed. A file on another computer, like a network share (`\\server\share\q3.xlsx`), is opened only if the signer says yes when signing, because opening it sends that computer your Windows sign-in. A no signs it without a fingerprint, and the receipt says so. An agent can't name one at all. A drive letter mapped to a share looks like a local drive, so it isn't asked about. If it later changes or disappears, the receipt, This week, History and the verify page say so, with the day it was noticed, and the verify page says it was signed against sources that have since changed instead of a plain yes. What was signed never changes: the note is added later, chained to the seal. The path never shows on a verify link. Web links are never fetched on their own: "Check this link now" goes online once when you press it, says where, and refuses addresses on private networks. On signed work, a page that's different from its last check, or gone, gets the same note.
- **AI agents file their own drafts.** Claude desktop, Claude Code, Codex, or any agent on your computer can file a draft receipt for work it did, through a local MCP server or a drop folder: what it was asked, the model, its sources, the checks it ran and the cost. Every draft waits for a named person. An agent's checks are its claims until evidence is attached, and then read as verified. Its draft keeps what it was given, what it inferred and what it changed apart. An agent can't sign, approve or withdraw anything, and policy still sets the tier. Setup lists each agent with a switch to turn it off. How to connect one: [docs/agents.md](docs/agents.md).
- **Backups.** One button on the Setup screen, or `npm run backup`. Before Inkfast moves a desk's file to a newer layout, it saves a copy in the backups first.
- **The sample says so.** While you look around Larkmoor, every screen says at the top that it's a made-up sample, with the way back to your own desk.

## The feel

The paper is thermal paper on a desk: grained, torn at both ends, with a blue-black carbon-paper theme. The colors are Inkfast's own palette, and the stamp is the most saturated color on any screen. Five moments carry the feel. A receipt prints line by line the first time you open it. The stamp lands with weight and never makes you wait. Home hangs open receipts on a ticket rail and spikes the stamped ones. On a verify page you can hold the receipt to the light and see a watermark drawn from its fingerprint. A stalled pilot arrives crumpled, and the rescue smooths it out and tapes a fix over each hole.

## Rescue a stalled pilot

On Pilot rescue, choose **Bring in a stalled pilot**. Three steps: which pilot, what it left behind, and a check of everything Inkfast read before anything is kept. Nothing leaves this computer, and no AI model is asked anything.

What you can bring, and any of it can be missing:

- **A pilot log**: a spreadsheet saved as CSV, one row per piece of work. Start from [the template](docs/pilot-log-template.csv), or use your own column names. Blank cells are fine. The template's example row is skipped if you leave it in.
- **A spend sheet**: any CSV with a date column and an amount column, like a card statement or a billing export. Only dollars are added up.
- **The pilot's folder**: any files. Inkfast takes a fingerprint of each one and reads none of them. They stay where you keep them.

To save a spreadsheet as CSV: in Excel, choose File, Save As, then CSV UTF-8. In Google Sheets, choose File, Download, then Comma-separated values.

The log's columns are matched by name, ignoring case and punctuation:

| Becomes | Column names it understands |
| --- | --- |
| When it was done | Date, When, Day, Done on, Made on, Created |
| Work | What was made, Work, Title, Output, What, Deliverable, Item, Task, Name |
| Summary | Summary, Description, Details, Notes, About |
| Kind of work | Kind of work, Kind, Type of work, Work type, Category, Type |
| Made with | Tool, Tools, Made with, Model, AI tool, AI, App |
| Made by, kept as words | Made by, Who, By, Author, Maker, Person, Done by |
| Sources | Sources, Source, Inputs, Input, References, Based on |
| Checks, quoted | Checks, Check, Tests, Test, Review, QA, Tested, Quality check |
| A note, not a signature | Approved by, Approver, Signed off by, Sign off, Reviewed by |
| Cost, in dollars | Cost, Spend, Amount, Price, USD, Dollars |
| Hours, tokens | Hours, Hrs, Time spent, Time. Tokens, Token count |
| Outcome | Outcome, Result, Impact, What it produced |
| What happens next | Next step, Next, What happens next, Follow up, Action |
| Who owns it, kept as words | Next owner, Owner, Owned by |
| Files, matched by exact name | Files, File, Attachments, File name, Output file |
| A link to the work | Link, URL, Output link |

A column Inkfast doesn't use is listed on the review with the reason, never dropped in silence. Columns like Risk, Tier, Status, Approved or Stamp are never used: policy sets the tier, and only signing on this desk makes a signature. What they said is shown on each receipt as the log's words.

How rebuilt receipts stay honest:

- Every rebuilt receipt is marked "Rebuilt copy", says which row it came from, and can't be signed, changed or shared with a verify link.
- Every value says whether it came from the log, was worked out by Inkfast, or is missing, and why.
- A log's "approved" or "checked" stays a claim. A missing cost says "Not recorded", never $0.
- Its tier comes from your policy today, and the receipt also says the pilot ran without one. A kind of work the log names is matched only by its exact name; any other match is yours to make on the review, and it's recorded with who and when.
- Names in the log are never added to your people. The rescue's lead and each week's owner come from your list.

Starting the rescue sets its dates: week 1 starts that day, and each week is seven days. The report is a plan to follow. Inkfast doesn't tick weeks off: it marks a break fixed only when it can see that for itself, as it can with the owner once the rescue starts and with the risk tiers once every piece has a kind. Every fix says where it gets done: on the report, in your pilot log, on the review step, on new receipts, or outside Inkfast.

A rebuilt receipt can't be changed, so anything wrong or missing in what was brought in is mended in the log. Correct it in your spreadsheet, then press **Bring this pilot in again** on the report. It updates the same rescue: the start date and the week owners stay, a break that's mended drops off the list, and the receipts rebuilt the time before are kept, listed under "Rebuilt before".

The rescue ends in a **go or no-go**. It has its own short form: go or no-go, why, who is writing it, and that they've read the report. It's saved as a receipt of its own kind, "Go or no-go decisions", which every policy rates high risk, so a named approver signs it, and never the person who wrote it. On a desk with only one named approver, the form and the receipt say so and point to Setup to add a second; the decision waits, saved, until then. Signing a no-go asks who winds the pilot down, and the report shows who. The receipt says when in the plan it was written, so a decision made early never reads as if four weeks had run. It can be written at any point once the rescue has started, from the button at the top of the report, and it sits under Pilot rescue, its receipt too. Once it's signed, the report shows the decision and the rescue is closed. Withdrawing the decision reopens the rescue, and the report says a decision was signed and withdrawn, by whom and why.

A rescue that's set aside is never deleted. It stays listed on Pilot rescue, with who set it aside, when and why, and its report still opens, read-only, with its rebuilt receipts.

## How a verify link can be trusted

When a receipt is signed, every field gets its own hash, made with its own random salt, and one fingerprint covers them all. On every visit, the server recomputes all of it from what's stored right now, including the fields it hides.

| The page says | When |
| --- | --- |
| Yes. A named person signed it. | Everything matches |
| Signed, but nobody recorded its sources or checks. | Everything matches, but nothing is on record behind the signature. It names what's missing, and Home and the receipt say the same |
| Not yet. Nobody has signed it. | It's still open |
| No. This receipt changed after it was signed. | Something stored no longer matches. It names the part and never the value |
| No. This isn't the receipt you were sent. | The fingerprint in the link is different |
| No. This work was withdrawn. | Someone took it back, before or after it was signed, and it says who and why |
| No. This receipt can't be checked right now. | Anything went wrong while checking. It can never read as a yes |

Links copied from the desk carry the fingerprint. Once something has been added after signing, they also carry `n`, how many records were on its chain when the link was copied, and `head`, the hash of the last of them. "Check it yourself" opens `/verify/<id>/proof.json`, which holds shown values with their salts and only hashes for the rest. To recheck one without trusting the server:

```bash
node scripts/check-proof.mjs http://localhost:3000/verify/<id>/proof.json "<the verify link you were sent>"
```

`scripts/proof-checker.mjs` imports nothing from Inkfast, so anyone can read all of what it does. The format is in `spec/receipt-v0.5.json`. Every v0.1, v0.2 and v0.3 receipt is still valid. v0.2 added what an agent was asked and which agent filed the draft, both sealed with the work, and what it was asked never shows on a verify link. v0.3 adds which receipt an agent's work continues and who it goes to next, also sealed with the work. v0.4 adds a note that can follow any signed receipt: its next step was marked done, or that was undone. It chains onto the seal like a withdrawal does, so what was signed doesn't change. v0.5 lets each tool say its model's origin: who provides the model and where it ran. Only receipts that say it are written as 0.5.

Anything added after signing chains onto the fingerprint, so what was signed never changes. A withdrawal is the last record on that chain. A link already sent still matches the fingerprint, finds the withdrawal and says No, and the outside checker says No and exits with a failure.

**What this doesn't prove, yet:**

- A seal makes a receipt tamper-evident: it shows whether the receipt changed since it was signed. "Signed" means a named person approved it at the desk. The seal can't show who sealed it, because anyone with a copy of the desk file could change a receipt and seal it again. Nothing in this version closes that gap.
- There are no logins, so the signer is the name picked at the desk. The verify page says so.
- Someone who controls the computer can rewrite a receipt and hand out a new link. A link already sent, with its fingerprint, catches that. Nothing in this version catches a brand new link.
- Only the server can recheck hidden fields, because only the server has their salts. An outside checker covers what's shown.
- A chain can't notice its last record going missing on its own. The database refuses that delete, so it takes someone removing the guard on the computer itself. A link copied after that record was added pins the chain as it was, and then the page and the outside checker both say No. A link copied before it, or one carrying only the fingerprint, can't tell, and a withdrawn receipt would say Yes again on it.
- Restoring an older backup undoes any withdrawal made since. The restore warns you first, and afterward it names what came undone so you can withdraw it again.
- A preview already showing in a chat stays as it was until that app fetches it again. The verify page itself is always rechecked.

## Sharing, and who can reach what

By default the desk answers on this computer and nowhere else, so a verify link only opens here.

Verify links, and the QR codes stamped onto PDFs, point at this computer or at the share door below, over plain HTTP. Nobody outside your office can open them, even with sharing on. Verify links hosted on the web aren't built. Inside the office, a verify page's "Check a file" still says, without uploading anything, whether a PDF is the one that was stamped.

To share verify links with people on your network, turn on **Share verify links** in Setup. It's off until you turn it on, and it's off again every time Inkfast starts. While it's on, every screen of the desk says so at the top, with the address people will use.

It opens a second door on your network, one port above the desk (3001 if the desk is on 3000). It lets through verify pages and what they need to draw themselves, and nothing else: no desk, no data, no way to change anything. Copied links then point at that door. Starting Inkfast with `npm start -- --share` opens the same door from the start, and it stays open until Inkfast is closed. To share beyond your network, put your own tunnel or reverse proxy in front of that port, and set `INKFAST_URL` to that address so link previews draw correctly. Hosting isn't built in.

```bash
npm start -- --desk-on-network
```

This puts the whole desk on your network for 30 minutes, for trying the stamp on a phone. There are no logins, so anyone on that network can read and sign until then. It prints a warning with the time it stops, and every screen of the desk says the same at the top. When the time is up, the desk goes back to this computer only, by itself, and keeps running. To stop sooner, close Inkfast.

## Your data

- It lives in `desk-data/` in this folder, and git ignores it. Inkfast refuses to store anything outside this folder.
- `desk.db` is your desk. `demo.db` is Larkmoor, and resetting it can't touch your desk.
- Pasted and dropped work is stored in `desk.db`, so one backup holds everything. Verify pages never serve file contents.
- Copying the folder can't safely back up a running database. Use the button on Setup, or:

```bash
npm run backup
npm run backup -- --list
npm run backup -- --restore <name>
```

Backups go in `desk-data/backups`, and the last 10 are kept. A restore saves how the desk looks first, so it can be undone. A backup lives on this computer, so copy the file somewhere else too.

Nothing reaches another server while building or running. The fonts are in `public/fonts`, under their open font license.

## A public sample on the web

`INKFAST_PUBLIC_DEMO=1` turns a copy into a read-only public Larkmoor: no real desk, every change refused in plain words, and every screen says so at the top. It's ready to host and isn't hosted. What hosting it would take is in [docs/deploy-demo.md](docs/deploy-demo.md).

## Accessibility

WCAG 2.2 AA is the minimum. Every action works by keyboard alone, every moment has a reduced-motion version and a quiet screen-reader equivalent, and color never carries meaning alone. Sound and vibration are off by default.

Automated checks can't hear a screen reader. A real listening pass with NVDA and VoiceOver, and testing with disabled users, are still to come.

## Working on it

```bash
npm run build
npm test
npm run test:browsers
npm run validate
npm run screenshots
```

`npm test` needs a build first, since it tests what you'd really run. On Windows it uses the Edge already on your machine, and checks the look against screenshots taken there. On a Mac or Linux it runs in Playwright's own Chromium, which `npm run test:browsers` fetches, and the look tests are reported as skipped. The verify page's promises also run in Firefox and WebKit, which `npm run test:browsers` fetches into `node_modules`, not globally. Tests keep their data in `desk-data-test`, and never touch a real desk.

Dependencies are deliberately few: Next.js and React to run it, pdf-lib and qrcode-generator (both MIT, pure JavaScript, no network use) to stamp PDFs, and Playwright, axe, Ajv and TypeScript to test it. Storage is the SQLite built into Node.

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md) first. Every contributor signs the [Contributor License Agreement](CLA.md), CLA v1.0, once: a pull request can't be merged until its author has signed it. No outside pull request is merged without the project owner's approval.

## License

Apache-2.0. See [LICENSE](LICENSE) for the terms and [NOTICE](NOTICE) for the copyright and the third-party notes.

Inkfast™ is a trademark of Eternity Flux Solutions LLC. The Apache-2.0 license does not grant permission to use the name or logo.

Owned by Eternity Flux Solutions LLC; maintained by Mohsin Siddiqi.
