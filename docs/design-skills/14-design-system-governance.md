# 14 — Design System Governance

## Source of Truth Hierarchy
1. **Runtime Truth**: `src/index.css` (actual CSS custom properties rendered by the app).
2. **Specification Truth**: `docs/MEVO_DESIGN_SYSTEM.md` (must match `src/index.css`).
3. **External Design Files** (Figma / Penpot): Must mirror specification truth and never silently diverge.

## Change Control Rules
- **Token Changes**: Update both `modern` and `legacy` themes when altering semantic variables; verify contrast and analytical meaning (`--bull`, `--bear`, `--warn`).
- **Scope Discipline**: Do not bundle visual redesigns into quant/data bug-fix PRs.
- **No Fake Status**: Never label disconnected integrations, stale caches, historical baselines, or synthetic data as live/verified.
- **Drift Reduction**: When editing a legacy modal/drawer that still uses hardcoded blue-slate hex/rgba values, migrate its chrome incrementally toward `--surface-modal` / `--border` without altering layout or behavior.

## Review Checklist
- [ ] Tokens reused from `src/index.css` (no unnecessary new magic colors)
- [ ] Numeric values use `.mono` (`tabular-nums`) and right-alignment in tables
- [ ] Empty, loading, stale, error, and insufficient-data states designed explicitly
- [ ] Keyboard navigation and `:focus-visible` preserved
- [ ] Both `modern` and `legacy` themes visually verified (or flagged as pending manual browser verification)
