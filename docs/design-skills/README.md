# MEVO Charts — Design Tools, Skills & Governance Index

This directory documents MEVO Charts' design-engineering standards, handoff guides, visual QA practices, and honest integration status for external design tooling.

---

## 1. External Design-Tool Status Matrix

| Tool / Resource | Status | What Actually Exists Here |
| --- | --- | --- |
| Local `figma-import` workflow skill | **available (platform skill)** | Built-in platform skill `/skills/system_skills/figma_import/SKILL.md` for turning attached Figma PNG + React/Tailwind references into applet code. |
| Figma REST API / MCP Server | **unavailable (not connected)** | No Figma personal access token, MCP server, or live file URL is configured in this workspace. |
| FigJam Live Board Sync | **unavailable (not connected)** | No live FigJam connector is configured. |
| Storybook Runtime | **not installed** | `@storybook/*` packages are not present in `package.json`; kept out to avoid unnecessary bundle/dependency bloat. |
| Penpot Self-Hosted / Cloud API | **unavailable (not connected)** | No Penpot instance URL or API token is configured. |
| Playwright / Headless Chromium | **unavailable in container** | Neither `chromium`, `google-chrome`, nor `playwright` binary is installed in this environment. |
| MEVO CSS Design Tokens (`src/index.css`) | **configured & active** | Documented in [`../MEVO_DESIGN_SYSTEM.md`](../MEVO_DESIGN_SYSTEM.md). |

---

## 2. Optional Environment-Variable Template (NO Secrets)

If a future team environment connects external design tools, store credentials strictly in server-side/CI secrets — **never** commit real tokens or place them in `VITE_*` client variables:

```bash
# Figma (optional — CI/local CLI or server-side design-token sync only)
# FIGMA_ACCESS_TOKEN=<set-in-secret-manager>
# FIGMA_FILE_KEY=<your-figma-file-key>

# Penpot (optional — self-hosted or cloud API)
# PENPOT_BASE_URL=<your-penpot-instance-url>
# PENPOT_ACCESS_TOKEN=<set-in-secret-manager>
```

---

## 3. Skill Guides

1. [01 — Figma Design System Management](./01-figma-design-system-management.md)
2. [02 — Figma Components & Variants](./02-figma-components-and-variants.md)
3. [03 — Figma Variables & Tokens](./03-figma-variables-and-tokens.md)
4. [04 — FigJam Workflows & Architecture](./04-figjam-workflows-and-architecture.md)
5. [05 — Design-to-Code Handoff](./05-design-to-code-handoff.md)
6. [06 — Screenshot & Visual Reference Analysis](./06-screenshot-and-visual-reference-analysis.md)
7. [07 — Responsive Terminal UI](./07-responsive-terminal-ui.md)
8. [08 — Financial Charting UI](./08-financial-charting-ui.md)
9. [09 — Data-Dense Dashboard UX](./09-data-dense-dashboard-ux.md)
10. [10 — Accessibility & Keyboard Navigation](./10-accessibility-and-keyboard.md)
11. [11 — Visual Regression & Consistency](./11-visual-regression-and-consistency.md)
12. [12 — Storybook Integration](./12-storybook-integration.md)
13. [13 — Penpot Integration](./13-penpot-integration.md)
14. [14 — Design System Governance](./14-design-system-governance.md)
