# Third-party notices (attribution — bundled skill content documented below; no third-party MCP server code is bundled)

Marina (MIT) launches third-party MCP servers from their own packages at the user's request.
Nothing in the server table below is copied into, linked into, or distributed with Marina's source or installers.
Names and licenses are recorded for attribution and transparency.

## Bundled skill content (`resources/skills/`)

The `skills` adapter also ships a bundled library of community skill content (SKILL.md folders,
references, and supporting files) under `resources/skills/`, read at runtime as the
"marina bundled skills" root. This content is **not** Marina code and is **not** relicensed
under Marina's MIT LICENSE:

- Each skill retains its original author's copyright and its own license terms, recorded in
  that skill's `LICENSE` file and/or its frontmatter `license` field where present.
- `resources/skills/NOTICE.md` indexes every bundled skill with its detected license and
  declared origin: many carry Apache-2.0 or MIT terms in-folder, while others declare no
  license in their folder — treat those as all-rights-reserved until the upstream author
  clarifies, and check the individual skill folder before redistributing modified copies.
- No skill in the current bundle declares a GPL license, and no GPL code is bundled.
- Marina does not execute bundled skill scripts itself; skill files are instructions and
  reference content for agents, loaded as MCP resources/prompts.

Bundled-skill attribution corrections are welcome via an issue; please name the skill folder.

| Project / package | Maintainer | License | Used as |
|---|---|---|---|
| Serena (`oraios/serena`, PyPI `serena-agent`) | Oraios AI | **GPL-3.0-or-later** | Opt-in external adapter only; **never bundled**; user installs separately |
| Playwright MCP (`@playwright/mcp`) | Microsoft | Apache-2.0 | External adapter (user installs/launches) |
| Model Context Protocol servers (`@modelcontextprotocol/server-filesystem`, `mcp-server-git`) | MCP / LF Projects | filesystem: MIT OR Apache-2.0 (verified `src/filesystem/LICENSE`); mcp-server-git: MIT | External adapters, opt-in (the former `server-github` package is replaced by Marina's own MIT `github` adapter) |
| `mcp-server-docker` | adamdude828 | MIT | External adapter, opt-in |
| `@ahmetkca/mcp-server-postgres` | ahmetkca | MIT | External adapter, opt-in (needs live DB) |
| Context7 remote MCP (`mcp.context7.com`) | Upstash | Hosted service terms | Remote URL adapter, opt-in only |
| Zoho Catalyst MCP (`catalyst.zohomcp.in`) | Zoho | Proprietary service terms | Remote URL adapter, opt-in only |
| AWS API MCP (`awslabs.aws-api-mcp-server` 1.6.2) | AWS Labs | Apache-2.0 | External adapter, opt-in |
| Brave Search MCP (`@brave/brave-search-mcp-server` 2.2.0) | Brave | MIT | External adapter, opt-in |
| Chrome DevTools MCP (`chrome-devtools-mcp` 1.17.0) | ChromeDevTools | BSD-3-Clause | External adapter, opt-in |
| Cloudflare MCP (`@cloudflare/mcp-server-cloudflare` 0.2.0) | Cloudflare | Apache-2.0 | External adapter, opt-in |
| Exa MCP (`exa-mcp-server` 3.7.0) | Exa | MIT | External adapter, opt-in |
| Firecrawl MCP (`firecrawl-mcp` 3.47.0) | Firecrawl / Mendable | MIT | External adapter, opt-in |
| GitLab MCP (`@zereight/mcp-gitlab` 3.4.3) | Zereight | MIT | External adapter, opt-in |
| Jira remote MCP (`mcp.atlassian.com`) | Atlassian | Atlassian hosted service terms | Remote URL adapter, opt-in only |
| Linear remote MCP (`mcp.linear.app`) | Linear | Linear hosted service terms | Remote URL adapter, opt-in only |
| MongoDB MCP (`mongodb-mcp-server` 3.6.0) | MongoDB | Apache-2.0 | External adapter, opt-in |
| Next.js DevTools MCP (`next-devtools-mcp` 0.4.2) | Vercel / Next.js contributors | MIT | External adapter, opt-in |
| Notion MCP (`@notionhq/notion-mcp-server` 2.7.0) | Notion | MIT | External adapter, opt-in |
| Railway remote MCP (`mcp.railway.com`) | Railway | Railway hosted service terms | Remote URL adapter, opt-in only |
| Slack remote MCP (`mcp.slack.com`) | Slack | Slack hosted service terms | Remote URL adapter, opt-in only |
| Supabase MCP (`@supabase/mcp-server-supabase` 0.23.0) | Supabase | Apache-2.0 | External adapter, opt-in |
| Tavily MCP (`tavily-mcp` 0.2.22) | Tavily | MIT | External adapter, opt-in |
| Vercel MCP (`vercel-mcp` 0.0.7) | Vercel | MIT | External adapter, opt-in |
| Any other MCP server the user adds via a manifest | respective owner | respective license | Manifest metadata only |

Apache-2.0 attribution note (Playwright): licensed under the Apache License, Version 2.0 —
https://www.apache.org/licenses/LICENSE-2.0. No NOTICE file content from the upstream project is
redistributed because Marina does not redistribute the project's files.

Report attribution corrections via an issue; we will update this file.
