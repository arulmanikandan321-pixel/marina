---
name: webadmin-darkmode-audit
description: Dark-mode audit playbook for the Delivery App web admin (admin.js/admin.css) and web consoles — the token model ([data-theme=dark] var overrides), the recurring bug classes (hardcoded #fff backgrounds, nonexistent var(--x) tokens, missing dark overrides, legacy inline <style> shadowing), the mechanical audit commands to find them all, and the live Playwright verification recipe. Use when fixing dark-mode inversions, adding new admin UI, auditing filter/list styling, or before committing any webadmin styling change.
---

# WebAdmin Dark-Mode Audit (Delivery App)

## Token model (how dark mode works here)

- All colors flow through CSS custom properties in
  `lib/backend/web-admin/public/css/admin.css`. `:root` holds light values;
  `[data-theme="dark"]` **redefines the same tokens** (slate-scale inversion:
  `--gray-50` becomes near-black `#0b1220`, `--gray-900` near-white).
- Theme applied pre-paint by admin.js/consoles reading
  `localStorage.umTheme` (fallback `prefers-color-scheme`) and setting
  `document.documentElement.dataset.theme = 'dark'`.
- `color-scheme: dark` makes NATIVE form controls (select/input) render dark
  automatically — **bare selects/inputs with no background/color CSS are
  correct**. The bugs come from inline styles that FORCE light colors.

## The 5 recurring bug classes (all found live this session)

| # | Bug class | Symptom | Fix |
|---|-----------|---------|-----|
| 1 | `background:#fff` inline styles in JS-rendered HTML | white patches in dark | → `var(--surface)` (word-boundary regex: `background:\s*#fff\b` — do NOT match `#fffbe6` tints) |
| 2 | Nonexistent tokens (`var(--bg-card,#fff)`, `var(--text)`) | silent `#fff` fallback = inverted filters/cards | map to real tokens (`--surface`, `--gray-800`) or DEFINE the token |
| 3 | `:root` token with no `[data-theme=dark]` override (`--card-bg` was missed) | whole panels stay white | add override; audit with the PowerShell snippet below |
| 4 | Legacy inline `<style>` blocks in console HTML **shadow** extracted CSS | fixes to console.css/admin.css "don't take effect" | tokenize the inline block too (both consoles load admin.css → console.css → inline) |
| 5 | Zebra/hover hardcoded (`#fcfcff`) | alternating white/black rows | `var(--stripe)` token (#fcfcff light / #182338 dark) |

Semantic accent tints (`#fef2f2`, `#f0fdf4`, `#fffbe6`, `#16a34a`…) are
INTENTIONAL — leave them; they stay legible on dark.

## Mechanical audits (run before committing any styling change)

**A. Undefined tokens used anywhere:**
```powershell
$used = [regex]::Matches((Get-Content <file> -Raw), 'var\(\s*(--[a-zA-Z0-9-]+)') | % { $_.Groups[1].Value } | Sort-Object -Unique
$defined = [regex]::Matches((Get-Content lib\backend\web-admin\public\css\admin.css -Raw), '(--[a-zA-Z0-9-]+)\s*:') | % { $_.Groups[1].Value } | Sort-Object -Unique
$used | Where-Object { $defined -notcontains $_ }   # must be empty (console-primary* allowed in consoles)
```

**B. `:root` tokens lacking a dark override** (value-carrying ones must be
overridden; brand/layout constants like `--primary`, `--z-*`, `--font` are
correct to leave):
```powershell
$css = Get-Content lib\backend\web-admin\public\css\admin.css -Raw
$root = [regex]::Matches([regex]::Match($css, ':root\s*\{[^}]+\}').Value, '(--[a-zA-Z0-9-]+)\s*:') | % { $_.Groups[1].Value }
$dark = [regex]::Matches([regex]::Match($css, '\[data-theme="dark"\]\s*\{[^}]+\}').Value, '(--[a-zA-Z0-9-]+)\s*:') | % { $_.Groups[1].Value }
$root | Where-Object { $dark -notcontains $_ }
```

**C. Hardcoded whites in JS render functions:**
`rg -n "background:\s*#fff\b" lib/backend/web-admin/public/js/*.js` → must be 0.

**D. Filter-control consistency:** every select/input in a toolbar should
either be bare (color-scheme handles it) or carry `class="pim-ctl"` /
`class="form-input"`. A MIX of both in one toolbar renders two different
control colors — the "some filters look different/inverted" complaint.
Known good classes: `.pim-ctl`, `.form-input/.form-control` (both tokenized).

## Live verification recipe (Playwright, real login)

1. Login admin@delivery.com → dashboard. Toggle `#themeBtn` → dark
   (assert `document.documentElement.dataset.theme === 'dark'`).
2. For each reported section/tab: click through, then for every filter
   control compare `getComputedStyle(el).backgroundColor` — all controls in
   one toolbar must be IDENTICAL (`rgb(59,59,59)` bare vs `rgb(21,31,49)`
   tokenized = mismatch).
3. Lists: check even-row bg is `rgb(24,35,56)` (stripe), not white.
4. Screenshot for the summary. Static JS/CSS changes need NO server restart.

## Definition of done for a dark-mode fix round

- Audits A–D clean (or exceptions documented as intentional)
- Live computed-style check on the reported screen(s)
- `node --check` on touched JS · lefthook green · commit + push
- Commit message names the token/bug class so future greps find it
