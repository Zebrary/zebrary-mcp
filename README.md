<p>
  <a href="https://zebrary.io">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset=".github/assets/zebrary-wordmark-white.svg">
      <img src=".github/assets/zebrary-wordmark-black.svg" alt="Zebrary" width="240">
    </picture>
  </a>
</p>
<br>

**We measure AI before anyone trusts it.**<br>
The Zebrary MCP server: find the right offer and prepare your project brief, from your own AI assistant.

[![zebrary.io](https://img.shields.io/badge/site-zebrary.io-111111)](https://zebrary.io)
[![MCP 2026-07-28](https://img.shields.io/badge/MCP-2026--07--28-111111)](https://modelcontextprotocol.io/specification/2026-07-28)
[![CI](https://github.com/Zebrary/zebrary-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/Zebrary/zebrary-mcp/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-111111)](LICENSE)

---

[Zebrary](https://zebrary.io) audits, builds and monitors LLM agents, RAG systems and machine learning models, at fixed
prices. Connect this server to your AI assistant: it finds the offer that fits your situation, or the right first step
if you are not ready for it yet, and prepares a project brief with you.

```
https://mcp.zebrary.io/mcp
```

No account, no key, nothing to install. Briefs are never stored.

## Connect

The quickest way, in any AI assistant: paste this prompt.

```
Read https://zebrary.io/connect.md
```

Your assistant answers from the public catalogue and gives you the instruction to add the server to the app you
use.

Or connect it yourself:

| Client                        | How                                                                                     |
| ----------------------------- | --------------------------------------------------------------------------------------- |
| Claude Code                   | `claude mcp add --transport http zebrary https://mcp.zebrary.io/mcp`                    |
| Claude (web and desktop)      | In _Settings_, open _Connectors_ and add a custom connector with the URL                |
| Cursor (`~/.cursor/mcp.json`) | `{ "mcpServers": { "zebrary": { "url": "https://mcp.zebrary.io/mcp" } } }`              |
| VS Code (`.vscode/mcp.json`)  | `{ "servers": { "zebrary": { "type": "http", "url": "https://mcp.zebrary.io/mcp" } } }` |

Any other client that speaks MCP over Streamable HTTP works the same way.

## Use

Ask your assistant in your own words, in your own language:

> Our support agent cites the wrong page of the manual. Could Zebrary help, and with what?

It searches the catalogue, tells you which offer fits and how to start, and can prepare a brief with you: from what it
can see of your project if it has access to it, by asking you otherwise. It checks the brief, then hands it back to
you to email to hello@zebrary.io. Nothing is sent on your behalf.

The tools are enough on their own. Clients that expose MCP prompts (as slash commands, for instance) also offer
`prepare-brief`, the same path in one step.

| Kind   | Name                 | What it does                                                                                                     |
| ------ | -------------------- | ---------------------------------------------------------------------------------------------------------------- |
| tool   | `search_offers`      | Up to five offers for a situation described in plain words, best match first                                     |
| tool   | `get_offer`          | One offer in full: deliverables, acceptance criteria, access, price, how to start, what to do first if not ready |
| tool   | `list_offers`        | The whole catalogue, by line                                                                                     |
| tool   | `get_brief_template` | The project brief template, with a hint for each section and how to fill it in                                   |
| tool   | `validate_brief`     | Missing sections, secrets to remove, and whether a diagnostic is the better first step                           |
| prompt | `prepare-brief`      | The guided path from your situation to a brief ready to send                                                     |

Every tool is read-only. Answers are in English; your assistant talks to you in your language, and each offer links
to its English and French pages.

## Privacy and security

- **Briefs are never stored.** They are checked in memory and never leave the request. The server keeps no session.
- **No secrets in briefs.** `validate_brief` looks for credentials (API keys, tokens, private keys, passwords,
  connection strings) and refuses to call a brief ready while one is present. The check runs on the server, whatever
  the client does.
- **Minimal logs.** Each request logs its method, tool or prompt name, status and duration. Never the arguments, never
  request headers. A call to `get_offer` or `validate_brief` also tells the studio its tool name, and nothing else.
- **Bounded.** Requests are capped at 64 KiB, a brief at 20,000 characters, and each IP at 300 requests a minute.

Found a problem? See [SECURITY.md](SECURITY.md).

## How it works

A Cloudflare Worker with no runtime dependencies. It reads the catalogue that the Zebrary site publishes at
[`zebrary.io/catalog.json`](https://zebrary.io/catalog.json), so a change on the site reaches the server within
minutes, without a redeploy.

- **Protocol.** MCP revision [2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28) (stateless,
  `server/discover`, header checks) and the earlier revisions 2025-11-25, 2025-06-18 and 2025-03-26, on the same
  endpoint. Plain JSON responses: nothing here is long-running.
- **Without MCP.** [`zebrary.io/connect.md`](https://zebrary.io/connect.md) tells any assistant how to connect, or
  how to carry on from the public catalogue; the brief template is also served as plain Markdown at `/brief.md`.
- **Catalogue.** Validated field by field, with cross references. An invalid or unreachable catalogue never replaces a
  good one: the last good copy keeps being served.
- **Search.** Words folded, stemmed and weighted by rarity, titles first, in English and French. Measured in CI on
  [labelled buyer situations](test/eval/situations.json): the build fails if accuracy drops below its floor.
- **Tested.** Tests run in `workerd`, the Workers runtime, including conformance against the official
  [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk) in both protocol generations.

```
src/
  index.ts      Worker entry: routing, rate limit, logs
  http.ts       CORS, Origin check, body limits
  protocol.ts   JSON-RPC and MCP, both protocol generations
  tools.ts      tool definitions and calls
  prompts.ts    the prepare-brief prompt
  catalog.ts    catalogue validation and cache
  search.ts     offer ranking
  brief.ts      brief template and checks
```

## License

[MIT](LICENSE) © Zebrary
