# Changelog

## 1.0.0 (unreleased)

- Tools: `search_offers`, `get_offer`, `list_offers`, `get_brief_template`, `validate_brief`; prompt `prepare-brief`.
  Answers in English, search and briefs in English or French, links to both language versions of each offer.
- MCP revision 2026-07-28 (stateless, `server/discover`, header checks) alongside 2025-11-25, 2025-06-18 and
  2025-03-26 on the same endpoint.
- Catalogue read from `https://zebrary.io/catalog.json`, validated, cached in memory, last good copy served when the
  site cannot be reached.
- Conformance tests with the official MCP TypeScript SDK (v2) in both protocol generations.
- Search evaluation on 46 labelled situations, with floors enforced in CI.
- `get_offer` says how to start, and where to start instead when the offer's prerequisites are missing.
- `get_brief_template` says how to fill the brief in, with or without access to the user's project, in their language.
- Brief headings recognised whatever the apostrophe, case, accents or level.
- `GET /brief.md`: the brief template as plain Markdown, for assistants that cannot connect.
