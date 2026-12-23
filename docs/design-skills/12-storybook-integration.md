# 12 — Storybook Integration

**Integration Status:** **Not installed.** No `@storybook/*` dependencies or `.storybook/` configuration exist in this repository. They were intentionally left uninstalled during consolidation to avoid unnecessary dependency bloat.

## When to Adopt Storybook
Adopt Storybook only when the team needs isolated interactive review of shared UI primitives across multiple contributors.

## Suggested Scope If Added Later
1. Start with pure presentational primitives (buttons, status/provenance badges, dock tabs, `table.dt` wrappers, empty/stale/error state cards).
2. Add a global decorator toggling `document.documentElement.dataset.theme` between `modern` and `legacy`.
3. Import `src/index.css` directly so stories render the real Tailwind v4 + CSS variable tokens.
4. Keep market-data adapters, WebSocket clients, and canvas engines decoupled behind thin fixtures for stories — never mix mock fixtures into production `src/` modules.
