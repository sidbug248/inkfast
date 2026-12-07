# Contributing to Inkfast

Thank you for wanting to help. Inkfast is maintained by Eternity Flux Solutions LLC.

## How pull requests are handled

Every pull request is read. No outside pull request is merged without the project owner's approval, and that holds even after you've signed the CLA. A pull request can be open for a while before it gets an answer.

For anything bigger than a small fix, open an issue first and say what you'd like to change and why. That saves you building something that won't be merged.

A security problem goes to the address in [SECURITY.md](SECURITY.md), never to a public issue. Everyone who takes part follows the [code of conduct](CODE_OF_CONDUCT.md).

## Contributor License Agreement

A pull request can't be merged until its author has signed our Contributor License Agreement, CLA v1.0. You sign it once.

When you open your first pull request, a bot (the CLA Assistant Lite GitHub Action) comments with a link to the CLA. Read it, then reply on the pull request with exactly this line:

```
I have read CLA v1.0 and I hereby sign CLA v1.0
```

The signature record is public. The bot keeps your GitHub username, your GitHub user id, the time you signed and the pull request number in this repository, on its `cla-signatures` branch, for anyone to see.

In short, and the full text is what counts:

- You keep ownership of your contribution. You give Eternity Flux Solutions LLC a license to use it in this project and in related products under any terms, open source or commercial, including our paid edition.
- You also give a patent license for your contribution.
- You confirm it's your own work, or that you have the right to submit it. If part of it was made with AI tools, you confirm you have the right to submit that too, and that it doesn't knowingly copy someone else's code against its license.
- The project's names, logos, mascots and slogans stay the company's. The CLA gives no right to use them.

If you are contributing on behalf of your employer, check with them first. A company may need to sign a corporate agreement before you can contribute.

A pull request whose author hasn't signed CLA v1.0 stays open but can't be merged.

The full text is in [CLA.md](CLA.md).

## Before you open one

- Read [CLAUDE.md](CLAUDE.md). It's the project's working rules, for people and for AI coding tools alike: accessibility, copy, privacy and how risk tiers are decided.
- Run the full check and make sure it's green:

```bash
npm run build
npm run validate
npm test
```

- On Windows, `npm test` runs in the Edge already on your machine, and checks the look against screenshots taken there. On a Mac or Linux it runs in Playwright's own Chromium instead: run `npm run test:browsers` once to fetch it, with Firefox and WebKit, into `node_modules`. The look tests are then reported as skipped, not failed, because their screenshots are Windows ones. Everything else has to pass.
- Every pull request also runs the build, the data check and the engine tests on GitHub, with no secrets needed.
- Keep dependencies few. If your change needs a new one, say why in the pull request.
- Keep copy plain and short, with no em dashes.
- Never send a private field to the browser, and never let a receipt, an agent or an import set or lower its own risk tier.
