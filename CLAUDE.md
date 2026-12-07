# Inkfast: working rules

Inkfast is a free, open-source governance desk for business (non-engineering) AI work. Every piece of AI work gets a receipt: sources, risk tier, approver, cost, outcome and what happens next.

## The bar
- The standard is Linear's precision, Nintendo's feel, Airtable's flexibility and Danny Meyer's hospitality.
- Built for business users first. Before adding anything, ask: would a finance analyst use this today?
- One question per screen. Every action ends with what happens next and who owns it.

## Look and feel
- Till Roll: ink on thermal paper on a desk, blue-black carbon paper in dark mode.
- Colors come from the palette in src/app/tokens.css. The stamp is the most saturated color on any screen. Controls stay ink on paper.
- The five moments (print, stamp, rail and spike, hold to the light, crumpled rescue) and the copy voice stay as built.

## Accessibility (a requirement, not a pass)
- WCAG 2.2 AA minimum. Every action works by keyboard alone, with visible focus.
- Every moment has a reduced-motion version and a quiet screen-reader equivalent.
- Color never carries meaning alone: every tier and status has a word and a shape.
- Sound and vibration are off by default, with remembered toggles.
- All tests and axe checks stay green in both themes before any commit.

## Copy
- Plain, warm, short sentences for a non-technical reader.
- No em dashes in any user-facing copy.

## Engineering
- Minimal dependencies. Justify each new one before adding it.
- Private fields are redacted on the server and never reach the browser.
- No receipt, agent or import can set or lower its own risk tier. Policy decides. An AI agent's stated risk can raise a draft's tier above policy's level for its kind, never lower it.

## Scope discipline
- Suggest extra features, screens, files or dependencies. Never build them without approval.

## Contributing
- Read CONTRIBUTING.md. Every contributor signs the CLA in CLA.md, and no outside pull request is merged without the project owner's approval.

## License
- Apache-2.0.
- The copyright line lives only in NOTICE, with no copyright headers in source files.
- LICENSE keeps the standard Apache-2.0 text, untouched, including its template line.
