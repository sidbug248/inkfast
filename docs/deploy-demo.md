# Putting the public sample on the web

This is what it would take to host Larkmoor, the made-up sample, as a public demo. It is ready to deploy.

## What the public sample is

One setting turns any copy of Inkfast into the public sample: `INKFAST_PUBLIC_DEMO=1`. With it on:

- Every screen shows Larkmoor Provisions, the made-up company. No real desk is ever opened or created.
- Every screen says at the top that it's a read-only sample, and how to try signing (run Inkfast on your own computer).
- Every change is refused in plain words: stamping, new receipts, Setup, sharing, backups, file uploads, bringing in a pilot, and switching desks. Every visitor sees the same Larkmoor, and nobody can put words on it for others to see.
- It answers to whatever web address it's hosted at. A normal desk only answers on its own computer.
- It makes no calls to anywhere else. The fonts are in the app, and link previews are drawn on the server.

What a visitor can't do: press the stamp and see it land. That needs a copy of their own. A later version could give each visitor a private copy of Larkmoor that resets itself; that isn't built.

## What hosting needs

- **A server that keeps running, with a disk it can write to.** Inkfast keeps the sample in a small SQLite file, using the SQLite built into Node. A serverless or "functions" host won't work. A small virtual machine or a container host with a persistent process does.
- **Node.js 24 or newer.**
- **About 512 MB of memory** and one copy of the app. Larkmoor is built into a file on first visit, and it never changes after that.
- **A web address and HTTPS.** The host or a reverse proxy in front of it provides the certificate.

## The steps

```bash
npm ci
node node_modules/next/dist/bin/next build
```

Then start it with these settings:

| Setting | Value | Why |
| --- | --- | --- |
| `INKFAST_PUBLIC_DEMO` | `1` | The read-only public sample |
| `INKFAST_URL` | `https://<the demo's address>` | Link previews draw from this address |
| `NEXT_TELEMETRY_DISABLED` | `1` | Nothing is reported to anyone |
| `INKFAST_DATA_DIR` | `desk-data` (the default) | Must be inside the app's folder. Safe to wipe on every deploy |

```bash
node node_modules/next/dist/bin/next start --port 3000 --hostname 0.0.0.0
```

`--hostname 0.0.0.0` lets the host's proxy reach it. Don't use `npm start` (scripts/start.mjs) for this: it's built for a desk on one computer, and it keeps the desk on 127.0.0.1.

## Before it goes live

1. Run the whole suite and `npm audit` on the exact commit being deployed.
1. Ask the host for basic rate limiting. Drawing a link preview takes real work on the server, so a flood of preview requests is the one thing worth limiting.
1. Open the demo on a phone and a laptop, in light and dark, and press Approve once to see the refusal.

## What it costs

A small always-on server, a domain name and a certificate. Free certificates are common. Nothing in Inkfast needs a sign-up or a paid service of its own.
