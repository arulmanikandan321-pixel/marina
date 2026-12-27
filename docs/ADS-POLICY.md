# Marina — Monetization & Ads Policy

## Position
The core stays **free and fully functional** (MIT). Revenue should never require degrading the tool for users or compromising trust.

## Allowed revenue (in order of preference)
1. **GitHub Sponsors / Open Collective** — no tracking, best trust.
2. **Open-core hosted tier (“Marina Cloud” or self-host equivalent)** — config sync across machines, shared team policy, audit retention/export, SSO, managed adapters. Core local features remain free.
3. **Paid support / custom adapter development / training**.
4. **Ads — only on hosted web surfaces** (landing page, public docs site, optional hosted dashboard). Not in:
   - CLI output, MCP protocol responses, tool results, error messages,
   - the default local dashboard (if shown at all, one small sponsor slot, never popups/auto-play/interstitials).

## Ads rules (Google AdSense / similar)
- Consent-first: no ad/analytics scripts before the user accepts, where required (GDPR/UK/explicit opt-in regions); cookie banner with “reject non-essential” as easy as accept.
- Real privacy policy describing vendors/cookies; CCPA/CPRA “Do Not Sell/Share” handling as applicable.
- Never place ads in a way that looks like a tool/service result; no banners that mimic “upgrade to run this tool”.
- No artificial pageviews, no auto-refresh abuse, no popunders, no ads on error pages.
- Local dashboard sends no telemetry. Hosted dashboard collects only what the privacy policy says, aggregated.

## Revenue expectations (be realistic)
- Developer-tools web ads typically pay small CPMs and dev audiences use ad blockers; early revenue = pocket money unless traffic is large. Treat ads as a **financing line after traction**, not the business model.
- The durable model is hosted/team features + sponsors.

## Decision triggers
- Re-evaluate ads after ≥ 10k monthly docs/landing visits or ≥ 1000 weekly dashboard users.
- Drop ads if they measurably hurt installs/stars or violate user trust.
