# Security

Thank you for taking the time to look. Reports are read by the people who maintain this project at Eternity Flux Solutions LLC.

## How to report a vulnerability

Email **security@eternityflux.com**. Please don't open a public issue or pull request for a security problem.

GitHub's private vulnerability reporting will be turned on for this repository when it's created on GitHub. Once it's on, you can also report privately from the repository's Security tab.

Say what you found, how to reproduce it, which version or commit you tested, and what someone could do with it. A short proof of concept helps. Please leave out anyone's real data.

## What happens next

- We reply to say we have your report, usually within a few working days.
- We work out how serious it is and fix it in private.
- We tell you before the fix goes public, and credit you in the changelog if you'd like that.

Please give us a reasonable time to fix it before you talk about it publicly.

## What's in scope

The desk, its verify pages and proofs, the outside proof checker, the MCP server and drop folder for agents, the backup and restore tools, and the scripts in this repository.

These are known limits, written down in the README, and not vulnerabilities on their own:

- There are no logins. The signer is the name picked at the desk.
- A seal is tamper-evident: it shows whether a receipt changed since it was signed, and it can't prove who sealed it. Someone with the desk's file can change a receipt and seal it again. A link already sent, with its fingerprint, catches that.
- An agent's name is what the agent reports about itself.
- The desk answers on this computer only, unless someone turns on sharing or the short network test.
