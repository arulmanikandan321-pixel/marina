---
name: ui-ux-pro-max
description: "Clean-room Marina UI/UX design intelligence skill. Use when designing, reviewing, or implementing interfaces (web/mobile/desktop): layout, typography, color, accessibility, forms, navigation, motion, charts, and design-system decisions. Produces practical recommendations and pre-delivery checks without copying third-party skill source."
---

# UI/UX Pro Max (Marina Resource)

A compact, high-signal UI/UX guide for shipping clear, accessible, production-ready interfaces.

## Use When
- Designing a new page, screen, component, or design system.
- Reviewing UI for usability, accessibility, responsiveness, or visual consistency.
- Fixing UX bugs (confusing flows, poor contrast, broken mobile layout, form errors, unclear states).
- Choosing typography, color roles, spacing, motion, charts, or navigation patterns.

Skip for pure backend/API/database/infrastructure work unless it changes what users see or interact with.

## Workflow (fast)
1. **Clarify context**: product type, audience, platform, brand tone, constraints, stack.
2. **Pick direction**: one visual style + one layout pattern + one type pairing + one color role map.
3. **Define tokens first**: color roles, type scale, spacing/radius/shadow, motion, state styles.
4. **Build mobile-first**: compose with reusable components/states before polishing.
5. **Run pre-delivery checks** (below) and report any tradeoff.

## Design System Output (when asked)
Return a compact spec:
- **Pattern**: page structure/CTA flow (hero, proof, core action, support, FAQ/footer etc.).
- **Style**: 2-3 keywords + what to avoid.
- **Colors (roles)**: `background/surface/text/muted/primary/on-primary/border/focus/success/warning/danger` (hex + contrast note).
- **Typography**: heading/body fonts, scale, line-height, max line length.
- **Spacing/Radius/Shadow**: small consistent scale.
- **Motion**: durations/easing by component; reduced-motion fallback.
- **States**: hover/focus/active/disabled/loading/empty/error/success.

## Priority Checks

### 1) Accessibility (critical)
- Text contrast >= 4.5:1 (normal), >= 3:1 (large/UI icons where appropriate).
- Visible keyboard focus (`:focus-visible`), never remove outlines without replacement.
- Semantic HTML/roles; labels for inputs; icon-only buttons have accessible names.
- Errors announced near field and summarised when helpful; don't rely on color alone.
- Images/icons: meaningful alt or decorative hidden.

### 2) Touch & Interaction (critical)
- Touch targets >= 44x44px; >= 8px spacing between targets.
- Every click/tap has feedback (hover/active/loading/disabled as applicable).
- No hover-only critical actions; support keyboard and touch.
- Avoid instant state jumps for meaningful changes; keep motion cancellable.

### 3) Layout & Responsiveness (high)
- Mobile-first; no horizontal scroll at 320px/375px.
- Reflow at 200% zoom / larger text; long tokens/URLs wrap safely.
- Use fluid containers (`minmax/auto-fit/clamp`), not fixed fragile widths.
- Sticky/fixed bars must not obscure focused content.

### 4) Visual System (high)
- Use semantic tokens, not scattered raw hex values in components.
- Consistent spacing/type scale; clear hierarchy (one primary CTA per view).
- Icons: consistent SVG set (no emoji as UI icons). Keep stroke/size consistent.
- Data viz: labels/legends/tooltips; accessible palette (not color-only meaning).

### 5) Content & Forms (medium)
- Labels always visible (placeholder is not a label).
- Inline validation near field; preserve user input on errors.
- Clear helper text/examples for ambiguous fields; progressive disclosure for long forms.
- Confirm destructive actions; support undo where feasible.

### 6) Motion (medium)
- Purposeful motion only (state change, hierarchy, feedback), 150-300ms typical UI.
- Animate compositor-friendly props (`opacity/transform`) where possible.
- Respect `prefers-reduced-motion`; provide non-motion fallback.

## Common Anti-Patterns (avoid)
- Low-contrast gray text, color-only status, disabled focus rings.
- Tiny tap targets, hover-only controls, infinite spinners with no status.
- Layout shift on load (missing image/media dimensions, late fonts).
- Inconsistent radii/shadows/type sizes, random one-off colors.
- Placeholder-as-label, error only at top, destructive action without confirmation.
- Over-animated UI, same duration/easing for everything, motion that blocks input.

## Stack Notes (apply only relevant)
- **HTML/CSS/Tailwind**: semantic landmarks, focus-visible, responsive utilities, CSS variables for tokens.
- **React/Next**: component states, controlled forms, loading/error/empty UI, route-level metadata.
- **Vue/Nuxt/Svelte**: consistent props for variants/states; avoid leaking global styles.
- **Mobile (Flutter/RN/SwiftUI/Compose)**: safe areas, platform gestures, touch size, dynamic type.
- **Dashboards**: filter clarity, table readability, sticky headers carefully, chart legends/tooltips.

## Pre-Delivery Checklist
- [ ] Primary action obvious; hierarchy clear.
- [ ] Contrast/focus/labels/keyboard/touch pass.
- [ ] Responsive at 320/375/768/1024/1440; no horizontal overflow.
- [ ] Loading/empty/error/success/disabled states handled.
- [ ] No emoji icons; consistent icon set.
- [ ] Motion subtle and reduced-motion safe.
- [ ] Tokens used (no random hard-coded colors/sizes).
- [ ] Copy is clear; destructive actions confirmed.

## Marina Usage
When this skill is selected, produce: (1) a short design decision summary, (2) token/component recommendations, (3) implementation notes for the target stack, (4) checklist results. Keep it concrete and minimal.