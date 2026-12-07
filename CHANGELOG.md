# Changelog

What changed in each release, newest first. Dates are when the release was published.

## 0.3.0 (2026-12-06)

- **Mark a next step done.** On a signed receipt, a person at the desk can mark its next step done, and undo that. The receipt says who marked it and when, History logs it, and the verify page says it was marked done. A finished step leaves Waiting on me, on This week and in History.
- **Sealed the same way as a withdrawal.** Each mark is a note chained onto the seal, under the same addendum tag as before. What was signed doesn't change, and every receipt still rechecks.
- **An AI agent can't mark one.** It can say the work is done in a draft, and a person marks it.
- **Spec v0.4.** The receipt format adds `next_step` to the kinds of note that can follow a signature. Nothing inside a receipt changes, so receipts keep the version they were written with. The seal's tags are unchanged.
- **A fresh start for this repository.** It was set up again at 0.3.0, as one commit. The earlier releases are described below. The screenshots and the pictures the tests compare against are now drawn from this edition's own build every time.

## 0.2.0 (2026-12-06)

- **Waiting on me.** This week can show only what's waiting on you: work to sign that policy lets you sign, fixes you own and next steps you own. History can do the same for any one person. It's the name picked on this computer, not a login.
- **Costs by AI agent and by tool.** Cost per outcome can group the tape by the agent that filed the work or by the tool it was made with, and lists what each agent filed: signed, still open, withdrawn, and what its known costs add up to.
- **Handing work on.** An agent filing a draft can say which receipt the work continues and who it goes to next. Both are sealed with the work and shown on the receipt. They never change a risk tier.
- **Spec v0.3.** The receipt format adds `parent_receipt` and `handed_to`, and the agent draft format v0.2 accepts them. Every v0.1 and v0.2 receipt stays valid and still rechecks. The seal's tags are unchanged.

## 0.1.0 (2026-12-06)

The first public edition. It includes:

- A receipt for each piece of AI work, with risk tiers set by policy and a named person's stamp.
- Withdraw and replace, verify links with a fingerprint pin, and an outside proof checker.
- Five labels on every check, private evidence, and approved exceptions that expire.
- History, alerts, cost per outcome, and pilot rescue with a go or no-go that needs a second person.
- AI agents filing drafts over a local MCP server or a drop folder.
- PDF and email stamps with a QR code, "Check a file", and source-change tracking.
