# 13 — Penpot Integration

**Integration Status:** **Unavailable (not connected).** No Penpot instance URL or API token is configured in this repository.

## Why Keep Open-Format Compatibility
Penpot uses open SVG/CSS/W3C Design Tokens JSON conventions, making it a viable self-hosted alternative to Figma for teams managing design systems internally.

## Mapping MEVO Tokens to Penpot
- Export tokens from `docs/MEVO_DESIGN_SYSTEM.md` using a W3C Design Tokens structure (`$value`, `$type`) organized into `modern` and `legacy` sets.
- Map typography directly to `Plus Jakarta Sans` and `JetBrains Mono`.
- If a Penpot API integration is provisioned later, keep `PENPOT_BASE_URL` and `PENPOT_ACCESS_TOKEN` exclusively in CI/server secret storage (never in `VITE_*` client env vars or committed files).
