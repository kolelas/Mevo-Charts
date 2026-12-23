# 01 — Figma Design System Management

**Integration Status:** Platform `figma-import` workflow available when Figma attachments are supplied; live Figma API/MCP is **not connected** in this repository.

## Library Structure
Organize a MEVO Figma file into four separated pages:
1. `00 — Foundations`: Color tokens (`modern` and `legacy` modes), typography (`Plus Jakarta Sans`, `JetBrains Mono`), spacing, hairlines, and ambient lighting gradients.
2. `01 — Primitives`: Buttons, inputs, tabs, badges (`.na-badge`, provenance chips), dividers, tooltips, popovers.
3. `02 — Terminal Shells`: Top bar (`44px`), sub-toolbar (`34px`), left drawing rail (`44px`), right dock (`330px`), bottom dock (`195px`), chart cell chrome (`24px` header).
4. `03 — Feature Modules`: Quant Lab, Market Scanner, Replay Bar, Economic Calendar, Fundamentals, Alerts, Journal, Intelligence/Evidence Hub, MEVO AI Drawer.

## Naming & Versioning Rules
- Mirror CSS custom property names without the `--` prefix (e.g., `surface/chart`, `border/default`, `semantic/bull`).
- Tag library releases with semantic versions and note any token that breaks contrast or analytical color meaning.
- Never duplicate analytical colors (`--bull`, `--bear`, `--warn`) into decorative chrome styles.
